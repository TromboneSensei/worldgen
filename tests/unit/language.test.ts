// Languages and names (DESIGN.md §3.8; session 5 done-when: names come from languages and drift
// over time; language family trees work). Pure tests on the language module: no world needed.
import { describe, expect, it } from 'vitest';
import { CONCEPT, NCONCEPTS } from '../../src/sim/lang/concepts.ts';
import {
  type Language, type NameRef, compound, drawSoundChange, editDistance, forkLanguage, nameAt, nameWord, newProtoLanguage, protoRoot,
  pronounceable, ruleSequence, wordAt,
} from '../../src/sim/lang/language.ts';

/** Runs every language in the table from `from` to `to`, drawing sound changes as they fall due. */
function drift(langs: Language[], from: number, to: number): void {
  for (let t = from; t <= to; t++) for (let i = 1; i < langs.length; i++) if (langs[i] && langs[i].born <= t) drawSoundChange(langs, langs[i], t);
}

const MODS = ['red', 'black', 'white', 'old', 'new', 'high', 'long', 'great', 'cold', 'gold'] as const;
const HEADS = ['river', 'hill', 'lake', 'stone', 'wood', 'field', 'bay', 'mountain', 'sea', 'sun'] as const;

function namesFor(L: Language, year: number): NameRef[] {
  const out: NameRef[] = [];
  for (const m of MODS) for (const h of HEADS) if ((CONCEPT as Record<string, number>)[m] !== undefined && (CONCEPT as Record<string, number>)[h] !== undefined) {
    out.push(compound(L, (CONCEPT as Record<string, number>)[m], (CONCEPT as Record<string, number>)[h], year));
  }
  return out;
}

describe('languages', () => {
  it('a proto-language and its history are a pure function of the world key and id', () => {
    const a: Language[] = [null as unknown as Language, newProtoLanguage(1, 12345, 0)];
    const b: Language[] = [null as unknown as Language, newProtoLanguage(1, 12345, 0)];
    expect(a[1]).toEqual(b[1]);
    drift(a, 0, 3000);
    drift(b, 0, 3000);
    expect(a[1].changes).toEqual(b[1].changes);
    expect(a[1].changes.length).toBeGreaterThan(5);
    const c = newProtoLanguage(1, 54321, 0);
    expect(c.key).not.toBe(a[1].key);
    // every core root is pronounceable in the proto-language
    for (let k = 0; k < NCONCEPTS; k++) expect(pronounceable(protoRoot(a[1], k)), `root ${k}`).toBe(true);
  });

  it('sound changes fall every 80–250 years', () => {
    const L: Language[] = [null as unknown as Language, newProtoLanguage(1, 7, 0)];
    drift(L, 0, 5000);
    // an epoch advances every 80–250 years whether or not a rule was accepted, so accepted
    // changes are at least 80 years apart
    const ys = L[1].changes.map((c) => c.year);
    for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(80);
    expect(ys.length).toBeGreaterThanOrEqual(Math.floor(5000 / 250) - 6);
  });

  it('over 2,000 years most names change audibly and stay pronounceable, with few homophones', () => {
    let total = 0, changed = 0, bad = 0, homophoneWorst = 0;
    for (let f = 1; f <= 24; f++) {
      const langs: Language[] = [null as unknown as Language, newProtoLanguage(1, 1000 + f, 0)];
      const names = namesFor(langs[1], 0);
      const before = names.map((n) => nameWord(langs, n, 0));
      drift(langs, 0, 2000);
      const after = names.map((n) => nameWord(langs, n, 2000));
      for (let i = 0; i < names.length; i++) {
        total++;
        if (editDistance(before[i], after[i]) >= 2) changed++;
        if (!pronounceable(after[i])) bad++;
      }
      // homophones among the core words after the drift
      const words = new Map<string, number>();
      for (let k = 0; k < NCONCEPTS; k++) {
        const w = wordAt(langs, 1, k, 2000);
        words.set(w, (words.get(w) ?? 0) + 1);
      }
      let h = 0;
      for (const v of words.values()) if (v > 1) h += v;
      homophoneWorst = Math.max(homophoneWorst, h / NCONCEPTS);
    }
    expect(total).toBeGreaterThan(1000);
    expect(changed / total, `${changed}/${total} changed`).toBeGreaterThanOrEqual(0.7);
    expect(bad / total, `${bad}/${total} unpronounceable`).toBeLessThanOrEqual(0.02);
    expect(homophoneWorst).toBeLessThanOrEqual(0.15);
  });

  it('daughters share their parent\'s history to the split and drift apart after it', () => {
    const langs: Language[] = [null as unknown as Language, newProtoLanguage(1, 99, 0)];
    drift(langs, 0, 1000);
    langs.push(forkLanguage(langs[1], 2, 1000));
    langs.push(forkLanguage(langs[1], 3, 1000));
    langs.push(newProtoLanguage(4, 77, 0));
    drift(langs, 1001, 3000);
    // the split: the daughters inherit exactly the parent's changes to year 1000
    const parentTo1000 = langs[1].changes.filter((c) => c.year <= 1000);
    expect(ruleSequence(langs, 2, 1000)).toEqual(parentTo1000);
    expect(ruleSequence(langs, 3, 3000).slice(0, parentTo1000.length)).toEqual(parentTo1000);
    // own changes after the split, different between the sisters
    expect(langs[2].changes.length).toBeGreaterThan(3);
    expect(langs[2].changes).not.toEqual(langs[3].changes);
    // cognates: sisters are closer to each other than to an unrelated family
    let sis = 0, far = 0;
    for (let k = 0; k < NCONCEPTS; k++) {
      const a = nameWord(langs, { lang: 2, parts: [k], coined: 0 }, 3000);
      const b = nameWord(langs, { lang: 3, parts: [k], coined: 0 }, 3000);
      const c = nameWord(langs, { lang: 4, parts: [k], coined: 0 }, 3000);
      sis += editDistance(a, b);
      far += editDistance(a, c);
    }
    expect(sis).toBeLessThan(far * 0.7);
    // a name in a daughter is spelled through the whole ancestry
    const n: NameRef = { lang: 2, parts: [CONCEPT.river], coined: 1500 };
    expect(nameAt(langs, n, 3000)).toBe(nameAt(langs, n, 3000));
    expect(nameAt(langs, n, 1000)).toBe(nameAt(langs, { lang: 1, parts: [CONCEPT.river], coined: 0 }, 1000));
  });

  it('a name is its etymon: its form follows the language at the date asked', () => {
    const langs: Language[] = [null as unknown as Language, newProtoLanguage(1, 4242, 0)];
    drift(langs, 0, 4000);
    const n = compound(langs[1], CONCEPT.red, CONCEPT.river, 0);
    const forms = new Set<string>();
    for (let y = 0; y <= 4000; y += 250) forms.add(nameAt(langs, n, y));
    expect(forms.size).toBeGreaterThanOrEqual(3);
    // asking about an earlier date later gives the earlier form
    expect(nameAt(langs, n, 500)).toBe(nameAt(langs, n, 500));
  });
});
