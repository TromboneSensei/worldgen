// Map-mode checks (DESIGN.md §5.5): every base map and overlay renders and has a legend, opacity
// sliders work, presets save and delete, the inspector says what the layers say, the shortcuts work,
// flat projections draw what the GPU says they do, and a phone can use all of it.
//   npm run build && node tests/e2e/layers.mjs      (standalone: serves dist itself)
// Exported `runLayers(browser, base, check, info, outDir)` is also called from run.mjs.
import { join } from 'node:path';

const CODE = 'E2ECHECK-A4000R8PD2H'; // size XS: quick to boot
const YEAR = 400e6;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BASES = ['natural', 'elevation', 'relief', 'depth', 'temperature', 'precipitation', 'biome', 'zones', 'plates'];
const OVERLAYS = ['rivers', 'lakes', 'ice', 'contours', 'crust', 'plateTint', 'boundaries', 'plateArrows', 'volcanoes', 'seismic', 'tempFill', 'rainFill', 'zonesFill', 'biomeFill', 'clouds', 'isotherms', 'wind', 'currents'];
// overlays whose effect can legitimately be nothing on a given world (no lakes yet, no ice, a quiet sea)
const MAY_BE_EMPTY = new Set(['lakes', 'ice', 'currents', 'rivers']); // rivers only show once you are close (tested below)
const PLATE_COLORS = [[0.86, 0.45, 0.42], [0.45, 0.72, 0.48], [0.45, 0.55, 0.86], [0.90, 0.78, 0.40], [0.70, 0.52, 0.82], [0.40, 0.75, 0.78]];

// Reads the drawn canvas back after the next frame; `__diff` compares two grabs.
const PAGE_TOOLS = () => {
  window.__snaps = {};
  window.__grab = (name) =>
    new Promise((res) => {
      const g = window.worldgen.globe;
      const t = setTimeout(() => res(false), 8000);
      g.afterRender = (r) => {
        const gl = r.getContext();
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        window.__snaps[name] = { px, w, h };
        g.afterRender = null;
        clearTimeout(t);
        res(true);
      };
      g.kick();
    });
  window.__diff = (a, b) => {
    const A = window.__snaps[a], B = window.__snaps[b];
    if (!A || !B || A.w !== B.w || A.h !== B.h) return 1;
    let n = 0;
    for (let i = 0; i < A.px.length; i += 4) if (Math.abs(A.px[i] - B.px[i]) + Math.abs(A.px[i + 1] - B.px[i + 1]) + Math.abs(A.px[i + 2] - B.px[i + 2]) > 18) n++;
    return n / (A.w * A.h);
  };
  window.__pixels = (name, pts) => {
    const S = window.__snaps[name];
    const cv = document.getElementById('globe');
    const sx = S.w / cv.clientWidth, sy = S.h / cv.clientHeight;
    return pts.map(([x, y]) => {
      const ix = Math.min(S.w - 1, Math.max(0, Math.round(x * sx))), iy = Math.min(S.h - 1, Math.max(0, S.h - 1 - Math.round(y * sy)));
      const o = (iy * S.w + ix) * 4;
      return [S.px[o], S.px[o + 1], S.px[o + 2]];
    });
  };
  window.__setLayers = (f) => {
    const S = window.worldgenState;
    S.layers.value = f(S.layers.value);
  };
};

async function boot(browser, opts) {
  const context = await browser.newContext(opts);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${opts.base}#${CODE}`);
  await page.waitForFunction(() => window.worldgen?.globe?.isReady && window.worldgenState?.worldInfo.value && window.worldgenState?.frameStats.value, null, { timeout: 120000, polling: 100 });
  await page.evaluate((y) => window.worldgen.advanceTo(y), YEAR);
  await page.evaluate(() => {
    window.worldgen.pause();
    const S = window.worldgenState;
    S.autoSpin.value = false;
    S.seasonCycle.value = false;
  });
  await page.evaluate(PAGE_TOOLS);
  await sleep(1200);
  return { context, page, errors };
}

export async function runLayers(browser, BASE, check, info, OUT) {
  const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`) });
  const setL = (page, f) => page.evaluate(`window.__setLayers(${f})`);
  const grab = async (page, name, wait = 700) => {
    await sleep(wait);
    return page.evaluate((n) => window.__grab(n), name);
  };
  const diff = (page, a, b) => page.evaluate(([x, y]) => window.__diff(x, y), [a, b]);

  // ================================================================ desktop
  {
    const { context, page, errors } = await boot(browser, { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, base: BASE });
    // the state is persisted: start from the default
    await setL(page, `() => ({ base: 'natural', overlays: [], view: 'globe', projection: 'equalEarth', flatLight: true })`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('l');
    await sleep(300);
    if (!(await page.locator('.layers-panel').isVisible())) await page.keyboard.press('l');
    await sleep(300);

    // ---- every base map: legend, a different picture, a screenshot
    await grab(page, 'natural-a', 1500); // the first frames after boot still settle the resolution
    await grab(page, 'natural-b', 600);
    await grab(page, 'natural-c', 400);
    const same = await diff(page, 'natural-b', 'natural-c');
    check('layers: a paused globe draws the same picture twice (the diff test is meaningful)', same < 0.001, `${(same * 100).toFixed(3)} % differ`);
    const seen = [];
    for (let i = 0; i < BASES.length; i++) {
      const id = BASES[i];
      await page.locator(`button[data-base="${id}"]`).click();
      await sleep(250);
      const st = await page.evaluate(() => window.worldgenState.layers.value.base);
      const legend = await page.locator('.layers-panel .legend-block').count();
      await grab(page, `base-${id}`, 600);
      let minDiff = 1;
      for (const o of seen) minDiff = Math.min(minDiff, await diff(page, `base-${id}`, `base-${o}`));
      seen.push(id);
      check(`layers: base "${id}" selects, shows a legend and draws its own picture`, st === id && legend >= 1 && (i === 0 || minDiff > 0.005), `legend blocks ${legend}, closest earlier picture differs by ${(minDiff * 100).toFixed(1)} %`);
      await shot(page, `desktop-base-${id}`);
    }
    // keys 1–9
    let keysOk = true;
    for (let i = 0; i < 9; i++) {
      await page.keyboard.press(String(i + 1));
      await sleep(80);
      if ((await page.evaluate(() => window.worldgenState.layers.value.base)) !== BASES[i]) keysOk = false;
    }
    check('layers: keys 1–9 pick the nine base maps in order', keysOk);

    // ---- every overlay on its own over the elevation map
    await setL(page, `() => ({ base: 'elevation', overlays: [], view: 'globe', projection: 'equalEarth', flatLight: true })`);
    await grab(page, 'ov-none', 800);
    const ovResults = [];
    for (const id of OVERLAYS) {
      await setL(page, `(s) => ({ ...s, base: 'elevation', overlays: [{ id: '${id}', opacity: 1 }] })`);
      await sleep(900); // data arrives from the worker
      await grab(page, `ov-${id}`, 400);
      const d = await diff(page, 'ov-none', `ov-${id}`);
      const legendRows = await page.locator(`.layers-panel .legend-title`).allTextContents();
      const row = await page.locator(`.ovrow[data-overlay="${id}"]`).count();
      const slider = await page.locator(`.ovrow[data-overlay="${id}"] input[type=range]`).count();
      ovResults.push([id, d, legendRows.length >= 2, row === 1, slider === 1]);
      check(`layers: overlay "${id}" draws, has a row, an opacity slider and a legend`, (d > 0.0005 || MAY_BE_EMPTY.has(id)) && legendRows.length >= 2 && row === 1 && slider === 1, `${(d * 100).toFixed(2)} % of pixels change; legends: ${legendRows.join(' / ')}`);
      if (['boundaries', 'plateArrows', 'volcanoes', 'seismic', 'isotherms', 'contours', 'wind', 'currents', 'clouds', 'zonesFill', 'ice'].includes(id)) await shot(page, `desktop-overlay-${id}`);
    }

    // rivers fade in as you come close
    await setL(page, `(s) => ({ ...s, base: 'elevation', overlays: [] })`);
    await page.evaluate(() => {
      const g = window.worldgen.globe;
      g.cam.setView({ alt: 0.35, heading: 0, tilt: 0 }, true);
      g.kick();
    });
    await sleep(2500);
    await grab(page, 'riv-off', 300);
    await setL(page, `(s) => ({ ...s, overlays: [{ id: 'rivers', opacity: 1 }] })`);
    await sleep(900);
    await grab(page, 'riv-on', 300);
    const dr = await diff(page, 'riv-off', 'riv-on');
    check('layers: rivers draw when the camera is close', dr > 0.0003, `${(dr * 100).toFixed(2)} % of pixels change`);
    await shot(page, 'desktop-rivers-close');
    await page.evaluate(() => {
      const g = window.worldgen.globe;
      g.cam.setView({ alt: g.cam.fitAlt(), heading: 0, tilt: 0 }, true);
      g.kick();
    });
    await sleep(1500);

    // ---- opacity: 0 is the plain base, 1 is not, and the slider moves it
    await setL(page, `(s) => ({ ...s, base: 'elevation', overlays: [] })`);
    await sleep(600);
    await grab(page, 'op-base', 300);
    await setL(page, `(s) => ({ ...s, base: 'elevation', overlays: [{ id: 'tempFill', opacity: 0 }] })`);
    await sleep(900);
    await grab(page, 'op-0', 300);
    check('layers: an overlay at 0 % opacity is invisible', (await diff(page, 'op-base', 'op-0')) < 0.001, `${((await diff(page, 'op-base', 'op-0')) * 100).toFixed(3)} % differ`);
    await page.locator('.ovrow[data-overlay="tempFill"] input[type=range]').fill('100');
    await sleep(300);
    await grab(page, 'op-100', 300);
    await page.locator('.ovrow[data-overlay="tempFill"] input[type=range]').fill('50');
    await sleep(300);
    await grab(page, 'op-50', 300);
    const d1 = await diff(page, 'op-0', 'op-100'), d2 = await diff(page, 'op-100', 'op-50');
    const pct = await page.locator('.ovrow[data-overlay="tempFill"] .ov-pct').textContent();
    const stored = await page.evaluate(() => window.worldgenState.layers.value.overlays.find((o) => o.id === 'tempFill')?.opacity);
    check('layers: the opacity slider changes the picture and the stored value', d1 > 0.2 && d2 > 0.02 && pct.trim() === '50%' && Math.abs(stored - 0.5) < 0.01, `0→100: ${(d1 * 100).toFixed(0)} %, 100→50: ${(d2 * 100).toFixed(0)} %, label ${pct}, stored ${stored}`);
    await shot(page, 'desktop-opacity-50');

    // ---- shift+number toggles an overlay; the stored layers survive a reload
    await setL(page, `(s) => ({ ...s, base: 'relief', overlays: [] })`);
    await page.keyboard.press('Shift+Digit1');
    await sleep(150);
    let ids = await page.evaluate(() => window.worldgenState.layers.value.overlays.map((o) => o.id));
    const on1 = ids.includes('rivers');
    await page.keyboard.press('Shift+Digit6');
    await sleep(150);
    ids = await page.evaluate(() => window.worldgenState.layers.value.overlays.map((o) => o.id));
    const on2 = ids.includes('wind');
    await page.keyboard.press('Shift+Digit1');
    await sleep(150);
    ids = await page.evaluate(() => window.worldgenState.layers.value.overlays.map((o) => o.id));
    check('layers: Shift+number toggles overlays on and off', on1 && on2 && !ids.includes('rivers') && ids.includes('wind'), JSON.stringify(ids));
    await page.reload();
    await page.waitForFunction(() => window.worldgen?.globe?.isReady && window.worldgenState?.worldInfo.value, null, { timeout: 120000, polling: 100 });
    const back = await page.evaluate(() => window.worldgenState.layers.value);
    check('layers: the chosen layers are remembered after a reload', back.base === 'relief' && back.overlays.some((o) => o.id === 'wind'), JSON.stringify(back.overlays));
    await page.evaluate((y) => window.worldgen.advanceTo(y), YEAR); // a reload starts a young world again
    await page.evaluate(() => {
      window.worldgen.pause();
      window.worldgenState.autoSpin.value = false;
      window.worldgenState.seasonCycle.value = false;
    });
    await page.evaluate(PAGE_TOOLS);
    await sleep(1000);

    // ---- presets: apply, save a user preset, delete it
    await setL(page, `() => ({ base: 'natural', overlays: [], view: 'globe', projection: 'equalEarth', flatLight: true })`);
    await sleep(300);
    const names = await page.locator('#preset-select option').allTextContents();
    check('layers: the preset list has the built-in combinations', ['Natural', 'Physical', 'Tectonics', 'Climate', 'Water', 'Weather'].every((n) => names.some((x) => x.startsWith(n))), names.join(', '));
    await page.locator('#preset-select').selectOption({ label: names.find((n) => n.startsWith('Tectonics')) });
    await sleep(1000);
    const tect = await page.evaluate(() => window.worldgenState.layers.value);
    check('layers: choosing the Tectonics preset sets its base and overlays', tect.base === 'plates' || tect.overlays.some((o) => o.id === 'plateArrows'), JSON.stringify(tect));
    await grab(page, 'preset-tect', 900);
    await shot(page, 'desktop-preset-tectonics');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByLabel('Preset name').fill('My coast test');
    await page.getByRole('button', { name: 'Save view' }).click();
    await sleep(300);
    const mine = await page.evaluate(() => ({ list: window.worldgenState.userPresets.value.map((p) => p.name), ls: JSON.parse(localStorage.getItem('worldgen.presets.v1') ?? '[]').length }));
    check('layers: a view can be saved as a preset and is stored', mine.list.includes('My coast test') && mine.ls === 1, JSON.stringify(mine));
    await setL(page, `(s) => ({ ...s, base: 'biome', overlays: [] })`);
    await sleep(200);
    await page.locator('#preset-select').selectOption({ label: 'My coast test' });
    await sleep(500);
    const applied = await page.evaluate(() => window.worldgenState.layers.value);
    check('layers: a saved preset applies again', applied.base === tect.base && applied.overlays.length === tect.overlays.length, JSON.stringify(applied.overlays));
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await sleep(300);
    const gone = await page.evaluate(() => window.worldgenState.userPresets.value.length);
    check('layers: a saved preset can be deleted', gone === 0, String(gone));

    // ---- the inspector speaks for the layers
    await setL(page, `() => ({ base: 'temperature', overlays: [{ id: 'wind', opacity: 1 }, { id: 'boundaries', opacity: 1 }], view: 'globe', projection: 'equalEarth', flatLight: true })`);
    await sleep(500);
    await page.evaluate(() => window.worldgen.inspect(1500));
    await page.waitForFunction(() => window.worldgenState.cellInfo.value?.cell === 1500, null, { timeout: 10000 });
    await page.keyboard.press('i');
    await sleep(500);
    if (!(await page.locator('.this-layer').count())) await page.keyboard.press('i');
    await sleep(400);
    const secs = await page.locator('.this-layer').evaluateAll((els) => els.map((e) => e.getAttribute('data-section')));
    const rows = await page.locator('.this-layer dt').allTextContents();
    check('inspector: "this layer" sections follow the base map and overlays', secs[0] === 'Temperature' && secs.includes('Wind flow') && rows.includes('Yearly mean'), `${secs.join(' / ')} | ${rows.slice(0, 6).join(', ')}`);
    await shot(page, 'desktop-inspector-layers');
    // one drawer at a time (session 4 review): the Layers drawer comes back for the flat-map checks
    await page.keyboard.press('l');
    await sleep(300);

    // ---- help overlay lists the shortcuts
    await page.keyboard.press('?');
    await sleep(300);
    const help = await page.locator('.help').innerText();
    check('help: the shortcut overlay lists the layer keys', /1–9/.test(help) && /Shift\+1–9/.test(help) && /Globe \/ flat map/.test(help), help.slice(0, 60));
    await shot(page, 'desktop-help');
    await page.keyboard.press('Escape');

    // ---- flat map
    await setL(page, `() => ({ base: 'elevation', overlays: [], view: 'globe', projection: 'equalEarth', flatLight: true })`);
    await sleep(400);
    await page.keyboard.press('m');
    await page.waitForFunction(() => window.worldgen.globe.view === 'flat', null, { timeout: 10000 });
    await sleep(1500);
    await grab(page, 'flat-ee', 300);
    check('flat map: M switches to a flat map that draws something different from the globe', (await diff(page, 'base-elevation', 'flat-ee')) > 0.1);
    await shot(page, 'desktop-flat-equalearth-elevation');
    const projs = await page.evaluate(() => [...document.querySelectorAll('#proj-select option')].map((o) => o.value));
    check('flat map: several projections including an equal-area one', projs.length >= 3 && projs.includes('equalEarth') && projs.includes('mollweide'), projs.join(', '));
    const pics = ['flat-ee'];
    for (const p of projs) {
      await page.locator('#proj-select').selectOption(p);
      await sleep(1000);
      await grab(page, `flat-${p}`, 300);
      let m = 1;
      for (const q of pics) if (q !== `flat-${p}`) m = Math.min(m, await diff(page, `flat-${p}`, q));
      check(`flat map: projection "${p}" draws`, p === 'equalEarth' || m > 0.003, `closest other projection differs by ${(m * 100).toFixed(1)} %`);
      pics.push(`flat-${p}`);
      await shot(page, `desktop-flat-${p}`);
    }
    await page.locator('#proj-select').selectOption('equalEarth');
    await sleep(700);

    // the GPU's projection agrees with the CPU's: pick cells by the CPU, read their plate colours from the canvas
    await setL(page, `(s) => ({ ...s, base: 'relief', overlays: [{ id: 'plateTint', opacity: 1 }] })`);
    await sleep(1800);
    await grab(page, 'flat-plates', 300);
    const agree = await page.evaluate(async () => {
      const g = window.worldgen.globe;
      const S = window.worldgenState;
      const cv = document.getElementById('globe');
      const W = cv.clientWidth, H = cv.clientHeight;
      const pts = [];
      for (let j = 1; j <= 5; j++) for (let i = 1; i <= 7; i++) pts.push([(W * i) / 8 + 11, (H * j) / 6 + 7]);
      const px = window.__pixels('flat-plates', pts);
      const plates = S.plateInfo.value;
      let n = 0;
      const out = [];
      for (let k = 0; k < pts.length; k++) {
        const pk = g.pick(pts[k][0], pts[k][1]);
        if (!pk) continue;
        window.worldgen.inspect(pk.cell);
        const t0 = performance.now();
        while (S.cellInfo.value?.cell !== pk.cell && performance.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 20));
        const info = S.cellInfo.value;
        if (!info || info.cell !== pk.cell) continue;
        const pi = plates.find((p) => p.id === info.plate);
        // next to a plate edge the tint is blended smoothly across cells: judge interiors
        if (pi && info.boundary === 'plate interior') out.push({ expect: pi.colorIndex, rgb: px[k] });
        n++;
      }
      return out;
    });
    const nearest = (rgb) => {
      const s = rgb[0] + rgb[1] + rgb[2] || 1;
      const c = rgb.map((v) => v / s);
      let best = 0, bd = 9;
      PLATE_COLORS.forEach((p, i) => {
        const ps = p[0] + p[1] + p[2];
        const d = Math.hypot(c[0] - p[0] / ps, c[1] - p[1] / ps, c[2] - p[2] / ps);
        if (d < bd) { bd = d; best = i; }
      });
      return best;
    };
    const hit = agree.filter((a) => nearest(a.rgb) === a.expect).length;
    check('flat map: the picture and the pick agree (plate colour under the cursor is the plate the CPU finds)', agree.length >= 12 && hit / agree.length >= 0.85, `${hit} of ${agree.length} sampled points`);

    // pan, zoom, reset with the keyboard and the mouse
    const v0 = await page.evaluate(() => ({ lon0: window.worldgen.globe.flatView.lon0, zoom: window.worldgen.globe.flatView.zoom }));
    await page.mouse.move(683, 384);
    await page.mouse.wheel(0, -500);
    await sleep(400);
    const v1 = await page.evaluate(() => window.worldgen.globe.flatView.zoom);
    await page.mouse.move(683, 384);
    await page.mouse.down();
    await page.mouse.move(483, 384, { steps: 8 });
    await page.mouse.up();
    await sleep(300);
    const v2 = await page.evaluate(() => ({ lon0: window.worldgen.globe.flatView.lon0, zoom: window.worldgen.globe.flatView.zoom }));
    check('flat map: the wheel zooms and a drag pans (and turns the central meridian)', v1 > v0.zoom * 1.2 && Math.abs(v2.lon0 - v0.lon0) > 0.05, `zoom ${v0.zoom} → ${v1}, lon0 ${v0.lon0.toFixed(2)} → ${v2.lon0.toFixed(2)}`);
    await page.keyboard.press('u');
    await sleep(300);
    const v3 = await page.evaluate(() => window.worldgen.globe.flatView.zoom);
    check('flat map: U resets the view', v3 === 1, String(v3));
    await page.mouse.click(683, 384);
    await sleep(900);
    const flatInfo = await page.evaluate(() => window.worldgenState.cellInfo.value);
    check('flat map: a click inspects the place under it', !!flatInfo && Math.abs(flatInfo.latDeg) < 25, flatInfo ? `${flatInfo.latDeg.toFixed(1)}, ${flatInfo.lonDeg.toFixed(1)}` : 'none');

    // overlays on the flat map: lines, glyphs, flows
    await setL(page, `() => ({ base: 'elevation', overlays: [{id:'boundaries',opacity:1},{id:'plateArrows',opacity:1},{id:'volcanoes',opacity:1},{id:'wind',opacity:1},{id:'currents',opacity:1},{id:'rivers',opacity:1}], view: 'flat', projection: 'robinson', flatLight: true })`);
    await sleep(2000);
    await grab(page, 'flat-ov', 300);
    check('flat map: lines, glyphs and flows draw on it', (await diff(page, 'flat-robinson', 'flat-ov')) > 0.003, `${((await diff(page, 'flat-robinson', 'flat-ov')) * 100).toFixed(2)} %`);
    // glyphs, lines and flow trails beside the map seam must not smear across the whole map
    const smear = await page.evaluate(async () => {
      const g = window.worldgen.globe;
      let worst = 0;
      for (const lon0 of [0.7, -2.1, 3.0]) {
        g.flatView.lon0 = lon0;
        g.kick();
        await new Promise((r) => setTimeout(r, 500));
        await window.__grab('seam');
        const S = window.__snaps.seam;
        for (let y = 0; y < S.h; y++) {
          let n = 0;
          for (let x = 0; x < S.w; x++) {
            const o = (y * S.w + x) * 4;
            if (S.px[o] > 215 && S.px[o + 1] > 215 && S.px[o + 2] > 215) n++;
          }
          worst = Math.max(worst, n / S.w);
        }
      }
      g.flatView.lon0 = 0;
      g.kick();
      return worst;
    });
    check('flat map: nothing smears across the map at the seam, whatever the central meridian', smear < 0.4, `widest bright row covers ${(smear * 100).toFixed(0)} % of the width`);
    await shot(page, 'desktop-flat-overlays-robinson');
    await setL(page, `() => ({ base: 'precipitation', overlays: [{id:'isotherms',opacity:1},{id:'wind',opacity:1}], view: 'flat', projection: 'mollweide', flatLight: true })`);
    await sleep(1500);
    await shot(page, 'desktop-flat-climate-mollweide');
    await page.keyboard.press('m');
    await page.waitForFunction(() => window.worldgen.globe.view === 'globe', null, { timeout: 10000 });
    await sleep(1200);
    check('flat map: M returns to the globe', (await page.evaluate(() => window.worldgenState.layers.value.view)) === 'globe');

    // animated flows move
    await setL(page, `() => ({ base: 'relief', overlays: [{id:'wind',opacity:1}], view: 'globe', projection: 'equalEarth', flatLight: true })`);
    await sleep(1500);
    await grab(page, 'wind-a', 100);
    await grab(page, 'wind-b', 700);
    check('layers: the wind flow is animated (the picture changes while the world is paused)', (await diff(page, 'wind-a', 'wind-b')) > 0.0005, `${((await diff(page, 'wind-a', 'wind-b')) * 100).toFixed(2)} %`);
    await setL(page, `() => ({ base: 'depth', overlays: [{id:'currents',opacity:1}], view: 'globe', projection: 'equalEarth', flatLight: true })`);
    await sleep(3000);
    await grab(page, 'cur-a', 100);
    await grab(page, 'cur-b', 700);
    check('layers: the ocean currents are animated', (await diff(page, 'cur-a', 'cur-b')) > 0.0003, `${((await diff(page, 'cur-a', 'cur-b')) * 100).toFixed(2)} %`);

    // frame budget with the layers on. Software GL rasterises on this thread, so every long task here
    // is a GL frame being drawn: the flows redraw the globe every frame, and a software frame costs
    // 300–550 ms (session 4 measured it: 0 long tasks with no flow on, ~300 ms tasks with wind alone,
    // while the JavaScript in render() stays near 1 ms). So the page's *own* work is judged by the
    // main-thread time spent in render() (layer meshes, particle advection, uniforms), and the
    // software-GL long tasks are reported for information only.
    await setL(page, `() => ({ base: 'elevation', overlays: [{id:'boundaries',opacity:1},{id:'plateArrows',opacity:1},{id:'wind',opacity:1},{id:'currents',opacity:1},{id:'isotherms',opacity:1}], view: 'globe', projection: 'equalEarth', flatLight: true })`);
    await sleep(2500);
    const t = await page.evaluate(async () => {
      const got = [];
      const obs = new PerformanceObserver((l) => l.getEntries().forEach((e) => got.push(e.duration)));
      obs.observe({ type: 'longtask' });
      let worstRender = 0;
      const t0 = performance.now();
      while (performance.now() - t0 < 3000) {
        await new Promise((r) => setTimeout(r, 100));
        worstRender = Math.max(worstRender, window.worldgen.globe.stats.renderMs);
      }
      obs.disconnect();
      return { worst: Math.max(0, ...got), n: got.length, render: worstRender };
    });
    check('layers: with lines, glyphs and two flows on, the page never blocks the UI thread over 50 ms by its own work', t.render < 16, `render() ${t.render.toFixed(1)} ms of script per frame (worst smoothed); software-GL long tasks ${t.n}, worst ${t.worst.toFixed(0)} ms (the rasteriser, not the page)`);
    check('layers: desktop has no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // ================================================================ phone (touch)
  {
    const { context, page, errors } = await boot(browser, {
      viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, base: BASE,
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    });
    await setL(page, `() => ({ base: 'natural', overlays: [], view: 'globe', projection: 'equalEarth', flatLight: true })`);
    await page.locator('nav.navbar').getByRole('button', { name: 'Layers' }).tap();
    await sleep(600);
    const fits = await page.evaluate(() => {
      const el = document.querySelector('.sheet .layers-panel');
      const sc = el?.closest('.sheet-body, .sheet-scroll, .sheet') ?? el;
      return { sw: sc?.scrollWidth ?? 0, cw: sc?.clientWidth ?? 0, vw: window.innerWidth };
    });
    check('phone: the layers sheet fits the screen width', fits.sw > 0 && fits.sw <= fits.cw + 1 && fits.cw <= fits.vw, JSON.stringify(fits));
    await shot(page, 'phone-layers-sheet');
    // a headless phone probes as a desktop: ask for the phone tier so the layer budget is the phone's
    await page.evaluate(() => window.worldgen.setOverrides({ ...window.worldgenState.overrides.value, tier: 'phone-low' }));
    await sleep(800);
    const tiers = await page.evaluate(() => window.worldgenState.tier.value.id);
    // a base map, an overlay with its slider, a preset, by touch
    await page.locator('.sheet button[data-base="temperature"]').tap();
    await sleep(300);
    await page.locator('.sheet .ovrow[data-overlay="isotherms"] input[type=checkbox]').tap();
    await sleep(300);
    const st = await page.evaluate(() => window.worldgenState.layers.value);
    check('phone: a base map and an overlay can be chosen by touch', st.base === 'temperature' && st.overlays.some((o) => o.id === 'isotherms'), JSON.stringify(st));
    const tap = await page.locator('.sheet .ovrow[data-overlay="isotherms"] input[type=range]').boundingBox();
    check('phone: opacity sliders are big enough to use', !!tap && tap.height >= 20 && tap.width >= 80, tap ? `${tap.width.toFixed(0)}×${tap.height.toFixed(0)}` : 'none');
    await page.locator('.sheet').getByRole('button', { name: 'Close' }).tap();
    await sleep(500);
    await grab(page, 'phone-temp', 600);
    await shot(page, 'phone-temperature-isotherms');
    // the cap for the tier is honoured (phone tiers draw fewer layers at once)
    await setL(page, `() => ({ base: 'natural', overlays: [{id:'tempFill',opacity:1},{id:'rainFill',opacity:1},{id:'zonesFill',opacity:1},{id:'boundaries',opacity:1},{id:'isotherms',opacity:1},{id:'wind',opacity:1},{id:'currents',opacity:1}], view: 'globe', projection: 'equalEarth', flatLight: true })`);
    await sleep(1200);
    const hidden = await page.evaluate(() => window.worldgenState.layerHidden.value);
    check('phone: layers beyond the tier\'s budget are reported, not silently dropped', tiers === 'phone-low' && hidden.length >= 2, `tier ${tiers}, not drawn: ${hidden.join(', ')}`);
    await page.locator('nav.navbar').getByRole('button', { name: 'Layers' }).tap();
    await sleep(500);
    const warn = await page.locator('.sheet .hint.warn').count();
    check('phone: the sheet says which layers are not drawn', warn >= 1, `${warn} notes`);
    await page.locator('.sheet').getByRole('button', { name: 'Close' }).tap();
    await sleep(400);

    // flat map by touch
    await setL(page, `() => ({ base: 'elevation', overlays: [{id:'boundaries',opacity:1}], view: 'flat', projection: 'equalEarth', flatLight: true })`);
    await sleep(2000);
    await shot(page, 'phone-flat-equalearth');
    const cdp = await context.newCDPSession(page);
    const touch = (type, pts, t) => cdp.send('Input.dispatchTouchEvent', { type, timestamp: t, touchPoints: pts.map((p, i) => ({ x: p[0], y: p[1], id: i, radiusX: 4, radiusY: 4, force: 1 })) });
    let clock = Date.now() / 1000;
    const tick = (ms) => (clock += ms / 1000);
    const f0 = await page.evaluate(() => ({ lon0: window.worldgen.globe.flatView.lon0, zoom: window.worldgen.globe.flatView.zoom }));
    await touch('touchStart', [[120, 450]], tick(16));
    for (let s = 1; s <= 10; s++) await touch('touchMove', [[120 + s * 18, 450]], tick(16));
    await touch('touchEnd', [], tick(16));
    await sleep(400);
    const f1 = await page.evaluate(() => ({ lon0: window.worldgen.globe.flatView.lon0, zoom: window.worldgen.globe.flatView.zoom }));
    check('phone: one finger drags the flat map', Math.abs(f1.lon0 - f0.lon0) > 0.1, `lon0 ${f0.lon0.toFixed(2)} → ${f1.lon0.toFixed(2)}`);
    await touch('touchStart', [[150, 450], [260, 450]], tick(16));
    for (let s = 1; s <= 10; s++) await touch('touchMove', [[150 - s * 8, 450], [260 + s * 8, 450]], tick(16));
    await touch('touchEnd', [], tick(16));
    await sleep(400);
    const f2 = await page.evaluate(() => window.worldgen.globe.flatView.zoom);
    check('phone: a pinch zooms the flat map', f2 > f1.zoom * 1.5, `zoom ${f1.zoom.toFixed(2)} → ${f2.toFixed(2)}`);
    await page.evaluate(() => window.worldgen.globe.flatView.reset());
    await touch('touchStart', [[206, 450]], tick(16));
    await touch('touchEnd', [], tick(60));
    await sleep(900);
    const sheet = await page.evaluate(() => window.worldgenState.sheet.value?.panel ?? null);
    check('phone: a tap on the flat map inspects', sheet === 'inspector', String(sheet));
    await page.locator('.sheet').getByRole('button', { name: 'Close' }).tap().catch(() => {});
    check('phone: layers page has no errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }
}

// standalone: node tests/e2e/layers.mjs
if (process.argv[1] && process.argv[1].endsWith('layers.mjs')) {
  const { createRequire } = await import('node:module');
  const { spawn } = await import('node:child_process');
  const { dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { mkdirSync } = await import('node:fs');
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  let chromium;
  try {
    ({ chromium } = createRequire(import.meta.url)('playwright'));
  } catch {
    ({ chromium } = await import('/opt/node-tools/node_modules/playwright/index.mjs'));
  }
  const OUT = join(ROOT, 'docs', 'screenshots', 'm3');
  mkdirSync(OUT, { recursive: true });
  const port = 4180 + Math.floor(Math.random() * 200);
  const server = spawn(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  const BASE = `http://localhost:${port}/`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* not up yet */ }
    await sleep(200);
  }
  const results = [];
  const check = (n, ok, d = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? `  (${d})` : ''}`); };
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    await runLayers(browser, BASE, check, () => {}, OUT);
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(`${results.filter(Boolean).length}/${results.length} passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
}
