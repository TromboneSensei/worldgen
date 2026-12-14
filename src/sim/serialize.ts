// Binary snapshot format (DESIGN.md §1.5). Lossless: a loaded world continues
// bit-identically to the one that was saved.
//
// Layout (little-endian):
//   'WGEN' | u32 formatVersion | u32 headerBytes | header JSON (UTF-8) | pad to 8 | array data
// header = { meta: {...}, arrays: [{ name, type, offset, length }] }  (offset relative to data start)

import { getGrid } from './grid.ts';
import { Rng } from './rng.ts';
import { SIZE_FREQ, planetParams, seedToWords, type WorldSettings } from './settings.ts';
import { FIELD_TYPES, type Fields, type Tectonics, type TypedArray, type World } from './world.ts';
import type { WorldEvent } from './events.ts';

/**
 * Save format version. Bumped whenever a saved world would no longer load or continue the same
 * way. 2: session 2 continent model (cratons, collisions, graded erosion).
 */
export const FORMAT_VERSION = 2;

type ArrType = 'f32' | 'f64' | 'i32' | 'i16' | 'u8';

const TECT_ARRAYS: Record<string, ArrType> = {
  quat: 'f64', axis: 'f64', omega: 'f64', alive: 'u8', heat: 'f64', born: 'f64',
  pPlate: 'i16', pFrame: 'i32', pThick: 'f32', pAge: 'f32', pOrog: 'f32', pVolc: 'f32', pType: 'u8',
  freeList: 'i32', frameMap: 'i32', hotspots: 'f64', cellPart: 'i32', sutureRun: 'u8', sink: 'f64',
};

interface ArrayEntry {
  name: string;
  type: ArrType;
  offset: number;
  length: number;
}

interface Meta {
  settings: WorldSettings;
  name: string;
  t: number;
  geoTicks: number;
  surfaceTempK: number;
  crustSolid: boolean;
  oceansExist: boolean;
  oceansSince: number;
  vegetated: boolean;
  seaLevel: number;
  waterInventory: number;
  contTarget: number;
  contArea: number;
  landFraction: number;
  /** Absent in format-2 saves made before the carbon cycle (loaded as 280 ppm, no glaciation). */
  co2?: number;
  glaciated?: boolean;
  forcings?: { c: number; t0: number; tau: number }[];
  dead?: boolean;
  deathSince?: number;
  climatePending: boolean;
  reached: Record<string, number>;
  rngTect: number[];
  events: WorldEvent[];
  eventSeq: number;
  tect: { Pcap: number; cap: number; hi: number; freeCount: number };
}

function ctorFor(t: ArrType) {
  switch (t) {
    case 'f32':
      return Float32Array;
    case 'f64':
      return Float64Array;
    case 'i32':
      return Int32Array;
    case 'i16':
      return Int16Array;
    case 'u8':
      return Uint8Array;
  }
}

export function serializeWorld(w: World): ArrayBuffer {
  const T = w.tect;
  const meta: Meta = {
    settings: w.settings,
    name: w.name,
    t: w.t,
    geoTicks: w.geoTicks,
    surfaceTempK: w.surfaceTempK,
    crustSolid: w.crustSolid,
    oceansExist: w.oceansExist,
    oceansSince: w.oceansSince,
    vegetated: w.vegetated,
    seaLevel: w.seaLevel,
    waterInventory: w.waterInventory,
    contTarget: w.contTarget,
    contArea: w.contArea,
    landFraction: w.landFraction,
    co2: w.co2,
    glaciated: w.glaciated,
    forcings: w.forcings,
    dead: w.dead,
    deathSince: w.deathSince,
    climatePending: w.climatePending,
    reached: w.reached,
    rngTect: w.rngTect.getState(),
    events: w.events,
    eventSeq: w.eventSeq,
    tect: { Pcap: T.Pcap, cap: T.cap, hi: T.hi, freeCount: T.freeCount },
  };
  const arrays: { name: string; type: ArrType; data: TypedArray }[] = [];
  for (const [name, ty] of Object.entries(FIELD_TYPES)) {
    arrays.push({ name: 'f.' + name, type: ty, data: (w.f as unknown as Record<string, TypedArray>)[name] });
  }
  for (const [name, ty] of Object.entries(TECT_ARRAYS)) {
    arrays.push({ name: 't.' + name, type: ty, data: (T as unknown as Record<string, TypedArray>)[name] });
  }
  const entries: ArrayEntry[] = [];
  let off = 0;
  for (const a of arrays) {
    entries.push({ name: a.name, type: a.type, offset: off, length: a.data.length });
    off += a.data.byteLength;
    off = (off + 7) & ~7;
  }
  const headerBytes = new TextEncoder().encode(JSON.stringify({ meta, arrays: entries }));
  const headStart = 12;
  let dataStart = headStart + headerBytes.length;
  dataStart = (dataStart + 7) & ~7;
  const total = dataStart + off;
  const buf = new ArrayBuffer(total);
  const u8 = new Uint8Array(buf);
  u8.set([0x57, 0x47, 0x45, 0x4e], 0); // 'WGEN'
  const dv = new DataView(buf);
  dv.setUint32(4, FORMAT_VERSION, true);
  dv.setUint32(8, headerBytes.length, true);
  u8.set(headerBytes, headStart);
  for (let i = 0; i < arrays.length; i++) {
    const a = arrays[i].data;
    u8.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), dataStart + entries[i].offset);
  }
  return buf;
}

export function deserializeWorld(buf: ArrayBuffer): World {
  const u8 = new Uint8Array(buf);
  if (u8[0] !== 0x57 || u8[1] !== 0x47 || u8[2] !== 0x45 || u8[3] !== 0x4e) throw new Error('Not a Worldgen save file.');
  const dv = new DataView(buf);
  const version = dv.getUint32(4, true);
  if (version !== FORMAT_VERSION) {
    throw new Error(
      version < FORMAT_VERSION
        ? `This save was made by an older version of Worldgen (save format ${version}; this version reads format ${FORMAT_VERSION}). The planet model has changed since, so it can't be continued. Start a new world from the same seed code to see how it turns out now.`
        : `This save was made by a newer version of Worldgen (save format ${version}; this version reads format ${FORMAT_VERSION}). Reload the page to update.`,
    );
  }
  const hl = dv.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(u8.subarray(12, 12 + hl))) as { meta: Meta; arrays: ArrayEntry[] };
  const dataStart = (12 + hl + 7) & ~7;
  const read = (e: ArrayEntry): TypedArray => {
    const C = ctorFor(e.type);
    const bytes = e.length * C.BYTES_PER_ELEMENT;
    const copy = buf.slice(dataStart + e.offset, dataStart + e.offset + bytes);
    return new C(copy);
  };
  const m = header.meta;
  const seed = seedToWords(m.settings.seed);
  const grid = getGrid(SIZE_FREQ[m.settings.size]);
  const fields: Partial<Fields> = {};
  const tect: Partial<Tectonics> = { ...m.tect };
  for (const e of header.arrays) {
    const arr = read(e);
    if (e.name.startsWith('f.')) (fields as Record<string, TypedArray>)[e.name.slice(2)] = arr;
    else (tect as Record<string, TypedArray | number>)[e.name.slice(2)] = arr;
  }
  for (const k of Object.keys(FIELD_TYPES)) {
    if (!(k in fields)) throw new Error(`Save file is missing field ${k}.`);
  }
  // format-2 saves made before sutures existed carry no suture counters: start them at zero
  if (!tect.sutureRun) tect.sutureRun = new Uint8Array((m.tect.Pcap * m.tect.Pcap) | 0);
  if (!tect.sink) tect.sink = new Float64Array(3);
  const rngTect = new Rng(0);
  rngTect.setState(m.rngTect);
  return {
    settings: m.settings,
    params: planetParams(m.settings),
    seed,
    grid,
    name: m.name,
    t: m.t,
    geoTicks: m.geoTicks,
    surfaceTempK: m.surfaceTempK,
    crustSolid: m.crustSolid,
    oceansExist: m.oceansExist,
    oceansSince: m.oceansSince,
    vegetated: m.vegetated,
    seaLevel: m.seaLevel,
    waterInventory: m.waterInventory,
    contTarget: m.contTarget,
    contArea: m.contArea,
    landFraction: m.landFraction,
    co2: m.co2 ?? 280,
    glaciated: m.glaciated ?? false,
    forcings: m.forcings ?? [],
    dead: m.dead ?? false,
    deathSince: m.deathSince ?? -1,
    tally: { quakes: 0, eruptions: 0, impacts: 0, droughts: 0 },
    climatePending: m.climatePending,
    shown: null,
    reached: m.reached,
    f: fields as Fields,
    tect: tect as Tectonics,
    rngTect,
    events: m.events,
    eventSeq: m.eventSeq,
  };
}
