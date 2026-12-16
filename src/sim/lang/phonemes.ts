// Phonemes (DESIGN.md §3.8): one global table with articulatory features, used by every
// language. Words are arrays of indices into this table; sound changes rewrite them by feature,
// and romanization maps every phoneme to one Latin spelling.

export type Place = 'lab' | 'den' | 'alv' | 'post' | 'pal' | 'vel' | 'uvu' | 'glot';
export type Manner = 'stop' | 'fric' | 'affr' | 'nasal' | 'lat' | 'rhot' | 'glide';

export interface Cons {
  kind: 'C';
  ipa: string;
  roman: string;
  place: Place;
  manner: Manner;
  voiced: boolean;
  /** Typological frequency (share of the world's languages that have it, roughly). */
  freq: number;
}

export interface Vow {
  kind: 'V';
  ipa: string;
  roman: string;
  /** 0 high … 3 low. */
  height: number;
  /** 0 front, 1 central, 2 back. */
  back: number;
  round: boolean;
  freq: number;
}

export type Phoneme = Cons | Vow;

const C = (ipa: string, roman: string, place: Place, manner: Manner, voiced: boolean, freq: number): Cons => ({ kind: 'C', ipa, roman, place, manner, voiced, freq });
const V = (ipa: string, roman: string, height: number, back: number, round: boolean, freq: number): Vow => ({ kind: 'V', ipa, roman, height, back, round, freq });

/** The table. Indices are stable: they are stored in saved languages. Append only. */
export const PHONEMES: readonly Phoneme[] = [
  C('p', 'p', 'lab', 'stop', false, 0.86), // 0
  C('b', 'b', 'lab', 'stop', true, 0.64),
  C('t', 't', 'alv', 'stop', false, 0.95),
  C('d', 'd', 'alv', 'stop', true, 0.65),
  C('k', 'k', 'vel', 'stop', false, 0.9),
  C('g', 'g', 'vel', 'stop', true, 0.56), // 5
  C('q', 'q', 'uvu', 'stop', false, 0.14),
  C('ʔ', "'", 'glot', 'stop', false, 0.48),
  C('f', 'f', 'lab', 'fric', false, 0.43),
  C('v', 'v', 'lab', 'fric', true, 0.28),
  C('θ', 'th', 'den', 'fric', false, 0.07), // 10
  C('ð', 'dh', 'den', 'fric', true, 0.07),
  C('s', 's', 'alv', 'fric', false, 0.83),
  C('z', 'z', 'alv', 'fric', true, 0.3),
  C('ʃ', 'sh', 'post', 'fric', false, 0.46),
  C('ʒ', 'zh', 'post', 'fric', true, 0.16), // 15
  C('x', 'kh', 'vel', 'fric', false, 0.27),
  C('ɣ', 'gh', 'vel', 'fric', true, 0.13),
  C('h', 'h', 'glot', 'fric', false, 0.63),
  C('m', 'm', 'lab', 'nasal', true, 0.94),
  C('n', 'n', 'alv', 'nasal', true, 0.95), // 20
  C('ɲ', 'ny', 'pal', 'nasal', true, 0.34),
  C('ŋ', 'ng', 'vel', 'nasal', true, 0.53),
  C('l', 'l', 'alv', 'lat', true, 0.75),
  C('r', 'r', 'alv', 'rhot', true, 0.75),
  C('w', 'w', 'lab', 'glide', true, 0.76), // 25
  C('j', 'y', 'pal', 'glide', true, 0.84),
  C('ts', 'ts', 'alv', 'affr', false, 0.23),
  C('dz', 'dz', 'alv', 'affr', true, 0.08),
  C('tʃ', 'ch', 'post', 'affr', false, 0.45),
  C('dʒ', 'j', 'post', 'affr', true, 0.27), // 30
  C('ʎ', 'ly', 'pal', 'lat', true, 0.08),
  V('i', 'i', 0, 0, false, 0.92), // 32
  V('e', 'e', 1, 0, false, 0.7),
  V('ɛ', 'è', 2, 0, false, 0.37),
  V('a', 'a', 3, 1, false, 0.95), // 35
  V('ɔ', 'ò', 2, 2, true, 0.36),
  V('o', 'o', 1, 2, true, 0.68),
  V('u', 'u', 0, 2, true, 0.88),
  V('y', 'ü', 0, 0, true, 0.07),
  V('ø', 'ö', 1, 0, true, 0.05), // 40
  V('ɨ', 'ï', 0, 1, false, 0.1),
  V('ə', 'ë', 1.5, 1, false, 0.2),
  V('æ', 'ä', 2.5, 0, false, 0.08),
];

/** Plain romanization (no diacritics): è → e, ò → o, ü → u, ö → o, ï → i, ë → e, ä → a. */
const PLAIN: Record<string, string> = { è: 'e', ò: 'o', ü: 'u', ö: 'o', ï: 'i', ë: 'e', ä: 'a' };

export const P = Object.fromEntries(PHONEMES.map((p, i) => [p.ipa, i])) as Record<string, number>;
export const NP = PHONEMES.length;
const GLOTTAL = 7;

export function isVowel(i: number): boolean {
  return PHONEMES[i]?.kind === 'V';
}
export function cons(i: number | undefined): Cons | null {
  const p = i === undefined ? undefined : PHONEMES[i];
  return p && p.kind === 'C' ? p : null;
}
export function vow(i: number | undefined): Vow | null {
  const p = i === undefined ? undefined : PHONEMES[i];
  return p && p.kind === 'V' ? p : null;
}
/** Front vowels (palatalization triggers). */
export function isFront(i: number): boolean {
  const v = vow(i);
  return !!v && v.back === 0;
}

/** Finds the phoneme with these consonant features, or −1. */
export function findCons(place: Place, manner: Manner, voiced: boolean): number {
  for (let i = 0; i < NP; i++) {
    const p = PHONEMES[i];
    if (p.kind === 'C' && p.place === place && p.manner === manner && p.voiced === voiced) return i;
  }
  return -1;
}

/** Romanized spelling of a word, with or without diacritics. Long clusters stay readable. */
export function romanize(word: readonly number[], diacritics = false): string {
  let s = '';
  for (let k = 0; k < word.length; k++) {
    const i = word[k];
    // the glottal stop is written only inside a word
    if (i === GLOTTAL && (k === 0 || k === word.length - 1)) continue;
    const r = PHONEMES[i].roman;
    s += diacritics ? r : (PLAIN[r] ?? r);
  }
  return s;
}

export function ipa(word: readonly number[]): string {
  return word.map((i) => PHONEMES[i].ipa).join('');
}

export function capitalize(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}
