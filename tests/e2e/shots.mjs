// Comparison screenshots (globe, close-up, coastline; desktop and phone) for before/after reviews.
//   npm run build && node tests/e2e/shots.mjs <prefix>     → docs/screenshots/<MILESTONE>/<prefix>-*.png
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PREFIX = process.argv[2] ?? 'shot';
const OUT = join(ROOT, 'docs', 'screenshots', process.env.MILESTONE ?? 'm2');
const PORT = 4318;
const CODE = process.env.VIEW_CODE ?? 'TESTWRLD';
const YEAR = Number(process.env.VIEW_YEAR ?? 900e6);
const GL = process.env.HARDWARE_GL ? [] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = await import('/opt/node-tools/node_modules/playwright/index.mjs'));
}
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
const ready = (page) =>
  page.waitForFunction(() => window.worldgen?.globe?.isReady && window.worldgenState?.worldInfo.value, null, { timeout: 120000, polling: 100 });

/** Flies to the highest sunlit continental cell (kind 'peak') or a sunlit coastal land cell ('coast'). */
async function flyTo(page, kind, alt, heading) {
  await page.evaluate(
    ({ kind, alt, heading }) => {
      const g = window.worldgen.globe;
      const a = g.lastFrame.texA, cf = g.lastFrame.texC, sun = g.uniforms.uSunDir.value;
      const info = window.worldgenState.worldInfo.value;
      const N = info.N;
      const sea = g.lastFrame.stats.seaLevel;
      const m = g.meshInfo;
      let best = -1, bestScore = -Infinity;
      for (let c = 0; c < N; c++) {
        const d = g.toWorld(g.cellDirection(c)).dot(sun);
        if (d < 0.5) continue;
        if (kind === 'peak') {
          if (!(cf[c * 4 + 3] & 1)) continue;
          if (a[c * 4] > bestScore) (bestScore = a[c * 4]), (best = c);
        } else {
          if (a[c * 4] <= sea) continue;
          let sea0 = 0;
          for (let q = m.nbrStart[c]; q < m.nbrStart[c + 1]; q++) if (a[m.nbr[q] * 4] <= sea) sea0++;
          const score = sea0 > 0 && sea0 < 4 ? d : -1;
          if (score > bestScore) (bestScore = score), (best = c);
        }
      }
      if (best < 0) best = 0;
      g.holdSpin(1e9);
      g.spinEnabled = false;
      g.cam.flyTo(g.toWorld(g.cellDirection(best)), alt);
      if (heading !== undefined) g.cam.setHeading?.(heading);
      if (heading !== undefined && !g.cam.setHeading) g.cam.target.heading = heading;
    },
    { kind, alt, heading },
  );
  await sleep(5000);
}

const browser = await chromium.launch({ args: GL });
let saved;
try {
  for (const dev of [
    { name: 'desktop', opts: { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 } },
    { name: 'phone', opts: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true } },
  ]) {
    const ctx = await browser.newContext(dev.opts);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('pageerror', e.message));
    await page.goto(`${BASE}#${CODE}`);
    await ready(page);
    if (!saved) {
      await page.evaluate((y) => window.worldgen.advanceTo(y), YEAR);
      saved = await page.evaluate(async () => {
        const m = await window.worldgen.exportBytes();
        const u = new Uint8Array(m.bytes);
        let s = '';
        for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
        return { b64: btoa(s), year: m.year };
      });
    } else {
      await page.evaluate((b) => {
        const s = atob(b);
        const u = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
        window.worldgen.loadBytes(u.buffer);
      }, saved.b64);
      await page.waitForFunction((y) => window.worldgenState.simYear.value === y, saved.year, { timeout: 60000 });
    }
    await page.evaluate(() => window.worldgen.pause());
    await ready(page);
    await page.evaluate(() => {
      const g = window.worldgen.globe;
      g.spinEnabled = false;
      g.holdSpin(1e9);
    });
    await sleep(2500);
    await page.screenshot({ path: join(OUT, `${PREFIX}-${dev.name}-globe.png`) });
    await flyTo(page, 'peak', 0.2, 0.6);
    await page.screenshot({ path: join(OUT, `${PREFIX}-${dev.name}-closeup.png`) });
    await flyTo(page, 'coast', 0.12, 0);
    await page.screenshot({ path: join(OUT, `${PREFIX}-${dev.name}-coast.png`) });
    console.log('done', dev.name);
    await ctx.close();
  }
} finally {
  await browser.close();
  server.kill();
}
