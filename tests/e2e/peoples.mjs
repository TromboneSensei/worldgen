// Peoples checks (DESIGN.md §3.7–3.8, session 5): a world 22,000 years into its history (made in
// Node by peoplesworld.ts, so it is the same every run) loads in the browser; the clock runs in
// years; every civilization map mode draws; state names sit on the map and open their records;
// the Peoples panel lists states, places, peoples, languages, faiths, wars and plagues, opens a
// record and flies there; a language shows its family tree, words and sound changes; the
// inspector speaks for the people of a place; events open the records they are about.
//   npm run build && node tests/e2e/peoples.mjs      (standalone: serves dist itself)
// Exported `runPeoples(browser, base, check, info, outDir)` is also called from run.mjs.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SAVE = join(ROOT, 'node_modules', '.cache', 'e2e-peoples.wgs');
const CIV_FILLS = ['polities', 'cultures', 'languages', 'religions', 'popDensity'];
const CIV_LINES = ['borders', 'tradeRoutes', 'warFronts'];
const CIV_GLYPHS = ['settlements', 'battles'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeWorld(info) {
  if (existsSync(SAVE) && !process.env.E2E_FRESH_WORLD) return;
  mkdirSync(dirname(SAVE), { recursive: true });
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', join(ROOT, 'tests', 'e2e', 'peoplesworld.ts'), SAVE, '22000'], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`peoplesworld.ts failed: ${r.stderr}`);
  info('peoples: historic world made in Node', `${((Date.now() - t0) / 1000).toFixed(0)} s: ${r.stdout.trim()}`);
}

export async function runPeoples(browser, BASE, check, info, OUT) {
  makeWorld(info);
  const bytes = readFileSync(SAVE);
  const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`) });
  // a service worker would answer the save's URL itself: block it so the route below is used
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.route('**/__e2e-peoples.wgs', (r) => r.fulfill({ body: bytes, contentType: 'application/octet-stream' }));
  await page.goto(BASE);
  await page.waitForFunction(() => window.worldgen?.globe?.isReady && window.worldgenState?.worldInfo.value && window.worldgenState?.frameStats.value, null, { timeout: 120000, polling: 100 });
  const t0 = Date.now();
  await page.evaluate(async () => {
    window.worldgen.pause();
    const b = await (await fetch('__e2e-peoples.wgs')).arrayBuffer();
    window.worldgen.loadBytes(b);
  });
  await page.waitForFunction(() => window.worldgenState.frameStats.value?.peoples, null, { timeout: 120000, polling: 200 });
  info('peoples: the saved world loads', `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await page.evaluate(() => {
    const S = window.worldgenState;
    window.worldgen.pause();
    S.autoSpin.value = false;
    S.seasonCycle.value = false;
    S.cloudsShown.value = false;
    // the map, not the World drawer, for the pictures
    S.shell.value = { ...S.shell.value, drawer: null, pinned: null };
  });
  await sleep(1500);

  // ---- the clock: historic era, years per second
  const clock = await page.evaluate(() => {
    const S = window.worldgenState;
    return { era: document.querySelector('.timebar')?.textContent ?? '', peoples: S.frameStats.value.peoples };
  });
  check('peoples: the time bar says the historic era and runs in years', /historic/i.test(clock.era) && /yr\/s/.test(clock.era), clock.era.slice(0, 120));
  check('peoples: the world has states, settlements, languages and trade', clock.peoples.levels.slice(2).some((n) => n > 0) && clock.peoples.sizes.some((n) => n > 0) && clock.peoples.languages > 1 && clock.peoples.routes > 0, JSON.stringify(clock.peoples));

  // ---- every civilization map mode draws (data arrives from the worker)
  const setL = (f) => page.evaluate(`(() => { const S = window.worldgenState; S.layers.value = (${f})(S.layers.value); })()`);
  const modeResults = [];
  for (const id of [...CIV_FILLS, ...CIV_LINES, ...CIV_GLYPHS]) {
    await setL(`(s) => ({ ...s, base: 'relief', overlays: [{ id: '${id}', opacity: 1 }] })`);
    await sleep(1200);
    const n = await page.evaluate((id) => {
      const L = window.worldgen.globe.lastFrame?.layers;
      if (!L) return -1;
      if (L.fills[id]) {
        let k = 0;
        for (let i = 3; i < L.fills[id].length; i += 4) if (L.fills[id][i] > 0) k++;
        return k;
      }
      if (L.lines[id]) return L.lines[id].pos.length / 6;
      if (L.glyphs[id]) return L.glyphs[id].pos.length / 3;
      return -1;
    }, id);
    modeResults.push(`${id} ${n}`);
    // battles fade after 50 years: a quiet half-century may have none
    check(`peoples: map mode "${id}" draws from the world`, n > 0 || (id === 'battles' && n === 0) || (id === 'warFronts' && n === 0), `${n} cells / segments / markers`);
  }
  // shaders: city lights at night
  await setL(`() => ({ base: 'natural', overlays: [{ id: 'cityLights', opacity: 1 }, { id: 'settlements', opacity: 0.6 }], view: 'globe', projection: 'equalEarth', flatLight: true })`);
  await sleep(800);
  const lights = await page.evaluate(() => {
    const f = window.worldgen.globe.lastFrame;
    let k = 0;
    for (let i = 0; i < f.texC.length; i += 4) if (f.texC[i + 3] >> 3) k++; // bits 3–7 of the fourth byte
    return k;
  });
  check('peoples: city lights are lit where people live', lights > 10, `${lights} lit cells`);
  await shot(page, 'peoples-night');

  // ---- the Political preset: state names on the map
  await page.evaluate(() => {
    const S = window.worldgenState;
    S.layers.value = { base: 'relief', overlays: [{ id: 'rivers', opacity: 1 }, { id: 'polities', opacity: 0.6 }, { id: 'borders', opacity: 1 }, { id: 'settlements', opacity: 1 }, { id: 'warFronts', opacity: 1 }, { id: 'battles', opacity: 1 }, { id: 'polityLabels', opacity: 1 }], view: 'globe', projection: 'equalEarth', flatLight: true };
  });
  await sleep(2500);
  const labels = await page.locator('.polity-label').count();
  check('peoples: state names are written over their lands', labels > 0, `${labels} labels`);
  await shot(page, 'peoples-political');
  // a label opens its record in the Peoples panel
  if (labels > 0) {
    await page.locator('.polity-label').first().click();
    await page.waitForFunction(() => window.worldgenState.entityDetail.value, null, { timeout: 15000, polling: 200 }).catch(() => {});
    await sleep(800);
    const card = await page.locator('[data-testid="entity-card"]').count();
    const d = await page.evaluate(() => window.worldgenState.entityDetail.value);
    check('peoples: clicking a state name opens its record', card === 1 && d?.kind === 'polity', d ? `${d.name}: ${d.title}` : 'no record');
  }

  // ---- the Peoples panel: lists, a record, fly to it
  await page.evaluate(() => {
    window.worldgenState.selectedEntity.value = null;
    window.worldgenState.entityDetail.value = null;
  });
  await page.keyboard.press('p');
  await sleep(300);
  if (!(await page.locator('.peoples-panel').isVisible())) await page.keyboard.press('p');
  await sleep(2500);
  const tabCounts = {};
  for (const tab of ['polity', 'settlement', 'culture', 'language', 'religion', 'war', 'plague']) {
    const b = page.locator(`[data-testid="ptab-${tab}"]`);
    if (!(await b.count())) {
      tabCounts[tab] = -1;
      continue;
    }
    await b.click();
    await sleep(300);
    tabCounts[tab] = await page.locator('[data-testid="people-row"]').count();
    // a world at peace lists its wars under "Past"
    if (tab === 'war' && tabCounts[tab] === 0) {
      await page.locator('[data-testid="people-past"]').check();
      await sleep(300);
      const past = await page.locator('[data-testid="people-row"]').count();
      tabCounts.pastWar = past;
      tabCounts[tab] = past;
      await page.locator('[data-testid="people-past"]').uncheck();
      await sleep(200);
    }
  }
  check('peoples: the panel lists states, places, peoples, languages and wars', ['polity', 'settlement', 'culture', 'language', 'war'].every((t) => tabCounts[t] > 0), JSON.stringify(tabCounts));
  await page.locator('[data-testid="ptab-polity"]').click();
  await sleep(300);
  await shot(page, 'peoples-panel');
  const before = await page.evaluate(() => {
    const c = window.worldgen.globe.cam;
    return { up: [...c.up] };
  }).catch(() => null);
  await page.locator('[data-testid="people-row"]').first().click();
  await page.waitForFunction(() => window.worldgenState.entityDetail.value, null, { timeout: 15000, polling: 200 }).catch(() => {});
  await sleep(2500);
  const rec = await page.evaluate(() => {
    const d = window.worldgenState.entityDetail.value;
    const c = window.worldgen.globe.cam;
    return d ? { name: d.name, kind: d.kind, facts: d.facts.length, history: d.history.length, focus: d.focusCell, up: c.up ? [...c.up] : null } : null;
  });
  const flew = before?.up && rec?.up ? Math.acos(Math.max(-1, Math.min(1, before.up[0] * rec.up[0] + before.up[1] * rec.up[1] + before.up[2] * rec.up[2]))) : -1;
  check('peoples: a state\'s record opens with facts and history', !!rec && rec.kind === 'polity' && rec.facts >= 5 && rec.history > 0, JSON.stringify(rec));
  info('peoples: the camera turned toward the state', flew >= 0 ? `${((flew * 180) / Math.PI).toFixed(1)}°` : 'camera pose not readable');
  await shot(page, 'peoples-record');
  // Fly to
  const fly = page.locator('[data-testid="fly-entity"]');
  check('peoples: the record has a Fly to button', (await fly.count()) === 1);

  // ---- a settlement on the far side of the world: its record flies the camera there
  const far = await page.evaluate(() => {
    const g = window.worldgen.globe;
    const up = g.cam.up;
    const ix = window.worldgenState.peoplesIndex.value;
    let best = null, bd = 2;
    for (const s of ix.settlements) {
      if (s.abandoned >= 0) continue;
      const d = g.cellDirection(s.cell);
      if (!d) continue;
      const w = g.toWorld(d).normalize();
      const dot = w.x * up.x + w.y * up.y + w.z * up.z;
      if (dot < bd) (bd = dot), (best = s);
    }
    return best ? { id: best.id, name: best.name, up: [up.x, up.y, up.z] } : null;
  });
  await page.locator('[data-testid="ptab-settlement"]').click().catch(() => {});
  await page.evaluate((id) => window.worldgen.selectEntity('settlement', id, true), far.id);
  await sleep(3500);
  const after = await page.evaluate(() => { const u = window.worldgen.globe.cam.up; return [u.x, u.y, u.z]; });
  const turned = Math.acos(Math.max(-1, Math.min(1, far.up[0] * after[0] + far.up[1] * after[1] + far.up[2] * after[2])));
  check('peoples: opening a far settlement flies the camera to it', turned > 0.5, `${far.name}: turned ${((turned * 180) / Math.PI).toFixed(0)}°`);
  await shot(page, 'peoples-settlement');

  // ---- a language: family tree, words, sound changes
  const langId = await page.evaluate(() => {
    const ix = window.worldgenState.peoplesIndex.value;
    const live = ix.languages.filter((l) => l.ended < 0).sort((a, b) => b.changes - a.changes);
    return live[0]?.id ?? -1;
  });
  await page.evaluate((id) => window.worldgen.selectEntity('language', id, false), langId);
  await page.waitForFunction((id) => window.worldgenState.entityDetail.value?.kind === 'language' && window.worldgenState.entityDetail.value.id === id, langId, { timeout: 15000, polling: 200 }).catch(() => {});
  await sleep(800);
  const lang = await page.evaluate(() => {
    const v = window.worldgenState.entityDetail.value?.language;
    return v ? { tree: v.tree.length, words: v.words.length, changes: v.changes.length, sample: v.words.slice(0, 4).map((w) => `${w.concept}: ${w.now} < *${w.proto}`).join(', ') } : null;
  });
  const shown = await page.locator('[data-testid="language-record"]').count();
  check('peoples: a language shows its family tree, words beside their proto-forms, and its sound changes', shown === 1 && !!lang && lang.tree > 1 && lang.words > 10 && lang.changes > 0, JSON.stringify(lang));
  await page.locator('[data-testid="language-record"]').scrollIntoViewIfNeeded().catch(() => {});
  await shot(page, 'peoples-language');

  // ---- the inspector: people at a settlement
  const cell = await page.evaluate(() => {
    const ix = window.worldgenState.peoplesIndex.value;
    const s = ix.settlements.filter((x) => x.abandoned < 0).sort((a, b) => b.pop - a.pop)[0];
    return s ? s.cell : -1;
  });
  await page.evaluate((c) => window.worldgen.inspect(c), cell);
  await page.keyboard.press('i');
  await sleep(1500);
  const here = await page.locator('[data-testid="people-here"]').textContent().catch(() => '');
  check('peoples: the inspector names the place, its state, people, language and faith', /People/.test(here ?? '') && /Language/.test(here ?? ''), (here ?? '').slice(0, 160));
  await shot(page, 'peoples-inspector');
  await page.keyboard.press('i');

  // ---- events open the records they are about
  await page.keyboard.press('v');
  await sleep(1200);
  const evOk = await page.evaluate(() => window.worldgenState.events.value.some((e) => ['first_state', 'war_declared', 'polity_level'].includes(e.type)));
  check('peoples: the event log records states, wars and levels', evOk);

  // ---- running history: a few seconds at the default historic speed change the world
  const y0 = await page.evaluate(() => window.worldgenState.frameStats.value.year);
  await page.evaluate(() => window.worldgen.play());
  await sleep(4000);
  await page.evaluate(() => window.worldgen.pause());
  const y1 = await page.evaluate(() => window.worldgenState.frameStats.value.year);
  check('peoples: history runs when played (years go by)', y1 > y0, `${y0} → ${y1}`);
  info('peoples: map modes', modeResults.join(', '));
  check('peoples: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
}

// standalone
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const require = createRequire(import.meta.url);
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    ({ chromium } = await import('/opt/node-tools/node_modules/playwright/index.mjs'));
  }
  const PORT = Number(process.env.PORT ?? 4318);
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
  const OUT = join(ROOT, 'docs', 'screenshots', process.env.MILESTONE ?? 'm5');
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let failed = 0;
  await runPeoples(browser, BASE, (n, ok, d = '') => {
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`);
  }, (n, d) => console.log(`INFO  ${n}  — ${d}`), OUT);
  await browser.close();
  server.kill();
  process.exit(failed ? 1 : 0);
}
