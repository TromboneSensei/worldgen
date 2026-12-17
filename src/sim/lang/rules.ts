// The sound-change catalogue (DESIGN.md §3.8): about 55 realistic rules. Each rewrites a word (an
// array of phoneme indices) and is pure, so a name's form at any year is its proto-form passed
// through the rules dated up to then. `pairs` lists the phoneme mappings a rule makes, so a rule
// that would undo a recent one (a > b, then b > a) can be refused.

import { P, PHONEMES, findCons, isFront, isVowel, vow, cons, type Place } from './phonemes.ts';

export type Stress = 0 | 1 | 2; // 0 first syllable, 1 penultimate, 2 last

export interface SoundRule {
  id: number;
  name: string;
  /** A one-line description for the language record ("p, t, k became f, θ, x between vowels"). */
  text: string;
  apply(w: readonly number[], stress: Stress): number[];
  pairs: [number, number][];
  /** Relative chance of being drawn. */
  weight: number;
}

const V = (i: number | undefined): boolean => i !== undefined && isVowel(i);
const Cn = (i: number | undefined): boolean => i !== undefined && !isVowel(i);

/** Index of the stressed vowel. */
export function stressedVowel(w: readonly number[], stress: Stress): number {
  const vs: number[] = [];
  for (let i = 0; i < w.length; i++) if (isVowel(w[i])) vs.push(i);
  if (!vs.length) return -1;
  if (stress === 0) return vs[0];
  if (stress === 2) return vs[vs.length - 1];
  return vs[Math.max(0, vs.length - 2)];
}

/** A simple substitution x > y in every context where `ctx` holds. */
function subst(map: [string, string][], ctx: (w: readonly number[], i: number) => boolean = () => true) {
  const m = new Map(map.map(([a, b]) => [P[a], P[b]]));
  return (w: readonly number[]): number[] => {
    const out = w.slice();
    for (let i = 0; i < w.length; i++) {
      const to = m.get(w[i]);
      if (to !== undefined && ctx(w, i)) out[i] = to;
    }
    return out;
  };
}
function pairsOf(map: [string, string][]): [number, number][] {
  return map.map(([a, b]) => [P[a], P[b]]);
}

const intervocalic = (w: readonly number[], i: number) => V(w[i - 1]) && V(w[i + 1]);
const beforeFront = (w: readonly number[], i: number) => w[i + 1] !== undefined && isFront(w[i + 1]);
const final = (w: readonly number[], i: number) => i === w.length - 1;
const initial = (_w: readonly number[], i: number) => i === 0;

const isGlide = (i: number | undefined): boolean => i === P.j || i === P.w;

/**
 * Phonotactic repair after every sound change (session 5): a sound never doubles, glides do not
 * pile up (yy, ww, iy, uw), no more than two consonants or two vowels stand together, and a
 * syllable said three times running is said twice (haplology). Without it, ten thousand years of
 * changes leave names like "Teshvvvvo" and "Tavagevevevevo". Pure; a word left with no vowel is
 * returned unchanged.
 */
export function tidy(w: readonly number[]): number[] {
  const a: number[] = [];
  for (const p of w) {
    const q = a[a.length - 1];
    if (q === p) continue;
    if (isGlide(p) && (isGlide(q) || (p === P.j && (q === P.i || q === P.e)) || (p === P.w && (q === P.u || q === P.o)))) continue;
    // a third consonant (or vowel) in a row: drop the one in the middle
    if (a.length >= 2 && Cn(p) && Cn(q) && Cn(a[a.length - 2])) a.pop();
    else if (a.length >= 2 && V(p) && V(q) && V(a[a.length - 2])) continue;
    a.push(p);
  }
  // haplology: …XYXYXY… → …XYXY…
  for (let i = 0; i + 5 < a.length; i++) {
    if (a[i] === a[i + 2] && a[i] === a[i + 4] && a[i + 1] === a[i + 3] && a[i + 1] === a[i + 5]) {
      a.splice(i + 4, 2);
      i--;
    }
  }
  return a.some(isVowel) ? a : w.slice();
}

function rule(id: number, name: string, text: string, map: [string, string][], ctx?: (w: readonly number[], i: number) => boolean, weight = 1): SoundRule {
  const f = subst(map, ctx);
  return { id, name, text, apply: (w) => tidy(f(w)), pairs: pairsOf(map), weight };
}

function custom(id: number, name: string, text: string, apply: (w: readonly number[], s: Stress) => number[], pairs: [number, number][] = [], weight = 1): SoundRule {
  return { id, name, text, apply: (w, st) => tidy(apply(w, st)), pairs, weight };
}

/** Drop phonemes at positions where `drop` is true, keeping at least `min` segments. */
function dropWhere(w: readonly number[], drop: (i: number) => boolean, min = 2): number[] {
  const out: number[] = [];
  for (let i = 0; i < w.length; i++) if (!drop(i)) out.push(w[i]);
  return out.length >= min ? out : w.slice();
}

const NASAL_AT: Partial<Record<Place, number>> = { lab: P.m, alv: P.n, den: P.n, post: P.n, pal: P['ɲ'], vel: P['ŋ'], uvu: P['ŋ'] };

export const RULES: readonly SoundRule[] = [
  rule(0, 'lenition', 'p, t, k became f, θ, x between vowels', [['p', 'f'], ['t', 'θ'], ['k', 'x']], intervocalic, 1.4),
  rule(1, 'voiced lenition', 'b, d, g became v, ð, ɣ between vowels', [['b', 'v'], ['d', 'ð'], ['g', 'ɣ']], intervocalic, 1.2),
  rule(2, 'debuccalization', 'x became h', [['x', 'h']], undefined, 0.8),
  custom(3, 'h-loss', 'h was lost', (w) => dropWhere(w, (i) => w[i] === P.h), [], 0.8),
  rule(4, 'intervocalic voicing', 'p, t, k became b, d, g between vowels', [['p', 'b'], ['t', 'd'], ['k', 'g'], ['s', 'z']], intervocalic, 1.4),
  rule(5, 'final devoicing', 'b, d, g, z became p, t, k, s at the end of a word', [['b', 'p'], ['d', 't'], ['g', 'k'], ['z', 's'], ['v', 'f']], final),
  rule(6, 'palatalization', 'k became tʃ before front vowels', [['k', 'tʃ']], beforeFront, 1.3),
  rule(7, 'voiced palatalization', 'g became dʒ before front vowels', [['g', 'dʒ']], beforeFront),
  rule(8, 'assibilation', 't became ts before i', [['t', 'ts']], (w, i) => w[i + 1] === P.i),
  rule(9, 's-palatalization', 's became ʃ before i', [['s', 'ʃ']], (w, i) => w[i + 1] === P.i || w[i + 1] === P.j),
  custom(10, 'final consonant loss', 'consonants at the end of words were lost', (w) => dropWhere(w, (i) => i === w.length - 1 && !isVowel(w[i])), [], 1.1),
  custom(11, 'apocope', 'unstressed final vowels were lost', (w, s) => {
    const sv = stressedVowel(w, s);
    return dropWhere(w, (i) => i === w.length - 1 && isVowel(w[i]) && i !== sv && w.length > 3);
  }, [], 0.9),
  custom(12, 'vowel reduction', 'unstressed vowels became ə', (w, s) => {
    const sv = stressedVowel(w, s);
    return w.map((p, i) => (isVowel(p) && i !== sv && i > 0 && p !== P['ə'] ? P['ə'] : p));
  }, [], 0.9),
  custom(13, 'syncope', 'ə was lost between single consonants', (w) => dropWhere(w, (i) => w[i] === P['ə'] && i > 1 && Cn(w[i - 1]) && Cn(w[i + 1]) && !Cn(w[i - 2]) && !Cn(w[i + 2]), 3)),
  custom(14, 'cluster simplification', 'the first of two consonants was lost', (w) => dropWhere(w, (i) => Cn(w[i]) && Cn(w[i + 1]) && i > 0), [], 1.1),
  custom(15, 'voicing assimilation', 'a consonant took the voicing of the next', (w) => w.map((p, i) => {
    const a = cons(p), b = cons(w[i + 1]);
    if (!a || !b || a.voiced === b.voiced || a.manner === 'nasal' || b.manner === 'nasal' || a.manner === 'lat' || a.manner === 'rhot' || a.manner === 'glide') return p;
    const q = findCons(a.place, a.manner, b.voiced);
    return q >= 0 ? q : p;
  })),
  custom(16, 'nasal assimilation', 'n became m before p, b and ŋ before k, g', (w) => w.map((p, i) => {
    const b = cons(w[i + 1]);
    if (p !== P.n || !b || b.manner !== 'stop') return p;
    return NASAL_AT[b.place] ?? p;
  }), [[P.n, P.m], [P.n, P['ŋ']]], 1.1),
  rule(17, 'vowel raising', 'e, o became i, u', [['e', 'i'], ['o', 'u']]),
  rule(18, 'vowel lowering', 'i, u became e, o', [['i', 'e'], ['u', 'o']], undefined, 0.8),
  rule(19, 'a-fronting', 'a became æ', [['a', 'æ']], undefined, 0.6),
  custom(20, 'umlaut', 'u, o, a were fronted before an i in the next syllable', (w) => {
    const map = new Map([[P.u, P.y], [P.o, P['ø']], [P.a, P.e]]);
    return w.map((p, i) => {
      if (!map.has(p)) return p;
      for (let j = i + 1; j < w.length; j++) {
        if (isVowel(w[j])) return w[j] === P.i || w[j] === P.j ? (map.get(p) as number) : p;
      }
      return p;
    });
  }, [[P.u, P.y], [P.o, P['ø']], [P.a, P.e]]),
  rule(21, 'unrounding', 'ü, ö became i, e', [['y', 'i'], ['ø', 'e']]),
  rule(22, 'merger of e and ɛ', 'ɛ and e fell together', [['ɛ', 'e'], ['ɔ', 'o']]),
  rule(23, 'rhotacism', 's, z became r between vowels', [['s', 'r'], ['z', 'r']], intervocalic, 0.8),
  rule(24, 'l to r', 'l became r', [['l', 'r']], undefined, 0.5),
  rule(25, 'r to l', 'r became l', [['r', 'l']], undefined, 0.5),
  custom(26, 'metathesis', 'r and l swapped places with a following vowel', (w) => {
    const out = w.slice();
    for (let i = 1; i + 1 < out.length; i++) {
      if ((out[i] === P.r || out[i] === P.l) && V(out[i + 1]) && Cn(out[i - 1])) {
        [out[i], out[i + 1]] = [out[i + 1], out[i]];
        i++;
      }
    }
    return out;
  }, [], 0.3),
  custom(27, 'prothesis', 'an e- was added before initial s and a consonant', (w) => (w[0] === P.s && Cn(w[1]) ? [P.e, ...w] : w.slice()), [], 0.5),
  custom(28, 'epenthesis', 'a vowel broke up clusters of three consonants', (w) => {
    const out: number[] = [];
    for (let i = 0; i < w.length; i++) {
      out.push(w[i]);
      if (Cn(w[i]) && Cn(w[i + 1]) && Cn(w[i + 2])) out.push(P['ə']);
    }
    return out;
  }, [], 0.6),
  rule(29, 'w to v', 'w became v', [['w', 'v']], undefined, 0.7),
  custom(30, 'j-loss', 'y was lost at the start of words', (w) => (w[0] === P.j && w.length > 2 ? w.slice(1) : w.slice()), [], 0.5),
  rule(31, 'θ-fortition', 'θ became t', [['θ', 't'], ['ð', 'd']], undefined, 0.7),
  rule(32, 'θ to f', 'θ became f', [['θ', 'f']], undefined, 0.4),
  custom(33, 'degemination', 'double consonants became single', (w) => dropWhere(w, (i) => Cn(w[i]) && w[i] === w[i + 1])),
  custom(34, 'hiatus loss', 'the first of two vowels together was lost', (w) => dropWhere(w, (i) => V(w[i]) && V(w[i + 1]))),
  custom(35, 'initial h-loss', 'h was lost at the start of words', (w) => (w[0] === P.h && w.length > 2 ? w.slice(1) : w.slice()), [], 0.6),
  rule(36, 'ŋ to n', 'ŋ became n', [['ŋ', 'n'], ['ɲ', 'n']], undefined, 0.6),
  rule(37, 'q to k', 'q became k', [['q', 'k']], undefined, 0.6),
  custom(38, 'glottal loss', 'the glottal stop was lost', (w) => dropWhere(w, (i) => w[i] === P['ʔ'])),
  rule(39, 's-debuccalization', 's became h at the start of words', [['s', 'h']], initial, 0.5),
  rule(40, 'deaffrication', 'tʃ, ts became ʃ, s', [['tʃ', 'ʃ'], ['ts', 's'], ['dʒ', 'ʒ'], ['dz', 'z']], undefined, 0.7),
  custom(41, 'vowel chain shift', 'a, e, i shifted up: a > e, e > i, i > ai', (w) => {
    const out: number[] = [];
    for (const p of w) {
      if (p === P.a) out.push(P.e);
      else if (p === P.e) out.push(P.i);
      else if (p === P.i) out.push(P.a, P.j);
      else out.push(p);
    }
    return out;
  }, [[P.a, P.e], [P.e, P.i]], 0.5),
  custom(42, 'final -s loss', 's was lost at the end of words', (w) => dropWhere(w, (i) => i === w.length - 1 && w[i] === P.s), [], 0.6),
  rule(43, 'f to h', 'f became h at the start of words', [['f', 'h']], initial, 0.4),
  // Changes that make or restore contrasts (session 5): without them a language that has drifted
  // for ten thousand years has merged and lost so much that most rules no longer touch it, and its
  // names stop changing. These are as common in real histories as the losses above.
  rule(44, 'fortition', 'v, ð, ɣ became b, d, g at the start of words', [['v', 'b'], ['ð', 'd'], ['ɣ', 'g']], initial, 0.9),
  rule(45, 'x to k', 'x became k', [['x', 'k']], undefined, 0.5),
  custom(46, 'paragoge', 'an -e was added after a final consonant', (w) => (Cn(w[w.length - 1]) ? [...w, P.e] : w.slice()), [], 0.7),
  custom(47, 'vowel breaking', 'stressed e, o became ie, uo', (w, s) => {
    const sv = stressedVowel(w, s);
    if (sv < 0 || (w[sv] !== P.e && w[sv] !== P.o) || V(w[sv - 1])) return w.slice();
    return [...w.slice(0, sv), w[sv] === P.e ? P.j : P.w, ...w.slice(sv)];
  }, [], 0.8),
  custom(48, 'monophthongization', 'ai, au became e, o', (w) => {
    const out: number[] = [];
    for (let i = 0; i < w.length; i++) {
      if (w[i] === P.a && (w[i + 1] === P.j || w[i + 1] === P.i) && !V(w[i + 2])) (out.push(P.e), i++);
      else if (w[i] === P.a && (w[i + 1] === P.w || w[i + 1] === P.u) && !V(w[i + 2])) (out.push(P.o), i++);
      else out.push(w[i]);
    }
    return out;
  }, [], 0.6),
  custom(49, 'glide insertion', 'y or w came between two vowels', (w) => {
    const out: number[] = [];
    for (let i = 0; i < w.length; i++) {
      out.push(w[i]);
      if (V(w[i]) && V(w[i + 1]) && w[i] !== w[i + 1]) out.push(isFront(w[i]) ? P.j : P.w);
    }
    return out;
  }, [], 0.7),
  rule(50, 'uvular backing', 'k became q before a, o, u', [['k', 'q']], (w, i) => w[i + 1] === P.a || w[i + 1] === P.o || w[i + 1] === P.u, 0.4),
  rule(51, 'schwa to a', 'ə became a', [['ə', 'a']], undefined, 0.7),
  rule(52, 'a-backing', 'æ became a', [['æ', 'a']], undefined, 0.5),
  rule(53, 'h-fortition', 'h became k at the start of words', [['h', 'k']], initial, 0.4),
  custom(54, 'pre-nasal stops', 'm, n gained a stop before a vowel: mb, nd', (w) => {
    const out: number[] = [];
    for (let i = 0; i < w.length; i++) {
      out.push(w[i]);
      if (i > 0 && V(w[i - 1]) && V(w[i + 1]) && (w[i] === P.m || w[i] === P.n)) out.push(w[i] === P.m ? P.b : P.d);
    }
    return out;
  }, [], 0.5),
];

/** Phonemes still in use in a set of words (for the language record's sound inventory). */
export function inventory(words: readonly (readonly number[])[]): number[] {
  const seen = new Set<number>();
  for (const w of words) for (const p of w) seen.add(p);
  return [...seen].sort((a, b) => a - b);
}

/** True if rule b would undo a mapping rule a made (x > y, then y > x). */
export function undoes(a: SoundRule, b: SoundRule): boolean {
  for (const [x, y] of a.pairs) for (const [u, v] of b.pairs) if (u === y && v === x) return true;
  return false;
}

/** Sanity: every vowel phoneme has features (used by tests). */
export function vowelCount(w: readonly number[]): number {
  let n = 0;
  for (const p of w) if (vow(p)) n++;
  return n;
}

export { PHONEMES };
