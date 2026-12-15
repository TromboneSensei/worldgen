// The life region grid (DESIGN.md §3.6 "Regions"): a coarser geodesic grid, f_L = f/4, that life
// runs on. Every cell belongs to the region whose centre is nearest; region climate is the
// area-weighted mean of its cells, split by habitat (marine, freshwater, land).

import { clamp, dexp, dlog10, smoothstep, DEG } from '../dmath.ts';
import { getGrid, locate, type Grid } from '../grid.ts';
import type { World } from '../world.ts';

/** Habitats a region offers. Air-realm species live in the land habitat. */
export const HAB = { marine: 0, fresh: 1, land: 2 } as const;
export const NHAB = 3;

export interface RegionGrid {
  fL: number;
  /** Region count. */
  R: number;
  gridL: Grid;
  /** Region of every cell. */
  cellRegion: Int32Array;
  /** Cells of every region (CSR, ascending cell id). */
  rcStart: Int32Array;
  rcCells: Int32Array;
  /** The cell nearest each region's centre (event places, focus targets). */
  centerCell: Int32Array;
  /** Region adjacency: the coarse grid's neighbour rings. */
  nbrStart: Int32Array;
  nbr: Int32Array;
  /** Regions within two steps (excluding itself), ascending: gene-flow reach. */
  ring2Start: Int32Array;
  ring2: Int32Array;
}

const regionCache = new Map<number, RegionGrid>();

/** The region grid of a world of frequency f (cached; immutable). */
export function getRegionGrid(f: number): RegionGrid {
  let rg = regionCache.get(f);
  if (rg) return rg;
  const g = getGrid(f);
  const fL = Math.max(1, Math.floor(f / 4));
  const gl = getGrid(fL);
  const R = gl.N;
  const cellRegion = new Int32Array(g.N);
  const count = new Int32Array(R + 1);
  let hint = -1;
  for (let c = 0; c < g.N; c++) {
    const r = locate(gl, g.pos[c * 3], g.pos[c * 3 + 1], g.pos[c * 3 + 2], hint);
    cellRegion[c] = r;
    hint = r;
    count[r + 1]++;
  }
  for (let r = 0; r < R; r++) count[r + 1] += count[r];
  const rcStart = count.slice();
  const fill = count.slice(0, R);
  const rcCells = new Int32Array(g.N);
  for (let c = 0; c < g.N; c++) rcCells[fill[cellRegion[c]]++] = c;
  const centerCell = new Int32Array(R);
  for (let r = 0; r < R; r++) centerCell[r] = locate(g, gl.pos[r * 3], gl.pos[r * 3 + 1], gl.pos[r * 3 + 2]);
  const r2: number[] = [];
  const ring2Start = new Int32Array(R + 1);
  const mark = new Int32Array(R).fill(-1);
  for (let r = 0; r < R; r++) {
    const list: number[] = [];
    mark[r] = r;
    for (let q = gl.nbrStart[r]; q < gl.nbrStart[r + 1]; q++) {
      const m = gl.nbr[q];
      if (mark[m] !== r) { mark[m] = r; list.push(m); }
      for (let q2 = gl.nbrStart[m]; q2 < gl.nbrStart[m + 1]; q2++) {
        const m2 = gl.nbr[q2];
        if (mark[m2] !== r) { mark[m2] = r; list.push(m2); }
      }
    }
    list.sort((a, b) => a - b);
    for (const m of list) r2.push(m);
    ring2Start[r + 1] = r2.length;
  }
  rg = { fL, R, gridL: gl, cellRegion, rcStart, rcCells, centerCell, nbrStart: gl.nbrStart, nbr: gl.nbr, ring2Start, ring2: Int32Array.from(r2) };
  regionCache.set(f, rg);
  return rg;
}

/** Per-region, per-habitat climate and productivity for one life tick (index r·NHAB + h). */
export interface RegionClimate {
  /** Habitat area, m². */
  area: Float64Array;
  /** Area-weighted mean temperature, °C. */
  T: Float64Array;
  /** log10 of the area-weighted mean precipitation (mm/yr); land habitat only. */
  logP: Float64Array;
  /** Potential net primary production, gC/yr (before any producer captures it). */
  npp: Float64Array;
  /** Region mean mana (0..1). */
  mana: Float64Array;
  /** Region fraction that is land (0..1), for coastal tests. */
  landFrac: Float64Array;
  /** Majority plate of the region's cells (for tectonic speciation causes). */
  plate: Int16Array;
}

/** Miami model NPP in g dry matter per m² per year (Lieth 1975). */
export function miami(T: number, P: number): number {
  const ft = 3000 / (1 + dexp(1.315 - 0.119 * T));
  const fp = 3000 * (1 - dexp(-0.000664 * (P > 0 ? P : 0)));
  return ft < fp ? ft : fp;
}

/** Temperature-limited Miami NPP (water is never limiting at sea). */
export function miamiT(T: number): number {
  return 3000 / (1 + dexp(1.315 - 0.119 * T));
}

/** Carbon share of dry matter. */
export const C_PER_DRY = 0.45;
/** Marine production relative to the land curve (DESIGN.md §3.6). */
export const MARINE_NPP = 0.25;
/** Freshwater production relative to the land curve. */
export const FRESH_NPP = 0.5;
/** Habitat share below which a region does not offer the habitat. */
export const HAB_MIN_FRAC = 0.02;
/** Freshwater (lakes and river corridors) share below which a region has no freshwater habitat. */
export const FRESH_MIN_FRAC = 0.002;

/**
 * Marine nutrient factor of a sea cell: shelves and coasts are rich (runoff, tidal mixing,
 * coastal upwelling), the equator upwells, high latitudes mix deeply, and the subtropical gyres
 * of the open ocean are deserts.
 */
export function marineNutrient(depth: number, coastal: boolean, absLatDeg: number): number {
  let k = 1;
  if (depth < 200) k = 2.5;
  else if (coastal) k = 1.6;
  else if (absLatDeg > 12 && absLatDeg < 38) k = 0.6;
  if (absLatDeg < 6) k *= 1.4;
  k *= 1 + 0.5 * smoothstep(35, 55, absLatDeg);
  return k;
}

/** Freshwater share of a land cell carried by its river corridor (discharge in m³/s). */
export function riverShare(discharge: number): number {
  return clamp(discharge / 20000, 0, 0.03);
}

/** Per cell of a grid: |latitude| in degrees and the high-latitude mixing factor of marineNutrient. */
const latCache = new WeakMap<Grid, { absLat: Float64Array; mix: Float64Array }>();
function latFactors(g: Grid): { absLat: Float64Array; mix: Float64Array } {
  let lf = latCache.get(g);
  if (lf) return lf;
  const absLat = new Float64Array(g.N);
  const mix = new Float64Array(g.N);
  for (let c = 0; c < g.N; c++) {
    const lat = g.lat[c] / DEG;
    absLat[c] = lat < 0 ? -lat : lat;
    mix[c] = 1 + 0.5 * smoothstep(35, 55, absLat[c]);
  }
  lf = { absLat, mix };
  latCache.set(g, lf);
  return lf;
}

/** Region climate from the current cell fields. Allocation-free when `out` is given. */
export function regionClimate(w: World, rg: RegionGrid, out?: RegionClimate): RegionClimate {
  const R = rg.R;
  const rc = out ?? {
    area: new Float64Array(R * NHAB),
    T: new Float64Array(R * NHAB),
    logP: new Float64Array(R * NHAB),
    npp: new Float64Array(R * NHAB),
    mana: new Float64Array(R),
    landFrac: new Float64Array(R),
    plate: new Int16Array(R),
  };
  const g = w.grid;
  const f = w.f;
  const L = w.oceansExist ? w.seaLevel : -Infinity;
  const Rm = w.params.radiusKm * 1000;
  const m2 = Rm * Rm;
  const pc = new Int32Array(64);
  const { absLat, mix } = latFactors(g);
  for (let r = 0; r < R; r++) {
    let aM = 0, aF = 0, aL = 0, aAll = 0;
    let tM = 0, tF = 0, tL = 0, pL = 0;
    let nM = 0, nF = 0, nL = 0, mana = 0;
    pc.fill(0);
    for (let q = rg.rcStart[r]; q < rg.rcStart[r + 1]; q++) {
      const c = rg.rcCells[q];
      const a = g.area[c] * m2;
      const T = f.tempMean[c];
      aAll += a;
      mana += a * f.mana[c];
      pc[f.plate[c] & 63]++;
      if (f.elev[c] < L) {
        // sea cell
        const depth = L - f.elev[c];
        const ice = clamp(f.ice[c], 0, 1);
        aM += a;
        tM += a * T;
        // marineNutrient(depth, coastal, |lat|), with its latitude factor read from the cache and
        // the coast test only where it decides the answer
        const al = absLat[c];
        let k = 1;
        if (depth < 200) k = 2.5;
        else {
          let coastal = false;
          for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
            if (f.elev[g.nbr[q]] >= L) {
              coastal = true;
              break;
            }
          }
          if (coastal) k = 1.6;
          else if (al > 12 && al < 38) k = 0.6;
        }
        if (al < 6) k *= 1.4;
        k *= mix[c];
        nM += a * MARINE_NPP * miamiT(T) * k * (1 - 0.8 * ice);
        continue;
      }
      const P = f.precip[c] > 0 ? f.precip[c] : 0;
      if (f.lake[c] > 0.5) {
        aF += a;
        tF += a * T;
        nF += a * FRESH_NPP * miamiT(T);
        continue;
      }
      // land cell, with its river corridor as freshwater (the temperature term of miami() once)
      const rs = riverShare(f.discharge[c]);
      const iceFree = f.ice[c] < 0.5;
      const ft = rs > 0 || iceFree ? miamiT(T) : 0;
      if (rs > 0) {
        aF += a * rs;
        tF += a * rs * T;
        nF += a * rs * FRESH_NPP * ft;
      }
      aL += a;
      tL += a * T;
      pL += a * P;
      if (iceFree) {
        const fp = 3000 * (1 - dexp(-0.000664 * P));
        nL += a * (ft < fp ? ft : fp);
      }
    }
    const i = r * NHAB;
    rc.area[i] = aM >= HAB_MIN_FRAC * aAll ? aM : 0;
    rc.area[i + 1] = aF >= FRESH_MIN_FRAC * aAll ? aF : 0;
    rc.area[i + 2] = aL >= HAB_MIN_FRAC * aAll ? aL : 0;
    rc.T[i] = aM > 0 ? tM / aM : 0;
    rc.T[i + 1] = aF > 0 ? tF / aF : 0;
    rc.T[i + 2] = aL > 0 ? tL / aL : 0;
    rc.logP[i] = 0;
    rc.logP[i + 1] = 0;
    rc.logP[i + 2] = aL > 0 ? dlog10(1 + pL / aL) : 0;
    rc.npp[i] = rc.area[i] > 0 ? nM * C_PER_DRY : 0;
    rc.npp[i + 1] = rc.area[i + 1] > 0 ? nF * C_PER_DRY : 0;
    rc.npp[i + 2] = rc.area[i + 2] > 0 ? nL * C_PER_DRY : 0;
    rc.mana[r] = aAll > 0 ? mana / aAll : 0;
    rc.landFrac[r] = aAll > 0 ? aL / aAll : 0;
    let best = 0;
    for (let p = 1; p < 64; p++) if (pc[p] > pc[best]) best = p;
    rc.plate[r] = best;
  }
  return rc;
}
