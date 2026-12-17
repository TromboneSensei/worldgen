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
import { HIST, SPECIES_COLS, type SpeciesTable } from './life/species.ts';
import type { LifeSeries, LifeState } from './life/state.ts';
import type { PeoplesState, Polity } from './peoples/state.ts';

/**
 * Save format version. Bumped whenever a saved world would no longer load or continue the same
 * way. 2: session 2 continent model (cratons, collisions, graded erosion). 3: session 4 life
 * (species and occupancy tables; plant cover replaces the interim vegetation flag). 4: session 5
 * peoples (per-cell population, owner, culture and settlement; culture, language, polity,
 * settlement, war and battle tables). Format 3 still loads: it is format 4 without peoples.
 */
export const FORMAT_VERSION = 4;
/** Oldest format this version still reads. */
export const FORMAT_MIN = 3;

type ArrType = 'f32' | 'f64' | 'i32' | 'i16' | 'u8' | 'u16';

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
  life: LifeMeta | null;
  peoples?: PeoplesMeta | null;
}

type PolityMeta = Omit<Polity, 'tech'> & { tech: number[] };

interface PeoplesMeta extends Omit<PeoplesState, 'pop' | 'owner' | 'culture' | 'settlement' | 'religion' | 'polities'> {
  polities: (PolityMeta | null)[];
}

interface LifeMeta {
  n: number;
  nE: number;
  names: string[];
  glosses: string[];
  o2: number;
  prodC: number;
  boost: number;
  lastMassExt: number;
  lastRadiation: number;
  ticks: number;
  recent: number[][];
  recentCauses: { seq: number; year: number }[];
  series: LifeSeries;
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
    case 'u16':
      return Uint16Array;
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
    life: w.life
      ? {
          n: w.life.sp.n,
          nE: w.life.nE,
          names: w.life.sp.names,
          glosses: w.life.sp.glosses,
          o2: w.life.o2,
          prodC: w.life.prodC,
          boost: w.life.boost,
          lastMassExt: w.life.lastMassExt,
          lastRadiation: w.life.lastRadiation,
          ticks: w.life.ticks,
          recent: w.life.recent,
          recentCauses: w.life.recentCauses,
          series: w.life.series,
        }
      : null,
    peoples: w.peoples ? peoplesMeta(w.peoples) : null,
  };
  const arrays: { name: string; type: ArrType; data: TypedArray }[] = [];
  for (const [name, ty] of Object.entries(FIELD_TYPES)) {
    arrays.push({ name: 'f.' + name, type: ty, data: (w.f as unknown as Record<string, TypedArray>)[name] });
  }
  for (const [name, ty] of Object.entries(TECT_ARRAYS)) {
    arrays.push({ name: 't.' + name, type: ty, data: (T as unknown as Record<string, TypedArray>)[name] });
  }
  if (w.life) {
    const L = w.life;
    const sp = L.sp as unknown as Record<string, TypedArray>;
    for (const [name, ty] of Object.entries(SPECIES_COLS)) {
      arrays.push({ name: 's.' + name, type: ty, data: sp[name].subarray(0, L.sp.n * (name === 'hist' ? HIST : 1)) });
    }
    arrays.push({ name: 'l.eSp', type: 'i32', data: L.eSp.subarray(0, L.nE) });
    arrays.push({ name: 'l.eReg', type: 'i32', data: L.eReg.subarray(0, L.nE) });
    arrays.push({ name: 'l.eN', type: 'f64', data: L.eN.subarray(0, L.nE) });
    arrays.push({ name: 'l.eIso', type: 'f64', data: L.eIso.subarray(0, L.nE) });
    arrays.push({ name: 'l.plantCover', type: 'f32', data: L.plantCover });
    arrays.push({ name: 'l.pigment', type: 'u8', data: L.pigment });
  }
  if (w.peoples) {
    const P = w.peoples;
    arrays.push({ name: 'p.pop', type: 'f32', data: P.pop });
    arrays.push({ name: 'p.owner', type: 'u16', data: P.owner });
    arrays.push({ name: 'p.culture', type: 'u16', data: P.culture });
    arrays.push({ name: 'p.settlement', type: 'i32', data: P.settlement });
    arrays.push({ name: 'p.religion', type: 'u16', data: P.religion });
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
  if (version < FORMAT_MIN || version > FORMAT_VERSION) {
    throw new Error(
      version < FORMAT_MIN
        ? `This save was made by an older version of Worldgen (save format ${version}; this version reads formats ${FORMAT_MIN}–${FORMAT_VERSION}). The planet model has changed since, so it can't be continued. Start a new world from the same seed code to see how it turns out now.`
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
  const lifeArr: Record<string, TypedArray> = {};
  for (const e of header.arrays) {
    const arr = read(e);
    if (e.name.startsWith('f.')) (fields as Record<string, TypedArray>)[e.name.slice(2)] = arr;
    else if (e.name.startsWith('t.')) (tect as Record<string, TypedArray | number>)[e.name.slice(2)] = arr;
    else lifeArr[e.name] = arr;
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
    life: m.life ? loadLife(m.life, lifeArr) : null,
    peoples: m.peoples ? loadPeoples(m.peoples, lifeArr) : null,
    f: fields as Fields,
    tect: tect as Tectonics,
    rngTect,
    events: m.events,
    eventSeq: m.eventSeq,
  };
}

function loadLife(m: LifeMeta, a: Record<string, TypedArray>): LifeState {
  const cap = Math.max(64, m.n);
  const sp: Record<string, unknown> = { n: m.n, cap, names: m.names, glosses: m.glosses };
  for (const [name, ty] of Object.entries(SPECIES_COLS)) {
    const C = ctorFor(ty);
    const col = new C(cap * (name === 'hist' ? HIST : 1));
    const src = a['s.' + name];
    if (!src) throw new Error(`Save file is missing species column ${name}.`);
    col.set(src as never);
    sp[name] = col;
  }
  const grow = <T extends Int32Array | Float64Array>(src: TypedArray, C: { new (n: number): T }): T => {
    const out = new C(Math.max(256, m.nE));
    out.set(src as never);
    return out;
  };
  return {
    sp: sp as SpeciesTable,
    nE: m.nE,
    eSp: grow(a['l.eSp'], Int32Array),
    eReg: grow(a['l.eReg'], Int32Array),
    eN: grow(a['l.eN'], Float64Array),
    eIso: grow(a['l.eIso'], Float64Array),
    o2: m.o2,
    prodC: m.prodC,
    boost: m.boost,
    lastMassExt: m.lastMassExt,
    lastRadiation: m.lastRadiation,
    ticks: m.ticks,
    recent: m.recent,
    recentCauses: m.recentCauses,
    plantCover: a['l.plantCover'] as Float32Array,
    pigment: a['l.pigment'] as Uint8Array,
    series: m.series,
  };
}

function peoplesMeta(P: PeoplesState): PeoplesMeta {
  const { pop: _p, owner: _o, culture: _c, settlement: _s, religion: _r, polities, ...rest } = P;
  return { ...rest, polities: polities.map((p) => (p ? { ...p, tech: Array.from(p.tech) } : null)) };
}

function loadPeoples(m: PeoplesMeta, a: Record<string, TypedArray>): PeoplesState {
  for (const k of ['p.pop', 'p.owner', 'p.culture', 'p.settlement']) if (!a[k]) throw new Error(`Save file is missing peoples array ${k}.`);
  return {
    ...m,
    pop: a['p.pop'] as Float32Array,
    owner: a['p.owner'] as Uint16Array,
    culture: a['p.culture'] as Uint16Array,
    settlement: a['p.settlement'] as Int32Array,
    // saves from before religion and trade (development builds of format 4) start without them
    religion: (a['p.religion'] as Uint16Array) ?? new Uint16Array(a['p.pop'].length),
    religions: m.religions ?? [null as unknown as PeoplesState['religions'][0]],
    plagues: m.plagues ?? [null as unknown as PeoplesState['plagues'][0]],
    routes: m.routes ?? [],
    languages: m.languages.map((l) => (l ? { ...l, renew: l.renew ?? [] } : l)),
    polities: m.polities.map((p) => (p ? { ...p, faith: p.faith ?? 0, tech: Uint32Array.from(p.tech) } : (null as unknown as Polity))),
  };
}
