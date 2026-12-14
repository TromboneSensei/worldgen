// The displayed terrain height (DESIGN.md §5.1): one function, in GLSL for drawing and in JS for
// picking and the camera, so what is drawn is what is picked.
//
//   1. Domain warp: the sampling direction is pushed sideways by a fractal noise vector field, so
//      the linear interpolation of the simulation fields bends into fractal coastlines, ridges and
//      valleys instead of following the grid's straight triangle edges.
//   2. The simulation fields are interpolated (exact cell lookup, lattice.ts) at the warped direction.
//   3. Relief: land heights above sea level are scaled by (1 + s·ridged noise), s from the
//      simulation's roughness; sea floor by a gentle ±15 %. The factor is always positive, so the
//      sign of (height − sea level) — land or sea — is exactly the interpolated simulation's.
//   4. With water shown, the displayed surface is max(height, sea level).
import { Lattice, type Located } from './lattice.ts';
import { EDGE0 } from './cdlod.ts';

export interface TerrainParams {
  warpFreq: number; // per radian
  warpAmp: number; // radians
  warpOct: number;
  reliefFreq: number; // per radian
  reliefOct: number;
}

/** Noise scales follow the simulation's cell spacing. */
export function terrainParams(f: number): TerrainParams {
  const sp = EDGE0 / f;
  return { warpFreq: 0.6 / sp, warpAmp: 0.3 * sp, warpOct: 5, reliefFreq: 1.6 / sp, reliefOct: 5 };
}

export const MAX_OCT = 6;
const WARP_OFF = [17.3, 5.1, 9.7];
const RELIEF_OFF = [31.7, 11.3, 23.9];
const OCT_OFF = [7.1, 3.3, 5.7];
const OCEAN_OFF = [3.9, 41.7, 13.1];
const WARP_LAC = 2.03;
const RELIEF_LAC = 2.07;

/** GLSL (needs COMMON's noised and LATTICE_GLSL): warp, relief and the height function. */
export const TERRAIN_GLSL = /* glsl */ `
uniform sampler2D texA0;
uniform sampler2D texA1;
uniform sampler2D texB0;
uniform sampler2D texB1;
uniform float uBlend;
uniform float uWarpFreq;
uniform float uWarpAmp;
uniform int uWarpOct;
uniform float uReliefFreq;
uniform int uReliefOct;
uniform float uFade;
uniform float uSea;
uniform float uExag;
uniform float uRadiusM;
uniform float uOceans;

vec3 warpDir(vec3 d) {
  vec3 s = vec3(0.0);
  float f = uWarpFreq, a = 1.0;
  for (int o = 0; o < ${MAX_OCT}; o++) {
    if (o >= uWarpOct) break;
    s += noised(d * f + vec3(${WARP_OFF.join(', ')}) + float(o) * vec3(${OCT_OFF.join(', ')})).yzw * a;
    f *= ${WARP_LAC.toFixed(2)};
    a *= 0.5;
  }
  s -= d * dot(s, d);
  return normalize(d + s * uWarpAmp);
}
float ridged(vec3 d) {
  float s = 0.0, f = uReliefFreq, a = 0.5;
  for (int o = 0; o < ${MAX_OCT}; o++) {
    if (o >= uReliefOct) break;
    float n = noised(d * f + vec3(${RELIEF_OFF.join(', ')}) + float(o) * vec3(${OCT_OFF.join(', ')})).x;
    s += a * (0.7 - 4.0 * abs(n));
    f *= ${RELIEF_LAC.toFixed(2)};
    a *= 0.5;
  }
  return clamp(s, -1.0, 1.0);
}
float relief(vec3 d, float h, float rough) {
  float x = h - uSea;
  if (x >= 0.0) return uSea + x * (1.0 + uFade * (0.25 + 0.5 * rough) * ridged(d));
  float n = noised(d * uReliefFreq * 0.5 + vec3(${OCEAN_OFF.join(', ')})).x;
  return uSea + x * (1.0 + uFade * 0.15 * clamp(2.0 * n, -1.0, 1.0));
}
ivec2 cellUV2(uint c) { return ivec2(int(c & 1023u), int(c >> 10u)); }
vec4 fieldA(uint c) { ivec2 u = cellUV2(c); return mix(texelFetch(texA0, u, 0), texelFetch(texA1, u, 0), uBlend); }
vec4 fieldB(uint c) { ivec2 u = cellUV2(c); return mix(texelFetch(texB0, u, 0), texelFetch(texB1, u, 0), uBlend); }
// relief height (m, sea not flattened) at direction d
float terrainH(vec3 d) {
  uvec3 c; vec3 w;
  locateCells(warpDir(d), c, w);
  vec4 a0 = fieldA(c.x), a1 = fieldA(c.y), a2 = fieldA(c.z);
  float h = w.x * a0.x + w.y * a1.x + w.z * a2.x;
  float r = w.x * fieldB(c.x).w + w.y * fieldB(c.y).w + w.z * fieldB(c.z).w;
  return relief(d, h, r);
}
// displayed radius for a relief height, with a given exaggeration
float shownR(float hp, float exag) {
  float hs = uOceans > 0.5 ? max(hp, uSea) : hp;
  return 1.0 + uFade * exag * (hs - uSea) / uRadiusM;
}
`;

// ---- JS mirror -------------------------------------------------------------------------------

const u32 = (x: number) => x >>> 0;
const pv = new Uint32Array(3);
function pcg3d(x: number, y: number, z: number): Uint32Array {
  let a = u32(Math.imul(x, 1664525) + 1013904223);
  let b = u32(Math.imul(y, 1664525) + 1013904223);
  let c = u32(Math.imul(z, 1664525) + 1013904223);
  a = u32(a + Math.imul(b, c));
  b = u32(b + Math.imul(c, a));
  c = u32(c + Math.imul(a, b));
  a ^= a >>> 16;
  b ^= b >>> 16;
  c ^= c >>> 16;
  a = u32(a + Math.imul(b, c));
  b = u32(b + Math.imul(c, a));
  c = u32(c + Math.imul(a, b));
  pv[0] = a;
  pv[1] = b;
  pv[2] = c;
  return pv;
}
const G = new Float64Array(24);
function hgrad(ix: number, iy: number, iz: number, o: number): void {
  const h = pcg3d(u32(ix + 32768), u32(iy + 32768), u32(iz + 32768));
  G[o] = (h[0] >>> 8) * (2 / 16777215) - 1;
  G[o + 1] = (h[1] >>> 8) * (2 / 16777215) - 1;
  G[o + 2] = (h[2] >>> 8) * (2 / 16777215) - 1;
}

/** Gradient noise with derivatives: out = [value, d/dx, d/dy, d/dz] (mirror of GLSL noised). */
export function noised(x: number, y: number, z: number, out: Float64Array): Float64Array {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const dux = 30 * fx * fx * (fx * (fx - 2) + 1);
  const duy = 30 * fy * fy * (fy * (fy - 2) + 1);
  const duz = 30 * fz * fz * (fz * (fz - 2) + 1);
  hgrad(ix, iy, iz, 0); // a
  hgrad(ix + 1, iy, iz, 3); // b
  hgrad(ix, iy + 1, iz, 6); // c
  hgrad(ix + 1, iy + 1, iz, 9); // d
  hgrad(ix, iy, iz + 1, 12); // e
  hgrad(ix + 1, iy, iz + 1, 15); // f
  hgrad(ix, iy + 1, iz + 1, 18); // g
  hgrad(ix + 1, iy + 1, iz + 1, 21); // h
  const dot = (o: number, ox: number, oy: number, oz: number) => G[o] * (fx - ox) + G[o + 1] * (fy - oy) + G[o + 2] * (fz - oz);
  const va = dot(0, 0, 0, 0), vb = dot(3, 1, 0, 0), vc = dot(6, 0, 1, 0), vd = dot(9, 1, 1, 0);
  const ve = dot(12, 0, 0, 1), vf = dot(15, 1, 0, 1), vg = dot(18, 0, 1, 1), vh = dot(21, 1, 1, 1);
  const k0 = va - vb - vc + vd, k1 = va - vc - ve + vg, k2 = va - vb - ve + vf, k3 = -va + vb + vc - vd + ve - vf - vg + vh;
  out[0] = va + ux * (vb - va) + uy * (vc - va) + uz * (ve - va) + ux * uy * k0 + uy * uz * k1 + uz * ux * k2 + ux * uy * uz * k3;
  for (let q = 0; q < 3; q++) {
    const ga = G[q], gb = G[3 + q], gc = G[6 + q], gd = G[9 + q], ge = G[12 + q], gf = G[15 + q], gg = G[18 + q], gh = G[21 + q];
    let d = ga + ux * (gb - ga) + uy * (gc - ga) + uz * (ge - ga)
      + ux * uy * (ga - gb - gc + gd) + uy * uz * (ga - gc - ge + gg) + uz * ux * (ga - gb - ge + gf)
      + ux * uy * uz * (-ga + gb + gc - gd + ge - gf - gg + gh);
    // du * (vec3(vb - va, vc - va, ve - va) + u.yzx * (k0, k1, k2) + u.zxy * (k2, k0, k1) + u.yzx * u.zxy * k3)
    if (q === 0) d += dux * (vb - va + uy * k0 + uz * k2 + uy * uz * k3);
    else if (q === 1) d += duy * (vc - va + uz * k1 + ux * k0 + uz * ux * k3);
    else d += duz * (ve - va + ux * k2 + uy * k1 + ux * uy * k3);
    out[1 + q] = d;
  }
  return out;
}

export interface TerrainSample {
  h: number; // relief height, m (not flattened)
  shown: number; // displayed height above sea level, m (flattened when water is shown)
  loc: Located;
}

/** CPU mirror of TERRAIN_GLSL over the current frame's fields. */
export class TerrainSampler {
  lattice: Lattice;
  p: TerrainParams;
  texA: Float32Array | null = null; // RGBA per cell: elevation, …
  texB: Float32Array | null = null; // RGBA per cell: …, roughness
  sea = 0;
  exag = 10;
  radiusM = 6.371e6;
  oceans = true;
  fade = 1;
  private n = new Float64Array(4);
  private loc: Located = { c0: 0, c1: 0, c2: 0, w0: 1, w1: 0, w2: 0 };

  constructor(lattice: Lattice, p: TerrainParams) {
    this.lattice = lattice;
    this.p = p;
  }

  warp(x: number, y: number, z: number, out: number[]): number[] {
    const p = this.p;
    let sx = 0, sy = 0, sz = 0, f = p.warpFreq, a = 1;
    for (let o = 0; o < p.warpOct; o++) {
      const n = noised(x * f + WARP_OFF[0] + o * OCT_OFF[0], y * f + WARP_OFF[1] + o * OCT_OFF[1], z * f + WARP_OFF[2] + o * OCT_OFF[2], this.n);
      sx += n[1] * a;
      sy += n[2] * a;
      sz += n[3] * a;
      f *= WARP_LAC;
      a *= 0.5;
    }
    const dd = sx * x + sy * y + sz * z;
    sx -= x * dd;
    sy -= y * dd;
    sz -= z * dd;
    const wx = x + sx * p.warpAmp, wy = y + sy * p.warpAmp, wz = z + sz * p.warpAmp;
    const l = Math.hypot(wx, wy, wz);
    out[0] = wx / l;
    out[1] = wy / l;
    out[2] = wz / l;
    return out;
  }

  ridged(x: number, y: number, z: number): number {
    const p = this.p;
    let s = 0, f = p.reliefFreq, a = 0.5;
    for (let o = 0; o < p.reliefOct; o++) {
      const n = noised(x * f + RELIEF_OFF[0] + o * OCT_OFF[0], y * f + RELIEF_OFF[1] + o * OCT_OFF[1], z * f + RELIEF_OFF[2] + o * OCT_OFF[2], this.n)[0];
      s += a * (0.7 - 4 * Math.abs(n));
      f *= RELIEF_LAC;
      a *= 0.5;
    }
    return Math.max(-1, Math.min(1, s));
  }

  relief(x: number, y: number, z: number, h: number, rough: number): number {
    const d = h - this.sea;
    if (d >= 0) return this.sea + d * (1 + this.fade * (0.25 + 0.5 * rough) * this.ridged(x, y, z));
    const f = this.p.reliefFreq * 0.5;
    const n = noised(x * f + OCEAN_OFF[0], y * f + OCEAN_OFF[1], z * f + OCEAN_OFF[2], this.n)[0];
    return this.sea + d * (1 + this.fade * 0.15 * Math.max(-1, Math.min(1, 2 * n)));
  }

  private wd = [0, 0, 0];
  /** Height at a unit planet-fixed direction. The returned object is reused. */
  sample(x: number, y: number, z: number): TerrainSample {
    const A = this.texA, B = this.texB;
    const w = this.warp(x, y, z, this.wd);
    const L = this.lattice.locate(w[0], w[1], w[2], this.loc);
    let h = 0, r = 0;
    if (A && B) {
      h = L.w0 * A[L.c0 * 4] + L.w1 * A[L.c1 * 4] + L.w2 * A[L.c2 * 4];
      r = L.w0 * B[L.c0 * 4 + 3] + L.w1 * B[L.c1 * 4 + 3] + L.w2 * B[L.c2 * 4 + 3];
    }
    const hp = A ? this.relief(x, y, z, h, r) : this.sea;
    this.out.h = hp;
    this.out.shown = (this.oceans ? Math.max(hp, this.sea) : hp) - this.sea;
    this.out.loc = L;
    return this.out;
  }
  private out: TerrainSample = { h: 0, shown: 0, loc: this.loc };

  /** Displayed radius (planet radii) at a unit planet-fixed direction. */
  radius(x: number, y: number, z: number): number {
    return 1 + (this.fade * this.exag * this.sample(x, y, z).shown) / this.radiusM;
  }

  /** Highest possible displayed radius (for ray bounds and the camera's near plane). */
  maxRadius(maxElev: number): number {
    return 1 + (this.fade * this.exag * Math.max(0, 1.75 * (maxElev - this.sea))) / this.radiusM;
  }

  /**
   * First hit of a ray (planet-fixed frame) with the displayed surface, as the distance along the
   * unit ray direction, or −1 when it misses. Marches from where the ray enters the bounding
   * sphere, then refines the crossing by bisection.
   */
  intersect(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, rMax: number): number {
    const b = ox * dx + oy * dy + oz * dz;
    const c = ox * ox + oy * oy + oz * oz - rMax * rMax;
    const disc = b * b - c;
    if (disc < 0) return -1;
    const sq = Math.sqrt(disc);
    let t = Math.max(0, -b - sq);
    const tEnd = -b + sq;
    if (tEnd <= 0) return -1;
    const above = (tt: number) => {
      const px = ox + dx * tt, py = oy + dy * tt, pz = oz + dz * tt;
      const l = Math.hypot(px, py, pz);
      return l - this.radius(px / l, py / l, pz / l);
    };
    let prevT = t;
    let prev = above(t);
    if (prev <= 0) return t;
    const minStep = Math.max(1e-6, (tEnd - t) * 1e-4);
    for (let i = 0; i < 600 && t < tEnd; i++) {
      // the height above ground bounds how far the ray can go before it can touch the surface
      // only if slopes are gentle; half of it keeps steep exaggerated relief from being skipped
      t = Math.min(tEnd, t + Math.max(minStep, prev * 0.5));
      const cur = above(t);
      if (cur <= 0) {
        let lo = prevT, hi = t;
        for (let k = 0; k < 30; k++) {
          const mid = (lo + hi) / 2;
          if (above(mid) > 0) lo = mid;
          else hi = mid;
        }
        return hi;
      }
      prevT = t;
      prev = cur;
    }
    return -1;
  }

  /**
   * The simulation cell shown at a direction: among the three cells whose values are blended
   * there, the heaviest one whose land or sea matches what is drawn.
   */
  pickCell(x: number, y: number, z: number, oceansExist: boolean): number {
    const s = this.sample(x, y, z);
    const L = s.loc;
    const A = this.texA;
    const cells = [L.c0, L.c1, L.c2];
    const ws = [L.w0, L.w1, L.w2];
    const wantWater = oceansExist && s.h < this.sea;
    let best = -1, bestW = -Infinity;
    for (let i = 0; i < 3; i++) {
      const water = A ? oceansExist && A[cells[i] * 4] < this.sea : false;
      if (A && water !== wantWater) continue;
      if (ws[i] > bestW) {
        bestW = ws[i];
        best = cells[i];
      }
    }
    if (best >= 0) return best;
    return ws[0] >= ws[1] && ws[0] >= ws[2] ? L.c0 : ws[1] >= ws[2] ? L.c1 : L.c2;
  }
}
