// World state (DESIGN.md §2). Structure-of-arrays per-cell fields plus tectonic state.

import type { DisasterTally, Forcing } from './disasters.ts';
import { getGrid, type Grid } from './grid.ts';
import { MinHeap } from './heap.ts';
import { DEG, clamp, dsqrt } from './dmath.ts';
import { Rng, fbm3, streamKey, type WorldSeed } from './rng.ts';
import { SIZE_FREQ, planetParams, seedToWords, type PlanetParams, type WorldSettings } from './settings.ts';
import type { EventType, WorldEvent, EntityRef, PlaceRef } from './events.ts';
import type { LifeState } from './life/state.ts';
import type { PeoplesState } from './peoples/state.ts';

export type TypedArray = Float32Array | Float64Array | Int32Array | Int16Array | Uint8Array | Uint16Array | Uint32Array;

/** Per-cell fields. Names are the serialization and transfer keys. */
export interface Fields {
  elev: Float32Array;
  plate: Uint8Array;
  crustType: Uint8Array;
  crustAge: Float32Array;
  thick: Float32Array;
  orogeny: Float32Array;
  volcanism: Float32Array;
  boundary: Uint8Array;
  mana: Float32Array;
  manaBase: Float32Array;
  tempMean: Float32Array;
  tempAmp: Float32Array;
  precip: Float32Array;
  windE: Float32Array;
  windN: Float32Array;
  cloud: Float32Array;
  ice: Float32Array;
  biome: Uint8Array;
  flowTo: Int32Array;
  discharge: Float32Array;
  lake: Float32Array;
}

export const FIELD_TYPES: Record<keyof Fields, 'f32' | 'u8' | 'i32'> = {
  elev: 'f32', plate: 'u8', crustType: 'u8', crustAge: 'f32', thick: 'f32', orogeny: 'f32', volcanism: 'f32',
  boundary: 'u8', mana: 'f32', manaBase: 'f32', tempMean: 'f32', tempAmp: 'f32', precip: 'f32', windE: 'f32',
  windN: 'f32', cloud: 'f32', ice: 'f32', biome: 'u8', flowTo: 'i32', discharge: 'f32', lake: 'f32',
};

export const BOUNDARY = { none: 0, divergent: 1, convergent: 2, transform: 3, collision: 4 } as const;

export interface Tectonics {
  Pcap: number;
  quat: Float64Array; // 4*Pcap  (w, x, y, z)
  axis: Float64Array; // 3*Pcap
  omega: Float64Array; // rad / Myr
  alive: Uint8Array;
  heat: Float64Array;
  born: Float64Array;
  cap: number; // particle capacity
  hi: number; // high-water mark of used particle slots
  pPlate: Int16Array; // -1 = free
  pFrame: Int32Array;
  pThick: Float32Array;
  pAge: Float32Array;
  pOrog: Float32Array;
  pVolc: Float32Array;
  pType: Uint8Array;
  freeList: Int32Array;
  freeCount: number;
  frameMap: Int32Array; // Pcap * N
  hotspots: Float64Array; // 3*H
  cellPart: Int32Array; // N, particle shown at each cell
  /** Pcap², consecutive tectonic ticks each plate pair (min, max) has been in broad collision. */
  sutureRun: Uint8Array;
  /** Unit vector of the mantle downwelling continents gather over (0,0,0 until the first tick). */
  sink: Float64Array;
}

export type Era = 'formation' | 'geologic' | 'biologic' | 'historic';

export interface World {
  settings: WorldSettings;
  params: PlanetParams;
  seed: WorldSeed;
  grid: Grid;
  name: string;
  t: number; // years since formation
  geoTicks: number;
  surfaceTempK: number;
  crustSolid: boolean;
  oceansExist: boolean;
  oceansSince: number; // year oceans formed, or -1
  seaLevel: number; // m relative to datum
  waterInventory: number; // sr·m
  contTarget: number; // sr
  contArea: number; // sr
  landFraction: number;
  /** Atmospheric CO₂ (ppm), from the carbon cycle (carbon.ts). */
  co2: number;
  /** Active short-lived climate forcings from eruptions and impacts (disasters.ts). */
  forcings: Forcing[];
  /** The world-death rule fired (§3.5): geology keeps running, life never returns. */
  dead: boolean;
  /** Year the mean temperature left the survivable range, or −1. */
  deathSince: number;
  /** Events below the notable size in the last tick (tier C counts; not saved). */
  tally: DisasterTally;
  /** Inside a glaciation (land ice above 3 % of land; ends below 1 %), for the event log. */
  glaciated: boolean;
  climatePending: boolean;
  /**
   * The elevation and sea level the applied climate and hydrology were computed from (the lag-1
   * job's input). Display only: frames draw the terrain from it so that coast, rivers, lakes and
   * biomes on screen describe one moment. Not saved and not fingerprinted; null means the current
   * fields (a settled or freshly loaded world).
   */
  shown: { elev: Float32Array; seaLevel: number; pet?: Float32Array; gdd5?: Float32Array } | null;
  reached: Record<string, number>; // first-time milestones (key -> year)
  /** The life system (DESIGN.md §3.6), null until the first life appears. */
  life: LifeState | null;
  /** Peoples, cultures, languages and polities (DESIGN.md §3.7–3.8), null until the first people. */
  peoples: PeoplesState | null;
  f: Fields;
  tect: Tectonics;
  rngTect: Rng;
  events: WorldEvent[];
  eventSeq: number;
}

export const T_EQ = 288; // K, radiative equilibrium surface temperature reference
export const FORMATION_TAU = 30e6; // years

export function allocFields(N: number): Fields {
  const out: Partial<Fields> = {};
  for (const [k, ty] of Object.entries(FIELD_TYPES) as [keyof Fields, string][]) {
    const arr = ty === 'f32' ? new Float32Array(N) : ty === 'u8' ? new Uint8Array(N) : new Int32Array(N);
    (out as Record<string, TypedArray>)[k] = arr;
  }
  return out as Fields;
}

export function addEvent(w: World, type: EventType, data: Record<string, number | string> = {}, actors: EntityRef[] = [], places: PlaceRef[] = []): void {
  w.events.push({ seq: w.eventSeq++, year: w.t, type, actors, places, objects: [], data });
}

export function era(w: World): Era {
  if (w.peoples) return 'historic';
  if (w.life) return 'biologic';
  return w.crustSolid ? 'geologic' : 'formation';
}

/**
 * Tectonic tick length in years for the current era (DESIGN.md §3.0). The biologic era keeps the
 * 2.5 Myr tick: life runs once per tectonic tick and is written in rates, so it does not depend on
 * the tick length (see §3.6 "Time step"). The historic era (session 5) switches to 1 Myr.
 */
export function geoDt(w: World): number {
  const P = w.peoples;
  if (P) return peoplesDt(P);
  return 2.5e6;
}

/**
 * The historic era's step (§3.0): 10 years while every people is a band or tribe without a
 * settlement, 1 year once any settlement exists. Life, climate and disasters run every 100 years
 * and tectonics every 1 Myr inside it (simulation.ts).
 */
export function peoplesDt(P: PeoplesState): number {
  for (let i = 1; i < P.settlements.length; i++) if (P.settlements[i].abandoned < 0) return 1;
  return 10;
}

function allocTectonics(N: number, Pcap: number, cap: number): Tectonics {
  return {
    Pcap,
    quat: new Float64Array(4 * Pcap),
    axis: new Float64Array(3 * Pcap),
    omega: new Float64Array(Pcap),
    alive: new Uint8Array(Pcap),
    heat: new Float64Array(Pcap),
    born: new Float64Array(Pcap),
    sutureRun: new Uint8Array(Pcap * Pcap),
    sink: new Float64Array(3),
    cap,
    hi: 0,
    pPlate: new Int16Array(cap).fill(-1),
    pFrame: new Int32Array(cap),
    pThick: new Float32Array(cap),
    pAge: new Float32Array(cap),
    pOrog: new Float32Array(cap),
    pVolc: new Float32Array(cap),
    pType: new Uint8Array(cap),
    freeList: new Int32Array(cap),
    freeCount: 0,
    frameMap: new Int32Array(Pcap * N).fill(-1),
    hotspots: new Float64Array(0),
    cellPart: new Int32Array(N),
  };
}

/** Creates the initial (t = 0, molten) state of a world. */
export function createWorld(settings: WorldSettings): World {
  const seed = seedToWords(settings.seed);
  const params = planetParams(settings);
  const grid = getGrid(SIZE_FREQ[settings.size]);
  const N = grid.N;
  const rng = Rng.stream(seed, 'tectonics');
  const f = allocFields(N);

  // --- plates ---
  const P0 = clamp(Math.round(9 + 5 * params.radiusEarth + 4 * rng.float()), 6, 30);
  const Pcap = 48;
  const tect = allocTectonics(N, Pcap, Math.ceil(N * 1.25));

  const noiseKey = streamKey(seed, 'tectonics.noise');
  const noise = new Float32Array(N);
  for (let c = 0; c < N; c++) {
    noise[c] = 0.5 + 0.5 * fbm3(grid.pos[c * 3] * 3 + 11, grid.pos[c * 3 + 1] * 3 + 7, grid.pos[c * 3 + 2] * 3 + 3, noiseKey, 3);
  }

  // distinct seed cells
  const seeds: number[] = [];
  while (seeds.length < P0 && seeds.length < N) {
    const c = rng.int(N);
    if (!seeds.includes(c)) seeds.push(c);
  }
  const growth = seeds.map(() => 0.6 + 1.0 * rng.float());
  const plateOf = new Int16Array(N).fill(-1);
  const heap = new MinHeap(N * 2);
  seeds.forEach((c, p) => heap.push(0, c * 64 + p));
  while (heap.size > 0) {
    const v = heap.pop();
    const cost = heap.topKey;
    const c = Math.floor(v / 64);
    const p = v % 64;
    if (plateOf[c] >= 0) continue;
    plateOf[c] = p;
    for (let q = grid.nbrStart[c]; q < grid.nbrStart[c + 1]; q++) {
      const n = grid.nbr[q];
      if (plateOf[n] < 0) heap.push(cost + (1 + 1.4 * noise[n]) * growth[p], n * 64 + p);
    }
  }

  for (let p = 0; p < P0; p++) {
    tect.alive[p] = 1;
    tect.quat[p * 4] = 1;
    rng.unitVector(tect.axis, p * 3);
    tect.omega[p] = rng.range(0.25, 1.1) * DEG;
    tect.born[p] = 0;
  }

  // --- cratons (initial continental nuclei, DESIGN.md §3.1 step 1) ---
  // Continental crust includes submerged shelves: Earth has 29% land but 41% continental crust.
  const contTarget = clamp((1 - params.oceanFraction) * 1.4, 0, 0.95) * 4 * Math.PI;
  // Early (Archean-style) nuclei hold about half of the final continental area.
  const cratonTotal = 0.5 * contTarget;
  const isCont = new Uint8Array(N);
  // margin depth of each continental cell: 0 at the craton's edge, 1 deep inside
  const inland = new Float32Array(N);
  if (cratonTotal > 0) {
    // Each craton is an elongated ellipse in a domain-warped metric, roughened by fractal
    // noise and filled to its share of the area from the highest potential down: shapes are
    // irregular, with peninsulas and bays, and the total area is exact.
    const C = Math.round(3 + 3 * rng.float());
    const warpKey = streamKey(seed, 'craton.warp');
    const roughKey = streamKey(seed, 'craton.rough');
    const wp = new Float64Array(N * 3);
    const rough = new Float32Array(N);
    for (let c = 0; c < N; c++) {
      const x = grid.pos[c * 3], y = grid.pos[c * 3 + 1], z = grid.pos[c * 3 + 2];
      const wx = x + 0.22 * fbm3(x * 2.2 + 5.1, y * 2.2 + 1.7, z * 2.2 + 9.3, warpKey, 4);
      const wy = y + 0.22 * fbm3(x * 2.2 + 3.3, y * 2.2 + 8.2, z * 2.2 + 2.6, warpKey + 1, 4);
      const wz = z + 0.22 * fbm3(x * 2.2 + 7.7, y * 2.2 + 4.4, z * 2.2 + 6.1, warpKey + 2, 4);
      const il = 1 / dsqrt(wx * wx + wy * wy + wz * wz);
      wp[c * 3] = wx * il;
      wp[c * 3 + 1] = wy * il;
      wp[c * 3 + 2] = wz * il;
      rough[c] = fbm3(x * 7 + 2.5, y * 7 + 6.5, z * 7 + 4.5, roughKey, 5);
    }
    const weights: number[] = [];
    for (let i = 0; i < C; i++) weights.push(0.6 + 0.8 * rng.float());
    const wsum = weights.reduce((a, b) => a + b, 0);
    const pot = new Float64Array(N);
    const order = new Float64Array(N);
    const ctr = [0, 0, 0];
    const ax = [0, 0, 0];
    for (let i = 0; i < C; i++) {
      const each = (cratonTotal * weights[i]) / wsum;
      rng.unitVector(ctr);
      rng.unitVector(ax);
      // long axis: a tangent direction at the centre
      const d = ax[0] * ctr[0] + ax[1] * ctr[1] + ax[2] * ctr[2];
      let tx = ax[0] - d * ctr[0], ty = ax[1] - d * ctr[1], tz = ax[2] - d * ctr[2];
      const tl = 1 / dsqrt(tx * tx + ty * ty + tz * tz);
      tx *= tl;
      ty *= tl;
      tz *= tl;
      const bx = ctr[1] * tz - ctr[2] * ty, by = ctr[2] * tx - ctr[0] * tz, bz = ctr[0] * ty - ctr[1] * tx;
      const aspect = 1.6 + 1.6 * rng.float();
      const sa = 1 / dsqrt(aspect), sb = dsqrt(aspect);
      const R = dsqrt(each / Math.PI);
      for (let c = 0; c < N; c++) {
        const px = wp[c * 3], py = wp[c * 3 + 1], pz = wp[c * 3 + 2];
        const cosc = px * ctr[0] + py * ctr[1] + pz * ctr[2];
        const along = px * tx + py * ty + pz * tz;
        const across = px * bx + py * by + pz * bz;
        // gnomonic-like tangent coordinates; the far hemisphere is never part of this craton
        const u = cosc > 0.05 ? (along / cosc) * sa : 1e3;
        const v = cosc > 0.05 ? (across / cosc) * sb : 1e3;
        pot[c] = 1 - dsqrt(u * u + v * v) / R + 0.42 * rough[c];
        order[c] = c;
      }
      // fill from the highest potential down until this craton has its area
      const idx = Array.from(order).sort((a, b) => pot[b] - pot[a] || a - b);
      let acc = 0;
      const taken: number[] = [];
      for (const c of idx) {
        if (acc >= each) break;
        if (isCont[c]) continue;
        isCont[c] = 1;
        acc += grid.area[c];
        taken.push(c);
      }
      if (taken.length) {
        const edge = pot[taken[taken.length - 1]];
        const top = pot[taken[0]];
        for (const c of taken) inland[c] = clamp((pot[c] - edge) / Math.max(1e-9, top - edge), 0, 1);
      }
    }
  }

  // --- particles: one per cell, frame cell = cell (Q = identity at t = 0) ---
  for (let c = 0; c < N; c++) {
    const k = c;
    const p = plateOf[c];
    tect.pPlate[k] = p;
    tect.pFrame[k] = c;
    if (isCont[c]) {
      tect.pType[k] = 1;
      // thin at the margins (shelves and coastal plains), thicker inland
      const m = inland[c] < 0.35 ? inland[c] / 0.35 : 1;
      tect.pThick[k] = 30 + 4.5 * m + 4.5 * inland[c] * noise[c];
      tect.pAge[k] = 200;
    } else {
      tect.pType[k] = 0;
      tect.pThick[k] = 7;
      tect.pAge[k] = 15 + 50 * noise[c];
    }
    tect.frameMap[p * N + c] = k;
    tect.cellPart[c] = k;
  }
  tect.hi = N;

  // --- hotspots (fixed in the mantle frame) ---
  const H = Math.round(3 + 4 * rng.float());
  tect.hotspots = new Float64Array(3 * H);
  for (let h = 0; h < H; h++) rng.unitVector(tect.hotspots, h * 3);

  // --- static ley-line base for mana ---
  const manaKey = streamKey(seed, 'mana');
  for (let c = 0; c < N; c++) {
    const n = fbm3(grid.pos[c * 3] * 4, grid.pos[c * 3 + 1] * 4, grid.pos[c * 3 + 2] * 4, manaKey, 3);
    const r = 1 - (n < 0 ? -n : n);
    let r8 = r * r;
    r8 *= r8;
    r8 *= r8;
    f.manaBase[c] = r8;
  }

  const w: World = {
    settings,
    params,
    seed,
    grid,
    name: '',
    t: 0,
    geoTicks: 0,
    surfaceTempK: 1800,
    crustSolid: false,
    oceansExist: false,
    oceansSince: -1,
    seaLevel: -1e9,
    waterInventory: 0,
    contTarget,
    contArea: 0,
    landFraction: 1,
    co2: 280,
    glaciated: false,
    forcings: [],
    dead: false,
    deathSince: -1,
    tally: { quakes: 0, eruptions: 0, impacts: 0, droughts: 0 },
    climatePending: false,
    shown: null,
    reached: {},
    life: null,
    peoples: null,
    f,
    tect,
    rngTect: rng,
    events: [],
    eventSeq: 0,
  };
  return w;
}

/** Isostatic elevation (m relative to datum) of a particle, before gravity scaling. */
export function isostasy(type: number, thick: number, age: number): number {
  if (type === 1) return 300 + 150 * (thick - 35);
  const a = age < 180 ? age : 180;
  const t = thick > 7 ? thick - 7 : 0;
  // Airy freeboard of thickened basaltic crust: (rho_m - rho_oc) / rho_m ~ 0.12 km per km
  return -2600 - 330 * dsqrt(a > 0 ? a : 0) + 120 * t;
}
