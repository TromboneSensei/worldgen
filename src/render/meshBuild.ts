// Render mesh for the globe (DESIGN.md §5). Runs in the mesh worker.
//
// Every simulation triangle is subdivided into a k×k lattice. Vertices are shared:
// the first N vertices are the cells themselves, then k−1 vertices per grid edge,
// then the interior lattice points of each triangle. A vertex is a single uint32:
//   code = tri << 10 | i << 5 | j
// meaning "in simulation triangle `tri`, lattice point (i, j)", with barycentric
// weights ((k−i−j)/k, i/k, j/k) on the triangle's three cells. Because a shared vertex
// has exactly one code, neighbouring triangles can never crack apart.

import type { Grid } from '../sim/grid.ts';

export const MAX_K = 31;
export const CHUNKS = 20;

export interface RenderMesh {
  k: number;
  vertexCount: number;
  codes: Uint32Array; // per vertex
  index: Uint32Array; // triangles, grouped by chunk
  chunkStart: Int32Array; // CHUNKS + 1 offsets into `index` (in indices)
  chunkCenter: Float32Array; // 3 per chunk, unit vectors
  chunkRadius: Float32Array; // angular radius (radians) per chunk
}

const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_V = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
];
const ICO_F = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

function faceCenters(): Float64Array {
  const out = new Float64Array(CHUNKS * 3);
  for (let f = 0; f < CHUNKS; f++) {
    let x = 0, y = 0, z = 0;
    for (const v of ICO_F[f]) {
      x += ICO_V[v][0];
      y += ICO_V[v][1];
      z += ICO_V[v][2];
    }
    const l = Math.hypot(x, y, z);
    out[f * 3] = x / l;
    out[f * 3 + 1] = y / l;
    out[f * 3 + 2] = z / l;
  }
  return out;
}

export function encodeVertex(tri: number, i: number, j: number): number {
  return ((tri << 10) | (i << 5) | j) >>> 0;
}

export function decodeVertex(code: number): [number, number, number] {
  return [code >>> 10, (code >>> 5) & 31, code & 31];
}

export function buildRenderMesh(g: Grid, k: number): RenderMesh {
  if (k < 1 || k > MAX_K) throw new Error(`render refinement k=${k} out of range`);
  if (g.T >= 1 << 22) throw new Error('grid too large for vertex encoding');
  const { N, T, tri } = g;
  const interiorPerTri = ((k - 1) * (k - 2)) / 2;
  const E = (3 * T) / 2;
  const vertexCount = N + E * (k - 1) + T * interiorPerTri;
  const codes = new Uint32Array(vertexCount);

  // corners: each cell takes the first incident triangle
  for (let c = 0; c < N; c++) {
    const t = g.cellTri[g.cellTriStart[c]];
    const corner = tri[t * 3] === c ? 0 : tri[t * 3 + 1] === c ? 1 : 2;
    codes[c] = corner === 0 ? encodeVertex(t, 0, 0) : corner === 1 ? encodeVertex(t, k, 0) : encodeVertex(t, 0, k);
  }

  // lattice coordinates of the three corners
  const CI = [0, k, 0];
  const CJ = [0, 0, k];

  // edges: key (min, max) -> base vertex; vertices run from min toward max
  const edgeBase = new Map<number, number>();
  let next = N;
  const local = new Int32Array((k + 1) * (k + 1)); // (i, j) -> vertex id for the current triangle
  const idxCount = T * k * k * 3;
  const triIndex = new Uint32Array(idxCount);

  for (let t = 0; t < T; t++) {
    const c = [tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]];
    local.fill(-1);
    local[0 * (k + 1) + 0] = c[0];
    local[k * (k + 1) + 0] = c[1];
    local[0 * (k + 1) + k] = c[2];
    for (let e = 0; e < 3; e++) {
      const ea = e;
      const eb = (e + 1) % 3;
      const a = c[ea];
      const b = c[eb];
      const lo = a < b ? a : b;
      const hi = a < b ? b : a;
      const key = lo * N + hi;
      let base = edgeBase.get(key);
      const fresh = base === undefined;
      if (fresh) {
        base = next;
        next += k - 1;
        edgeBase.set(key, base);
      }
      for (let s = 1; s < k; s++) {
        // vertex s steps from lo toward hi
        const fromA = a === lo ? s : k - s;
        const i = CI[ea] + ((CI[eb] - CI[ea]) * fromA) / k;
        const j = CJ[ea] + ((CJ[eb] - CJ[ea]) * fromA) / k;
        const v = (base as number) + s - 1;
        local[i * (k + 1) + j] = v;
        if (fresh) codes[v] = encodeVertex(t, i, j);
      }
    }
    for (let i = 1; i < k; i++) {
      for (let j = 1; i + j < k; j++) {
        const v = next++;
        local[i * (k + 1) + j] = v;
        codes[v] = encodeVertex(t, i, j);
      }
    }
    let o = t * k * k * 3;
    for (let i = 0; i < k; i++) {
      for (let j = 0; i + j < k; j++) {
        const v00 = local[i * (k + 1) + j];
        const v10 = local[(i + 1) * (k + 1) + j];
        const v01 = local[i * (k + 1) + j + 1];
        triIndex[o++] = v00;
        triIndex[o++] = v10;
        triIndex[o++] = v01;
        if (i + j < k - 1) {
          const v11 = local[(i + 1) * (k + 1) + j + 1];
          triIndex[o++] = v10;
          triIndex[o++] = v11;
          triIndex[o++] = v01;
        }
      }
    }
  }
  if (next !== vertexCount) throw new Error(`mesh vertex count mismatch ${next} != ${vertexCount}`);

  // chunks: nearest icosahedron face centre of each triangle's centroid
  const centers = faceCenters();
  const chunkOf = new Uint8Array(T);
  const counts = new Int32Array(CHUNKS);
  const P = g.pos;
  const cosMin = new Float64Array(CHUNKS).fill(1);
  for (let t = 0; t < T; t++) {
    const a = tri[t * 3] * 3, b = tri[t * 3 + 1] * 3, d = tri[t * 3 + 2] * 3;
    const x = P[a] + P[b] + P[d], y = P[a + 1] + P[b + 1] + P[d + 1], z = P[a + 2] + P[b + 2] + P[d + 2];
    let best = 0, bestDot = -Infinity;
    for (let f = 0; f < CHUNKS; f++) {
      const dd = x * centers[f * 3] + y * centers[f * 3 + 1] + z * centers[f * 3 + 2];
      if (dd > bestDot) {
        bestDot = dd;
        best = f;
      }
    }
    chunkOf[t] = best;
    counts[best]++;
    for (const q of [a, b, d]) {
      const cd = P[q] * centers[best * 3] + P[q + 1] * centers[best * 3 + 1] + P[q + 2] * centers[best * 3 + 2];
      if (cd < cosMin[best]) cosMin[best] = cd;
    }
  }
  const per = k * k * 3;
  const chunkStart = new Int32Array(CHUNKS + 1);
  for (let f = 0; f < CHUNKS; f++) chunkStart[f + 1] = chunkStart[f] + counts[f] * per;
  const fill = chunkStart.slice(0, CHUNKS);
  const index = new Uint32Array(idxCount);
  for (let t = 0; t < T; t++) {
    const dst = fill[chunkOf[t]];
    index.set(triIndex.subarray(t * per, (t + 1) * per), dst);
    fill[chunkOf[t]] += per;
  }
  const chunkRadius = new Float32Array(CHUNKS);
  for (let f = 0; f < CHUNKS; f++) chunkRadius[f] = Math.acos(Math.max(-1, Math.min(1, cosMin[f])));
  return { k, vertexCount, codes, index, chunkStart, chunkCenter: new Float32Array(centers), chunkRadius };
}
