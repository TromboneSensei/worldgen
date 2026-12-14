import { describe, expect, it } from 'vitest';
import { computeClimate, energyBalance, landET, type ClimateParams } from '../../src/sim/climate.ts';
import { buildGrid } from '../../src/sim/grid.ts';
import { computeHydrology } from '../../src/sim/hydrology.ts';

const EARTH: ClimateParams = { tiltDeg: 23.4, dayHours: 24, luminosity: 1, radiusEarth: 1, gravity: 1, oceanFraction: 0.7, co2: 280, forcing: 0, aerosolC: 0 };
const g = buildGrid(32);
const D = 180 / Math.PI;

/** Ocean world with one continent spanning longitudes -60..60 and a N-S ridge at -5..5. */
function ridgeWorld(): Float32Array {
  const e = new Float32Array(g.N).fill(-3500);
  for (let c = 0; c < g.N; c++) {
    const lon = g.lon[c] * D;
    if (lon > -60 && lon < 60) e[c] = 200;
    if (lon > -6 && lon < 6) e[c] = 3500;
  }
  return e;
}

describe('energy balance model', () => {
  it('gives an Earth-like mean temperature and gradient', () => {
    const b = energyBalance(EARTH);
    let mean = 0, w = 0;
    for (let i = 0; i < 180; i++) {
      const cw = Math.cos(((-89.5 + i) * Math.PI) / 180);
      mean += b.T[i] * cw;
      w += cw;
    }
    mean /= w;
    expect(mean).toBeGreaterThan(5);
    expect(mean).toBeLessThan(22);
    expect(b.T[90]).toBeGreaterThan(b.T[5] + 25);
  });
  it('a dimmer sun can freeze the planet (ice-albedo feedback)', () => {
    const cold = energyBalance({ ...EARTH, luminosity: 0.85 });
    expect(cold.T[90]).toBeLessThan(0);
  });
});

describe('climate on a flat continent', () => {
  it('westerlies carry rain far inland: 1,500-2,300 km from the west coast gets ≥ 0.45 of the coast (§3.1a)', () => {
    const elev = new Float32Array(g.N).fill(-3500);
    for (let c = 0; c < g.N; c++) {
      const lon = g.lon[c] * D;
      if (lon > -60 && lon < 60) elev[c] = 200;
    }
    const out = computeClimate(g, { elev, seaLevel: 0, oceansExist: true, surfaceTempK: 288, orogeny: new Float32Array(g.N), vegetated: true, params: EARTH });
    const band = (lonLo: number, lonHi: number) => {
      let s = 0, n = 0;
      for (let c = 0; c < g.N; c++) {
        const lat = g.lat[c] * D, lon = g.lon[c] * D;
        if (lat >= 38 && lat <= 55 && lon >= lonLo && lon < lonHi) { s += out.precip[c]; n++; }
      }
      return s / n;
    };
    // at 46° one degree of longitude is ~77 km: -40..-30 is 1,550-2,300 km from the coast at -60
    expect(band(-40, -30)).toBeGreaterThan(0.45 * band(-60, -52));
  });
});

describe('climate on a ridge continent', () => {
  const elev = ridgeWorld();
  const out = computeClimate(g, { elev, seaLevel: 0, oceansExist: true, surfaceTempK: 288, orogeny: new Float32Array(g.N), vegetated: true, params: EARTH });
  const band = (latLo: number, latHi: number, lonLo: number, lonHi: number) => {
    let s = 0, n = 0;
    for (let c = 0; c < g.N; c++) {
      const lat = g.lat[c] * D, lon = g.lon[c] * D;
      if (lat >= latLo && lat <= latHi && lon >= lonLo && lon <= lonHi) { s += out.precip[c]; n++; }
    }
    return s / n;
  };
  it('westerlies: the west (windward) side is wetter than the east (rain shadow)', () => {
    const west = band(38, 55, -25, -7);
    const east = band(38, 55, 7, 25);
    expect(west).toBeGreaterThan(east * 1.4);
  });
  it('trade winds: the east (windward) side is wetter than the west', () => {
    const west = band(8, 25, -25, -7);
    const east = band(8, 25, 7, 25);
    expect(east).toBeGreaterThan(west * 1.4);
  });
  it('mountains are colder than lowlands at the same latitude', () => {
    let hi = 0, hiN = 0, lo = 0, loN = 0;
    for (let c = 0; c < g.N; c++) {
      const lat = g.lat[c] * D;
      if (lat < 30 || lat > 45) continue;
      if (elev[c] > 3000) { hi += out.tempMean[c]; hiN++; }
      else if (elev[c] > 0) { lo += out.tempMean[c]; loN++; }
    }
    expect(lo / loN - hi / hiN).toBeGreaterThan(15);
  });
  it('land recycles its rain: vegetated land returns more, and more of it falls on land', () => {
    const inp = { elev, seaLevel: 0, oceansExist: true, surfaceTempK: 288, orogeny: new Float32Array(g.N), params: EARTH, diagnostics: true };
    const veg = computeClimate(g, { ...inp, vegetated: true }).diag!;
    const bare = computeClimate(g, { ...inp, vegetated: false }).diag!;
    expect(veg.landRecycledShare).toBeGreaterThan(0.15);
    expect(veg.landRecycledShare).toBeLessThan(0.6);
    expect(veg.landRecycledShare).toBeGreaterThan(bare.landRecycledShare * 1.5);
    expect(veg.landMeanPrecip).toBeGreaterThan(bare.landMeanPrecip);
  });
  it('Budyko ET: wet places return about PET, dry places nearly all their rain', () => {
    expect(landET(3000, 1000, true)).toBeGreaterThan(850);
    expect(landET(3000, 1000, true)).toBeLessThanOrEqual(1000);
    expect(landET(200, 1500, true) / 200).toBeGreaterThan(0.9);
    expect(landET(200, 1500, false)).toBeLessThan(landET(200, 1500, true));
    expect(landET(0, 1500, true)).toBe(0);
  });
  it('subtropics (~25-30°) are drier than the equator', () => {
    expect(band(-5, 5, -180, 180)).toBeGreaterThan(band(24, 32, -180, 180));
  });
  it('hydrology fills pits into lakes and drains everything', () => {
    const e = ridgeWorld();
    // dig a pit on the continent
    let pit = -1;
    for (let c = 0; c < g.N; c++) if (Math.abs(g.lat[c] * D - 20) < 3 && Math.abs(g.lon[c] * D + 30) < 3) { pit = c; break; }
    e[pit] = -50;
    const hy = computeHydrology(g, { elev: e, seaLevel: 0, oceansExist: true, precip: out.precip, tempMean: out.tempMean, radiusKm: 6371, vegetated: true });
    // pit is below sea level but not connected to the ocean → treated as ocean in session 1; neighbours drain
    for (let c = 0; c < g.N; c++) {
      let cur = c, steps = 0;
      while (hy.flowTo[cur] >= 0) { cur = hy.flowTo[cur]; expect(++steps).toBeLessThanOrEqual(g.N); }
    }
    // a depression above sea level becomes a lake
    const e2 = ridgeWorld();
    const ring = [pit];
    for (let q = g.nbrStart[pit]; q < g.nbrStart[pit + 1]; q++) ring.push(g.nbr[q]);
    e2[pit] = 20;
    const uniform = (v: number) => new Float32Array(g.N).fill(v);
    const run = (P: number) => computeHydrology(g, { elev: e2, seaLevel: 0, oceansExist: true, precip: uniform(P), tempMean: uniform(15), radiusKm: 6371, vegetated: true });
    // wet climate: the pit fills to its rim and spills on toward the sea
    const wet = run(3000);
    expect(wet.lake[pit]).toBeGreaterThan(100);
    let cur = pit, steps = 0;
    while (wet.flowTo[cur] >= 0) { cur = wet.flowTo[cur]; steps++; }
    expect(e2[cur]).toBeLessThan(0); // reached the sea
    expect(steps).toBeGreaterThan(0);
    // dry climate: evaporation beats inflow, so the basin is closed and its lake shallow
    const dry = run(150);
    expect(dry.lake[pit]).toBeGreaterThan(0.5);
    expect(dry.lake[pit]).toBeLessThan(wet.lake[pit]);
    cur = pit;
    while (dry.flowTo[cur] >= 0) cur = dry.flowTo[cur];
    expect(e2[cur]).toBeGreaterThanOrEqual(0); // ends on land: endorheic
  });
});
