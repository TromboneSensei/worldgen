// Gesture checks for the "grab the globe" camera (DESIGN.md §5.2), with real touch events
// sent through the Chrome DevTools Protocol and hardware-style event timestamps.
//   npm run build && node tests/e2e/gestures.mjs
// Exported `runGestures(browser, base, check, info)` is also called from run.mjs.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CODE = 'E2ECHECK-A4000R8PD2H'; // size XS: quick to boot
const TOL_PX = 4;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runGestures(browser, BASE, check, info) {
  // ------------------------------------------------------------ phone (touch)
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);
  await page.goto(`${BASE}#${CODE}`);
  await page.waitForFunction(() => window.worldgen?.globe?.isReady && window.worldgenState?.worldInfo.value, null, { timeout: 120000, polling: 100 });
  await page.evaluate(() => {
    window.worldgen.pause();
    const cam = window.worldgen.globe.cam;
    // the last position the page has seen for each pointer: touch moves are delivered aligned to
    // animation frames, so a check must wait until the page has actually received the move
    window.__lp = {};
    const rec = (e) => (window.__lp[e.pointerId] = [e.clientX, e.clientY]);
    document.addEventListener('pointermove', rec, true);
    document.addEventListener('pointerdown', rec, true);
    window.__g = {
      // canvas offset so test coordinates (page CSS px) map to canvas pixels
      rect: () => {
        const r = document.getElementById('globe').getBoundingClientRect();
        return { x: r.left, y: r.top };
      },
      point: (x, y) => {
        const r = window.__g.rect();
        const p = cam.surfacePoint(x - r.x, y - r.y, window.worldgen.globe.groundRadiusAt(x - r.x, y - r.y));
        return [p.x, p.y, p.z];
      },
      err: (P, x, y) => {
        const r = window.__g.rect();
        const v = cam.up.clone().set(P[0], P[1], P[2]);
        const s = cam.project(v);
        return Math.hypot(s.x + r.x - x, s.y + r.y - y);
      },
      view: () => cam.view(),
      up: () => {
        const u = cam.up;
        return [u.x, u.y, u.z];
      },
      q: () => [cam.q.x, cam.q.y, cam.q.z, cam.q.w],
      set: (v) => {
        cam.setView(v, true);
        window.worldgen.globe.kick();
      },
    };
  });
  const view = () => page.evaluate(() => window.__g.view());
  const setView = (v) => page.evaluate((v) => window.__g.set(v), v);
  const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));

  // touch timestamps come from a virtual clock (a touchscreen's own), so software GL's late
  // delivery cannot change what a gesture looks like; a new gesture starts 400 ms after the last
  let clock = Date.now() / 1000;
  const sync = (pts) =>
    page
      .waitForFunction(
        (pts) => pts.every((p) => Object.values(window.__lp).some((q) => Math.abs(q[0] - p[0]) < 0.6 && Math.abs(q[1] - p[1]) < 0.6)),
        pts,
        { timeout: 4000, polling: 10 },
      )
      .catch(() => {});
  const touch = async (type, pts, advanceMs = type === 'touchStart' ? 400 : 16) => {
    clock += advanceMs / 1000;
    if (type === 'touchStart') await page.evaluate(() => (window.__lp = {}));
    await cdp.send('Input.dispatchTouchEvent', { type, timestamp: clock, touchPoints: pts.map((p, i) => ({ x: p[0], y: p[1], id: i, radiusX: 4, radiusY: 4, force: 1 })) });
    if (type !== 'touchEnd' && pts.length) await sync(pts);
  };
  /** One-finger drag; returns the worst distance between the grabbed point and the finger. */
  const drag = async (from, to, steps = 10, { release = true, pauseMs = 0 } = {}) => {
    await touch('touchStart', [from]);
    const P = await page.evaluate(([x, y]) => window.__g.point(x, y), from);
    let worst = 0;
    for (let s = 1; s <= steps; s++) {
      const x = from[0] + ((to[0] - from[0]) * s) / steps, y = from[1] + ((to[1] - from[1]) * s) / steps;
      await touch('touchMove', [[x, y]]);
      worst = Math.max(worst, await page.evaluate(({ P, x, y }) => window.__g.err(P, x, y), { P, x, y }));
    }
    if (pauseMs) await touch('touchMove', [to], pauseMs);
    if (release) await touch('touchEnd', []);
    return worst;
  };

  // 1. the grabbed point stays under the finger, in all four directions, from many views
  const starts = [
    { name: 'equator, whole globe', v: { lat: 0.1, lon: 0.3, heading: 0, tilt: 0, alt: 2.6 } },
    { name: 'near the north pole', v: { lat: 1.5, lon: 2.0, heading: 0.4, tilt: 0, alt: 2.0 } },
    { name: 'near the south pole', v: { lat: -1.5, lon: -1.0, heading: -2.5, tilt: 0, alt: 2.0 } },
    { name: 'zoomed in', v: { lat: 0.6, lon: 1.0, heading: 0, tilt: 0, alt: 0.12 } },
    { name: 'zoomed in and tilted', v: { lat: -0.4, lon: 2.4, heading: 1.0, tilt: 1.0, alt: 0.15 } },
    { name: 'mid altitude, tilted', v: { lat: 0.9, lon: -2.0, heading: 0, tilt: 0.5, alt: 0.8 } },
  ];
  // low and steeply tilted over the highest land: the camera rests on exaggerated relief as tall
  // as its own height (session 2: a single rotation left the point up to 320 px off the finger
  // and a drag toward the horizon barely moved; DESIGN §5.2, the ground-radius rule)
  for (const [alt, tilt, label] of [[0.012, 1.0, 'low over high ground, tilted 57°'], [0.006, 1.4, 'very low over high ground, tilted 80°']]) {
    const v = await page.evaluate(([alt, tilt]) => {
      const g = window.worldgen.globe, a = g.lastFrame.texA, cf = g.lastFrame.texC, N = window.worldgenState.worldInfo.value.N;
      const E = [];
      for (let c = 0; c < N; c++) if (cf[c * 4 + 3] & 1) E.push([a[c * 4], c]);
      E.sort((p, q) => q[0] - p[0]);
      const d = g.toWorld(g.cellDirection(E.length ? E[Math.floor(E.length * 0.02)][1] : 0)).normalize();
      return { lat: Math.asin(d.y), lon: Math.atan2(d.x, d.z), heading: 1.0, tilt, alt };
    }, [alt, tilt]);
    starts.push({ name: label, v });
  }
  const cx = 206, cy = 520;
  // a 110 px drag covers ground in proportion to the altitude: a stalled direction moves ~0
  for (const st of starts) {
    let worst = 0, minMove = Infinity;
    for (const [dx, dy] of [[110, 0], [-110, 0], [0, 110], [0, -110]]) {
      await setView(st.v);
      await sleep(60);
      const u0 = await page.evaluate(() => window.__g.up());
      worst = Math.max(worst, await drag([cx - dx / 2, cy - dy / 2], [cx + dx / 2, cy + dy / 2], 10, { pauseMs: 120 }));
      const u1 = await page.evaluate(() => window.__g.up());
      minMove = Math.min(minMove, ang(u0, u1));
    }
    check(`grab: ${st.name}: point stays under the finger in all four directions`, worst <= TOL_PX && minMove > 0.02 * st.v.alt, `worst ${worst.toFixed(2)} px, least move ${(minMove * 57.3).toFixed(3)}° (floor ${(0.02 * st.v.alt * 57.3).toFixed(3)}°)`);
  }

  // 2. a long vertical drag crosses the pole without stalling
  {
    await setView({ lat: 0, lon: 0, heading: 0, tilt: 0, alt: 2.6 });
    await sleep(60);
    let total = 0, least = Infinity, worst = 0;
    for (let i = 0; i < 6; i++) {
      const u0 = await page.evaluate(() => window.__g.up());
      worst = Math.max(worst, await drag([cx, 380], [cx, 660], 12, { pauseMs: 120 }));
      const u1 = await page.evaluate(() => window.__g.up());
      const a = ang(u0, u1);
      total += a;
      least = Math.min(least, a);
    }
    check('grab: a vertical drag of more than 180° crosses the pole without stalling', total > Math.PI && least > 0.25 * (total / 6), `total ${(total * 57.3).toFixed(0)}°, smallest stroke ${(least * 57.3).toFixed(1)}°, worst ${worst.toFixed(2)} px`);
  }

  // 3. a drag that leaves the globe keeps turning it smoothly
  {
    await setView({ lat: 0.2, lon: 0.5, heading: 0, tilt: 0, alt: 9 });
    await sleep(60);
    await touch('touchStart', [[cx, cy]]);
    const steps = [];
    let prev = await page.evaluate(() => window.__g.up());
    let onGlobe = 0;
    for (let s = 1; s <= 25; s++) {
      await touch('touchMove', [[cx + s * 8, cy]]);
      const u = await page.evaluate(() => window.__g.up());
      steps.push(ang(prev, u));
      prev = u;
      const hit = await page.evaluate(([x, y]) => window.worldgen.globe.cam.hits(x - window.__g.rect().x, y - window.__g.rect().y), [cx + s * 8, cy]);
      if (hit) onGlobe = s;
    }
    await touch('touchMove', [[cx + 25 * 8, cy]], 150);
    await touch('touchEnd', []);
    const after = steps.slice(onGlobe);
    check('grab: a drag that leaves the globe continues smoothly', onGlobe > 2 && after.length >= 4 && Math.min(...after) > 0.002 && Math.max(...steps) < 0.45,
      `left the globe after step ${onGlobe}; ${after.length} steps beyond, each ${(Math.min(...after) * 57.3).toFixed(2)}–${(Math.max(...after) * 57.3).toFixed(2)}°; largest step ${(Math.max(...steps) * 57.3).toFixed(1)}°`);
  }

  // 4. pinch: altitude follows the fingers, the midpoint's ground stays under it, heading and tilt unchanged
  {
    await setView({ lat: 0.5, lon: 1.2, heading: 0.7, tilt: 0.2, alt: 2.4 });
    await sleep(60);
    const mx = 170, my = 470;
    const v0 = await view();
    await touch('touchStart', [[mx - 30, my], [mx + 30, my]]);
    const P = await page.evaluate(([x, y]) => window.__g.point(x, y), [mx, my]);
    let worst = 0;
    const errs = [];
    for (let s = 1; s <= 14; s++) {
      const h = 30 + (100 - 30) * (s / 14);
      await touch('touchMove', [[mx - h, my], [mx + h, my]]);
      const e = await page.evaluate(({ P, x, y }) => window.__g.err(P, x, y), { P, x: mx, y: my });
      errs.push(e.toFixed(1));
      worst = Math.max(worst, e);
    }
    if (process.env.DEBUG) console.log('pinch errors', errs.join(' '));
    const v1 = await view();
    await touch('touchEnd', []);
    const q0 = await page.evaluate(() => window.__g.q());
    await sleep(400);
    const q1 = await page.evaluate(() => window.__g.q());
    const dh = Math.abs(Math.atan2(Math.sin(v1.heading - v0.heading), Math.cos(v1.heading - v0.heading)));
    const ratio = v1.alt / v0.alt;
    // the lock takes the first 10 px of finger travel; from there the altitude follows 1:1
    check('pinch: zooms with the fingers, heading and tilt unchanged', ratio < 0.4 && ratio > 0.25 && dh < 0.01 && Math.abs(v1.tilt - v0.tilt) < 0.002,
      `alt ×${ratio.toFixed(3)} (fingers ×${(60 / 200).toFixed(2)}), heading Δ ${(dh * 57.3).toFixed(2)}°, tilt Δ ${(v1.tilt - v0.tilt).toFixed(4)}`);
    check('pinch: the midpoint\'s ground stays under the midpoint', worst <= TOL_PX, `worst ${worst.toFixed(2)} px`);
    const still = Math.max(...q0.map((x, i) => Math.abs(x - q1[i])));
    check('pinch: no fling after a pinch', still < 1e-6, `orientation change after release ${still.toExponential(1)}`);
  }

  // 5. fling: release velocity matches the finger; no fling after a pause
  {
    await setView({ lat: 0.1, lon: 0.4, heading: 0, tilt: 0, alt: 2.6 });
    await sleep(60);
    const from = [cx - 80, cy], to = [cx + 80, cy];
    await drag(from, to, 10); // 16 px per 16 ms = 1000 px/s
    const r = await page.evaluate(([x, y]) => {
      const g = window.worldgen.globe, cam = g.cam;
      const w = cam.flingVelocity;
      const rc = window.__g.rect();
      const P = cam.surfacePoint(x - rc.x, y - rc.y);
      const wl = w.length();
      if (wl === 0) return { speed: 0 };
      const dt = 0.002;
      const P2 = P.clone().applyAxisAngle(w.clone().normalize(), wl * dt);
      const a = cam.project(P), b = cam.project(P2);
      return { speed: Math.hypot(b.x - a.x, b.y - a.y) / dt };
    }, to);
    const finger = 16 / 0.016;
    check('fling: release velocity matches the finger', Math.abs(r.speed - finger) / finger < 0.2, `ground ${Math.round(r.speed)} px/s vs finger ${Math.round(finger)} px/s`);
    await sleep(300);
    await setView({ lat: 0.1, lon: 0.4, heading: 0, tilt: 0, alt: 2.6 });
    await drag(from, to, 10, { pauseMs: 120 });
    const w2 = await page.evaluate(() => window.worldgen.globe.cam.flingVelocity.length());
    check('fling: none when the finger paused before lifting', w2 === 0, `|ω| ${w2.toFixed(4)}`);
  }

  // 6. twist turns the view with the fingers; vertical two-finger drag tilts; neither mixes in the other
  {
    await setView({ lat: 0.3, lon: 0.2, heading: 0, tilt: 0, alt: 1.5 });
    await sleep(60);
    const mx = 206, my = 500, R = 70;
    const v0 = await view();
    await touch('touchStart', [[mx - R, my], [mx + R, my]]);
    const P = await page.evaluate(([x, y]) => window.__g.point(x, y), [mx, my]);
    let worst = 0;
    for (let s = 1; s <= 12; s++) {
      const a = (s / 12) * (Math.PI / 4);
      await touch('touchMove', [[mx - R * Math.cos(a), my - R * Math.sin(a)], [mx + R * Math.cos(a), my + R * Math.sin(a)]]);
      worst = Math.max(worst, await page.evaluate(({ P, x, y }) => window.__g.err(P, x, y), { P, x: mx, y: my }));
    }
    await touch('touchEnd', []);
    const v1 = await view();
    const dh = Math.atan2(Math.sin(v1.heading - v0.heading), Math.cos(v1.heading - v0.heading));
    // fingers turned 45° clockwise on screen: the map turns with them, so north turns clockwise
    // and the view heading moves the other way
    check('twist: turns the view with the fingers about the midpoint', dh < -0.55 && dh > -0.85 && Math.abs(v1.alt / v0.alt - 1) < 0.02 && worst <= TOL_PX,
      `heading Δ ${(dh * 57.3).toFixed(1)}° for 45° of fingers, alt ×${(v1.alt / v0.alt).toFixed(3)}, midpoint worst ${worst.toFixed(2)} px`);

    await setView({ lat: 0.3, lon: 0.2, heading: 0, tilt: 0, alt: 0.5 });
    await sleep(60);
    const t0 = await view();
    await touch('touchStart', [[mx - 60, my], [mx + 60, my]]);
    for (let s = 1; s <= 12; s++) await touch('touchMove', [[mx - 60, my - s * 10], [mx + 60, my - s * 10]]);
    await touch('touchEnd', []);
    const t1 = await view();
    const dh2 = Math.abs(Math.atan2(Math.sin(t1.heading - t0.heading), Math.cos(t1.heading - t0.heading)));
    check('tilt: two fingers up tilt toward the horizon and nothing else', t1.tilt > t0.tilt + 0.3 && dh2 < 0.01 && Math.abs(t1.alt / t0.alt - 1) < 0.01,
      `tilt ${t0.tilt.toFixed(2)} → ${t1.tilt.toFixed(2)}, heading Δ ${(dh2 * 57.3).toFixed(2)}°, alt ×${(t1.alt / t0.alt).toFixed(3)}`);
  }

  // 7. two fingers to one: the remaining finger grabs where it is, with no jump
  {
    await setView({ lat: 0.2, lon: 0.9, heading: 0, tilt: 0, alt: 2.0 });
    await sleep(60);
    await touch('touchStart', [[150, 500], [260, 500]]);
    for (let s = 1; s <= 6; s++) await touch('touchMove', [[150 - s * 6, 500], [260 + s * 6, 500]]);
    const u0 = await page.evaluate(() => window.__g.up());
    // lift the second finger (a touch event that lists only the fingers still down)
    clock += 0.016;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', timestamp: clock, touchPoints: [{ x: 296, y: 500, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
    await sleep(100);
    const u1 = await page.evaluate(() => window.__g.up());
    const P = await page.evaluate(([x, y]) => window.__g.point(x, y), [114, 500]);
    let worst = 0;
    for (let s = 1; s <= 8; s++) {
      clock += 0.016;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', timestamp: clock, touchPoints: [{ x: 114 + s * 10, y: 500 + s * 4, id: 0, radiusX: 4, radiusY: 4, force: 1 }] });
      await sync([[114 + s * 10, 500 + s * 4]]);
      const e = await page.evaluate(({ P, x, y }) => window.__g.err(P, x, y), { P, x: 114 + s * 10, y: 500 + s * 4 });
      if (process.env.DEBUG) console.log('2→1 step', s, e.toFixed(2), JSON.stringify(await page.evaluate(() => window.__lp)));
      worst = Math.max(worst, e);
    }
    await touch('touchEnd', [], 120);
    check('two fingers to one: no jump, the remaining finger keeps its ground', ang(u0, u1) < 1e-6 && worst <= TOL_PX, `jump ${(ang(u0, u1) * 57.3).toFixed(4)}°, worst ${worst.toFixed(2)} px`);
  }

  // 8. taps: double tap zooms in, two-finger tap zooms out, double-tap-and-drag zooms one-handed
  {
    await setView({ lat: 0.2, lon: 0.9, heading: 0, tilt: 0, alt: 2.0 });
    await sleep(400); // longer than a double tap
    const a0 = (await view()).alt;
    await touch('touchStart', [[cx, cy]]);
    await touch('touchEnd', [], 50);
    await touch('touchStart', [[cx + 3, cy + 2]], 120); // second tap 120 ms later
    await touch('touchEnd', [], 50);
    await sleep(1200);
    const a1 = (await view()).alt;
    check('double tap zooms in', a1 < a0 * 0.6, `alt ${a0.toFixed(2)} → ${a1.toFixed(2)}`);
    await sleep(400);
    await touch('touchStart', [[cx - 50, cy], [cx + 50, cy]], 400);
    await touch('touchEnd', [], 60);
    await sleep(1200);
    const a2 = (await view()).alt;
    check('two-finger tap zooms out', a2 > a1 * 1.6, `alt ${a1.toFixed(2)} → ${a2.toFixed(2)}`);
    await touch('touchStart', [[cx, cy]], 400);
    await touch('touchEnd', [], 50);
    await touch('touchStart', [[cx, cy]], 120);
    for (let s = 1; s <= 10; s++) await touch('touchMove', [[cx, cy + s * 10]]);
    await touch('touchEnd', [], 100);
    const a3 = (await view()).alt;
    check('double-tap-and-drag zooms one-handed', a3 < a2 * 0.6, `alt ${a2.toFixed(2)} → ${a3.toFixed(2)}`);
  }

  // 9. tap inspects; a drag never does; the first touch turned auto-spin off
  {
    await setView({ lat: 0.2, lon: 0.9, heading: 0, tilt: 0, alt: 2.0 });
    await page.evaluate(() => {
      window.worldgenState.selectedCell.value = -1;
      window.worldgenState.sheet.value = null;
    });
    await sleep(500);
    await drag([cx - 20, cy], [cx + 20, cy], 6, { pauseMs: 60 });
    await sleep(500);
    const afterDrag = await page.evaluate(() => ({ sel: window.worldgenState.selectedCell.value, sheet: window.worldgenState.sheet.value?.panel ?? null }));
    check('a drag never inspects', afterDrag.sel === -1 && afterDrag.sheet === null, JSON.stringify(afterDrag));
    await sleep(400);
    await touch('touchStart', [[cx, cy]], 400);
    await touch('touchEnd', [], 60);
    await sleep(600);
    const afterTap = await page.evaluate(() => ({ sel: window.worldgenState.selectedCell.value, sheet: window.worldgenState.sheet.value?.panel ?? null }));
    check('a tap inspects', afterTap.sel >= 0 && afterTap.sheet === 'inspector', JSON.stringify(afterTap));
    const spin = await page.evaluate(() => window.worldgenState.autoSpin.value);
    check('auto-spin stays off after the first interaction', spin === false);
    await page.evaluate(() => (window.worldgenState.sheet.value = null));
  }
  check('gestures (phone): no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();

  // ------------------------------------------------------------ desktop (mouse)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', (e) => errs.push(e.message));
    await pg.goto(`${BASE}#${CODE}`);
    await pg.waitForFunction(() => window.worldgen?.globe?.isReady && window.worldgenState?.worldInfo.value, null, { timeout: 120000, polling: 100 });
    await pg.evaluate(() => window.worldgen.pause());
    // the World drawer opens on a first visit and the globe eases into the space it leaves: let
    // that settle, or the moving view offset would read as grab error
    await pg.waitForFunction(() => {
      const c = window.worldgen.globe.cam;
      return Math.abs(c.offX - c.wantOffX) < 0.3 && Math.abs(c.offY - c.wantOffY) < 0.3;
    }, null, { timeout: 30000, polling: 100 });
    const point = (x, y) =>
      pg.evaluate(([x, y]) => {
        const cam = window.worldgen.globe.cam;
        const r = document.getElementById('globe').getBoundingClientRect();
        const p = cam.surfacePoint(x - r.left, y - r.top);
        return [p.x, p.y, p.z];
      }, [x, y]);
    const err = (P, x, y) =>
      pg.evaluate(({ P, x, y }) => {
        const cam = window.worldgen.globe.cam;
        const r = document.getElementById('globe').getBoundingClientRect();
        const s = cam.project(cam.up.clone().set(P[0], P[1], P[2]));
        return Math.hypot(s.x + r.left - x, s.y + r.top - y);
      }, { P, x, y });
    const mx = 640, my = 380;
    await pg.mouse.move(mx, my);
    const P = await point(mx, my);
    await pg.mouse.down();
    let worst = 0;
    for (let s = 1; s <= 10; s++) {
      await pg.mouse.move(mx + s * 12, my - s * 5);
      worst = Math.max(worst, await err(P, mx + s * 12, my - s * 5));
    }
    await sleep(120);
    await pg.mouse.up();
    check('mouse: left-drag grabs the globe', worst <= TOL_PX, `worst ${worst.toFixed(2)} px`);
    await sleep(300);
    const wx = 560, wy = 330;
    await pg.mouse.move(wx, wy);
    const W = await point(wx, wy);
    const alt0 = await pg.evaluate(() => window.worldgen.globe.cam.alt);
    await pg.mouse.wheel(0, -400);
    await sleep(1500);
    const alt1 = await pg.evaluate(() => window.worldgen.globe.cam.alt);
    const we = await err(W, wx, wy);
    check('mouse: wheel zooms toward the cursor', alt1 < alt0 * 0.75 && we <= TOL_PX, `alt ${alt0.toFixed(2)} → ${alt1.toFixed(2)}, point under cursor off by ${we.toFixed(2)} px`);
    const v0 = await pg.evaluate(() => window.worldgen.globe.cam.view());
    await pg.mouse.down({ button: 'right' });
    for (let s = 1; s <= 10; s++) await pg.mouse.move(wx + s * 6, wy - s * 8);
    await pg.mouse.up({ button: 'right' });
    const v1 = await pg.evaluate(() => window.worldgen.globe.cam.view());
    check('mouse: right-drag turns and tilts', Math.abs(v1.heading - v0.heading) > 0.1 && v1.tilt > v0.tilt + 0.1, `heading Δ ${((v1.heading - v0.heading) * 57.3).toFixed(1)}°, tilt ${v0.tilt.toFixed(2)} → ${v1.tilt.toFixed(2)}`);
    await pg.getByRole('button', { name: /North up/ }).dblclick();
    // the ease runs on frame time (dt clamped to 0.1 s), so on software GL with clouds a frame can
    // take ~0.5 s and the ease takes longer in wall time: wait for it to settle, up to 10 s
    let v2 = await pg.evaluate(() => window.worldgen.globe.cam.view());
    for (let i = 0; i < 50 && !(Math.abs(v2.heading) < 0.01 && v2.tilt < 0.01); i++) {
      await sleep(200);
      v2 = await pg.evaluate(() => window.worldgen.globe.cam.view());
    }
    check('compass: double-click turns north up and levels the view', Math.abs(v2.heading) < 0.01 && v2.tilt < 0.01, `heading ${(v2.heading * 57.3).toFixed(2)}°, tilt ${v2.tilt.toFixed(3)}`);
    check('gestures (desktop): no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }
}

// standalone
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const require = createRequire(import.meta.url);
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    ({ chromium } = await import('/opt/node-tools/node_modules/playwright/index.mjs'));
  }
  const PORT = 4319;
  const server = spawn(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  const BASE = `http://localhost:${PORT}/`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(BASE)).ok) break;
    } catch {
      /* not up */
    }
    await sleep(150);
  }
  const GL = process.env.HARDWARE_GL ? [] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  const browser = await chromium.launch({ args: GL });
  let fails = 0;
  const check = (name, ok, detail = '') => {
    if (!ok) fails++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
  };
  try {
    await runGestures(browser, BASE, check, (n, d) => console.log(`INFO  ${n}  — ${d}`));
  } finally {
    await browser.close();
    server.kill();
  }
  process.exit(fails ? 1 : 0);
}
