// Exact direction → simulation-triangle lookup on the GPU and the CPU (DESIGN.md §5.1).
//
// The grid is the icosahedron subdivided recursively (steps of 3, then 2) with every new
// point normalized. In the gnomonic projection onto a triangle's own plane, each step's
// sub-triangles are exactly the planar subdivision (edge points and interior points project
// to the planar lattice points). So a direction is located by descending the steps: at each
// step take the planar barycentric coordinates in the current triangle's plane, pick the
// sub-triangle, and continue with its (normalized) corners. This needs only arithmetic; the
// final lattice coordinates index a table of cell ids. The same function runs in GLSL (terrain
// vertices, warped sampling) and in JS (picking, camera ground), so what you see is what you pick.
import { subdivisionSteps, type Grid } from '../sim/grid.ts';

const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_RAW = [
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
export const MAX_STEPS = 8;

/** Unit icosahedron vertices and the faces as the grid orders them (CCW from outside). */
export function icosahedron(): { v: number[][]; faces: number[][] } {
  const v = ICO_RAW.map((p) => {
    const l = Math.hypot(p[0], p[1], p[2]);
    return [p[0] / l, p[1] / l, p[2] / l];
  });
  const faces = ICO_F.map(([a, b, c]) => {
    const ab = [v[b][0] - v[a][0], v[b][1] - v[a][1], v[b][2] - v[a][2]];
    const ac = [v[c][0] - v[a][0], v[c][1] - v[a][1], v[c][2] - v[a][2]];
    const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const s = n[0] * (v[a][0] + v[b][0] + v[c][0]) + n[1] * (v[a][1] + v[b][1] + v[c][1]) + n[2] * (v[a][2] + v[b][2] + v[c][2]);
    return s > 0 ? [a, b, c] : [a, c, b];
  });
  return { v, faces };
}

/** Row offset of lattice point (u, v) inside one face's table (rows by v, u = 0..F−v). */
export function latIndex(F: number, face: number, u: number, v: number): number {
  const per = ((F + 1) * (F + 2)) / 2;
  return face * per + v * (F + 1) - (v * (v - 1)) / 2 + u;
}

/** Cell id of every lattice point (face, u, v), by replaying the grid's subdivision order. */
export function buildLatticeTable(g: Grid): Uint32Array {
  const F = g.f;
  const per = ((F + 1) * (F + 2)) / 2;
  const table = new Uint32Array(20 * per);
  let tris = new Int32Array(20 * 7);
  for (let f = 0; f < 20; f++) tris.set([f, 0, 0, F, 0, 0, F], f * 7);
  let count = 20;
  for (const k of subdivisionSteps(F)) {
    const next = new Int32Array(count * k * k * 7);
    let o = 0;
    for (let t = 0; t < count; t++) {
      const f = tris[t * 7], au = tris[t * 7 + 1], av = tris[t * 7 + 2], bu = tris[t * 7 + 3], bv = tris[t * 7 + 4], cu = tris[t * 7 + 5], cv = tris[t * 7 + 6];
      const Lu = (i: number, j: number) => au + ((bu - au) * i + (cu - au) * j) / k;
      const Lv = (i: number, j: number) => av + ((bv - av) * i + (cv - av) * j) / k;
      for (let j = 0; j < k; j++) {
        for (let i = 0; i + j < k; i++) {
          next.set([f, Lu(i, j), Lv(i, j), Lu(i + 1, j), Lv(i + 1, j), Lu(i, j + 1), Lv(i, j + 1)], o);
          o += 7;
          if (i + j + 1 < k) {
            next.set([f, Lu(i + 1, j), Lv(i + 1, j), Lu(i + 1, j + 1), Lv(i + 1, j + 1), Lu(i, j + 1), Lv(i, j + 1)], o);
            o += 7;
          }
        }
      }
    }
    tris = next;
    count = o / 7;
  }
  if (count !== g.T) throw new Error(`lattice replay produced ${count} triangles, grid has ${g.T}`);
  for (let t = 0; t < count; t++) {
    const f = tris[t * 7];
    for (let e = 0; e < 3; e++) table[latIndex(F, f, tris[t * 7 + 1 + e * 2], tris[t * 7 + 2 + e * 2])] = g.tri[t * 3 + e];
  }
  return table;
}

export interface Located {
  c0: number;
  c1: number;
  c2: number;
  w0: number;
  w1: number;
  w2: number;
}

/** CPU mirror of the GLSL `locateCells` (same algorithm, double precision). */
export class Lattice {
  readonly steps: number[];
  private ico = icosahedron();
  private centers: number[][];
  readonly F: number;
  readonly table: Uint32Array;
  readonly pos: Float64Array;
  constructor(F: number, table: Uint32Array, pos: Float64Array) {
    this.F = F;
    this.table = table;
    this.pos = pos;
    this.steps = subdivisionSteps(F);
    this.centers = this.ico.faces.map(([a, b, c]) => {
      const v = this.ico.v;
      const s = [v[a][0] + v[b][0] + v[c][0], v[a][1] + v[b][1] + v[c][1], v[a][2] + v[b][2] + v[c][2]];
      const l = Math.hypot(s[0], s[1], s[2]);
      return [s[0] / l, s[1] / l, s[2] / l];
    });
  }

  locate(x: number, y: number, z: number, out: Located): Located {
    let face = 0, best = -Infinity;
    for (let f = 0; f < 20; f++) {
      const c = this.centers[f];
      const d = c[0] * x + c[1] * y + c[2] * z;
      if (d > best) {
        best = d;
        face = f;
      }
    }
    const V = this.ico.v;
    const [ia, ib, ic] = this.ico.faces[face];
    let A = V[ia].slice(), B = V[ib].slice(), C = V[ic].slice();
    let au = 0, av = 0, bu = this.F, bv = 0, cu = 0, cv = this.F;
    const bary = (A: number[], B: number[], C: number[]): [number, number] => planarBary(A, B, C, x, y, z);
    for (const k of this.steps) {
      const [s, t] = bary(A, B, C);
      let i = Math.floor(s * k), j = Math.floor(t * k);
      if (i < 0) i = 0;
      if (j < 0) j = 0;
      if (i > k - 1) i = k - 1;
      if (j > k - 1 - i) j = k - 1 - i;
      const fx = s * k - i, fy = t * k - j;
      const down = i + j < k - 1 && fx + fy > 1;
      const P = (ii: number, jj: number): number[] => {
        const wa = k - ii - jj;
        const px = A[0] * wa + B[0] * ii + C[0] * jj, py = A[1] * wa + B[1] * ii + C[1] * jj, pz = A[2] * wa + B[2] * ii + C[2] * jj;
        const l = Math.hypot(px, py, pz);
        return [px / l, py / l, pz / l];
      };
      const Lu = (ii: number, jj: number) => au + ((bu - au) * ii + (cu - au) * jj) / k;
      const Lv = (ii: number, jj: number) => av + ((bv - av) * ii + (cv - av) * jj) / k;
      const corners = down ? [[i + 1, j], [i + 1, j + 1], [i, j + 1]] : [[i, j], [i + 1, j], [i, j + 1]];
      const nA = P(corners[0][0], corners[0][1]), nB = P(corners[1][0], corners[1][1]), nC = P(corners[2][0], corners[2][1]);
      const nau = Lu(corners[0][0], corners[0][1]), nav = Lv(corners[0][0], corners[0][1]);
      const nbu = Lu(corners[1][0], corners[1][1]), nbv = Lv(corners[1][0], corners[1][1]);
      const ncu = Lu(corners[2][0], corners[2][1]), ncv = Lv(corners[2][0], corners[2][1]);
      A = nA; B = nB; C = nC;
      au = nau; av = nav; bu = nbu; bv = nbv; cu = ncu; cv = ncv;
    }
    const F = this.F;
    const c0 = this.table[latIndex(F, face, Math.round(au), Math.round(av))];
    const c1 = this.table[latIndex(F, face, Math.round(bu), Math.round(bv))];
    const c2 = this.table[latIndex(F, face, Math.round(cu), Math.round(cv))];
    // weights from the true cell positions (the chord plane of the simulation triangle)
    const p = this.pos;
    const [s, t] = planarBary([p[c0 * 3], p[c0 * 3 + 1], p[c0 * 3 + 2]], [p[c1 * 3], p[c1 * 3 + 1], p[c1 * 3 + 2]], [p[c2 * 3], p[c2 * 3 + 1], p[c2 * 3 + 2]], x, y, z);
    out.c0 = c0;
    out.c1 = c1;
    out.c2 = c2;
    out.w1 = s;
    out.w2 = t;
    out.w0 = 1 - s - t;
    return out;
  }
}

/** Barycentric (on B, on C) of the ray through (x,y,z) where it meets the plane of A, B, C. */
function planarBary(A: number[], B: number[], C: number[], x: number, y: number, z: number): [number, number] {
  const e1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
  const e2 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const t = (n[0] * A[0] + n[1] * A[1] + n[2] * A[2]) / (n[0] * x + n[1] * y + n[2] * z);
  const q = [x * t - A[0], y * t - A[1], z * t - A[2]];
  const d11 = e1[0] * e1[0] + e1[1] * e1[1] + e1[2] * e1[2];
  const d12 = e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2];
  const d22 = e2[0] * e2[0] + e2[1] * e2[1] + e2[2] * e2[2];
  const b1 = q[0] * e1[0] + q[1] * e1[1] + q[2] * e1[2];
  const b2 = q[0] * e2[0] + q[1] * e2[1] + q[2] * e2[2];
  const det = d11 * d22 - d12 * d12;
  return [(b1 * d22 - b2 * d12) / det, (b2 * d11 - b1 * d12) / det];
}

/** GLSL: uniforms and `locateCells(dir, out cells, out weights)` (mirror of Lattice.locate). */
export const LATTICE_GLSL = /* glsl */ `
uniform usampler2D texLat;
uniform vec3 uIcoA[20];
uniform vec3 uIcoB[20];
uniform vec3 uIcoC[20];
uniform int uSteps[${MAX_STEPS}];
uniform int uNumSteps;
uniform int uF;
uniform sampler2D texPos;

ivec2 latUV(int face, int u, int v) {
  int per = ((uF + 1) * (uF + 2)) / 2;
  int idx = face * per + v * (uF + 1) - (v * (v - 1)) / 2 + u;
  return ivec2(idx & 1023, idx >> 10);
}
vec2 planarBary(vec3 A, vec3 B, vec3 C, vec3 d) {
  vec3 e1 = B - A, e2 = C - A;
  vec3 n = cross(e1, e2);
  vec3 q = d * (dot(n, A) / dot(n, d)) - A;
  float d11 = dot(e1, e1), d12 = dot(e1, e2), d22 = dot(e2, e2);
  float b1 = dot(q, e1), b2 = dot(q, e2);
  float det = d11 * d22 - d12 * d12;
  return vec2(b1 * d22 - b2 * d12, b2 * d11 - b1 * d12) / det;
}
// the three cells of the simulation triangle containing direction d, and d's weights on them
void locateCells(vec3 d, out uvec3 cells, out vec3 w) {
  int face = 0;
  float best = -2.0;
  for (int f = 0; f < 20; f++) {
    float s = dot(d, uIcoA[f] + uIcoB[f] + uIcoC[f]);
    if (s > best) { best = s; face = f; }
  }
  vec3 A = uIcoA[face], B = uIcoB[face], C = uIcoC[face];
  vec2 la = vec2(0.0), lb = vec2(float(uF), 0.0), lc = vec2(0.0, float(uF));
  for (int st = 0; st < ${MAX_STEPS}; st++) {
    if (st >= uNumSteps) break;
    float k = float(uSteps[st]);
    vec2 b = planarBary(A, B, C, d) * k;
    float i = clamp(floor(b.x), 0.0, k - 1.0);
    float j = clamp(floor(b.y), 0.0, k - 1.0 - i);
    bool down = i + j < k - 1.0 && (b.x - i) + (b.y - j) > 1.0;
    vec2 p0 = down ? vec2(i + 1.0, j) : vec2(i, j);
    vec2 p1 = down ? vec2(i + 1.0, j + 1.0) : vec2(i + 1.0, j);
    vec2 p2 = vec2(i, j + 1.0);
    vec3 nA = normalize(A * (k - p0.x - p0.y) + B * p0.x + C * p0.y);
    vec3 nB = normalize(A * (k - p1.x - p1.y) + B * p1.x + C * p1.y);
    vec3 nC = normalize(A * (k - p2.x - p2.y) + B * p2.x + C * p2.y);
    vec2 na = la + ((lb - la) * p0.x + (lc - la) * p0.y) / k;
    vec2 nb = la + ((lb - la) * p1.x + (lc - la) * p1.y) / k;
    vec2 nc = la + ((lb - la) * p2.x + (lc - la) * p2.y) / k;
    A = nA; B = nB; C = nC; la = na; lb = nb; lc = nc;
  }
  ivec2 ia = ivec2(floor(la + 0.5)), ib = ivec2(floor(lb + 0.5)), ic = ivec2(floor(lc + 0.5));
  cells = uvec3(texelFetch(texLat, latUV(face, ia.x, ia.y), 0).r, texelFetch(texLat, latUV(face, ib.x, ib.y), 0).r, texelFetch(texLat, latUV(face, ic.x, ic.y), 0).r);
  vec3 P0 = texelFetch(texPos, ivec2(int(cells.x & 1023u), int(cells.x >> 10u)), 0).xyz;
  vec3 P1 = texelFetch(texPos, ivec2(int(cells.y & 1023u), int(cells.y >> 10u)), 0).xyz;
  vec3 P2 = texelFetch(texPos, ivec2(int(cells.z & 1023u), int(cells.z >> 10u)), 0).xyz;
  vec2 bw = planarBary(P0, P1, P2, d);
  w = vec3(1.0 - bw.x - bw.y, bw.x, bw.y);
}
`;
