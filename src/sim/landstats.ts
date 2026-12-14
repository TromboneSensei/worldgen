// Land statistics of a world: land fraction, hypsometry, land masses, coast raggedness.
// Used by scripts/worldstats.ts (tuning) and tests/unit/continents.test.ts.
import type { World } from './world.ts';

export interface LandStats {
  landFrac: number; // of the sphere's area
  hyp: number[]; // share of land per height band above sea level: <200, <500, <1k, <2k, <3k, <5k, ≥5k m
  masses: number; // land masses over 1 % of the planet
  largestShare: number; // largest land mass / all land
  ragged: number; // coastline edges / √(land cells)
}

export function landStats(w: World): LandStats {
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
  return {
    landFrac: landA / (4 * Math.PI),
    hyp: hyp.map((a) => a / Math.max(landA, 1e-12)),
    masses: big,
    largestShare: sizes.length ? sizes[0] / landA : 0,
    ragged: coastEdges / Math.max(1, Math.sqrt(landCells)),
  };
}
