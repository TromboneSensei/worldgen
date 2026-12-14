// The small test planet (f = 4, 162 cells) runs the real loop: plates, climate, rivers.
import { beforeAll, describe, expect, it } from 'vitest';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';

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
    // discharge arriving in sinks equals the total runoff generated on land
    let sinkIn = 0;
    let generated = 0;
    const R2 = w.params.radiusKm * w.params.radiusKm;
    for (let c = 0; c < w.grid.N; c++) {
      if (w.f.elev[c] < w.seaLevel) {
        for (let q = w.grid.nbrStart[c]; q < w.grid.nbrStart[c + 1]; q++) {
          const n = w.grid.nbr[q];
          if (w.f.flowTo[n] === c) sinkIn += w.f.discharge[n];
        }
      } else {
        const et = Math.min(1200, Math.max(0, 300 + 25 * w.f.tempMean[c]));
        const r = w.f.precip[c] - et;
        if (r > 0) generated += (r * w.grid.area[c] * R2 * 1e3) / 31557600;
        if (w.f.flowTo[c] < 0) sinkIn += w.f.discharge[c];
      }
    }
    expect(Math.abs(sinkIn - generated)).toBeLessThan(1e-3 * Math.max(1, generated));
  });
});
