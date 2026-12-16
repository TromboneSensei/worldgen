// The "Food for people" view (DESIGN.md §3.7 "Food potential"): the sim's food potential, worked
// out once per tick for the layer and the inspector. Display only.

import { foodPotential, ROUTE, type FoodPotential } from '../sim/peoples/food.ts';
import type { World } from '../sim/world.ts';
import type { CellFood } from './protocol.ts';

const cache = new WeakMap<World, { tick: number; fp: FoodPotential }>();

/** The world's food potential as of its current tick (cached). */
export function foodOf(w: World): FoodPotential {
  const hit = cache.get(w);
  if (hit && hit.tick === w.geoTicks) return hit.fp;
  const fp = foodPotential(w);
  cache.set(w, { tick: w.geoTicks, fp });
  return fp;
}

/** Food potential of one land cell, or null at sea, on ice or before life. */
export function cellFood(w: World, c: number): CellFood | null {
  if (!w.life) return null;
  const fp = foodOf(w);
  if (!(fp.forage[c] > 0) && fp.routes[c] === 0) return null;
  return {
    forage: fp.forage[c],
    farm: fp.farm[c],
    herd: fp.herd[c],
    fish: fp.fish[c],
    farming: (fp.routes[c] & ROUTE.farm) !== 0,
    herding: (fp.routes[c] & ROUTE.herd) !== 0,
    fishing: (fp.routes[c] & ROUTE.fish) !== 0,
    crops: fp.crops[c],
    herds: fp.herds[c],
    catches: fp.catches[c],
  };
}
