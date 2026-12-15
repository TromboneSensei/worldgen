// Long-term carbon cycle, land ice and orbital forcing (DESIGN.md §3.3). Geologic glaciations come
// from here: CO₂ is set by the balance of volcanic outgassing against silicate weathering, so
// mountain building in the wet tropics, continents drifting to the poles, land plants and quiet
// rifting can each draw it down until ice sheets grow, and the ice they hold lowers the sea.
// Pure functions of the world; no clock, no engine maths.

import { PI, clamp, dexp, dlog, dsin } from './dmath.ts';
import type { World } from './world.ts';

/** Pre-industrial CO₂ (ppm), the climate's reference. */
export const CO2_REF = 280;
export const CO2_MIN = 60;
export const CO2_MAX = 20000;
/**
 * Weathering rate constant, set so the median CO₂ of Earth-preset worlds across 0.5–2 Gyr sits at
 * a few hundred ppm (calibration of an unknown scale, not a target: see §3.3).
 */
export const WEATHER_K = 0.018;
/** Direct CO₂ dependence of weathering (soil acidity), W ∝ (CO₂/280)^β. */
export const WEATHER_BETA = 0.3;
/** Weathering's temperature sensitivity (Arrhenius-like, per °C; ~0.09 Walker et al. 1981). */
export const WEATHER_TEMP = 0.09;
/** Bare rock weathers less than rock under roots and soil. */
export const WEATHER_BARE = 0.4;
/** Share of the outgassing/weathering mismatch closed per climate step (in log CO₂). */
export const CO2_RELAX = 0.7;

/** Water equivalent (m) of a fully ice-covered land cell inside a sheet (~2 km of ice). */
export const ICE_WE_M = 1800;

/** Volcanic CO₂ source: area-weighted volcanism (arcs, ridges, hotspots), per sphere. */
export function outgassing(w: World): number {
  const g = w.grid;
  const v = w.f.volcanism;
  let s = 0;
  for (let c = 0; c < g.N; c++) s += g.area[c] * v[c];
  return s / (4 * PI);
}

/**
 * Silicate weathering at the current CO₂, per sphere: exposed land, times rain, times the
 * temperature factor, times relief (fresh rock in mountains), less where ice covers it.
 */
export function weathering(w: World, co2: number): number {
  const g = w.grid;
  const f = w.f;
  const L = w.seaLevel;
  const cover = w.life ? w.life.plantCover : null;
  let s = 0;
  for (let c = 0; c < g.N; c++) {
    if (f.elev[c] < L) continue;
    const T = clamp(f.tempMean[c], -30, 40);
    const rain = clamp(f.precip[c], 0, 4000) / 1000;
    // plants speed weathering (roots, soil acids): bare rock weathers at WEATHER_BARE of a covered cell
    const veg = cover ? WEATHER_BARE + (1 - WEATHER_BARE) * clamp(cover[c], 0, 1) : WEATHER_BARE;
    s += veg * g.area[c] * rain * dexp(WEATHER_TEMP * (T - 15)) * (1 + 2 * f.orogeny[c]) * (1 - clamp(f.ice[c], 0, 1));
  }
  return (WEATHER_K * s * pow(co2 / CO2_REF, WEATHER_BETA)) / (4 * PI);
}

/** Moves CO₂ toward the level at which weathering balances outgassing (one climate step). */
export function stepCarbon(w: World): void {
  if (!w.oceansExist) return;
  const D = outgassing(w);
  const W = weathering(w, w.co2);
  if (D <= 0 || W <= 0) {
    // no weathering surface (all sea or all ice): CO₂ builds up; no volcanism: it is drawn down
    w.co2 = clamp(w.co2 * (W <= 0 ? 2 : 0.5), CO2_MIN, CO2_MAX);
    return;
  }
  w.co2 = clamp(w.co2 * pow(D / W, CO2_RELAX), CO2_MIN, CO2_MAX);
}

/**
 * Land-ice water equivalent (sr·m): ice-covered land cells, thicker inside a sheet than at its
 * edge (a lone ice cap is about half as thick), using last tick's sea level to tell land.
 */
export function landIceVolume(w: World): number {
  const g = w.grid;
  const f = w.f;
  const L = w.seaLevel;
  let s = 0;
  for (let c = 0; c < g.N; c++) {
    const ic = f.ice[c];
    if (ic <= 0 || f.elev[c] < L) continue;
    let iced = 0;
    const n0 = g.nbrStart[c], n1 = g.nbrStart[c + 1];
    for (let q = n0; q < n1; q++) if (f.ice[g.nbr[q]] > 0.5 && f.elev[g.nbr[q]] >= L) iced++;
    s += g.area[c] * ic * ICE_WE_M * (0.4 + (0.6 * iced) / (n1 - n0));
  }
  return s;
}

/** Orbital (Milankovitch) periods in years and their insolation amplitudes (§3.3). */
export const ORBITAL_PERIODS = [100e3, 41e3, 23e3] as const;
export function orbitalAmplitudes(moons: number): [number, number, number] {
  return [0.018, 0.012 * (moons === 0 ? 3 : 1), 0.008];
}

/**
 * Orbital insolation forcing at year t for a climate sampled every `stepYears`. A term whose
 * period is shorter than four steps is left out (its mean is zero): sampling a 41 kyr cycle every
 * 2.5 Myr would turn it into a false slow wobble. In Geologic time every term is filtered;
 * the cycles appear once the climate steps are ≤ 5.75 kyr apart.
 */
export function orbitalForcing(t: number, moons: number, stepYears: number): number {
  const a = orbitalAmplitudes(moons);
  let m = 0;
  for (let i = 0; i < 3; i++) {
    const P = ORBITAL_PERIODS[i];
    if (P < 4 * stepYears) continue;
    // reduce the phase before the sine so large t keeps full precision
    const cycles = t / P;
    m += a[i] * dsin(2 * PI * (cycles - Math.floor(cycles)));
  }
  return m;
}

function pow(x: number, y: number): number {
  return x > 0 ? dexp(y * dlog(x)) : 0;
}
