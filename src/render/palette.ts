// One source of colour for the map modes (DESIGN.md §5.5). The shader ramps are generated from
// these tables, the per-cell colorizers (fill overlays) and the legends read the same tables, so
// a legend can never disagree with what is drawn. Colours are sRGB in 0..1.

export type RGB = readonly [number, number, number];
/** A piecewise-linear ramp: position (in the ramp's own unit, or its log when `log`), colour. */
export interface Ramp {
  /** Unit label for legends. */
  unit: string;
  log?: boolean;
  stops: readonly (readonly [number, number, number, number])[];
}

export const RAMP_LAND: Ramp = {
  unit: 'm above sea level',
  stops: [
    [0, 0.20, 0.50, 0.25], [500, 0.45, 0.62, 0.30], [1000, 0.70, 0.72, 0.38], [1750, 0.85, 0.80, 0.45],
    [2600, 0.72, 0.58, 0.34], [3500, 0.55, 0.36, 0.22], [4500, 0.75, 0.68, 0.64], [5500, 0.97, 0.97, 0.97],
  ],
};
/** Sea floor by depth below the sea surface: shelf, slope, abyss, trench. */
export const RAMP_DEPTH: Ramp = {
  unit: 'm below sea level',
  stops: [
    [0, 0.47, 0.78, 0.90], [200, 0.33, 0.62, 0.85], [1000, 0.18, 0.40, 0.72], [3000, 0.07, 0.20, 0.50],
    [6000, 0.03, 0.10, 0.32], [10000, 0.02, 0.05, 0.20],
  ],
};
export const RAMP_TEMP: Ramp = {
  unit: '°C',
  stops: [[-40, 0.25, 0.20, 0.65], [-17.5, 0.20, 0.60, 0.90], [5, 0.95, 0.95, 0.70], [20, 0.95, 0.55, 0.15], [35, 0.75, 0.10, 0.10]],
};
export const RAMP_RAIN: Ramp = {
  unit: 'mm per year',
  log: true,
  stops: [[12, 0.70, 0.55, 0.30], [146, 0.85, 0.85, 0.55], [762, 0.30, 0.70, 0.40], [4000, 0.15, 0.30, 0.75]],
};
/** Species richness: living species in a place (log scale; viridis-like, readable for colour-blind eyes). */
export const RAMP_RICHNESS: Ramp = {
  unit: 'species',
  log: true,
  stops: [[1, 0.27, 0.0, 0.33], [4, 0.23, 0.32, 0.55], [12, 0.13, 0.57, 0.55], [30, 0.37, 0.79, 0.38], [80, 0.99, 0.91, 0.14]],
};
/** A species' density relative to its densest place (0..1 of a 1000-fold log span; inferno-like). */
/** People a place could feed, persons per km² (food potential, §3.7): foragers' thin spread to farmland. */
export const RAMP_FOOD: Ramp = {
  unit: 'people per km²',
  log: true,
  stops: [[0.01, 0.35, 0.22, 0.12], [0.1, 0.62, 0.45, 0.18], [1, 0.85, 0.75, 0.25], [10, 0.45, 0.78, 0.3], [60, 0.1, 0.55, 0.25]],
};
/** People per km² (log scale; from a few hunters to a city's hinterland). */
export const RAMP_POP: Ramp = {
  unit: 'people per km²',
  log: true,
  stops: [[0.01, 0.32, 0.27, 0.42], [0.1, 0.45, 0.35, 0.6], [1, 0.75, 0.45, 0.5], [10, 0.95, 0.6, 0.3], [100, 1.0, 0.85, 0.35], [1000, 1.0, 1.0, 0.8]],
};
export const RAMP_DENSITY: Ramp = {
  unit: '',
  stops: [[0, 0.30, 0.05, 0.45], [0.35, 0.72, 0.12, 0.42], [0.7, 0.98, 0.45, 0.12], [1, 1.0, 0.86, 0.2]],
};
/** The highest link of the food chain in a place: producers only, then grazers, foragers, hunters, apex predators. */
export const TROPH_COLORS: readonly RGB[] = [
  [0.45, 0.72, 0.35], [0.45, 0.72, 0.35], [0.95, 0.85, 0.35], [0.98, 0.6, 0.25], [0.88, 0.28, 0.22], [0.55, 0.2, 0.6],
];
/** Land-ice thickness proxy and cloud cover use plain white ramps in the colorizers. */

/** Value of a ramp at v (log ramps take v in their natural unit). Clamped at both ends. */
export function sampleRamp(r: Ramp, v: number): RGB {
  const s = r.stops;
  const x = r.log ? Math.log(Math.max(v, 1e-9)) : v;
  const px = (i: number) => (r.log ? Math.log(s[i][0]) : s[i][0]);
  if (x <= px(0)) return [s[0][1], s[0][2], s[0][3]];
  for (let i = 1; i < s.length; i++) {
    const x1 = px(i);
    if (x <= x1) {
      const x0 = px(i - 1);
      const t = (x - x0) / (x1 - x0);
      return [s[i - 1][1] + t * (s[i][1] - s[i - 1][1]), s[i - 1][2] + t * (s[i][2] - s[i - 1][2]), s[i - 1][3] + t * (s[i][3] - s[i - 1][3])];
    }
  }
  const e = s[s.length - 1];
  return [e[1], e[2], e[3]];
}

/** A GLSL function `vec3 name(float v)` for a ramp (sRGB out). */
export function glslRamp(name: string, r: Ramp): string {
  const f = (n: number) => n.toFixed(5);
  const px = (i: number) => (r.log ? Math.log(r.stops[i][0]) : r.stops[i][0]);
  const s = r.stops;
  const lines = [`vec3 ${name}(float v) {`, r.log ? '  float x = log(max(v, 1e-9));' : '  float x = v;'];
  lines.push(`  if (x <= ${f(px(0))}) return vec3(${f(s[0][1])}, ${f(s[0][2])}, ${f(s[0][3])});`);
  for (let i = 1; i < s.length; i++) {
    lines.push(
      `  if (x <= ${f(px(i))}) return mix(vec3(${f(s[i - 1][1])}, ${f(s[i - 1][2])}, ${f(s[i - 1][3])}), vec3(${f(s[i][1])}, ${f(s[i][2])}, ${f(s[i][3])}), (x - ${f(px(i - 1))}) / ${f(px(i) - px(i - 1))});`,
    );
  }
  const e = s[s.length - 1];
  lines.push(`  return vec3(${f(e[1])}, ${f(e[2])}, ${f(e[3])});`, '}');
  return lines.join('\n');
}

// ------------------------------------------------------------------ biomes
/** The 22 biome colours, indexed by the biome id of climate.ts (BIOME_NAMES). All pairwise distinct. */
export const BIOME_COLORS: readonly RGB[] = [
  [0.05, 0.12, 0.30], // 0 deep ocean
  [0.08, 0.22, 0.45], // 1 ocean
  [0.16, 0.40, 0.58], // 2 shelf sea
  [0.20, 0.70, 0.70], // 3 reef
  [0.80, 0.88, 0.95], // 4 sea ice
  [0.25, 0.50, 0.80], // 5 lake
  [0.95, 0.97, 1.00], // 6 ice sheet
  [0.60, 0.62, 0.52], // 7 tundra
  [0.18, 0.36, 0.30], // 8 boreal forest
  [0.65, 0.62, 0.50], // 9 cold desert
  [0.70, 0.72, 0.38], // 10 temperate grassland
  [0.24, 0.50, 0.20], // 11 temperate forest
  [0.05, 0.50, 0.42], // 12 temperate rainforest (was close to the tropical forests)
  [0.80, 0.50, 0.30], // 13 mediterranean shrubland (was close to savanna)
  [0.90, 0.78, 0.50], // 14 hot desert
  [0.78, 0.68, 0.30], // 15 savanna
  [0.45, 0.62, 0.12], // 16 tropical seasonal forest
  [0.05, 0.35, 0.10], // 17 tropical rainforest
  [0.55, 0.50, 0.55], // 18 alpine
  [0.42, 0.62, 0.74], // 19 wetland (was close to boreal and lake)
  [0.40, 0.37, 0.34], // 20 barren rock
  [0.90, 0.30, 0.05], // 21 lava
];

// ------------------------------------------------------------------ climate zones
/** Simplified Köppen zones, from the annual mean, the seasonal swing, rain and the biome (no monthly rain). */
export const ZONE_NAMES = [
  'Ocean', 'Tropical rainforest', 'Tropical savanna and monsoon', 'Hot desert', 'Cold desert', 'Hot steppe', 'Cold steppe',
  'Mediterranean', 'Humid subtropical', 'Oceanic', 'Humid continental', 'Subarctic', 'Tundra', 'Ice cap', 'Highland',
] as const;
export const ZONE_COLORS: readonly RGB[] = [
  [0.10, 0.20, 0.38], [0.05, 0.40, 0.15], [0.62, 0.72, 0.22], [0.92, 0.75, 0.40], [0.72, 0.66, 0.58], [0.88, 0.62, 0.30], [0.76, 0.76, 0.46],
  [0.85, 0.45, 0.30], [0.35, 0.65, 0.35], [0.30, 0.55, 0.65], [0.28, 0.42, 0.62], [0.30, 0.35, 0.55], [0.62, 0.66, 0.72], [0.95, 0.97, 1.00], [0.60, 0.50, 0.58],
];
export const ZONE = {
  ocean: 0, rainforest: 1, savanna: 2, hotDesert: 3, coldDesert: 4, hotSteppe: 5, coldSteppe: 6, mediterranean: 7, subtropical: 8,
  oceanic: 9, continental: 10, subarctic: 11, tundra: 12, iceCap: 13, highland: 14,
} as const;

/**
 * Zone of a land cell. T mean °C, A seasonal half-range, P mm/yr, ai = P/PET (0 if unknown),
 * `mediterranean`/`alpine`/`ice` from the biome. Warmest month ≈ T + A, coldest ≈ T − A.
 */
export function climateZone(T: number, A: number, P: number, ai: number, mediterranean: boolean, alpine: boolean, ice: boolean): number {
  const warm = T + A, cold = T - A;
  if (ice || warm < 0) return ZONE.iceCap;
  if (alpine) return ZONE.highland;
  if (warm < 10) return ZONE.tundra;
  const dry = ai > 0 ? ai : P / Math.max(200, 60 * (T + 15));
  if (dry < 0.2) return T >= 18 ? ZONE.hotDesert : ZONE.coldDesert;
  if (dry < 0.45) return T >= 18 ? ZONE.hotSteppe : ZONE.coldSteppe;
  if (cold >= 18) return dry >= 1.0 ? ZONE.rainforest : ZONE.savanna;
  if (mediterranean) return ZONE.mediterranean;
  if (cold >= -3) return warm >= 22 ? ZONE.subtropical : ZONE.oceanic;
  return warm >= 18 ? ZONE.continental : ZONE.subarctic;
}

// ------------------------------------------------------------------ plates
/** Six plate hues: a graph colouring uses these so neighbouring plates differ. */
export const PLATE_COLORS: readonly RGB[] = [
  [0.86, 0.45, 0.42], [0.45, 0.72, 0.48], [0.45, 0.55, 0.86], [0.90, 0.78, 0.40], [0.70, 0.52, 0.82], [0.40, 0.75, 0.78],
];

/**
 * Keeps `prev` (plate → colour index) stable and repairs conflicts: a plate that shares its
 * colour with a neighbour takes the first colour none of its neighbours use. Plates are visited
 * in ascending id, so the older plate keeps its colour and a rift's new half takes a free one.
 */
export function colorPlates(neighbours: ReadonlyMap<number, ReadonlySet<number>>, prev: Map<number, number>): Map<number, number> {
  const ids = [...neighbours.keys()].sort((x, y) => x - y);
  for (const id of [...prev.keys()]) if (!neighbours.has(id)) prev.delete(id);
  for (const id of ids) {
    const nb = neighbours.get(id)!;
    const cur = prev.get(id);
    // a conflict is only judged against older plates (lower ids), which are already final
    let conflict = cur === undefined;
    if (!conflict) for (const n of nb) if (n < id && prev.get(n) === cur) conflict = true;
    if (!conflict) continue;
    const used = new Set<number>();
    for (const n of nb) {
      const cn = prev.get(n);
      if (cn !== undefined) used.add(cn);
    }
    let k = 0;
    while (used.has(k)) k++;
    prev.set(id, k);
  }
  return prev;
}

export const BOUNDARY_COLORS: Record<number, RGB> = {
  1: [0.30, 0.55, 0.95], // divergent: blue
  2: [0.92, 0.25, 0.22], // convergent: red
  3: [0.95, 0.82, 0.25], // transform: yellow
  4: [0.85, 0.30, 0.75], // collision: magenta
};

export const CRUST_COLORS = { continental: [0.78, 0.62, 0.40] as RGB, oceanic: [0.20, 0.32, 0.55] as RGB };

/** All ramps and tables as one GLSL block shared by the terrain fragment shader. */
export function paletteGlsl(): string {
  const arr = (name: string, colors: readonly RGB[]) =>
    `const vec3 ${name}[${colors.length}] = vec3[${colors.length}](${colors.map((c) => `vec3(${c[0].toFixed(4)}, ${c[1].toFixed(4)}, ${c[2].toFixed(4)})`).join(', ')});`;
  return [
    glslRamp('rampLand', RAMP_LAND), glslRamp('rampDepth', RAMP_DEPTH), glslRamp('rampTemp', RAMP_TEMP), glslRamp('rampRain', RAMP_RAIN),
    arr('BIOME_COL', BIOME_COLORS), arr('ZONE_COL', ZONE_COLORS), arr('PLATE_COL', PLATE_COLORS),
  ].join('\n');
}
