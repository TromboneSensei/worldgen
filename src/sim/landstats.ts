// Land statistics of a world: land fraction, hypsometry, land masses, coast raggedness.
// Used by scripts/worldstats.ts (tuning) and tests/unit/continents.test.ts.
import { MinHeap } from './heap.ts';
import type { World } from './world.ts';

export interface LandStats {
  landFrac: number; // of the sphere's area
  hyp: number[]; // share of land per height band above sea level: <200, <500, <1k, <2k, <3k, <5k, ≥5k m
  masses: number; // land masses over 1 % of the planet
  largestShare: number; // largest land mass / all land
  ragged: number; // coastline edges / √(land cells)
  medianElev: number; // m above sea level, area-weighted
  meanElev: number; // m above sea level, area-weighted
  above3k: number; // share of land ≥ 3 km
  /** Share of land whose drainage ends in a closed basin instead of the sea (0 until §3.3 water-balance lakes). */
  endorheic: number;
  /** Lake surface ÷ land area (target 1–3 %). */
  lakeShare: number;
  /**
   * Mean precipitation 1,500–2,500 km from the sea ÷ within one cell of it, on land at 35–60° latitude
   * (the westerlies), or NaN when either set is empty. Target ≥ 0.45 (DESIGN.md §3.1a).
   */
  interiorRatio: number;
  /**
   * Largest connected body of continental crust (shelves included) ÷ all continental crust. A
   * supercontinent is assembled while this is ≥ 0.75 (DESIGN.md §3.1a).
   */
  largestCrustShare: number;
  /** Greatest distance from the sea over land (km); Earth's pole of inaccessibility ≈ 2,500 km. */
  maxInlandKm: number;
}

/** Radius in km of the world's planet (for distances in diagnostics). */
const EARTH_KM = 6371;

export function landStats(w: World, radiusKm = EARTH_KM): LandStats {
  const g = w.grid;
  const N = g.N;
  const e = w.f.elev;
  const L = w.seaLevel;
  const land = new Uint8Array(N);
  let landA = 0;
  const bins = [200, 500, 1000, 2000, 3000, 5000];
  const hyp = new Array(bins.length + 1).fill(0);
  for (let c = 0; c < N; c++) {
    if (e[c] < L) continue;
    land[c] = 1;
    landA += g.area[c];
    const h = e[c] - L;
    let b = 0;
    while (b < bins.length && h >= bins[b]) b++;
    hyp[b] += g.area[c];
  }
  // land masses (flood fill)
  const comp = new Int32Array(N).fill(-1);
  const sizes: number[] = [];
  for (let c = 0; c < N; c++) {
    if (!land[c] || comp[c] >= 0) continue;
    const id = sizes.length;
    let a = 0;
    const stack = [c];
    comp[c] = id;
    while (stack.length) {
      const x = stack.pop() as number;
      a += g.area[x];
      for (let q = g.nbrStart[x]; q < g.nbrStart[x + 1]; q++) {
        const n = g.nbr[q];
        if (land[n] && comp[n] < 0) {
          comp[n] = id;
          stack.push(n);
        }
      }
    }
    sizes.push(a);
  }
  sizes.sort((a, b) => b - a);
  const big = sizes.filter((a) => a > 0.01 * 4 * Math.PI).length; // masses over 1 % of the planet
  // coast raggedness: coastline edges / sqrt(land cells) (a disc of n cells has ~ 2*sqrt(pi*n)*~1.1)
  let coastEdges = 0, landCells = 0;
  for (let c = 0; c < N; c++) {
    if (!land[c]) continue;
    landCells++;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) if (!land[g.nbr[q]]) coastEdges++;
  }
  // exact median and mean of land height (area-weighted)
  const landIdx: number[] = [];
  let meanA = 0;
  for (let c = 0; c < N; c++) if (land[c]) { landIdx.push(c); meanA += (e[c] - L) * g.area[c]; }
  landIdx.sort((a, b) => e[a] - e[b] || a - b);
  let acc = 0, median = 0;
  for (const c of landIdx) {
    acc += g.area[c];
    if (acc >= landA / 2) { median = e[c] - L; break; }
  }
  // closed drainage: follow flowTo from each land cell; a path that ends on land is endorheic
  let endoA = 0;
  const endo = new Int8Array(N).fill(-1); // -1 unknown, 0 reaches the sea, 1 closed
  for (const c0 of landIdx) {
    const path: number[] = [];
    let c = c0, res = 0;
    for (let steps = 0; ; steps++) {
      if (endo[c] >= 0) { res = endo[c]; break; }
      if (!land[c]) { res = 0; break; }
      path.push(c);
      const t = w.f.flowTo[c];
      if (t < 0 || steps > N) { res = 1; break; }
      c = t;
    }
    for (const x of path) endo[x] = res;
    if (res === 1) endoA += g.area[c0];
  }
  // distance from the sea over land (km), multi-source Dijkstra on cell centres
  const dist = new Float64Array(N).fill(Infinity);
  const heap = new MinHeap(N);
  for (let c = 0; c < N; c++) if (!land[c]) { dist[c] = 0; heap.push(0, c); }
  while (heap.size > 0) {
    const c = heap.pop();
    const d = heap.topKey;
    if (d > dist[c]) continue;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      if (!land[n]) continue;
      const dx = g.pos[n * 3] - g.pos[c * 3], dy = g.pos[n * 3 + 1] - g.pos[c * 3 + 1], dz = g.pos[n * 3 + 2] - g.pos[c * 3 + 2];
      const nd = d + Math.sqrt(dx * dx + dy * dy + dz * dz) * radiusKm;
      if (nd < dist[n]) { dist[n] = nd; heap.push(nd, n); }
    }
  }
  const cellKm = g.spacing * radiusKm;
  let coastP = 0, coastA = 0, inP = 0, inA = 0, maxInland = 0;
  for (const c of landIdx) if (dist[c] > maxInland && dist[c] < Infinity) maxInland = dist[c];
  for (const c of landIdx) {
    const lat = Math.abs(g.lat[c]) * (180 / Math.PI);
    if (lat < 35 || lat > 60) continue;
    if (dist[c] <= cellKm * 1.05) { coastP += w.f.precip[c] * g.area[c]; coastA += g.area[c]; }
    else if (dist[c] >= 1500 && dist[c] <= 2500) { inP += w.f.precip[c] * g.area[c]; inA += g.area[c]; }
  }
  // connected continental crust
  const ct = w.f.crustType;
  const seen = new Uint8Array(N);
  let crustA = 0, crustMax = 0;
  for (let c = 0; c < N; c++) {
    if (!ct[c] || seen[c]) continue;
    let a = 0;
    const st = [c];
    seen[c] = 1;
    while (st.length) {
      const x = st.pop() as number;
      a += g.area[x];
      for (let q = g.nbrStart[x]; q < g.nbrStart[x + 1]; q++) {
        const n = g.nbr[q];
        if (ct[n] && !seen[n]) { seen[n] = 1; st.push(n); }
      }
    }
    crustA += a;
    if (a > crustMax) crustMax = a;
  }
  let lakeA = 0;
  for (const c of landIdx) if (w.f.lake[c] > 0.5) lakeA += g.area[c];
  return {
    lakeShare: landA > 0 ? lakeA / landA : 0,
    largestCrustShare: crustA > 0 ? crustMax / crustA : 0,
    maxInlandKm: maxInland,
    medianElev: median,
    meanElev: landA > 0 ? meanA / landA : 0,
    above3k: (hyp[5] + hyp[6]) / Math.max(landA, 1e-12),
    endorheic: landA > 0 ? endoA / landA : 0,
    interiorRatio: coastA > 0 && inA > 0 && coastP > 0 ? inP / inA / (coastP / coastA) : NaN,
    landFrac: landA / (4 * Math.PI),
    hyp: hyp.map((a) => a / Math.max(landA, 1e-12)),
    masses: big,
    largestShare: sizes.length ? sizes[0] / landA : 0,
    ragged: coastEdges / Math.max(1, Math.sqrt(landCells)),
  };
}
