// Continent shapes and heights over geologic time (DESIGN.md §3.1): numbers checked against
// Earth's (land ~29 %, ~25 % of land below 200 m, ~1 % above 5 km) with generous bands, since
// these are single worlds at the smallest useful size.
import { describe, expect, it } from 'vitest';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { landStats } from '../../src/sim/landstats.ts';
import { routeSediment } from '../../src/sim/tectonics.ts';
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
        // every visible crust value is a real number (session 2 found 0/0 in hole healing)
        const T = sim.world.tect;
        for (let c = 0; c < sim.world.grid.N; c++) {
          expect(Number.isFinite(T.pThick[T.cellPart[c]])).toBe(true);
          expect(Number.isFinite(sim.world.f.elev[c])).toBe(true);
        }
      }
    }, 60000);
  }
});

describe('sediment routing (XS)', () => {
  it('conserves volume and builds only under water (sea or lake)', async () => {
    const sim = await Simulation.create(defaultSettings('TESTWRLD', 'XS'), new InlineExecutor());
    await sim.advanceTo(400e6);
    await sim.settle();
    const w = sim.world;
    const g = w.grid;
    const N = g.N;
    const T = w.tect;
    // a unique particle per cell, so volume = Σ thickness × area is well defined
    const owner = new Map<number, number>();
    for (let c = 0; c < N; c++) if (!owner.has(T.cellPart[c])) owner.set(T.cellPart[c], c);
    const volume = () => {
      let v = 0;
      for (const [k, c] of owner) v += T.pThick[k] * g.area[c];
      return v;
    };
    const sed = new Float64Array(N);
    let input = 0;
    for (let c = 0; c < N; c++) {
      if (w.f.elev[c] > w.seaLevel + 500 && owner.get(T.cellPart[c]) === c) {
        sed[c] = 0.5 * g.area[c];
        input += sed[c];
      }
    }
    expect(input).toBeGreaterThan(0);
    const before = volume();
    const wasSea = Array.from(w.f.elev, (e) => e < w.seaLevel);
    const wasLake = Array.from(w.f.elev, (e, c) => e >= w.seaLevel && w.f.lake[c] > 0);
    const lakeTop = Array.from(w.f.elev, (e, c) => e + w.f.lake[c]);
    const thickBefore = Array.from({ length: N }, (_, c) => T.pThick[T.cellPart[c]]);
    const left = routeSediment(w, sed);
    const placed = volume() - before;
    expect(left).toBeGreaterThanOrEqual(0);
    // thickness is stored as float32 (≈ 6e-8 relative), so exact to storage precision
    expect(Math.abs(placed + left - input) / input).toBeLessThan(1e-6);
    // a delta shares the open-sea load with the deep ocean, so some always goes on
    expect(left).toBeGreaterThan(0);
    for (let c = 0; c < N; c++) {
      if (T.pThick[T.cellPart[c]] > thickBefore[c] + 1e-12) expect(wasSea[c] || wasLake[c]).toBe(true);
      // fill never raises a cell above the water it filled
      if (wasSea[c] && owner.get(T.cellPart[c]) === c) expect(w.f.elev[c]).toBeLessThanOrEqual(w.seaLevel + 1e-6);
      if (wasLake[c] && owner.get(T.cellPart[c]) === c) expect(w.f.elev[c]).toBeLessThanOrEqual(lakeTop[c] + 1e-3);
    }
  }, 60000);
});
