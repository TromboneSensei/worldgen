// Transient per-world context for the peoples tick (DESIGN.md §3.7): the food potential and
// resources of the current climate (recomputed when the slow tick advances `geoTicks`), cell areas
// in km², sea-crossing links by range, each polity's tech-derived parameters, the decision broker
// and scratch buffers. Everything here is derived from saved state, so it is never saved and a
// loaded world rebuilds the same values.

import { DecisionBroker } from '../decisions/broker.ts';
import { UtilityAgent } from '../decisions/agents.ts';
import { streamKey } from '../rng.ts';
import { ERAS, TECHS } from '../tech/techs.ts';
import { hasTech, techIndex, TECH_COUNT } from '../tech/techLogic.ts';
import type { World } from '../world.ts';
import { ROUTE, foodPotential, usableRoutes, type FoodPotential, type SurplusTechs } from './food.ts';
import { RES_INDEX, cellResources } from './resources.ts';
import type { Polity } from './state.ts';

/** Precipitation (mm/yr) below which a cell is dry land for 'dry' tech effects (pastoralism, irrigation). */
export const DRY_MM = 500;
/**
 * §3.7's K_farm (30·fertility, food.ts) is what mature pre-industrial farming feeds. First farmers
 * reach this share of it; the agricultural techs' carrying multipliers (plow, irrigation, crop
 * rotation, selective breeding, …) raise it from there (DESIGN.md §5 deviation).
 */
export const FARM_START = 0.25;
/** Sea crossings are capped at this many sea cells, whatever the tech says (ocean sailing: session 6). */
export const SEA_RANGE_CAP = 12;

/** What a polity's known techs mean for its people (recomputed when its tech set changes). */
export interface PolityParams {
  ver: number;
  surplus: SurplusTechs;
  forageMult: number;
  mAny: number;
  mDry: number;
  mRiver: number;
  mCoast: number;
  pastoral: boolean;
  /** Logistic growth rate per year (§3.7: 0.0008 foragers + the techs' growth adds). */
  r: number;
  seaRange: number;
  milMult: number;
  researchMult: number;
  /** Sum of the techs' stability adds. */
  inst: number;
  /** Highest polity level the techs allow (LEVEL index): chiefdom 2, kingdom 3, nation 4. */
  techLevel: number;
  /** Era index of the most advanced tech known (0 stone .. 7 future). */
  era: number;
  /** Cities (≥ 10,000) need farming: a polity without cultivation keeps its settlements at town size. */
  canCity: boolean;
  writing: boolean;
}

const ROUTE_TECHS = new Set(['cultivation', 'animal_husbandry', 'fishing']);
const ERA_INDEX = new Map(ERAS.map((e, i) => [e.id, i]));
const LEVEL_OF: Record<string, number> = { band: 0, tribe: 1, chiefdom: 2, kingdom: 3, nation: 4, empire: 5 };

export function polityParams(tech: Uint32Array, ver: number): PolityParams {
  const p: PolityParams = {
    ver, surplus: {}, forageMult: 1, mAny: 1, mDry: 1, mRiver: 1, mCoast: 1, pastoral: false, r: 0.0008,
    seaRange: 0, milMult: 1, researchMult: 1, inst: 0, techLevel: 1, era: 0, canCity: false, writing: false,
  };
  for (let i = 0; i < TECH_COUNT; i++) {
    if (!hasTech(tech, i)) continue;
    const t = TECHS[i];
    p.era = Math.max(p.era, ERA_INDEX.get(t.era) ?? 0);
    if (t.id === 'cultivation') p.surplus.cultivation = p.canCity = true;
    if (t.id === 'animal_husbandry') p.surplus.animal_husbandry = true;
    if (t.id === 'fishing') p.surplus.fishing = true;
    if (t.id === 'writing') p.writing = true;
    for (const fx of t.effects) {
      switch (fx.type) {
        case 'carrying':
          if (ROUTE_TECHS.has(t.id)) break; // the route's own capacity (food.ts) already counts it
          if (t.id === 'foraging_lore') p.forageMult *= fx.mult;
          else if (t.id === 'pastoralism') p.pastoral = true;
          else if (fx.where === 'dry') p.mDry *= fx.mult;
          else if (fx.where === 'river') p.mRiver *= fx.mult;
          else if (fx.where === 'coast') p.mCoast *= fx.mult;
          else p.mAny *= fx.mult;
          break;
        case 'growth':
          p.r += fx.add;
          break;
        case 'seaRange':
          p.seaRange = Math.max(p.seaRange, Math.min(SEA_RANGE_CAP, fx.cells));
          break;
        case 'military':
          p.milMult *= fx.mult;
          break;
        case 'research':
          p.researchMult *= fx.mult;
          break;
        case 'stability':
          p.inst += fx.add;
          break;
        case 'polity':
          p.techLevel = Math.max(p.techLevel, LEVEL_OF[fx.level] ?? 1);
          break;
      }
    }
  }
  return p;
}

export interface SeaLinks {
  start: Int32Array;
  list: Int32Array;
}

export interface PeoplesCtx {
  geo: number;
  fp: FoodPotential;
  res: Uint32Array;
  /** 1 where people can live: land above sea level, not a lake. */
  land: Uint8Array;
  dry: Uint8Array;
  river: Uint8Array;
  coast: Uint8Array;
  areaKm: Float64Array;
  seaLinks: Map<number, SeaLinks>;
  params: Map<number, PolityParams>;
  broker: DecisionBroker;
  /** Scratch (length N). */
  delta: Float64Array;
  bestIn: Float64Array;
  bestOwner: Uint16Array;
  bestCulture: Uint16Array;
  K: Float64Array;
  mark: Int32Array;
}

const CTX = new WeakMap<World, PeoplesCtx>();

/**
 * Marks a world's context stale: called whenever a climate solve is applied (simulation.ts), so the
 * food potential is never kept from a read made between a slow tick and its climate (which would
 * make merely inspecting a world change its history).
 */
export function invalidateCtx(w: World): void {
  const cx = CTX.get(w);
  if (cx) cx.geo = -1;
}

/** The context for a world, refreshed when the climate (geoTicks) has moved on or was re-applied. */
export function getCtx(w: World): PeoplesCtx {
  const g = w.grid, N = g.N;
  let cx = CTX.get(w);
  if (!cx) {
    const R2 = w.params.radiusKm * w.params.radiusKm;
    const areaKm = new Float64Array(N);
    for (let c = 0; c < N; c++) areaKm[c] = g.area[c] * R2;
    cx = {
      geo: -1,
      fp: null as unknown as FoodPotential,
      res: new Uint32Array(N),
      land: new Uint8Array(N),
      dry: new Uint8Array(N),
      river: new Uint8Array(N),
      coast: new Uint8Array(N),
      areaKm,
      seaLinks: new Map(),
      params: new Map(),
      broker: new DecisionBroker(new UtilityAgent(), streamKey(w.seed, 'decisions')),
      delta: new Float64Array(N),
      bestIn: new Float64Array(N),
      bestOwner: new Uint16Array(N),
      bestCulture: new Uint16Array(N),
      K: new Float64Array(N),
      mark: new Int32Array(N).fill(-1),
    };
    CTX.set(w, cx);
  }
  if (cx.geo !== w.geoTicks) refresh(w, cx);
  return cx;
}

function refresh(w: World, cx: PeoplesCtx): void {
  const N = w.grid.N, f = w.f;
  cx.geo = w.geoTicks;
  cx.fp = foodPotential(w);
  cx.res = cellResources(w, cx.fp);
  const rb = 1 << RES_INDEX.river, cb = 1 << RES_INDEX.coast;
  for (let c = 0; c < N; c++) {
    cx.land[c] = f.elev[c] >= w.seaLevel && f.lake[c] <= 0.5 ? 1 : 0;
    cx.dry[c] = f.precip[c] < DRY_MM ? 1 : 0;
    cx.river[c] = cx.res[c] & rb ? 1 : 0;
    cx.coast[c] = cx.res[c] & cb ? 1 : 0;
  }
  cx.seaLinks.clear();
}

/** A polity's parameters, cached until its tech log grows. */
export function paramsOf(cx: PeoplesCtx, p: Polity): PolityParams {
  const ver = p.techLog.length;
  let pp = cx.params.get(p.id);
  if (!pp || pp.ver !== ver) {
    pp = polityParams(p.tech, ver);
    cx.params.set(p.id, pp);
  }
  return pp;
}

/** Carrying capacity (persons/km²) of cell c for a people with these techs (§3.7). */
export function capacity(cx: PeoplesCtx, c: number, pp: PolityParams): number {
  const fp = cx.fp;
  let k = fp.forage[c] * pp.forageMult;
  const u = usableRoutes(fp, c, pp.surplus);
  if (u) {
    let m = pp.mAny;
    if (cx.dry[c]) m *= pp.mDry;
    if (cx.river[c]) m *= pp.mRiver;
    if (cx.coast[c]) m *= pp.mCoast;
    if (u & ROUTE.farm && fp.farm[c] * FARM_START * m > k) k = fp.farm[c] * FARM_START * m;
    if (u & ROUTE.herd) {
      const h = fp.herd[c] * m * (pp.pastoral && cx.dry[c] ? 3 : 1);
      if (h > k) k = h;
    }
    if (u & ROUTE.fish && fp.fish[c] * m > k) k = fp.fish[c] * m;
  }
  return k;
}

/**
 * Land cells reachable from each coastal land cell across 1..range sea cells (not counting its
 * direct land neighbours), CSR, cached per range for the current coastline.
 */
export function seaLinks(w: World, cx: PeoplesCtx, range: number): SeaLinks {
  let sl = cx.seaLinks.get(range);
  if (sl) return sl;
  const g = w.grid, N = g.N, land = cx.land;
  const start = new Int32Array(N + 1);
  const list: number[] = [];
  const seen = cx.mark;
  seen.fill(-1);
  const frontier: number[] = [];
  const next: number[] = [];
  const found: number[] = [];
  for (let c = 0; c < N; c++) {
    start[c] = list.length;
    if (!land[c] || !cx.coast[c]) continue;
    seen[c] = c;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) seen[g.nbr[q]] = c;
    frontier.length = 0;
    found.length = 0;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      if (w.f.elev[n] < w.seaLevel) frontier.push(n);
    }
    for (let d = 1; d <= range && frontier.length; d++) {
      next.length = 0;
      for (const s of frontier) {
        for (let q = g.nbrStart[s]; q < g.nbrStart[s + 1]; q++) {
          const n = g.nbr[q];
          if (seen[n] === c) continue;
          seen[n] = c;
          if (land[n]) found.push(n);
          else if (w.f.elev[n] < w.seaLevel) next.push(n);
        }
      }
      frontier.length = 0;
      frontier.push(...next);
    }
    found.sort((a, b) => a - b);
    for (const n of found) list.push(n);
  }
  start[N] = list.length;
  sl = { start, list: Int32Array.from(list) };
  cx.seaLinks.set(range, sl);
  return sl;
}

export const TECH_IDX = {
  cultivation: techIndex('cultivation'),
  law_code: techIndex('law_code'),
  writing: techIndex('writing'),
  printing: techIndex('printing'),
};
