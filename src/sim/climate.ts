// Climate (DESIGN.md §3.2) and biomes (§3.4). Pure functions of their inputs.

import { DEG, PI, clamp, dacos, datan2, dcos, dexp, dlog, dsin, dsqrt, dtanh, smoothstep } from './dmath.ts';
import type { Grid } from './grid.ts';

export interface ClimateParams {
  tiltDeg: number;
  dayHours: number;
  luminosity: number;
  radiusEarth: number;
  gravity: number;
  oceanFraction: number;
  co2: number;
  forcing: number; // multiplicative insolation forcing (orbital), 0 = none
  aerosolC: number; // global temperature offset from aerosols / impacts (°C)
}

export interface ClimateInput {
  elev: Float32Array;
  seaLevel: number;
  oceansExist: boolean;
  surfaceTempK: number;
  orogeny: Float32Array;
  /** Land plant cover per cell (0..1, owned by the life system); null = bare everywhere. Sets how much rain land returns. */
  cover: Float32Array | null;
  params: ClimateParams;
  /** Also measure where land rain came from (tuning scripts and tests only; costs one more transport). */
  diagnostics?: boolean;
}

/** Tuning diagnostics, filled only when `ClimateInput.diagnostics` is set. */
export interface ClimateDiagnostics {
  /** Share of precipitation on land that evaporated from land (Earth ≈ 0.40). */
  landRecycledShare: number;
  /** Mean precipitation on land (mm/yr). */
  landMeanPrecip: number;
}

export interface ClimateOutput {
  tempMean: Float32Array;
  tempAmp: Float32Array;
  precip: Float32Array;
  windE: Float32Array;
  windN: Float32Array;
  cloud: Float32Array;
  ice: Float32Array;
  /** Potential evapotranspiration, mm/yr (§3.4). */
  pet: Float32Array;
  /** Growing degree-days above 5 °C (°C·day). */
  gdd5: Float32Array;
  bandT: Float64Array; // diagnostic: EBM band temperatures (°C)
  diag?: ClimateDiagnostics;
}

/** Outer precipitation passes; each carries recycled moisture one transport range further inland. */
export const RECYCLE_PASSES = 5;
/** Rain-out fractions per cell: everywhere, extra in rising air (× ascent factor), and up a mountain front (× slope/12 m per km). */
export const RAIN_BASE = 0.03;
export const RAIN_ASCENT = 0.12;
export const RAIN_OROGRAPHIC = 0.2;
/** Gauss–Seidel sweeps of the moisture transport (converged to < 1 % of land rain by 10 at size S). */
export const TRANSPORT_SWEEPS = 10;
/** Evaporation from bare ground relative to the Budyko curve, before land plants exist (tune). */
export const BARE_SOIL_ET = 0.35;
/** Plant cover below which land is classified barren (biomes). */
export const BARREN_COVER = 0.1;

/**
 * Potential evapotranspiration (§3.4), Hargreaves–Samani: PET = 0.0023·Ra·(T + 17.8)·√DTR mm/day,
 * with Ra the top-of-atmosphere insolation as evaporation-equivalent mm/day and DTR the diurnal
 * temperature range. Summed over the 12 months of `monthlyClimate`; frozen months (T ≤ 0) add none.
 * Earth: ≈ 1,900 mm/yr at the equator, ≈ 850 at 45° and 10 °C, near 0 on ice.
 */
export const HARGREAVES = 0.0023;
/** Earth's typical diurnal range (°C); scaled by √(day length / 24 h) and clamped to 6–40 °C. */
export const DTR_EARTH = 12;
const MM_PER_WM2_DAY = 0.0864 * 0.408; // W/m² over a day → MJ/m² → mm of water evaporated
const DAYS_PER_MONTH = 365.25 / 12;

export function diurnalRange(dayHours: number): number {
  return clamp(DTR_EARTH * dsqrt(dayHours / 24), 6, 40);
}

/**
 * Twelve monthly temperatures from the annual mean T and seasonal half-range A at a band: month m
 * is T + A·s_m, where s_m ∈ [−1, 1] follows the band's own insolation curve (so extreme tilts get
 * their lopsided seasons, not a sine). From them: growing degree-days above 5 °C and PET (mm/yr).
 * The coldest month is T − A.
 */
export function monthlyClimate(T: number, A: number, q12: Float64Array, b: number, sqrtDtr: number, out: { gdd5: number; pet: number }): void {
  let qmx = -1, qmn = 1e9;
  for (let m = 0; m < 12; m++) {
    const q = q12[b * 12 + m];
    if (q > qmx) qmx = q;
    if (q < qmn) qmn = q;
  }
  const span = qmx - qmn;
  let gdd = 0, pet = 0;
  for (let m = 0; m < 12; m++) {
    const q = q12[b * 12 + m];
    const tm = T + (span > 1e-9 ? (A * (2 * q - qmx - qmn)) / span : 0);
    if (tm > 5) gdd += (tm - 5) * DAYS_PER_MONTH;
    if (tm > 0) pet += HARGREAVES * q * MM_PER_WM2_DAY * (tm + 17.8) * sqrtDtr * DAYS_PER_MONTH;
  }
  out.gdd5 = gdd;
  out.pet = pet;
}

/**
 * Actual evapotranspiration (mm/yr) on land from rain P and PET by the Budyko curve,
 * ET/P = √(φ·tanh(1/φ)·(1 − e^−φ)) with dryness φ = PET/P: wet places return about PET, dry
 * places nearly all their rain. The curve is fitted to vegetated catchments, so it stands for full
 * plant cover; bare ground returns BARE_SOIL_ET of it, and partial cover (0..1, from the life
 * system) interpolates between the two.
 */
export function landET(P: number, pet: number, cover: number): number {
  if (P <= 0 || pet <= 0) return 0;
  const phi = pet / P;
  const ratio = dsqrt(phi * dtanh(1 / phi) * (1 - dexp(-phi)));
  const k = cover <= 0 ? BARE_SOIL_ET : cover >= 1 ? 1 : BARE_SOIL_ET + (1 - BARE_SOIL_ET) * cover;
  return P * ratio * k;
}

export const BANDS = 180;
const S0 = 1361;

/** Daily-mean insolation at latitude phi (rad) and declination delta (rad), W/m². */
export function dailyInsolation(S: number, phi: number, delta: number): number {
  const sp = dsin(phi), cp = dcos(phi), sd = dsin(delta), cd = dcos(delta);
  let cosH = cp * cd === 0 ? (sp * sd > 0 ? -1 : 1) : -(sp / cp) * (sd / cd);
  cosH = clamp(cosH, -1, 1);
  const h0 = dacos(cosH);
  const q = (S / PI) * (h0 * sp * sd + cp * cd * dsin(h0));
  return q > 0 ? q : 0;
}

export interface BandClimate {
  T: Float64Array; // annual mean °C per band
  amp: Float64Array; // seasonal half-range of insolation-driven temperature (°C, land)
  Qmean: Float64Array;
  /** Mid-month insolation (W/m²) of 12 months per band, band-major. */
  Q12: Float64Array;
}

/** North (1975)-style 1-D energy balance model on latitude bands, relaxed to steady state. */
const EBM_ITERATIONS = 700;
const ICE_ALBEDO = 0.62;

export function energyBalance(p: ClimateParams): BandClimate {
  const S = S0 * p.luminosity * (1 + p.forcing);
  const eps = p.tiltDeg * DEG;
  const Qmean = new Float64Array(BANDS);
  const Qmax = new Float64Array(BANDS);
  const Qmin = new Float64Array(BANDS);
  const MONTHS = 24;
  for (let b = 0; b < BANDS; b++) {
    const phi = (-89.5 + b) * DEG;
    let sum = 0;
    let mx = -1;
    let mn = 1e9;
    for (let m = 0; m < MONTHS; m++) {
      const delta = eps * dsin((2 * PI * (m + 0.5)) / MONTHS);
      const q = dailyInsolation(S, phi, delta);
      sum += q;
      if (q > mx) mx = q;
      if (q < mn) mn = q;
    }
    Qmean[b] = sum / MONTHS;
    Qmax[b] = mx;
    Qmin[b] = mn;
  }
  // CO₂ forcing 5.35·ln(C/C₀) W/m² (Myhre et al. 1998): 1.8 °C per doubling before the ice-albedo
  // feedback (the first build's 20·log2 gave ~10 °C, unnoticed while CO₂ was fixed at 280)
  const A = 203.3 - 5.35 * (p.co2 > 0 ? dlog(p.co2 / 280) : 0);
  const B = 2.09;
  // Meridional heat diffusion: weaker on fast rotators' opposite (slow rotators mix
  // more), weaker on big planets. Tuned so Earth gives ~16 C mean, ~29 C equator, ~-9 C at 85 deg.
  const D = (0.55 * dsqrt(24 / p.dayHours)) / p.radiusEarth;
  const dphi = DEG;
  const cosC = new Float64Array(BANDS);
  const cosE = new Float64Array(BANDS + 1);
  const albFree = new Float64Array(BANDS);
  for (let b = 0; b < BANDS; b++) {
    cosC[b] = dcos((-89.5 + b) * DEG);
    const x = dsin((-89.5 + b) * DEG);
    // ice-free albedo rises toward the poles (low sun angle, cloudier): 0.31 + 0.08 P2(x)
    albFree[b] = 0.31 + 0.08 * (1.5 * x * x - 0.5);
  }
  for (let b = 0; b <= BANDS; b++) cosE[b] = dcos((-90 + b) * DEG);
  const kPs = new Float64Array(BANDS);
  const kMs = new Float64Array(BANDS);
  for (let b = 0; b < BANDS; b++) {
    kPs[b] = b < BANDS - 1 ? (D * cosE[b + 1]) / (dphi * dphi * cosC[b]) : 0;
    kMs[b] = b > 0 ? (D * cosE[b]) / (dphi * dphi * cosC[b]) : 0;
  }
  // Successive over-relaxation; the ice-albedo switch makes it nonlinear, so relax
  // toward each band's Gauss-Seidel value. A fixed iteration count keeps it deterministic.
  const T = new Float64Array(BANDS).fill(15);
  const OMEGA = 1.8;
  for (let it = 0; it < EBM_ITERATIONS; it++) {
    for (let b = 0; b < BANDS; b++) {
      const tb = T[b];
      const a0 = albFree[b];
      const albedo = a0 + (ICE_ALBEDO - a0) * (1 - smoothstep(-12, -8, tb));
      const kP = kPs[b];
      const kM = kMs[b];
      const tp = b < BANDS - 1 ? T[b + 1] : 0;
      const tm = b > 0 ? T[b - 1] : 0;
      const gs = (Qmean[b] * (1 - albedo) - A + kP * tp + kM * tm) / (B + kP + kM);
      T[b] = tb + OMEGA * (gs - tb);
    }
  }
  const amp = new Float64Array(BANDS);
  for (let b = 0; b < BANDS; b++) amp[b] = 0.07 * 0.5 * (Qmax[b] - Qmin[b]);
  for (let b = 0; b < BANDS; b++) T[b] += p.aerosolC;
  const Q12 = new Float64Array(BANDS * 12);
  for (let b = 0; b < BANDS; b++) {
    const phi = (-89.5 + b) * DEG;
    for (let m = 0; m < 12; m++) Q12[b * 12 + m] = dailyInsolation(S, phi, eps * dsin((2 * PI * (m + 0.5)) / 12));
  }
  return { T, amp, Qmean, Q12 };
}

function bandValue(arr: Float64Array, latRad: number): number {
  const x = latRad / DEG + 89.5;
  if (x <= 0) return arr[0];
  if (x >= BANDS - 1) return arr[BANDS - 1];
  const i = Math.floor(x);
  const t = x - i;
  return arr[i] * (1 - t) + arr[i + 1] * t;
}

/** Nearest latitude band of a latitude (rad). */
function bandIndex(latRad: number): number {
  return clamp(Math.floor(latRad / DEG + 90), 0, BANDS - 1);
}

/** Number of atmospheric circulation cells per hemisphere for a day length. */
export function circulationCells(dayHours: number): number {
  return clamp(Math.round(3 * dsqrt(24 / dayHours)), 1, 7);
}

/**
 * Prevailing surface wind (m/s, east/north) and the ascending-air factor A in [0,1]
 * (1 at rainy convergence latitudes, 0 at dry subsidence latitudes).
 */
export function windAt(latRad: number, nCells: number, out: number[]): void {
  const latDeg = latRad / DEG;
  const a = latDeg < 0 ? -latDeg : latDeg;
  const w = 90 / nCells;
  const u = a / w;
  let j = Math.floor(u);
  if (j >= nCells) j = nCells - 1;
  const frac = u - j;
  const speed = 8 * dsin(PI * clamp(frac, 0, 1));
  const easterly = j % 2 === 0;
  const zonal = easterly ? -speed : speed;
  const poleward = j % 2 === 1;
  const hemi = latDeg < 0 ? -1 : 1;
  out[0] = zonal;
  out[1] = hemi * (poleward ? 1 : -1) * 0.35 * speed;
  const c = dcos(PI * u);
  out[2] = 0.5 + 0.5 * c; // ascending factor
}

/** Climate solve for a whole planet. */
export function computeClimate(g: Grid, inp: ClimateInput): ClimateOutput {
  const N = g.N;
  const p = inp.params;
  const tempMean = new Float32Array(N);
  const tempAmp = new Float32Array(N);
  const precip = new Float32Array(N);
  const windE = new Float32Array(N);
  const windN = new Float32Array(N);
  const cloud = new Float32Array(N);
  const ice = new Float32Array(N);
  const bands = energyBalance(p);
  const L = inp.seaLevel;
  const e = inp.elev;
  const excess = inp.surfaceTempK - 288 > 0 ? inp.surfaceTempK - 288 : 0;
  const nCells = circulationCells(p.dayHours);
  const tmp = [0, 0, 0];
  const ascend = new Float32Array(N);
  const isOcean = new Uint8Array(N);

  for (let c = 0; c < N; c++) {
    const lat = g.lat[c];
    const ocean = inp.oceansExist && e[c] < L;
    isOcean[c] = ocean ? 1 : 0;
    let T = bandValue(bands.T, lat) + excess;
    const height = e[c] - (inp.oceansExist ? L : 0);
    if (!ocean && height > 0) T -= (6.5 * p.gravity * height) / 1000;
    tempMean[c] = T;
    windAt(lat, nCells, tmp);
    windE[c] = tmp[0];
    windN[c] = tmp[1];
    ascend[c] = tmp[2];
  }

  // seasonal amplitude: oceans damp, coasts partly
  for (let c = 0; c < N; c++) {
    const base = bandValue(bands.amp, g.lat[c]);
    let fac = 1;
    if (isOcean[c]) fac = 0.35;
    else {
      for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
        if (isOcean[g.nbr[q]]) {
          fac = 0.75;
          break;
        }
      }
    }
    tempAmp[c] = base * fac;
  }

  // growing season and PET from the monthly temperatures (§3.4)
  const pet = new Float32Array(N);
  const gdd5 = new Float32Array(N);
  const sqrtDtr = dsqrt(diurnalRange(p.dayHours));
  const mo = { gdd5: 0, pet: 0 };
  for (let c = 0; c < N; c++) {
    monthlyClimate(tempMean[c], tempAmp[c], bands.Q12, bandIndex(g.lat[c]), sqrtDtr, mo);
    pet[c] = mo.pet;
    gdd5[c] = mo.gdd5;
  }

  if (!inp.oceansExist || excess > 60) {
    // no water cycle yet: dry, clear, no ice
    for (let c = 0; c < N; c++) cloud[c] = excess > 600 ? 0.6 : 0.05;
    return { tempMean, tempAmp, precip, windE, windN, cloud, ice, pet, gdd5, bandT: bands.T };
  }

  // --- moisture transport ---
  const NB = g.nbr;
  const NS = g.nbrStart;
  const wts = new Float64Array(NB.length);
  const rain = new Float64Array(N);
  const E = new Float64Array(N);
  const spacingKm = g.spacing * 6371 * p.radiusEarth;
  for (let c = 0; c < N; c++) {
    const cx = g.pos[c * 3], cy = g.pos[c * 3 + 1], cz = g.pos[c * 3 + 2];
    let wx = windE[c] * g.east[c * 3] + windN[c] * g.north[c * 3];
    let wy = windE[c] * g.east[c * 3 + 1] + windN[c] * g.north[c * 3 + 1];
    let wz = windE[c] * g.east[c * 3 + 2] + windN[c] * g.north[c * 3 + 2];
    const wl = dsqrt(wx * wx + wy * wy + wz * wz);
    if (wl > 1e-9) {
      wx /= wl;
      wy /= wl;
      wz /= wl;
    }
    const deg = NS[c + 1] - NS[c];
    let sum = 0;
    let uplift = 0;
    const hc = e[c] > L ? e[c] : L;
    for (let q = NS[c]; q < NS[c + 1]; q++) {
      const n = NB[q];
      let dx = g.pos[n * 3] - cx, dy = g.pos[n * 3 + 1] - cy, dz = g.pos[n * 3 + 2] - cz;
      const dp = dx * cx + dy * cy + dz * cz;
      dx -= dp * cx;
      dy -= dp * cy;
      dz -= dp * cz;
      const dl = dsqrt(dx * dx + dy * dy + dz * dz);
      const dot = (dx * wx + dy * wy + dz * wz) / dl;
      const wgt = (dot > 0 ? dot : 0) * (wl > 0.5 ? 1 : 0) + 0.12 / deg;
      wts[q] = wgt;
      sum += wgt;
      if (dot > 0) {
        const hn = e[n] > L ? e[n] : L;
        if (hn > hc) uplift += dot * (hn - hc);
      }
    }
    for (let q = NS[c]; q < NS[c + 1]; q++) wts[q] /= sum;
    const slope = uplift / spacingKm; // m per km along the wind
    // rain-out per cell (§3.2): a column carries ~25 mm for 8-9 days and thousands of km, so plain
    // rain-out is a few % per cell (3 %, 15 % in rising air); air forced up a mountain front loses
    // more (up to 20 % extra; 55 % before session 2 stripped every interior behind a range)
    rain[c] = clamp(RAIN_BASE + RAIN_ASCENT * ascend[c] + RAIN_OROGRAPHIC * clamp(slope / 12, 0, 1), 0.005, 0.92);
    const T = tempMean[c];
    // ocean evaporation: cold seas still evaporate a third as much as warm ones (Earth ~0.3-0.4)
    E[c] = isOcean[c] ? clamp((T + 8) / 28, 0.15, 1.4) : 0;
  }
  // Steady-state column moisture q for sources src: q = src + Σ upwind q·(1 − rain)·w, solved by
  // Gauss–Seidel sweeps with cells in downwind order (by longitude, eastward where the wind blows
  // east), each pulling from its neighbours' latest values, so one sweep carries moisture across a
  // whole continent. (Jacobi needed ~1/rain ≈ 100+ iterations to converge at these rain-out rates.)
  const ord = new Int32Array(N);
  const key = new Float64Array(N);
  const keep = new Float64Array(N);
  for (let c = 0; c < N; c++) {
    const lon = datan2(g.pos[c * 3 + 1], g.pos[c * 3]);
    key[c] = windE[c] >= 0 ? lon : -lon;
    ord[c] = c;
    keep[c] = 1 - rain[c];
  }
  ord.sort((x, y) => key[x] - key[y] || x - y);
  const wIn = new Float64Array(NB.length); // wIn[t]: share of NB[t]'s outflow that goes to c
  for (let c = 0; c < N; c++) {
    for (let t = NS[c]; t < NS[c + 1]; t++) {
      const n = NB[t];
      for (let s2 = NS[n]; s2 < NS[n + 1]; s2++) if (NB[s2] === c) wIn[t] = wts[s2];
    }
  }
  const qa = new Float64Array(N);
  const transport = (src: Float64Array): Float64Array<ArrayBuffer> => {
    const q = qa;
    q.set(src);
    for (let sw = 0; sw < TRANSPORT_SWEEPS; sw++) {
      for (let i = 0; i < N; i++) {
        const c = ord[i];
        let v = src[c];
        for (let t = NS[c]; t < NS[c + 1]; t++) {
          const n = NB[t];
          v += q[n] * keep[n] * wIn[t];
        }
        q[c] = v;
      }
    }
    return q;
  };
  // Moisture recycling (§3.2): land returns the Budyko ET of the previous pass's rain to the air
  // above it, which the next pass carries further downwind. Global precipitation is held at
  // the target, so recycling moves rain from the oceans onto the continents rather than adding water.
  let aSum = 0;
  for (let c = 0; c < N; c++) aSum += g.area[c];
  const target = 1000 * clamp(p.oceanFraction / 0.7, 0.2, 1.3);
  const src = Float64Array.from(E);
  const landSrc = new Float64Array(N);
  let scale = 0;
  let q: Float64Array<ArrayBuffer> = qa;
  for (let pass = 0; pass < RECYCLE_PASSES; pass++) {
    if (pass > 0 && scale > 0) {
      for (let c = 0; c < N; c++) {
        if (isOcean[c]) continue;
        const P = rain[c] * q[c] * scale;
        landSrc[c] = landET(P, pet[c], inp.cover ? inp.cover[c] : 0) / scale;
        src[c] = E[c] + landSrc[c];
      }
    }
    q = transport(src);
    let pSum = 0;
    for (let c = 0; c < N; c++) pSum += rain[c] * q[c] * g.area[c];
    scale = pSum > 0 ? (target * aSum) / pSum : 0;
  }
  for (let c = 0; c < N; c++) precip[c] = rain[c] * q[c];
  let diag: ClimateDiagnostics | undefined;
  if (inp.diagnostics) {
    // moisture is linear in its sources, so the land-evaporated part is the transport of landSrc alone
    const ql = transport(landSrc);
    let pl = 0, pAll = 0, aL = 0;
    for (let c = 0; c < N; c++) {
      if (isOcean[c]) continue;
      pl += rain[c] * ql[c] * g.area[c];
      pAll += precip[c] * g.area[c];
      aL += g.area[c];
    }
    diag = { landRecycledShare: pAll > 0 ? pl / pAll : 0, landMeanPrecip: aL > 0 ? (pAll * scale) / aL : 0 };
  }
  for (let c = 0; c < N; c++) {
    precip[c] *= scale;
    cloud[c] = clamp(0.1 + 0.5 * clamp(precip[c] / 2000, 0, 1) + 0.25 * ascend[c], 0, 1);
    const T = tempMean[c];
    ice[c] = isOcean[c] ? smoothstep(-8, -14, T) : smoothstep(-6, -14, T) * (precip[c] > 50 ? 1 : 0.5);
  }
  return { tempMean, tempAmp, precip, windE, windN, cloud, ice, pet, gdd5, bandT: bands.T, diag };
}

// ---------- biomes ----------
export const BIOME = {
  deepOcean: 0, ocean: 1, shelf: 2, reef: 3, seaIce: 4, lake: 5, iceSheet: 6, tundra: 7, taiga: 8,
  coldDesert: 9, grassland: 10, temperateForest: 11, temperateRainforest: 12, mediterranean: 13,
  hotDesert: 14, savanna: 15, tropicalSeasonal: 16, rainforest: 17, alpine: 18, wetland: 19,
  barren: 20, lava: 21,
} as const;

export const BIOME_NAMES = [
  'Deep ocean', 'Ocean', 'Shelf sea', 'Reef', 'Sea ice', 'Lake', 'Ice sheet', 'Tundra', 'Boreal forest',
  'Cold desert', 'Temperate grassland', 'Temperate forest', 'Temperate rainforest', 'Mediterranean shrubland',
  'Hot desert', 'Savanna', 'Tropical seasonal forest', 'Tropical rainforest', 'Alpine', 'Wetland',
  'Barren rock', 'Lava',
];

export interface BiomeInput {
  elev: Float32Array;
  seaLevel: number;
  oceansExist: boolean;
  surfaceTempK: number;
  /** Land plant cover per cell (life system); land below BARREN_COVER is barren rock. Null = all bare. */
  cover: Float32Array | null;
  lifeExists: boolean;
  orogeny: Float32Array;
  tempMean: Float32Array;
  tempAmp: Float32Array;
  precip: Float32Array;
  pet: Float32Array;
  gdd5: Float32Array;
  ice: Float32Array;
  lake: Float32Array;
  discharge: Float32Array;
  flowTo: Int32Array;
  /** Cell spacing in km, for slopes. */
  cellKm: number;
}

/** Thresholds of the four-axis land classification (§3.4): growing degree-days above 5 °C… */
export const GDD_TUNDRA = 600; // below: tundra (or alpine on mountains); the treeline
export const GDD_TEMPERATE = 1500; // below: boreal unless the winter is mild
export const GDD_HOT_DESERT = 4000;
export const GDD_TROPICAL = 5500;
/** …aridity index AI = P/PET… */
export const AI_DESERT = 0.2;
export const AI_FOREST = 0.6; // temperate / boreal woodland above, steppe below
export const AI_TROPICAL_FOREST = 0.7; // savanna below
// The research table's humid limits (1.3, 1.5) assume a Penman-type PET; Hargreaves reads 20–40 %
// high in humid climates (small real diurnal range), so they are scaled down by 1.3 here.
export const AI_RAINFOREST = 1.0;
export const AI_TEMPERATE_RAINFOREST = 1.15;
/** Wetland: a big river (m³/s) on a flat bed (drop per length to the next cell). */
export const WETLAND_Q = 200;
export const WETLAND_SLOPE = 2e-4;

/**
 * Biomes (§3.4). Water, lava, lakes, ice sheets and bare ground first, as before; land is then
 * classified on growing degree-days (GDD5), aridity (P/PET), the coldest month (T − A) and
 * the seasonal range, not on the annual mean alone, so a tilted or slow-spinning world whose mean
 * hides its seasons still gets the right cover. The biome ids are unchanged.
 */
export function computeBiomes(g: Grid, b: BiomeInput): Uint8Array {
  const N = g.N;
  const out = new Uint8Array(N);
  const L = b.seaLevel;
  const sea = (c: number) => b.oceansExist && b.elev[c] < L;
  for (let c = 0; c < N; c++) {
    if (b.surfaceTempK > 1300) {
      out[c] = BIOME.lava;
      continue;
    }
    const T = b.tempMean[c];
    const A = b.tempAmp[c];
    const P = b.precip[c];
    const e = b.elev[c];
    if (sea(c)) {
      const depth = L - e;
      if (T - A < -2 && b.ice[c] > 0.3) out[c] = BIOME.seaIce;
      else if (depth < 200) out[c] = b.lifeExists && T > 20 ? BIOME.reef : BIOME.shelf;
      else if (depth < 2000) out[c] = BIOME.ocean;
      else out[c] = BIOME.deepOcean;
      continue;
    }
    if (b.lake[c] > 0.5) {
      out[c] = BIOME.lake;
      continue;
    }
    if (b.ice[c] > 0.5) {
      out[c] = BIOME.iceSheet;
      continue;
    }
    if (!b.cover || b.cover[c] < BARREN_COVER) {
      out[c] = BIOME.barren;
      continue;
    }
    const gdd = b.gdd5[c];
    const ai = b.pet[c] > 1 ? P / b.pet[c] : 99;
    const tmin = T - A;
    if (gdd < GDD_TUNDRA) out[c] = b.orogeny[c] > 0.3 ? BIOME.alpine : ai < AI_DESERT ? BIOME.coldDesert : BIOME.tundra;
    else if (b.discharge[c] > WETLAND_Q && ai >= 0.5 && P > 500 && slopeTo(b, c, L) < WETLAND_SLOPE) out[c] = BIOME.wetland;
    else if (ai < AI_DESERT) out[c] = gdd > GDD_HOT_DESERT ? BIOME.hotDesert : BIOME.coldDesert;
    else if (gdd > GDD_TROPICAL && tmin > 15) {
      if (ai >= AI_RAINFOREST && tmin > 18) out[c] = BIOME.rainforest;
      else if (ai >= AI_TROPICAL_FOREST) out[c] = BIOME.tropicalSeasonal;
      else out[c] = BIOME.savanna;
    } else if (gdd > GDD_HOT_DESERT && tmin > 10 && ai < AI_TROPICAL_FOREST) out[c] = BIOME.savanna;
    else if (gdd > 2000 && tmin > 0 && ai >= 0.3 && ai < 0.8 && winterWet(g, c, sea)) out[c] = BIOME.mediterranean;
    else if (gdd < GDD_TEMPERATE ? tmin < -10 || gdd < 1000 : tmin < -15) out[c] = ai >= 0.5 ? BIOME.taiga : BIOME.grassland;
    else if (ai >= AI_TEMPERATE_RAINFOREST && tmin > -5) out[c] = BIOME.temperateRainforest;
    else out[c] = ai >= AI_FOREST ? BIOME.temperateForest : BIOME.grassland;
  }
  return out;
}

/** Drop per length from a cell to its receiver (0 for a sink). */
function slopeTo(b: BiomeInput, c: number, L: number): number {
  const t = b.flowTo[c];
  if (t < 0) return 0;
  const down = b.elev[t] > L ? b.elev[t] : L;
  return b.elev[c] > down ? (b.elev[c] - down) / (b.cellKm * 1000) : 0;
}

/**
 * Winter-wet summer-dry climates sit on the poleward edge of the subtropical highs (28–45°),
 * within two cells of the sea: the annual model has no monthly rain, so this is the proxy.
 */
function winterWet(g: Grid, c: number, sea: (c: number) => boolean): boolean {
  const lat = g.lat[c] / DEG;
  if (lat < 28 && lat > -28) return false;
  if (lat > 45 || lat < -45) return false;
  for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
    const n = g.nbr[q];
    if (sea(n)) return true;
    for (let r = g.nbrStart[n]; r < g.nbrStart[n + 1]; r++) if (sea(g.nbr[r])) return true;
  }
  return false;
}
