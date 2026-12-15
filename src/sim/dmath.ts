// Deterministic math (DESIGN.md §1.4).
// Built only from operations ECMAScript specifies exactly: + - * / Math.sqrt,
// Math.floor/round/abs/min/max, and DataView bit manipulation.
// Algorithms follow fdlibm (Sun Microsystems), reimplemented in TypeScript.

const buf = new DataView(new ArrayBuffer(8));

export const PI = 3.141592653589793;
export const TAU = 6.283185307179586;
export const HALF_PI = 1.5707963267948966;
export const DEG = PI / 180;

export const dsqrt = Math.sqrt;

function highWord(x: number): number {
  buf.setFloat64(0, x);
  return buf.getInt32(0);
}

/** 2^k as an exact double (k integer). */
function pow2(k: number): number {
  if (k > 1023) return Infinity;
  if (k >= -1022) {
    buf.setInt32(0, (k + 1023) << 20);
    buf.setInt32(4, 0);
    return buf.getFloat64(0);
  }
  if (k < -1074) return 0;
  // subnormal: 2^k = 2^(k+64) * 2^-64, both exact
  return pow2(k + 64) * 5.421010862427522e-20;
}

/** 2^k for k = −1022..1023 (index k + 1022), each exact: dexp's scaling without a DataView round trip. */
const POW2 = new Float64Array(2046);
for (let k = -1022; k <= 1023; k++) POW2[k + 1022] = pow2(k);

function scalbn(y: number, k: number): number {
  if (k > 1023) return y * pow2(1023) * pow2(k - 1023);
  if (k < -1022) return y * pow2(-1022) * pow2(k + 1022);
  return y * pow2(k);
}

// ---------- sin / cos ----------
const S1 = -1.66666666666666324348e-1;
const S2 = 8.33333333332248946124e-3;
const S3 = -1.98412698298579493134e-4;
const S4 = 2.75573137070700676789e-6;
const S5 = -2.50507602534068634195e-8;
const S6 = 1.58969099521155010221e-10;
const C1 = 4.16666666666666019037e-2;
const C2 = -1.38888888888741095749e-3;
const C3 = 2.48015872894767294178e-5;
const C4 = -2.75573143513906633035e-7;
const C5 = 2.08757232129817482790e-9;
const C6 = -1.13596475577881948265e-11;

function kSin(x: number): number {
  const z = x * x;
  return x + x * z * (S1 + z * (S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)))));
}
function kCos(x: number): number {
  const z = x * x;
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  return 1 - 0.5 * z + z * r;
}

const INV_PIO2 = 6.36619772367581382433e-1;
const PIO2_1 = 1.57079632673412561417;
const PIO2_1T = 6.07710050650619224932e-11;

let reduceQuadrant = 0;
/** Reduces x to r in [-pi/4, pi/4], sets reduceQuadrant = n mod 4. */
function reduce(x: number): number {
  if (x > -0.7853981633974483 && x < 0.7853981633974483) {
    reduceQuadrant = 0;
    return x;
  }
  if (x > 1e9 || x < -1e9) {
    // Coarse pre-reduction for huge arguments (never used by the simulation).
    x = x - TAU * Math.round(x / TAU);
  }
  const n = Math.round(x * INV_PIO2);
  const r = x - n * PIO2_1 - n * PIO2_1T;
  reduceQuadrant = ((n % 4) + 4) % 4;
  return r;
}

export function dsin(x: number): number {
  if (x !== x || x === Infinity || x === -Infinity) return NaN;
  const r = reduce(x);
  switch (reduceQuadrant) {
    case 0:
      return kSin(r);
    case 1:
      return kCos(r);
    case 2:
      return -kSin(r);
    default:
      return -kCos(r);
  }
}

export function dcos(x: number): number {
  if (x !== x || x === Infinity || x === -Infinity) return NaN;
  const r = reduce(x);
  switch (reduceQuadrant) {
    case 0:
      return kCos(r);
    case 1:
      return -kSin(r);
    case 2:
      return -kCos(r);
    default:
      return kSin(r);
  }
}

export function dtan(x: number): number {
  return dsin(x) / dcos(x);
}

// ---------- exp / log ----------
const LN2_HI = 6.93147180369123816490e-1;
const LN2_LO = 1.90821492927058770002e-10;
const INV_LN2 = 1.44269504088896338700;
const P1 = 1.66666666666666019037e-1;
const P2 = -2.77777777770155933842e-3;
const P3 = 6.61375632143793436117e-5;
const P4 = -1.65339022054652515390e-6;
const P5 = 4.13813679705723846039e-8;

export function dexp(x: number): number {
  if (x !== x) return NaN;
  if (x > 709.782712893384) return Infinity;
  if (x < -745.1332191019411) return 0;
  if (x > -3.725290298461914e-9 && x < 3.725290298461914e-9) return 1 + x;
  const k = Math.round(x * INV_LN2);
  const hi = x - k * LN2_HI;
  const lo = k * LN2_LO;
  const r = hi - lo;
  const t = r * r;
  const c = r - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  const y = 1 - (lo - (r * c) / (2 - c) - hi);
  // the same exact power of two scalbn would build, read from a table
  if (k >= -1022 && k <= 1023) return y * POW2[k + 1022];
  return scalbn(y, k);
}

const LG1 = 6.666666666666735130e-1;
const LG2 = 3.999999999940941908e-1;
const LG3 = 2.857142874366239149e-1;
const LG4 = 2.222219843214978396e-1;
const LG5 = 1.818357216161805012e-1;
const LG6 = 1.531383769920937332e-1;
const LG7 = 1.479819860511658591e-1;

export function dlog(x: number): number {
  if (x !== x || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  let k = 0;
  if (x < 2.2250738585072014e-308) {
    x *= 18014398509481984; // 2^54
    k = -54;
  }
  let hx = highWord(x);
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  // normalize mantissa m into [sqrt(2)/2, sqrt(2))
  const i = (hx + 0x95f64) & 0x100000;
  buf.setFloat64(0, x);
  buf.setInt32(0, hx | (i ^ 0x3ff00000));
  const m = buf.getFloat64(0);
  k += i >> 20;
  const f = m - 1;
  const s = f / (2 + f);
  const z = s * s;
  const w = z * z;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  const R = t2 + t1;
  const hfsq = 0.5 * f * f;
  return k * LN2_HI - (hfsq - (s * (hfsq + R) + k * LN2_LO) - f);
}

export function dlog2(x: number): number {
  return dlog(x) * INV_LN2;
}

export function dlog10(x: number): number {
  return dlog(x) * 4.342944819032518e-1;
}

/** x^y. Integer exponents up to |64| use exact repeated multiplication. */
export function dpow(x: number, y: number): number {
  if (y === 0) return 1;
  if (x !== x || y !== y) return NaN;
  if (y === Math.round(y) && y >= -64 && y <= 64) {
    let n = y < 0 ? -y : y;
    let base = x;
    let result = 1;
    while (n > 0) {
      if (n & 1) result *= base;
      base *= base;
      n >>= 1;
    }
    return y < 0 ? 1 / result : result;
  }
  if (x > 0) return dexp(y * dlog(x));
  if (x === 0) return y > 0 ? 0 : Infinity;
  if (y === Math.round(y)) {
    const v = dexp(y * dlog(-x));
    return Math.abs(y % 2) === 1 ? -v : v;
  }
  return NaN;
}

export function dcbrt(x: number): number {
  if (x === 0 || x !== x) return x;
  const s = x < 0 ? -1 : 1;
  const a = x * s;
  let r = dexp(dlog(a) / 3);
  r = r - (r * r * r - a) / (3 * r * r);
  return s * r;
}

export function dsinh(x: number): number {
  const e = dexp(x);
  return 0.5 * (e - 1 / e);
}
export function dcosh(x: number): number {
  const e = dexp(x);
  return 0.5 * (e + 1 / e);
}
export function dtanh(x: number): number {
  if (x > 20) return 1;
  if (x < -20) return -1;
  const e = dexp(2 * x);
  return (e - 1) / (e + 1);
}

// ---------- atan / atan2 / asin / acos ----------
const ATANHI = [4.63647609000806093515e-1, 7.85398163397448278999e-1, 9.82793723247329054082e-1, 1.57079632679489655800];
const ATANLO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17];
const AT = [
  3.33333333333329318027e-1, -1.99999999998764832476e-1, 1.42857142725034663711e-1, -1.11111104054623557880e-1,
  9.09088713343650656196e-2, -7.69187620504482999495e-2, 6.66107313738753120669e-2, -5.83357013379057348645e-2,
  4.97687799461593236017e-2, -3.65315727442169155270e-2, 1.62858201153657823623e-2,
];

export function datan(x: number): number {
  if (x !== x) return NaN;
  const sign = x < 0 ? -1 : 1;
  let a = x * sign;
  if (a >= 7.37869762948382e19) return sign * (ATANHI[3] + ATANLO[3]);
  let id: number;
  if (a < 0.4375) {
    if (a < 1e-29) return x;
    id = -1;
  } else if (a < 1.1875) {
    if (a < 0.6875) {
      id = 0;
      a = (2 * a - 1) / (2 + a);
    } else {
      id = 1;
      a = (a - 1) / (a + 1);
    }
  } else if (a < 2.4375) {
    id = 2;
    a = (a - 1.5) / (1 + 1.5 * a);
  } else {
    id = 3;
    a = -1 / a;
  }
  const z = a * a;
  const w = z * z;
  const s1 = z * (AT[0] + w * (AT[2] + w * (AT[4] + w * (AT[6] + w * (AT[8] + w * AT[10])))));
  const s2 = w * (AT[1] + w * (AT[3] + w * (AT[5] + w * (AT[7] + w * AT[9]))));
  if (id < 0) return sign * (a - a * (s1 + s2));
  const r = ATANHI[id] - (a * (s1 + s2) - ATANLO[id] - a);
  return sign * r;
}

export function datan2(y: number, x: number): number {
  if (x !== x || y !== y) return NaN;
  if (y === 0) {
    if (x > 0 || (x === 0 && 1 / x > 0)) return y; // keeps signed zero
    return 1 / y > 0 ? PI : -PI;
  }
  if (x === 0) return y > 0 ? HALF_PI : -HALF_PI;
  if (x === Infinity) {
    if (y === Infinity) return PI / 4;
    if (y === -Infinity) return -PI / 4;
    return y > 0 ? 0 : -0;
  }
  if (x === -Infinity) {
    if (y === Infinity) return (3 * PI) / 4;
    if (y === -Infinity) return (-3 * PI) / 4;
    return y > 0 ? PI : -PI;
  }
  if (y === Infinity) return HALF_PI;
  if (y === -Infinity) return -HALF_PI;
  const a = datan(Math.abs(y / x));
  if (x > 0) return y > 0 ? a : -a;
  return y > 0 ? PI - a : a - PI;
}

export function dasin(x: number): number {
  if (x > 1 || x < -1) return NaN;
  return datan2(x, dsqrt((1 - x) * (1 + x)));
}

export function dacos(x: number): number {
  if (x > 1 || x < -1) return NaN;
  return datan2(dsqrt((1 - x) * (1 + x)), x);
}

export function dhypot(x: number, y: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const m = ax > ay ? ax : ay;
  if (m === 0) return 0;
  const a = ax / m;
  const b = ay / m;
  return m * dsqrt(a * a + b * b);
}

// ---------- small helpers ----------
export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
