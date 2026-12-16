// Peoples for the panels (DESIGN.md §6, session 5): the frame summary, the browser's lists, one
// entity's record (state, people, language with its family tree and words, faith, settlement, war,
// plague) and the inspector's rows for a place. Display only: nothing here writes to the world.

import type { EntityKind, WorldEvent } from '../sim/events.ts';
import { CONCEPT, type Concept } from '../sim/lang/concepts.ts';
import { ipa, PHONEMES } from '../sim/lang/phonemes.ts';
import { RULES } from '../sim/lang/rules.ts';
import { nameAt, nameGloss, nameWord, ruleSequence, wordAt } from '../sim/lang/language.ts';
import { featureAt } from '../sim/peoples/names.ts';
import { entityColor, LEVEL, LEVELS, SIZE, VALUES, type PeoplesState } from '../sim/peoples/state.ts';
import { ERAS, TECHS } from '../sim/tech/techs.ts';
import type { World } from '../sim/world.ts';
import { COLOR_KIND, languageColor, polityEra } from './peopleview.ts';
import type {
  CellPeople, CultureRow, EntityDetail, EntityLink, LanguageRow, LanguageView, PeopleKind, PeoplesIndex, PeoplesStats, PlagueRow, PolityRow, ReligionRow, SettlementRow, WarRow,
} from './protocol.ts';

const LEVEL_TITLE = ['Band', 'Tribe', 'Chiefdom', 'Kingdom', 'Nation', 'Empire'];
const SIZE_TITLE = ['Village', 'Town', 'City', 'Metropolis'];
const WORDS: Concept[] = ['water', 'river', 'mountain', 'sea', 'sun', 'moon', 'fire', 'mother', 'father', 'king', 'god', 'town', 'war', 'peace', 'one', 'two', 'three'];

/** Persons per cell and per entity, worked out once per call. */
interface Census {
  persons: Float64Array;
  polity: Float64Array;
  polityCells: Int32Array;
  culture: Float64Array;
  language: Float64Array;
  religion: Float64Array;
}
function census(w: World, P: PeoplesState): Census {
  const g = w.grid, N = g.N, R2 = w.params.radiusKm * w.params.radiusKm;
  const out: Census = {
    persons: new Float64Array(N),
    polity: new Float64Array(P.polities.length),
    polityCells: new Int32Array(P.polities.length),
    culture: new Float64Array(P.cultures.length),
    language: new Float64Array(P.languages.length),
    religion: new Float64Array(P.religions.length),
  };
  for (let c = 0; c < N; c++) {
    const v = P.pop[c] * g.area[c] * R2;
    out.persons[c] = v;
    if (!(v > 0)) continue;
    const o = P.owner[c];
    if (o) {
      out.polity[o] += v;
      out.polityCells[o]++;
    }
    const cu = P.culture[c];
    if (cu) {
      out.culture[cu] += v;
      out.language[P.cultures[cu].language] += v;
    }
    if (P.religion[c]) out.religion[P.religion[c]] += v;
  }
  return out;
}

const census$ = new WeakMap<World, { t: number; ticks: number; c: Census }>();
function censusOf(w: World, P: PeoplesState): Census {
  const hit = census$.get(w);
  if (hit && hit.t === w.t && hit.ticks === P.ticks && hit.c.polity.length === P.polities.length && hit.c.religion.length === P.religions.length) return hit.c;
  const c = census(w, P);
  census$.set(w, { t: w.t, ticks: P.ticks, c });
  return c;
}

export function peoplesStats(w: World): PeoplesStats | null {
  const P = w.peoples;
  if (!P) return null;
  const cs = censusOf(w, P);
  let persons = 0;
  for (let i = 1; i < cs.polity.length; i++) persons += cs.polity[i];
  const levels = [0, 0, 0, 0, 0, 0];
  let era = 0;
  for (let i = 1; i < P.polities.length; i++) {
    const p = P.polities[i];
    if (p.ended >= 0) continue;
    levels[p.level]++;
    era = Math.max(era, polityEra(p));
  }
  const sizes = [0, 0, 0, 0];
  for (let i = 1; i < P.settlements.length; i++) {
    const s = P.settlements[i];
    if (s.abandoned < 0 && s.size >= 0) sizes[s.size]++;
  }
  let languages = 0, religions = 0, wars = 0;
  for (let i = 1; i < P.languages.length; i++) if (P.languages[i].ended < 0) languages++;
  for (let i = 1; i < P.religions.length; i++) if (P.religions[i].ended < 0) religions++;
  for (let i = P.wars.length - 1; i >= 1; i--) if (P.wars[i].end < 0) wars++;
  return { since: P.since, persons, levels, sizes, languages, religions, wars, routes: P.routes.length, era, eraName: ERAS[era]?.name ?? '' };
}

// ---------------------------------------------------------------- links
function link(w: World, P: PeoplesState, kind: PeopleKind, id: number): EntityLink | null {
  const t = w.t, L = P.languages;
  switch (kind) {
    case 'polity': {
      const p = P.polities[id];
      return p ? { kind, id, name: nameAt(L, p.name, t), alive: p.ended < 0 } : null;
    }
    case 'culture': {
      const c = P.cultures[id];
      return c ? { kind, id, name: nameAt(L, c.name, t), alive: c.ended < 0 } : null;
    }
    case 'language': {
      const l = P.languages[id];
      return l ? { kind, id, name: nameAt(L, l.name, t), alive: l.ended < 0 } : null;
    }
    case 'religion': {
      const r = P.religions[id];
      return r ? { kind, id, name: nameAt(L, r.name, t), alive: r.ended < 0 } : null;
    }
    case 'settlement': {
      const s = P.settlements[id];
      return s ? { kind, id, name: nameAt(L, s.name, t), alive: s.abandoned < 0 } : null;
    }
    case 'war': {
      const wr = P.wars[id];
      return wr ? { kind, id, name: nameAt(L, wr.name, t), alive: wr.end < 0 } : null;
    }
    case 'plague': {
      const pl = P.plagues[id];
      return pl ? { kind, id, name: nameAt(L, pl.name, t), alive: pl.end < 0 } : null;
    }
  }
}
const links = (w: World, P: PeoplesState, kind: PeopleKind, ids: number[]): EntityLink[] => ids.map((i) => link(w, P, kind, i)).filter((x): x is EntityLink => !!x);

// ---------------------------------------------------------------- the browser
export function peoplesIndex(w: World): PeoplesIndex | null {
  const P = w.peoples;
  if (!P) return null;
  const t = w.t, L = P.languages;
  const cs = censusOf(w, P);
  const atWar = new Set<number>();
  for (let i = P.wars.length - 1; i >= 1; i--) if (P.wars[i].end < 0) (atWar.add(P.wars[i].attacker), atWar.add(P.wars[i].defender));
  const polities: PolityRow[] = [];
  for (let i = 1; i < P.polities.length; i++) {
    const p = P.polities[i];
    // the living, and the dead that reached statehood (bands that merged away are many and dull)
    if (p.ended >= 0 && p.level < LEVEL.chiefdom) continue;
    const cu = P.cultures[p.culture];
    polities.push({
      id: i, name: nameAt(L, p.name, t), gloss: nameGloss(p.name), level: p.level, persons: p.ended < 0 ? cs.polity[i] : 0, cells: p.ended < 0 ? cs.polityCells[i] : 0,
      capital: p.capital ? nameAt(L, P.settlements[p.capital].name, t) : '', born: p.born, ended: p.ended, color: entityColor(COLOR_KIND.polity, i),
      culture: nameAt(L, cu.name, t), language: nameAt(L, L[cu.language].name, t), faith: p.faith ? nameAt(L, P.religions[p.faith].name, t) : '', era: polityEra(p), atWar: atWar.has(i),
    });
  }
  const capitals = new Set<number>();
  for (let i = 1; i < P.polities.length; i++) if (P.polities[i].ended < 0 && P.polities[i].capital) capitals.add(P.polities[i].capital);
  const settlements: SettlementRow[] = [];
  for (let i = 1; i < P.settlements.length; i++) {
    const s = P.settlements[i];
    settlements.push({
      id: i, name: nameAt(L, s.name, t), gloss: nameGloss(s.name), pop: s.abandoned < 0 ? s.pop : 0, size: s.size, polity: s.polity ? nameAt(L, P.polities[s.polity].name, t) : '', polityId: s.polity,
      founded: s.founded, abandoned: s.abandoned, capital: capitals.has(i), cell: s.cell,
    });
  }
  const languages: LanguageRow[] = [];
  for (let i = 1; i < L.length; i++) {
    const l = L[i];
    languages.push({ id: i, name: nameAt(L, l.name, t), parent: l.parent, proto: l.proto, family: nameAt(L, L[l.proto].name, t), born: l.born, ended: l.ended, speakers: cs.language[i], changes: ruleSequence(L, i, t).length });
  }
  const states = new Int32Array(P.religions.length);
  for (let i = 1; i < P.polities.length; i++) if (P.polities[i].ended < 0 && P.polities[i].faith) states[P.polities[i].faith]++;
  const religions: ReligionRow[] = [];
  for (let i = 1; i < P.religions.length; i++) {
    const r = P.religions[i];
    religions.push({ id: i, name: nameAt(L, r.name, t), gloss: nameGloss(r.name), parent: r.parent, born: r.born, ended: r.ended, followers: cs.religion[i], states: states[i] });
  }
  const cultures: CultureRow[] = [];
  for (let i = 1; i < P.cultures.length; i++) {
    const c = P.cultures[i];
    if (!(cs.culture[i] > 0) && c.ended >= 0) continue;
    cultures.push({ id: i, name: nameAt(L, c.name, t), gloss: nameGloss(c.name), persons: cs.culture[i], language: nameAt(L, L[c.language].name, t), born: c.born, ended: c.ended });
  }
  const wars: WarRow[] = [];
  for (let i = P.wars.length - 1; i >= 1 && wars.length < 400; i--) {
    const wr = P.wars[i];
    wars.push({ id: i, name: nameAt(L, wr.name, t), attacker: nameAt(L, P.polities[wr.attacker].name, t), defender: nameAt(L, P.polities[wr.defender].name, t), start: wr.start, end: wr.end, battles: wr.battles.length, outcome: wr.outcome });
  }
  const plagues: PlagueRow[] = [];
  for (let i = P.plagues.length - 1; i >= 1; i--) {
    const pl = P.plagues[i];
    plagues.push({ id: i, name: nameAt(L, pl.name, t), start: pl.start, end: pl.end, origin: nameAt(L, P.settlements[pl.origin].name, t), deaths: pl.deaths, places: pl.hit.length, mortality: pl.mortality });
  }
  return { year: t, polities, settlements, languages, religions, cultures, wars, plagues };
}

// ---------------------------------------------------------------- one entity
function history(w: World, kind: EntityKind, id: number, also?: (e: WorldEvent) => boolean): WorldEvent[] {
  const out: WorldEvent[] = [];
  const ev = w.events;
  for (let i = ev.length - 1; i >= 0 && out.length < 40 && ev.length - i < 200000; i--) {
    const e = ev[i];
    if (e.actors.some((a) => a.kind === kind && a.id === id) || (also && also(e))) out.push(e);
  }
  return out;
}

const n0 = (x: number): string => Math.round(x).toLocaleString('en-US');
const yr = (y: number, since: number): string => `year ${n0(y - since)} of history`;
const pct = (x: number): string => `${Math.round(x * 100)} %`;

export function entityDetail(w: World, kind: PeopleKind, id: number): EntityDetail | null {
  const P = w.peoples;
  if (!P) return null;
  const t = w.t, L = P.languages, since = P.since;
  const cs = censusOf(w, P);
  const base = (name: string, gloss: string, title: string, alive: boolean, color: [number, number, number] | null, focusCell: number): EntityDetail =>
    ({ kind, id, name, gloss, title, alive, color, facts: [], links: [], focusCell, history: [] });
  switch (kind) {
    case 'polity': {
      const p = P.polities[id];
      if (!p) return null;
      const cu = P.cultures[p.culture];
      let focus = p.capital ? P.settlements[p.capital].cell : -1;
      if (focus < 0) for (let c = 0, best = -1; c < w.grid.N; c++) if (P.owner[c] === id && cs.persons[c] > best) (best = cs.persons[c]), (focus = c);
      if (focus < 0) focus = cu.hearth;
      const d = base(nameAt(L, p.name, t), nameGloss(p.name), LEVEL_TITLE[p.level], p.ended < 0, entityColor(COLOR_KIND.polity, id), focus);
      const area = cs.polityCells[id] * (w.grid.area[0] * w.params.radiusKm * w.params.radiusKm);
      d.facts.push(['Level', LEVELS[p.level]], ['People', p.ended < 0 ? n0(cs.polity[id]) : '—'], ['Land', p.ended < 0 ? `${n0(area)} km²` : '—']);
      d.facts.push(['Founded', yr(p.born, since)]);
      if (p.ended >= 0) d.facts.push(['Ended', yr(p.ended, since)]);
      if (p.level >= LEVEL.chiefdom && p.ended < 0) d.facts.push(['Stability', pct(p.stability)], ['Army', n0(p.army)], ['Treasury', n0(p.treasury)]);
      d.facts.push(['Age of', ERAS[polityEra(p)]?.name ?? '—'], ['Techs known', `${p.techLog.filter((r) => r.method !== 'lost').length}`]);
      d.links.push({ label: 'Capital', items: p.capital ? links(w, P, 'settlement', [p.capital]) : [] });
      d.links.push({ label: 'People', items: links(w, P, 'culture', [p.culture]) });
      d.links.push({ label: 'Language', items: links(w, P, 'language', [cu.language]) });
      if (p.faith) d.links.push({ label: 'Faith', items: links(w, P, 'religion', [p.faith]) });
      if (p.parent) d.links.push({ label: 'Arose from', items: links(w, P, 'polity', [p.parent]) });
      const kids: number[] = [];
      for (let i = 1; i < P.polities.length; i++) if (P.polities[i].parent === id && P.polities[i].level >= LEVEL.chiefdom) kids.push(i);
      if (kids.length) d.links.push({ label: 'Gave rise to', items: links(w, P, 'polity', kids.slice(-12)) });
      const towns: number[] = [];
      for (let i = 1; i < P.settlements.length; i++) if (P.settlements[i].abandoned < 0 && P.settlements[i].polity === id) towns.push(i);
      towns.sort((a, b) => P.settlements[b].pop - P.settlements[a].pop);
      if (towns.length) d.links.push({ label: `Settlements (${towns.length})`, items: links(w, P, 'settlement', towns.slice(0, 12)) });
      const wars: number[] = [];
      for (let i = P.wars.length - 1; i >= 1 && wars.length < 10; i--) if (P.wars[i].attacker === id || P.wars[i].defender === id) wars.push(i);
      if (wars.length) d.links.push({ label: 'Wars', items: links(w, P, 'war', wars) });
      d.techs = p.techLog.map((r) => ({ name: TECHS[r.tech].name, year: r.year - since, method: r.method }));
      d.history = history(w, 'polity', id);
      return d;
    }
    case 'settlement': {
      const s = P.settlements[id];
      if (!s) return null;
      const size = s.abandoned >= 0 ? 'Ruin' : SIZE_TITLE[s.size] ?? 'Hamlet';
      const d = base(nameAt(L, s.name, t), nameGloss(s.name), size, s.abandoned < 0, s.polity ? entityColor(COLOR_KIND.polity, s.polity) : null, s.cell);
      d.facts.push(['People', s.abandoned < 0 ? n0(s.pop) : '—'], ['Founded', yr(s.founded, since)]);
      if (s.abandoned >= 0) d.facts.push(['Abandoned', yr(s.abandoned, since)]);
      d.facts.push(['Lies by', CONCEPTSAY(featureAt(w, s.cell))]);
      if (s.polity) d.links.push({ label: 'Held by', items: links(w, P, 'polity', [s.polity]) });
      d.links.push({ label: 'Built by', items: links(w, P, 'culture', [s.builders]) });
      const partners: number[] = [];
      for (const r of P.routes) if (r.a === id) partners.push(r.b);
      else if (r.b === id) partners.push(r.a);
      if (partners.length) d.links.push({ label: 'Trades with', items: links(w, P, 'settlement', partners) });
      if (P.religion[s.cell]) d.links.push({ label: 'Faith', items: links(w, P, 'religion', [P.religion[s.cell]]) });
      d.history = history(w, 'settlement', id);
      return d;
    }
    case 'culture': {
      const c = P.cultures[id];
      if (!c) return null;
      let focus = c.hearth;
      for (let k = 0, best = -1; k < w.grid.N; k++) if (P.culture[k] === id && cs.persons[k] > best) (best = cs.persons[k]), (focus = k);
      const d = base(nameAt(L, c.name, t), nameGloss(c.name), 'People', cs.culture[id] > 0, entityColor(COLOR_KIND.culture, id), focus);
      d.facts.push(['Persons', n0(cs.culture[id])], ['Arose', yr(c.born, since)]);
      if (c.ended >= 0) d.facts.push(['Gone', yr(c.ended, since)]);
      d.facts.push(['Species', w.life?.sp.names[c.species] ?? '—']);
      VALUES.forEach((v, k) => d.facts.push([v.charAt(0).toUpperCase() + v.slice(1), pct(c.values[k])]));
      d.links.push({ label: 'Language', items: links(w, P, 'language', [c.language]) });
      if (c.parent) d.links.push({ label: 'Came from', items: links(w, P, 'culture', [c.parent]) });
      const pols: number[] = [];
      for (let i = 1; i < P.polities.length; i++) if (P.polities[i].culture === id && P.polities[i].ended < 0) pols.push(i);
      if (pols.length) d.links.push({ label: 'Their polities', items: links(w, P, 'polity', pols) });
      d.history = history(w, 'culture', id);
      return d;
    }
    case 'language': {
      const l = L[id];
      if (!l) return null;
      const speakers: number[] = [];
      for (let i = 1; i < P.cultures.length; i++) if (P.cultures[i].language === id && cs.culture[i] > 0) speakers.push(i);
      const focus = speakers.length ? P.cultures[speakers[0]].hearth : P.cultures.find((c, i) => i > 0 && c.language === id)?.hearth ?? -1;
      const d = base(nameAt(L, l.name, t), nameGloss(l.name), l.parent ? 'Language' : 'Proto-language', l.ended < 0, [...languageColor(P, id)] as [number, number, number], focus);
      d.facts.push(['Speakers', n0(cs.language[id])], ['Family', nameAt(L, L[l.proto].name, t)], ['Arose', yr(l.born, since)]);
      if (l.ended >= 0) d.facts.push(['Last spoken', yr(l.ended, since)]);
      d.facts.push(['Sound changes', `${ruleSequence(L, id, t).length} (${l.changes.length} its own)`]);
      if (l.parent) d.links.push({ label: 'Daughter of', items: links(w, P, 'language', [l.parent]) });
      const kids: number[] = [];
      for (let i = 1; i < L.length; i++) if (L[i].parent === id) kids.push(i);
      if (kids.length) d.links.push({ label: 'Daughters', items: links(w, P, 'language', kids) });
      if (speakers.length) d.links.push({ label: 'Spoken by', items: links(w, P, 'culture', speakers.slice(0, 12)) });
      d.language = languageView(w, P, id, cs);
      d.history = history(w, 'language', id);
      return d;
    }
    case 'religion': {
      const r = P.religions[id];
      if (!r) return null;
      const d = base(nameAt(L, r.name, t), nameGloss(r.name), r.parent ? 'Faith (a schism)' : 'Faith', r.ended < 0, entityColor(COLOR_KIND.religion, id), r.hearth);
      d.facts.push(['Followers', n0(cs.religion[id])], ['Founded', yr(r.born, since)]);
      if (r.ended >= 0) d.facts.push(['Died out', yr(r.ended, since)]);
      VALUES.forEach((v, k) => d.facts.push([`Doctrine: ${v}`, pct(r.values[k])]));
      const hs = P.settlement[r.hearth];
      if (hs >= 0) d.links.push({ label: 'First preached in', items: links(w, P, 'settlement', [hs]) });
      d.links.push({ label: 'Founding people', items: links(w, P, 'culture', [r.culture]) });
      if (r.parent) d.links.push({ label: 'Broke from', items: links(w, P, 'religion', [r.parent]) });
      const kids: number[] = [];
      for (let i = 1; i < P.religions.length; i++) if (P.religions[i].parent === id) kids.push(i);
      if (kids.length) d.links.push({ label: 'Schisms', items: links(w, P, 'religion', kids) });
      const pols: number[] = [];
      for (let i = 1; i < P.polities.length; i++) if (P.polities[i].faith === id && P.polities[i].ended < 0) pols.push(i);
      if (pols.length) d.links.push({ label: 'State faith of', items: links(w, P, 'polity', pols) });
      d.history = history(w, 'religion', id);
      return d;
    }
    case 'war': {
      const wr = P.wars[id];
      if (!wr) return null;
      const first = wr.battles.length ? P.battles[wr.battles[0]].cell : P.polities[wr.defender].capital ? P.settlements[P.polities[wr.defender].capital].cell : -1;
      const d = base(nameAt(L, wr.name, t), nameGloss(wr.name), 'War', wr.end < 0, null, first);
      d.facts.push(['Began', yr(wr.start, since)], ['Ended', wr.end >= 0 ? yr(wr.end, since) : 'still fought'], ['Battles', `${wr.battles.length}`]);
      if (wr.outcome) d.facts.push(['Outcome', wr.outcome]);
      for (const b of wr.battles.slice(-8)) {
        const B = P.battles[b];
        d.facts.push([`Battle of ${nameAt(L, B.name, t)}`, `${yr(B.year, since)} · ${nameAt(L, P.polities[B.victor].name, t)} won · ${n0(B.lossA + B.lossD)} dead`]);
      }
      d.links.push({ label: 'Attacker', items: links(w, P, 'polity', [wr.attacker]) }, { label: 'Defender', items: links(w, P, 'polity', [wr.defender]) });
      d.history = history(w, 'war', id);
      return d;
    }
    case 'plague': {
      const pl = P.plagues[id];
      if (!pl) return null;
      const d = base(nameAt(L, pl.name, t), nameGloss(pl.name), 'Plague', pl.end < 0, null, P.settlements[pl.origin].cell);
      d.facts.push(['Broke out', yr(pl.start, since)], ['Killed', `${pct(pl.mortality)} where it struck`], ['Dead', n0(pl.deaths)], ['Places struck', `${pl.hit.length}`]);
      d.links.push({ label: 'Broke out in', items: links(w, P, 'settlement', [pl.origin]) });
      if (pl.hit.length > 1) d.links.push({ label: 'Spread to', items: links(w, P, 'settlement', pl.hit.slice(1, 25)) });
      d.history = history(w, 'plague', id);
      return d;
    }
  }
}

function CONCEPTSAY(concept: number): string {
  const k = Object.keys(CONCEPT).find((x) => CONCEPT[x as Concept] === concept);
  return k ? `a ${k}` : '—';
}

/** A language's family tree (its whole family), words now / in the proto-language / in kin, and its sound changes. */
function languageView(w: World, P: PeoplesState, id: number, cs: Census): LanguageView {
  const L = P.languages, t = w.t;
  const l = L[id];
  const fam: number[] = [];
  for (let i = 1; i < L.length; i++) if (L[i].proto === l.proto) fam.push(i);
  const depth = (i: number): number => {
    let d = 0;
    for (let x = L[i].parent; x; x = L[x].parent) d++;
    return d;
  };
  // the tree in depth-first order (children by id)
  const kids = new Map<number, number[]>();
  for (const i of fam) if (L[i].parent) (kids.get(L[i].parent) ?? kids.set(L[i].parent, []).get(L[i].parent)!).push(i);
  const order: number[] = [];
  const walk = (i: number): void => {
    order.push(i);
    for (const k of kids.get(i) ?? []) walk(k);
  };
  walk(l.proto);
  const tree = order.slice(0, 400).map((i) => ({ id: i, name: nameAt(L, L[i].name, t), parent: L[i].parent, born: L[i].born, ended: L[i].ended, depth: depth(i), speakers: cs.language[i] }));
  // kin: the nearest living relatives (siblings first, then cousins), up to three
  const kin: number[] = [];
  for (const i of fam.filter((i) => i !== id && L[i].ended < 0).sort((a, b) => kinDistance(L, id, a) - kinDistance(L, id, b) || a - b)) {
    if (kin.length >= 3) break;
    kin.push(i);
  }
  const proto = L[l.proto];
  const words = WORDS.map((c) => {
    const k = CONCEPT[c];
    return {
      concept: c,
      now: wordAt(L, id, k, t),
      ipa: ipa(nameWord(L, { lang: id, parts: [k], coined: t }, t)),
      proto: wordAt(L, l.proto, k, proto.born),
      kin: kin.map((i) => ({ lang: nameAt(L, L[i].name, t), form: wordAt(L, i, k, t) })),
    };
  });
  const seq = ruleSequence(L, id, t);
  const changes = seq.slice(-16).reverse().map((ch) => ({ year: ch.year - P.since, name: RULES[ch.rule].name, text: RULES[ch.rule].text, inherited: ch.year < l.born }));
  return {
    tree, words, changes,
    consonants: l.cons.map((i) => PHONEMES[i].ipa).join(' '),
    vowels: l.vow.map((i) => PHONEMES[i].ipa).join(' '),
    order: `${l.headFirst ? 'head first (River-Red)' : 'modifier first (Red-River)'}; stress on the ${['first', 'next-to-last', 'last'][l.stress]} syllable`,
  };
}

function kinDistance(L: PeoplesState['languages'], a: number, b: number): number {
  const up = new Map<number, number>();
  let d = 0;
  for (let x = a; x; x = L[x].parent) up.set(x, d++);
  d = 0;
  for (let x = b; x; x = L[x].parent, d++) if (up.has(x)) return up.get(x)! + d;
  return 99;
}

// ---------------------------------------------------------------- a place
export function cellPeople(w: World, c: number): CellPeople | null {
  const P = w.peoples;
  if (!P || !(P.pop[c] > 0) && P.settlement[c] < 0) return null;
  const t = w.t, L = P.languages;
  const R = w.params.radiusKm;
  const persons = P.pop[c] * w.grid.area[c] * R * R;
  const o = P.owner[c], cu = P.culture[c];
  const s = P.settlement[c];
  const lang = cu ? P.cultures[cu].language : o ? P.cultures[P.polities[o].culture].language : 0;
  const S = s >= 0 ? P.settlements[s] : null;
  const feature = featureAt(w, c);
  const fname = Object.keys(CONCEPT).find((x) => CONCEPT[x as Concept] === feature) ?? '';
  return {
    persons, density: P.pop[c],
    polity: o ? link(w, P, 'polity', o) : null,
    level: o ? LEVELS[P.polities[o].level] : '',
    culture: cu ? link(w, P, 'culture', cu) : null,
    language: lang ? link(w, P, 'language', lang) : null,
    religion: P.religion[c] ? link(w, P, 'religion', P.religion[c]) : null,
    settlement: S ? { ...link(w, P, 'settlement', s)!, pop: S.abandoned < 0 ? S.pop : 0, size: S.abandoned >= 0 ? 'ruin' : SIZE[S.size] ?? 'hamlet' } : null,
    word: lang && fname ? `${fname}: “${wordAt(L, lang, feature, t)}”` : '',
    wars: o ? P.wars.filter((x, i) => i > 0 && x.end < 0 && (x.attacker === o || x.defender === o)).map((x) => link(w, P, 'war', x.id)!).filter(Boolean) : [],
    routes: P.routes.reduce((n, r) => n + (r.path.includes(c) ? 1 : 0), 0),
    era: o ? ERAS[polityEra(P.polities[o])]?.name ?? '' : '',
  };
}
