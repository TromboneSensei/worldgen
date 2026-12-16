// Life checks (DESIGN.md §3.6, session 4): natural colour changes once plants grow, the species
// list sorts and filters, picking a species shows and outlines its range, the record opens, the
// inspector speaks for the life layers on the globe and on the flat map, and the events link
// species.
//   npm run build && node tests/e2e/life.mjs      (standalone: serves dist itself)
// Exported `runLife(browser, base, check, info, outDir)` is also called from run.mjs.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CODE = 'E2ECHECK-A4000R8PD2H'; // size XS: quick to run through deep time
const BEFORE = 60e6; // oceans, no life yet
const AFTER = 2.6e9; // land plants, animals, a few hundred species ever
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  // share of the picture that is plant-coloured: greener than it is red and than it is blue
  window.__green = (name) => {
    const S = window.__snaps[name];
    let g = 0, all = 0;
    for (let i = 0; i < S.px.length; i += 4) {
      const r = S.px[i], gg = S.px[i + 1], b = S.px[i + 2];
      if (r + gg + b < 30) continue; // space
      all++;
      if (gg > r + 6 && gg > b) g++;
    }
    return all ? g / all : 0;
  };
  // turn to the land cell where plants grow most densely (or, before plants, the highest land)
  window.__lookAtLand = () => {
    const g = window.worldgen.globe;
    const f = g.lastFrame;
    let best = -1, bv = -1;
    const N = f.texL.length / 4;
    for (let c = 0; c < N; c++) {
      const land = f.texA[c * 4] >= f.stats.seaLevel;
      if (!land) continue;
      // densest plant cover first; among equals the cell nearest the equator (away from ice)
      const d = g.cellDirection(c);
      const v = f.texL[c * 4 + 3] * 1e3 - 500 * Math.abs(d ? d.y / Math.hypot(d.x, d.y, d.z) : 1);
      if (v > bv) { bv = v; best = c; }
    }
    const d = g.cellDirection(best);
    if (d) g.cam.flyTo(g.toWorld(d), 0.9);
    return best;
  };
  window.__setLayers = (f) => {
    const S = window.worldgenState;
    S.layers.value = f(S.layers.value);
  };
};

export async function runLife(browser, BASE, check, info, OUT) {
  const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`) });
  const setL = (page, f) => page.evaluate(`window.__setLayers(${f})`);
  const grab = async (page, name, wait = 900) => {
    await sleep(wait);
    return page.evaluate((n) => window.__grab(n), name);
  };
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${BASE}#${CODE}`);
  await page.waitForFunction(() => window.worldgen?.globe?.isReady && window.worldgenState?.worldInfo.value && window.worldgenState?.frameStats.value, null, { timeout: 120000, polling: 100 });
  await page.evaluate(PAGE_TOOLS);
  await page.evaluate(() => {
    const S = window.worldgenState;
    window.worldgen.pause();
    S.autoSpin.value = false;
    S.seasonCycle.value = false;
    S.cloudsShown.value = false;
  });
  await setL(page, `() => ({ base: 'natural', overlays: [], view: 'globe', projection: 'equalEarth', flatLight: true })`);

  // ---- before life: the Life panel says so, and the land is bare rock
  await page.evaluate((y) => window.worldgen.advanceTo(y), BEFORE);
  await sleep(800);
  const lifeBefore = await page.evaluate(() => window.worldgenState.frameStats.value.life);
  await page.keyboard.press('b');
  await sleep(600);
  const noLife = await page.locator('[data-testid="no-life"]').count();
  check('life: before the first life the Life panel says there is none', lifeBefore === null && noLife === 1, `life ${JSON.stringify(lifeBefore)}`);
  await page.evaluate(() => window.__lookAtLand());
  await grab(page, 'before', 2500);
  const greenBefore = await page.evaluate(() => window.__green('before'));
  await shot(page, 'life-before');

  // ---- deep time: life appears, radiates, reaches the land
  const t0 = Date.now();
  await page.evaluate((y) => window.worldgen.advanceTo(y), AFTER);
  info('life: advance to 2.6 Gyr', `${((Date.now() - t0) / 1000).toFixed(0)} s in the browser worker`);
  await sleep(1500);
  const st = await page.evaluate(() => {
    const S = window.worldgenState;
    const ev = S.events.value;
    return { life: S.frameStats.value.life, landPlants: S.frameStats.value.landPlants, types: [...new Set(ev.map((e) => e.type))] };
  });
  check('life: life appeared and diversified (first life, then many species)', !!st.life && st.life.ever > 50 && st.types.includes('first_life'), JSON.stringify(st.life));
  check('life: the event log records the great transitions', ['first_life', 'first_land_life'].every((t) => st.types.includes(t)), st.types.filter((t) => t.startsWith('first') || t.includes('extinction') || t.includes('radiation')).join(', '));
  await page.evaluate(() => window.__lookAtLand());
  await grab(page, 'after', 2500);
  const greenAfter = await page.evaluate(() => window.__green('after'));
  check('life: natural colour changes once plants grow (the land greens)', st.landPlants && greenAfter > greenBefore + 0.05, `plant-coloured share ${(greenBefore * 100).toFixed(1)} % → ${(greenAfter * 100).toFixed(1)} %`);
  await shot(page, 'life-natural');

  // ---- the species list sorts and filters
  await page.evaluate(() => window.worldgen.requestSpecies());
  await page.waitForFunction(() => window.worldgenState.speciesRows.value.length > 0, null, { timeout: 10000 });
  await sleep(500);
  const count = async () => Number((await page.locator('[data-testid="species-count"]').textContent()).replace(/[^0-9]/g, ''));
  const firstName = async () => (await page.locator('.species-row i').first().textContent()).trim();
  const all = await count();
  const byPop = await firstName();
  await page.locator('[data-testid="sort"]').selectOption('mass');
  await sleep(300);
  const byMass = await firstName();
  const rows = await page.evaluate(() => window.worldgenState.speciesRows.value.filter((r) => r.died < 0));
  const heaviest = rows.slice().sort((a, b) => b.logM - a.logM || a.id - b.id)[0];
  const commonest = rows.slice().sort((a, b) => b.pop - a.pop || a.id - b.id)[0];
  check('species list: sorts by population and by body mass', byPop.startsWith(commonest.name) && byMass.startsWith(heaviest.name), `${byPop} / ${byMass}`);
  await page.locator('[data-testid="filter-kingdom"]').selectOption('3');
  await sleep(300);
  const animals = await count();
  const expectAnimals = rows.filter((r) => r.kingdom === 3).length;
  check('species list: filters by kingdom', animals === expectAnimals && animals < all, `${all} living → ${animals} animals (expected ${expectAnimals})`);
  await page.locator('[data-testid="filter-kingdom"]').selectOption('-1');
  await page.locator('[data-testid="sort"]').selectOption('population');
  await sleep(300);
  await shot(page, 'life-species-list');

  // ---- picking a species shows its range
  await setL(page, `() => ({ base: 'natural', overlays: [], view: 'globe', projection: 'equalEarth', flatLight: true })`);
  await grab(page, 'nosel', 1200);
  // a land or air species with a sizeable range if there is one, else the most widespread
  const pick = rows.filter((r) => r.realm >= 2).sort((a, b) => b.regions - a.regions || a.id - b.id)[0] ?? rows.sort((a, b) => b.regions - a.regions)[0];
  await page.locator('input[aria-label="Search species"]').fill(pick.name);
  await sleep(400);
  await page.locator(`.species-row[data-id="${pick.id}"]`).click();
  await page.waitForFunction((id) => window.worldgenState.speciesDetail.value?.id === id, pick.id, { timeout: 10000 });
  await sleep(2500); // the fly-to and the layer data
  const lay = await page.evaluate(() => window.worldgenState.layers.value.overlays.map((o) => o.id));
  check('species: selecting one turns on its range and outline layers', lay.includes('speciesRange') && lay.includes('speciesEdge'), lay.join(', '));
  await grab(page, 'sel', 400);
  // compare with the range layers off at the same camera
  await page.evaluate(() => window.__setLayers((L) => ({ ...L, overlays: L.overlays.filter((o) => o.id !== 'speciesRange' && o.id !== 'speciesEdge') })));
  await grab(page, 'selOff', 1200);
  const d = await page.evaluate(() => window.__diff('sel', 'selOff'));
  check('species: its range is highlighted on the globe', d > 0.01, `${(d * 100).toFixed(1)} % of the picture changes`);
  await page.evaluate(() => window.__setLayers((L) => ({ ...L, overlays: [...L.overlays, { id: 'speciesRange', opacity: 0.8 }, { id: 'speciesEdge', opacity: 1 }] })));
  await sleep(1500);
  const card = await page.locator('[data-testid="species-card"]').count();
  const name = (await page.locator('[data-testid="species-name"]').textContent()) ?? '';
  const sections = await page.locator('.species-card .section-title').allTextContents();
  check('species: the record opens with name, population, range, history, ancestry, traits and uses', card === 1 && name.includes(pick.name) && ['Range', 'History', 'Ancestry', 'Traits', 'To a future people'].every((s) => sections.some((x) => x.toLowerCase() === s.toLowerCase())), sections.join(' / '));
  await shot(page, 'life-species-range');
  const focus = await page.evaluate(() => window.worldgenState.speciesDetail.value?.focusCell ?? 0);

  // ---- life on the map: population hubs and canopies, the followed species' beacon and label
  await setL(page, `() => ({ base: 'natural', overlays: [{ id: 'rivers', opacity: 0.9 }, { id: 'lifeMarks', opacity: 1 }], view: 'globe', projection: 'equalEarth', flatLight: true })`);
  await page.evaluate(() => window.worldgen.step());
  await page.waitForFunction(() => window.worldgen.globe.overlays.info().glyphs.includes('lifeMarks'), null, { timeout: 15000 }).catch(() => {});
  const marks = await page.evaluate(() => window.worldgen.globe.overlays.info().glyphs);
  check('life on the map: the hubs-and-forests layer draws', marks.includes('lifeMarks'), marks.join(', '));
  await page.waitForFunction(() => window.worldgen.globe.beacons.count > 0, null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => {
    const g = window.worldgen.globe;
    const b = g.beacons.list()[0];
    if (b) g.cam.flyTo(g.toWorld(b.dir), 1.2);
  });
  await sleep(2500);
  const beacon = await page.evaluate(() => ({ n: window.worldgen.globe.beacons.count, labels: [...document.querySelectorAll('.world-label')].map((e) => e.textContent) }));
  check('life on the map: the selected species is followed by a beacon with its name', beacon.n >= 1 && beacon.labels.some((t) => t.includes(pick.name)), `${beacon.n} beacon(s), labels ${beacon.labels.join(', ')}`);
  await shot(page, 'life-on-the-map');
  // a world with a mind has its label too: click the followed species' own
  const label = page.locator('.world-label', { hasText: pick.name }).first();
  if (await label.count()) await label.click({ timeout: 10000 }).catch(() => {});
  await sleep(500);
  const viaLabel = await page.evaluate(() => window.worldgenState.selectedSpecies.value);
  check('life on the map: clicking a species label opens its record', viaLabel === pick.id, `selected ${viaLabel}`);
  const sel0 = await page.evaluate(() => window.worldgenState.selectedSpecies.value);
  if (sel0 !== pick.id) await page.evaluate((id) => window.worldgen.selectSpecies(id, false), pick.id);
  // an ancestry link opens the ancestor
  const anc = page.locator('.ancestry .species-link').first();
  if (await anc.count()) {
    const ancName = (await anc.textContent()).replace(' †', '').trim();
    await anc.click();
    await page.waitForFunction((n) => window.worldgenState.speciesDetail.value?.name === n, ancName, { timeout: 10000 }).catch(() => {});
    const now = await page.evaluate(() => window.worldgenState.speciesDetail.value?.name);
    check('species: an ancestry link opens the ancestor', now === ancName, `${ancName} → ${now}`);
  }

  // ---- inspector rows for the life layers, on the globe and on the flat map
  await setL(page, `() => ({ base: 'natural', overlays: [{ id: 'richness', opacity: 0.8 }, { id: 'foodChain', opacity: 0.6 }, { id: 'speciesRange', opacity: 0.8 }], view: 'globe', projection: 'equalEarth', flatLight: true })`);
  await grab(page, 'rich', 1500);
  await shot(page, 'life-richness-foodchain');
  const cell = focus >= 0 ? focus : 0;
  await page.evaluate((c) => window.worldgen.inspect(c), cell);
  await page.waitForFunction((c) => window.worldgenState.cellInfo.value?.cell === c, cell, { timeout: 10000 });
  await page.keyboard.press('i');
  await sleep(600);
  if (!(await page.locator('.this-layer').count())) {
    await page.keyboard.press('i');
    await sleep(500);
  }
  const secs = await page.locator('.this-layer').evaluateAll((els) => els.map((e) => e.getAttribute('data-section')));
  const dts = await page.locator('.this-layer dt').allTextContents();
  const here = await page.locator('[data-testid="life-here"]').count();
  check('inspector: "this layer" rows for the life layers, and what lives here', secs.includes('Species richness') && secs.includes('Food chains') && dts.includes('Selected species here') && here === 1, `${secs.join(' / ')} | ${dts.join(', ')}`);
  await shot(page, 'life-inspector');
  // food for people (optimisation session, DESIGN §3.7): the overlay draws and the inspector explains it
  await setL(page, `() => ({ base: 'natural', overlays: [], view: 'globe', projection: 'equalEarth', flatLight: true })`);
  await grab(page, 'foodBare', 1200);
  await setL(page, `() => ({ base: 'natural', overlays: [{ id: 'foodPotential', opacity: 0.75 }], view: 'globe', projection: 'equalEarth', flatLight: true })`);
  await grab(page, 'food', 1500);
  const foodDiff = await page.evaluate(() => window.__diff('food', 'foodBare'));
  check('food for people: the overlay draws on the globe', foodDiff > 0.01, `${(foodDiff * 100).toFixed(1)} % of the picture changes`);
  const green = await page.evaluate(() => {
    const f = window.worldgen.globe.lastFrame;
    let best = -1, bv = -1;
    for (let c = 0; c < f.texL.length / 4; c++) {
      if (f.texA[c * 4] < f.stats.seaLevel) continue;
      // alpha is plant cover on land, except 255 also marks a pigment with no cover (frame.ts)
      const a = f.texL[c * 4 + 3];
      if (a < 255 && a > bv) { bv = a; best = c; }
    }
    return best;
  });
  await page.evaluate((c) => window.worldgen.inspect(c), green);
  await page.waitForFunction((c) => window.worldgenState.cellInfo.value?.cell === c, green, { timeout: 10000 });
  await sleep(600);
  const food = await page.evaluate(() => window.worldgenState.cellInfo.value?.food ?? null);
  const foodDts = await page.locator('.this-layer dt').allTextContents();
  check('food for people: a green land cell can feed foragers, and the inspector says what could be fed', !!food && food.forage > 0 && foodDts.includes('Foraging could feed') && foodDts.includes('Could found a settlement'), `${JSON.stringify(food && { forage: +food.forage.toFixed(2), farm: +food.farm.toFixed(2), farming: food.farming, fishing: food.fishing })} | ${foodDts.join(', ')}`);
  await shot(page, 'life-food');
  // flat map
  await setL(page, `() => ({ base: 'natural', overlays: [{ id: 'vegetation', opacity: 0.85 }, { id: 'speciesRange', opacity: 0.8 }, { id: 'speciesEdge', opacity: 1 }], view: 'flat', projection: 'equalEarth', flatLight: true })`);
  await page.waitForFunction(() => window.worldgen.globe.view === 'flat', null, { timeout: 10000 });
  await grab(page, 'flatLife', 1500);
  await setL(page, `() => ({ base: 'natural', overlays: [], view: 'flat', projection: 'equalEarth', flatLight: true })`);
  await grab(page, 'flatBare', 1200);
  const fd = await page.evaluate(() => window.__diff('flatLife', 'flatBare'));
  check('flat map: the life layers draw on it', fd > 0.01, `${(fd * 100).toFixed(1)} %`);
  await setL(page, `() => ({ base: 'natural', overlays: [{ id: 'vegetation', opacity: 0.85 }, { id: 'speciesRange', opacity: 0.8 }, { id: 'speciesEdge', opacity: 1 }], view: 'flat', projection: 'equalEarth', flatLight: true })`);
  await sleep(1200);
  await page.mouse.click(683, 384);
  await sleep(1200);
  const flatInfo = await page.evaluate(() => window.worldgenState.cellInfo.value);
  const fdts = await page.locator('.this-layer dt').allTextContents();
  check('flat map: inspecting shows the life rows', !!flatInfo?.life && (fdts.includes('Plant cover') || fdts.includes('Selected species here')), fdts.join(', '));
  await shot(page, 'life-flat');

  // ---- events link species
  await page.keyboard.press('v');
  await sleep(600);
  // the log sticks to its newest end; scroll it to the first event about a species
  await page.evaluate(() => {
    const el = document.querySelector('[aria-label="World events"]');
    const i = window.worldgenState.events.value.findIndex((e) => e.actors.some((x) => x.kind === 'species'));
    if (el && i >= 0) el.scrollTop = i * 30;
  });
  await sleep(500);
  const evBtn = page.locator('button[title="Show the species"]').first();
  if (await evBtn.count()) {
    await evBtn.click();
    await sleep(800);
    const sel = await page.evaluate(() => window.worldgenState.selectedSpecies.value);
    check('events: a life event opens its species', sel > 0, `species ${sel}`);
  } else {
    const dbg = await page.evaluate(() => {
      const el = document.querySelector('[aria-label="World events"]');
      const ev = window.worldgenState.events.value;
      return { list: !!el, h: el?.clientHeight, top: el?.scrollTop, rows: el?.querySelectorAll('.vrow').length, n: ev.length, sp: ev.filter((e) => e.actors.some((x) => x.kind === 'species')).length, shell: JSON.stringify(window.worldgenState.shell.value) };
    });
    check('events: a life event opens its species', false, 'no species link in the log ' + JSON.stringify(dbg));
  }

  // ---- the tree of life: every species ever, clickable, and back to the world
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+B');
  await page.waitForFunction(() => window.worldgenState.tree.value !== null, null, { timeout: 15000 }).catch(() => {});
  await sleep(1200);
  const tr = await page.evaluate(() => ({ ws: window.worldgenState.workspace.value, n: window.worldgenState.tree.value?.n ?? 0, ever: window.worldgenState.frameStats.value.life?.ever ?? -1 }));
  check('tree of life: opens full screen with every species that ever lived', tr.ws === 'tree' && tr.n - 1 === tr.ever, JSON.stringify(tr));
  await page.evaluate(() => window.worldgen.selectSpecies(-1));
  const box = await page.locator('[data-testid=tree-canvas]').boundingBox();
  // click down the middle of the tree until a row is hit
  let picked = -1;
  for (let i = 0; i < 12 && picked <= 0 && box; i++) {
    await page.mouse.click(box.x + box.width * 0.2, box.y + 40 + i * 9);
    await sleep(150);
    picked = await page.evaluate(() => window.worldgenState.selectedSpecies.value);
  }
  await page.waitForFunction(() => window.worldgenState.speciesDetail.value !== null, null, { timeout: 8000 }).catch(() => {});
  await sleep(400);
  const card2 = await page.locator('.tree-side [data-testid="species-card"]').count();
  check('tree of life: clicking a branch shows that species\' record beside the tree', picked > 0 && card2 === 1, `species ${picked}`);
  await shot(page, 'life-tree-of-life');
  await page.getByRole('button', { name: 'Show on world' }).click();
  await sleep(1500);
  const back = await page.evaluate(() => ({ ws: window.worldgenState.workspace.value, sel: window.worldgenState.selectedSpecies.value, drawer: window.worldgenState.shell.value.drawer }));
  check('tree of life: "Show on world" returns to the globe with the species selected', back.ws === null && back.sel === picked && back.drawer === 'life', JSON.stringify(back));

  // ---- the species atlas: list and record side by side
  await page.locator('.drawer [aria-label="Open Life full screen"]').click();
  await sleep(1200);
  const atlas = await page.evaluate(() => ({ ws: window.worldgenState.workspace.value, list: !!document.querySelector('.atlas-list .species-row'), rec: !!document.querySelector('.atlas-record [data-testid="species-card"]') }));
  check('species atlas: the list and the record side by side, full screen', atlas.ws === 'atlas' && atlas.list && atlas.rec, JSON.stringify(atlas));
  await shot(page, 'life-atlas');
  await page.keyboard.press('Escape');
  check('life: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
}

// ------------------------------------------------------------------ standalone
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const OUT = join(ROOT, 'docs', 'screenshots', process.env.MILESTONE ?? 'm4');
  mkdirSync(OUT, { recursive: true });
  const require = createRequire(import.meta.url);
  const { chromium } = require('playwright');
  const PORT = 4319;
  const server = spawn(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  const BASE = `http://localhost:${PORT}/`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(BASE)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let fails = 0;
  const check = (n, ok, d = '') => {
    if (!ok) fails++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`);
  };
  const info = (n, d) => console.log(`INFO  ${n}  — ${d}`);
  try {
    await runLife(browser, BASE, check, info, OUT);
  } finally {
    await browser.close();
    server.kill();
  }
  process.exit(fails ? 1 : 0);
}
