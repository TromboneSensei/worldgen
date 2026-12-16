// Settlements (DESIGN.md §3.7 "Settlements"): founded only through the foundSettlement decision,
// whose options pass the food-surplus gate (§2.6 item 6) and whose answer is re-checked before it
// is applied; sized by the urban-equivalent of their catchment; abandoned after 30 years below 50
// people (a ruin keeps its builders). The largest settlement is the capital.

import { dexp } from '../dmath.ts';
import type { WorldView } from '../decisions/types.ts';
import { addEvent, type World } from '../world.ts';
import { nameAt } from '../lang/language.ts';
import { usableRoutes } from './food.ts';
import { getCtx, paramsOf, type PeoplesCtx, type PolityParams } from './context.ts';
import { settlementName } from './names.ts';
import { actorKind } from './peoples.ts';
import { routeCounts } from './exchange.ts';
import { assertSettlementAllowed, buildFoundSettlement } from './settle.ts';
import { LEVEL, SIZE, SIZE_MIN, VALUES, type PeoplesState, type Polity, type Settlement } from './state.ts';

/** Urban share of a catchment by era (§3.7: 0.05 / 0.12 / 0.2 / 0.5 / 0.8). */
export const URBAN_U = [0.05, 0.12, 0.2, 0.2, 0.5, 0.5, 0.8, 0.8] as const;
/** A settlement's catchment (km²) by era: what one market town draws on, growing with transport. */
export const CATCH_KM2 = [5000, 10000, 20000, 25000, 30000, 50000, 80000, 80000] as const;
/** A settlement is founded where its urban-equivalent would reach this (§3.7). */
export const FOUND_MIN = 100;
/** Abandoned after ABANDON_YEARS below ABANDON_POP people (§3.7). */
export const ABANDON_POP = 50;
export const ABANDON_YEARS = 30;
/** No settlement within this many cell steps of another (§3.7). */
export const SPACING = 2;

const VIEW: WorldView = { year: 0, query: () => NaN };

export interface SettlementTotals {
  count: number[];
  largest: number[];
  largestSize: number[];
  largestId: number[];
  urban: number[];
}

/** Live settlements per polity: count, largest population, its size class and id, total urban people. */
export function settlementTotals(P: PeoplesState): SettlementTotals {
  const n = P.polities.length;
  const t: SettlementTotals = { count: new Array(n).fill(0), largest: new Array(n).fill(0), largestSize: new Array(n).fill(-1), largestId: new Array(n).fill(0), urban: new Array(n).fill(0) };
  for (let i = 1; i < P.settlements.length; i++) {
    const s = P.settlements[i];
    if (s.abandoned >= 0 || !s.polity) continue;
    t.count[s.polity]++;
    t.urban[s.polity] += s.pop;
    if (s.pop > t.largest[s.polity] || (s.pop === t.largest[s.polity] && t.largestId[s.polity] === 0)) {
      t.largest[s.polity] = s.pop;
      t.largestSize[s.polity] = s.size;
      t.largestId[s.polity] = i;
    }
  }
  return t;
}

/** Urban-equivalent of a settlement at c for polity o (§3.7): u·density·catchment·attractiveness. */
export function urbanEquivalent(w: World, P: PeoplesState, cx: PeoplesCtx, c: number, o: number, pp: PolityParams, capital: boolean, routes = 0): number {
  const g = w.grid;
  let sum = P.pop[c] * cx.areaKm[c], area = cx.areaKm[c];
  for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
    const n = g.nbr[q];
    if (P.owner[n] !== o) continue;
    sum += P.pop[n] * cx.areaKm[n];
    area += cx.areaKm[n];
  }
  const dens = sum / area;
  // a trade route brings goods and people: +0.15 a route, up to three
  const attract = 1 + 0.3 * cx.river[c] + 0.3 * cx.coast[c] + (capital ? 0.5 : 0) + 0.15 * Math.min(3, routes);
  const u = URBAN_U[pp.era] * dens * CATCH_KM2[pp.era] * attract;
  // never more than most of the people around it
  return Math.min(u, 0.8 * sum);
}

function sizeOf(pop: number, canCity: boolean): number {
  let s = -1;
  for (let i = 0; i < SIZE_MIN.length; i++) if (pop >= SIZE_MIN[i]) s = i;
  // cities need farming (DESIGN.md §3.7): herders and fishers stop at town size
  if (!canCity && s > 1) s = 1;
  return s;
}

/** True if a live settlement lies within SPACING steps of c. */
function crowded(w: World, P: PeoplesState, c: number): boolean {
  const g = w.grid;
  if (P.settlement[c] >= 0) return true;
  for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
    const n = g.nbr[q];
    if (P.settlement[n] >= 0) return true;
    if (SPACING >= 2) for (let r = g.nbrStart[n]; r < g.nbrStart[n + 1]; r++) if (P.settlement[g.nbr[r]] >= 0) return true;
  }
  return false;
}

export function settlementsTick(w: World, P: PeoplesState, cx: PeoplesCtx, dt: number, decade: boolean): void {
  updateSettlements(w, P, cx, dt);
  if (!decade) return;
  found(w, P, cx);
  capitals(w, P);
}

function updateSettlements(w: World, P: PeoplesState, cx: PeoplesCtx, dt: number): void {
  const links = P.routes.length ? routeCounts(P) : null;
  for (let i = 1; i < P.settlements.length; i++) {
    const s = P.settlements[i];
    if (s.abandoned >= 0) continue;
    const c = s.cell, o = P.owner[c];
    let target = 0;
    let canCity = false;
    if (o) {
      s.polity = o;
      const p = P.polities[o];
      const pp = paramsOf(cx, p);
      canCity = pp.canCity;
      // without a food surplus here the place cannot feed a town: it dwindles
      if (usableRoutes(cx.fp, c, pp.surplus)) target = urbanEquivalent(w, P, cx, c, o, pp, p.capital === i, links?.get(i) ?? 0);
    } else s.polity = 0;
    // settle toward the target over a few decades (growth) or a generation (decline)
    const k = target >= s.pop ? 0.1 : 0.05;
    s.pop = target + (s.pop - target) * dexp(-k * dt);
    const size = sizeOf(s.pop, canCity);
    if (size > s.size && size >= 1) grew(w, P, s, size);
    s.size = size;
    if (s.pop < ABANDON_POP) {
      if (s.lowSince < 0) s.lowSince = w.t;
      else if (w.t - s.lowSince >= ABANDON_YEARS) abandon(w, P, s);
    } else s.lowSince = -1;
  }
}

function grew(w: World, P: PeoplesState, s: Settlement, size: number): void {
  const name = nameAt(P.languages, s.name, w.t);
  addEvent(w, 'settlement_grew', { name, size: SIZE[size], pop: Math.round(s.pop) }, [{ kind: 'settlement', id: s.id }, { kind: 'polity', id: s.polity }], [{ cell: s.cell }]);
  w.events[w.events.length - 1].tier = 'B';
  if (size >= 2 && !w.reached.firstCity) {
    w.reached.firstCity = w.t;
    addEvent(w, 'first_city', { name, pop: Math.round(s.pop) }, [{ kind: 'settlement', id: s.id }, { kind: 'polity', id: s.polity }], [{ cell: s.cell }]);
    w.events[w.events.length - 1].tier = 'A';
  }
}

function abandon(w: World, P: PeoplesState, s: Settlement): void {
  s.abandoned = w.t;
  s.size = -1;
  if (P.settlement[s.cell] === s.id) P.settlement[s.cell] = -1;
  const p = P.polities[s.polity];
  if (p && p.capital === s.id) p.capital = 0;
  addEvent(w, 'settlement_abandoned', { name: nameAt(P.languages, s.name, w.t) }, [{ kind: 'settlement', id: s.id }, { kind: 'ruin', id: s.id }], [{ cell: s.cell }]);
  w.events[w.events.length - 1].tier = 'B';
}

/**
 * Every ten years each polity that knows a surplus tech may found one settlement: the options are
 * its cells that pass the food-surplus gate, sit clear of other settlements and would hold at least
 * FOUND_MIN people, plus "not yet"; the choice goes through the decision broker and the gate is
 * re-checked before the settlement exists.
 */
function found(w: World, P: PeoplesState, cx: PeoplesCtx): void {
  const g = w.grid;
  const cellsOf = new Map<number, number[]>();
  for (let c = 0; c < g.N; c++) {
    const o = P.owner[c];
    if (!o) continue;
    let l = cellsOf.get(o);
    if (!l) cellsOf.set(o, (l = []));
    l.push(c);
  }
  const view = { ...VIEW, year: w.t };
  const n = P.polities.length;
  for (let i = 1; i < n; i++) {
    const p = P.polities[i];
    if (p.ended >= 0 || w.t < p.nextSettle) continue;
    const pp = paramsOf(cx, p);
    if (!pp.surplus.cultivation && !pp.surplus.animal_husbandry && !pp.surplus.fishing) continue;
    const cells = cellsOf.get(i);
    if (!cells) continue;
    const U = new Map<number, number>();
    const cand: number[] = [];
    for (const c of cells) {
      if (!usableRoutes(cx.fp, c, pp.surplus) || crowded(w, P, c)) continue;
      const u = urbanEquivalent(w, P, cx, c, i, pp, false);
      if (u < FOUND_MIN) continue;
      U.set(c, u);
      cand.push(c);
    }
    if (!cand.length) continue;
    const cu = P.cultures[p.culture];
    const ctx: Record<string, number> = { level: p.level };
    VALUES.forEach((v, k) => (ctx[v] = cu.values[k]));
    const req = buildFoundSettlement(cx.fp, cand, pp.surplus, { kind: actorKind(p), id: p.id }, cx.broker.newSeq(), w.t, ctx,
      (c) => ({ gain: Math.min(2, (U.get(c) ?? 0) / 1000) + 0.2 }));
    if (!req) continue;
    const res = cx.broker.decide(req, view);
    if (res instanceof Promise) continue;
    p.nextSettle = w.t + 10;
    const payload = res.option.payload as { cell?: number };
    if (payload.cell === undefined) continue;
    const c = payload.cell;
    // the engine's re-check (throws: a settlement without a food surplus is a kill criterion)
    assertSettlementAllowed(cx.fp, c, pp.surplus);
    foundAt(w, P, p, c, U.get(c) ?? FOUND_MIN);
  }
}

export function foundAt(w: World, P: PeoplesState, p: Polity, c: number, pop: number): Settlement {
  const id = P.settlements.length;
  const cu = P.cultures[P.culture[c]] ?? P.cultures[p.culture];
  const L = P.languages[cu.language];
  const pp = paramsOf(getCtx(w), p);
  const s: Settlement = {
    id, cell: c, name: settlementName(L, w, c, id, w.t), founded: w.t, abandoned: -1, polity: p.id, builders: cu.id,
    pop, size: sizeOf(pop, pp.canCity), lowSince: -1,
  };
  P.settlements.push(s);
  P.settlement[c] = id;
  if (!p.capital) p.capital = id;
  const name = nameAt(P.languages, s.name, w.t);
  const first = !w.reached.firstSettlement;
  if (first) {
    w.reached.firstSettlement = w.t;
    addEvent(w, 'first_settlement', { name, polity: nameAt(P.languages, p.name, w.t) }, [{ kind: 'settlement', id }, { kind: 'polity', id: p.id }], [{ cell: c }]);
    w.events[w.events.length - 1].tier = 'A';
  } else {
    addEvent(w, 'settlement_founded', { name, polity: nameAt(P.languages, p.name, w.t) }, [{ kind: 'settlement', id }, { kind: 'polity', id: p.id }], [{ cell: c }]);
    w.events[w.events.length - 1].tier = 'B';
  }
  return s;
}

/** Each polity's capital is its largest live settlement (a state's move is news). */
function capitals(w: World, P: PeoplesState): void {
  const st = settlementTotals(P);
  for (let i = 1; i < P.polities.length; i++) {
    const p = P.polities[i];
    if (p.ended >= 0) continue;
    const best = st.largestId[i];
    const old = p.capital ? P.settlements[p.capital] : null;
    if (!best) {
      if (old && (old.abandoned >= 0 || old.polity !== i)) p.capital = 0;
      continue;
    }
    if (best === p.capital) continue;
    // a living capital keeps its seat until another is half again its size
    if (old && old.abandoned < 0 && old.polity === i && P.settlements[best].pop < 1.5 * old.pop) continue;
    p.capital = best;
    if (old && p.level >= LEVEL.chiefdom) {
      addEvent(w, 'capital_moved', { polity: nameAt(P.languages, p.name, w.t), name: nameAt(P.languages, P.settlements[best].name, w.t) },
        [{ kind: 'polity', id: i }, { kind: 'settlement', id: best }], [{ cell: P.settlements[best].cell }]);
      w.events[w.events.length - 1].tier = 'B';
    }
  }
}
