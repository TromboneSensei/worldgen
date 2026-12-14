// Icosahedral geodesic grid (DESIGN.md §1.1).
// Deterministic construction using only + - * / sqrt; trig via dmath.

import { datan, datan2, dasin, dsqrt } from './dmath.ts';

export interface Grid {
  f: number;
  N: number;
  T: number; // triangle count
  pos: Float64Array; // 3N unit vectors
  pos32: Float32Array; // 3N
  lat: Float64Array; // radians
  lon: Float64Array; // radians
  east: Float64Array; // 3N
  north: Float64Array; // 3N
  area: Float64Array; // steradians per cell (sum 4π)
  nbrStart: Int32Array; // N+1
  nbr: Int32Array; // CCW rings
  tri: Int32Array; // 3T, CCW from outside
  cellTriStart: Int32Array; // N+1
  cellTri: Int32Array; // incident triangles in ring order (aligned with nbr)
  spacing: number; // mean angular spacing between neighbours (radians)
  hintRes: number;
  hintCell: Int32Array; // 6*hintRes*hintRes
}

const PHI = (1 + Math.sqrt(5)) / 2;

const ICO_V: number[][] = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
];
const ICO_F: number[][] = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

/** Factor f into subdivision steps: 3s first, then 2s. Throws if f is not 2^a·3^b. */
export function subdivisionSteps(f: number): number[] {
  const steps: number[] = [];
  let r = f;
  while (r % 3 === 0) {
    steps.push(3);
    r /= 3;
  }
  while (r % 2 === 0) {
    steps.push(2);
    r /= 2;
  }
  if (r !== 1) throw new Error(`grid frequency ${f} is not of the form 2^a*3^b`);
  return steps;
}

export function cellCount(f: number): number {
  return 10 * f * f + 2;
}

class GrowArray {
  data: Float64Array;
  length = 0;
  constructor(cap: number) {
    this.data = new Float64Array(cap);
  }
  push3(x: number, y: number, z: number): number {
    const i = this.length / 3;
    this.data[this.length++] = x;
    this.data[this.length++] = y;
    this.data[this.length++] = z;
    return i;
  }
}

function pushNormalized(arr: GrowArray, x: number, y: number, z: number): number {
  const inv = 1 / dsqrt(x * x + y * y + z * z);
  return arr.push3(x * inv, y * inv, z * inv);
}

/** Cube-map bucket of a direction at resolution res (deterministic, no trig). */
export function cubeBucket(x: number, y: number, z: number, res: number): number {
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  const az = z < 0 ? -z : z;
  let face: number;
  let u: number;
  let v: number;
  if (ax >= ay && ax >= az) {
    face = x >= 0 ? 0 : 1;
    u = y / ax;
    v = z / ax;
  } else if (ay >= az) {
    face = y >= 0 ? 2 : 3;
    u = x / ay;
    v = z / ay;
  } else {
    face = z >= 0 ? 4 : 5;
    u = x / az;
    v = y / az;
  }
  let iu = Math.floor((u + 1) * 0.5 * res);
  let iv = Math.floor((v + 1) * 0.5 * res);
  if (iu >= res) iu = res - 1;
  if (iv >= res) iv = res - 1;
  if (iu < 0) iu = 0;
  if (iv < 0) iv = 0;
  return (face * res + iv) * res + iu;
}

function bucketCenter(b: number, res: number, out: number[]): void {
  const iu = b % res;
  const iv = Math.floor(b / res) % res;
  const face = Math.floor(b / (res * res));
  const u = ((iu + 0.5) / res) * 2 - 1;
  const v = ((iv + 0.5) / res) * 2 - 1;
  let x = 0;
  let y = 0;
  let z = 0;
  const s = face % 2 === 0 ? 1 : -1;
  if (face < 2) {
    x = s;
    y = u;
    z = v;
  } else if (face < 4) {
    y = s;
    x = u;
    z = v;
  } else {
    z = s;
    x = u;
    y = v;
  }
  const inv = 1 / dsqrt(x * x + y * y + z * z);
  out[0] = x * inv;
  out[1] = y * inv;
  out[2] = z * inv;
}

export function buildGrid(f: number): Grid {
  const steps = subdivisionSteps(f);
  const Nfinal = cellCount(f);
  const verts = new GrowArray(Nfinal * 3);
  for (const v of ICO_V) pushNormalized(verts, v[0], v[1], v[2]);
  let tris: number[] = [];
  for (const face of ICO_F) {
    // ensure CCW from outside
    const [a, b, c] = face;
    const P = verts.data;
    const abx = P[b * 3] - P[a * 3], aby = P[b * 3 + 1] - P[a * 3 + 1], abz = P[b * 3 + 2] - P[a * 3 + 2];
    const acx = P[c * 3] - P[a * 3], acy = P[c * 3 + 1] - P[a * 3 + 1], acz = P[c * 3 + 2] - P[a * 3 + 2];
    const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    const d = nx * (P[a * 3] + P[b * 3] + P[c * 3]) + ny * (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) + nz * (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]);
    if (d > 0) tris.push(a, b, c);
    else tris.push(a, c, b);
  }

  const KEY = 4194304; // 2^22
  for (const k of steps) {
    const edgeCache = new Map<number, Int32Array>();
    const P = () => verts.data;
    const edgePoint = (pa: number, pb: number, t: number): number => {
      // point t steps from pa toward pb (0<t<k)
      const lo = pa < pb ? pa : pb;
      const hi = pa < pb ? pb : pa;
      const tt = pa === lo ? t : k - t;
      const key = lo * KEY + hi;
      let arr = edgeCache.get(key);
      if (!arr) {
        arr = new Int32Array(k - 1);
        for (let s = 1; s < k; s++) {
          const D = P();
          const x = D[lo * 3] * (k - s) + D[hi * 3] * s;
          const y = D[lo * 3 + 1] * (k - s) + D[hi * 3 + 1] * s;
          const z = D[lo * 3 + 2] * (k - s) + D[hi * 3 + 2] * s;
          arr[s - 1] = pushNormalized(verts, x / k, y / k, z / k);
        }
        edgeCache.set(key, arr);
      }
      return arr[tt - 1];
    };
    const newTris: number[] = [];
    const L = new Int32Array((k + 1) * (k + 1));
    for (let t = 0; t < tris.length; t += 3) {
      const A = tris[t], B = tris[t + 1], C = tris[t + 2];
      for (let j = 0; j <= k; j++) {
        for (let i = 0; i + j <= k; i++) {
          let idx: number;
          if (i === 0 && j === 0) idx = A;
          else if (i === k) idx = B;
          else if (j === k) idx = C;
          else if (j === 0) idx = edgePoint(A, B, i);
          else if (i === 0) idx = edgePoint(A, C, j);
          else if (i + j === k) idx = edgePoint(B, C, j);
          else {
            const D = P();
            const wa = k - i - j;
            const x = D[A * 3] * wa + D[B * 3] * i + D[C * 3] * j;
            const y = D[A * 3 + 1] * wa + D[B * 3 + 1] * i + D[C * 3 + 1] * j;
            const z = D[A * 3 + 2] * wa + D[B * 3 + 2] * i + D[C * 3 + 2] * j;
            idx = pushNormalized(verts, x / k, y / k, z / k);
          }
          L[j * (k + 1) + i] = idx;
        }
      }
      for (let j = 0; j < k; j++) {
        for (let i = 0; i + j < k; i++) {
          newTris.push(L[j * (k + 1) + i], L[j * (k + 1) + i + 1], L[(j + 1) * (k + 1) + i]);
          if (i + j + 1 < k) newTris.push(L[j * (k + 1) + i + 1], L[(j + 1) * (k + 1) + i + 1], L[(j + 1) * (k + 1) + i]);
        }
      }
    }
    tris = newTris;
  }

  const N = verts.length / 3;
  if (N !== Nfinal) throw new Error(`grid build produced ${N} cells, expected ${Nfinal}`);
  const T = tris.length / 3;

  // Spatial reorder by cube-map bucket (64x64 per face), stable by construction index.
  const keys = new Float64Array(N);
  const V = verts.data;
  for (let i = 0; i < N; i++) {
    keys[i] = cubeBucket(V[i * 3], V[i * 3 + 1], V[i * 3 + 2], 64) * KEY + i;
  }
  keys.sort();
  const oldOf = new Int32Array(N);
  const newOf = new Int32Array(N);
  for (let n = 0; n < N; n++) {
    const old = keys[n] % KEY;
    oldOf[n] = old;
    newOf[old] = n;
  }
  const pos = new Float64Array(N * 3);
  for (let n = 0; n < N; n++) {
    const o = oldOf[n];
    pos[n * 3] = V[o * 3];
    pos[n * 3 + 1] = V[o * 3 + 1];
    pos[n * 3 + 2] = V[o * 3 + 2];
  }
  const tri = new Int32Array(T * 3);
  for (let i = 0; i < T * 3; i++) tri[i] = newOf[tris[i]];

  // Incident triangles per cell.
  const cnt = new Int32Array(N);
  for (let i = 0; i < T * 3; i++) cnt[tri[i]]++;
  const cellTriStart = new Int32Array(N + 1);
  for (let n = 0; n < N; n++) cellTriStart[n + 1] = cellTriStart[n] + cnt[n];
  const fill = new Int32Array(N);
  const incident = new Int32Array(T * 3);
  for (let t = 0; t < T; t++) {
    for (let e = 0; e < 3; e++) {
      const v = tri[t * 3 + e];
      incident[cellTriStart[v] + fill[v]++] = t;
    }
  }

  // CCW rings by walking the triangle fan.
  const nbrStart = cellTriStart.slice();
  const nbr = new Int32Array(T * 3);
  const cellTri = new Int32Array(T * 3);
  for (let v = 0; v < N; v++) {
    const s = cellTriStart[v];
    const deg = cellTriStart[v + 1] - s;
    // for each incident triangle, the (x,y) edge opposite v in CCW order
    const xs = new Int32Array(deg);
    const ys = new Int32Array(deg);
    for (let q = 0; q < deg; q++) {
      const t = incident[s + q];
      const a = tri[t * 3], b = tri[t * 3 + 1], c = tri[t * 3 + 2];
      if (a === v) {
        xs[q] = b;
        ys[q] = c;
      } else if (b === v) {
        xs[q] = c;
        ys[q] = a;
      } else {
        xs[q] = a;
        ys[q] = b;
      }
    }
    // start at the incident triangle with the smallest index (incident list is ascending)
    let cur = 0;
    for (let q = 0; q < deg; q++) {
      nbr[s + q] = xs[cur];
      cellTri[s + q] = incident[s + cur];
      const want = ys[cur];
      let next = -1;
      for (let r = 0; r < deg; r++) {
        if (xs[r] === want) {
          next = r;
          break;
        }
      }
      if (next < 0) throw new Error('grid fan walk failed');
      cur = next;
    }
  }

  // Derived per-cell data.
  const pos32 = new Float32Array(pos);
  const lat = new Float64Array(N);
  const lon = new Float64Array(N);
  const east = new Float64Array(N * 3);
  const north = new Float64Array(N * 3);
  for (let n = 0; n < N; n++) {
    const x = pos[n * 3], y = pos[n * 3 + 1], z = pos[n * 3 + 2];
    lat[n] = dasin(z > 1 ? 1 : z < -1 ? -1 : z);
    lon[n] = datan2(y, x);
    let ex = -y, ey = x;
    const el = dsqrt(ex * ex + ey * ey);
    if (el < 1e-12) {
      ex = 1;
      ey = 0;
    } else {
      ex /= el;
      ey /= el;
    }
    east[n * 3] = ex;
    east[n * 3 + 1] = ey;
    east[n * 3 + 2] = 0;
    // north = p × east
    north[n * 3] = y * 0 - z * ey;
    north[n * 3 + 1] = z * ex - x * 0;
    north[n * 3 + 2] = x * ey - y * ex;
  }

  const area = new Float64Array(N);
  for (let t = 0; t < T; t++) {
    const a = tri[t * 3] * 3, b = tri[t * 3 + 1] * 3, c = tri[t * 3 + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const bx = pos[b], by = pos[b + 1], bz = pos[b + 2];
    const cx = pos[c], cy = pos[c + 1], cz = pos[c + 2];
    const triple = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    const den = 1 + (ax * bx + ay * by + az * bz) + (bx * cx + by * cy + bz * cz) + (cx * ax + cy * ay + cz * az);
    const E = 2 * datan((triple < 0 ? -triple : triple) / den);
    area[tri[t * 3]] += E / 3;
    area[tri[t * 3 + 1]] += E / 3;
    area[tri[t * 3 + 2]] += E / 3;
  }

  let spacingSum = 0;
  let spacingCnt = 0;
  for (let v = 0; v < N; v += Math.max(1, Math.floor(N / 2000))) {
    for (let q = nbrStart[v]; q < nbrStart[v + 1]; q++) {
      const u = nbr[q];
      const dx = pos[v * 3] - pos[u * 3], dy = pos[v * 3 + 1] - pos[u * 3 + 1], dz = pos[v * 3 + 2] - pos[u * 3 + 2];
      spacingSum += dsqrt(dx * dx + dy * dy + dz * dz);
      spacingCnt++;
    }
  }

  const grid: Grid = {
    f, N, T, pos, pos32, lat, lon, east, north, area, nbrStart, nbr, tri, cellTriStart, cellTri,
    spacing: spacingSum / spacingCnt,
    hintRes: 1,
    hintCell: new Int32Array(6),
  };

  // Locate accelerator: nearest cell to each hint-bucket centre.
  const hintRes = Math.max(1, Math.floor(dsqrt(N / 24)));
  const hintCell = new Int32Array(6 * hintRes * hintRes);
  const tmp = [0, 0, 0];
  let prev = 0;
  for (let b = 0; b < hintCell.length; b++) {
    bucketCenter(b, hintRes, tmp);
    prev = greedyNearest(grid, tmp[0], tmp[1], tmp[2], prev);
    hintCell[b] = prev;
  }
  grid.hintRes = hintRes;
  grid.hintCell = hintCell;
  return grid;
}

function greedyNearest(g: Grid, x: number, y: number, z: number, start: number): number {
  const P = g.pos;
  const NS = g.nbrStart;
  const NB = g.nbr;
  let c = start;
  let best = x * P[c * 3] + y * P[c * 3 + 1] + z * P[c * 3 + 2];
  for (;;) {
    let bestN = -1;
    for (let q = NS[c]; q < NS[c + 1]; q++) {
      const n = NB[q];
      const d = x * P[n * 3] + y * P[n * 3 + 1] + z * P[n * 3 + 2];
      if (d > best) {
        best = d;
        bestN = n;
      }
    }
    if (bestN < 0) return c;
    c = bestN;
  }
}

/** Nearest cell to a unit direction. `hint` (optional) is a nearby cell to start from. */
export function locate(g: Grid, x: number, y: number, z: number, hint = -1): number {
  const start = hint >= 0 ? hint : g.hintCell[cubeBucket(x, y, z, g.hintRes)];
  return greedyNearest(g, x, y, z, start);
}

/**
 * Containing triangle of a direction plus planar barycentric weights.
 * Returns the triangle index; weights for tri vertices 0,1,2 are written to out[0..2].
 */
export function locateTriangle(g: Grid, x: number, y: number, z: number, out: Float64Array | number[], hint = -1): number {
  const c = locate(g, x, y, z, hint);
  const P = g.pos;
  let bestT = -1;
  let bestScore = -Infinity;
  for (let q = g.cellTriStart[c]; q < g.cellTriStart[c + 1]; q++) {
    const t = g.cellTri[q];
    const a = g.tri[t * 3] * 3, b = g.tri[t * 3 + 1] * 3, d = g.tri[t * 3 + 2] * 3;
    const s1 = det(P, a, b, x, y, z);
    const s2 = det(P, b, d, x, y, z);
    const s3 = det(P, d, a, x, y, z);
    const m = s1 < s2 ? (s1 < s3 ? s1 : s3) : s2 < s3 ? s2 : s3;
    if (m > bestScore) {
      bestScore = m;
      bestT = t;
    }
  }
  barycentric(g, bestT, x, y, z, out);
  return bestT;
}

function det(P: Float64Array, a: number, b: number, x: number, y: number, z: number): number {
  // x · (A × B)
  const cx = P[a + 1] * P[b + 2] - P[a + 2] * P[b + 1];
  const cy = P[a + 2] * P[b] - P[a] * P[b + 2];
  const cz = P[a] * P[b + 1] - P[a + 1] * P[b];
  return x * cx + y * cy + z * cz;
}

/** Planar (gnomonic) barycentric coordinates of a direction in triangle t. */
export function barycentric(g: Grid, t: number, x: number, y: number, z: number, out: Float64Array | number[]): void {
  const P = g.pos;
  const a = g.tri[t * 3] * 3, b = g.tri[t * 3 + 1] * 3, c = g.tri[t * 3 + 2] * 3;
  const abx = P[b] - P[a], aby = P[b + 1] - P[a + 1], abz = P[b + 2] - P[a + 2];
  const acx = P[c] - P[a], acy = P[c + 1] - P[a + 1], acz = P[c + 2] - P[a + 2];
  const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
  const nn = nx * nx + ny * ny + nz * nz;
  const s = (P[a] * nx + P[a + 1] * ny + P[a + 2] * nz) / (x * nx + y * ny + z * nz);
  const px = x * s, py = y * s, pz = z * s;
  // weight of A = area(P,B,C)/area(A,B,C), etc.
  const wA = triArea(px, py, pz, P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2], nx, ny, nz) / nn;
  const wB = triArea(P[a], P[a + 1], P[a + 2], px, py, pz, P[c], P[c + 1], P[c + 2], nx, ny, nz) / nn;
  out[0] = wA;
  out[1] = wB;
  out[2] = 1 - wA - wB;
}

function triArea(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, nx: number, ny: number, nz: number): number {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  return nx * (uy * vz - uz * vy) + ny * (uz * vx - ux * vz) + nz * (ux * vy - uy * vx);
}

/** Cache of grids by frequency (grids are immutable). */
const gridCache = new Map<number, Grid>();
export function getGrid(f: number): Grid {
  let g = gridCache.get(f);
  if (!g) {
    g = buildGrid(f);
    gridCache.set(f, g);
  }
  return g;
}
