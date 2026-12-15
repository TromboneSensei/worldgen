// Ecology (DESIGN.md §3.6): fitness, the lethal-climate rule, energy flow through trophic pools,
// Kleiber equilibrium populations, the minimum viable population, and dispersal.

import { dexp, dlog } from '../dmath.ts';
import { hashFloat } from '../rng.ts';
import { NHAB, type RegionClimate, type RegionGrid } from './regions.ts';
import { KINGDOM, REALM, REALM_HAB, TROPH, type SpeciesTable } from './species.ts';
import { pushEntry, type LifeState } from './state.ts';

export const LN10 = 2.302585092994046;

/** Competitive exclusion exponent γ (DESIGN.md §3.6). */
export const GAMMA = 3;
/** Energy passed up one trophic level. */
export const TROPHIC_EFF = 0.1;
/** Share of captured production that becomes detritus for decomposers. */
export const DETRITUS = 0.2;
/** Kleiber metabolic constant c per kingdom, gC per year per kg^0.75. */
export const METABOLIC_C = [1000, 300, 1000, 5000] as const;
/** Dispersal threshold: a species spreads only where its fitness exceeds this. */
export const DISPERSE_F = 0.2;
/** Each extra region of unsuitable habitat crossed divides the chance by this. */
export const GAP_P = 0.25;
/** Lethal distance in tolerances. */
export const LETHAL_Z = 2.5;

/** Energy pools: 0 sunlight (producers), 1 detritus, 2 plants, 3 meat, 4 top meat. */
export const POOLS = 5;
export const POOL_OF: readonly number[] = [0, 1, 2, 2, 3, 4]; // first pool of each trophic role
/** The pool above a species' own (where a daughter that changes diet would feed), or −1. */
export const POOL_UP: readonly number[] = [2, -1, 3, 3, 4, -1];

export function pow10(x: number): number {
  return dexp(x * LN10);
}

/** Minimum viable population, 50·M^−0.25. */
export function mvp(logM: number): number {
  return 50 * pow10(-0.25 * logM);
}

/** Magic boost of species s in a region: 1 + magicAffinity·mana. */
export function magicFactor(sp: SpeciesTable, s: number, mana: number): number {
  return 1 + sp.magic[s] * mana;
}

/**
 * Half the squared climate distance ½(z_T² + z_P²) of species s from a climate (T, logP); the
 * precipitation term applies to land and air species only. Fitness is exp(−this)·magicFactor.
 */
export function climateDist(sp: SpeciesTable, s: number, T: number, logP: number): number {
  const zt = (T - sp.Topt[s]) / sp.Ttol[s];
  let d = 0.5 * zt * zt;
  if (sp.realm[s] >= REALM.land) {
    const zp = (logP - sp.Popt[s]) / sp.Ptol[s];
    d += 0.5 * zp * zp;
  }
  return d;
}

/** The lethal-climate rule: |T − T_opt| > 2.5·T_tol·(1 + magic·mana). */
export function isLethal(sp: SpeciesTable, s: number, T: number, mana: number): boolean {
  const lim = LETHAL_Z * sp.Ttol[s] * magicFactor(sp, s, mana);
  const d = T - sp.Topt[s];
  return d > lim || d < -lim;
}

/** Fitness of species s in region r (0 where the region lacks its habitat). */
export function fitness(sp: SpeciesTable, s: number, rc: RegionClimate, r: number): number {
  const h = r * NHAB + REALM_HAB[sp.realm[s]];
  if (!(rc.area[h] > 0)) return 0;
  return dexp(-climateDist(sp, s, rc.T[h], rc.logP[h])) * magicFactor(sp, s, rc.mana[r]);
}

/** ln(1/DISPERSE_F): fitEnough's threshold for a species without magic (magic factor exactly 1). */
const LOG_DISPERSE_1 = dlog(1 / DISPERSE_F);

/** True when f > DISPERSE_F, decided without an exponential. */
export function fitEnough(sp: SpeciesTable, s: number, rc: RegionClimate, r: number): boolean {
  const h = r * NHAB + REALM_HAB[sp.realm[s]];
  if (!(rc.area[h] > 0)) return false;
  const mg = sp.magic[s];
  const lim = mg === 0 ? LOG_DISPERSE_1 : dlog(magicFactor(sp, s, rc.mana[r]) / DISPERSE_F);
  return climateDist(sp, s, rc.T[h], rc.logP[h]) < lim;
}

/** Per-tick energy results, kept for speciation and display. */
export interface EnergyField {
  /** Energy entering each pool, gC/yr, index (r·NHAB + h)·POOLS + pool. */
  poolE: Float64Array;
  /** Coverage of each pool (share of its energy captured), 0..1. */
  poolCov: Float64Array;
  /** Captured producer energy by habitat over the whole world, gC/yr. */
  capturedByHab: Float64Array;
  /** Per entry: its energy E_s and equilibrium N*. */
  eE: Float64Array;
  eStar: Float64Array;
}

/**
 * Energy flow for every region and habitat: producers share the region's NPP, each level above
 * gets 10 % of what the level below captured, shares go by f^γ among the present species, and
 * coverage 1 − Π(1 − f) is the share of a pool's energy its species actually capture.
 */
export function allocateEnergy(L: LifeState, rg: RegionGrid, rc: RegionClimate, eF: Float64Array): EnergyField {
  const sp = L.sp;
  const R = rg.R;
  const nP = R * NHAB * POOLS;
  const poolE = new Float64Array(nP);
  const poolCov = new Float64Array(nP);
  const poolW = new Float64Array(nP);
  const miss = new Float64Array(nP).fill(1); // Π(1 − f) per pool
  const capturedByHab = new Float64Array(NHAB);
  const eE = new Float64Array(L.nE);
  const eStar = new Float64Array(L.nE);
  // Kleiber denominator c·M^0.75 per species
  const kle = new Float64Array(sp.n);
  // (only species with entries are read; every one of them is still living at this point)
  for (let s = 1; s < sp.n; s++) if (sp.died[s] < 0) kle[s] = METABOLIC_C[sp.kingdom[s]] * pow10(0.75 * sp.logM[s]);
  // Three straight passes. A pool only ever sums the entries of its own region, and it meets them
  // in entry order whether the walk goes region by region or down the entry list, so the sums and
  // products are the same as a region-by-region walk's, bit for bit.
  // 1. weights and coverage of every pool
  for (let i = 0; i < L.nE; i++) {
    const s = L.eSp[i];
    const f = eF[i];
    const fc = f < 1 ? f : 1;
    const base = (L.eReg[i] * NHAB + REALM_HAB[sp.realm[s]]) * POOLS;
    const wgt = f * f * f; // f^GAMMA
    const tr = sp.troph[s];
    if (tr === TROPH.omnivore) {
      poolW[base + 2] += 0.5 * wgt;
      poolW[base + 3] += 0.5 * wgt;
      miss[base + 2] *= 1 - 0.5 * fc;
      miss[base + 3] *= 1 - 0.5 * fc;
    } else {
      const p = POOL_OF[tr];
      poolW[base + p] += wgt;
      miss[base + p] *= 1 - fc;
    }
  }
  // 2. the energy entering each pool, region by region
  for (let r = 0; r < R; r++) {
    for (let h = 0; h < NHAB; h++) {
      const base = (r * NHAB + h) * POOLS;
      const e1 = rc.npp[r * NHAB + h];
      poolE[base] = e1;
      const cap1 = e1 * (1 - miss[base]);
      capturedByHab[h] += cap1;
      poolE[base + 1] = DETRITUS * cap1;
      poolE[base + 2] = TROPHIC_EFF * cap1;
      const cap2 = poolE[base + 2] * (1 - miss[base + 2]);
      poolE[base + 3] = TROPHIC_EFF * cap2;
      const cap3 = poolE[base + 3] * (1 - miss[base + 3]);
      poolE[base + 4] = TROPHIC_EFF * cap3;
      for (let p = 0; p < POOLS; p++) poolCov[base + p] = 1 - miss[base + p];
    }
  }
  // 3. each species' share
  for (let i = 0; i < L.nE; i++) {
    const s = L.eSp[i];
    const r = L.eReg[i];
    const f = eF[i];
    const wgt = f * f * f;
    const base = (r * NHAB + REALM_HAB[sp.realm[s]]) * POOLS;
    const tr = sp.troph[s];
    let E = 0;
    if (tr === TROPH.omnivore) {
      const w2 = 0.5 * wgt;
      const a2 = poolW[base + 2] > 0 ? (poolE[base + 2] * poolCov[base + 2] * w2) / poolW[base + 2] : 0;
      const a3 = poolW[base + 3] > 0 ? (poolE[base + 3] * poolCov[base + 3] * w2) / poolW[base + 3] : 0;
      E = a2 + a3;
    } else {
      const p = base + POOL_OF[tr];
      E = poolW[p] > 0 ? (poolE[p] * poolCov[p] * wgt) / poolW[p] : 0;
    }
    // magic species draw on mana as an energy supplement
    E += rc.mana[r] * sp.magic[s] * 0.3 * E;
    eE[i] = E;
    eStar[i] = E / kle[s];
  }
  return { poolE, poolCov, capturedByHab, eE, eStar };
}

/** Lagged population update toward N*, then the minimum-viable-population rule. Returns removals. */
export function updatePopulations(L: LifeState, en: EnergyField, dt: number, onLoss: (i: number) => void): void {
  const sp = L.sp;
  // per species: the relaxation factor 1 − exp(−dt/τ), τ = 50·M^0.25 years, and the MVP
  const kS = new Float64Array(sp.n);
  const mvpS = new Float64Array(sp.n);
  for (let s = 1; s < sp.n; s++) {
    if (sp.died[s] >= 0) continue; // no entries
    const x = dt / (50 * pow10(0.25 * sp.logM[s]));
    kS[s] = x > 40 ? 1 : 1 - dexp(-x);
    mvpS[s] = mvp(sp.logM[s]);
  }
  for (let i = 0; i < L.nE; i++) {
    const s = L.eSp[i];
    let N = L.eN[i] + (en.eStar[i] - L.eN[i]) * kS[s];
    if (!(N >= mvpS[s])) N = 0;
    if (N === 0) onLoss(i);
    L.eN[i] = N;
  }
}

/**
 * Dispersal: every species spreads from its occupied regions into neighbours where its fitness
 * exceeds 0.2, with probability 1 − exp(−d·dt/1 Myr) per hop. In one tick a species may make up to
 * six hops (dt·d of them), so fast dispersers sweep a continent within a few ticks. Land species
 * cross up to ⌊d⌋ regions of sea (fliers four), each crossing four times less likely; marine
 * species never cross land; freshwater species cross one land region rarely (river capture).
 * One hash draw per (species, target, hop), so the outcome does not depend on iteration order.
 */
export function disperse(L: LifeState, rg: RegionGrid, rc: RegionClimate, key: number, tick: number, dtMyr: number, eStart: Int32Array): void {
  const sp = L.sp;
  const R = rg.R;
  const occ = new Int32Array(R).fill(-1); // species stamp
  const dist = new Int32Array(R);
  const seen = new Int32Array(R).fill(-1);
  const prob = new Float64Array(R);
  const queue = new Int32Array(R);
  const cand = new Int32Array(R);
  const S = sp.n;
  for (let s = 1; s < S; s++) {
    const a = eStart[s], b = eStart[s + 1];
    if (b <= a || sp.died[s] >= 0) continue;
    const realm = sp.realm[s];
    const h = REALM_HAB[realm];
    const d = sp.disp[s];
    if (!(d > 0)) continue;
    const hops = Math.min(6, Math.max(1, Math.ceil(d * dtMyr)));
    const pHop = 1 - dexp((-d * dtMyr) / hops);
    const gapMax = realm === REALM.air ? 4 : realm === REALM.land ? Math.min(3, Math.floor(d)) : realm === REALM.fresh ? 1 : 0;
    const gapP = realm === REALM.air ? 0.6 : realm === REALM.fresh ? 0.1 : GAP_P;
    let sources: number[] = [];
    for (let i = a; i < b; i++) {
      occ[L.eReg[i]] = s;
      sources.push(L.eReg[i]);
    }
    for (let pass = 0; pass < hops && sources.length; pass++) {
      // multi-source BFS through non-habitat regions (gaps), collecting habitable targets
      const stamp = s * 8 + pass;
      let qh = 0, qt = 0, nc = 0;
      for (const r of sources) {
        seen[r] = stamp;
        dist[r] = 0;
        queue[qt++] = r;
      }
      while (qh < qt) {
        const r = queue[qh++];
        const dr = dist[r];
        for (let q = rg.nbrStart[r]; q < rg.nbrStart[r + 1]; q++) {
          const n = rg.nbr[q];
          if (seen[n] === stamp || occ[n] === s) continue;
          seen[n] = stamp;
          dist[n] = dr + 1;
          if (rc.area[n * NHAB + h] > 0) {
            prob[n] = pHop * (dr === 0 ? 1 : powi(gapP, dr));
            cand[nc++] = n;
          } else if (dr < gapMax) {
            queue[qt++] = n;
          }
        }
      }
      const next: number[] = [];
      // distinct region ids, so a numeric typed-array sort gives the order a comparator sort did
      const cs = cand.subarray(0, nc).sort();
      for (let k = 0; k < nc; k++) {
        const n = cs[k];
        if (!fitEnough(sp, s, rc, n)) continue;
        if (hashFloat(key, s, n, tick * 8 + pass) >= prob[n]) continue;
        occ[n] = s;
        next.push(n);
        colonize(L, s, n);
      }
      sources = next;
    }
  }
}

function powi(x: number, n: number): number {
  let r = 1;
  for (let i = 0; i < n; i++) r *= x;
  return r;
}

/** Founding population of a species arriving in a region (grown to N* next tick). */
export function founderN(sp: SpeciesTable, s: number): number {
  return 10 * mvp(sp.logM[s]);
}

/** Adds a colonist entry. */
export function colonize(L: LifeState, s: number, r: number): void {
  pushEntry(L, s, r, founderN(L.sp, s));
}

/** Kingdom check helpers. */
export function isAnimal(sp: SpeciesTable, s: number): boolean {
  return sp.kingdom[s] === KINGDOM.animal;
}
