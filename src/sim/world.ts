// World state (DESIGN.md §2). Structure-of-arrays per-cell fields plus tectonic state.

import { getGrid, type Grid } from './grid.ts';
import { MinHeap } from './heap.ts';
import { DEG, clamp, dsqrt } from './dmath.ts';
import { Rng, fbm3, streamKey, type WorldSeed } from './rng.ts';
import { SIZE_FREQ, planetParams, seedToWords, type PlanetParams, type WorldSettings } from './settings.ts';
import type { EventType, WorldEvent, EntityRef, PlaceRef } from './events.ts';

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
  vegetated: boolean; // interim plant cover flag until the life layer exists (S4)
  seaLevel: number; // m relative to datum
  waterInventory: number; // sr·m
  contTarget: number; // sr
  contArea: number; // sr
  landFraction: number;
  climatePending: boolean;
  reached: Record<string, number>; // first-time milestones (key -> year)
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
  return w.crustSolid ? 'geologic' : 'formation';
}

/** Tectonic tick length in years for the current era (DESIGN.md §3.0). */
export function geoDt(w: World): number {
  const e = era(w);
  return e === 'formation' || e === 'geologic' ? 2.5e6 : 1e6;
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

  // --- cratons (initial continental nuclei) ---
  // Continental crust includes submerged shelves: Earth has 29% land but 41% continental crust.
  const contTarget = clamp((1 - params.oceanFraction) * 1.4, 0, 0.95) * 4 * Math.PI;
  // Early (Archean-style) nuclei hold about half of the final continental area.
  const cratonTotal = 0.5 * contTarget;
  const isCont = new Uint8Array(N);
  if (cratonTotal > 0) {
    const C = Math.round(3 + 3 * rng.float());
    const each = cratonTotal / C;
    for (let i = 0; i < C; i++) {
      const start = rng.int(N);
      let acc = 0;
      heap.clear();
      heap.push(0, start);
      const seen = new Uint8Array(N);
      seen[start] = 1;
      while (heap.size > 0 && acc < each) {
        const c = heap.pop();
        const cost = heap.topKey;
        if (!isCont[c]) {
          isCont[c] = 1;
          acc += grid.area[c];
        }
        for (let q = grid.nbrStart[c]; q < grid.nbrStart[c + 1]; q++) {
          const n = grid.nbr[q];
          if (!seen[n]) {
            seen[n] = 1;
            heap.push(cost + 1 + 2 * noise[n], n);
          }
        }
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
      tect.pThick[k] = 33 + 6 * noise[c];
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
    vegetated: false,
    seaLevel: -1e9,
    waterInventory: 0,
    contTarget,
    contArea: 0,
    landFraction: 1,
    climatePending: false,
    reached: {},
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
