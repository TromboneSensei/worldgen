// Species names (DESIGN.md §3.6 "Names"): Latin-style binomials in the world's scholar
// language, a fixed language generated from the seed that the encyclopedia narrator uses before
// any people exist. Each concept (sea, red, hunter, …) has one root in that language, so related
// species share recognisable parts: a genus name is a body-form root plus a lineage root, and the
// epithet describes the species (colour, size, climate, habitat). Pure functions of the seed and
// the species' traits at birth, so names are stable and identical everywhere.

import { hash32, streamKey, type WorldSeed } from '../rng.ts';
import { KINGDOM, REALM, TROPH, PLANS, type SpeciesTable } from './species.ts';

const CONS_ALL = ['p', 't', 'k', 'b', 'd', 'g', 'm', 'n', 's', 'l', 'r', 'v', 'f', 'h', 'z', 'th', 'ph', 'ch', 'x', 'c', 'qu', 'sc'];
const VOW_ALL = ['a', 'e', 'i', 'o', 'u', 'ae', 'y', 'au', 'eu'];
const CODA_ALL = ['n', 's', 'r', 'l', 'x', 'm', 'th', 'nt', 'st'];

export interface Phonology {
  cons: string[];
  vow: string[];
  coda: string[];
  codaP: number;
}

export function scholarPhonology(seed: WorldSeed): Phonology {
  const key = streamKey(seed, 'name.scholar');
  const pick = (list: string[], n: number, salt: number) => {
    const idx = list.map((_, i) => i).sort((a, b) => hash32(key, salt, a) - hash32(key, salt, b));
    return idx.slice(0, n).sort((a, b) => a - b).map((i) => list[i]);
  };
  const nc = 10 + (hash32(key, 1) % 8);
  const nv = 4 + (hash32(key, 2) % 3);
  // a, e, i, o are always present so the language stays readable
  const vow = ['a', 'e', 'i', 'o', ...pick(VOW_ALL.slice(4), nv - 4, 3)];
  return { cons: pick(CONS_ALL, nc, 4), vow, coda: pick(CODA_ALL, 3 + (hash32(key, 5) % 3), 6), codaP: 0.2 + (hash32(key, 7) % 30) / 100 };
}

/** A root of 1–2 syllables for a concept id in this language. */
export function root(ph: Phonology, key: number, concept: number): string {
  const h = (i: number) => hash32(key, concept, i);
  const syl = 1 + (h(0) % 3 === 0 ? 1 : 0) + (concept >= 1000 ? 1 : 0);
  let s = '';
  for (let i = 0; i < syl; i++) {
    s += ph.cons[h(1 + i * 4) % ph.cons.length];
    s += ph.vow[h(2 + i * 4) % ph.vow.length];
    if (i === syl - 1 && (h(3 + i * 4) % 100) / 100 < ph.codaP) s += ph.coda[h(4 + i * 4) % ph.coda.length];
  }
  return s;
}

/** Concepts with their English gloss. Ids are stable (they key the roots). */
export const CONCEPTS = [
  'mat', 'thread', 'sphere', 'whip', 'blob', 'crystal', // 0-5 microbe plans
  'frond', 'moss', 'fern', 'tree', 'grass', 'fleshleaf', 'vine', 'bladder', // 6-13 plant plans
  'web', 'puff', 'shelf', 'cup', 'glow', // 14-18 fungus plans
  'star', 'worm', 'shell', 'beast', 'tentacle', 'float', 'armour', 'many-leg', // 19-26 animal plans
  'eater', 'grazer', 'forager', 'hunter', 'tyrant', 'rotter', 'maker', // 27-33 roles
  'sea', 'river', 'land', 'sky', // 34-37 realms
  'giant', 'great', 'small', 'tiny', // 38-41 size
  'ice', 'cold', 'warm', 'fire', 'dry', 'rain', // 42-47 climate
  'red', 'gold', 'green', 'blue', 'violet', 'black', 'pale', // 48-54 colour
  'arcane', 'wise', 'herd', 'swift', 'old', 'strange', 'hand', // 55-61 other
] as const;
const C = Object.fromEntries(CONCEPTS.map((c, i) => [c, i])) as Record<(typeof CONCEPTS)[number], number>;
const PLAN_CONCEPT: readonly (readonly number[])[] = [
  [C.mat, C.thread, C.sphere, C.whip, C.blob, C.crystal],
  [C.frond, C.moss, C.fern, C.tree, C.grass, C.fleshleaf, C.vine, C.bladder],
  [C.web, C.puff, C.shelf, C.cup, C.glow],
  [C.star, C.worm, C.shell, C.beast, C.tentacle, C.float, C.armour, C['many-leg']],
];
const GENUS_SUFFIX: readonly (readonly string[])[] = [
  ['coccus', 'bacter', 'monas', 'ella', 'ota'],
  ['ia', 'phyton', 'anthus', 'phyllum', 'opsis'],
  ['myces', 'ora', 'ella', 'spora'],
  ['us', 'odon', 'ops', 'ix', 'urus', 'aster', 'ida', 'on'],
];
const EPITHET_SUFFIX = ['us', 'is', 'ensis', 'ica', 'oides', 'alis', 'atus'];

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Smooth vowel clashes where roots meet suffixes (…a + us → …us). */
function join(a: string, b: string): string {
  const v = /[aeiouy]$/;
  if (v.test(a) && /^[aeiouy]/.test(b)) return a.slice(0, -1) + b;
  return a + b;
}

/** Colour concept of a pigment hue/sat/val. */
function colourConcept(hue: number, sat: number, val: number): number {
  if (val < 0.25) return C.black;
  if (sat < 0.2) return C.pale;
  const h = ((hue % 360) + 360) % 360;
  if (h < 25 || h >= 330) return C.red;
  if (h < 70) return C.gold;
  if (h < 165) return C.green;
  if (h < 255) return C.blue;
  return C.violet;
}

/** The concept a species' epithet describes, chosen from its most distinctive trait. */
function epithetConcept(t: SpeciesTable, s: number, h: number): number {
  const opts: number[] = [];
  const M = t.logM[s];
  if (t.kingdom[s] === KINGDOM.animal || t.kingdom[s] === KINGDOM.plant) {
    if (M > 3) opts.push(C.giant);
    else if (M > 1.5) opts.push(C.great);
    else if (M < -3) opts.push(C.tiny);
    else if (M < -1) opts.push(C.small);
  }
  if (t.Topt[s] < -5) opts.push(C.ice);
  else if (t.Topt[s] < 8) opts.push(C.cold);
  else if (t.Topt[s] > 45) opts.push(C.fire);
  else if (t.Topt[s] > 24) opts.push(C.warm);
  if (t.realm[s] === REALM.land || t.realm[s] === REALM.air) {
    if (t.Popt[s] < 2.4) opts.push(C.dry);
    else if (t.Popt[s] > 3.3) opts.push(C.rain);
  }
  opts.push([C.sea, C.river, C.land, C.sky][t.realm[s]]);
  if (t.kingdom[s] === KINGDOM.plant || t.kingdom[s] === KINGDOM.microbe || t.troph[s] === TROPH.producer) opts.push(colourConcept(t.hue[s], t.sat[s], t.val[s]));
  if (t.magic[s] > 0.4) opts.push(C.arcane);
  if (t.social[s] > 0.6 && t.kingdom[s] === KINGDOM.animal) opts.push(C.herd);
  if (t.disp[s] > 2) opts.push(C.swift);
  if (t.manip[s]) opts.push(C.hand);
  if (t.odd[s] > 0.6) opts.push(C.strange);
  return opts[h % opts.length];
}

function roleConcept(t: SpeciesTable, s: number): number {
  switch (t.troph[s]) {
    case TROPH.producer:
      return C.maker;
    case TROPH.decomposer:
      return C.rotter;
    case TROPH.herbivore:
      return C.grazer;
    case TROPH.omnivore:
      return C.forager;
    case TROPH.carnivore:
      return C.hunter;
    default:
      return C.tyrant;
  }
}

/** A new genus name for species s (the genus founder). Returns [name, gloss]. */
export function genusName(seed: WorldSeed, ph: Phonology, t: SpeciesTable, s: number, attempt = 0): [string, string] {
  const key = streamKey(seed, 'name.scholar');
  const k = t.kingdom[s];
  const plan = PLAN_CONCEPT[k][t.plan[s] % PLAN_CONCEPT[k].length];
  const h = hash32(key, 0x9e37, s);
  // half the genera are named for the body form, half for the way of life
  const first = h % 2 === 0 ? plan : roleConcept(t, s);
  const nonce = root(ph, key, 1000 + ((t.nameSeed[s] + attempt * 977) % 4093));
  const suf = GENUS_SUFFIX[k][(h >>> 3) % GENUS_SUFFIX[k].length];
  const name = cap(join(root(ph, key, first) + nonce, suf));
  return [name, CONCEPTS[first]];
}

/** The species epithet and its gloss. */
export function epithet(seed: WorldSeed, ph: Phonology, t: SpeciesTable, s: number, attempt = 0): [string, string] {
  const key = streamKey(seed, 'name.scholar');
  const h0 = hash32(key, 0x51ed, s, t.nameSeed[s]);
  const c = epithetConcept(t, s, h0);
  const h = attempt === 0 ? h0 : hash32(key, 0x51ed + attempt, s, t.nameSeed[s]);
  const suf = EPITHET_SUFFIX[(h >>> 5) % EPITHET_SUFFIX.length];
  // a taken name keeps its meaning and gains a coined syllable or two (…the second swift one)
  const stem = attempt === 0 ? root(ph, key, c) : root(ph, key, c) + root(ph, key, 5000 + (h % 2039));
  return [join(stem, suf), CONCEPTS[c]];
}

/** English description of a species' body plan. */
export function planName(t: SpeciesTable, s: number): string {
  const list = PLANS[t.kingdom[s]];
  return list[t.plan[s] % list.length];
}
