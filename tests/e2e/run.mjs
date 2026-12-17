// End-to-end checks for Worldgen (DESIGN.md §6 and §9).
//
//   npm run build && npm run e2e            (starts `vite preview` itself)
//   BASE_URL=https://host/worldgen/ npm run e2e   (against a deployed copy)
//
// Writes screenshots and e2e-report.json to docs/screenshots/<milestone>/ (default m1).
// Uses the Playwright library (not @playwright/test) so it needs nothing beyond `playwright`.
// GPU: by default Chromium runs WebGL2 on SwiftShader (software). Frame times measured that
// way say nothing about the reference devices; they are recorded, labelled, and not judged.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGestures } from './gestures.mjs';
import { runLayers } from './layers.mjs';
import { runLife } from './life.mjs';
import { runPeoples } from './peoples.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MILESTONE = process.env.MILESTONE ?? 'm1';
const OUT = join(ROOT, 'docs', 'screenshots', MILESTONE);
const PORT = Number(process.env.PORT ?? 4317);
const VIEW_CODE = process.env.VIEW_CODE ?? 'TESTWRLD'; // size M
const VIEW_YEAR = Number(process.env.VIEW_YEAR ?? 900e6);
const DET_CODE = 'E2ECHECK-A4000R8PD2H'; // size XS
const DET_YEARS = [1e4, 30e6, 90e6];
const SOFTWARE_GL = process.env.HARDWARE_GL ? [] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const LONG_TASK_MS = 50;
const INPUT_MS = 100;

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = await import('/opt/node-tools/node_modules/playwright/index.mjs'));
}

mkdirSync(OUT, { recursive: true });
const results = [];
const measurements = {};
const HW = SOFTWARE_GL.length === 0;
function info(name, detail) {
  console.log(`INFO  ${name}  — ${detail}`);
}
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const moved = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.up[0] * b.up[0] + a.up[1] * b.up[1] + a.up[2] * b.up[2])));

// ------------------------------------------------------------------ server
let server = null;
let BASE = process.env.BASE_URL;
if (!BASE) {
  server = spawn(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  BASE = `http://localhost:${PORT}/`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(BASE)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
}

// ------------------------------------------------------------------ page helpers
const INIT = () => {
  window.__longTasks = [];
  window.__events = [];
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__longTasks.push({ start: e.startTime, dur: e.duration });
    }).observe({ type: 'longtask', buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__events.push({ name: e.name, dur: e.duration, start: e.startTime });
    }).observe({ type: 'event', durationThreshold: 16, buffered: true });
  } catch {
    /* observers unsupported */
  }
};

async function newPage(browser, opts) {
  const context = await browser.newContext(opts);
  await context.addInitScript(INIT);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return { context, page, errors };
}

async function waitReady(page, timeout = 120000) {
  await page.waitForFunction(
    () => {
      const w = window.worldgen;
      const S = window.worldgenState;
      return !!(w && w.globe && w.globe.isReady && S && S.worldInfo.value && S.frameStats.value);
    },
    null,
    { timeout, polling: 100 },
  );
  // the clock's own slow-downs (historic moments) would change speeds under the checks; the
  // clock check turns them back on
  await page.evaluate(() => (window.worldgenState.autoSlow.value = false));
  return page.evaluate(() => performance.now());
}

async function state(page, fn) {
  return page.evaluate(fn);
}

async function camTarget(page) {
  return page.evaluate(() => {
    const cam = window.worldgen.globe.cam;
    const u = cam.up;
    return { ...cam.view(true), up: [u.x, u.y, u.z] };
  });
}

async function frameStats(page, ms = 3000) {
  await sleep(ms);
  return page.evaluate(() => {
    const s = window.worldgenState.globeStats.value;
    const t = window.worldgenState.tier.value;
    const p = window.worldgenState.probe.value;
    return {
      fps: s?.fps,
      frameMs: s?.frameMs,
      renderMs: s?.renderMs,
      worstFrameMs: s?.worstFrameMs,
      drawCalls: s?.drawCalls,
      triangles: s?.triangles,
      tier: t?.id,
      autoTier: t?.auto,
      worldSize: t?.worldSize,
      renderK: t?.renderK,
      maxDpr: t?.maxDpr,
      helpers: t?.helpers,
      gpuMs: p?.gpuMs,
      cpuMs: p?.cpuMs,
      boot: window.worldgenState.bootMs.value,
    };
  });
}

async function perfSince(page, since) {
  return page.evaluate((t0) => {
    const lt = window.__longTasks.filter((e) => e.start >= t0);
    const ev = window.__events.filter((e) => e.start >= t0);
    return {
      longTasks: lt.length,
      longestTaskMs: Math.round(Math.max(0, ...lt.map((e) => e.dur))),
      events: ev.length,
      slowestEventMs: Math.round(Math.max(0, ...ev.map((e) => e.dur))),
      slowestEvent: ev.sort((a, b) => b.dur - a.dur)[0]?.name ?? null,
    };
  }, since);
}

/** Exports the current world as base64 so other contexts can load the same state. */
/** Runs interactions with globe rendering suspended and returns long-task and Event Timing data. */
async function uiOnly(page, fn) {
  await page.evaluate(() => (window.worldgen.globe.suspended = true));
  await sleep(400);
  const t0 = await page.evaluate(() => performance.now());
  await fn();
  await sleep(300);
  const r = await perfSince(page, t0);
  await page.evaluate(() => {
    window.worldgen.globe.suspended = false;
    window.worldgen.globe.kick();
  });
  return r;
}

function judgeUiOnly(label, r) {
  check(`${label}: UI work alone never blocks the main thread over ${LONG_TASK_MS} ms`, r.longestTaskMs <= LONG_TASK_MS, `${r.longTasks} long tasks, longest ${r.longestTaskMs} ms`);
  check(`${label}: UI work alone answers every input within ${INPUT_MS} ms (Event Timing)`, r.slowestEventMs <= INPUT_MS, `slowest ${r.slowestEvent ?? '-'} ${r.slowestEventMs} ms`);
}

/** With the globe rendering: judged on hardware GL only (software GL is CPU-rasterised and says nothing about devices). */
function judgeWithGpu(label, r) {
  const d = `${r.longTasks} long tasks, longest ${r.longestTaskMs} ms; slowest input ${r.slowestEvent ?? '-'} ${r.slowestEventMs} ms`;
  if (HW) {
    check(`${label}: no main-thread task over ${LONG_TASK_MS} ms while rendering`, r.longestTaskMs <= LONG_TASK_MS, d);
    check(`${label}: every input answered within ${INPUT_MS} ms while rendering`, r.slowestEventMs <= INPUT_MS, d);
  } else info(`${label}: while rendering on software GL (not judged)`, d);
}

async function exportB64(page) {
  return page.evaluate(async () => {
    const m = await window.worldgen.exportBytes();
    const u = new Uint8Array(m.bytes);
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return { b64: btoa(s), fingerprint: m.fingerprint, year: m.year };
  });
}

async function loadB64(page, b64) {
  await page.evaluate((b) => {
    const s = atob(b);
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    window.worldgen.loadBytes(u.buffer);
  }, b64);
}

async function settleOnWorld(page, saved) {
  await loadB64(page, saved.b64);
  await page.waitForFunction((y) => window.worldgenState.simYear.value === y, saved.year, { timeout: 60000 });
  const fp = await page.evaluate(() => window.worldgen.fingerprint());
  await page.evaluate(() => window.worldgen.play());
  await sleep(2500);
  return fp;
}

async function shot(page, name) {
  await page.screenshot({ path: join(OUT, `${name}.png`) });
}

// touch helpers (Chrome DevTools Protocol: real touch events → pointer events). Each event carries
// a hardware timestamp from a virtual clock, as a touchscreen does: on software GL the browser
// delivers events hundreds of ms late, and a 60 ms tap must still arrive as a 60 ms tap.
let touchClock = Date.now() / 1000;
async function touch(cdp, type, pts, advanceMs = 16) {
  touchClock = Math.max(touchClock + advanceMs / 1000, Date.now() / 1000 - 5);
  await cdp.send('Input.dispatchTouchEvent', { type, timestamp: touchClock, touchPoints: pts.map((p, i) => ({ x: p[0], y: p[1], id: i, radiusX: 4, radiusY: 4, force: 1 })) });
}
async function touchGesture(cdp, from, to, steps = 12) {
  await touch(cdp, 'touchStart', from);
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    await touch(cdp, 'touchMove', from.map((p, i) => [p[0] + (to[i][0] - p[0]) * t, p[1] + (to[i][1] - p[1]) * t]));
  }
  await touch(cdp, 'touchEnd', []);
}

const browser = await chromium.launch({ args: SOFTWARE_GL });
let saved = null;

try {
  // ================================================================ startup: no stars through the planet
  {
    const { context, page, errors } = await newPage(browser, { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
    await context.addInitScript(() => {
      window.__starProbe = true;
      window.__probe = { frames: 0, leaks: 0, worst: 0, outside: 0, readyFrames: 0 };
      const iv = setInterval(() => {
        const g = window.worldgen?.globe;
        if (!g || g.afterRender) return;
        clearInterval(iv);
        g.afterRender = (r) => {
          const gl = r.getContext();
          const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
          const px = new Uint8Array(w * h * 4);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
          const cam = g.cam.camera;
          const d = cam.position.length();
          const c = g.planet.position.clone().project(cam);
          const cx = (c.x * 0.5 + 0.5) * w, cy = (c.y * 0.5 + 0.5) * h;
          const rad = (h / 2 / Math.tan((cam.fov * Math.PI) / 360)) * Math.tan(Math.asin(Math.min(1, 1 / d))) * 0.97;
          let inside = 0, outside = 0;
          for (let y = 0; y < h; y += 1) {
            for (let x = 0; x < w; x += 1) {
              const o = (y * w + x) * 4;
              if (px[o] > 150 && px[o + 2] > 150 && px[o + 1] < 90) {
                if ((x - cx) ** 2 + (y - cy) ** 2 < rad * rad) inside++;
                else outside++;
              }
            }
          }
          const P = window.__probe;
          P.frames++;
          if (g.isReady) P.readyFrames++;
          if (inside > 0) P.leaks++;
          P.worst = Math.max(P.worst, inside);
          P.outside = Math.max(P.outside, outside);
        };
      }, 2);
    });
    await page.goto(`${BASE}#${VIEW_CODE}`);
    await waitReady(page);
    await sleep(800);
    const a = await page.evaluate(() => ({ ...window.__probe }));
    check('startup: no star pixels inside the planet disc', a.frames > 5 && a.leaks === 0 && a.outside > 0, `${a.frames} frames (${a.readyFrames} after ready), ${a.leaks} with leaks (worst ${a.worst} px), probe sees ${a.outside} star px outside`);
    await page.evaluate(() => Object.assign(window.__probe, { frames: 0, leaks: 0, worst: 0, readyFrames: 0 }));
    await page.keyboard.press('n');
    await page.waitForFunction(() => !window.worldgen.globe.isReady, null, { timeout: 20000 }).catch(() => {});
    await waitReady(page);
    await sleep(800);
    const b = await page.evaluate(() => ({ ...window.__probe }));
    check('world change: no star pixels inside the planet disc', b.frames > 5 && b.leaks === 0, `${b.frames} frames (${b.readyFrames} after ready), ${b.leaks} with leaks (worst ${b.worst} px)`);
    check('star probe page: no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // ================================================================ desktop 1366×768
  {
    const { context, page, errors } = await newPage(browser, { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
    await page.goto(`${BASE}#${VIEW_CODE}`);
    const tReady = await waitReady(page);
    check('desktop: boots to a globe with a world', true, `ready after ${Math.round(tReady)} ms`);
    const t0 = performance.now();
    const fp = await page.evaluate((y) => window.worldgen.advanceTo(y), VIEW_YEAR);
    measurements.fastForward = { size: 'M', years: VIEW_YEAR, wallMs: Math.round(performance.now() - t0) };
    check('desktop: advance to the view year', fp.year === VIEW_YEAR, `${fp.year} in ${measurements.fastForward.wallMs} ms`);
    saved = await exportB64(page);
    check('desktop: export after advance', saved.fingerprint === fp.fingerprint && saved.year === fp.year);
    await page.evaluate(() => window.worldgen.play());
    await sleep(3000);
    await shot(page, 'desktop-1366x768');
    measurements['1366x768'] = await frameStats(page);
    const since = await page.evaluate(() => performance.now());

    // map modes (keyboard 1–9: natural, elevation, relief, depth, temperature, rain, biome, zones, plates)
    for (const [key, name] of [['2', 'elevation'], ['3', 'relief'], ['5', 'temperature'], ['6', 'precipitation'], ['7', 'biome'], ['9', 'plates']]) {
      await page.keyboard.press(key);
      await sleep(900);
      const mode = await state(page, () => window.worldgenState.mode.value);
      check(`keyboard ${key} → ${name} mode`, mode === name, mode);
      await shot(page, `desktop-1366x768-${name}`);
    }
    await page.keyboard.press('1');

    // help overlay
    await page.keyboard.press('?');
    await sleep(200);
    check('keyboard ? opens help', await page.locator('.help').isVisible());
    await shot(page, 'desktop-1366x768-help');
    await page.keyboard.press('Escape');
    await sleep(200);
    check('Escape closes help', !(await page.locator('.help').count()));

    // play / pause
    const p0 = await state(page, () => window.worldgenState.playing.value);
    await page.keyboard.press(' ');
    await sleep(150);
    const p1 = await state(page, () => window.worldgenState.playing.value);
    await page.keyboard.press(' ');
    await sleep(150);
    const p2 = await state(page, () => window.worldgenState.playing.value);
    check('Space toggles play and pause', p0 !== p1 && p2 === p0, `${p0} → ${p1} → ${p2}`);

    // speed buttons
    const s0 = await state(page, () => window.worldgenState.speedIndex.value);
    await page.getByRole('button', { name: 'Faster' }).click();
    const s1 = await state(page, () => window.worldgenState.speedIndex.value);
    await page.getByRole('button', { name: 'Slower' }).click();
    check('time controls change speed', s1 === s0 + 1, `${s0} → ${s1}`);

    // the rail: one drawer at a time, a second click closes it, shift-click pins one on the right
    const drawers = () => page.evaluate(() => [...document.querySelectorAll('.drawer')].map((d) => `${d.classList.contains('right') ? 'R' : 'L'}:${d.getAttribute('data-panel')}`).join(' '));
    const d0 = await drawers(); // the default shell opens World
    await page.locator('[data-rail=layers]').click();
    await sleep(150);
    const d1 = await drawers();
    await page.locator('[data-rail=layers]').click();
    await sleep(150);
    const d2 = await drawers();
    await page.locator('[data-rail=world]').click();
    await sleep(150);
    const d3 = await drawers();
    check('rail: one drawer at a time; a second click closes it', d0 === 'L:world' && d1 === 'L:layers' && d2 === '' && d3 === 'L:world', `${d0} → ${d1} → "${d2}" → ${d3}`);
    await page.locator('[data-rail=layers]').click();
    // a Shift-click as an event: Playwright's real Shift-click can wait forever on Chromium's
    // "open in a new window" navigation check under software-GL load
    await page.locator('[data-rail=life]').dispatchEvent('click', { shiftKey: true, bubbles: true });
    await sleep(300);
    const d4 = await drawers();
    check('rail: shift-click keeps a second panel open on the right', d4 === 'L:layers R:life', d4);
    await shot(page, 'desktop-1366x768-two-drawers');
    // the globe moves into the space the drawers leave
    const ins = await page.evaluate(() => {
      const sh = window.worldgenState.shell.value;
      return { off: window.worldgen.globe.cam.wantOffX, want: (68 + sh.drawerW - sh.pinW) / 2 };
    });
    check('drawers: the globe centres in the space they leave', Math.abs(ins.off - ins.want) < 1, JSON.stringify(ins));

    // resize the drawer from its edge
    const leftW0 = (await page.locator('.drawer.left').boundingBox())?.width ?? 0;
    const split = await page.locator('.drawer.left .splitter').boundingBox();
    if (split) {
      await page.mouse.move(split.x + split.width / 2, split.y + split.height / 2);
      await page.mouse.down();
      for (let i = 1; i <= 10; i++) {
        await page.mouse.move(split.x + split.width / 2 + 8 * i, split.y + split.height / 2);
        await sleep(16);
      }
      await page.mouse.up();
      await sleep(200);
    }
    const leftW1 = (await page.locator('.drawer.left').boundingBox())?.width ?? 0;
    check('a drawer resizes from its edge', leftW1 > leftW0 + 40, `${Math.round(leftW0)} → ${Math.round(leftW1)} px`);

    // workspaces take the screen for browsing; Escape brings the world back
    await page.locator('[data-rail=tech]').click();
    await sleep(300);
    const wsOpen = await page.locator('.workspace[data-workspace=tech]').count();
    const wsDrawers = await drawers();
    await page.keyboard.press('Escape');
    await sleep(200);
    check('workspace: Tech opens full screen (drawers step aside) and Escape closes it', wsOpen === 1 && wsDrawers === '' && (await page.locator('.workspace').count()) === 0 && (await drawers()) === 'L:layers R:life', `open ${wsOpen}, drawers while open "${wsDrawers}"`);

    // F: only the world
    await page.keyboard.press('f');
    await sleep(200);
    const bare = await page.evaluate(() => ({ shell: document.querySelectorAll('.shell').length, back: !!document.querySelector('.chrome-back') }));
    await page.keyboard.press('f');
    await sleep(200);
    check('F hides every control and brings them back', bare.shell === 0 && bare.back && (await page.locator('.shell').count()) === 1, JSON.stringify(bare));

    // Ctrl-K finds anything
    // software-GL frames hold the main thread: type only once the palette's field has focus, or
    // the words would reach the global shortcuts (n = new world, m = flat map…)
    const paletteFocused = async () => {
      try {
        // 15 s: one software-GL frame of a historic world with its layers takes 0.6–1.5 s here, and
        // the press waits for frames; with rendering suspended the palette has focus in ~30 ms
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Command', null, { timeout: 15000 });
        return true;
      } catch {
        return false;
      }
    };
    const kAt = Date.now();
    await page.keyboard.press('Control+k');
    let focused = await paletteFocused();
    const firstTry = focused;
    const kMs = Date.now() - kAt;
    if (!focused) {
      if (!(await state(page, () => window.worldgenState.paletteOpen.value))) await page.keyboard.press('Control+k');
      focused = await paletteFocused();
    }
    let viaPalette = 'palette never took focus ' + JSON.stringify(await page.evaluate(() => ({ open: window.worldgenState.paletteOpen.value, n: document.querySelectorAll('.palette').length, ae: `${document.activeElement?.tagName}.${document.activeElement?.className}`, help: window.worldgenState.helpOpen.value, hidden: window.worldgenState.chromeHidden.value })));
    if (focused) {
      await page.keyboard.type('elevation map');
      await sleep(150);
      await page.keyboard.press('Enter');
      await sleep(500);
      viaPalette = await state(page, () => window.worldgenState.mode.value);
    }
    check('Ctrl-K: the command palette runs a command', firstTry && viaPalette === 'elevation' && (await page.locator('.palette').count()) === 0, `${viaPalette}${firstTry ? `, focused after ${kMs} ms` : ' (Ctrl-K needed a second press)'}`);
    await page.evaluate(() => (window.worldgenState.paletteOpen.value = false));
    await page.keyboard.press('1');
    // the palette's own speed, without software-GL frames in the way
    {
      await page.evaluate(() => (window.worldgen.globe.suspended = true));
      await sleep(1500);
      const t = Date.now();
      await page.keyboard.press('Control+k');
      const ok = await paletteFocused();
      const ms = Date.now() - t;
      await page.evaluate(() => {
        window.worldgenState.paletteOpen.value = false;
        window.worldgen.globe.suspended = false;
      });
      check('Ctrl-K: with globe rendering suspended the palette has focus within 250 ms', ok && ms <= 250, `${ms} ms`);
    }

    // the clock slows down for a historic moment, then goes back to the chosen speed. Once a mind
    // has appeared (TESTWRLD gets one while the checks run) the clock is capped at 1 Myr/s instead
    const sapientEra = await state(page, () => !!window.worldgenState.frameStats.value.life?.sapientEver);
    if (!sapientEra) {
      await page.evaluate(() => {
        const S = window.worldgenState;
        S.autoSlow.value = true;
        window.worldgen.setSpeed(10);
        window.worldgen.noteMoments([{ seq: 0, type: 'mass_extinction', year: S.simYear.value, data: {}, actors: [], places: [] }]);
      });
      await sleep(200);
      const slowed = await page.evaluate(() => ({ i: window.worldgenState.speedIndex.value, m: window.worldgenState.moment.value }));
      const chip = await page.locator('[data-testid=moment]').count();
      await page.evaluate(() => window.worldgen.endMoment(true));
      await sleep(100);
      const back = await state(page, () => window.worldgenState.speedIndex.value);
      check('clock: a historic moment slows time to 1 Myr/s and returns to the chosen speed', slowed.i === 6 && !!slowed.m && chip === 1 && back === 10, `10 → ${slowed.i} (${slowed.m?.label}) → ${back}`);
    } else {
      await page.evaluate(() => window.worldgen.setSpeed(10));
      await sleep(200);
      const capped = await state(page, () => window.worldgenState.speedIndex.value);
      // once its first people live (the historic era) the ladder stops at 1 kyr/s instead
      const historic = await state(page, () => !!window.worldgenState.frameStats.value.peoples);
      const want = historic ? 4 : 6;
      const fasterOff = await page.getByRole('button', { name: 'Faster' }).isDisabled();
      check('clock: with a sapient species the clock runs at most 1 Myr/s, or 1 kyr/s once people live (Faster is off)', capped === want && fasterOff, `asked 10, runs ${capped} (want ${want}, ${historic ? 'historic' : 'sapient'} era); Faster disabled ${fasterOff}`);
    }
    await page.evaluate(() => {
      window.worldgenState.autoSlow.value = false;
      window.worldgen.setSpeed(8);
    });

    // globe mouse input
    const canvasBox = await page.locator('#globe').boundingBox();
    const cx = 683, cy = 400;
    let c0 = await camTarget(page);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(cx + 15 * i, cy + 4 * i);
      await sleep(16);
    }
    await page.mouse.up();
    let c1 = await camTarget(page);
    check('mouse drag turns the globe', moved(c0, c1) > 0.05, `view moved ${(moved(c0, c1) * 57.3).toFixed(1)}°`);
    c0 = c1;
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, -500);
    await sleep(200);
    c1 = await camTarget(page);
    check('wheel zooms', c1.alt < c0.alt * 0.9, `alt ${c0.alt.toFixed(2)} → ${c1.alt.toFixed(2)}`);
    c0 = c1;
    await page.mouse.down({ button: 'right' });
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(cx + 6 * i, cy - 8 * i);
      await sleep(16);
    }
    await page.mouse.up({ button: 'right' });
    c1 = await camTarget(page);
    check('right-drag pans the view (turn and tilt)', Math.abs(c1.heading - c0.heading) > 0.05 || Math.abs(c1.tilt - c0.tilt) > 0.05, `heading ${c0.heading.toFixed(2)} → ${c1.heading.toFixed(2)}, tilt ${c0.tilt.toFixed(2)} → ${c1.tilt.toFixed(2)}`);
    await page.mouse.wheel(0, 500);
    await sleep(300);

    // hover tooltip and click to inspect
    await page.mouse.move(cx - 20, cy + 10);
    await sleep(100);
    await page.mouse.move(cx - 10, cy + 12);
    await sleep(600);
    check('hover shows a tooltip', await page.locator('.tooltip').isVisible());
    await page.mouse.click(cx - 10, cy + 12);
    await page.waitForFunction(() => window.worldgenState.cellInfo.value !== null, null, { timeout: 5000 }).catch(() => {});
    const cell = await state(page, () => ({ sel: window.worldgenState.selectedCell.value, info: !!window.worldgenState.cellInfo.value }));
    check('click inspects a cell', cell.sel >= 0 && cell.info, `cell ${cell.sel}`);
    await sleep(400);
    const card = await page.locator('.inspect-card').boundingBox();
    check('the inspector opens as a card beside the clicked place', !!card && card.x > cx - 10 && card.y >= 48, JSON.stringify(card));
    await shot(page, 'desktop-1366x768-inspect');
    await page.keyboard.press('Escape');
    await sleep(150);
    check('Escape closes the inspector card', (await page.locator('.inspect-card').count()) === 0);

    // close-up of the highest land: raised terrain seen from the side, rivers drawn when zoomed in
    await page.evaluate(() => {
      // the highest sunlit point on continental crust
      const g = window.worldgen.globe;
      const a = g.lastFrame.texA, cf = g.lastFrame.texC, sun = g.uniforms.uSunDir.value;
      const N = window.worldgenState.worldInfo.value.N;
      let best = -1;
      for (let c = 0; c < N; c++) {
        if (!(cf[c * 4 + 3] & 1)) continue;
        if (g.toWorld(g.cellDirection(c)).dot(sun) < 0.45) continue;
        if (best < 0 || a[c * 4] > a[best * 4]) best = c;
      }
      if (best < 0) best = 0;
      g.holdSpin(120000);
      g.cam.flyTo(g.toWorld(g.cellDirection(best)), 0.2, 0.6, 1.0);
    });
    await sleep(4000);
    await shot(page, 'desktop-1366x768-closeup');
    const closeAlt = (await camTarget(page)).alt;
    check('close-up view reaches low altitude with tilt', closeAlt < 0.3, `alt ${closeAlt.toFixed(2)}`);

    // tilted flyover (M2): down to ~40 km over sunlit upland, looking toward the horizon.
    // The camera must stay above the displayed ground, the sky must show at the top of the frame
    // and raised, varied terrain at the bottom (not a blank or flat-coloured view).
    // pause first: at 20 Myr/s the land picked a few seconds ago has drifted away, and the
    // check needs land under the camera (an open-ocean horizon is a flyover too, but flat)
    await page.evaluate(() => window.worldgen.pause());
    await sleep(1500);
    await page.evaluate(() => {
      const g = window.worldgen.globe;
      const a = g.lastFrame.texA, cf = g.lastFrame.texC, sun = g.uniforms.uSunDir.value;
      const N = window.worldgenState.worldInfo.value.N;
      // sunlit upland about 800 m above the sea: from the summit of the highest range the camera
      // (which orbits its target) sits at peak height and may face the next wall
      const L = window.worldgenState.frameStats.value.seaLevel;
      let best = -1;
      for (let c = 0; c < N; c++) {
        if (!(cf[c * 4 + 3] & 1) || a[c * 4] < L) continue;
        if (g.toWorld(g.cellDirection(c)).dot(sun) < 0.45) continue;
        if (best < 0 || Math.abs(a[c * 4] - L - 800) < Math.abs(a[best * 4] - L - 800)) best = c;
      }
      if (best < 0) best = 0;
      g.holdSpin(120000);
      g.cam.flyTo(g.toWorld(g.cellDirection(best)), 0.006, 0.8, 1.48);
    });
    // the ease runs on frame time (dt clamped to 0.1 s): wait until the camera has stopped
    await page.waitForFunction(() => !window.worldgen.globe.cam.isMoving(), null, { timeout: 30000, polling: 200 }).catch(() => {});
    await sleep(500);
    const fly = await page.evaluate(() => new Promise((resolve) => {
      const g = window.worldgen.globe;
      const prev = g.afterRender;
      g.afterRender = (r) => {
        prev?.(r);
        g.afterRender = prev;
        const gl = r.getContext();
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        // luminance spread of the bottom third (readPixels rows start at the bottom): shaded relief
        let n = 0, sum = 0, sq = 0;
        for (let y = 0; y < Math.floor(h / 3); y += 2) {
          for (let x = 0; x < w; x += 2) {
            const o = (y * w + x) * 4;
            const l = 0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2];
            n++; sum += l; sq += l * l;
          }
        }
        const m = sum / n;
        // geometry: rays through the top of the frame miss the planet (sky), rays through the
        // bottom hit the displayed ground
        const el = r.domElement, cw = el.clientWidth, ch = el.clientHeight;
        const cols = [0.15, 0.35, 0.5, 0.65, 0.85].map((f) => f * cw);
        const skyTop = cols.filter((x) => g.pick(x, ch * 0.03) === null).length;
        const groundBottom = cols.filter((x) => g.pick(x, ch * 0.92) !== null).length;
        const cam = g.cam.camera.position;
        const above = cam.length() - g.cam.ground(cam.clone().normalize());
        resolve({ view: g.cam.view(), skyTop, groundBottom, sd: Math.sqrt(Math.max(0, sq / n - m * m)), above });
      };
      g.dirty = true;
    }));
    await shot(page, 'desktop-1366x768-flyover');
    check('tilted flyover: low and tilted toward the horizon', fly.view.alt < 0.0075 && fly.view.tilt > 1.4, `alt ${fly.view.alt.toFixed(4)}, tilt ${fly.view.tilt.toFixed(2)} rad`);
    check('tilted flyover: camera stays above the displayed ground', fly.above > 0, `clearance ${(fly.above * 6371).toFixed(1)} km (Earth radii scale)`);
    check('tilted flyover: sky at the top of the frame, shaded ground at the bottom', fly.skyTop >= 3 && fly.groundBottom === 5 && fly.sd > 3, // a near peak may rise above the horizon
      `top row: ${fly.skyTop}/5 rays miss the planet; bottom row: ${fly.groundBottom}/5 hit the ground; bottom-third luminance sd ${fly.sd.toFixed(1)}`);
    await page.evaluate(() => {
      const g = window.worldgen.globe;
      g.cam.setView({ alt: g.cam.fitAlt(), heading: 0, tilt: 0 });
    });
    await sleep(1500);

    // keyboard focus is visible on controls
    await page.keyboard.press('Tab');
    const focusRing = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return 'none';
      const cs = getComputedStyle(el);
      return cs.outlineStyle !== 'none' || cs.boxShadow !== 'none' ? 'visible' : 'invisible';
    });
    check('keyboard focus is visible', focusRing === 'visible', focusRing);

    const perf = await perfSince(page, since + 1000);
    measurements['1366x768'].interaction = perf;
    judgeWithGpu('desktop', perf);

    // the UI's own main-thread work, with globe rendering suspended (separates it from GPU load)
    const ui = await uiOnly(page, async () => {
      for (const k of ['?', 'Escape', ' ', ' ', '+', '-', '2', '1', 'l', 'l', 'w', 'w', 'v', 'v']) {
        await page.keyboard.press(k);
        await sleep(120);
      }
      await page.locator('[data-rail=life]').click();
      await sleep(120);
      await page.locator('[data-rail=life]').click();
      await sleep(120);
      await page.locator('[data-rail=tech]').click();
      await sleep(250);
      await page.locator('[data-rail=tech]').click();
      await sleep(120);
    });
    measurements['1366x768'].uiOnly = ui;
    judgeUiOnly('desktop', ui);

    // layout is remembered across reloads
    await sleep(600);
    await page.reload();
    await waitReady(page);
    const kept = await page.evaluate(() => [...document.querySelectorAll('.drawer')].map((d) => d.getAttribute('data-panel')).join(' '));
    check('open drawers are remembered across reload', kept.includes('life'), kept);
    check('desktop: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // ================================================================ other desktop sizes
  for (const [w, h] of [[1920, 1080], [1280, 720]]) {
    const { context, page, errors } = await newPage(browser, { viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await page.goto(`${BASE}#${VIEW_CODE}`);
    await waitReady(page);
    const fp = await settleOnWorld(page, saved);
    check(`${w}x${h}: loads the exported world exactly`, fp.fingerprint === saved.fingerprint);
    await sleep(1000);
    await shot(page, `desktop-${w}x${h}`);
    measurements[`${w}x${h}`] = await frameStats(page);
    check(`${w}x${h}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // ================================================================ phone portrait (Pixel 9a class)
  {
    const { context, page, errors } = await newPage(browser, {
      viewport: { width: 412, height: 915 },
      deviceScaleFactor: 2.625,
      isMobile: true,
      hasTouch: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    });
    const cdp = await context.newCDPSession(page);
    await page.goto(`${BASE}#${VIEW_CODE}`);
    await waitReady(page);
    const fp = await settleOnWorld(page, saved);
    check('phone: loads the exported world exactly', fp.fingerprint === saved.fingerprint);
    await shot(page, 'phone-412x915');
    measurements['412x915'] = await frameStats(page, 2000);
    const since = await page.evaluate(() => performance.now());
    check('phone: compact shell with a nav bar', (await state(page, () => window.worldgenState.uiMode.value)) === 'compact' && (await page.locator('.navbar').isVisible()));

    // bottom sheet
    await page.locator('nav.navbar').getByRole('button', { name: 'Layers' }).tap();
    await sleep(500);
    check('phone: nav opens a bottom sheet', (await page.locator('.sheet').count()) === 1);
    const snap0 = await state(page, () => window.worldgenState.sheet.value?.snap);
    const hb = await page.locator('.sheet-handle').boundingBox();
    if (hb) await touchGesture(cdp, [[hb.x + hb.width / 2, hb.y + hb.height / 2]], [[hb.x + hb.width / 2, hb.y - 260]], 12);
    await sleep(500);
    const snap1 = await state(page, () => window.worldgenState.sheet.value?.snap);
    check('phone: dragging the sheet handle snaps it taller', snap1 > snap0, `snap ${snap0} → ${snap1}`);
    await shot(page, 'phone-412x915-sheet');
    await page.locator('.sheet').getByRole('button', { name: 'Close' }).tap();
    await sleep(400);

    const cx = 206, cy = 430;
    let c0 = await camTarget(page);
    await touchGesture(cdp, [[cx, cy]], [[cx + 140, cy + 20]], 12);
    let c1 = await camTarget(page);
    check('touch: one finger turns the globe', moved(c0, c1) > 0.05, `view moved ${(moved(c0, c1) * 57.3).toFixed(1)}°`);
    c0 = c1;
    await touchGesture(cdp, [[cx - 40, cy], [cx + 40, cy]], [[cx - 150, cy], [cx + 150, cy]], 14);
    c1 = await camTarget(page);
    check('touch: pinch zooms', c1.alt < c0.alt * 0.8, `alt ${c0.alt.toFixed(2)} → ${c1.alt.toFixed(2)}`);
    c0 = c1;
    await touchGesture(cdp, [[cx - 60, cy], [cx + 60, cy]], [[cx + 40, cy], [cx + 160, cy]], 14);
    c1 = await camTarget(page);
    check('touch: two-finger sideways drag pans', moved(c0, c1) > 0.03, `view moved ${(moved(c0, c1) * 57.3).toFixed(1)}°`);
    c0 = c1;
    await touchGesture(cdp, [[cx - 60, cy], [cx + 60, cy]], [[cx - 60, cy - 120], [cx + 60, cy - 120]], 14);
    c1 = await camTarget(page);
    check('touch: two-finger vertical drag tilts', Math.abs(c1.tilt - c0.tilt) > 0.1, `tilt ${c0.tilt.toFixed(2)} → ${c1.tilt.toFixed(2)}`);
    await touchGesture(cdp, [[cx - 150, cy], [cx + 150, cy]], [[cx - 40, cy], [cx + 40, cy]], 14);
    await sleep(600);

    // tap → inspector sheet; long press → full inspector page; Android back closes it
    await touch(cdp, 'touchStart', [[cx, cy]]);
    await touch(cdp, 'touchEnd', [], 60);
    await sleep(800);
    const tapSheet = await state(page, () => window.worldgenState.sheet.value?.panel ?? null);
    check('touch: tap inspects into a sheet', tapSheet === 'inspector', String(tapSheet));
    await shot(page, 'phone-412x915-inspect');
    await page.locator('.sheet').getByRole('button', { name: 'Close' }).tap().catch(() => {});
    await sleep(400);
    await touch(cdp, 'touchStart', [[cx + 10, cy + 10]]);
    await sleep(700);
    await touch(cdp, 'touchEnd', [], 700);
    await sleep(800);
    const full = await state(page, () => window.worldgenState.sheet.value);
    check('touch: long press opens the inspector full height', full?.panel === 'inspector' && full?.snap === 2, JSON.stringify(full));
    await shot(page, 'phone-412x915-inspect-full');
    await page.goBack();
    await sleep(400);
    const after = await state(page, () => ({ sheet: window.worldgenState.sheet.value, page: window.worldgenState.page.value }));
    check('phone: back closes the sheet and stays in the app', after.sheet === null && after.page === null && page.url().startsWith(BASE), `${JSON.stringify(after)} ${page.url()}`);
    // the Life panel has its own nav button (session 4) and opens as a sheet
    await page.locator('nav.navbar').getByRole('button', { name: 'Life' }).tap();
    await sleep(500);
    const lifeSheet = await state(page, () => window.worldgenState.sheet.value?.panel);
    check('phone: the Life button opens the species sheet', lifeSheet === 'life', String(lifeSheet));
    await page.goBack();
    await sleep(400);
    // a full page (the tech web, under More since session 4) and the back gesture
    await page.locator('nav.navbar').getByRole('button', { name: 'More' }).tap();
    await sleep(500);
    await page.locator('.sheet-head').getByRole('button', { name: 'Tech' }).tap();
    await sleep(500);
    const techPage = await state(page, () => window.worldgenState.page.value);
    await shot(page, 'phone-412x915-tech-page');
    await page.goBack();
    await sleep(400);
    check('phone: tech web opens as a full page and back closes it', techPage === 'tech' && (await state(page, () => window.worldgenState.page.value)) === null, String(techPage));
    // the tree of life (under More) opens full screen, time running down the screen
    await page.locator('nav.navbar').getByRole('button', { name: 'More' }).tap();
    await sleep(500);
    await page.locator('.sheet-head').getByRole('button', { name: 'Tree' }).tap();
    await sleep(1500);
    const treeWs = await state(page, () => window.worldgenState.workspace.value);
    const treeBox = await page.locator('.workspace .tree-box, .workspace [data-testid=no-tree]').first().boundingBox();
    await shot(page, 'phone-412x915-tree');
    await page.goBack();
    await sleep(400);
    check('phone: the tree of life opens full screen and back closes it', treeWs === 'tree' && !!treeBox && treeBox.width > 300 && (await state(page, () => window.worldgenState.workspace.value)) === null, `${treeWs} ${JSON.stringify(treeBox)}`);

    const perf = await perfSince(page, since + 1000);
    measurements['412x915'].interaction = perf;
    judgeWithGpu('phone', perf);
    const ui = await uiOnly(page, async () => {
      for (const name of ['World', 'Layers', 'Events']) {
        await page.locator('nav.navbar').getByRole('button', { name }).tap();
        await sleep(300);
        await page.locator('nav.navbar').getByRole('button', { name }).tap();
        await sleep(300);
      }
    });
    measurements['412x915'].uiOnly = ui;
    judgeUiOnly('phone', ui);
    check('phone: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // ================================================================ gestures (grab-the-globe camera)
  await runGestures(browser, BASE, check, info);

  // ================================================================ map modes, overlays, flat maps (M3)
  await runLayers(browser, BASE, check, info, OUT);
  await runLife(browser, BASE, check, info, OUT);
  await runPeoples(browser, BASE, check, info, OUT);

  // ================================================================ phone landscape
  {
    const { context, page, errors } = await newPage(browser, { viewport: { width: 915, height: 412 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true });
    await page.goto(`${BASE}#${VIEW_CODE}`);
    await waitReady(page);
    await settleOnWorld(page, saved);
    await shot(page, 'phone-915x412');
    measurements['915x412'] = await frameStats(page, 2000);
    check('phone landscape: compact shell', (await state(page, () => window.worldgenState.uiMode.value)) === 'compact');
    await page.locator('nav.navbar').getByRole('button', { name: 'World' }).tap();
    await sleep(500);
    await shot(page, 'phone-915x412-sheet');
    check('phone landscape: sheet opens', (await page.locator('.sheet').count()) === 1);
    check('phone landscape: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // ================================================================ determinism and save/load in the browser
  {
    const { context, page, errors } = await newPage(browser, { viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const runOnce = async (label) => {
      await page.goto(`${BASE}#${DET_CODE}`);
      await page.reload(); // a fresh page per run (the hash alone does not reload)
      await waitReady(page);
      const helpers = await state(page, () => window.worldgenState.tier.value.helpers);
      const out = [];
      for (const y of DET_YEARS) out.push(await page.evaluate((yy) => window.worldgen.advanceTo(yy), y));
      return { label, helpers, fps: out };
    };
    const setHelpers = (n) => page.evaluate((h) => window.worldgen.setOverrides({ ...window.worldgenState.overrides.value, helpers: h }), n);

    const a = await runOnce('default');
    const b = await runOnce('repeat');
    await setHelpers(0);
    const c = await runOnce('no helpers');
    await setHelpers(3);
    const d = await runOnce('three helpers');
    await setHelpers(undefined);
    const same = (x, y) => x.fps.every((f, i) => f.year === y.fps[i].year && f.fingerprint === y.fps[i].fingerprint);
    check('browser: same seed, same fingerprints on reload', same(a, b), a.fps.map((f) => `${f.year}:${f.fingerprint}`).join(' '));
    check('browser: same fingerprints with 0 and 3 helper workers', same(a, c) && same(a, d), `helpers ${a.helpers}/${c.helpers}/${d.helpers}`);
    measurements.determinism = { code: DET_CODE, runs: [a, b, c, d] };

    // the same run headless in Node must agree (same code, same years)
    try {
      const { Simulation } = await import('../../src/sim/simulation.ts');
      const { InlineExecutor } = await import('../../src/sim/jobs.ts');
      const { parseWorldCode } = await import('../../src/sim/settings.ts');
      const sim = await Simulation.create(parseWorldCode(DET_CODE), new InlineExecutor());
      const fps = [];
      for (const y of DET_YEARS) {
        await sim.advanceTo(y);
        fps.push({ year: sim.world.t, fingerprint: sim.fingerprint() });
      }
      check('browser fingerprints equal headless Node fingerprints', same(a, { fps }), fps.map((f) => f.fingerprint).join(' '));
    } catch (err) {
      check('browser fingerprints equal headless Node fingerprints', false, `could not run the sim in Node: ${err.message}`);
    }

    // save to IndexedDB, move on, load back: exact
    const rec = await page.evaluate(() => window.worldgen.save());
    const last = DET_YEARS[DET_YEARS.length - 1];
    await page.evaluate((y) => window.worldgen.advanceTo(y), last + 20e6);
    await page.evaluate((r) => window.worldgen.loadSaved(r), rec);
    await page.waitForFunction((y) => window.worldgenState.simYear.value === y, rec.year, { timeout: 30000 });
    const back = await page.evaluate(() => window.worldgen.fingerprint());
    check('save → IndexedDB → load round-trips exactly', back.fingerprint === rec.fingerprint && back.year === rec.year, `${rec.year}: ${rec.fingerprint}`);
    // after a reload, from the list
    await page.reload();
    await waitReady(page);
    const list = await page.evaluate(() => window.worldgenStorage.listWorlds());
    const again = list.find((r) => r.id === rec.id);
    if (again) {
      await page.evaluate((r) => window.worldgen.loadSaved(r), again);
      await page.waitForFunction((y) => window.worldgenState.simYear.value === y, rec.year, { timeout: 30000 });
    }
    const back2 = await page.evaluate(() => window.worldgen.fingerprint());
    check('saved world survives a reload and loads exactly', !!again && back2.fingerprint === rec.fingerprint);
    // both copies continue identically
    const cont1 = await page.evaluate((y) => window.worldgen.advanceTo(y), rec.year + 30e6);
    await page.evaluate((r) => window.worldgen.loadSaved(r), again ?? rec);
    await page.waitForFunction((y) => window.worldgenState.simYear.value === y, rec.year, { timeout: 30000 });
    const cont2 = await page.evaluate((y) => window.worldgen.advanceTo(y), rec.year + 30e6);
    check('a loaded world continues exactly like the original', cont1.fingerprint === cont2.fingerprint);
    check('works with service workers blocked', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // ================================================================ offline (service worker)
  if (!process.env.BASE_URL || process.env.BASE_URL.startsWith('https:')) {
    const { context, page } = await newPage(browser, { viewport: { width: 1280, height: 720 } });
    await page.goto(BASE);
    await waitReady(page);
    const swOk = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(r, 15000))]);
      return !!(await navigator.serviceWorker.getRegistration());
    });
    check('service worker installs', swOk);
    if (swOk) {
      await page.reload();
      await waitReady(page);
      await context.setOffline(true);
      await page.reload();
      let offlineOk = true;
      try {
        await waitReady(page, 60000);
      } catch {
        offlineOk = false;
      }
      check('works offline after the first visit', offlineOk);
      await context.setOffline(false);
    }
    const manifest = await page.evaluate(async () => {
      const href = document.querySelector('link[rel=manifest]')?.getAttribute('href');
      if (!href) return null;
      const m = await (await fetch(href)).json();
      const icons = await Promise.all(m.icons.map(async (i) => (await fetch(new URL(i.src, new URL(href, location.href)))).ok));
      return { name: m.name, display: m.display, icons: icons.every(Boolean), n: icons.length };
    });
    check('manifest is installable (name, standalone, icons load)', manifest && manifest.name && manifest.display === 'standalone' && manifest.icons, JSON.stringify(manifest));
    await context.close();
  }
} catch (err) {
  check('e2e run finished without an exception', false, String(err?.stack ?? err).slice(0, 800));
} finally {
  await browser.close();
  if (server) server.kill();
}

const failed = results.filter((r) => !r.ok);
const report = {
  date: new Date().toISOString(),
  gl: SOFTWARE_GL.length ? 'SwiftShader (software); frame times do not represent the reference devices' : 'hardware',
  base: BASE,
  passed: results.length - failed.length,
  failed: failed.length,
  results,
  measurements,
};
writeFileSync(join(OUT, 'e2e-report.json'), JSON.stringify(report, null, 2));
console.log(`\n${report.passed} passed, ${report.failed} failed. Report: docs/screenshots/${MILESTONE}/e2e-report.json`);
process.exit(failed.length ? 1 : 0);
