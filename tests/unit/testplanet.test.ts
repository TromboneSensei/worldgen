import { computeClimate } from '../../src/sim/climate.ts';
import { computeHydrology } from '../../src/sim/hydrology.ts';
// The small test planet (f = 4, 162 cells) runs the real loop: plates, climate, rivers.
import { beforeAll, describe, expect, it } from 'vitest';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation, climateInput } from '../../src/sim/simulation.ts';

let sim: Simulation;

function drainsToSink(sim: Simulation): boolean {
  const w = sim.world;
  const N = w.grid.N;
  for (let c = 0; c < N; c++) {
    let cur = c;
    let steps = 0;
    while (w.f.flowTo[cur] >= 0) {
      cur = w.f.flowTo[cur];
      if (++steps > N) return false;
    }
  }
  return true;
}

describe('test planet (162 cells)', () => {
  beforeAll(async () => {
    sim = await Simulation.create(defaultSettings('TESTPL4N', 'T'), new InlineExecutor());
  });

  it('starts molten with plates covering every cell', () => {
    const w = sim.world;
    expect(w.grid.N).toBe(162);
    expect(w.surfaceTempK).toBe(1800);
    for (let c = 0; c < w.grid.N; c++) expect(w.tect.alive[w.f.plate[c]]).toBe(1);
  });

  it('cools, forms oceans and keeps the plate system consistent for 600 Myr', async () => {
    const w = sim.world;
    const N = w.grid.N;
    for (let year = 25e6; year <= 600e6; year += 25e6) {
      await sim.advanceTo(year);
      // every cell shows a live particle of a live plate
      for (let c = 0; c < N; c++) {
        const k = w.tect.cellPart[c];
        expect(k).toBeGreaterThanOrEqual(0);
        expect(w.tect.pPlate[k]).toBeGreaterThanOrEqual(0);
        expect(w.tect.alive[w.f.plate[c]]).toBe(1);
        expect(Number.isFinite(w.f.elev[c])).toBe(true);
      }
      // frame map and particles agree
      for (let k = 0; k < w.tect.hi; k++) {
        const p = w.tect.pPlate[k];
        if (p >= 0) expect(w.tect.frameMap[p * N + w.tect.pFrame[k]]).toBe(k);
      }
    }
    expect(w.crustSolid).toBe(true);
    expect(w.oceansExist).toBe(true);
    expect(Number.isFinite(w.seaLevel)).toBe(true);
    expect(w.events.map((e) => e.type)).toContain('oceans_formed');
  });

  it('produces a finite climate with warm tropics and cold poles', async () => {
    await sim.settle();
    const w = sim.world;
    let eq = 0, eqN = 0, pole = 0, poleN = 0;
    for (let c = 0; c < w.grid.N; c++) {
      const lat = Math.abs(w.grid.lat[c]) * 57.3;
      expect(Number.isFinite(w.f.tempMean[c])).toBe(true);
      expect(w.f.precip[c]).toBeGreaterThanOrEqual(0);
      if (lat < 20) { eq += w.f.tempMean[c]; eqN++; }
      if (lat > 65) { pole += w.f.tempMean[c]; poleN++; }
    }
    expect(eq / eqN).toBeGreaterThan(pole / poleN + 20);
  });

  it('drains every land cell to the sea or a basin, with conserved discharge', async () => {
    await sim.settle();
    expect(drainsToSink(sim)).toBe(true);
    const w = sim.world;
    // the water budget closes: what land and lakes take in reaches the sea or evaporates from lakes
    const { params } = climateInput(w);
    const cl = computeClimate(w.grid, {
      elev: w.f.elev, seaLevel: w.seaLevel, oceansExist: w.oceansExist, surfaceTempK: w.surfaceTempK,
      orogeny: w.f.orogeny, cover: climateInput(w).cover, params,
    });
    const hy = computeHydrology(w.grid, {
      elev: w.f.elev, seaLevel: w.seaLevel, oceansExist: w.oceansExist, precip: w.f.precip,
      pet: cl.pet, radiusKm: w.params.radiusKm, cover: climateInput(w).cover,
    });
    const b = hy.budget;
    expect(b.input).toBeGreaterThan(0);
    expect(Math.abs(b.toSea + b.evaporated - b.input)).toBeLessThan(1e-6 * b.input);
    // and the sea's inflow is what the cells beside it pass on
    let sinkIn = 0;
    for (let c = 0; c < w.grid.N; c++) {
      const t = hy.flowTo[c];
      if (w.f.elev[c] >= w.seaLevel && t >= 0 && w.f.elev[t] < w.seaLevel) sinkIn += hy.discharge[c];
    }
    expect(Math.abs(sinkIn - b.toSea)).toBeLessThan(1e-6 * Math.max(1, b.toSea));
  });
});
