// The species table (DESIGN.md §2.4, §3.6): every species that ever lived, as struct-of-arrays
// columns indexed by species id. Ids are allocated in simulation order and never reused; an
// extinct species keeps its row with an end year, so links (parents, events) never break.

/** Display kingdom (the grade of organisation). DESIGN's functional kingdom is the trophic role. */
export const KINGDOM = { microbe: 0, plant: 1, fungus: 2, animal: 3 } as const;
export const KINGDOM_NAMES = ['Microbes', 'Plants', 'Fungi', 'Animals'] as const;
export const KINGDOM_SINGULAR = ['microbe', 'plant', 'fungus', 'animal'] as const;

/** Realm a species lives in. Air species live in the land habitat and fly. */
export const REALM = { marine: 0, fresh: 1, land: 2, air: 3 } as const;
export const REALM_NAMES = ['Marine', 'Freshwater', 'Land', 'Air'] as const;
/** Habitat (regions.ts HAB) of each realm. */
export const REALM_HAB = [0, 1, 2, 2] as const;

/** Trophic role; τ (DESIGN.md §3.6) is TROPH_LEVEL. */
export const TROPH = { producer: 0, decomposer: 1, herbivore: 2, omnivore: 3, carnivore: 4, apex: 5 } as const;
export const TROPH_NAMES = ['Producer', 'Decomposer', 'Herbivore', 'Omnivore', 'Carnivore', 'Apex predator'] as const;
export const TROPH_LEVEL = [1, 1.5, 2, 2.5, 3, 3.5] as const;

/** Biochemistry: water-carbon, or (oddness) a cold ammonia-solvent or hot sulfur-silicon chemistry. */
export const BIOCHEM_NAMES = ['Carbon–water', 'Ammonia-solvent (cold)', 'Sulfur–silicon (hot)'] as const;

/** How a species came to be (tree of life `cause`). */
export const ORIGIN = {
  abiogenesis: 0,
  barrier: 1, // allopatric: range split by sea, land or climate
  rift: 2, // allopatric: range split by a continental rift (linked event)
  drift: 3, // allopatric: range carried apart on different plates
  ecological: 4, // ecological speciation into unused energy
  radiation: 5, // ecological speciation in the recovery after a mass extinction
  landPlants: 6,
  landAnimals: 7,
  freshwater: 8,
  flight: 9,
  fungi: 10,
  multicellular: 11, // first animals
  seaweed: 12, // multicellular marine producers
  sapience: 13, // reserved
} as const;
export const ORIGIN_TEXT = [
  'abiogenesis — the first life',
  'range split by a geographic barrier',
  'range split by a continental rift',
  'populations carried apart on separate plates',
  'ecological speciation into an unused niche',
  'adaptive radiation after a mass extinction',
  'colonized the land (first land producers)',
  'colonized the land from the water',
  'colonized fresh water',
  'evolved flight',
  'became land decomposers',
  'became multicellular animals',
  'became multicellular seaweed',
  'became sapient',
] as const;

/** Why a species ended (a global extinction). */
export const END = { none: 0, climate: 1, energy: 2, habitat: 3, impact: 4, volcanism: 5, decline: 6, worldDeath: 7 } as const;
export const END_TEXT = [
  '',
  'its whole range became lethally hot or cold',
  'starved out by competitors',
  'its habitat disappeared',
  'killed by an asteroid impact',
  'killed by a supervolcano or flood-basalt eruption',
  'dwindled and died out',
  'the world died',
] as const;

/** Body plans by kingdom (index into these lists in the `plan` column). */
export const PLANS: readonly (readonly string[])[] = [
  ['mat', 'filament', 'colonial sphere', 'flagellate', 'amoeboid', 'crystalline lattice'],
  ['frond', 'moss', 'fern-like', 'tree', 'grass', 'succulent', 'vine', 'floating bladder'],
  ['mycelium', 'puffball', 'bracket', 'cup', 'luminous web'],
  ['radial', 'segmented', 'shelled', 'bilateral', 'tentacled', 'gas-bag', 'armoured', 'many-limbed'],
];
/** Plans that need oddness ≥ 0.4 (the rest are Earth-like). */
export const ODD_PLANS: readonly (readonly number[])[] = [[5], [7], [4], [5, 7]];

/** Population samples kept per species (one per life tick, a ring). */
export const HIST = 32;

type Col = Float64Array | Float32Array | Int32Array | Uint8Array | Int16Array;
export type ColType = 'f64' | 'f32' | 'i32' | 'u8';

/** Column name → type (also the save-file layout). */
export const SPECIES_COLS = {
  parent: 'i32',
  genus: 'i32', // founder of the genus (shares the genus name)
  clade: 'i32', // founder of the clade (a major transition)
  born: 'f64',
  died: 'f64', // −1 while alive
  origin: 'u8',
  originRef: 'i32', // event seq that caused it, or −1
  endCause: 'u8',
  endRef: 'i32',
  kingdom: 'u8',
  realm: 'u8',
  troph: 'u8',
  biochem: 'u8',
  plan: 'u8',
  manip: 'u8',
  logM: 'f64', // log10 kg
  Topt: 'f64',
  Ttol: 'f64',
  Popt: 'f64', // log10 mm/yr
  Ptol: 'f64',
  disp: 'f64', // dispersal, regions per Myr
  repro: 'f64', // 0..1 (r-selected high)
  intel: 'f64', // 0..1
  social: 'f64', // 0..1
  domest: 'f64', // 0..1
  magic: 'f64', // 0..1 magic affinity
  odd: 'f64', // 0..1 strangeness
  hue: 'f64', // pigment hue, degrees
  sat: 'f64',
  val: 'f64',
  pop: 'f64', // total population now
  popPeak: 'f64',
  nReg: 'i32', // regions occupied now
  sapient: 'f64', // year intelligence reached 0.8, or −1
  nameSeed: 'i32',
  hist: 'u8', // HIST per species: round(10·log10(pop + 1)), ring indexed by tick
} as const satisfies Record<string, ColType>;

export type SpeciesCol = keyof typeof SPECIES_COLS;

function alloc(t: ColType, n: number): Col {
  switch (t) {
    case 'f64':
      return new Float64Array(n);
    case 'f32':
      return new Float32Array(n);
    case 'i32':
      return new Int32Array(n);
    case 'u8':
      return new Uint8Array(n);
  }
}

export type SpeciesTable = { n: number; cap: number; names: string[]; glosses: string[] } & { [K in SpeciesCol]: K extends 'hist' ? Uint8Array : (typeof SPECIES_COLS)[K] extends 'f64' ? Float64Array : (typeof SPECIES_COLS)[K] extends 'i32' ? Int32Array : Uint8Array };

export function createSpeciesTable(cap = 64): SpeciesTable {
  const t: Record<string, unknown> = { n: 0, cap, names: [], glosses: [] };
  for (const [k, ty] of Object.entries(SPECIES_COLS)) t[k] = alloc(ty, k === 'hist' ? cap * HIST : cap);
  const st = t as SpeciesTable;
  // id 0 means "none" (DESIGN.md §2.6 item 1): a placeholder row that never lives
  addSpecies(st);
  st.died[0] = 0;
  st.born[0] = -1;
  return st;
}

/** Appends a species row (all zero; `died` −1) and returns its id. Grows the columns by doubling. */
export function addSpecies(t: SpeciesTable): number {
  if (t.n === t.cap) {
    const cap = t.cap * 2;
    const tt = t as unknown as Record<string, Col>;
    for (const [k, ty] of Object.entries(SPECIES_COLS)) {
      const old = tt[k];
      const nu = alloc(ty, k === 'hist' ? cap * HIST : cap);
      nu.set(old as never);
      tt[k] = nu;
    }
    t.cap = cap;
  }
  const id = t.n++;
  t.died[id] = -1;
  t.endRef[id] = -1;
  t.originRef[id] = -1;
  t.sapient[id] = -1;
  t.names.push('');
  t.glosses.push('');
  return id;
}

/** Copies every trait column of `from` into `to` (lineage fields are left alone). */
export const TRAIT_COLS: readonly SpeciesCol[] = [
  'kingdom', 'realm', 'troph', 'biochem', 'plan', 'manip', 'logM', 'Topt', 'Ttol', 'Popt', 'Ptol', 'disp', 'repro',
  'intel', 'social', 'domest', 'magic', 'odd', 'hue', 'sat', 'val',
];

export function copyTraits(t: SpeciesTable, from: number, to: number): void {
  const tt = t as unknown as Record<string, Col>;
  for (const k of TRAIT_COLS) tt[k][to] = tt[k][from];
}

export function isAlive(t: SpeciesTable, s: number): boolean {
  return t.died[s] < 0;
}

/** Pigment as 0..255 RGB from hue/sat/val (pure arithmetic). */
export function pigmentRGB(t: SpeciesTable, s: number, out: Uint8Array | number[], o = 0): void {
  hsvToRgb(t.hue[s], t.sat[s], t.val[s], out, o);
}

export function hsvToRgb(h: number, s: number, v: number, out: Uint8Array | number[], o = 0): void {
  let hh = h % 360;
  if (hh < 0) hh += 360;
  const c = v * s;
  const hp = hh / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) { r = c; g = x; }
  else if (hp < 2) { r = x; g = c; }
  else if (hp < 3) { g = c; b = x; }
  else if (hp < 4) { g = x; b = c; }
  else if (hp < 5) { r = x; b = c; }
  else { r = c; b = x; }
  const m = v - c;
  out[o] = Math.round(255 * (r + m));
  out[o + 1] = Math.round(255 * (g + m));
  out[o + 2] = Math.round(255 * (b + m));
}
