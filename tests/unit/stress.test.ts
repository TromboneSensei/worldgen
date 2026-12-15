// Stress worlds: extreme settings must run without NaNs, negative quantities or broken invariants.
import { afterAll, describe, expect, it } from 'vitest';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { defaultSettings, type Sliders } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import { BIOME, BIOME_NAMES } from '../../src/sim/climate.ts';
import { CO2_MAX, CO2_MIN } from '../../src/sim/carbon.ts';
import { getRegionGrid, regionClimate, NHAB } from '../../src/sim/life/regions.ts';
import { isLethal } from '../../src/sim/life/ecology.ts';
import { REALM_HAB } from '../../src/sim/life/species.ts';

/** Worlds of the stress set that had life by 1 Gyr (reported after the run). */
const withLife: string[] = [];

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
  ['harsh dry Pangaea', { ocean: 4, harshness: 15 }],
];

const FOREST: number[] = [BIOME.taiga, BIOME.temperateForest, BIOME.temperateRainforest, BIOME.tropicalSeasonal, BIOME.rainforest];

describe('stress worlds', () => {
  afterAll(() => console.log(`stress worlds with life by 1 Gyr: ${withLife.length}/${CASES.length} (${withLife.join(', ')})`));
  for (const [name, over] of CASES) {
    it(name, async () => {
      const exec = new InlineExecutor();
      const sim = await Simulation.create({ ...defaultSettings('STRESS01', 'T'), ...over }, exec);
      await sim.advanceTo(1000e6);
      // the lethal rule holds against the climate life last ticked with; settle() below applies
      // the next (lag-1) climate, which the next life tick would answer
      let lethal = 0;
      if (sim.world.life) {
        const L0 = sim.world.life;
        const rg0 = getRegionGrid(sim.world.grid.f);
        const rc0 = regionClimate(sim.world, rg0);
        for (let i = 0; i < L0.nE; i++) {
          const s = L0.eSp[i], r = L0.eReg[i];
          if (isLethal(L0.sp, s, rc0.T[r * NHAB + REALM_HAB[L0.sp.realm[s]]], rc0.mana[r])) lethal++;
        }
      }
      expect(lethal).toBe(0);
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
      // M2 systems hold on every extreme: carbon in bounds, disasters counted, sea level from ice
      expect(w.co2).toBeGreaterThanOrEqual(CO2_MIN);
      expect(w.co2).toBeLessThanOrEqual(CO2_MAX);
      for (const v of Object.values(w.tally)) expect(v).toBeGreaterThanOrEqual(0);
      // rivers reach the sea or a basin floor (no neighbour lower)
      const N = w.grid.N;
      for (let c = 0; c < N; c++) {
        if (f.elev[c] < w.seaLevel) continue;
        let x = c;
        let steps = 0;
        while (f.flowTo[x] >= 0 && steps <= N) { x = f.flowTo[x]; steps++; }
        expect(steps).toBeLessThanOrEqual(N);
        if (f.elev[x] >= w.seaLevel) {
          for (let q = w.grid.nbrStart[x]; q < w.grid.nbrStart[x + 1]; q++) expect(f.elev[w.grid.nbr[q]]).toBeGreaterThanOrEqual(f.elev[x]);
        }
      }
      // biomes are real classes and match the climate at the coarsest level: sea classes only at
      // sea, forests never where the year is frozen or rainless, hot desert never cold
      for (let c = 0; c < N; c++) {
        const b = f.biome[c];
        expect(b).toBeLessThan(BIOME_NAMES.length);
        if (f.elev[c] >= w.seaLevel) expect(b).toBeGreaterThanOrEqual(BIOME.lake);
        if (FOREST.includes(b)) {
          expect(f.tempMean[c]).toBeGreaterThan(-15);
          expect(f.precip[c]).toBeGreaterThan(200);
        }
        if (b === BIOME.hotDesert) expect(f.tempMean[c]).toBeGreaterThan(5);
      }
      const landFrac = land / w.grid.N;
      if (over.ocean === 31) expect(landFrac).toBeLessThan(0.08);
      if (over.ocean === 1) expect(landFrac).toBeGreaterThan(0.6);
      if (over.magic === 15) expect(Math.max(...f.mana)).toBeGreaterThan(0);
      if (over.magic === undefined || over.magic === 0) expect(Math.max(...f.mana)).toBe(0);
      // life (session 4) holds the kill criteria on every extreme: no negative or non-finite
      // populations, no population where the climate is lethal to it, plant cover in 0..1 and
      // only where there is life, every dead species dated
      const L = w.life;
      if (!L) return;
      withLife.push(name);
      for (let i = 0; i < L.nE; i++) {
        const s = L.eSp[i];
        expect(Number.isFinite(L.eN[i])).toBe(true);
        expect(L.eN[i]).toBeGreaterThan(0);
        expect(L.sp.died[s]).toBeLessThan(0);
      }
      for (let c = 0; c < N; c++) {
        expect(L.plantCover[c]).toBeGreaterThanOrEqual(0);
        expect(L.plantCover[c]).toBeLessThanOrEqual(1);
      }
      for (let s = 1; s < L.sp.n; s++) if (L.sp.died[s] >= 0) expect(L.sp.died[s]).toBeLessThanOrEqual(w.t);
      expect(L.o2).toBeGreaterThanOrEqual(0);
    });
  }
});
