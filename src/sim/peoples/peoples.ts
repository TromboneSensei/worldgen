// The peoples tick (DESIGN.md §3.7): the first people of each sapient species, population growth
// toward the carrying capacity, migration (over land, and across straits once rafts or boats are
// known), pre-state fission into daughter peoples with drifting cultures and, after 400 years
// apart, their own languages, polity levels, research through the decision interface, and the
// language clock. Settlements and states are in settlements.ts and states.ts.
//
// Determinism (§3.12): cells and entities are visited in ascending id; every random choice is a
// hash of (world seed, entity, year) or a decision through the broker.

import { clamp, dexp, dpow } from '../dmath.ts';
import type { WorldView } from '../decisions/types.ts';
import { hash32, hashFloat, streamKey } from '../rng.ts';
import { TECHS } from '../tech/techs.ts';
import { TechRequirementError, assertAvailable, hasTech, newTechBits, setTech, type CivTechState } from '../tech/techLogic.ts';
import { buildTechChoice } from '../tech/techDecisions.ts';
import { addEvent, type World } from '../world.ts';
import { KINGDOM, REALM } from '../life/species.ts';
import { SAPIENCE, intelligenceEligible } from '../life/evolution.ts';
import { getRegionGrid } from '../life/regions.ts';
import { drawSoundChange, forkLanguage, nameAt, newProtoLanguage, type Language, type NameRef } from '../lang/language.ts';
import { bestPotential } from './food.ts';
import { capacity, getCtx, paramsOf, seaLinks, type PeoplesCtx } from './context.ts';
import { resourceSet } from './resources.ts';
import { cultureName, featureAt, polityName } from './names.ts';
import { AFFIX } from '../lang/concepts.ts';
import { LEVEL, LEVELS, VALUES, createPeoples, type Culture, type Level, type PeoplesState, type Polity } from './state.ts';
import { settlementsTick, settlementTotals } from './settlements.ts';
import { statesTick } from './states.ts';
import { exchangeTick } from './exchange.ts';

/** Persons in the first people (a band, §3.7). */
export const FIRST_PEOPLE = 150;
/** A cell with fewer people than this is empty. */
export const MIN_PERSONS = 1;
/** People settle new land in groups: a flow into an empty cell smaller than this does not happen. */
export const PIONEERS = 10;
/** Migration rate (§3.7): F = 0.02·(ρ_c − ρ_n)·pop_c/deg per year. */
export const MIGRATION = 0.02;
/** Pre-state fission runs this often (years). */
export const FISSION_EVERY = 25;
/** A pre-state people buds off a daughter once it holds more than this many cells, and this much land. */
export const BAND_MAX_CELLS = 4;
export const BAND_MAX_KM2 = 150_000;
/** A daughter people's language forks after this long apart (§3.8). */
export const LANGUAGE_APART = 400;
/**
 * Calibration of §3.9's research points against the tech web's costs (DESIGN.md §5 deviation): with
 * the formula as written, a world went from first farming to spaceflight in a few thousand years.
 * A tenth puts farming → writing at several thousand years and printing → spaceflight at centuries.
 */
export const RESEARCH_SCALE = 0.1;
/** Ids are u16 per cell: past this, new polities and cultures are not created (fission waits). */
export const ID_LIMIT = 65000;

const VIEW_QUERY = () => NaN;
const flows: number[] = [];
const targets: number[] = [];

// ---------------------------------------------------------------- start: the first people

/**
 * The 'First people' start (DESIGN.md §5 deviation): minds are rare, so from 2.5 Gyr the start
 * raises the most intelligent eligible species (social land omnivore or carnivore with hands) to
 * sapience, and from 4.5 Gyr the most intelligent land animal of any kind. Returns the species
 * raised, or −1. Only the 'people' start calls this; other starts wait for minds to evolve.
 */
export function upliftForStart(w: World): number {
  const L = w.life;
  if (!L || w.peoples || w.t < 2.5e9) return -1;
  const sp = L.sp;
  let best = -1, bestKey = -Infinity;
  for (const loose of [false, true]) {
    if (loose && w.t < 4.5e9) break;
    for (let s = 1; s < sp.n; s++) {
      if (sp.died[s] >= 0 || sp.pop[s] <= 0) continue;
      if (sp.sapient[s] >= 0) return -1; // a mind already exists: ensurePeople will seat it
      const ok = loose
        ? sp.kingdom[s] === KINGDOM.animal && (sp.realm[s] === REALM.land || sp.realm[s] === REALM.air)
        : intelligenceEligible(sp, s);
      if (!ok) continue;
      const key = sp.intel[s] * 1e3 + sp.logM[s];
      if (key > bestKey) {
        bestKey = key;
        best = s;
      }
    }
    if (best >= 0) break;
  }
  if (best < 0) return -1;
  sp.intel[best] = Math.max(sp.intel[best], SAPIENCE);
  sp.sapient[best] = w.t;
  if (!w.reached.firstSapience) w.reached.firstSapience = w.t;
  addEvent(w, 'sapience', { name: sp.names[best], first: 1, uplift: 1 }, [{ kind: 'species', id: best }]);
  w.events[w.events.length - 1].tier = 'A';
  return best;
}

/** Seats a first people for every living sapient species that has none yet. */
export function ensurePeople(w: World): void {
  const L = w.life;
  if (!L) return;
  const sp = L.sp;
  for (let s = 1; s < sp.n; s++) {
    if (sp.sapient[s] < 0 || sp.died[s] >= 0) continue;
    const P = w.peoples;
    if (P && P.cultures.some((c, i) => i > 0 && c.species === s)) continue;
    createFirstPeople(w, s);
  }
}

/** The hearth of a species' first people: the best foraging land in its most populous region. */
function hearthOf(w: World, cx: PeoplesCtx, s: number): number {
  const L = w.life;
  if (!L) return -1;
  const rg = getRegionGrid(w.grid.f);
  const regs: { r: number; n: number }[] = [];
  for (let i = 0; i < L.nE; i++) if (L.eSp[i] === s) regs.push({ r: L.eReg[i], n: L.eN[i] });
  regs.sort((a, b) => b.n - a.n || a.r - b.r);
  for (const pass of [0, 1]) {
    for (const { r } of regs) {
      let best = -1, bestK = 0;
      for (let q = rg.rcStart[r]; q < rg.rcStart[r + 1]; q++) {
        const c = rg.rcCells[q];
        if (!cx.land[c]) continue;
        const k = pass === 0 ? cx.fp.forage[c] : bestPotential(cx.fp, c) + 1e-6;
        if (k > bestK) {
          bestK = k;
          best = c;
        }
      }
      if (best >= 0) return best;
    }
  }
  return -1;
}

export function createFirstPeople(w: World, s: number): void {
  const fresh = !w.peoples;
  if (fresh) w.peoples = createPeoples(w.grid.N, w.t);
  const P = w.peoples as PeoplesState;
  const cx = getCtx(w);
  const hearth = hearthOf(w, cx, s);
  if (hearth < 0) {
    if (fresh && P.cultures.length === 1) w.peoples = null;
    return;
  }
  const lang = newProtoLanguage(P.languages.length, streamKey(w.seed, 'languages'), w.t);
  P.languages.push(lang);
  const cu = newCulture(w, P, s, lang.id, 0, hearth, null);
  lang.name = cu.name;
  const pol = newPolity(w, P, cu.id, 0, newTechBits(), []);
  P.pop[hearth] = FIRST_PEOPLE / cx.areaKm[hearth];
  P.owner[hearth] = pol.id;
  P.culture[hearth] = cu.id;
  const sp = (w.life as NonNullable<World['life']>).sp;
  const first = !w.reached.firstPeople;
  if (first) w.reached.firstPeople = w.t;
  addEvent(w, 'first_people', { species: sp.names[s], name: nameAt(P.languages, cu.name, w.t), first: first ? 1 : 0 },
    [{ kind: 'species', id: s }, { kind: 'culture', id: cu.id }, { kind: 'polity', id: pol.id }], [{ cell: hearth }]);
  w.events[w.events.length - 1].tier = 'A';
}

function newCulture(w: World, P: PeoplesState, species: number, language: number, parent: number, hearth: number, from: Culture | null): Culture {
  const id = P.cultures.length;
  const key = hash32(streamKey(w.seed, 'cultures'), id);
  const values = VALUES.map((_, i) => {
    const base = from ? from.values[i] : 0.2 + 0.6 * hashFloat(key, i);
    const drift = from ? (hashFloat(key, i, 1) - 0.5) * 0.2 : 0;
    return clamp(base + drift, 0, 1);
  });
  const L = P.languages[language];
  const cu: Culture = {
    id, species, language, parent, born: w.t, ended: -1, hearth, values,
    name: cultureName(L, w, hearth, id, w.t),
    apartSince: from ? w.t : -1,
  };
  P.cultures.push(cu);
  return cu;
}

function newPolity(w: World, P: PeoplesState, culture: number, parent: number, tech: Uint32Array, techLog: Polity['techLog']): Polity {
  const id = P.polities.length;
  const cu = P.cultures[culture];
  const pol: Polity = {
    id, name: cu.name, level: LEVEL.band, culture, capital: 0, born: w.t, ended: -1, parent,
    tech, techLog, target: -1, progress: 0, treasury: 0, army: 0, stability: 0.7, exhaustion: 0, conquests: 0,
    lowSince: -1, levelSince: w.t, failSince: -1, nextSettle: w.t, nextWar: w.t + 5 + (hash32(id, 0x77) % 10), revoltAt: -1, faith: 0,
  };
  P.polities.push(pol);
  return pol;
}

// ---------------------------------------------------------------- the tick

/** Per-polity totals for one tick (transient). */
export interface Totals {
  persons: Float64Array;
  cells: Int32Array;
}

/** Advances every people by dt years. */
export function peoplesTick(w: World, dt: number): void {
  const P = w.peoples;
  if (!P) return;
  const cx = getCtx(w);
  cx.broker.setState({ nextSeq: P.decisionSeq });
  P.ticks++;
  growAndMigrate(w, P, cx, dt);
  let tot = totals(w, P, cx);
  endEmpty(w, P, tot);
  const crossed = (every: number) => Math.floor(w.t / every) !== Math.floor((w.t - dt) / every);
  if (crossed(FISSION_EVERY)) {
    fission(w, P, cx);
    tot = totals(w, P, cx);
  }
  settlementsTick(w, P, cx, dt, crossed(10));
  if (crossed(10)) levels(w, P, cx, tot);
  research(w, P, cx, tot, dt);
  statesTick(w, P, cx, tot, dt, crossed);
  exchangeTick(w, P, cx, tot, dt, crossed);
  languages(w, P);
  P.decisionSeq = cx.broker.getState().nextSeq;
  if (cx.broker.log.length > 4000) cx.broker.log.splice(0, cx.broker.log.length - 2000);
}

/** Persons living in cell c. */
export function personsAt(P: PeoplesState, cx: PeoplesCtx, c: number): number {
  return P.pop[c] * cx.areaKm[c];
}

export function totals(w: World, P: PeoplesState, cx: PeoplesCtx): Totals {
  // room for polities created later in the same tick (they count as empty until the next tick)
  const n = P.polities.length + 1024;
  const persons = new Float64Array(n), cells = new Int32Array(n);
  for (let c = 0; c < w.grid.N; c++) {
    const o = P.owner[c];
    if (!o) continue;
    persons[o] += P.pop[c] * cx.areaKm[c];
    cells[o]++;
  }
  return { persons, cells };
}

/**
 * Growth and migration (§3.7). Growth is the exact logistic toward K over dt (a famine or a
 * crowded cell falls toward K at 5 % a year); migration is a Jacobi flux down the gradient of
 * crowding ρ = pop/K to each neighbour, at half rate across a border and a quarter across a
 * strait, at most half of a cell's people per step. New land is settled by groups of at least
 * PIONEERS people; an empty cell takes the polity and culture of its largest inflow.
 */
function growAndMigrate(w: World, P: PeoplesState, cx: PeoplesCtx, dt: number): void {
  const g = w.grid, N = g.N;
  const { K, delta, bestIn, bestOwner, bestCulture, areaKm, land } = cx;
  delta.fill(0);
  bestIn.fill(0);
  // growth
  for (let c = 0; c < N; c++) {
    const o = P.owner[c];
    if (!o) {
      K[c] = 0;
      continue;
    }
    if (!land[c]) {
      // drowned by the sea: its people leave or die
      P.pop[c] = 0;
      K[c] = 0;
      continue;
    }
    const pp = paramsOf(cx, P.polities[o]);
    const k = capacity(cx, c, pp);
    K[c] = k;
    const p = P.pop[c];
    if (k <= 0) P.pop[c] = p * dexp(-0.05 * dt);
    else if (p > k) P.pop[c] = k + (p - k) * dexp(-0.05 * dt);
    else P.pop[c] = k / (1 + (k / p - 1) * dexp(-pp.r * dt));
  }
  // migration (fluxes from the post-growth snapshot)
  const rate = MIGRATION * dt;
  for (let c = 0; c < N; c++) {
    const o = P.owner[c];
    if (!o || P.pop[c] <= 0) continue;
    const pc = P.pop[c] * areaKm[c];
    const rc = K[c] > 0 ? P.pop[c] / K[c] : 4;
    const pp = paramsOf(cx, P.polities[o]);
    const s0 = g.nbrStart[c], s1 = g.nbrStart[c + 1];
    const deg = s1 - s0;
    let out = 0;
    flows.length = 0;
    targets.length = 0;
    const consider = (n: number, mult: number) => {
      if (!land[n]) return;
      const on = P.owner[n];
      const kn = on ? K[n] : capacity(cx, n, pp);
      if (kn <= 0) return;
      const rn = P.pop[n] / kn;
      if (rn >= rc) return;
      const m = on && on !== o ? 0.5 * mult : mult;
      const f = (rate * m * Math.min(2, rc - rn) * pc) / deg;
      if (f <= 0 || (!on && f < PIONEERS)) return;
      flows.push(f);
      targets.push(n);
      out += f;
    };
    for (let q = s0; q < s1; q++) consider(g.nbr[q], 1);
    if (pp.seaRange > 0 && cx.coast[c]) {
      const sl = seaLinks(w, cx, pp.seaRange);
      for (let q = sl.start[c]; q < sl.start[c + 1]; q++) consider(sl.list[q], 0.25);
    }
    if (out <= 0) continue;
    const scale = out > 0.5 * pc ? (0.5 * pc) / out : 1;
    for (let i = 0; i < flows.length; i++) {
      const f = flows[i] * scale, n = targets[i];
      delta[c] -= f;
      delta[n] += f;
      if (!P.owner[n] && f > bestIn[n]) {
        bestIn[n] = f;
        bestOwner[n] = o;
        bestCulture[n] = P.culture[c];
      }
    }
  }
  for (let c = 0; c < N; c++) {
    const d = delta[c];
    if (d === 0) continue;
    const persons = P.pop[c] * areaKm[c] + d;
    if (!P.owner[c] && bestIn[c] > 0) {
      P.owner[c] = bestOwner[c];
      P.culture[c] = bestCulture[c];
    }
    P.pop[c] = persons > 0 ? persons / areaKm[c] : 0;
  }
  for (let c = 0; c < N; c++) {
    if (P.owner[c] && P.pop[c] * areaKm[c] < MIN_PERSONS) {
      P.pop[c] = 0;
      P.owner[c] = 0;
      P.culture[c] = 0;
    }
  }
}

/** Polities with no people left end; cultures and languages with no speakers end. */
function endEmpty(w: World, P: PeoplesState, tot: Totals): void {
  const speakers = new Uint8Array(P.cultures.length);
  for (let c = 0; c < w.grid.N; c++) if (P.culture[c]) speakers[P.culture[c]] = 1;
  for (let i = 1; i < P.polities.length; i++) {
    const p = P.polities[i];
    if (p.ended >= 0 || tot.cells[i] > 0) continue;
    p.ended = w.t;
  }
  const langLive = new Uint8Array(P.languages.length);
  for (let i = 1; i < P.cultures.length; i++) {
    const cu = P.cultures[i];
    if (cu.ended >= 0) continue;
    if (!speakers[i]) {
      cu.ended = w.t;
      if (!P.cultures.some((o, j) => j > 0 && o.ended < 0 && o.species === cu.species)) {
        addEvent(w, 'people_vanished', { name: nameAt(P.languages, cu.name, w.t) }, [{ kind: 'culture', id: i }, { kind: 'species', id: cu.species }]);
        w.events[w.events.length - 1].tier = 'A';
      }
      continue;
    }
    langLive[cu.language] = 1;
  }
  for (let i = 1; i < P.languages.length; i++) {
    const L = P.languages[i];
    if (L.ended < 0 && !langLive[i]) L.ended = w.t;
  }
}

// ---------------------------------------------------------------- fission

/** Cells of each polity, ascending (CSR by owner). */
export function territories(w: World, P: PeoplesState): { start: Int32Array; cells: Int32Array } {
  const n = P.polities.length, N = w.grid.N;
  const start = new Int32Array(n + 1);
  for (let c = 0; c < N; c++) if (P.owner[c]) start[P.owner[c] + 1]++;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const fill = start.slice(0, n);
  const cells = new Int32Array(start[n]);
  for (let c = 0; c < N; c++) if (P.owner[c]) cells[fill[P.owner[c]]++] = c;
  return { start, cells };
}

/** Connected components (over land adjacency) of a set of cells all owned by `owner`; largest first by persons. */
export function components(w: World, P: PeoplesState, cx: PeoplesCtx, owner: number, cells: ArrayLike<number>): number[][] {
  const g = w.grid, mark = cx.mark;
  for (let i = 0; i < cells.length; i++) mark[cells[i]] = -2;
  const comps: { cells: number[]; persons: number }[] = [];
  for (let i = 0; i < cells.length; i++) {
    const s = cells[i];
    if (mark[s] !== -2) continue;
    const id = comps.length;
    const list = [s];
    mark[s] = id;
    let persons = 0;
    for (let k = 0; k < list.length; k++) {
      const c = list[k];
      persons += P.pop[c] * cx.areaKm[c];
      for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
        const n = g.nbr[q];
        if (mark[n] === -2 && P.owner[n] === owner) {
          mark[n] = id;
          list.push(n);
        }
      }
    }
    list.sort((a, b) => a - b);
    comps.push({ cells: list, persons });
  }
  for (let i = 0; i < cells.length; i++) mark[cells[i]] = -1;
  // stable: largest people first, ties by first cell
  return comps.sort((a, b) => b.persons - a.persons || a.cells[0] - b.cells[0]).map((x) => x.cells);
}

/**
 * Pre-state fission (§3.7 "splits with culture drift", at cell scale): a band or tribe whose land
 * falls apart into pieces leaves each smaller piece as a daughter people, and one that holds more
 * than BAND_MAX_CELLS cells and BAND_MAX_KM2 of land buds off its far side. A daughter people
 * keeps its parent's knowledge and language, with drifted values.
 */
function fission(w: World, P: PeoplesState, cx: PeoplesCtx): void {
  const terr = territories(w, P);
  const n = P.polities.length;
  for (let i = 1; i < n; i++) {
    const p = P.polities[i];
    if (p.ended >= 0 || p.level >= LEVEL.chiefdom) continue;
    const cells = terr.cells.subarray(terr.start[i], terr.start[i + 1]);
    if (cells.length < 2) continue;
    const comps = components(w, P, cx, i, cells);
    for (let k = 1; k < comps.length; k++) spawnDaughter(w, P, p, comps[k], 'split');
    const main = comps[0];
    let area = 0;
    for (const c of main) area += cx.areaKm[c];
    if (main.length <= BAND_MAX_CELLS || area <= BAND_MAX_KM2) continue;
    const far = farSide(w, P, cx, main, coreCell(P, p, main));
    if (far.length && far.length < main.length) spawnDaughter(w, P, p, far, 'bud');
  }
}

/** The polity's core: its capital's cell if it is in `cells`, else the most populous cell. */
export function coreCell(P: PeoplesState, p: Polity, cells: readonly number[]): number {
  if (p.capital) {
    const c = P.settlements[p.capital].cell;
    if (cells.includes(c)) return c;
  }
  let best = cells[0];
  for (const c of cells) if (P.pop[c] > P.pop[best]) best = c;
  return best;
}

/** The cells nearer the farthest cell from the core than to the core (two-source BFS; ties go to the core). */
function farSide(w: World, P: PeoplesState, cx: PeoplesCtx, cells: readonly number[], core: number): number[] {
  const g = w.grid, mark = cx.mark;
  const owner = P.owner[core];
  const dist = new Map<number, number>();
  const q = [core];
  dist.set(core, 0);
  let far = core;
  for (let k = 0; k < q.length; k++) {
    const c = q[k];
    const d = dist.get(c) as number;
    if (d > (dist.get(far) as number) || (d === dist.get(far) && c < far)) far = c;
    for (let j = g.nbrStart[c]; j < g.nbrStart[c + 1]; j++) {
      const m = g.nbr[j];
      if (P.owner[m] === owner && !dist.has(m)) {
        dist.set(m, d + 1);
        q.push(m);
      }
    }
  }
  if ((dist.get(far) as number) < 2) return [];
  // two-source BFS
  for (const c of cells) mark[c] = -2;
  const qq = [core, far];
  mark[core] = 0;
  mark[far] = 1;
  for (let k = 0; k < qq.length; k++) {
    const c = qq[k];
    for (let j = g.nbrStart[c]; j < g.nbrStart[c + 1]; j++) {
      const m = g.nbr[j];
      if (mark[m] === -2) {
        mark[m] = mark[c];
        qq.push(m);
      }
    }
  }
  const out: number[] = [];
  for (const c of cells) {
    if (mark[c] === 1) out.push(c);
    mark[c] = -1;
  }
  return out;
}

/** A daughter people on `cells`, split from polity p: a new polity with a daughter culture. */
export function spawnDaughter(w: World, P: PeoplesState, p: Polity, cells: readonly number[], why: 'split' | 'bud' | 'secession' | 'successor'): Polity | null {
  if (P.polities.length >= ID_LIMIT || P.cultures.length >= ID_LIMIT) return null;
  const parentCu = P.cultures[p.culture];
  // the cells' main culture (by persons) is the base the daughter culture drifts from
  const by = new Map<number, number>();
  for (const c of cells) by.set(P.culture[c], (by.get(P.culture[c]) ?? 0) + P.pop[c]);
  let baseId = p.culture, bestP = -1;
  for (const [k, v] of [...by.entries()].sort((a, b) => a[0] - b[0])) if (k && v > bestP) {
    bestP = v;
    baseId = k;
  }
  const base = P.cultures[baseId] ?? parentCu;
  const cx = getCtx(w);
  let hearth = cells[0];
  for (const c of cells) if (P.pop[c] > P.pop[hearth]) hearth = c;
  let cu: Culture;
  if (baseId !== p.culture && why !== 'split' && why !== 'bud') {
    cu = base; // a subject people breaks away under its own name
  } else {
    cu = newCulture(w, P, base.species, base.language, base.id, hearth, base);
  }
  const tech = p.tech.slice();
  const log = p.techLog.filter((r) => r.method !== 'lost').map((r) => ({ tech: r.tech, year: w.t, method: 'initial' as const, source: p.id }));
  const d = newPolity(w, P, cu.id, p.id, tech, log);
  d.faith = p.faith;
  for (const c of cells) {
    P.owner[c] = d.id;
    if (P.culture[c] === base.id) P.culture[c] = cu.id;
    const s = P.settlement[c];
    if (s >= 0) P.settlements[s].polity = d.id;
  }
  let persons = 0;
  for (const c of cells) persons += P.pop[c] * cx.areaKm[c];
  d.level = persons > 500 ? LEVEL.tribe : LEVEL.band;
  if (why === 'secession' || why === 'successor') {
    // successors and rebels start as chiefdoms (or less) and rise by the level rules
    d.level = (p.level >= LEVEL.chiefdom && persons > 5000 ? LEVEL.chiefdom : persons > 500 ? LEVEL.tribe : LEVEL.band) as Level;
    d.stability = 0.6;
    // a state-level split forks the language (§3.8), at once if the language it splits from has
    // been one tongue for LANGUAGE_APART years, else once the two have been apart that long:
    // forking at every rebellion made chains of tongues that lived sixty years (DESIGN §3.8a)
    if (cu.id !== baseId || cu.language === parentCu.language) {
      const L = P.languages[cu.language];
      if (L && w.t - L.born >= LANGUAGE_APART) forkCultureLanguage(w, P, cu);
      else if (cu.apartSince < 0) cu.apartSince = w.t;
    }
  }
  d.name = polityName(P.languages[cu.language], cu.name, d.level >= LEVEL.chiefdom, w.t);
  if (nameTaken(P, d)) d.name = placeName(w, P, d, cells, hearth);
  if (why === 'split' || why === 'bud') {
    addEvent(w, 'people_split', { name: nameAt(P.languages, cu.name, w.t), from: nameAt(P.languages, p.name, w.t) },
      [{ kind: 'polity', id: d.id }, { kind: 'polity', id: p.id }, { kind: 'culture', id: cu.id }], [{ cell: hearth }]);
    w.events[w.events.length - 1].tier = 'B';
  }
  return d;
}

/** True if another living polity already bears this polity's name. */
function nameTaken(P: PeoplesState, d: Polity): boolean {
  const key = d.name.parts.join('.');
  for (let i = 1; i < P.polities.length; i++) {
    const q = P.polities[i];
    if (i !== d.id && q.ended < 0 && q.name.lang === d.name.lang && q.name.parts.join('.') === key) return true;
  }
  return false;
}

/**
 * A name from the polity's place, for a state that shares its people's name with another: its
 * largest town's name + "-land", else the landscape of its heartland + the people's word + "-land".
 */
function placeName(w: World, P: PeoplesState, d: Polity, cells: readonly number[], hearth: number): NameRef {
  const L = P.languages[P.cultures[d.culture].language];
  let best = -1;
  for (const c of cells) {
    const s = P.settlement[c];
    if (s >= 0 && (best < 0 || P.settlements[s].pop > P.settlements[best].pop)) best = s;
  }
  if (best >= 0) return { lang: L.id, parts: [...P.settlements[best].name.parts.filter((x) => x < 1000), AFFIX.land], coined: w.t };
  return { lang: L.id, parts: [featureAt(w, hearth), P.cultures[d.culture].name.parts[0], AFFIX.land], coined: w.t };
}

/** Gives a culture its own daughter language (a language split, §3.8). */
export function forkCultureLanguage(w: World, P: PeoplesState, cu: Culture): Language | null {
  const parent = P.languages[cu.language];
  if (!parent || P.languages.length >= ID_LIMIT) return null;
  const L = forkLanguage(parent, P.languages.length, w.t);
  P.languages.push(L);
  cu.language = L.id;
  cu.apartSince = -1;
  // the people's own name is now in its own language (same etymon, so it reads as a cognate)
  cu.name = { lang: L.id, parts: cu.name.parts.slice(), coined: w.t };
  L.name = cu.name;
  for (let i = 1; i < P.polities.length; i++) {
    const p = P.polities[i];
    if (p.culture === cu.id && p.ended < 0) p.name = { lang: L.id, parts: p.name.parts.slice(), coined: w.t };
  }
  // its places' names pass to the daughter too, so they keep drifting with the people who say
  // them: the daughter's rule history is the parent's to this year, so no name changes form now
  for (let i = 1; i < P.settlements.length; i++) {
    const s = P.settlements[i];
    if (s.abandoned < 0 && s.name.lang === parent.id && P.culture[s.cell] === cu.id) s.name = { ...s.name, lang: L.id };
  }
  addEvent(w, 'language_split', { name: nameAt(P.languages, cu.name, w.t), from: nameAt(P.languages, parent.name, w.t) },
    [{ kind: 'language', id: L.id }, { kind: 'language', id: parent.id }, { kind: 'culture', id: cu.id }], [{ cell: cu.hearth }]);
  w.events[w.events.length - 1].tier = 'B';
  return L;
}

// ---------------------------------------------------------------- levels

/**
 * Polity levels (§3.7): band → tribe over 500 people; chiefdom over 5,000 with a chiefdom tech
 * (social hierarchy, which needs farming) and a settlement; kingdom over 50,000 with a settlement of
 * 5,000 and a kingdom tech (law code) or writing; nation with a nation tech and over a million;
 * empire once it rules three peoples or has conquered two kingdoms. A polity drops a level after its
 * conditions have failed for 50 years.
 */
function levels(w: World, P: PeoplesState, cx: PeoplesCtx, tot: Totals): void {
  const st = settlementTotals(P);
  let cultureCount: Map<number, number> | null = null;
  for (let i = 1; i < P.polities.length; i++) {
    const p = P.polities[i];
    if (p.ended >= 0) continue;
    const pp = paramsOf(cx, p);
    const persons = tot.persons[i];
    const largest = st.largest[i] ?? 0;
    const hasSettlement = (st.count[i] ?? 0) > 0;
    const can = (l: number): boolean => {
      switch (l) {
        case 0: return true;
        case 1: return persons > 150;
        case 2: return persons > 5000 && pp.techLevel >= 2 && hasSettlement;
        case 3: return persons > 50000 && largest >= 5000 && (pp.techLevel >= 3 || pp.writing);
        case 4: return persons > 1e6 && pp.techLevel >= 4;
        case 5: {
          if (!can(3)) return false;
          if (p.conquests >= 2) return true;
          cultureCount ??= culturesPerPolity(w, P, cx);
          return (cultureCount.get(i) ?? 0) >= 3;
        }
      }
      return false;
    };
    // up: one level at a time
    const upTo = p.level + 1;
    const upOk = upTo <= 5 && (upTo === 1 ? persons > 500 : can(upTo));
    if (upOk) {
      setLevel(w, P, p, upTo as Level);
      continue;
    }
    if (p.level > 0 && !can(p.level)) {
      if (p.failSince < 0) p.failSince = w.t;
      else if (w.t - p.failSince >= 50) setLevel(w, P, p, (p.level - 1) as Level);
    } else p.failSince = -1;
  }
}

/** Distinct cultures (each with ≥ 5 % of the people) per polity. */
function culturesPerPolity(w: World, P: PeoplesState, cx: PeoplesCtx): Map<number, number> {
  const per = new Map<number, Map<number, number>>();
  for (let c = 0; c < w.grid.N; c++) {
    const o = P.owner[c];
    if (!o) continue;
    let m = per.get(o);
    if (!m) per.set(o, (m = new Map()));
    m.set(P.culture[c], (m.get(P.culture[c]) ?? 0) + P.pop[c] * cx.areaKm[c]);
  }
  const out = new Map<number, number>();
  for (const [o, m] of per) {
    let total = 0;
    for (const v of m.values()) total += v;
    let n = 0;
    for (const v of m.values()) if (v >= 0.05 * total) n++;
    out.set(o, n);
  }
  return out;
}

export function setLevel(w: World, P: PeoplesState, p: Polity, level: Level): void {
  const up = level > p.level;
  const wasState = p.level >= LEVEL.chiefdom;
  p.level = level;
  p.levelSince = w.t;
  p.failSince = -1;
  const cu = P.cultures[p.culture];
  if (level >= LEVEL.chiefdom && !wasState) p.name = polityName(P.languages[cu.language], cu.name, true, w.t);
  if (level < LEVEL.chiefdom && wasState) p.name = cu.name;
  if (level < LEVEL.chiefdom && !wasState) return; // band ↔ tribe is not news
  addEvent(w, 'polity_level', { name: nameAt(P.languages, p.name, w.t), level: LEVELS[level], up: up ? 1 : 0 }, [{ kind: 'polity', id: p.id }],
    p.capital ? [{ cell: P.settlements[p.capital].cell }] : []);
  w.events[w.events.length - 1].tier = level >= LEVEL.kingdom ? 'A' : 'B';
  if (up && level === LEVEL.chiefdom && !w.reached.firstState) {
    w.reached.firstState = w.t;
    addEvent(w, 'first_state', { name: nameAt(P.languages, p.name, w.t) }, [{ kind: 'polity', id: p.id }], p.capital ? [{ cell: P.settlements[p.capital].cell }] : []);
    w.events[w.events.length - 1].tier = 'A';
  }
}

// ---------------------------------------------------------------- research

/** Era of a settlement-size class for the CivTechState. */
const SIZE_NAMES = ['village', 'town', 'city', 'metropolis'] as const;

/** The CivTechState of a polity (its people, largest settlement, level, land and neighbours' resources). */
export function civState(w: World, P: PeoplesState, cx: PeoplesCtx, p: Polity, persons: number, largestSize: number): CivTechState {
  let own = 0, nb = 0;
  const g = w.grid;
  for (let c = 0; c < g.N; c++) {
    if (P.owner[c] !== p.id) continue;
    own |= cx.res[c];
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const o = P.owner[g.nbr[q]];
      if (o && o !== p.id) nb |= cx.res[g.nbr[q]];
    }
  }
  return {
    known: p.tech,
    population: persons,
    largestSettlement: largestSize >= 0 ? SIZE_NAMES[largestSize] : null,
    polityLevel: LEVELS[p.level],
    territoryResources: resourceSet(own),
    tradeResources: resourceSet(nb),
    worldMagic: w.params.magic,
  };
}

/**
 * Invention (§3.9; diffusion, conquest and loss are session 6): research points
 * RP = 0.001·pop^0.6·(1 + urban share)·(1 + 0.5·institutions)·(0.5 + curiosity)·Π research
 * multipliers a year go to a target the polity chose through the decision interface (chooseTech);
 * on completion the tech is granted through the single acquisition gate (assertAvailable).
 */
function research(w: World, P: PeoplesState, cx: PeoplesCtx, tot: Totals, dt: number): void {
  const st = settlementTotals(P);
  const view: WorldView = { year: w.t, query: VIEW_QUERY };
  for (let i = 1; i < P.polities.length; i++) {
    const p = P.polities[i];
    if (p.ended >= 0) continue;
    const persons = tot.persons[i];
    if (!(persons > 0)) continue;
    const pp = paramsOf(cx, p);
    const cu = P.cultures[p.culture];
    const urban = persons > 0 ? Math.min(1, (st.urban[i] ?? 0) / persons) : 0;
    const inst = (p.level >= LEVEL.chiefdom ? 0.5 : 0) + (pp.writing ? 0.5 : 0) + pp.inst;
    const rp = RESEARCH_SCALE * 0.001 * dpow(persons, 0.6) * (1 + urban) * (1 + 0.5 * inst) * (0.5 + cu.values[1]) * pp.researchMult;
    if (p.target < 0) {
      const civ = civState(w, P, cx, p, persons, st.largestSize[i] ?? -1);
      const ctx: Record<string, number> = { persons, level: p.level };
      VALUES.forEach((v, k) => (ctx[v] = cu.values[k]));
      const req = buildTechChoice(civ, null, { kind: actorKind(p), id: p.id }, cx.broker.newSeq(), w.t, ctx);
      if (!req) continue;
      const res = cx.broker.decide(req, view);
      if (res instanceof Promise) continue; // a player agent: session 6+
      const id = (res.option.payload as { tech?: string }).tech;
      p.target = id ? TECHS.findIndex((t) => t.id === id) : -1;
      if (p.target < 0) continue;
    }
    p.progress += rp * dt;
    const t = TECHS[p.target];
    if (p.progress < t.cost) continue;
    const civ = civState(w, P, cx, p, persons, st.largestSize[i] ?? -1);
    try {
      assertAvailable(civ, p.target);
    } catch (e) {
      if (!(e instanceof TechRequirementError)) throw e;
      // its requirements lapsed (people or land lost): the work waits for a new choice
      p.target = -1;
      p.progress = Math.min(p.progress, t.cost * 0.5);
      continue;
    }
    setTech(p.tech, p.target);
    p.techLog.push({ tech: p.target, year: w.t, method: 'invented' });
    p.progress -= t.cost;
    const ti = p.target;
    p.target = -1;
    techEvent(w, P, p, ti);
  }
}

function techEvent(w: World, P: PeoplesState, p: Polity, ti: number): void {
  const t = TECHS[ti];
  const cell = p.capital ? P.settlements[p.capital].cell : -1;
  const places = cell >= 0 ? [{ cell }] : [];
  const firstKey = `tech:${t.id}`;
  const first = !w.reached[firstKey];
  if (first) w.reached[firstKey] = w.t;
  addEvent(w, 'tech_acquired', { tech: t.id, name: t.name, polity: nameAt(P.languages, p.name, w.t), method: 'invented', first: first ? 1 : 0 },
    [{ kind: 'polity', id: p.id }, { kind: 'tech', id: ti }], places);
  w.events[w.events.length - 1].tier = 'B';
  if (t.id === 'cultivation' && !w.reached.firstFarming) {
    w.reached.firstFarming = w.t;
    addEvent(w, 'first_farming', { polity: nameAt(P.languages, p.name, w.t) }, [{ kind: 'polity', id: p.id }], places);
    w.events[w.events.length - 1].tier = 'A';
  }
}

export function actorKind(p: Polity): 'band' | 'tribe' | 'polity' {
  return p.level === LEVEL.band ? 'band' : p.level === LEVEL.tribe ? 'tribe' : 'polity';
}

// ---------------------------------------------------------------- languages

/**
 * The language clock (§3.8): each living language draws its next sound change when due; a
 * daughter people's culture forks its own language after LANGUAGE_APART years apart.
 */
function languages(w: World, P: PeoplesState): void {
  for (let i = 1; i < P.cultures.length; i++) {
    const cu = P.cultures[i];
    if (cu.ended >= 0 || cu.apartSince < 0 || w.t - cu.apartSince < LANGUAGE_APART) continue;
    const L = P.languages[cu.language];
    // still sharing a language with its parent people: it becomes a language of its own
    const shared = P.cultures.some((o, j) => j > 0 && j !== i && o.ended < 0 && o.language === L.id);
    if (shared) forkCultureLanguage(w, P, cu);
    else cu.apartSince = -1;
  }
  for (let i = 1; i < P.languages.length; i++) {
    const L = P.languages[i];
    if (L.ended < 0 && w.t >= L.nextChange) drawSoundChange(P.languages, L, w.t);
  }
}

export { hasTech };
