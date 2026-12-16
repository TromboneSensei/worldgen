// Messages between the main thread and the simulation / mesh workers.
// Large data always travels as transferable ArrayBuffers (no SharedArrayBuffer).

import type { WorldEvent } from '../sim/events.ts';
import type { WorldSettings } from '../sim/settings.ts';

export const TEX_WIDTH = 1024;

export function texHeight(count: number): number {
  return Math.max(1, Math.ceil(count / TEX_WIDTH));
}

/**
 * Year-per-second speed ladder used by the time controls. `Infinity` = as fast as possible.
 * The first five steps are the historic era's (a people's year is one tick, app/clock.ts).
 */
export const SPEEDS = [1, 10, 50, 200, 1000, 1e5, 1e6, 5e6, 2e7, 5e7, 1e8, Infinity] as const;
export const SPEED_LABELS = ['1 yr/s', '10 yr/s', '50 yr/s', '200 yr/s', '1 kyr/s', '100 kyr/s', '1 Myr/s', '5 Myr/s', '20 Myr/s', '50 Myr/s', '100 Myr/s', 'Max'];
export const DEFAULT_SPEED_INDEX = 8;

export interface WorldInfo {
  name: string;
  seedCode: string;
  settings: WorldSettings;
  f: number;
  N: number;
  T: number;
  radiusKm: number;
  gravity: number;
  tiltDeg: number;
  dayHours: number;
  suns: number;
  moons: number;
  magic: number;
}

export interface FrameStats {
  year: number;
  ticks: number;
  era: string;
  seaLevel: number;
  surfaceTempK: number;
  crustSolid: boolean;
  oceansExist: boolean;
  /** Land plants exist (soils have formed: bare ground is soil, not raw rock). */
  landPlants: boolean;
  landFraction: number;
  plates: number;
  meanTempC: number;
  /** Atmospheric CO₂ (ppm). */
  co2: number;
  /** Share of land under ice (0–1). */
  landIce: number;
  /** Inside a glaciation (ice age). */
  glaciated: boolean;
  /** Disasters below the logging size in the last tick, and the tick's length (years). */
  tally: { quakes: number; eruptions: number; impacts: number; droughts: number };
  tickYears: number;
  /** Life now: living species, species ever, oxygen (share of Earth's), living species per kingdom. */
  /** sapient: living sapient species; sapientEver: a species has ever become sapient. */
  life: { alive: number; ever: number; o2: number; kingdoms: number[]; sapient: number; sapientEver: boolean } | null;
  /** Peoples now (null before the first people): persons, living peoples and states, settlements by size, … */
  peoples: PeoplesStats | null;
  fingerprint: string;
  tickMs: number; // mean wall time per tick over the last second (driver measurement)
  yearsPerSecond: number; // achieved rate
}

export interface PeoplesStats {
  since: number;
  persons: number;
  /** Living polities by level (band … empire). */
  levels: number[];
  /** Living settlements by size (village, town, city, metropolis). */
  sizes: number[];
  languages: number;
  religions: number;
  wars: number;
  routes: number;
  /** Highest tech era reached by any people (0 stone … 7 future). */
  era: number;
  eraName: string;
}

/** One rendered state of the world. Arrays are texture-ready (TEX_WIDTH-wide, RGBA). */
export interface FramePayload {
  stats: FrameStats;
  texA: Float32Array; // elev, tempMean, precip, tempAmp
  texB: Float32Array; // gradient (tangent, unit-sphere xyz, m/m), roughness
  texC: Uint8Array; // biome, ice*255, plate, flags (bit0 continental, bit1 lake, bit2 river)
  /** Life: dominant producer pigment (sRGB) and cover·255 (land: plant cover; sea: 255 where a marine producer lives). */
  texL: Uint8Array;
  rivers: Uint32Array; // (from, to) cell pairs
  riverQ: Float32Array; // discharge (m^3/s) per river segment
  extra: Float32Array; // N4: cloud, mana, windE, windN (layers)
  /** Layer data for the overlays asked for with `layers` (layerdata.ts); parts are absent when unchanged. */
  layers?: LayerPayload;
  /** Sapient (and the selected) species to mark on the globe, with their trails. */
  beacons?: LifeBeacon[];
  /** Notable species that died since the last frame. */
  cues?: LifeCue[];
  /** State names to pin on the map (with the 'polityLabels' layer). */
  labels?: MapLabel[];
}

/** A name pinned to the map: a state over its land. */
export interface MapLabel {
  kind: 'polity';
  id: number;
  name: string;
  /** Unit direction (planet frame) of the label's anchor. */
  dir: [number, number, number];
  /** 0 chiefdom … 3 empire: label size. */
  rank: number;
  color: [number, number, number];
}

/** A species followed on the globe: every sapient species, and the selected one (lifeview.ts). */
export interface LifeBeacon {
  id: number;
  name: string;
  /** Centre of its densest regions (unit vector, planet frame). */
  dir: [number, number, number];
  sapient: boolean;
  /** Where that centre has been, oldest first (xyz triples); a migration trail. */
  trail: number[];
}
/** A notable species that died since the last frame, where it last lived. */
export interface LifeCue {
  id: number;
  name: string;
  dir: [number, number, number];
  kind: 'animal' | 'plant' | 'sapient';
}

/** Overlays the main thread wants data for (ids from render/layers.ts). */
export interface LayerRequest {
  fills: string[];
  lines: string[];
  glyphs: string[];
  /** 'currents' needs the worker's solver; the wind is already in `extra`. */
  flows: string[];
  /** Map labels ('polityLabels'). */
  labels?: string[];
  /** The selected species (for its range layers), or −1. */
  species?: number;
  /** The selected species to follow with a beacon whatever layers are on (§3.6b), or −1. */
  follow?: number;
}

/** A species named in a list or a link. */
export interface SpeciesLink {
  id: number;
  name: string;
  alive: boolean;
}
/** One row of the species browser. */
export interface SpeciesRow {
  id: number;
  name: string;
  kingdom: number;
  realm: number;
  troph: number;
  /** log10 body mass (kg). */
  logM: number;
  pop: number;
  popPeak: number;
  born: number;
  /** Year of extinction, or −1 while alive. */
  died: number;
  intel: number;
  regions: number;
  /** Population trend over the last ~25 Myr: +1, 0, −1. */
  trend: number;
}
/** Everything the species panel shows. */
export interface SpeciesDetail {
  id: number;
  name: string;
  /** The binomial's meaning in English. */
  gloss: string;
  genus: SpeciesLink;
  clade: SpeciesLink;
  kingdom: number;
  kingdomName: string;
  realm: number;
  realmName: string;
  troph: number;
  trophName: string;
  logM: number;
  pop: number;
  popPeak: number;
  trend: number;
  /** log10(population)×10 per tick, oldest first (0 = absent). */
  history: number[];
  tickYears: number;
  regions: number;
  /** Share of the planet's surface its range covers. */
  rangeShare: number;
  /** A cell in its densest region, to fly to (−1 once extinct). */
  focusCell: number;
  born: number;
  originText: string;
  /** Event seq behind its origin (a rift, …), or −1. */
  originRef: number;
  died: number;
  endText: string;
  endRef: number;
  parent: SpeciesLink | null;
  /** Root (first life) first, parent last. */
  ancestry: SpeciesLink[];
  children: SpeciesLink[];
  traits: [string, string][];
  /** What it could be to a people: crop, herd, mount, catch… */
  domestic: string[];
  sapient: boolean;
  /** Pigment (linear 0..1 RGB as sRGB bytes / 255). */
  color: [number, number, number];
}
/** Life at an inspected place. */
export interface CellLife {
  /** Living species in the place's region, every habitat. */
  richness: number;
  /** Of those, in this cell's habitat (sea or land and fresh water). */
  regionSpecies: number;
  cover: number;
  producer: SpeciesLink | null;
  /** The woody plant that makes a forest here (lifeview.ts draws its canopy), or null. */
  forest: (SpeciesLink & { kind: string }) | null;
  topConsumer: (SpeciesLink & { role: string }) | null;
  /** The commonest species here by biomass. */
  species: (SpeciesLink & { role: string })[];
  /** Density of the selected species here (per km²), or −1 with none selected. */
  selectedDensity: number;
  o2: number;
}


/** Segment pairs (two vertices per segment): planet-frame unit directions and straight RGBA. */
export interface LineSet {
  pos: Float32Array;
  col: Float32Array;
}
/** One glyph per entry: position (unit direction), unit tangent, size in radians of arc, RGBA. */
export interface GlyphSet {
  pos: Float32Array;
  tan: Float32Array;
  size: Float32Array;
  col: Float32Array;
}
export interface PlateInfo {
  id: number;
  colorIndex: number;
  areaShare: number;
  speedCmYr: number;
  continental: boolean;
}
export interface LayerPayload {
  /** Per-cell RGBA8, straight alpha, N*4 (padded to the texture height like texC). */
  fills: Record<string, Uint8Array>;
  lines: Record<string, LineSet>;
  glyphs: Record<string, GlyphSet>;
  /** Surface current (east, north; m/s) per cell, N*2, or null while the oceans are absent. */
  currents?: Float32Array | null;
  plates?: PlateInfo[];
}

export interface CellInfo {
  cell: number;
  latDeg: number;
  lonDeg: number;
  elev: number;
  seaLevel: number;
  tempMeanC: number;
  tempAmpC: number;
  precipMm: number;
  biome: string;
  plate: number;
  crust: 'continental' | 'oceanic';
  crustAgeMyr: number;
  thicknessKm: number;
  discharge: number;
  lakeDepth: number;
  ice: number;
  windE: number;
  windN: number;
  mana: number;
  boundary: string;
  // layer inspection (M3)
  petMm: number;
  gdd5: number;
  /** Rain over potential evaporation (0 when unknown). */
  aridity: number;
  coldestC: number;
  warmestC: number;
  zone: string;
  cloud: number;
  volcanism: number;
  orogeny: number;
  plateSpeedCmYr: number;
  /** Compass heading of plate motion, degrees clockwise from north. */
  plateHeadingDeg: number;
  currentSpeed: number;
  currentHeadingDeg: number;
  isSea: boolean;
  /** Why the cell has this biome, in words. */
  biomeWhy: string;
  /** Life here (null before the first life). */
  life: CellLife | null;
  /** What people could live on here (null at sea, on ice, before life). */
  food: CellFood | null;
  /** Who lives here (null before the first people, or where no one lives). */
  people: CellPeople | null;
}

/** Food potential of a place (sim/peoples/food.ts): persons per km² by route, and the bases in reach. */
export interface CellFood {
  forage: number;
  farm: number;
  herd: number;
  fish: number;
  farming: boolean;
  herding: boolean;
  fishing: boolean;
  crops: number;
  herds: number;
  catches: number;
}

export type ToSim =
  | { type: 'init'; helpers: MessagePort[] }
  | { type: 'bench' }
  | { type: 'newWorld'; settings: WorldSettings }
  | { type: 'play'; seq?: number }
  | { type: 'pause'; seq?: number }
  | { type: 'setSpeed'; yearsPerSecond: number }
  | { type: 'step' }
  | { type: 'layers'; request: LayerRequest }
  | { type: 'advanceTo'; year: number }
  | { type: 'save'; reqId: number }
  | { type: 'load'; bytes: ArrayBuffer }
  | { type: 'inspect'; reqId: number; cell: number }
  | { type: 'fingerprint'; reqId: number }
  | { type: 'species'; reqId: number }
  | { type: 'speciesDetail'; reqId: number; id: number }
  | { type: 'tree'; reqId: number }
  | { type: 'peoples'; reqId: number }
  | { type: 'entity'; reqId: number; kind: PeopleKind; id: number };

export type FromSim =
  | { type: 'ready'; helpers: number }
  | { type: 'bench'; cpuScore: number; ms: number }
  | { type: 'progress'; label: string; fraction: number }
  | { type: 'world'; info: WorldInfo }
  | { type: 'frame'; frame: FramePayload }
  /** `seq`: the last play/pause command applied, so a status already in flight never undoes a newer one. */
  | { type: 'status'; year: number; clockYear: number; playing: boolean; yearsPerSecond: number; busy: boolean; seq: number }
  | { type: 'events'; events: WorldEvent[] }
  | { type: 'saved'; reqId: number; bytes: ArrayBuffer; year: number; fingerprint: string; name: string; seedCode: string }
  | { type: 'cell'; reqId: number; info: CellInfo }
  | { type: 'fingerprint'; reqId: number; year: number; fingerprint: string }
  | { type: 'species'; reqId: number; year: number; rows: SpeciesRow[] }
  | { type: 'speciesDetail'; reqId: number; detail: SpeciesDetail | null }
  | { type: 'tree'; reqId: number; tree: TreeData | null }
  | { type: 'peoples'; reqId: number; index: PeoplesIndex | null }
  | { type: 'entity'; reqId: number; detail: EntityDetail | null }
  | { type: 'error'; message: string };

export interface MeshRequest {
  type: 'mesh';
  f: number;
}

export interface MeshResult {
  type: 'mesh';
  f: number;
  N: number;
  T: number;
  // grid data the main thread needs (picking, textures)
  pos: Float64Array;
  nbrStart: Int32Array;
  nbr: Int32Array;
  hintRes: number;
  hintCell: Int32Array;
  lat: Float32Array;
  lon: Float32Array;
  texPos: Float32Array; // TEX_WIDTH-wide RGBA32F, cell positions
  texTri: Uint32Array; // TEX_WIDTH-wide RGBA32UI, triangle corner cells
  // exact direction → cell lookup (lattice.ts): cell id per lattice point, TEX_WIDTH-wide R32UI
  latTable: Uint32Array;
  latCount: number;
  ms: number;
}

/**
 * Every species that ever lived, for the tree of life (index = species id; index 0 unused).
 * parent 0: an origin of life. died −1: alive. end: END code (sim/life/species.ts) of an extinct one.
 */
export interface TreeData {
  year: number;
  n: number;
  parent: Int32Array;
  born: Float64Array;
  died: Float64Array;
  kingdom: Uint8Array;
  end: Uint8Array;
  sapient: Uint8Array;
  /** log10 of the peak population. */
  peak: Float32Array;
  names: string[];
}

// ------------------------------------------------------------------ peoples (session 5)
export type PeopleKind = 'polity' | 'culture' | 'language' | 'religion' | 'settlement' | 'war' | 'plague';
/** An entity named in a list or a link. */
export interface EntityLink {
  kind: PeopleKind | 'species';
  id: number;
  name: string;
  alive: boolean;
}
export interface PolityRow {
  id: number;
  name: string;
  gloss: string;
  level: number;
  persons: number;
  cells: number;
  capital: string;
  born: number;
  ended: number;
  color: [number, number, number];
  culture: string;
  language: string;
  faith: string;
  era: number;
  atWar: boolean;
}
export interface SettlementRow {
  id: number;
  name: string;
  gloss: string;
  pop: number;
  size: number;
  polity: string;
  polityId: number;
  founded: number;
  abandoned: number;
  capital: boolean;
  cell: number;
}
export interface LanguageRow {
  id: number;
  name: string;
  parent: number;
  proto: number;
  family: string;
  born: number;
  ended: number;
  speakers: number;
  changes: number;
}
export interface ReligionRow {
  id: number;
  name: string;
  gloss: string;
  parent: number;
  born: number;
  ended: number;
  followers: number;
  states: number;
}
export interface CultureRow {
  id: number;
  name: string;
  gloss: string;
  persons: number;
  language: string;
  born: number;
  ended: number;
}
export interface WarRow {
  id: number;
  name: string;
  attacker: string;
  defender: string;
  start: number;
  end: number;
  battles: number;
  outcome: string;
}
export interface PlagueRow {
  id: number;
  name: string;
  start: number;
  end: number;
  origin: string;
  deaths: number;
  places: number;
  mortality: number;
}
/** Everything the Peoples browser lists. */
export interface PeoplesIndex {
  year: number;
  polities: PolityRow[];
  settlements: SettlementRow[];
  languages: LanguageRow[];
  religions: ReligionRow[];
  cultures: CultureRow[];
  wars: WarRow[];
  plagues: PlagueRow[];
}
/** A language's record: its family tree, words now, then and in its kin, and its sound changes. */
export interface LanguageView {
  tree: { id: number; name: string; parent: number; born: number; ended: number; depth: number; speakers: number }[];
  words: { concept: string; now: string; ipa: string; proto: string; kin: { lang: string; form: string }[] }[];
  changes: { year: number; name: string; text: string; inherited: boolean }[];
  consonants: string;
  vowels: string;
  order: string;
}
/** One entity's record: facts, links, its history in events, where it is (to fly to). */
export interface EntityDetail {
  kind: PeopleKind;
  id: number;
  name: string;
  gloss: string;
  /** What it is, in a few words ("Kingdom", "City", "Language", …). */
  title: string;
  alive: boolean;
  color: [number, number, number] | null;
  facts: [string, string][];
  links: { label: string; items: EntityLink[] }[];
  focusCell: number;
  /** Events about it, newest first (at most 40). */
  history: WorldEvent[];
  language?: LanguageView;
  /** Techs known, in the order learned (polities). */
  techs?: { name: string; year: number; method: string }[];
}
/** Peoples at an inspected place. */
export interface CellPeople {
  persons: number;
  density: number;
  polity: EntityLink | null;
  level: string;
  culture: EntityLink | null;
  language: EntityLink | null;
  religion: EntityLink | null;
  settlement: (EntityLink & { pop: number; size: string }) | null;
  /** The word for this place's landscape in the local language ("river": "tevu"). */
  word: string;
  /** Wars its state is fighting now. */
  wars: EntityLink[];
  /** Trade routes ending at this place's settlement or passing through it. */
  routes: number;
  /** Its state's technological age ('' when stateless). */
  era: string;
}
