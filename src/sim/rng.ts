// Deterministic random numbers (DESIGN.md §1.3).
// - xoshiro128** sequential streams, seeded through SplitMix32
// - hash32: MurmurHash3-style counter hash for order-independent randomness
// Only integer ops, IEEE + - * / and dmath are used.

import { dlog, dsin, dcos, dsqrt } from './dmath.ts';

export interface WorldSeed {
  lo: number; // low 32 bits (unsigned)
  hi: number; // high 8 bits
}

export function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function murmurMix(h: number, k: number): number {
  k = Math.imul(k, 0xcc9e2d51);
  k = (k << 15) | (k >>> 17);
  k = Math.imul(k, 0x1b873593);
  h ^= k;
  h = (h << 13) | (h >>> 19);
  return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

/** Counter-based hash of up to four 32-bit words. Pure, order-independent. */
export function hash32(a: number, b = 0, c = 0, d = 0): number {
  let h = 0x9747b28c;
  h = murmurMix(h, a | 0);
  h = murmurMix(h, b | 0);
  h = murmurMix(h, c | 0);
  h = murmurMix(h, d | 0);
  h ^= 16;
  return fmix32(h);
}

/** hash32 mapped to [0, 1). */
export function hashFloat(a: number, b = 0, c = 0, d = 0): number {
  return hash32(a, b, c, d) * 2.3283064365386963e-10;
}

/** FNV-1a 32-bit over UTF-16 code units. */
export function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Stable 32-bit key for a named stream of a world. */
export function streamKey(seed: WorldSeed, name: string, sub = 0): number {
  let h = fmix32((seed.lo ^ 0x6a09e667) >>> 0);
  h = fmix32((h ^ Math.imul(seed.hi + 1, 0x9e3779b1)) >>> 0);
  h = fmix32((h ^ fnv1a(name)) >>> 0);
  h = fmix32((h ^ Math.imul(sub + 0x51ed27, 0x85ebca77)) >>> 0);
  return h;
}

function rotl(x: number, k: number): number {
  return (x << k) | (x >>> (32 - k));
}

/** xoshiro128** (Blackman & Vigna), 128-bit state, period 2^128 − 1. */
export class Rng {
  s0 = 0;
  s1 = 0;
  s2 = 0;
  s3 = 0;

  constructor(key: number) {
    // SplitMix32 expansion of the key into four state words.
    let x = key >>> 0;
    const next = () => {
      x = (x + 0x9e3779b9) | 0;
      let z = x;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
      return (z ^ (z >>> 16)) >>> 0;
    };
    this.s0 = next();
    this.s1 = next();
    this.s2 = next();
    this.s3 = next();
    if ((this.s0 | this.s1 | this.s2 | this.s3) === 0) this.s0 = 0x2545f491;
  }

  static stream(seed: WorldSeed, name: string, sub = 0): Rng {
    return new Rng(streamKey(seed, name, sub));
  }

  /** Next uint32. */
  u32(): number {
    const result = Math.imul(rotl(Math.imul(this.s1, 5), 7), 9) >>> 0;
    const t = this.s1 << 9;
    this.s2 ^= this.s0;
    this.s3 ^= this.s1;
    this.s1 ^= this.s2;
    this.s0 ^= this.s3;
    this.s2 ^= t;
    this.s3 = rotl(this.s3, 11);
    return result;
  }

  /** Uniform float in [0, 1) with 32 bits of resolution. */
  float(): number {
    return this.u32() * 2.3283064365386963e-10;
  }

  /** Uniform float in [a, b). */
  range(a: number, b: number): number {
    return a + (b - a) * this.float();
  }

  /** Uniform integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.float() * n);
  }

  /** True with probability p. */
  chance(p: number): boolean {
    return this.float() < p;
  }

  /** Standard normal deviate (Box–Muller, deterministic math). */
  normal(): number {
    let u = this.float();
    if (u < 1e-300) u = 1e-300;
    const v = this.float();
    return dsqrt(-2 * dlog(u)) * dcos(6.283185307179586 * v);
  }

  /** Point uniformly distributed on the unit sphere. */
  unitVector(out: Float64Array | number[], o = 0): void {
    const z = 2 * this.float() - 1;
    const a = 6.283185307179586 * this.float();
    const r = dsqrt(1 - z * z);
    out[o] = r * dcos(a);
    out[o + 1] = r * dsin(a);
    out[o + 2] = z;
  }

  getState(): [number, number, number, number] {
    return [this.s0 >>> 0, this.s1 >>> 0, this.s2 >>> 0, this.s3 >>> 0];
  }

  setState(s: readonly number[]): void {
    this.s0 = s[0] | 0;
    this.s1 = s[1] | 0;
    this.s2 = s[2] | 0;
    this.s3 = s[3] | 0;
  }
}

/** Smooth 3D value noise from hash32 lattice values. Deterministic, range ≈ [-1, 1]. */
export function valueNoise3(x: number, y: number, z: number, key: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const v = (dx: number, dy: number, dz: number) =>
    hash32(key, xi + dx, yi + dy, zi + dz) * 4.656612873077393e-10 - 1;
  const x00 = v(0, 0, 0) + (v(1, 0, 0) - v(0, 0, 0)) * ux;
  const x10 = v(0, 1, 0) + (v(1, 1, 0) - v(0, 1, 0)) * ux;
  const x01 = v(0, 0, 1) + (v(1, 0, 1) - v(0, 0, 1)) * ux;
  const x11 = v(0, 1, 1) + (v(1, 1, 1) - v(0, 1, 1)) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

/** Fractal sum of valueNoise3. */
export function fbm3(x: number, y: number, z: number, key: number, octaves: number): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise3(x * f, y * f, z * f, (key + Math.imul(o, 0x632be5ab)) | 0);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}
