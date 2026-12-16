// The peoples state (DESIGN.md §2.3 "Peoples", §2.4, §3.7): per-cell population, owner, culture
// and settlement, plus append-only entity tables (cultures, languages, polities, settlements,
// wars, battles). Ids are per-kind serials from 1, never reused; an entity ends with a date
// instead of being deleted, so every link in the event log stays valid (§2.6 item 1).

import { hash32 } from '../rng.ts';
import type { Language, NameRef } from '../lang/language.ts';

/** Culture values (0..1) that weight decisions (§4 UtilityAgent) and drift when a culture splits. */
export const VALUES = ['militarism', 'curiosity', 'tradition', 'piety', 'mercantilism', 'xenophobia', 'harmony', 'hierarchy'] as const;
export type ValueName = (typeof VALUES)[number];

export interface Culture {
  id: number;
  /** The species whose people this is. */
  species: number;
  language: number;
  parent: number;
  born: number;
  ended: number;
  /** Where it began (a cell). */
  hearth: number;
  values: number[];
  name: NameRef;
  /** When this culture's group became cut off from its parent's speakers (language fork after 400 years), or −1. */
  apartSince: number;
}

export const LEVELS = ['band', 'tribe', 'chiefdom', 'kingdom', 'nation', 'empire'] as const;
export type Level = 0 | 1 | 2 | 3 | 4 | 5;
export const LEVEL = { band: 0, tribe: 1, chiefdom: 2, kingdom: 3, nation: 4, empire: 5 } as const;

export interface TechRecord {
  tech: number;
  year: number;
  method: 'initial' | 'invented' | 'traded' | 'conquered' | 'gifted' | 'rediscovered' | 'lost';
  source?: number;
}

export interface Polity {
  id: number;
  name: NameRef;
  level: Level;
  culture: number;
  /** Capital settlement id, or 0. */
  capital: number;
  born: number;
  ended: number;
  /** The polity it split from (fission, secession, collapse), or 0. */
  parent: number;
  tech: Uint32Array;
  techLog: TechRecord[];
  /** Research target (tech index) or −1, and progress toward it. */
  target: number;
  progress: number;
  treasury: number;
  army: number;
  stability: number;
  exhaustion: number;
  /** Kingdoms this polity has conquered (empire rule). */
  conquests: number;
  /** Year the stability first fell below the collapse line, or −1. */
  lowSince: number;
  /** Year it reached its current level. */
  levelSince: number;
  /** Year since which the conditions for its level have failed, or −1 (it drops a level after 50). */
  failSince: number;
  /** Next year it looks at founding a settlement, choosing research, or war. */
  nextSettle: number;
  nextWar: number;
  /** Year of its last rebellion (a province broke away), or −1. */
  revoltAt: number;
}

export const SIZE = ['village', 'town', 'city', 'metropolis'] as const;
/** Size-class thresholds (persons), §3.7. */
export const SIZE_MIN = [100, 2000, 10000, 1000000] as const;

export interface Settlement {
  id: number;
  cell: number;
  name: NameRef;
  founded: number;
  abandoned: number;
  polity: number;
  /** The culture that founded it (a ruin's true builders). */
  builders: number;
  pop: number;
  /** −1 below a village, else an index into SIZE. */
  size: number;
  /** Year it fell below 50 people, or −1 (abandoned after 30 years). */
  lowSince: number;
}

export interface War {
  id: number;
  name: NameRef;
  attacker: number;
  defender: number;
  start: number;
  end: number;
  battles: number[];
  exA: number;
  exD: number;
  outcome: string;
}

export interface Battle {
  id: number;
  war: number;
  year: number;
  cell: number;
  name: NameRef;
  attacker: number;
  defender: number;
  strengthA: number;
  strengthD: number;
  lossA: number;
  lossD: number;
  victor: number;
}

export interface PeoplesState {
  /** Persons per km² (f32). */
  pop: Float32Array;
  /** Polity id, 0 none. */
  owner: Uint16Array;
  /** Culture id, 0 none. */
  culture: Uint16Array;
  /** Settlement id, or −1. */
  settlement: Int32Array;
  cultures: Culture[];
  languages: Language[];
  polities: Polity[];
  settlements: Settlement[];
  wars: War[];
  battles: Battle[];
  /** Year the first people appeared. */
  since: number;
  ticks: number;
  /** Next slow tick (life, climate, disasters) and tectonic tick, in years. */
  nextSlow: number;
  nextTect: number;
  /** Decision sequence (the broker's next seq). */
  decisionSeq: number;
  /** Event seq up to which disasters have shaken the states' stability. */
  eventsSeen: number;
}

/** Slot 0 of every table is unused (id 0 means none). */
export function createPeoples(N: number, year: number): PeoplesState {
  return {
    pop: new Float32Array(N),
    owner: new Uint16Array(N),
    culture: new Uint16Array(N),
    settlement: new Int32Array(N).fill(-1),
    cultures: [null as unknown as Culture],
    languages: [null as unknown as Language],
    polities: [null as unknown as Polity],
    settlements: [null as unknown as Settlement],
    wars: [null as unknown as War],
    battles: [null as unknown as Battle],
    since: year,
    ticks: 0,
    nextSlow: year + 100,
    nextTect: Math.ceil((year + 1) / 1e6) * 1e6,
    decisionSeq: 0,
    eventsSeen: 0,
  };
}

/** A display colour for an entity (RGB 0..1), stable from its kind and id, kept clear of the sea's blues. */
export function entityColor(kind: number, id: number): [number, number, number] {
  const h = hash32(kind, id, 0x636f6c);
  let hue = (h % 360) / 360;
  // keep away from sea blue (190°–230°)
  if (hue > 0.53 && hue < 0.64) hue = (hue + 0.18) % 1;
  const s = 0.45 + ((h >>> 9) % 30) / 100;
  const v = 0.7 + ((h >>> 17) % 25) / 100;
  const i = Math.floor(hue * 6), f = hue * 6 - i;
  const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const rgb: [number, number, number][] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]];
  return rgb[i % 6];
}

export function levelName(l: number): string {
  return LEVELS[l] ?? '?';
}

/** Living polities, ascending id. */
export function livePolities(P: PeoplesState): Polity[] {
  const out: Polity[] = [];
  for (let i = 1; i < P.polities.length; i++) if (P.polities[i].ended < 0) out.push(P.polities[i]);
  return out;
}
