// Stress worlds: extreme settings must run without NaNs, negative quantities or broken invariants.
import { describe, expect, it } from 'vitest';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { defaultSettings, type Sliders } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';

const CASES: [string, Partial<Sliders>][] = [
  ['all ocean', { ocean: 31 }],
  ['almost all land', { ocean: 1 }],
  ['90 degree tilt', { tilt: 30 }],
  ['very low gravity', { gravity: 0 }],
  ['very high gravity', { gravity: 15 }],
  ['two suns', { suns: 2 }],
  ['three suns, harsh', { suns: 3, harshness: 15 }],
  ['max magic, max oddness', { magic: 15, oddness: 15 }],
  ['tiny, fast-spinning', { planetSize: 0, dayLength: 0 }],
  ['huge, slow-spinning', { planetSize: 15, dayLength: 15 }],
];

describe('stress worlds', () => {
  for (const [name, over] of CASES) {
    it(name, async () => {
      const exec = new InlineExecutor();
      const sim = await Simulation.create({ ...defaultSettings('STRESS01', 'T'), ...over }, exec);
      await sim.advanceTo(400e6);
      await sim.settle();
      const w = sim.world;
      const f = w.f;
      expect(w.oceansExist).toBe(true);
      expect(Number.isFinite(w.seaLevel)).toBe(true);
      let land = 0;
      for (let c = 0; c < w.grid.N; c++) {
        expect(Number.isFinite(f.elev[c])).toBe(true);
        expect(Number.isFinite(f.tempMean[c])).toBe(true);
        expect(f.precip[c]).toBeGreaterThanOrEqual(0);
        expect(f.discharge[c]).toBeGreaterThanOrEqual(0);
        expect(f.mana[c]).toBeGreaterThanOrEqual(0);
        expect(f.plate[c]).toBeLessThan(w.tect.cap);
        if (f.elev[c] > w.seaLevel) land++;
      }
      const landFrac = land / w.grid.N;
      if (over.ocean === 31) expect(landFrac).toBeLessThan(0.08);
      if (over.ocean === 1) expect(landFrac).toBeGreaterThan(0.6);
      if (over.magic === 15) expect(Math.max(...f.mana)).toBeGreaterThan(0);
      if (over.magic === undefined || over.magic === 0) expect(Math.max(...f.mana)).toBe(0);
    });
  }
});
