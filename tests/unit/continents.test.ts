// Continent shapes and heights over geologic time (DESIGN.md §3.1): numbers checked against
// Earth's (land ~29 %, ~25 % of land below 200 m, ~1 % above 5 km) with generous bands, since
// these are single worlds at the smallest useful size.
import { describe, expect, it } from 'vitest';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { landStats } from '../../src/sim/landstats.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';

describe('continents (XS)', () => {
  for (const seed of ['TESTWRLD', 'ALPHA001']) {
    it(`${seed}: land fraction, lowlands, highlands and several land masses at 300 and 900 Myr`, async () => {
      const sim = await Simulation.create(defaultSettings(seed, 'XS'), new InlineExecutor());
      for (const y of [300e6, 900e6]) {
        await sim.advanceTo(y);
        await sim.settle();
        const s = landStats(sim.world);
        const below = (i: number) => s.hyp.slice(0, i + 1).reduce((a, b) => a + b, 0);
        expect(s.landFrac).toBeGreaterThan(0.15);
        expect(s.landFrac).toBeLessThan(0.4);
        expect(below(0)).toBeGreaterThan(0.15); // < 200 m (session 1: 5-17 %)
        expect(below(2)).toBeGreaterThan(0.6); // < 1 km
        expect(s.hyp[6]).toBeLessThan(0.04); // ≥ 5 km
        expect(s.masses).toBeGreaterThanOrEqual(2);
      }
    }, 60000);
  }
});
