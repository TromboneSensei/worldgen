// Packs a World into texture-ready arrays for the renderer (runs in the sim worker).
// Not simulation code: nothing here feeds back into the world state.

import { BIOME, BIOME_NAMES } from '../sim/climate.ts';
import { climateZone, ZONE_NAMES } from '../render/palette.ts';
import { headingOf, plateMotion, type LayerBuilder } from './layerdata.ts';
import { RIVER_THRESHOLD } from '../sim/hydrology.ts';
import type { World } from '../sim/world.ts';
import { cellLife, lifeSummary } from './lifeinfo.ts';
import { cellFood } from './foodview.ts';
import { BOUNDARY } from '../sim/world.ts';
import { era, geoDt } from '../sim/world.ts';
import { fingerprint } from '../sim/fingerprint.ts';
import { TEX_WIDTH, texHeight, type CellInfo, type FramePayload, type FrameStats } from './protocol.ts';

export function buildFrame(w: World, perf: { tickMs: number; yearsPerSecond: number }): FramePayload {
  const g = w.grid;
  const N = g.N;
  const f = w.f;
  // terrain as of the applied climate and hydrology (world.ts `shown`), so the coast, rivers,
  // lakes and biomes drawn together all describe one moment
  const E = w.shown?.elev ?? f.elev;
  const L = w.shown ? w.shown.seaLevel : w.seaLevel;
  const size = TEX_WIDTH * texHeight(N) * 4;
  const texA = new Float32Array(size);
  const texB = new Float32Array(size);
  const texC = new Uint8Array(size);
  const texL = new Uint8Array(size);
  const extra = new Float32Array(size);
  const R = w.params.radiusKm * 1000;
  const P = g.pos;
  let tSum = 0;
  let aSum = 0;
  let alive = 0;
  for (let p = 0; p < w.tect.Pcap; p++) if (w.tect.alive[p]) alive++;
  for (let c = 0; c < N; c++) {
    const o = c * 4;
    const h = E[c];
    texA[o] = h;
    texA[o + 1] = f.tempMean[c];
    texA[o + 2] = f.precip[c];
    texA[o + 3] = f.tempAmp[c];
    tSum += f.tempMean[c] * g.area[c];
    aSum += g.area[c];

    // least-squares tangent gradient of elevation (m per m)
    const px = P[c * 3], py = P[c * 3 + 1], pz = P[c * 3 + 2];
    let sxx = 0, sxy = 0, syy = 0, bx = 0, by = 0;
    const ex = g.east[c * 3], ey = g.east[c * 3 + 1], ez = g.east[c * 3 + 2];
    const nx = g.north[c * 3], ny = g.north[c * 3 + 1], nz = g.north[c * 3 + 2];
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      const dx = P[n * 3] - px, dy = P[n * 3 + 1] - py, dz = P[n * 3 + 2] - pz;
      const u = dx * ex + dy * ey + dz * ez;
      const v = dx * nx + dy * ny + dz * nz;
      const dh = E[n] - h;
      sxx += u * u;
      sxy += u * v;
      syy += v * v;
      bx += u * dh;
      by += v * dh;
    }
    const det = sxx * syy - sxy * sxy;
    let ge = 0, gn = 0;
    if (det > 0) {
      ge = (syy * bx - sxy * by) / det / R;
      gn = (sxx * by - sxy * bx) / det / R;
    }
    texB[o] = ge * ex + gn * nx;
    texB[o + 1] = ge * ey + gn * ny;
    texB[o + 2] = ge * ez + gn * nz;
    const above = h - (w.oceansExist ? L : 0);
    texB[o + 3] = Math.min(1, Math.max(0, 0.15 + 0.6 * f.orogeny[c] + 0.4 * f.volcanism[c] + (above > 0 ? above / 6000 : 0)));

    texC[o] = f.biome[c];
    texC[o + 1] = Math.round(Math.min(1, Math.max(0, f.ice[c])) * 255);
    texC[o + 2] = f.plate[c];
    texC[o + 3] = (f.crustType[c] === 1 ? 1 : 0) | (f.lake[c] > 0.5 ? 2 : 0) | (f.discharge[c] >= RIVER_THRESHOLD ? 4 : 0) | (cityLights(w, c) << 3);

    extra[o] = f.cloud[c];
    extra[o + 1] = f.mana[c];
    extra[o + 2] = f.windE[c];
    extra[o + 3] = f.windN[c];
  }

  // river segments: land cells with enough discharge, to their downstream cell
  const from: number[] = [];
  const q: number[] = [];
  if (w.oceansExist) {
    for (let c = 0; c < N; c++) {
      const d = f.discharge[c];
      const to = f.flowTo[c];
      if (d >= RIVER_THRESHOLD && to >= 0 && E[c] > L && f.lake[c] <= 0.5) {
        from.push(c, to);
        q.push(d);
      }
    }
  }

  let landA = 0, iceA = 0;
  if (w.oceansExist) {
    for (let c = 0; c < N; c++) {
      if (E[c] < L) continue;
      landA += w.grid.area[c];
      if (f.ice[c] > 0.5) iceA += w.grid.area[c];
    }
  }
  const stats: FrameStats = {
    year: w.t,
    ticks: w.geoTicks,
    era: era(w),
    seaLevel: L,
    surfaceTempK: w.surfaceTempK,
    crustSolid: w.crustSolid,
    oceansExist: w.oceansExist,
    landPlants: hasCover(w),
    landFraction: w.landFraction,
    plates: alive,
    meanTempC: tSum / aSum,
    co2: w.co2,
    landIce: landA > 0 ? iceA / landA : 0,
    glaciated: w.glaciated,
    tally: { ...w.tally },
    tickYears: geoDt(w),
    life: lifeSummary(w),
    fingerprint: fingerprint(w),
    tickMs: perf.tickMs,
    yearsPerSecond: perf.yearsPerSecond,
  };
  if (w.life) lifeTexture(w, texL);
  return { stats, texA, texB, texC, texL, extra, rivers: new Uint32Array(from), riverQ: new Float32Array(q) };
}

export function frameTransferables(fr: FramePayload): ArrayBuffer[] {
  return [fr.texA.buffer, fr.texB.buffer, fr.texC.buffer, fr.texL.buffer, fr.extra.buffer, fr.rivers.buffer, fr.riverQ.buffer] as ArrayBuffer[];
}

const BOUNDARY_NAMES: Record<number, string> = {
  [BOUNDARY.none]: 'plate interior',
  [BOUNDARY.divergent]: 'divergent (rift / ridge)',
  [BOUNDARY.convergent]: 'convergent (subduction)',
  [BOUNDARY.transform]: 'transform fault',
  [BOUNDARY.collision]: 'continental collision',
};

function biomeWhy(w: World, c: number, sea: boolean): string {
  const f = w.f;
  const T = f.tempMean[c], P = f.precip[c], A = f.tempAmp[c];
  const b = f.biome[c];
  if (sea) return b === BIOME.seaIce ? 'Sea water below its freezing point most of the year' : b === BIOME.reef ? 'Warm, shallow, clear water' : 'Open sea; the biome follows depth and temperature';
  if (b === BIOME.iceSheet) return `Cold enough (${T.toFixed(0)} °C) for ice to last all year`;
  if (b === BIOME.alpine) return 'High mountain terrain above the tree line';
  if (b === BIOME.lake) return 'A lake';
  if (b === BIOME.wetland) return 'Water-logged ground near rivers or lakes';
  const pet = w.shown?.pet?.[c];
  const dry = pet && pet > 0 ? `rain is ${Math.round((100 * P) / pet)} % of potential evaporation` : `${Math.round(P)} mm of rain`;
  return `${T.toFixed(0)} °C mean (±${A.toFixed(0)} °C through the year); ${dry}`;
}

export function cellInfo(w: World, c: number, layers?: LayerBuilder, selectedSpecies = -1): CellInfo {
  const g = w.grid;
  const f = w.f;
  const k = w.tect.cellPart[c];
  const E = w.shown?.elev ?? f.elev;
  const L = w.shown ? w.shown.seaLevel : w.seaLevel;
  const sea = w.oceansExist && E[c] < L;
  const pet = w.shown?.pet?.[c] ?? 0;
  const gdd5 = w.shown?.gdd5?.[c] ?? 0;
  const bs = f.biome[c];
  const zone = sea ? 0 : climateZone(f.tempMean[c], f.tempAmp[c], f.precip[c], pet > 0 ? f.precip[c] / pet : 0, bs === BIOME.mediterranean, bs === BIOME.alpine, bs === BIOME.iceSheet || f.ice[c] > 0.5);
  const pm = { speed: 0, tx: 0, ty: 0, tz: 0 };
  const plateAlive = w.tect.alive[f.plate[c]] === 1;
  if (plateAlive) plateMotion(w, f.plate[c], g.pos[c * 3], g.pos[c * 3 + 1], g.pos[c * 3 + 2], pm);
  const [cu, cv] = layers ? layers.currentAt(c) : [0, 0];
  return {
    petMm: pet,
    gdd5,
    aridity: pet > 0 ? f.precip[c] / pet : 0,
    coldestC: f.tempMean[c] - f.tempAmp[c],
    warmestC: f.tempMean[c] + f.tempAmp[c],
    zone: ZONE_NAMES[zone],
    cloud: f.cloud[c],
    volcanism: f.volcanism[c],
    orogeny: f.orogeny[c],
    plateSpeedCmYr: pm.speed,
    plateHeadingDeg: pm.speed > 0 ? headingOf(g, c, pm.tx, pm.ty, pm.tz) : 0,
    currentSpeed: Math.hypot(cu, cv),
    currentHeadingDeg: cu === 0 && cv === 0 ? 0 : ((Math.atan2(cu, cv) * 180) / Math.PI + 360) % 360,
    isSea: sea,
    biomeWhy: biomeWhy(w, c, sea),
    life: cellLife(w, c, selectedSpecies),
    food: sea ? null : cellFood(w, c),
    cell: c,
    latDeg: (g.lat[c] * 180) / Math.PI,
    lonDeg: (g.lon[c] * 180) / Math.PI,
    elev: (w.shown?.elev ?? f.elev)[c],
    seaLevel: w.shown ? w.shown.seaLevel : w.seaLevel,
    tempMeanC: f.tempMean[c],
    tempAmpC: f.tempAmp[c],
    precipMm: f.precip[c],
    biome: BIOME_NAMES[f.biome[c]] ?? 'Unknown',
    plate: f.plate[c],
    crust: f.crustType[c] === 1 ? 'continental' : 'oceanic',
    crustAgeMyr: k >= 0 ? w.tect.pAge[k] : 0,
    thicknessKm: f.thick[c],
    discharge: f.discharge[c],
    lakeDepth: f.lake[c],
    ice: f.ice[c],
    windE: f.windE[c],
    windN: f.windN[c],
    mana: f.mana[c],
    boundary: BOUNDARY_NAMES[f.boundary[c]] ?? 'unknown',
  };
}

/**
 * Night-side light of a cell, 0–31, in texC flags bits 3–7 (DESIGN.md §5). The hook for session 6:
 * nothing is lit until settlements exist, when this reads their population.
 */
export function cityLights(_w: World, _c: number): number {
  return 0;
}

/**
 * The life texture: per cell the dominant producer's pigment (sRGB) and, on land, the plant cover;
 * at sea alpha marks a marine producer, so shallow water takes a faint tint of its colour.
 */
function lifeTexture(w: World, out: Uint8Array): void {
  const L = w.life;
  if (!L) return;
  const N = w.grid.N;
  const pig = L.pigment;
  const cover = L.plantCover;
  for (let c = 0; c < N; c++) {
    const o = c * 4;
    const r = pig[c * 3], g = pig[c * 3 + 1], b = pig[c * 3 + 2];
    out[o] = r;
    out[o + 1] = g;
    out[o + 2] = b;
    out[o + 3] = cover[c] > 0 ? Math.round(Math.min(1, cover[c]) * 255) : r + g + b > 0 ? 255 : 0;
  }
}

/** Land plants grow somewhere now (soils form under them; without them the land is raw rock). */
function hasCover(w: World): boolean {
  const L = w.life;
  if (!L) return false;
  const c = L.plantCover;
  for (let i = 0; i < c.length; i++) if (c[i] > 0) return true;
  return false;
}
