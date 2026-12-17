// Trade, religion and plague (DESIGN.md §3.7 "Trade" and "Religion", §3.3 "Plague").
//
// Trade: every 25 years (one slot of towns a year) each town (≥ 1,000 people) looks for partners along least-cost paths
// (Dijkstra over the cell graph, ties broken by cell id): land costs rise with slope, mountains,
// desert, ice and forest and fall along rivers; the sea needs rafts (coastal waters) or sailing
// (open water). A route's value is pop_a·pop_b/dist²·complementarity; each town keeps its three
// best. A route between two states needs both to agree (tradeAgreement, through the decision
// interface). Routes pay both ends, help their towns grow, carry faiths and carry plague.
//
// Religion: a prophet arises in a city of a pious culture (piety > 0.6) with chance 10⁻³ a year
// and founds a faith whose doctrine is the culture's values plus noise. Faiths spread from cell to
// cell, faster under a state that holds them, and along trade routes; a state adopts a faith that
// a quarter of its people hold (adoptFaith). A large body of believers cut off from the rest for
// 300 years breaks away in a schism.
//
// Plague: an outbreak starts in a city, more likely the more routes it has, kills 10–50 % where it
// strikes and spreads along trade routes for five years.
//
// Determinism (§3.12): ascending ids and cells; random draws are hashes of (world seed, entity, year).

import { clamp } from '../dmath.ts';
import type { DecisionRequest, WorldView } from '../decisions/types.ts';
import { doNothingOption } from '../decisions/agents.ts';
import { hash32, hashFloat, streamKey } from '../rng.ts';
import { BIOME } from '../climate.ts';
import { addEvent, type World } from '../world.ts';
import { compound, nameAt, type NameRef } from '../lang/language.ts';
import { CONCEPT, NAME_PARTS } from '../lang/concepts.ts';
import { paramsOf, type PeoplesCtx } from './context.ts';
import { actorKind, ID_LIMIT, type Totals } from './peoples.ts';
import { atWar, ctxOf } from './states.ts';
import { LEVEL, type PeoplesState, type Polity, type Religion, type TradeRoute } from './state.ts';

/** Years between route searches. */
export const TRADE_EVERY = 25;
/** Settlements smaller than this run no routes of their own. */
export const TRADE_MIN_POP = 1000;
/** Partners each town keeps. */
export const TRADE_PARTNERS = 3;
/** A search stops once it has reached this many towns: the nearest are nearly always the best partners. */
export const TRADE_SEARCH_TOWNS = 16;
/** Least route value worth the journey (two towns of 2,000 about 900 km apart). */
export const TRADE_VALUE_MIN = 0.05;
/** A prophet's chance a year in each city of a pious culture (§3.7). */
export const PROPHET_RATE = 1e-3;
export const PROPHET_PIETY = 0.6;
/** A state's faith keeps its prophets quiet for this long (a new faith needs room to be new). */
export const FAITH_SETTLED = 500;
export const SCHISM_YEARS = 300;
/** Outbreak chance a year per city, times (1 + its routes). */
export const PLAGUE_RATE = 5e-6;
export const PLAGUE_SPREAD_YEARS = 5;

const SAFE = 1e9;

export function exchangeTick(w: World, P: PeoplesState, cx: PeoplesCtx, tot: Totals, dt: number, crossed: (every: number) => boolean): void {
  if (P.routes.length) tradeIncome(P, cx, dt);
  plagues(w, P, cx, dt);
  prophets(w, P, dt);
  if (crossed(5)) convert(w, P, cx);
  if (crossed(10)) adoptFaiths(w, P, cx, tot);
  if (crossed(1)) findRoutes(w, P, cx);
  if (crossed(TRADE_EVERY)) religionUpkeep(w, P, cx);
}

// ---------------------------------------------------------------- trade

/** Routes per settlement id. */
export function routeCounts(P: PeoplesState): Map<number, number> {
  const m = new Map<number, number>();
  for (const r of P.routes) {
    m.set(r.a, (m.get(r.a) ?? 0) + 1);
    m.set(r.b, (m.get(r.b) ?? 0) + 1);
  }
  return m;
}

/** Each route pays both ends 1 % of the geometric mean of their people a year, more with the era. */
function tradeIncome(P: PeoplesState, cx: PeoplesCtx, dt: number): void {
  for (const r of P.routes) {
    const a = P.settlements[r.a], b = P.settlements[r.b];
    if (a.abandoned >= 0 || b.abandoned >= 0) continue;
    const inc = 0.01 * Math.sqrt(Math.max(0, a.pop) * Math.max(0, b.pop)) * dt;
    for (const s of [a, b]) {
      if (!s.polity) continue;
      const p = P.polities[s.polity];
      if (p.ended < 0) p.treasury += inc * (1 + paramsOf(cx, p).era);
    }
  }
}

/** Terrain cost per km of entering cell n (land), or −1 when it cannot be crossed. */
function landFactor(w: World, cx: PeoplesCtx, n: number): number {
  const f = w.f;
  if (f.ice[n] > 0.5) return 5;
  const h = f.elev[n] - w.seaLevel;
  let k = 1;
  if (h > 2500) k += 2;
  else if (h > 1200) k += 0.8;
  switch (f.biome[n]) {
    case BIOME.hotDesert:
    case BIOME.coldDesert:
      k += 0.8;
      break;
    case BIOME.rainforest:
      k += 0.8;
      break;
    case BIOME.wetland:
      k += 0.6;
      break;
    case BIOME.taiga:
    case BIOME.temperateForest:
    case BIOME.temperateRainforest:
    case BIOME.tropicalSeasonal:
      k += 0.3;
      break;
  }
  if (cx.river[n]) k *= 0.6;
  return k;
}

/** Binary min-heap of (cost, cell), ties by cell id. */
class Heap {
  cost: number[] = [];
  cell: number[] = [];
  get size(): number {
    return this.cell.length;
  }
  private less(i: number, j: number): boolean {
    return this.cost[i] < this.cost[j] || (this.cost[i] === this.cost[j] && this.cell[i] < this.cell[j]);
  }
  private swap(i: number, j: number): void {
    const c = this.cost[i], e = this.cell[i];
    this.cost[i] = this.cost[j];
    this.cell[i] = this.cell[j];
    this.cost[j] = c;
    this.cell[j] = e;
  }
  push(cost: number, cell: number): void {
    this.cost.push(cost);
    this.cell.push(cell);
    let i = this.cell.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): number {
    const top = this.cell[0];
    const lc = this.cost.pop()!, le = this.cell.pop()!;
    if (this.cell.length) {
      this.cost[0] = lc;
      this.cell[0] = le;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.cell.length && this.less(l, m)) m = l;
        if (r < this.cell.length && this.less(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }
  clear(): void {
    this.cost.length = 0;
    this.cell.length = 0;
  }
}

interface Scratch {
  N: number;
  dist: Float64Array;
  km: Float64Array;
  prev: Int32Array;
  touched: number[];
  heap: Heap;
}
const scratchOf = new WeakMap<PeoplesCtx, Scratch>();
function scratch(cx: PeoplesCtx, N: number): Scratch {
  let s = scratchOf.get(cx);
  if (!s || s.N !== N) {
    s = { N, dist: new Float64Array(N).fill(SAFE), km: new Float64Array(N), prev: new Int32Array(N).fill(-1), touched: [], heap: new Heap() };
    scratchOf.set(cx, s);
  }
  return s;
}

/** Least-cost search from `src` out to `maxCost` (cost-km); leaves dist/km/prev filled for touched cells. */
function search(w: World, P: PeoplesState, cx: PeoplesCtx, sc: Scratch, src: number, maxCost: number, seaRange: number): void {
  const g = w.grid, R = w.params.radiusKm, X = g.pos;
  for (const c of sc.touched) {
    sc.dist[c] = SAFE;
    sc.prev[c] = -1;
  }
  sc.touched.length = 0;
  sc.heap.clear();
  sc.dist[src] = 0;
  sc.km[src] = 0;
  sc.touched.push(src);
  sc.heap.push(0, src);
  let towns = 0;
  while (sc.heap.size) {
    const c = sc.heap.pop();
    const dc = sc.dist[c];
    if (c !== src && P.settlement[c] >= 0 && P.settlements[P.settlement[c]].pop >= TRADE_MIN_POP && ++towns >= TRADE_SEARCH_TOWNS) break;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      let k: number;
      if (cx.land[n]) k = landFactor(w, cx, n);
      else {
        if (seaRange < 1 || w.f.ice[n] > 0.5) continue;
        k = cx.coast[n] ? 0.5 : seaRange >= 3 ? 0.4 : -1;
        if (k < 0) continue;
      }
      const dx = X[n * 3] - X[c * 3], dy = X[n * 3 + 1] - X[c * 3 + 1], dz = X[n * 3 + 2] - X[c * 3 + 2];
      const step = Math.sqrt(dx * dx + dy * dy + dz * dz) * R;
      const nd = dc + step * k;
      if (nd > maxCost || nd >= sc.dist[n]) continue;
      if (sc.dist[n] === SAFE) sc.touched.push(n);
      sc.dist[n] = nd;
      sc.km[n] = sc.km[c] + step;
      sc.prev[n] = c;
      sc.heap.push(nd, n);
    }
  }
}

function complementarity(w: World, P: PeoplesState, a: number, b: number): number {
  const f = w.f;
  const sa = P.settlements[a], sb = P.settlements[b];
  return 1 + (f.biome[sa.cell] !== f.biome[sb.cell] ? 0.5 : 0) + (P.culture[sa.cell] !== P.culture[sb.cell] ? 0.5 : 0);
}

interface Candidate {
  a: number;
  b: number;
  value: number;
  path: number[];
  km: number;
  /** The partner's cell (while searching). */
  end: number;
}

/**
 * The route search, spread over TRADE_EVERY years: each year the towns whose id falls in this
 * year's slot (id mod 25) look again for their best partners. A route lasts while either end
 * still counts it among its best; it ends at once if a town is abandoned or its states go to war.
 */
function findRoutes(w: World, P: PeoplesState, cx: PeoplesCtx): void {
  const g = w.grid;
  const slot = Math.floor(w.t) % TRADE_EVERY;
  // routes that can no longer run
  P.routes = P.routes.filter((r) => {
    const a = P.settlements[r.a], b = P.settlements[r.b];
    if (a.abandoned >= 0 || b.abandoned >= 0 || !a.polity || !b.polity) return false;
    return a.polity === b.polity || !atWarWith(P, a.polity, b.polity);
  });
  const index = new Map<number, TradeRoute>();
  for (const r of P.routes) index.set(r.a * 1048576 + r.b, r);
  const sc = scratch(cx, g.N);
  const view: WorldView = { year: w.t, query: () => NaN };
  let added = false;
  for (let s = 1; s < P.settlements.length; s++) {
    if (s % TRADE_EVERY !== slot) continue;
    const S = P.settlements[s];
    // this town's old choices are dropped (the other end may still hold them)
    for (const r of P.routes) {
      if (r.a === s) r.by &= ~1;
      else if (r.b === s) r.by &= ~2;
    }
    if (S.abandoned >= 0 || !S.polity || S.pop < TRADE_MIN_POP) continue;
    const pol = P.polities[S.polity];
    const pp = paramsOf(cx, pol);
    search(w, P, cx, sc, S.cell, 1000 + 400 * pp.era, pp.seaRange);
    const cands: Candidate[] = [];
    for (const c of sc.touched) {
      const t = P.settlement[c];
      if (t < 0 || t === s) continue;
      const T = P.settlements[t];
      if (T.abandoned >= 0 || !T.polity || T.pop < TRADE_MIN_POP) continue;
      if (T.polity !== S.polity && atWarWith(P, S.polity, T.polity)) continue;
      const d = Math.max(1, sc.dist[c] / 100);
      const value = (S.pop * T.pop * complementarity(w, P, s, t)) / (d * d) / 1e6;
      if (value < TRADE_VALUE_MIN) continue;
      cands.push({ a: Math.min(s, t), b: Math.max(s, t), value, path: [], km: sc.km[c], end: c });
    }
    cands.sort((x, y) => y.value - x.value || x.a - y.a || x.b - y.b);
    for (let k = 0; k < cands.length && k < TRADE_PARTNERS; k++) {
      const c = cands[k];
      const key = c.a * 1048576 + c.b;
      const bit = c.a === s ? 1 : 2;
      const have = index.get(key);
      if (have) {
        have.by |= bit;
        have.value = c.value;
        continue;
      }
      const t = c.a === s ? c.b : c.a;
      const T = P.settlements[t];
      // a route between two states needs both to agree (tradeAgreement)
      if (T.polity !== S.polity && (!agrees(w, P, cx, pol, P.polities[T.polity], c.value, view) || !agrees(w, P, cx, P.polities[T.polity], pol, c.value, view))) continue;
      // the path, read back from the partner to this town, stored a … b
      const path: number[] = [];
      for (let x = c.end; x >= 0; x = sc.prev[x]) path.push(x);
      if (P.settlement[path[0]] !== c.a) path.reverse();
      const r: TradeRoute = { a: c.a, b: c.b, value: c.value, path, km: c.km, since: w.t, by: bit };
      P.routes.push(r);
      index.set(key, r);
      added = true;
    }
  }
  P.routes = P.routes.filter((r) => r.by !== 0);
  if (added) P.routes.sort((x, y) => x.a - y.a || x.b - y.b);
  if (P.routes.length && !w.reached.firstTrade) {
    w.reached.firstTrade = w.t;
    const r = P.routes[0];
    addEvent(w, 'first_trade_route', { a: nameAt(P.languages, P.settlements[r.a].name, w.t), b: nameAt(P.languages, P.settlements[r.b].name, w.t), km: Math.round(r.km) },
      [{ kind: 'settlement', id: r.a }, { kind: 'settlement', id: r.b }], [{ cell: P.settlements[r.a].cell }]);
  }
}

function atWarWith(P: PeoplesState, a: number, b: number): boolean {
  if (!atWar(P, a)) return false;
  for (let i = P.wars.length - 1; i >= 1; i--) {
    const wr = P.wars[i];
    if (wr.end < 0 && ((wr.attacker === a && wr.defender === b) || (wr.attacker === b && wr.defender === a))) return true;
  }
  return false;
}

function agrees(w: World, P: PeoplesState, cx: PeoplesCtx, p: Polity, q: Polity, value: number, view: WorldView): boolean {
  const kin = P.cultures[p.culture].language === P.cultures[q.culture].language ? 0.5 : 0;
  const faith = p.faith && p.faith === q.faith ? 0.3 : 0;
  const req: DecisionRequest<'tradeAgreement'> = {
    seq: cx.broker.newSeq(), year: w.t, kind: 'tradeAgreement', actor: { kind: actorKind(p), id: p.id },
    options: [
      doNothingOption<'tradeAgreement'>('Keep to ourselves'),
      { id: `polity:${q.id}`, label: `Trade with ${nameAt(P.languages, q.name, w.t)}`, payload: { target: q.id }, features: { trade_value: Math.min(1, value), gain: 0.15, opinion: kin + faith - 0.4 } },
    ],
    defaultOptionId: 'none',
    context: ctxOf(P, p, { value }),
  };
  const res = cx.broker.decide(req, view);
  if (res instanceof Promise) return false;
  return res.option.id !== 'none';
}

// ---------------------------------------------------------------- plague

function plagues(w: World, P: PeoplesState, cx: PeoplesCtx, dt: number): void {
  const year = Math.floor(w.t);
  let active = P.plagues.length > 1 && P.plagues[P.plagues.length - 1].end < 0 ? P.plagues[P.plagues.length - 1] : null;
  if (active) {
    if (w.t - active.start >= PLAGUE_SPREAD_YEARS) {
      active.end = w.t;
      addEvent(w, 'plague_ended', { name: nameAt(P.languages, active.name, w.t), deaths: Math.round(active.deaths), places: active.hit.length },
        [{ kind: 'plague', id: active.id }], [{ cell: P.settlements[active.origin].cell }]);
      w.events[w.events.length - 1].tier = active.deaths >= 1e5 ? 'A' : 'B';
      active = null;
    } else {
      // spread along the routes from every place struck before this year
      const hit = new Set(active.hit);
      const next: number[] = [];
      for (const r of P.routes) {
        for (const [from, to] of [[r.a, r.b], [r.b, r.a]]) {
          if (!hit.has(from) || hit.has(to) || next.includes(to)) continue;
          const k = active.hit.indexOf(from);
          if (active.hitAt[k] >= w.t) continue;
          if (P.settlements[to].abandoned >= 0) continue;
          if (hashFloat(streamKey(w.seed, 'plague'), active.id, to, year) < 0.6) next.push(to);
        }
      }
      next.sort((a, b) => a - b);
      for (const s of next) strike(w, P, cx, active.id, s);
    }
    return;
  }
  if (!P.routes.length || dt > 1) return;
  const counts = routeCounts(P);
  const key = streamKey(w.seed, 'outbreak');
  for (const s of [...counts.keys()].sort((a, b) => a - b)) {
    const S = P.settlements[s];
    if (S.abandoned >= 0 || S.size < 2) continue;
    if (hashFloat(key, s, year) >= PLAGUE_RATE * (1 + counts.get(s)!) * dt) continue;
    if (P.plagues.length >= ID_LIMIT) return;
    const id = P.plagues.length;
    const L = P.languages[P.cultures[P.culture[S.cell] || P.polities[S.polity].culture].language];
    const name: NameRef = { lang: L.id, parts: [...S.name.parts.filter((x) => x < 1000).slice(0, 1), CONCEPT.death], coined: w.t };
    const mortality = 0.1 + 0.4 * hashFloat(key, s, year, 1);
    P.plagues.push({ id, name, start: w.t, end: -1, origin: s, mortality, hit: [], hitAt: [], deaths: 0 });
    addEvent(w, 'plague', { name: nameAt(P.languages, name, w.t), city: nameAt(P.languages, S.name, w.t), mortality: Math.round(mortality * 100) },
      [{ kind: 'plague', id }, { kind: 'settlement', id: s }, { kind: 'polity', id: S.polity }], [{ cell: S.cell }]);
    strike(w, P, cx, id, s);
    return;
  }
}

/** A plague strikes a settlement: its cell loses `mortality` of its people, the owner's cells around it half that. */
function strike(w: World, P: PeoplesState, cx: PeoplesCtx, id: number, s: number): void {
  const pl = P.plagues[id];
  const S = P.settlements[s];
  const g = w.grid, m = pl.mortality;
  const o = P.owner[S.cell];
  let dead = P.pop[S.cell] * cx.areaKm[S.cell] * m;
  P.pop[S.cell] *= 1 - m;
  for (let q = g.nbrStart[S.cell]; q < g.nbrStart[S.cell + 1]; q++) {
    const n = g.nbr[q];
    if (!o || P.owner[n] !== o) continue;
    dead += P.pop[n] * cx.areaKm[n] * m * 0.5;
    P.pop[n] *= 1 - m * 0.5;
  }
  S.pop *= 1 - m;
  pl.hit.push(s);
  pl.hitAt.push(w.t);
  pl.deaths += dead;
  if (o) {
    const p = P.polities[o];
    p.stability = clamp(p.stability - 0.05, 0, 1);
  }
}

// ---------------------------------------------------------------- religion

/**
 * A city's chance of a prophet a year: 10⁻³ above piety 0.6 (§3.7), and a ramp from a tenth of that
 * at 0.45 up to a quarter just below 0.6 (deviation: every people of a world descends from one first
 * people, whose piety walks slowly; with a hard line the first test world went 6,600 years and 300
 * cities without a single faith).
 */
export function prophetRate(piety: number): number {
  if (piety > PROPHET_PIETY) return PROPHET_RATE;
  if (piety < 0.45) return 0;
  return PROPHET_RATE * (0.1 + 0.15 * ((piety - 0.45) / 0.15));
}

function prophets(w: World, P: PeoplesState, dt: number): void {
  const year = Math.floor(w.t);
  const key = streamKey(w.seed, 'prophet');
  for (let i = 1; i < P.settlements.length; i++) {
    const S = P.settlements[i];
    if (S.abandoned >= 0 || S.size < 2 || !S.polity) continue;
    const cu = P.cultures[P.culture[S.cell]];
    if (!cu) continue;
    const pr = prophetRate(cu.values[3]);
    if (pr <= 0) continue;
    const pol = P.polities[S.polity];
    if (pol.faith && w.t - P.religions[pol.faith].born < FAITH_SETTLED) continue;
    if (hashFloat(key, i, year) >= pr * dt) continue;
    if (P.religions.length >= ID_LIMIT) return;
    found(w, P, S.cell, cu.id, 0, i);
  }
}

function found(w: World, P: PeoplesState, cell: number, culture: number, parent: number, salt: number): Religion {
  const id = P.religions.length;
  const cu = P.cultures[culture];
  const L = P.languages[cu.language];
  const h = hash32(L.key, id, salt, 0x72656c);
  const mods = [...NAME_PARTS.divine, ...NAME_PARTS.sky, ...NAME_PARTS.quality];
  const heads = [CONCEPT.law, CONCEPT.oath, CONCEPT.light, CONCEPT.soul, CONCEPT.spirit, CONCEPT.god, CONCEPT.fate, CONCEPT.song];
  const base = parent ? P.religions[parent].values : cu.values;
  const values = base.map((v, k) => clamp(v + (hashFloat(h, k) - 0.5) * 0.3, 0, 1));
  const r: Religion = {
    id, name: compound(L, CONCEPT[mods[h % mods.length]], heads[(h >>> 8) % heads.length], w.t, undefined, P.languages),
    born: w.t, ended: -1, parent, culture, hearth: cell, values, apartSince: -1,
  };
  P.religions.push(r);
  P.religion[cell] = id;
  if (!parent) {
    const s = P.settlement[cell];
    addEvent(w, 'religion_founded', { name: nameAt(P.languages, r.name, w.t), city: s >= 0 ? nameAt(P.languages, P.settlements[s].name, w.t) : '' },
      [{ kind: 'religion', id }, { kind: 'culture', id: culture }, ...(s >= 0 ? [{ kind: 'settlement' as const, id: s }] : [])], [{ cell }]);
    // most new movements die within a few generations (run r10: 150 founded, 6 alive after 9 kyr):
    // a founding is a minor event; the faith becomes history when a kingdom adopts it
    w.events[w.events.length - 1].tier = 'B';
  }
  return r;
}

/**
 * Every five years: a cell takes its state's faith with chance 6 % when the faith is next door (or
 * it is a town), except a prophet's own city in its faith's first century; otherwise it takes the
 * faith most of its neighbours hold with chance 15 % × their share (×1.5 where only folk beliefs
 * are held, ×0.25 where it holds its state's faith); towns on a trade route take their partner's
 * faith with chance 3 %.
 */
function convert(w: World, P: PeoplesState, cx: PeoplesCtx): void {
  if (P.religions.length < 2) return;
  const g = w.grid, year = Math.floor(w.t);
  const key = streamKey(w.seed, 'conversion');
  const flips: number[] = [];
  const count = new Map<number, number>();
  for (let c = 0; c < g.N; c++) {
    if (!(P.pop[c] > 0) || !cx.land[c]) continue;
    const cur = P.religion[c];
    const o = P.owner[c];
    const sf = o ? P.polities[o].faith : 0;
    count.clear();
    let deg = 0, stateNear = false;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      if (!cx.land[n]) continue;
      deg++;
      const r = P.religion[n];
      if (r && r !== cur) count.set(r, (count.get(r) ?? 0) + 1);
      if (sf && r === sf) stateNear = true;
    }
    const u = hashFloat(key, c, year);
    const hearth = cur && P.religions[cur].hearth === c && w.t - P.religions[cur].born < 100;
    if (sf && cur !== sf && !hearth && (stateNear || P.settlement[c] >= 0)) {
      if (u < 0.06) flips.push(c, sf);
      continue;
    }
    let best = 0, bn = 0;
    for (const [r, n] of [...count.entries()].sort((a, b) => a[0] - b[0])) if (n > bn) (best = r), (bn = n);
    if (!best || P.religions[best].ended >= 0 || hearth) continue;
    let p = (0.15 * bn) / Math.max(1, deg);
    if (!cur) p *= 1.5;
    else if (cur === sf) p *= 0.25;
    if (u < p) flips.push(c, best);
  }
  for (const r of P.routes) {
    const a = P.settlements[r.a], b = P.settlements[r.b];
    if (a.abandoned >= 0 || b.abandoned >= 0) continue;
    const ra = P.religion[a.cell], rb = P.religion[b.cell];
    if (ra === rb) continue;
    for (const [S, from] of [[a, rb], [b, ra]] as const) {
      if (!from || P.religions[from].ended >= 0) continue;
      const sf = S.polity ? P.polities[S.polity].faith : 0;
      if (sf && sf === P.religion[S.cell]) continue;
      if (hashFloat(key, S.cell, year, 7) < 0.03) flips.push(S.cell, from);
    }
  }
  for (let i = 0; i < flips.length; i += 2) P.religion[flips[i]] = flips[i + 1];
}

/** Every decade a state may take up a faith a quarter of its people hold (adoptFaith). */
function adoptFaiths(w: World, P: PeoplesState, cx: PeoplesCtx, tot: Totals): void {
  if (P.religions.length < 2) return;
  const g = w.grid;
  const by = new Map<number, Map<number, number>>();
  for (let c = 0; c < g.N; c++) {
    const o = P.owner[c], r = P.religion[c];
    if (!o || !r) continue;
    let m = by.get(o);
    if (!m) by.set(o, (m = new Map()));
    m.set(r, (m.get(r) ?? 0) + P.pop[c] * cx.areaKm[c]);
  }
  const view: WorldView = { year: w.t, query: () => NaN };
  for (const o of [...by.keys()].sort((a, b) => a - b)) {
    const p = P.polities[o];
    if (p.ended >= 0 || p.level < LEVEL.chiefdom) continue;
    const persons = Math.max(1, tot.persons[o]);
    const m = by.get(o)!;
    const tradition = P.cultures[p.culture].values[2];
    const piety = P.cultures[p.culture].values[3];
    const options: DecisionRequest<'adoptFaith'>['options'] = [];
    for (const [r, n] of [...m.entries()].sort((a, b) => a[0] - b[0])) {
      const share = n / persons;
      if (r === p.faith || share < 0.25 || P.religions[r].ended >= 0) continue;
      options.push({
        id: `religion:${r}`, label: `Take up ${nameAt(P.languages, P.religions[r].name, w.t)}`, payload: { religion: r },
        features: { gain: share * (0.5 + piety), cost: p.faith ? 0.2 + 0.5 * tradition : 0.1 },
      });
    }
    if (!options.length) continue;
    options.unshift(doNothingOption<'adoptFaith'>(p.faith ? 'Keep the old faith' : 'Keep the old ways'));
    const req: DecisionRequest<'adoptFaith'> = { seq: cx.broker.newSeq(), year: w.t, kind: 'adoptFaith', actor: { kind: actorKind(p), id: o }, options, defaultOptionId: 'none', context: ctxOf(P, p, {}) };
    const res = cx.broker.decide(req, view);
    if (res instanceof Promise) continue;
    const r = (res.option.payload as { religion?: number }).religion;
    if (r === undefined) continue;
    p.faith = r;
    addEvent(w, 'faith_adopted', { name: nameAt(P.languages, p.name, w.t), faith: nameAt(P.languages, P.religions[r].name, w.t) },
      [{ kind: 'polity', id: o }, { kind: 'religion', id: r }], p.capital ? [{ cell: P.settlements[p.capital].cell }] : []);
    w.events[w.events.length - 1].tier = p.level >= LEVEL.kingdom ? 'A' : 'B';
  }
}

/**
 * Every 25 years: faiths without believers end (and states holding them drop them); a body of
 * believers cut off from the main one, holding at least 15 % of them, breaks away after 300 years.
 */
function religionUpkeep(w: World, P: PeoplesState, cx: PeoplesCtx): void {
  const nr = P.religions.length;
  if (nr < 2) return;
  const g = w.grid, N = g.N;
  // components of same-faith cells (union–find, smallest root)
  const root = new Int32Array(N);
  for (let c = 0; c < N; c++) root[c] = c;
  const find = (x: number): number => {
    while (root[x] !== x) x = root[x] = root[root[x]];
    return x;
  };
  for (let c = 0; c < N; c++) {
    const r = P.religion[c];
    if (!r) continue;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      if (n > c && P.religion[n] === r) {
        const a = find(c), b = find(n);
        if (a !== b) root[Math.max(a, b)] = Math.min(a, b);
      }
    }
  }
  const persons = new Map<number, number>(); // component root → persons
  const total = new Float64Array(nr);
  for (let c = 0; c < N; c++) {
    const r = P.religion[c];
    if (!r) continue;
    const k = find(c);
    const v = P.pop[c] * cx.areaKm[c] + 1e-9;
    persons.set(k, (persons.get(k) ?? 0) + v);
    total[r] += v;
  }
  const main = new Int32Array(nr).fill(-1), second = new Int32Array(nr).fill(-1);
  for (const k of [...persons.keys()].sort((a, b) => a - b)) {
    const r = P.religion[k];
    const v = persons.get(k)!;
    if (main[r] < 0 || v > persons.get(main[r])!) {
      second[r] = main[r];
      main[r] = k;
    } else if (second[r] < 0 || v > persons.get(second[r])!) second[r] = k;
  }
  for (let r = 1; r < nr; r++) {
    const R = P.religions[r];
    if (R.ended >= 0) continue;
    if (!(total[r] > 0)) {
      R.ended = w.t;
      for (let i = 1; i < P.polities.length; i++) if (P.polities[i].faith === r) P.polities[i].faith = 0;
      continue;
    }
    const s = second[r];
    if (s < 0 || persons.get(s)! < 0.15 * total[r]) {
      R.apartSince = -1;
      continue;
    }
    if (R.apartSince < 0) {
      R.apartSince = w.t;
      continue;
    }
    if (w.t - R.apartSince < SCHISM_YEARS || P.religions.length >= ID_LIMIT) continue;
    // the schism: the cut-off body takes a new name, its culture's
    let hub = s;
    for (let c = 0; c < N; c++) if (P.religion[c] === r && find(c) === s && P.pop[c] > P.pop[hub]) hub = c;
    const cu = P.culture[hub] || R.culture;
    const d = found(w, P, hub, cu, r, hub);
    for (let c = 0; c < N; c++) if (P.religion[c] === r && find(c) === s) P.religion[c] = d.id;
    R.apartSince = -1;
    addEvent(w, 'schism', { name: nameAt(P.languages, d.name, w.t), from: nameAt(P.languages, R.name, w.t) },
      [{ kind: 'religion', id: d.id }, { kind: 'religion', id: r }], [{ cell: hub }]);
    w.events[w.events.length - 1].tier = 'B';
  }
}
