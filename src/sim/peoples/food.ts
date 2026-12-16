// Food potential (DESIGN.md §3.7 "Food potential"): what people could live on in each place, by
// route, from the climate and the life that is actually there. Built in the optimisation session
// as session 5's foundation: the population model's carrying capacity K_c and the base half of the
// food-surplus gate (§2.6 item 6) read it. Pure: it reads the world and changes nothing, so it is
// neither saved nor fingerprinted, and the simulation does not call it yet.

import { RIVER_THRESHOLD } from '../hydrology.ts';
import { BIOME } from '../climate.ts';
import { clamp, dcos, dpow } from '../dmath.ts';
import { getRegionGrid, miami, regionClimate, C_PER_DRY, NHAB } from '../life/regions.ts';
import { KINGDOM, REALM, TROPH, type SpeciesTable } from '../life/species.ts';
import type { World } from '../world.ts';

/** Food-surplus routes (bits): each is a reliable food income that can found a settlement. */
export const ROUTE = { farm: 1, herd: 2, fish: 4 } as const;
/** The surplus tech each route needs (techs.ts ids). */
export const ROUTE_TECH = { farm: 'cultivation', herd: 'animal_husbandry', fish: 'fishing' } as const;

/** How far a people's food base reaches: crops "within about 300 km" (§3.7), herds and catches the same. */
export const REACH_KM = 300;
/** Farming needs at least this many domesticable plant species in reach (§3.7). */
export const MIN_CROPS = 2;

// ---------------------------------------------------------------- what a species could be to people

/** A domesticable plant: a land plant of modest size with high domesticability (a crop). */
export function isCrop(sp: SpeciesTable, s: number): boolean {
  return sp.kingdom[s] === KINGDOM.plant && sp.realm[s] === REALM.land && sp.domest[s] >= 0.45 && sp.logM[s] >= -2 && sp.logM[s] <= 2.5;
}

/** A domesticable herd animal: a social land plant-eater (or omnivore) of 3 kg to 2 t, docile enough. */
export function isHerd(sp: SpeciesTable, s: number): boolean {
  const t = sp.troph[s];
  return (
    sp.kingdom[s] === KINGDOM.animal && sp.realm[s] === REALM.land && (t === TROPH.herbivore || t === TROPH.omnivore) &&
    sp.domest[s] >= 0.5 && sp.social[s] >= 0.45 && sp.logM[s] >= 0.5 && sp.logM[s] <= 3.3
  );
}

/** A food catch: a sea or freshwater animal of 30 g to 300 kg that is not a top predator. */
export function isCatch(sp: SpeciesTable, s: number): boolean {
  return sp.kingdom[s] === KINGDOM.animal && (sp.realm[s] === REALM.marine || sp.realm[s] === REALM.fresh) && sp.logM[s] >= -1.5 && sp.logM[s] <= 2.5 && sp.troph[s] !== TROPH.apex;
}

/** Game: a land animal of 100 g or more that foragers can hunt (feeds the forage capacity). */
export function isGame(sp: SpeciesTable, s: number): boolean {
  return sp.kingdom[s] === KINGDOM.animal && (sp.realm[s] === REALM.land || sp.realm[s] === REALM.air) && sp.troph[s] !== TROPH.apex && sp.logM[s] >= -1;
}

// ---------------------------------------------------------------- per-cell potential

export interface FoodPotential {
  /** Persons per km² each route could feed here (0 at sea, on ice, or where the route's base is out of reach). */
  forage: Float32Array;
  farm: Float32Array;
  herd: Float32Array;
  fish: Float32Array;
  /** Routes whose base is in reach (ROUTE bits). */
  routes: Uint8Array;
  /** Distinct crop, herd-animal and catch species in reach (capped at 255). */
  crops: Uint8Array;
  herds: Uint8Array;
  catches: Uint8Array;
}

/** Biomes whose plant cover is open grazing (the rest graze at a quarter, in clearings). */
function openness(b: number): number {
  switch (b) {
    case BIOME.grassland:
    case BIOME.savanna:
    case BIOME.tundra:
    case BIOME.mediterranean:
    case BIOME.alpine:
    case BIOME.coldDesert:
    case BIOME.hotDesert:
    case BIOME.wetland:
      return 1;
    case BIOME.taiga:
    case BIOME.temperateForest:
    case BIOME.temperateRainforest:
    case BIOME.tropicalSeasonal:
    case BIOME.rainforest:
      return 0.25;
  }
  return 0;
}

/** Foraging capacity from a production (g dry matter per m² per year), §3.7's K_forage. */
export function forageK(nppDry: number, coast: boolean, river: boolean, fauna: number): number {
  if (!(nppDry > 0)) return 0;
  return 0.04 * dpow(nppDry / 1000, 1.2) * (1 + (coast ? 0.5 : 0) + (river ? 0.5 : 0)) * fauna;
}

/** Farming fertility, §3.7: clamp(NPP/1200, 0, 1.2)·(1 + river + 0.5·volcanic soil)·slope penalty. */
export function fertility(nppPotDry: number, river: boolean, volcanicSoil: boolean, slope: number): number {
  const slopePenalty = clamp(1 - slope / 0.15, 0.1, 1);
  return clamp(nppPotDry / 1200, 0, 1.2) * (1 + (river ? 1 : 0) + (volcanicSoil ? 0.5 : 0)) * slopePenalty;
}

/**
 * Food potential of every cell, for the world as it is now (DESIGN.md §3.7):
 * - forage: K_forage = 0.04·(NPP/1000)^1.2·(1 + 0.5·coast + 0.5·river)·fauna, with NPP the Miami
 *   production of the plants actually there (potential × plant cover) and fauna = min(1, 0.4 + 0.2 ×
 *   game species in the region);
 * - herd: K_pastoral = 0.8·grass, grass = plant cover × openness of the biome, where a herd animal
 *   lives in reach;
 * - farm: K_farm = 30·fertility, where at least two crop species live in reach;
 * - fish: three times the foraging capacity of the water's own production (the sea's on a coast, the
 *   region's fresh water on a river or lakeshore), where a catch lives in that water in reach.
 * "In reach" is the cell's own region and every neighbouring region whose centre is within REACH_KM.
 * A lifeless world, or one without plants on land, has no potential anywhere.
 */
export function foodPotential(w: World): FoodPotential {
  const g = w.grid, f = w.f, N = g.N;
  const out: FoodPotential = {
    forage: new Float32Array(N), farm: new Float32Array(N), herd: new Float32Array(N), fish: new Float32Array(N),
    routes: new Uint8Array(N), crops: new Uint8Array(N), herds: new Uint8Array(N), catches: new Uint8Array(N),
  };
  const L = w.life;
  if (!L || !w.oceansExist) return out;
  const sp = L.sp;
  const rg = getRegionGrid(g.f);
  const R = rg.R;
  const rc = regionClimate(w, rg);
  // species of each role per region (CSR lists, species ascending: entries are sorted)
  const roleOf = new Int8Array(sp.n).fill(-1); // 0 crop, 1 herd, 2 sea catch, 3 fresh catch
  const game = new Int32Array(R);
  for (let s = 1; s < sp.n; s++) {
    if (sp.died[s] >= 0) continue;
    if (isCrop(sp, s)) roleOf[s] = 0;
    else if (isHerd(sp, s)) roleOf[s] = 1;
    else if (isCatch(sp, s)) roleOf[s] = sp.realm[s] === REALM.marine ? 2 : 3;
  }
  const lists: number[][][] = [[], [], [], []];
  for (let k = 0; k < 4; k++) for (let r = 0; r < R; r++) lists[k].push([]);
  for (let i = 0; i < L.nE; i++) {
    const s = L.eSp[i], r = L.eReg[i];
    if (roleOf[s] >= 0) lists[roleOf[s]][r].push(s);
    if (isGame(sp, s)) game[r]++;
  }
  const Rm = w.params.radiusKm * 1000;
  const cosReach = dcos((REACH_KM * 1000) / Rm);
  const cellM = g.spacing * Rm;
  const Lv = w.seaLevel;
  const stamp = new Int32Array(sp.n).fill(-1);
  const reach: number[] = [];
  const count = (k: number, c: number): number => {
    let n = 0;
    for (const r of reach) for (const s of lists[k][r]) if (stamp[s] !== c * 4 + k) { stamp[s] = c * 4 + k; n++; }
    return n;
  };
  for (let c = 0; c < N; c++) {
    if (f.elev[c] < Lv || f.ice[c] >= 0.5 || f.lake[c] > 0.5) continue;
    const r0 = rg.cellRegion[c];
    // regions in reach of this cell
    reach.length = 0;
    reach.push(r0);
    const px = g.pos[c * 3], py = g.pos[c * 3 + 1], pz = g.pos[c * 3 + 2];
    for (let q = rg.nbrStart[r0]; q < rg.nbrStart[r0 + 1]; q++) {
      const m = rg.nbr[q], cc = rg.centerCell[m];
      if (px * g.pos[cc * 3] + py * g.pos[cc * 3 + 1] + pz * g.pos[cc * 3 + 2] >= cosReach) reach.push(m);
    }
    // the place: coast, river or lakeshore, slope
    let coast = false, lakeside = false, slope = 0;
    const h = f.elev[c];
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      if (f.elev[n] < Lv) coast = true;
      else if (f.lake[n] > 0.5) lakeside = true;
      const d = Math.abs(f.elev[n] - h) / cellM;
      if (d > slope) slope = d;
    }
    const river = f.discharge[c] >= RIVER_THRESHOLD;
    const T = f.tempMean[c], P = f.precip[c] > 0 ? f.precip[c] : 0;
    const nppPot = miami(T, P);
    const cover = L.plantCover[c];
    const fauna = Math.min(1, 0.4 + 0.2 * game[r0]);
    const forage = forageK(nppPot * cover, coast, river, fauna);
    out.forage[c] = forage;
    const crops = count(0, c), herds = count(1, c);
    const seaCatch = coast ? count(2, c) : 0;
    const freshCatch = river || lakeside ? count(3, c) : 0;
    out.crops[c] = Math.min(255, crops);
    out.herds[c] = Math.min(255, herds);
    out.catches[c] = Math.min(255, seaCatch + freshCatch);
    let routes = 0;
    if (crops >= MIN_CROPS) {
      routes |= ROUTE.farm;
      out.farm[c] = 30 * fertility(nppPot, river, f.volcanism[c] >= 0.2, slope);
    }
    if (herds > 0) {
      routes |= ROUTE.herd;
      out.herd[c] = 0.8 * cover * openness(f.biome[c]);
    }
    if (seaCatch + freshCatch > 0) {
      routes |= ROUTE.fish;
      // the water's own production, g dry matter per m² per year
      const water = (hh: number) => (rc.area[r0 * NHAB + hh] > 0 ? rc.npp[r0 * NHAB + hh] / rc.area[r0 * NHAB + hh] / C_PER_DRY : 0);
      let wNpp = 0;
      if (seaCatch > 0) wNpp = water(0);
      if (freshCatch > 0) wNpp = Math.max(wNpp, water(1));
      out.fish[c] = 3 * forageK(wNpp, true, false, 1);
    }
    out.routes[c] = routes;
  }
  return out;
}

// ---------------------------------------------------------------- the gate and the capacity

/** Which surplus techs a people knows. */
export interface SurplusTechs {
  cultivation?: boolean;
  animal_husbandry?: boolean;
  fishing?: boolean;
}

/** Routes a people can use at cell c: a known surplus tech whose base is in reach there. */
export function usableRoutes(fp: FoodPotential, c: number, known: SurplusTechs): number {
  let r = 0;
  if (known.cultivation && fp.routes[c] & ROUTE.farm) r |= ROUTE.farm;
  if (known.animal_husbandry && fp.routes[c] & ROUTE.herd) r |= ROUTE.herd;
  if (known.fishing && fp.routes[c] & ROUTE.fish) r |= ROUTE.fish;
  return r;
}

/**
 * The food-surplus gate at one place (DESIGN.md §2.6 item 6): a settlement may be founded only
 * with a reliable food income, a known surplus tech whose base is in reach. foundSettlement (session
 * 5) offers and accepts a cell only when this is true; it is never tuned.
 */
export function surplusAllowsSettlement(fp: FoodPotential, c: number, known: SurplusTechs): boolean {
  return usableRoutes(fp, c, known) !== 0;
}

/** Carrying capacity K_c = max(K_forage, the usable routes' K), persons per km² (§3.7). */
export function carryingCapacity(fp: FoodPotential, c: number, known: SurplusTechs): number {
  const u = usableRoutes(fp, c, known);
  let k = fp.forage[c];
  if (u & ROUTE.farm && fp.farm[c] > k) k = fp.farm[c];
  if (u & ROUTE.herd && fp.herd[c] > k) k = fp.herd[c];
  if (u & ROUTE.fish && fp.fish[c] > k) k = fp.fish[c];
  return k;
}

/** The best capacity any route could give at c if its tech were known (the "Food potential" layer). */
export function bestPotential(fp: FoodPotential, c: number): number {
  return Math.max(fp.forage[c], fp.farm[c], fp.herd[c], fp.fish[c]);
}
