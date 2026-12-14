// The disaster table (DESIGN.md §3.5): impacts, eruptions and supereruptions, earthquakes,
// tsunamis and droughts, drawn every tick from the 'disaster' stream, plus the world-death rule.
//
// Rates are per year, scaled by the harshness factor H. A tick can be 2.5 Myr long, when the
// per-year rates give hundreds of millions of earthquakes a tick. So each kind is split at a "notable"
// size: events at or above it are drawn one by one, placed, given their effects and logged; the
// many below it are only counted (tier C, §8). The notable size is where about NOTABLE_PER_TICK
// events are expected per tick, never below the kind's floor, so at Geologic ticks a logged impact
// is a ≥ 4 km body and a logged eruption a flood basalt, and at yearly ticks quakes of about M 8.7
// and up and VEI 4 eruptions are logged one by one. Pure and deterministic: one sub-stream per tick, consumed in a
// fixed order.

import { PI, clamp, dexp, dlog, dsqrt } from './dmath.ts';
import { Rng, streamKey } from './rng.ts';
import { addEvent, type World } from './world.ts';
import { outgassing } from './carbon.ts';

/** Expected notable events of each kind per tick (sets the notable size). */
export const NOTABLE_PER_TICK = 0.25;
const LN10 = 2.302585092994046;

/** Harshness multiplier on every rate, 10^(2(h − 0.65)): 1 at the default, 0.025–5 across the slider. */
export function harshFactor(h: number): number {
  return dexp(2 * (h - 0.65) * LN10);
}

/** Impacts: N(> D km) = 1.5·10⁻⁶·D⁻² per year (Earth's crater record). */
export const IMPACT_RATE_1KM = 1.5e-6;
/** Supereruptions (VEI ≥ 8): one per 50 kyr on an Earth; P(VEI ≥ v) ∝ 10^(−v/1.2). */
export const VEI8_RATE = 2e-5;
export const VEI_SCALE = 1.2;
/** Outgassing (carbon.ts) of an Earth-like world, to scale volcanic rates to this one's volcanism. */
export const OUTGAS_REF = 0.015;
/** Eruptions this large are flood basalts (≥ ~3·10⁵ km³): CO₂ pulses rather than ash winters. */
export const FLOOD_BASALT_VEI = 10.5;
/** Earthquakes: N(≥ M) = 10^(8.1 − M) per year (Gutenberg–Richter, b = 1), capped by fault size.
 *  a = 8.1 matches Earth's catalogue: about 130 M6+, 13 M7+ and one M8+ a year (USGS long-term
 *  averages). Session 1's design had a = 4.5, which is 4,000 times too few. */
export const QUAKE_A = 8.1;
export const QUAKE_MAX = 9.6;
export const TSUNAMI_QUAKE_M = 8.3;
/** Severe droughts: a land region (10⁶ km²) has a year 2σ below its mean rain 2.3 % of years. */
export const DROUGHT_P = 0.023;
const REGION_KM2 = 1e6;

/** A short-lived climate forcing (°C): cooling from ash, sulphate or impact dust; warming from a flood basalt's CO₂. */
export interface Forcing {
  c: number;
  t0: number;
  tau: number;
}

/** Counts of the events below the notable size in the last tick (tier C; not saved). */
export interface DisasterTally {
  quakes: number; // M ≥ 6
  eruptions: number; // VEI ≥ 4
  impacts: number; // D ≥ 1 km
  droughts: number;
}

/** The global temperature offset (°C) of the active forcings at year t. */
export function forcingAt(list: readonly Forcing[], t: number): number {
  let s = 0;
  for (const f of list) if (t >= f.t0) s += f.c * dexp(-(t - f.t0) / f.tau);
  return s;
}

/** Poisson deviate, deterministic: inversion for small means, a rounded normal for large ones. */
export function poisson(rng: Rng, lambda: number): number {
  if (lambda <= 0) return 0;
  if (lambda > 30) return Math.max(0, Math.round(lambda + dsqrt(lambda) * rng.normal()));
  const L = dexp(-lambda);
  let k = 0;
  let p = rng.float();
  while (p > L) {
    k++;
    p *= rng.float();
  }
  return k;
}

/** Picks a cell with probability ∝ weight (weights ≥ 0, total > 0). */
function pickWeighted(rng: Rng, wts: Float64Array, total: number): number {
  let r = rng.float() * total;
  for (let c = 0; c < wts.length; c++) {
    r -= wts[c];
    if (r < 0) return c;
  }
  for (let c = wts.length - 1; c >= 0; c--) if (wts[c] > 0) return c;
  return 0;
}

/** Cells within `radiusKm` of cell c (breadth-first over neighbours), with their distances. */
function cellsWithin(w: World, c0: number, radiusKm: number): { cells: number[]; dist: number[] } {
  const g = w.grid;
  const R = w.params.radiusKm;
  const cells = [c0];
  const dist = [0];
  const seen = new Set<number>([c0]);
  const x0 = g.pos[c0 * 3], y0 = g.pos[c0 * 3 + 1], z0 = g.pos[c0 * 3 + 2];
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      if (seen.has(n)) continue;
      seen.add(n);
      const dot = clamp(g.pos[n * 3] * x0 + g.pos[n * 3 + 1] * y0 + g.pos[n * 3 + 2] * z0, -1, 1);
      // chord → arc is close enough at these radii: arc ≈ chord·(1 + chord²/24)
      const ch = dsqrt(2 - 2 * dot);
      const d = R * ch * (1 + (ch * ch) / 24);
      if (d <= radiusKm) {
        cells.push(n);
        dist.push(d);
      }
    }
  }
  return { cells, dist };
}

/** Lowers the crust into a bowl of depth d0 (m) and radius R (km) about cell c (a crater or caldera). */
export function excavate(w: World, c: number, radiusKm: number, d0: number): number {
  const T = w.tect;
  const f = w.f;
  const gr = w.params.gravity;
  const { cells, dist } = cellsWithin(w, c, radiusKm);
  const done = new Set<number>();
  for (let i = 0; i < cells.length; i++) {
    const cc = cells[i];
    const u = radiusKm > 0 ? dist[i] / radiusKm : 0;
    const d = d0 * (1 - u * u);
    const k = T.cellPart[cc];
    if (k < 0 || done.has(k)) continue;
    done.add(k);
    // isostasy (world.ts): 150 m per km of continental crust, 120 per km of thickened ocean crust
    if (T.pType[k] === 1) {
      const dt = Math.min((d * gr) / 150, T.pThick[k] - 10);
      if (dt > 0) T.pThick[k] -= dt;
    } else {
      const dt = Math.min((d * gr) / 120, T.pThick[k] - 7);
      if (dt > 0) T.pThick[k] -= dt;
    }
    f.elev[cc] -= d;
  }
  return cells.length;
}

/**
 * One tick of disasters ending at year w.t, `dt` years long. Logs the notable events and returns
 * the tally of the rest.
 */
export function disasterTick(w: World, dt: number): DisasterTally {
  const tally: DisasterTally = { quakes: 0, eruptions: 0, impacts: 0, droughts: 0 };
  // forcings older than 10 e-folding times are gone
  w.forcings = w.forcings.filter((fo) => w.t - fo.t0 < 10 * fo.tau);
  if (!w.crustSolid || dt <= 0) return tally;
  const g = w.grid;
  const N = g.N;
  const f = w.f;
  const H = harshFactor(w.params.harshness);
  const rng = new Rng(streamKey(w.seed, 'disaster', w.geoTicks));
  const R = w.params.radiusKm;
  const L = w.oceansExist ? w.seaLevel : -Infinity;
  const tStart = w.t - dt;
  const surfaceKm2 = 4 * PI * R * R;
  // per-year rates scale with surface area, relative to Earth's
  const areaRel = surfaceKm2 / 5.1e8;

  // ---- impacts: N(> D) = k·D⁻² per year, uniform over the sphere
  {
    const k = IMPACT_RATE_1KM * areaRel * H;
    const Dn = Math.max(1, dsqrt((k * dt) / NOTABLE_PER_TICK));
    tally.impacts = poisson(rng, k * dt); // all ≥ 1 km, the notable ones included
    const n = poisson(rng, (k * dt) / (Dn * Dn));
    for (let i = 0; i < n; i++) {
      const D = Dn / dsqrt(1 - rng.float()); // P(> D | > Dn) = (Dn/D)²
      const p = [0, 0, 0];
      rng.unitVector(p);
      const c = nearestCell(w, p[0], p[1], p[2]);
      const t0 = tStart + rng.float() * dt;
      impact(w, c, D, t0);
    }
  }

  // ---- eruptions: VEI ≥ v at VEI8_RATE·10^(−(v − 8)/1.2) per year, at volcanic cells
  {
    const volc = outgassing(w) / OUTGAS_REF;
    const r8 = VEI8_RATE * volc * H;
    const at = (v: number) => r8 * dexp((-(v - 8) / VEI_SCALE) * LN10);
    tally.eruptions = poisson(rng, at(4) * dt);
    // notable: where NOTABLE_PER_TICK are expected, never below VEI 4
    const vn = Math.max(4, r8 * dt > 0 ? 8 + VEI_SCALE * (dlog((r8 * dt) / NOTABLE_PER_TICK) / LN10) : 99);
    const n = poisson(rng, at(vn) * dt);
    if (n > 0) {
      const wts = new Float64Array(N);
      let tot = 0;
      for (let c = 0; c < N; c++) {
        wts[c] = g.area[c] * f.volcanism[c];
        tot += wts[c];
      }
      for (let i = 0; i < n && tot > 0; i++) {
        const v = vn - VEI_SCALE * (dlog(1 - rng.float()) / LN10); // exponential tail above vn
        const c = pickWeighted(rng, wts, tot);
        eruption(w, c, v, tStart + rng.float() * dt);
      }
    }
  }

  // ---- earthquakes: on boundaries and mountain belts; tsunamis from big ones offshore
  {
    const wts = new Float64Array(N);
    let tot = 0;
    for (let c = 0; c < N; c++) {
      wts[c] = g.area[c] * ((f.boundary[c] !== 0 ? 1 : 0) + f.orogeny[c]);
      tot += wts[c];
    }
    // activity relative to an Earth, by the share of the surface that is active
    const act = (tot / (4 * PI)) / 0.12;
    const r = (M: number) => dexp((QUAKE_A - M) * LN10) * areaRel * act * H;
    tally.quakes = poisson(rng, r(6) * dt);
    const Mn = Math.max(7, QUAKE_A + dlog((areaRel * act * H * dt) / NOTABLE_PER_TICK) / LN10);
    if (Mn < QUAKE_MAX && tot > 0) {
      const n = poisson(rng, (r(Mn) - r(QUAKE_MAX)) * dt);
      for (let i = 0; i < n; i++) {
        // truncated Gutenberg–Richter between Mn and the cap
        const u = rng.float();
        const M = Mn - dlog(1 - u * (1 - dexp(-(QUAKE_MAX - Mn) * LN10))) / LN10;
        const c = pickWeighted(rng, wts, tot);
        const t0 = tStart + rng.float() * dt;
        const seq = w.eventSeq;
        addEvent(w, 'earthquake', { magnitude: Math.round(M * 10) / 10 }, [], [{ cell: c }]);
        w.events[w.events.length - 1].tier = M >= 8 ? 'A' : 'B';
        if (w.oceansExist && f.elev[c] < L && M >= TSUNAMI_QUAKE_M) {
          addEvent(w, 'tsunami', { reachCells: Math.round((0.6 * (M - 8) + 1) * 10) / 10, cause: 'earthquake' }, [], [{ cell: c }]);
          const ev = w.events[w.events.length - 1];
          ev.causes = [seq];
        }
      }
    }
  }

  // ---- droughts: per land region and year, from the yearly rain anomaly (needs a water cycle)
  if (w.oceansExist) {
    let landKm2 = 0;
    for (let c = 0; c < N; c++) if (f.elev[c] >= L) landKm2 += g.area[c] * R * R;
    const regions = landKm2 / REGION_KM2;
    const perYear = regions * DROUGHT_P * H;
    tally.droughts = poisson(rng, perYear * dt);
    // only short ticks log droughts one by one (a year's rain means nothing in a 2.5 Myr tick)
    if (dt <= 1000) {
      const n = poisson(rng, perYear * dt);
      const wts = new Float64Array(N);
      let tot = 0;
      for (let c = 0; c < N; c++) {
        // drier climates swing harder: weight by land area and aridity
        if (f.elev[c] < L) continue;
        wts[c] = g.area[c] * (1 + clamp(1 - f.precip[c] / 1000, 0, 1));
        tot += wts[c];
      }
      for (let i = 0; i < n && tot > 0; i++) {
        const c = pickWeighted(rng, wts, tot);
        const z = -2 - rng.float() * 1.5;
        addEvent(w, 'drought', { z: Math.round(z * 10) / 10, rainShare: Math.round((0.5 + 0.5 * (1 + z / 3)) * 100) / 100 }, [], [{ cell: c }]);
        const ev = w.events[w.events.length - 1];
        ev.tier = 'B';
      }
    }
  }
  return tally;
}

/** An impact of a D km body on cell c at year t0: crater, impact winter, tsunami at sea. */
export function impact(w: World, c: number, D: number, t0: number): void {
  const f = w.f;
  const ocean = w.oceansExist && f.elev[c] < w.seaLevel;
  const craterKm = 12 * D;
  const depth = Math.min(3000, 1000 + 100 * D);
  const seq = w.eventSeq;
  const cooling = -Math.min(25, 0.6 * D);
  addEvent(w, 'impact', { diameterKm: Math.round(D * 10) / 10, craterKm: Math.round(craterKm), ocean: ocean ? 1 : 0, coolingC: Math.round(cooling * 10) / 10 }, [], [{ cell: c }]);
  const ev = w.events[w.events.length - 1];
  ev.tier = D >= 10 ? 'A' : 'B';
  if (!ocean || D >= 10) excavate(w, c, craterKm / 2, ocean ? depth / 2 : depth);
  w.forcings.push({ c: cooling, t0, tau: 8 });
  if (ocean && w.oceansExist) {
    addEvent(w, 'tsunami', { reachKm: Math.round(craterKm * 5), cause: 'impact' }, [], [{ cell: c }]);
    const ts = w.events[w.events.length - 1];
    ts.causes = [seq];
    ts.tier = ev.tier;
  }
}

/** An eruption of size VEI v at cell c: ash cooling; a caldera from VEI 8; a CO₂ pulse from flood basalts. */
export function eruption(w: World, c: number, v: number, t0: number): void {
  const vei = Math.round(v * 10) / 10;
  if (v >= FLOOD_BASALT_VEI) {
    // a large igneous province: ~10⁵–10⁶ km³ of basalt over ~1 Myr. Its CO₂ (×1 + 0.5·(VEI − 10))
    // warms the world by ~2.5 °C per doubling until weathering draws it back down, ~0.5 Myr: a
    // transient on top of the carbon balance (carbon.ts), not a change to it (a permanent step
    // pushed the median CO₂ of five test worlds from ~600 to ~1,000 ppm and ended every ice age).
    const warm = (2.5 * dlog(1 + 0.5 * (v - 10))) / dlog(2);
    w.forcings.push({ c: warm, t0, tau: 5e5 });
    addEvent(w, 'supervolcano', { vei, floodBasalt: 1, warmingC: Math.round(warm * 10) / 10 }, [], [{ cell: c }]);
    w.events[w.events.length - 1].tier = 'A';
  } else if (v >= 8) {
    excavate(w, c, 15 * (v - 7), 800);
    w.forcings.push({ c: -4, t0, tau: 15 / 3 }); // −4 °C decaying over ~15 years
    addEvent(w, 'supervolcano', { vei, coolingC: -4 }, [], [{ cell: c }]);
    w.events[w.events.length - 1].tier = 'A';
  } else {
    const cool = -Math.min(4, 0.1 * dexp((v - 6) * LN10));
    w.forcings.push({ c: cool, t0, tau: 1 });
    addEvent(w, 'eruption', { vei, coolingC: Math.round(cool * 100) / 100 }, [], [{ cell: c }]);
    w.events[w.events.length - 1].tier = v >= 6 ? 'A' : 'B';
  }
}

/** The cell nearest a unit vector (hint-grid lookup then a short neighbour walk). */
function nearestCell(w: World, x: number, y: number, z: number): number {
  const g = w.grid;
  let c = 0;
  // start from the cell whose position is closest among a coarse sample, then walk downhill
  let best = -2;
  const step = Math.max(1, Math.floor(g.N / 64));
  for (let s = 0; s < g.N; s += step) {
    const d = g.pos[s * 3] * x + g.pos[s * 3 + 1] * y + g.pos[s * 3 + 2] * z;
    if (d > best) {
      best = d;
      c = s;
    }
  }
  for (;;) {
    let next = c;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      const d = g.pos[n * 3] * x + g.pos[n * 3 + 1] * y + g.pos[n * 3 + 2] * z;
      if (d > best) {
        best = d;
        next = n;
      }
    }
    if (next === c) return c;
    c = next;
  }
}

/**
 * Mean surface temperature leaves [−60, +90] °C for 5,000 years: the world dies. "Leaves": the rule
 * starts once the mean has first been inside the range (the young world condenses its oceans
 * above 90 °C and cools through it).
 */
export const DEATH_MIN_C = -60;
export const DEATH_MAX_C = 90;
export const DEATH_YEARS = 5000;

export function checkWorldDeath(w: World): void {
  if (w.dead || !w.oceansExist) return;
  const g = w.grid;
  let s = 0, a = 0;
  for (let c = 0; c < g.N; c++) {
    s += w.f.tempMean[c] * g.area[c];
    a += g.area[c];
  }
  const T = s / a + forcingAt(w.forcings, w.t);
  if (T >= DEATH_MIN_C && T <= DEATH_MAX_C) {
    w.deathSince = -1;
    if (w.reached.survivable === undefined) w.reached.survivable = w.t;
    return;
  }
  if (w.reached.survivable === undefined) return;
  if (w.deathSince < 0) w.deathSince = w.t;
  else if (w.t - w.deathSince >= DEATH_YEARS) {
    w.dead = true;
    addEvent(w, 'world_death', { meanTempC: Math.round(T) });
  }
}
