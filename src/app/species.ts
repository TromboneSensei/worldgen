// Species browser logic (DESIGN.md §6): filtering and sorting the species list. Pure, so it is
// tested without a browser.
import type { SpeciesRow } from '../worker/protocol.ts';

export type SpeciesSort = 'population' | 'mass' | 'age' | 'newest' | 'intelligence' | 'range' | 'name';
export const SORT_LABEL: Record<SpeciesSort, string> = {
  population: 'Population', mass: 'Body mass', age: 'Age (oldest first)', newest: 'Newest', intelligence: 'Intelligence', range: 'Range', name: 'Name',
};

export interface SpeciesFilter {
  text: string;
  /** −1: any. */
  kingdom: number;
  realm: number;
  troph: number;
  status: 'living' | 'extinct' | 'all';
  mass: 'any' | 'micro' | 'small' | 'medium' | 'large';
  age: 'any' | 'young' | 'old';
  intelligence: 'any' | 'clever' | 'veryClever' | 'nearSapient';
  population: 'any' | 'rare' | 'common' | 'abundant';
  sort: SpeciesSort;
  /** Largest first (default), or smallest first. */
  desc: boolean;
}
export const DEFAULT_FILTER: SpeciesFilter = {
  text: '', kingdom: -1, realm: -1, troph: -1, status: 'living', mass: 'any', age: 'any', intelligence: 'any', population: 'any', sort: 'population', desc: true,
};

const MASS: Record<SpeciesFilter['mass'], [number, number]> = {
  any: [-Infinity, Infinity], micro: [-Infinity, -3], small: [-3, 0], medium: [0, 2], large: [2, Infinity],
};
const INTEL: Record<SpeciesFilter['intelligence'], number> = { any: -1, clever: 0.2, veryClever: 0.45, nearSapient: 0.7 };

/** The rows that pass the filter, sorted (ties by id, so the order is stable). */
export function filterSpecies(rows: readonly SpeciesRow[], f: SpeciesFilter, year: number): SpeciesRow[] {
  const q = f.text.trim().toLowerCase();
  const [m0, m1] = MASS[f.mass];
  const out = rows.filter((r) => {
    if (f.status === 'living' && r.died >= 0) return false;
    if (f.status === 'extinct' && r.died < 0) return false;
    if (f.kingdom >= 0 && r.kingdom !== f.kingdom) return false;
    if (f.realm >= 0 && r.realm !== f.realm) return false;
    if (f.troph >= 0 && r.troph !== f.troph) return false;
    if (r.logM < m0 || r.logM >= m1) return false;
    const end = r.died >= 0 ? r.died : year;
    if (f.age === 'young' && end - r.born > 50e6) return false;
    if (f.age === 'old' && end - r.born < 500e6) return false;
    if (r.intel < INTEL[f.intelligence]) return false;
    const n = r.died >= 0 ? r.popPeak : r.pop;
    if (f.population === 'rare' && n >= 1e6) return false;
    if (f.population === 'common' && n < 1e6) return false;
    if (f.population === 'abundant' && n < 1e12) return false;
    if (q && !r.name.toLowerCase().includes(q)) return false;
    return true;
  });
  const key = (r: SpeciesRow): number | string => {
    switch (f.sort) {
      case 'population': return r.died >= 0 ? r.popPeak : r.pop;
      case 'mass': return r.logM;
      case 'age': return -r.born;
      case 'newest': return r.born;
      case 'intelligence': return r.intel;
      case 'range': return r.regions;
      case 'name': return r.name;
    }
  };
  const sgn = f.desc === (f.sort !== 'name') ? -1 : 1;
  out.sort((a, b) => {
    const ka = key(a), kb = key(b);
    const c = ka < kb ? -1 : ka > kb ? 1 : 0;
    return c !== 0 ? sgn * c : a.id - b.id;
  });
  return out;
}

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** 3.4 × 10²² */
export function sciText(n: number): string {
  const e = Math.floor(Math.log10(n));
  const m = n / Math.pow(10, e);
  return `${m.toFixed(1)} × 10${String(e).split('').map((d) => SUP[Number(d)]).join('')}`;
}

/** Two significant digits without an exponent: 3.4, 58, 580. */
function sig2(x: number): string {
  if (x < 10) return x.toFixed(1);
  const p = Math.pow(10, Math.floor(Math.log10(x)) - 1);
  return String(Math.round(x / p) * p);
}

/** A count in words: 3.4 billion, 12 million, 5,200 (and 3.4 × 10²² beyond quadrillions). */
export function popText(n: number): string {
  if (n >= 1e18) return sciText(n);
  if (n >= 1e15) return `${sig2(n / 1e15)} quadrillion`;
  if (n >= 1e12) return `${sig2(n / 1e12)} trillion`;
  if (n >= 1e9) return `${sig2(n / 1e9)} billion`;
  if (n >= 1e6) return `${sig2(n / 1e6)} million`;
  return Math.round(n).toLocaleString('en-US');
}
/** Short form for list rows: 3.4 B, 12 M, 5.2 k. */
export function popShort(n: number): string {
  if (n >= 1e18) return `10${String(Math.floor(Math.log10(n))).split('').map((d) => SUP[Number(d)]).join('')}`;
  if (n >= 1e15) return `${sig2(n / 1e15)} Q`;
  if (n >= 1e12) return `${sig2(n / 1e12)} T`;
  if (n >= 1e9) return `${sig2(n / 1e9)} B`;
  if (n >= 1e6) return `${sig2(n / 1e6)} M`;
  if (n >= 1e3) return `${sig2(n / 1e3)} k`;
  return `${Math.round(n)}`;
}
