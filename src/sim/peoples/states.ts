// States (DESIGN.md §3.7 "Economy", "War", "Stability"): treasuries and armies, chiefdoms taking
// in small neighbouring peoples (vassalize), wars declared through the decision interface and
// fought as Lanchester battles at the border, occupation, exhaustion and peace, stability, and
// rebellion and collapse along culture lines. Only chiefdoms and above take part.

import { clamp, dexp } from '../dmath.ts';
import type { DecisionOption, DecisionRequest, WorldView } from '../decisions/types.ts';
import { doNothingOption } from '../decisions/agents.ts';
import { Rng, hash32, hashFloat, streamKey } from '../rng.ts';
import { addEvent, type World } from '../world.ts';
import { nameAt } from '../lang/language.ts';
import { paramsOf, type PeoplesCtx } from './context.ts';
import { siteName } from './names.ts';
import { actorKind, components, coreCell, spawnDaughter, type Totals } from './peoples.ts';
import { LEVEL, VALUES, type Battle, type PeoplesState, type Polity, type War } from './state.ts';

/** Admin reach (km²) by level: land beyond it strains stability (chiefdom, kingdom, nation, empire). */
export const REACH_KM2 = [0, 0, 500_000, 2_500_000, 8_000_000, 25_000_000] as const;
/** Peace once a side's exhaustion passes this (§3.7). */
export const PEACE_AT = 0.6;
/** Stability below which provinces rebel, and below which (for COLLAPSE_YEARS) the state collapses (§3.7). */
export const REBEL_AT = 0.15;
export const COLLAPSE_AT = 0.05;
export const COLLAPSE_YEARS = 5;
/** A polity has at most one rebellion in this many years; a rebellion restores this much stability. */
export const REVOLT_GAP = 50;
export const REVOLT_RELIEF = 0.3;
/** No new war between the same two polities for this many years after one ends, nor on a newborn state by its parent. */
export const TRUCE = 30;
/** Each decade a subject-culture cell of a state next to the state's own culture adopts it with this chance. */
export const ASSIMILATION = 0.04;

const DISASTERS = new Set(['earthquake', 'tsunami', 'supervolcano', 'drought', 'impact', 'eruption']);

export function ctxOf(P: PeoplesState, p: Polity, extra: Record<string, number>): Record<string, number> {
  const cu = P.cultures[p.culture];
  const ctx: Record<string, number> = { level: p.level, ...extra };
  VALUES.forEach((v, k) => (ctx[v] = cu.values[k]));
  return ctx;
}

export function statesTick(w: World, P: PeoplesState, cx: PeoplesCtx, tot: Totals, dt: number, crossed: (every: number) => boolean): void {
  economy(P, cx, tot, dt);
  wars(w, P, cx, tot, dt);
  stability(w, P, cx, tot, dt);
  if (crossed(10)) absorb(w, P, cx, tot);
  if (crossed(5)) declare(w, P, cx, tot);
  if (crossed(10)) {
    assimilate(w, P);
    unrest(w, P, cx, tot);
  }
}

/**
 * Assimilation: inside a chiefdom or greater, a cell of another culture that borders the state's
 * own culture takes it up with chance ASSIMILATION a decade (hash-drawn), so conquered peoples
 * merge over centuries unless they break away first.
 */
function assimilate(w: World, P: PeoplesState): void {
  const g = w.grid, key = streamKey(w.seed, 'assimilation');
  const flip: number[] = [];
  for (let c = 0; c < g.N; c++) {
    const o = P.owner[c];
    if (!o) continue;
    const p = P.polities[o];
    if (p.level < LEVEL.chiefdom || P.culture[c] === p.culture) continue;
    let near = false;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1] && !near; q++) near = P.owner[g.nbr[q]] === o && P.culture[g.nbr[q]] === p.culture;
    if (near && hashFloat(key, c, Math.floor(w.t)) < ASSIMILATION) flip.push(c);
  }
  for (const c of flip) P.culture[c] = P.polities[P.owner[c]].culture;
}

// ---------------------------------------------------------------- economy

/**
 * §3.7 economy, per year: production 0.02·persons·(1 + era) (a surplus share of output), tax at
 * the government rate (0.1 + 0.2·hierarchy), upkeep half the army; the army tends toward
 * militarism·1 %·persons·military multiplier while the treasury can pay for it.
 */
function economy(P: PeoplesState, cx: PeoplesCtx, tot: Totals, dt: number): void {
  for (let i = 1; i < P.polities.length; i++) {
    const p = P.polities[i];
    if (p.ended >= 0) continue;
    if (p.level < LEVEL.chiefdom) {
      p.exhaustion *= dexp(-0.1 * dt);
      continue;
    }
    const pp = paramsOf(cx, p);
    const cu = P.cultures[p.culture];
    const persons = tot.persons[i];
    const tax = (0.1 + 0.2 * cu.values[7]) * 0.02 * persons * (1 + pp.era);
    const target = cu.values[0] * 0.01 * persons * pp.milMult;
    p.treasury += dt * (tax - 0.5 * p.army);
    const k = p.treasury > 0 ? 0.1 : -0.05;
    if (k > 0) p.army = target + (p.army - target) * dexp(-k * dt);
    else p.army *= dexp(k * dt);
    if (p.treasury < -tax * 20) p.treasury = -tax * 20;
    if (!atWar(P, i)) p.exhaustion *= dexp(-0.1 * dt);
  }
}

export function atWar(P: PeoplesState, id: number): boolean {
  for (let i = P.wars.length - 1; i >= 1; i--) {
    const wr = P.wars[i];
    if (wr.end < 0 && (wr.attacker === id || wr.defender === id)) return true;
  }
  return false;
}

/** Polities sharing a land border with each polity (ascending ids). */
export function neighbours(w: World, P: PeoplesState): Map<number, Set<number>> {
  const g = w.grid;
  const out = new Map<number, Set<number>>();
  for (let c = 0; c < g.N; c++) {
    const o = P.owner[c];
    if (!o) continue;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const m = P.owner[g.nbr[q]];
      if (m && m !== o) {
        let s = out.get(o);
        if (!s) out.set(o, (s = new Set()));
        s.add(m);
      }
    }
  }
  return out;
}

/** How far past its admin reach a polity would be with another's land added (0 within reach), capped at 2. */
function overreach(cx: PeoplesCtx, tot: Totals, i: number, j: number, reach: number): number {
  const meanCell = cx.areaKm[0];
  return Math.min(2, Math.max(0, ((tot.cells[i] + tot.cells[j]) * meanCell) / reach - 1));
}

export const sortedIds = (s: Set<number> | undefined) => (s ? [...s].sort((a, b) => a - b) : []);

function transfer(w: World, P: PeoplesState, cells: readonly number[], to: number): void {
  for (const c of cells) {
    P.owner[c] = to;
    const s = P.settlement[c];
    if (s >= 0) P.settlements[s].polity = to;
  }
}

// ---------------------------------------------------------------- absorption

/** Every ten years a chiefdom or greater may take in one small neighbouring band or tribe (vassalize). */
function absorb(w: World, P: PeoplesState, cx: PeoplesCtx, tot: Totals): void {
  const nb = neighbours(w, P);
  const view: WorldView = { year: w.t, query: () => NaN };
  for (let i = 1; i < P.polities.length; i++) {
    const p = P.polities[i];
    if (p.ended >= 0 || p.level < LEVEL.chiefdom) continue;
    const reach = REACH_KM2[p.level];
    const options: DecisionOption<'vassalize'>[] = [];
    for (const j of sortedIds(nb.get(i))) {
      const q = P.polities[j];
      if (q.ended >= 0 || q.level >= LEVEL.chiefdom || tot.persons[j] > 0.5 * tot.persons[i]) continue;
      const same = P.cultures[q.culture].language === P.cultures[p.culture].language ? 1 : 0;
      options.push({
        id: `polity:${j}`, label: `Take in ${nameAt(P.languages, q.name, w.t)}`, payload: { target: j },
        features: { gain_territory: Math.min(1, tot.cells[j] / Math.max(1, tot.cells[i])), power_ratio: Math.min(2, tot.persons[i] / Math.max(1, tot.persons[j]) / 4), opinion: same - 0.5, cost: 0.3 + overreach(cx, tot, i, j, reach) },
      });
    }
    if (!options.length) continue;
    options.unshift(doNothingOption<'vassalize'>('Leave them be'));
    const req: DecisionRequest<'vassalize'> = { seq: cx.broker.newSeq(), year: w.t, kind: 'vassalize', actor: { kind: actorKind(p), id: i }, options, defaultOptionId: 'none', context: ctxOf(P, p, {}) };
    const res = cx.broker.decide(req, view);
    if (res instanceof Promise) continue;
    const t = (res.option.payload as { target?: number }).target;
    if (t === undefined) continue;
    const q = P.polities[t];
    const cells: number[] = [];
    for (let c = 0; c < w.grid.N; c++) if (P.owner[c] === t) cells.push(c);
    transfer(w, P, cells, i);
    tot.persons[i] += tot.persons[t];
    tot.cells[i] += tot.cells[t];
    tot.persons[t] = 0;
    tot.cells[t] = 0;
    q.ended = w.t;
    addEvent(w, 'polity_absorbed', { name: nameAt(P.languages, q.name, w.t), by: nameAt(P.languages, p.name, w.t) },
      [{ kind: 'polity', id: t }, { kind: 'polity', id: i }], cells.length ? [{ cell: cells[0] }] : []);
    w.events[w.events.length - 1].tier = 'B';
  }
}

// ---------------------------------------------------------------- war

/** Every five years a state at peace may declare war on a neighbouring state (declareWar). */
function declare(w: World, P: PeoplesState, cx: PeoplesCtx, tot: Totals): void {
  const nb = neighbours(w, P);
  const view: WorldView = { year: w.t, query: () => NaN };
  for (let i = 1; i < P.polities.length; i++) {
    const p = P.polities[i];
    if (p.ended >= 0 || p.level < LEVEL.chiefdom || p.exhaustion > 0.3 || atWar(P, i)) continue;
    const reach = REACH_KM2[p.level];
    const options: DecisionOption<'declareWar'>[] = [];
    for (const j of sortedIds(nb.get(i))) {
      const q = P.polities[j];
      if (q.ended >= 0 || q.level < LEVEL.chiefdom || truce(P, i, j, w.t)) continue;
      const ratio = p.army / Math.max(1, q.army);
      options.push({
        id: `polity:${j}`, label: `Declare war on ${nameAt(P.languages, q.name, w.t)}`, payload: { target: j },
        features: {
          power_ratio: clamp(ratio - 1, -2, 2),
          gain_territory: Math.min(1, tot.cells[j] / Math.max(1, tot.cells[i])),
          risk: q.army / Math.max(1, p.army + q.army),
          opinion: -1,
          cost: 0.8 + overreach(cx, tot, i, j, reach),
        },
      });
    }
    if (!options.length) continue;
    options.unshift(doNothingOption<'declareWar'>('Keep the peace'));
    const req: DecisionRequest<'declareWar'> = { seq: cx.broker.newSeq(), year: w.t, kind: 'declareWar', actor: { kind: actorKind(p), id: i }, options, defaultOptionId: 'none', context: ctxOf(P, p, { army: p.army }) };
    const res = cx.broker.decide(req, view);
    if (res instanceof Promise) continue;
    const t = (res.option.payload as { target?: number }).target;
    if (t === undefined) continue;
    startWar(w, P, p, P.polities[t]);
  }
}

/** A truce holds between two polities for TRUCE years after a war between them, and shields a new state from its parent. */
function truce(P: PeoplesState, a: number, b: number, t: number): boolean {
  const pa = P.polities[a], pb = P.polities[b];
  if ((pb.parent === a && t - pb.born < TRUCE) || (pa.parent === b && t - pa.born < TRUCE)) return true;
  for (let i = P.wars.length - 1; i >= 1; i--) {
    const wr = P.wars[i];
    if (wr.end >= 0 && t - wr.end < TRUCE && ((wr.attacker === a && wr.defender === b) || (wr.attacker === b && wr.defender === a))) return true;
    if (t - wr.start > 2000) break;
  }
  return false;
}

function borderCells(w: World, P: PeoplesState, side: number, other: number): number[] {
  const g = w.grid, out: number[] = [];
  for (let c = 0; c < g.N; c++) {
    if (P.owner[c] !== side) continue;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      if (P.owner[g.nbr[q]] === other) {
        out.push(c);
        break;
      }
    }
  }
  return out;
}

function startWar(w: World, P: PeoplesState, a: Polity, d: Polity): void {
  const id = P.wars.length;
  const border = borderCells(w, P, d.id, a.id);
  const site = border.length ? border[hash32(id, 0x776172) % border.length] : P.settlements[d.capital]?.cell ?? 0;
  const L = P.languages[P.cultures[d.culture].language];
  const war: War = { id, name: siteName(L, w, site, id, w.t), attacker: a.id, defender: d.id, start: w.t, end: -1, battles: [], exA: a.exhaustion, exD: d.exhaustion, outcome: '' };
  P.wars.push(war);
  addEvent(w, 'war_declared', { name: nameAt(P.languages, war.name, w.t), attacker: nameAt(P.languages, a.name, w.t), defender: nameAt(P.languages, d.name, w.t) },
    [{ kind: 'war', id }, { kind: 'polity', id: a.id }, { kind: 'polity', id: d.id }], [{ cell: site }]);
  w.events[w.events.length - 1].tier = a.level >= LEVEL.kingdom && d.level >= LEVEL.kingdom ? 'A' : 'B';
}

/** Defence multiplier of the ground: hills and mountains, a settlement's walls, a river line. */
function terrainDef(w: World, P: PeoplesState, cx: PeoplesCtx, c: number): number {
  const h = w.f.elev[c] - w.seaLevel;
  return 1 + (h > 2500 ? 0.6 : h > 700 ? 0.3 : 0) + (P.settlement[c] >= 0 ? 0.3 : 0) + 0.2 * cx.river[c];
}

/**
 * Each year of a war (with probability one half) a battle is fought at a contested border cell.
 * Lanchester margin (§3.7): m = (Sa² − Sd²·td²)/(Sa² + Sd²·td²) + N(0, 0.15). The loser loses
 * 20–50 % of the engaged half of its army, the winner 5–20 %; the victor occupies the loser's
 * cells within one ring of the field. Exhaustion grows with time and losses; peace comes past 0.6.
 */
function wars(w: World, P: PeoplesState, cx: PeoplesCtx, tot: Totals, dt: number): void {
  const key = streamKey(w.seed, 'war');
  for (let wi = 1; wi < P.wars.length; wi++) {
    const war = P.wars[wi];
    if (war.end >= 0) continue;
    const a = P.polities[war.attacker], d = P.polities[war.defender];
    if (a.ended >= 0 || d.ended >= 0) {
      endWar(w, P, war, a.ended >= 0 ? 'defender' : 'attacker');
      continue;
    }
    a.exhaustion = Math.min(1, a.exhaustion + 0.02 * dt);
    d.exhaustion = Math.min(1, d.exhaustion + 0.02 * dt);
    const years = Math.max(1, Math.round(dt));
    for (let y = 0; y < years && war.end < 0; y++) {
      if (hashFloat(key, wi, Math.floor(w.t) - y) < 0.5) continue;
      battle(w, P, cx, tot, war, a, d, key, y);
    }
    if (war.end >= 0) continue;
    war.exA = a.exhaustion;
    war.exD = d.exhaustion;
    if (Math.max(a.exhaustion, d.exhaustion) > PEACE_AT) peace(w, P, cx, war, a, d);
  }
}

function battle(w: World, P: PeoplesState, cx: PeoplesCtx, tot: Totals, war: War, a: Polity, d: Polity, key: number, y: number): void {
  const front = borderCells(w, P, d.id, a.id);
  if (!front.length) {
    endWar(w, P, war, 'white');
    return;
  }
  const id = P.battles.length;
  const c = front[hash32(key, id, 1) % front.length];
  const rng = new Rng(hash32(key, id, 2));
  const engA = 0.5 * a.army, engD = 0.5 * d.army;
  const Sa = engA * (0.8 + 0.4 * rng.float());
  const Sd = engD * (0.8 + 0.4 * rng.float());
  const td = terrainDef(w, P, cx, c);
  const sa2 = Sa * Sa, sd2 = Sd * Sd * td * td;
  const margin = (sa2 + sd2 > 0 ? (sa2 - sd2) / (sa2 + sd2) : 0) + 0.15 * rng.normal();
  const aWins = margin > 0;
  const loseF = 0.2 + 0.3 * rng.float(), winF = 0.05 + 0.15 * rng.float();
  const lossA = engA * (aWins ? winF : loseF), lossD = engD * (aWins ? loseF : winF);
  a.army = Math.max(0, a.army - lossA);
  d.army = Math.max(0, d.army - lossD);
  a.exhaustion = Math.min(1, a.exhaustion + 0.5 * lossA / Math.max(1, engA * 2) + 0.03);
  d.exhaustion = Math.min(1, d.exhaustion + 0.5 * lossD / Math.max(1, engD * 2) + 0.03);
  // the dead come out of the field's people
  const persons = P.pop[c] * cx.areaKm[c];
  const dead = Math.min(0.2 * persons, 0.5 * (lossA + lossD));
  if (persons > 0) P.pop[c] = (persons - dead) / cx.areaKm[c];
  // a battle is named for the nearest settlement, else the place, in the defender's language
  let nameRef = null;
  const g = w.grid;
  if (P.settlement[c] >= 0) nameRef = P.settlements[P.settlement[c]].name;
  else for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1] && !nameRef; q++) if (P.settlement[g.nbr[q]] >= 0) nameRef = P.settlements[P.settlement[g.nbr[q]]].name;
  if (!nameRef) nameRef = siteName(P.languages[P.cultures[d.culture].language], w, c, id, w.t);
  const victor = aWins ? a : d, loser = aWins ? d : a;
  const b: Battle = { id, war: war.id, year: w.t - y, cell: c, name: nameRef, attacker: a.id, defender: d.id, strengthA: engA, strengthD: engD, lossA, lossD, victor: victor.id };
  P.battles.push(b);
  war.battles.push(id);
  // occupation: the loser's cells within one ring of the field
  const taken: number[] = [];
  if (P.owner[c] === loser.id) taken.push(c);
  for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) if (P.owner[g.nbr[q]] === loser.id) taken.push(g.nbr[q]);
  taken.sort((x, z) => x - z);
  transfer(w, P, taken, victor.id);
  for (const t of taken) {
    const pc = P.pop[t] * cx.areaKm[t];
    tot.persons[loser.id] -= pc;
    tot.persons[victor.id] += pc;
    tot.cells[loser.id]--;
    tot.cells[victor.id]++;
  }
  addEvent(w, 'battle', { name: nameAt(P.languages, nameRef, w.t), war: nameAt(P.languages, war.name, w.t), victor: nameAt(P.languages, victor.name, w.t), lossA: Math.round(lossA), lossD: Math.round(lossD) },
    [{ kind: 'battle', id }, { kind: 'war', id: war.id }, { kind: 'polity', id: a.id }, { kind: 'polity', id: d.id }], [{ cell: c }]);
  w.events[w.events.length - 1].tier = 'B';
  if (tot.cells[loser.id] <= 0) conquered(w, P, war, victor, loser);
}

function conquered(w: World, P: PeoplesState, war: War, victor: Polity, loser: Polity): void {
  loser.ended = w.t;
  if (loser.level >= LEVEL.kingdom) victor.conquests++;
  addEvent(w, 'polity_conquered', { name: nameAt(P.languages, loser.name, w.t), by: nameAt(P.languages, victor.name, w.t) },
    [{ kind: 'polity', id: loser.id }, { kind: 'polity', id: victor.id }, { kind: 'war', id: war.id }], victor.capital ? [{ cell: P.settlements[victor.capital].cell }] : []);
  w.events[w.events.length - 1].tier = loser.level >= LEVEL.kingdom ? 'A' : 'B';
  endWar(w, P, war, victor.id === war.attacker ? 'attacker' : 'defender');
}

/** The more exhausted side is asked to make peace on the current lines (makePeace); past 0.9 it must. */
function peace(w: World, P: PeoplesState, cx: PeoplesCtx, war: War, a: Polity, d: Polity): void {
  const tired = a.exhaustion >= d.exhaustion ? a : d;
  const other = tired === a ? d : a;
  if (tired.exhaustion < 0.9) {
    const options: DecisionOption<'makePeace'>[] = [
      { id: 'peace', label: `Make peace with ${nameAt(P.languages, other.name, w.t)}`, payload: { target: other.id, terms: 'cede' }, features: { gain: 0.5 + tired.exhaustion - 0.5 * tired.army / Math.max(1, tired.army + other.army) } },
      { id: 'fight', label: 'Fight on', payload: { target: other.id, terms: 'white' }, features: { gain: 0, power_ratio: clamp(tired.army / Math.max(1, other.army) - 1, -2, 2), risk: tired.exhaustion } },
    ];
    const req: DecisionRequest<'makePeace'> = { seq: cx.broker.newSeq(), year: w.t, kind: 'makePeace', actor: { kind: actorKind(tired), id: tired.id }, options, defaultOptionId: 'peace', context: ctxOf(P, tired, {}) };
    const res = cx.broker.decide(req, { year: w.t, query: () => NaN });
    if (res instanceof Promise || res.option.id === 'fight') return;
  }
  // who came out ahead: battles won
  let wa = 0, wd = 0;
  for (const b of war.battles) (P.battles[b].victor === a.id ? wa++ : wd++);
  endWar(w, P, war, wa > wd ? 'attacker' : wd > wa ? 'defender' : 'white');
}

function endWar(w: World, P: PeoplesState, war: War, outcome: string): void {
  war.end = w.t;
  war.outcome = outcome;
  const a = P.polities[war.attacker], d = P.polities[war.defender];
  addEvent(w, 'peace', { name: nameAt(P.languages, war.name, w.t), outcome, battles: war.battles.length, attacker: nameAt(P.languages, a.name, w.t), defender: nameAt(P.languages, d.name, w.t) },
    [{ kind: 'war', id: war.id }, { kind: 'polity', id: a.id }, { kind: 'polity', id: d.id }]);
  w.events[w.events.length - 1].tier = 'B';
}

// ---------------------------------------------------------------- stability, rebellion, collapse

/**
 * §3.7: s' = s + dt·(0.02(legit − 0.5) + 0.01·inst − 0.05·famine − 0.03·warEx − 0.02·diversity
 * − 0.04·disasterShock), with one addition: −0.01·overreach for land beyond the level's admin reach.
 * A disaster in a state's land shakes it once (−0.04 per notable disaster).
 */
function stability(w: World, P: PeoplesState, cx: PeoplesCtx, tot: Totals, dt: number): void {
  const n = P.polities.length;
  const g = w.grid;
  const own = new Float64Array(n), hungry = new Float64Array(n), area = new Float64Array(n);
  for (let c = 0; c < g.N; c++) {
    const o = P.owner[c];
    if (!o || P.polities[o].level < LEVEL.chiefdom) continue;
    const pc = P.pop[c] * cx.areaKm[c];
    if (P.culture[c] === P.polities[o].culture) own[o] += pc;
    if (P.pop[c] > 1.05 * cx.K[c]) hungry[o] += pc;
    area[o] += cx.areaKm[c];
  }
  // disasters since the last look
  const shock = new Float64Array(n);
  for (let e = w.events.length - 1; e >= 0 && w.events[e].seq >= P.eventsSeen; e--) {
    const ev = w.events[e];
    if (!DISASTERS.has(ev.type) || !ev.places.length) continue;
    const o = P.owner[ev.places[0].cell];
    if (o) shock[o] += 1;
  }
  P.eventsSeen = w.eventSeq;
  for (let i = 1; i < n; i++) {
    const p = P.polities[i];
    if (p.ended >= 0) continue;
    if (p.level < LEVEL.chiefdom) {
      p.stability = 0.7;
      continue;
    }
    const persons = Math.max(1, tot.persons[i]);
    const pp = paramsOf(cx, p);
    const legit = clamp(0.3 + 0.4 * Math.min(1, (w.t - p.levelSince) / 200) + (p.capital ? 0.1 : 0) + 0.1 * P.cultures[p.culture].values[7] + (p.faith ? 0.05 + 0.1 * P.cultures[p.culture].values[3] : 0), 0, 1);
    const inst = 10 * pp.inst + (pp.writing ? 0.3 : 0) + (p.level >= LEVEL.kingdom ? 0.2 : 0);
    const famine = hungry[i] / persons;
    const diversity = 1 - Math.min(1, own[i] / persons);
    const overreach = Math.min(2, Math.max(0, area[i] / REACH_KM2[p.level] - 1));
    const rate = 0.02 * (legit - 0.5) + 0.01 * inst - 0.05 * famine - 0.03 * p.exhaustion - 0.02 * diversity - 0.01 * overreach;
    p.stability = clamp(p.stability + dt * rate - 0.04 * shock[i], 0, 1);
    if (p.stability < COLLAPSE_AT) {
      if (p.lowSince < 0) p.lowSince = w.t;
    } else p.lowSince = -1;
  }
}

/** Every ten years: collapse after COLLAPSE_YEARS below COLLAPSE_AT; rebellion below REBEL_AT. */
function unrest(w: World, P: PeoplesState, cx: PeoplesCtx, tot: Totals): void {
  const n = P.polities.length;
  for (let i = 1; i < n; i++) {
    const p = P.polities[i];
    if (p.ended >= 0 || p.level < LEVEL.chiefdom) continue;
    if (p.lowSince >= 0 && w.t - p.lowSince >= COLLAPSE_YEARS) collapse(w, P, cx, p);
    else if (p.stability < REBEL_AT && (p.revoltAt < 0 || w.t - p.revoltAt >= REVOLT_GAP)) rebel(w, P, cx, p, tot);
  }
}

function cellsOf(w: World, P: PeoplesState, id: number): number[] {
  const out: number[] = [];
  for (let c = 0; c < w.grid.N; c++) if (P.owner[c] === id) out.push(c);
  return out;
}

/**
 * A rebellion (§3.7): the largest province of the most numerous subject culture secedes under its
 * own name; with no subject people, the land farthest from the capital breaks away with a daughter
 * culture. The rump state recovers some stability.
 */
function rebel(w: World, P: PeoplesState, cx: PeoplesCtx, p: Polity, tot: Totals): void {
  const cells = cellsOf(w, P, p.id);
  if (cells.length < 2) return;
  const by = new Map<number, number>();
  for (const c of cells) if (P.culture[c] !== p.culture) by.set(P.culture[c], (by.get(P.culture[c]) ?? 0) + P.pop[c]);
  let cu = 0, best = 0;
  for (const [k, v] of [...by.entries()].sort((a, b) => a[0] - b[0])) if (k && v > best) {
    best = v;
    cu = k;
  }
  let province: number[];
  if (cu) {
    const theirs = cells.filter((c) => P.culture[c] === cu);
    // components of the subject culture's cells
    const save = P.owner.slice();
    for (const c of theirs) P.owner[c] = 65535;
    const comps = components(w, P, cx, 65535, theirs);
    P.owner.set(save);
    province = comps[0];
  } else {
    const core = coreCell(P, p, cells);
    province = farHalf(w, P, cells, core);
  }
  if (!province.length || province.length >= cells.length) return;
  const d = spawnDaughter(w, P, p, province, 'secession');
  if (!d) return;
  p.stability = Math.min(1, p.stability + REVOLT_RELIEF);
  p.revoltAt = w.t;
  let moved = 0;
  for (const c of province) moved += P.pop[c] * cx.areaKm[c];
  tot.persons[p.id] -= moved;
  tot.persons[d.id] = moved;
  addEvent(w, 'rebellion', { name: nameAt(P.languages, d.name, w.t), from: nameAt(P.languages, p.name, w.t) },
    [{ kind: 'polity', id: d.id }, { kind: 'polity', id: p.id }, { kind: 'culture', id: d.culture }], [{ cell: province[0] }]);
  w.events[w.events.length - 1].tier = p.level >= LEVEL.kingdom ? 'A' : 'B';
}

/** The cells farther (BFS steps) from the core than the median: the outer half of a territory. */
function farHalf(w: World, P: PeoplesState, cells: readonly number[], core: number): number[] {
  const g = w.grid, owner = P.owner[core];
  const dist = new Map<number, number>([[core, 0]]);
  const q = [core];
  for (let k = 0; k < q.length; k++) {
    const c = q[k];
    for (let j = g.nbrStart[c]; j < g.nbrStart[c + 1]; j++) {
      const m = g.nbr[j];
      if (P.owner[m] === owner && !dist.has(m)) {
        dist.set(m, (dist.get(c) as number) + 1);
        q.push(m);
      }
    }
  }
  const ds = cells.map((c) => dist.get(c) ?? 1e9).sort((a, b) => a - b);
  const med = ds[Math.floor(ds.length / 2)];
  // the far half's largest connected piece, by the far cell's side
  let far = core;
  for (const c of cells) if ((dist.get(c) ?? -1) > (dist.get(far) ?? -1)) far = c;
  const out: number[] = [];
  const seen = new Set<number>([far]);
  const qq = [far];
  for (let k = 0; k < qq.length; k++) {
    const c = qq[k];
    out.push(c);
    for (let j = g.nbrStart[c]; j < g.nbrStart[c + 1]; j++) {
      const m = g.nbr[j];
      if (P.owner[m] === owner && !seen.has(m) && (dist.get(m) ?? 1e9) > med) {
        seen.add(m);
        qq.push(m);
      }
    }
  }
  return out.sort((a, b) => a - b);
}

/**
 * Collapse (§3.7): the state ends and its land falls to successors along culture lines: each
 * connected piece of each culture's land becomes a polity of its own (pieces under a twentieth of
 * the land join the largest successor); a single-culture state splits around its largest towns.
 */
function collapse(w: World, P: PeoplesState, cx: PeoplesCtx, p: Polity): void {
  const cells = cellsOf(w, P, p.id);
  const groups: number[][] = [];
  const byCulture = new Map<number, number[]>();
  for (const c of cells) {
    let l = byCulture.get(P.culture[c]);
    if (!l) byCulture.set(P.culture[c], (l = []));
    l.push(c);
  }
  const save = P.owner.slice();
  for (const [, list] of [...byCulture.entries()].sort((a, b) => a[0] - b[0])) {
    for (const c of list) P.owner[c] = 65535;
    for (const comp of components(w, P, cx, 65535, list)) groups.push(comp);
    P.owner.set(save);
  }
  // a piece larger than a kingdom's reach splits further, around its largest towns (and, lacking
  // towns, around the cells farthest from each other)
  const pieces: number[][] = [];
  for (const gp of groups) {
    let area = 0;
    for (const c of gp) area += cx.areaKm[c];
    const k = Math.min(12, Math.ceil(area / REACH_KM2[LEVEL.kingdom]));
    if (k < 2 || gp.length < 2) {
      pieces.push(gp);
      continue;
    }
    const inGp = new Set(gp);
    const seeds = P.settlements
      .filter((s) => s && s.abandoned < 0 && inGp.has(s.cell))
      .sort((a, b) => b.pop - a.pop || a.id - b.id)
      .slice(0, k)
      .map((s) => s.cell);
    while (seeds.length < Math.min(k, gp.length)) seeds.push(farthestFrom(w, gp, seeds.length ? seeds : [gp[0]]));
    const region = voronoi(w, P, gp, seeds);
    for (let j = 0; j < seeds.length; j++) {
      const part = gp.filter((_, i) => region[i] === j);
      if (part.length) pieces.push(part);
    }
  }
  groups.length = 0;
  groups.push(...pieces);
  groups.sort((a, b) => b.length - a.length || a[0] - b[0]);
  const minCells = Math.max(1, Math.floor(cells.length / 20));
  const kept = groups.filter((gp, k) => k === 0 || gp.length >= minCells);
  const merged = groups.filter((gp, k) => k > 0 && gp.length < minCells).flat();
  if (merged.length) kept[0] = [...kept[0], ...merged].sort((a, b) => a - b);
  // end the wars it was in
  for (let wi = 1; wi < P.wars.length; wi++) {
    const wr = P.wars[wi];
    if (wr.end < 0 && (wr.attacker === p.id || wr.defender === p.id)) endWar(w, P, wr, wr.attacker === p.id ? 'defender' : 'attacker');
  }
  const successors: string[] = [];
  for (const gp of kept) {
    const d = spawnDaughter(w, P, p, gp, 'successor');
    if (d) successors.push(nameAt(P.languages, d.name, w.t));
  }
  p.ended = w.t;
  addEvent(w, 'polity_collapsed', { name: nameAt(P.languages, p.name, w.t), successors: successors.join(', '), count: successors.length },
    [{ kind: 'polity', id: p.id }], cells.length ? [{ cell: coreCell(P, p, cells) }] : []);
  w.events[w.events.length - 1].tier = p.level >= LEVEL.kingdom ? 'A' : 'B';
}

/** The cell of `cells` farthest (BFS steps within them) from the given seeds; ties to the lowest cell. */
function farthestFrom(w: World, cells: readonly number[], seeds: readonly number[]): number {
  const g = w.grid;
  const inSet = new Set(cells);
  const dist = new Map<number, number>();
  const q: number[] = [];
  for (const s of seeds) if (!dist.has(s)) {
    dist.set(s, 0);
    q.push(s);
  }
  let far = cells[0], fd = -1;
  for (let k = 0; k < q.length; k++) {
    const c = q[k], d = dist.get(c) as number;
    if (d > fd || (d === fd && c < far)) {
      fd = d;
      far = c;
    }
    for (let j = g.nbrStart[c]; j < g.nbrStart[c + 1]; j++) {
      const m = g.nbr[j];
      if (inSet.has(m) && !dist.has(m)) {
        dist.set(m, d + 1);
        q.push(m);
      }
    }
  }
  return far;
}

/** Index of the nearest seed (BFS steps within the territory; ties to the lower seed index) for each cell. */
function voronoi(w: World, P: PeoplesState, cells: readonly number[], seeds: readonly number[]): Int32Array {
  const g = w.grid;
  const idx = new Map<number, number>(cells.map((c, i) => [c, i]));
  const region = new Int32Array(cells.length).fill(-1);
  const q: number[] = [];
  seeds.forEach((s, k) => {
    const i = idx.get(s);
    if (i !== undefined && region[i] < 0) {
      region[i] = k;
      q.push(s);
    }
  });
  for (let k = 0; k < q.length; k++) {
    const c = q[k];
    const r = region[idx.get(c) as number];
    for (let j = g.nbrStart[c]; j < g.nbrStart[c + 1]; j++) {
      const i = idx.get(g.nbr[j]);
      if (i !== undefined && region[i] < 0) {
        region[i] = r;
        q.push(g.nbr[j]);
      }
    }
  }
  for (let i = 0; i < region.length; i++) if (region[i] < 0) region[i] = 0;
  return region;
}
