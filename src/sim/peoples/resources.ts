// Natural resources per cell (DESIGN.md §7 resource requirements): the food bases from the food
// potential, water and timber from climate and plants, and ores from geology plus a per-cell hash
// (copper and gold in mountain belts, iron and uranium on old continental crust, sulfur at
// volcanoes, crystals and mana only where magic is). Pure in the world state, so it is neither
// saved nor fingerprinted.

import { BIOME } from '../climate.ts';
import { RIVER_THRESHOLD } from '../hydrology.ts';
import { hashFloat, streamKey } from '../rng.ts';
import { RESOURCES, type ResourceId } from '../tech/techs.ts';
import type { World } from '../world.ts';
import { ROUTE, type FoodPotential } from './food.ts';

export const RES_INDEX = Object.fromEntries(RESOURCES.map((r, i) => [r.id, i])) as Record<ResourceId, number>;
export const RES_IDS: ResourceId[] = RESOURCES.map((r) => r.id);

const FOREST = new Set<number>([BIOME.taiga, BIOME.temperateForest, BIOME.temperateRainforest, BIOME.tropicalSeasonal, BIOME.rainforest]);

/** Resource bits (1 << RES_INDEX) per cell; 0 at sea. */
export function cellResources(w: World, fp: FoodPotential): Uint32Array {
  const g = w.grid, f = w.f, N = g.N;
  const out = new Uint32Array(N);
  const key = streamKey(w.seed, 'resources');
  const magic = w.params.magic;
  const cover = w.life?.plantCover;
  const bit = (r: ResourceId) => 1 << RES_INDEX[r];
  for (let c = 0; c < N; c++) {
    const h = f.elev[c] - w.seaLevel;
    if (h < 0) continue;
    let b = 0;
    if (fp.routes[c] & ROUTE.farm) b |= bit('domesticable_plant');
    if (fp.routes[c] & ROUTE.herd) b |= bit('domesticable_animal');
    if (f.discharge[c] >= RIVER_THRESHOLD) b |= bit('river');
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      if (f.elev[g.nbr[q]] < w.seaLevel) {
        b |= bit('coast');
        break;
      }
    }
    if (FOREST.has(f.biome[c]) && (!cover || cover[c] >= 0.3)) b |= bit('timber');
    const oro = f.orogeny[c], volc = f.volcanism[c];
    const cont = f.crustType[c] === 1;
    const old = cont && f.crustAge[c] > 500;
    if (h > 400 || oro > 0.05) b |= bit('stone');
    const u = (i: number) => hashFloat(key, c, i);
    if (u(1) < 0.04 + 0.3 * (oro + volc)) b |= bit('copper');
    if (cont && u(2) < 0.015 + 0.1 * oro) b |= bit('tin');
    if (u(3) < (old ? 0.12 : 0.04)) b |= bit('iron');
    if (cont && h < 800 && u(4) < 0.07) b |= bit('coal');
    if (h < 300 && u(5) < 0.04) b |= bit('oil');
    if (f.precip[c] < 400 && u(6) < 0.15) b |= bit('saltpeter');
    if (volc > 0.2 || u(7) < 0.01) b |= bit('sulfur');
    if (u(8) < 0.015 + 0.06 * oro) b |= bit('gold');
    if (old && f.crustAge[c] > 1000 && u(9) < 0.03) b |= bit('uranium');
    if (magic > 0 && f.mana[c] > 0.3) {
      b |= bit('mana');
      if (u(10) < 0.25 * magic) b |= bit('rare_crystal');
    }
    out[c] = b;
  }
  return out;
}

/** The resource ids in a bit mask, in table order. */
export function resourceSet(bits: number): Set<ResourceId> {
  const s = new Set<ResourceId>();
  for (let i = 0; i < RES_IDS.length; i++) if (bits & (1 << i)) s.add(RES_IDS[i]);
  return s;
}
