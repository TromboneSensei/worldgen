// What the globe draws must be coherent at every tick, not only on settled climate ticks: the
// climate and hydrology are a lag-1 job run every CLIMATE_EVERY ticks, while tectonics, erosion
// and sea level move every tick. Frames therefore draw the terrain the applied climate was computed
// from (world.ts `shown`). Session 2 measured the drawn state before this: 35-50 % of land cells'
// river paths ended on a slope and 10-15 % of land cells showed a sea biome.
import { describe, expect, it } from 'vitest';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import { BIOME } from '../../src/sim/climate.ts';
import { buildFrame, cellInfo } from '../../src/worker/frame.ts';

describe('drawn state is coherent between climate steps', () => {
  it('coast, biomes and rivers in a frame agree at odd and even ticks, unsettled', async () => {
    const sim = await Simulation.create(defaultSettings('TESTWRLD', 'XS'), new InlineExecutor());
    for (const y of [600e6, 602.5e6, 605e6, 902.5e6]) {
      await sim.advanceTo(y); // no settle: exactly what the sim worker sends between climate steps
      const w = sim.world;
      expect(w.shown).not.toBeNull();
      const fr = buildFrame(w, { tickMs: 0, yearsPerSecond: 0 });
      const L = fr.stats.seaLevel;
      const g = w.grid, N = g.N, f = w.f;
      const E = (c: number) => fr.texA[c * 4];
      for (let c = 0; c < N; c++) {
        const b = fr.texC[c * 4];
        if (E(c) >= L) expect(b).toBeGreaterThanOrEqual(BIOME.lake);
        else expect(b).toBeLessThanOrEqual(BIOME.seaIce);
        if (E(c) < L) continue;
        // every drawn river path ends at the drawn sea or a drawn basin floor
        let x = c, s = 0;
        while (f.flowTo[x] >= 0 && s <= N) { x = f.flowTo[x]; s++; }
        expect(s).toBeLessThanOrEqual(N);
        if (E(x) >= L) for (let q = g.nbrStart[x]; q < g.nbrStart[x + 1]; q++) expect(E(g.nbr[q])).toBeGreaterThanOrEqual(E(x));
      }
      // river segments start on drawn land
      for (let i = 0; i < fr.rivers.length; i += 2) expect(E(fr.rivers[i])).toBeGreaterThan(L);
      // the inspector reports the same height and sea level as the frame
      const ci = cellInfo(w, 123);
      expect(ci.elev).toBe(E(123));
      expect(ci.seaLevel).toBe(L);
    }
  }, 120000);
});
