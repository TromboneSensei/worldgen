// Languages (DESIGN.md §3.8). A language family starts from a proto-language: a sound inventory
// drawn by typological frequency, syllable templates, a stress rule, word order for compounds and
// a root for every core concept, all pure functions of the family's key. Each language then draws
// a new sound change every 80–250 years from the catalogue (rules.ts). A daughter language copies
// its parent's history up to its birth and drifts on its own after, so related languages share
// recognisable cognates. Names are etymons (NameRef: concept parts, never strings); the form of a
// name at year y is its proto-form passed through every rule dated ≤ y along the ancestry.

import { dlog } from '../dmath.ts';
import { hash32, hashFloat } from '../rng.ts';
import { AFFIX, CONCEPTS, NCONCEPTS, gloss } from './concepts.ts';
import { NP, P, PHONEMES, capitalize, isVowel, romanize } from './phonemes.ts';
import { RULES, tidy, undoes, type Stress } from './rules.ts';

export interface SoundChange {
  year: number;
  rule: number;
}

/**
 * Lexical renewal: from `year` the core word for `concept` is a compound of the old root and the
 * root of `add` ("eye" → "eye-ball"). Languages renew words that sound changes have made
 * homophones, as Chinese turned to two-syllable words after its mergers. Place names keep the old
 * root (names fossilize); renewal changes the everyday word and the homophone count.
 */
export interface Renewal {
  year: number;
  concept: number;
  add: number;
}

export interface Language {
  id: number;
  /** Parent language id, 0 for a proto-language. */
  parent: number;
  born: number;
  /** The family's proto-language id (its own id for a proto-language). */
  proto: number;
  /** The family key: roots and affixes are hashed from it. */
  key: number;
  cons: number[];
  vow: number[];
  /** Syllable templates in use (indices into TEMPLATES), and the share of closed syllables. */
  templates: number[];
  stress: Stress;
  /** Compound order: head first (River-Red) or modifier first (Red-River). */
  headFirst: boolean;
  /** Own sound changes, after `born`, in date order. */
  changes: SoundChange[];
  /** Own lexical renewals, after `born`, in date order. */
  renew: Renewal[];
  nextChange: number;
  epoch: number;
  /** Year the last speakers were gone, or −1. */
  ended: number;
  /** A display name for the language (its speakers' word for "people", coined at birth). */
  name: NameRef;
}

/** A name: concept and affix ids in surface order, in one language, coined at a year (§2.6 item 5). */
export interface NameRef {
  lang: number;
  parts: number[];
  coined: number;
}

export const TEMPLATES = ['CV', 'CVC', 'CCV', 'CVV', 'V', 'CVCC'] as const;
const TEMPLATE_P = [1, 0.75, 0.35, 0.25, 0.5, 0.15];

/** Years between sound changes: 80–250 (§3.8). */
export const CHANGE_MIN = 80;
export const CHANGE_SPAN = 170;
/** A rule may not undo one dated within this many years. */
export const UNDO_WINDOW = 500;
/** A rule must change at least this share of the core words to be worth drawing (else another is tried); a twentieth. */
export const MIN_REACH = 0.05;
/** Share of core words that may be homophones: a rule that would raise the share past it is refused. */
export const HOMOPHONE_LIMIT = 0.15;

/** Weighted pick of k distinct items by typological frequency (deterministic). */
function pickWeighted(items: number[], weight: (i: number) => number, k: number, key: number, salt: number): number[] {
  // Efraimidis–Spirakis keys: u^(1/w), compared as log(u)/w; ties broken by index
  const scored = items.map((it) => {
    const u = (hash32(key, salt, it) + 0.5) / 4294967296;
    return { it, s: dlog(u) / Math.max(1e-6, weight(it)) };
  });
  scored.sort((a, b) => b.s - a.s || a.it - b.it);
  return scored.slice(0, k).map((x) => x.it).sort((a, b) => a - b);
}

/** A new proto-language (a family of its own) with the given id, born at `year`. */
export function newProtoLanguage(id: number, worldKey: number, year: number): Language {
  const key = hash32(worldKey, 0x6c616e67, id);
  const consAll: number[] = [];
  const vowAll: number[] = [];
  for (let i = 0; i < NP; i++) (isVowel(i) ? vowAll : consAll).push(i);
  const nc = 12 + (hash32(key, 1) % 13); // 12–24 (the table caps richer inventories)
  const nv = 3 + (hash32(key, 2) % 7); // 3–9
  // the commonest sounds are near-universal: t, k, m, n, and i, a, u
  const core = [P.t, P.k, P.m, P.n];
  const consRest = pickWeighted(consAll.filter((c) => !core.includes(c)), (c) => PHONEMES[c].freq, nc - core.length, key, 3);
  const vcore = [P.i, P.a, P.u];
  const vowRest = pickWeighted(vowAll.filter((v) => !vcore.includes(v)), (v) => PHONEMES[v].freq, nv - vcore.length, key, 4);
  const templates = [0];
  for (let t = 1; t < TEMPLATES.length; t++) if (hashFloat(key, 5, t) < TEMPLATE_P[t]) templates.push(t);
  const lang: Language = {
    id,
    parent: 0,
    born: year,
    proto: id,
    key,
    cons: [...core, ...consRest].sort((a, b) => a - b),
    vow: [...vcore, ...vowRest].sort((a, b) => a - b),
    templates,
    stress: (hash32(key, 6) % 3) as Stress,
    headFirst: hash32(key, 7) % 2 === 0,
    changes: [],
    renew: [],
    nextChange: year + CHANGE_MIN + Math.floor(hashFloat(key, 8) * CHANGE_SPAN),
    epoch: 0,
    ended: -1,
    name: { lang: id, parts: [CONCEPTIDX.people], coined: year },
  };
  return lang;
}

const CONCEPTIDX = Object.fromEntries(CONCEPTS.map((c, i) => [c, i])) as Record<string, number>;

/** A daughter language, born now from `parent` (a split, §3.8): same family, history so far, own drift after. */
export function forkLanguage(parent: Language, id: number, year: number): Language {
  const key2 = hash32(parent.key, 0x666f726b, id);
  return {
    ...parent,
    id,
    parent: parent.id,
    born: year,
    cons: parent.cons.slice(),
    vow: parent.vow.slice(),
    templates: parent.templates.slice(),
    changes: [],
    renew: [],
    nextChange: year + CHANGE_MIN + Math.floor(hashFloat(key2, 8) * CHANGE_SPAN),
    epoch: 0,
    ended: -1,
    name: { lang: id, parts: [CONCEPTIDX.people], coined: year },
  };
}

// ---------------------------------------------------------------- roots

const ONSET2 = [P.r, P.l, P.w, P.j];

/** One syllable from a template, in this proto-language's inventory. */
function syllable(L: Language, tpl: string, h: (i: number) => number): number[] {
  const out: number[] = [];
  const c = (i: number) => L.cons[h(i) % L.cons.length];
  const v = (i: number) => L.vow[h(i) % L.vow.length];
  let k = 0;
  for (let i = 0; i < tpl.length; i++) {
    const ch = tpl[i];
    if (ch === 'V') out.push(v(10 + k++));
    else if (i === 1 && tpl[0] === 'C' && tpl[1] === 'C') {
      // second onset consonant: a liquid or glide the language has, else skip
      const opts = ONSET2.filter((p) => L.cons.includes(p));
      if (opts.length) out.push(opts[h(20 + k++) % opts.length]);
    } else out.push(c(30 + k++));
  }
  // no doubled consonants inside a syllable
  for (let i = 1; i < out.length; i++) if (out[i] === out[i - 1] && !isVowel(out[i])) out.splice(i--, 1);
  return out;
}

/** One draw of a root: 1–3 syllables (mostly 1–2), affixes one short syllable; later attempts are longer. */
function rawRoot(L: Language, id: number, attempt: number): number[] {
  const h = (i: number) => hash32(L.key, id, i, attempt);
  const affix = id >= 1000;
  const n = affix ? 1 : 1 + (h(0) % 10 < 4 ? 0 : 1) + (h(1) % 10 === 0 ? 1 : 0) + (attempt >= 3 ? 1 : 0);
  const out: number[] = [];
  for (let s = 0; s < n; s++) {
    let tpl: string = TEMPLATES[L.templates[h(2 + s) % L.templates.length]];
    if (affix) tpl = h(3) % 2 === 0 ? 'V' : 'VC';
    if (s > 0 && tpl === 'V') tpl = 'CV';
    const syl = syllable(L, tpl, (i) => hash32(L.key, id, 100 + s * 50 + i, attempt));
    // avoid two vowels meeting at a syllable boundary
    if (out.length && isVowel(out[out.length - 1]) && isVowel(syl[0])) syl.shift();
    out.push(...syl);
  }
  if (!out.some(isVowel)) out.push(L.vow[h(9) % L.vow.length]);
  // affixes are joined as they are; a root obeys the same phonotactics as every later form
  return affix ? out : tidy(out);
}

/** Root-collision attempts before a homophone is accepted. */
const ROOT_TRIES = 12;
const lexCache = new Map<number, number[][]>();

/**
 * The family's core lexicon: one root per concept, redrawn (longer after three tries) while it
 * would be a homophone of an earlier concept's root, so a proto-language starts with (almost) no
 * homophones (§3.8). Pure in the family key; memoized.
 */
function coreLexicon(L: Language): number[][] {
  let lex = lexCache.get(L.key);
  if (lex) return lex;
  lex = [];
  const seen = new Set<string>();
  for (let id = 0; id < NCONCEPTS; id++) {
    let w = rawRoot(L, id, 0);
    for (let a = 1; a < ROOT_TRIES && seen.has(romanize(w)); a++) w = rawRoot(L, id, a);
    seen.add(romanize(w));
    lex.push(w);
  }
  if (lexCache.size > 4000) lexCache.clear();
  lexCache.set(L.key, lex);
  return lex;
}

/** The proto-form of a concept or affix in a family. Pure in (family key, id). */
export function protoRoot(L: Language, id: number): number[] {
  if (id >= 0 && id < NCONCEPTS) return coreLexicon(L)[id].slice();
  return rawRoot(L, id, 0);
}

/** Joins morphemes: a vowel meeting a vowel drops the second (…a + o… → …a…). */
export function joinParts(parts: readonly number[][]): number[] {
  const out: number[] = [];
  for (const p of parts) {
    let q = p;
    if (out.length && q.length && isVowel(out[out.length - 1]) && isVowel(q[0]) && q.length > 1) q = q.slice(1);
    out.push(...q);
  }
  return out;
}

// ---------------------------------------------------------------- history

export type LangTable = readonly Language[]; // indexed by id (slot 0 unused)

/** Rule ids in force for language `id` at year y, oldest first: the ancestors' up to each birth, then its own. */
export function ruleSequence(langs: LangTable, id: number, y: number): SoundChange[] {
  const chain: Language[] = [];
  let L0: Language | undefined = langs[id];
  while (L0) {
    chain.unshift(L0);
    L0 = L0.parent ? langs[L0.parent] : undefined;
  }
  const out: SoundChange[] = [];
  for (let k = 0; k < chain.length; k++) {
    const L = chain[k];
    const until = k + 1 < chain.length ? Math.min(y, chain[k + 1].born) : y;
    for (const ch of L.changes) {
      if (ch.year > until) break;
      out.push(ch);
    }
  }
  return out;
}

/** Lexical renewals in force for language `id` at year y, oldest first (the ancestors' to each birth, then its own). */
export function renewalSequence(langs: LangTable, id: number, y: number): Renewal[] {
  const chain: Language[] = [];
  let L0: Language | undefined = langs[id];
  while (L0) {
    chain.unshift(L0);
    L0 = L0.parent ? langs[L0.parent] : undefined;
  }
  const out: Renewal[] = [];
  for (let k = 0; k < chain.length; k++) {
    const L = chain[k];
    const until = k + 1 < chain.length ? Math.min(y, chain[k + 1].born) : y;
    for (const r of L.renew ?? []) {
      if (r.year > until) break;
      out.push(r);
    }
  }
  return out;
}

/** The parts of every core word (concept, then any renewal roots) given the renewals in force. */
function coreParts(ren: readonly Renewal[]): number[][] {
  const parts: number[][] = [];
  for (let c = 0; c < NCONCEPTS; c++) parts.push([c]);
  for (const r of ren) parts[r.concept].push(r.add);
  return parts;
}

export function applyRules(word: readonly number[], seq: readonly SoundChange[], stress: Stress): number[] {
  let w = word.slice();
  for (const ch of seq) w = RULES[ch.rule].apply(w, stress);
  return w;
}

// ---------------------------------------------------------------- names and words

const formCache = new Map<string, string>();

/** The phonemes of a name at year y. */
export function nameWord(langs: LangTable, n: NameRef, y: number): number[] {
  const L = langs[n.lang];
  if (!L) return [];
  const proto = langs[L.proto] ?? L;
  const word = joinParts(n.parts.map((p) => protoRoot(proto, p)));
  return applyRules(word, ruleSequence(langs, n.lang, y), L.stress);
}

/** A name's spelling at year y (romanized, capitalized), memoized on (name, rules in force). */
export function nameAt(langs: LangTable, n: NameRef | null | undefined, y: number, diacritics = false): string {
  if (!n) return '';
  const L = langs[n.lang];
  if (!L) return '?';
  const seq = ruleSequence(langs, n.lang, y);
  const key = `${L.key}|${n.lang}|${n.parts.join('.')}|${seq.length}|${diacritics ? 1 : 0}`;
  let s = formCache.get(key);
  if (s === undefined) {
    const proto = langs[L.proto] ?? L;
    s = capitalize(romanize(applyRules(joinParts(n.parts.map((p) => protoRoot(proto, p))), seq, L.stress), diacritics));
    if (formCache.size > 20000) formCache.clear();
    formCache.set(key, s);
  }
  return s;
}

/** English gloss of a name ("Red River"). */
export function nameGloss(n: NameRef | null | undefined): string {
  if (!n) return '';
  return n.parts.map((p) => gloss(p)).join(' ').replace(/ -/g, '-');
}

/** A word for a concept in a language at year y. */
export function wordAt(langs: LangTable, lang: number, concept: number, y: number): string {
  const parts = concept < NCONCEPTS ? coreParts(renewalSequence(langs, lang, y))[concept] : [concept];
  return nameAt(langs, { lang, parts, coined: y }, y).toLowerCase();
}

/**
 * A compound name in the language's order: modifier + head, or head + modifier (§3.8 morphology).
 * `head` and `mod` are concept ids; `suffix` an optional affix (place, people, land) after both.
 */
export function compound(L: Language, mod: number, head: number, year: number, suffix?: number, langs?: LangTable): NameRef {
  const parts = L.headFirst ? [head, mod] : [mod, head];
  if (suffix !== undefined) parts.push(suffix);
  return { lang: L.id, parts: langs ? livingParts(langs, L.id, year, parts) : parts, coined: year };
}

export function derived(L: Language, base: number, affix: number, year: number, langs?: LangTable): NameRef {
  return { lang: L.id, parts: langs ? livingParts(langs, L.id, year, [base, affix]) : [base, affix], coined: year };
}

/**
 * A new name is coined from the words as they are now: a concept whose word has been renewed
 * ("eye" → "eye-ball") enters the name in its renewed form. Affixes are kept as they are.
 */
export function livingParts(langs: LangTable, lang: number, year: number, parts: readonly number[]): number[] {
  const ren = renewalSequence(langs, lang, year);
  if (!ren.length) return parts.slice();
  const cp = coreParts(ren);
  return parts.flatMap((p) => (p < NCONCEPTS ? cp[p] : [p]));
}

// ---------------------------------------------------------------- drawing sound changes

/** The latest core lexicon of each language (key: family key and id), extended rule by rule. */
const coreCache = new Map<string, { len: number; ren: number; forms: number[][] }>();

/** The core lexicon (every concept, renewed words as compounds) of a language as it is after `seq`. */
function coreForms(langs: LangTable, L: Language, seq: readonly SoundChange[], ren: readonly Renewal[]): number[][] {
  const key = `${L.key}|${L.id}`;
  const hit = coreCache.get(key);
  if (hit && hit.len === seq.length && hit.ren === ren.length) return hit.forms;
  const proto = langs[L.proto] ?? L;
  const forms = coreParts(ren).map((parts) => applyRules(joinParts(parts.map((p) => protoRoot(proto, p))), seq, L.stress));
  if (coreCache.size > 3000) coreCache.clear();
  coreCache.set(key, { len: seq.length, ren: ren.length, forms });
  return forms;
}

function homophoneShare(forms: readonly number[][]): number {
  const count = new Map<string, number>();
  for (const w of forms) {
    // by spelling: two sounds can share a letter, and readers see the letters
    const k = romanize(w);
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  let n = 0;
  for (const v of count.values()) if (v > 1) n += v;
  return n / forms.length;
}

/** Homophone share at which a language renews its clashing words, below the rule limit. */
export const RENEW_AT = 0.1;
/** Roots a renewed word may take on (qualifiers, as in "eye-ball", "sun-day"), tried in hash order. */
const QUALIFIERS = ['big', 'small', 'one', 'thing', 'person', 'water', 'stone', 'tree', 'head', 'hand', 'day', 'old', 'new', 'good', 'all', 'self']
  .map((c) => CONCEPTIDX[c]).filter((c) => c !== undefined);

/**
 * Lexical renewal (§3.8, session 5): when sound changes have made a tenth of the core words
 * homophones, each clashing word but the first (lowest concept id) becomes a compound with a
 * qualifier root, chosen in hash order so that the new form is unique. Pure in (family key,
 * language id, epoch).
 */
function renewHomophones(langs: LangTable, L: Language, seq: readonly SoundChange[], t: number): void {
  const ren = renewalSequence(langs, L.id, t);
  const forms = coreForms(langs, L, seq, ren);
  if (homophoneShare(forms) <= RENEW_AT) return;
  const proto = langs[L.proto] ?? L;
  const taken = new Map<string, number>();
  for (let c = 0; c < forms.length; c++) {
    const k = romanize(forms[c]);
    if (!taken.has(k)) taken.set(k, c);
  }
  const parts = coreParts(ren);
  const added: Renewal[] = [];
  for (let c = 0; c < forms.length; c++) {
    const k = romanize(forms[c]);
    if (taken.get(k) === c) continue;
    const start = hash32(L.key, L.id, L.epoch, c) % QUALIFIERS.length;
    for (let a = 0; a < QUALIFIERS.length; a++) {
      const q = QUALIFIERS[(start + a) % QUALIFIERS.length];
      if (q === c || parts[c].includes(q)) continue;
      const w = romanize(applyRules(joinParts([...parts[c], q].map((p) => protoRoot(proto, p))), seq, L.stress));
      if (taken.has(w)) continue;
      taken.set(w, c);
      added.push({ year: t, concept: c, add: q });
      break;
    }
  }
  for (const r of added) L.renew.push(r);
}

/**
 * Draws language L's next sound change, if one is due at year t (§3.8). The draw uses only
 * (family key, language id, epoch), so adding a language never changes another's history. A rule
 * is refused if it undoes one dated within 500 years, changes no core word, pushes core homophones
 * past 15 % (of all core words), shrinks a core word below two sounds, or touches under a twentieth of the core words; the draw is weighted among the rules that pass, and
 * the epoch advances either way. Returns the rule drawn, or −1.
 */
export function drawSoundChange(langs: LangTable, L: Language, t: number): number {
  if (t < L.nextChange || L.ended >= 0) return -1;
  const seq = ruleSequence(langs, L.id, t);
  const recent = seq.filter((c) => c.year > t - UNDO_WINDOW).map((c) => RULES[c.rule]);
  renewHomophones(langs, L, seq, t);
  const ren = renewalSequence(langs, L.id, t);
  const before = coreForms(langs, L, seq, ren);
  const h0 = homophoneShare(before);
  // every rule that may apply now (not undoing a recent one, reaching enough words, not
  // shortening a word to one sound, not pushing homophones past the limit), then a weighted draw
  // among them: a worn-down language still changes, through whatever its words still allow
  const ok: { r: (typeof RULES)[number]; after: number[][] }[] = [];
  let total = 0;
  for (const r of RULES) {
    if (recent.some((q) => q.id === r.id || undoes(q, r))) continue;
    let changed = 0, short = false;
    const after = before.map((w) => {
      const v = r.apply(w, L.stress);
      if (v.length !== w.length || v.some((p, i) => p !== w[i])) changed++;
      if (v.length < 2 && w.length >= 2) short = true;
      return v;
    });
    if (changed < MIN_REACH * before.length || short) continue;
    // homophones among the core words stay within the limit (a rule may still apply when the
    // share is already over it, if it does not raise it)
    const h1 = homophoneShare(after);
    if (h1 > HOMOPHONE_LIMIT && h1 > h0) continue;
    ok.push({ r, after });
    total += r.weight;
  }
  let chosen = -1;
  if (ok.length) {
    let x = hashFloat(L.key, L.id, L.epoch, 1) * total;
    let pick = ok[ok.length - 1];
    for (const o of ok) {
      x -= o.r.weight;
      if (x < 0) {
        pick = o;
        break;
      }
    }
    chosen = pick.r.id;
    coreCache.set(`${L.key}|${L.id}`, { len: seq.length + 1, ren: ren.length, forms: pick.after });
  }
  if (chosen >= 0) L.changes.push({ year: t, rule: chosen });
  L.epoch++;
  L.nextChange = t + CHANGE_MIN + Math.floor(hashFloat(L.key, L.id, L.epoch, 99) * CHANGE_SPAN);
  return chosen;
}

/** Levenshtein distance between two phoneme words. */
export function editDistance(a: readonly number[], b: readonly number[]): number {
  const m = a.length, n = b.length;
  let prev = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    const cur = new Array<number>(n + 1);
    cur[0] = i;
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Pronounceable: has a vowel, and never more than three consonants or three vowels in a row. */
export function pronounceable(w: readonly number[]): boolean {
  if (!w.some(isVowel)) return false;
  let rc = 0, rv = 0;
  for (const p of w) {
    if (isVowel(p)) {
      rv++;
      rc = 0;
    } else {
      rc++;
      rv = 0;
    }
    if (rc > 3 || rv > 3) return false;
  }
  return true;
}

export { AFFIX };
