// Life state: the species table plus the occupancy table (which species lives in which region,
// how many of it). Occupancy entries are kept sorted by (species, region): the canonical order
// for iteration, saving and the fingerprint (DESIGN.md §2.5 item 4).

import { createSpeciesTable, type SpeciesTable } from './species.ts';

export interface LifeSeries {
  t: number[];
  alive: number[];
  o2: number[];
  born: number[];
  died: number[];
}

export interface LifeState {
  sp: SpeciesTable;
  /** Occupancy entries. */
  nE: number;
  eSp: Int32Array;
  eReg: Int32Array;
  eN: Float64Array;
  /** Year the entry's range component was cut off from the species' main range, or −1. */
  eIso: Float64Array;
  /** Atmospheric oxygen, present atmospheric level. */
  o2: number;
  /** Cumulative relative producer production (Myr at Earth's present rate), drives O₂. */
  prodC: number;
  /** Speciation multiplier in the recovery after a mass extinction (1 = none). */
  boost: number;
  /** Transient cache of names in use (rebuilt from `sp.names` when absent). */
  usedNames?: { species: Set<string>; genera: Set<string> };
  lastMassExt: number;
  lastRadiation: number;
  /** Life ticks so far (indexes the population history rings). */
  ticks: number;
  /** Recent ticks for event detection: [year, aliveAtStart, extinctions, births] each. */
  recent: number[][];
  /** Disasters and glaciations that may explain extinctions in the recent window. */
  recentCauses: { seq: number; year: number }[];
  /** Land plant cover per cell (0..1): owned by life, read by climate, hydrology, biomes and carbon. */
  plantCover: Float32Array;
  /** Dominant producer pigment per cell, RGB (display). */
  pigment: Uint8Array;
  /** History for charts (decimated so it never exceeds SERIES_MAX points). */
  series: LifeSeries;
  /**
   * Transient (not saved): each species' regions at the last allopatric pass and whether they
   * formed one component, so unchanged single ranges skip the component labelling. Exact, so a
   * loaded world (without it) computes the same result.
   */
  prevRange?: { start: Int32Array; reg: Int32Array; single: Uint8Array };
}

export const SERIES_MAX = 1024;

export function createLife(N: number): LifeState {
  const cap = 256;
  return {
    sp: createSpeciesTable(64),
    nE: 0,
    eSp: new Int32Array(cap),
    eReg: new Int32Array(cap),
    eN: new Float64Array(cap),
    eIso: new Float64Array(cap),
    o2: 0,
    prodC: 0,
    boost: 1,
    lastMassExt: -1,
    lastRadiation: -1,
    ticks: 0,
    recent: [],
    recentCauses: [],
    plantCover: new Float32Array(N),
    pigment: new Uint8Array(N * 3),
    series: { t: [], alive: [], o2: [], born: [], died: [] },
  };
}

/** Appends an entry and returns its index. */
export function pushEntry(L: LifeState, s: number, r: number, n: number, iso = -1): number {
  if (L.nE === L.eSp.length) {
    const cap = L.eSp.length * 2;
    const a = new Int32Array(cap); a.set(L.eSp); L.eSp = a;
    const b = new Int32Array(cap); b.set(L.eReg); L.eReg = b;
    const c = new Float64Array(cap); c.set(L.eN); L.eN = c;
    const d = new Float64Array(cap); d.set(L.eIso); L.eIso = d;
  }
  const i = L.nE++;
  L.eSp[i] = s;
  L.eReg[i] = r;
  L.eN[i] = n;
  L.eIso[i] = iso;
  return i;
}

/** Drops entries with no population, keeping order. */
export function compactEntries(L: LifeState): void {
  let j = 0;
  for (let i = 0; i < L.nE; i++) {
    if (!(L.eN[i] > 0)) continue;
    if (i !== j) {
      L.eSp[j] = L.eSp[i];
      L.eReg[j] = L.eReg[i];
      L.eN[j] = L.eN[i];
      L.eIso[j] = L.eIso[i];
    }
    j++;
  }
  L.nE = j;
}

/** Per life state: the entry arrays a sort writes into (the previous ones, swapped back each sort). */
const spare = new WeakMap<LifeState, { sp: Int32Array; rg: Int32Array; nn: Float64Array; iso: Float64Array }>();

/**
 * Sorts entries by (species, region), stably: the order of a stable sort by that key. Entries
 * already in order return at once; a sorted run with a short unsorted tail (the colonists dispersal
 * appends) is merged; anything else takes two stable counting passes.
 */
export function sortEntries(L: LifeState, R: number): void {
  const n = L.nE;
  const S = L.sp.n;
  const eSp = L.eSp, eReg = L.eReg;
  // length of the sorted prefix
  let p = 1;
  while (p < n) {
    const a = eSp[p - 1], b = eSp[p];
    if (a > b || (a === b && eReg[p - 1] > eReg[p])) break;
    p++;
  }
  if (p >= n) return;
  const cap = eSp.length;
  let out = spare.get(L);
  if (!out || out.sp.length !== cap) out = { sp: new Int32Array(cap), rg: new Int32Array(cap), nn: new Float64Array(cap), iso: new Float64Array(cap) };
  const order = new Int32Array(n);
  if ((n - p) * 8 <= n) {
    // short tail: sort it by (species, region, index), then merge, the prefix first on equal keys
    const tail: number[] = [];
    for (let i = p; i < n; i++) tail.push(i);
    tail.sort((x, y) => eSp[x] - eSp[y] || eReg[x] - eReg[y] || x - y);
    let i = 0, j = 0, k = 0;
    while (i < p && j < tail.length) {
      const t = tail[j];
      if (eSp[t] < eSp[i] || (eSp[t] === eSp[i] && eReg[t] < eReg[i])) {
        order[k++] = t;
        j++;
      } else order[k++] = i++;
    }
    while (i < p) order[k++] = i++;
    while (j < tail.length) order[k++] = tail[j++];
  } else {
    const tmp = new Int32Array(n);
    // pass 1: by region
    const cr = new Int32Array(R + 1);
    for (let i = 0; i < n; i++) cr[eReg[i] + 1]++;
    for (let r = 0; r < R; r++) cr[r + 1] += cr[r];
    for (let i = 0; i < n; i++) tmp[cr[eReg[i]]++] = i;
    // pass 2: by species, stable
    const cs = new Int32Array(S + 1);
    for (let i = 0; i < n; i++) cs[eSp[i] + 1]++;
    for (let s = 0; s < S; s++) cs[s + 1] += cs[s];
    for (let k = 0; k < n; k++) {
      const i = tmp[k];
      order[cs[eSp[i]]++] = i;
    }
  }
  const sp = out.sp, rg = out.rg, nn = out.nn, iso = out.iso;
  for (let k = 0; k < n; k++) {
    const i = order[k];
    sp[k] = eSp[i];
    rg[k] = eReg[i];
    nn[k] = L.eN[i];
    iso[k] = L.eIso[i];
  }
  spare.set(L, { sp: eSp, rg: eReg, nn: L.eN, iso: L.eIso });
  L.eSp = sp;
  L.eReg = rg;
  L.eN = nn;
  L.eIso = iso;
}

/** Start index of each species' entries (S + 1), valid while entries are sorted. */
export function speciesStarts(L: LifeState): Int32Array {
  const S = L.sp.n;
  const st = new Int32Array(S + 1);
  for (let i = 0; i < L.nE; i++) st[L.eSp[i] + 1]++;
  for (let s = 0; s < S; s++) st[s + 1] += st[s];
  return st;
}

/** Appends a point to the history series, halving the resolution when it is full. */
export function pushSeries(L: LifeState, t: number, alive: number, born: number, died: number): void {
  const s = L.series;
  s.t.push(t);
  s.alive.push(alive);
  s.o2.push(Math.round(L.o2 * 1000) / 1000);
  s.born.push(born);
  s.died.push(died);
  if (s.t.length > SERIES_MAX) {
    for (const k of ['t', 'alive', 'o2', 'born', 'died'] as const) {
      const a = s[k];
      const out: number[] = [];
      for (let i = 0; i < a.length; i += 2) {
        if (k === 'born' || k === 'died') out.push(a[i] + (i + 1 < a.length ? a[i + 1] : 0));
        else out.push(a[i]);
      }
      s[k] = out;
    }
  }
}
