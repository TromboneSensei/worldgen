// The layer system (DESIGN.md §5.5): one base mode plus overlays with opacity, legends and
// presets. Pure data and functions, no DOM and no GL, so the registry is testable and later
// milestones register their own layers here (species ranges, nations, routes…) without touching
// the renderer's core: a fill layer supplies a worker-side colorizer, a line or glyph layer a
// geometry builder, and every layer a legend and its inspector rows.

import { BIOME_COLORS, PLATE_COLORS, RAMP_DENSITY, RAMP_DEPTH, RAMP_FOOD, RAMP_POP, RAMP_LAND, RAMP_RAIN, RAMP_RICHNESS, RAMP_TEMP, TROPH_COLORS, ZONE_COLORS, ZONE_NAMES, type Ramp, type RGB } from './palette.ts';
import { PROJECTION_ORDER, type ProjectionId } from './projection.ts';

export type BaseId = 'natural' | 'elevation' | 'relief' | 'depth' | 'temperature' | 'precipitation' | 'biome' | 'zones' | 'plates';
export type OverlayKind = 'fill' | 'line' | 'glyph' | 'flow' | 'shader' | 'label';
export type LayerGroup = 'Physical' | 'Climate' | 'Life' | 'Civilization' | 'History';

export type Legend =
  | { type: 'ramp'; ramp: Ramp; ticks: number[]; label: string; format: (v: number) => string; second?: { ramp: Ramp; ticks: number[]; label: string; format: (v: number) => string } }
  | { type: 'swatches'; items: { color: RGB; name: string; id?: number }[]; note?: string }
  | { type: 'glyphs'; items: { shape: 'arrow' | 'triangle' | 'line' | 'dot' | 'cross'; color: RGB; name: string }[] }
  | { type: 'text'; text: string };

export interface BaseDef {
  id: BaseId;
  name: string;
  /** Shader branch (uMode). */
  mode: number;
  hint: string;
  legend: Legend;
  /** Overlays this base always draws (a plate map is the relief with the plates tinted), outside the tier caps. */
  implies?: { id: string; opacity: number }[];
}
export interface OverlayDef {
  id: string;
  name: string;
  group: LayerGroup;
  kind: OverlayKind;
  /** Fill layers: draw the heaviest cell's colour (categories) instead of a blend (continuous values). */
  crisp?: boolean;
  /** Shader overlay bit, for kind 'shader'. */
  shaderBit?: number;
  defaultOpacity: number;
  hint: string;
  legend: Legend;
}

export const fmtInt = (v: number): string => `${Math.round(v)}`;
export const fmtMeters = (v: number): string => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)} km` : `${Math.round(v)} m`);
export const fmtTemp = (v: number): string => `${v > 0 ? '+' : ''}${Math.round(v)} °C`;
export const fmtRain = (v: number): string => `${Math.round(v)} mm`;

const depthLegend: Legend = { type: 'ramp', ramp: RAMP_DEPTH, ticks: [0, 200, 1000, 3000, 6000, 10000], label: 'Sea depth', format: fmtMeters };
const elevLegend: Legend = { type: 'ramp', ramp: RAMP_LAND, ticks: [0, 500, 1000, 2000, 3500, 5500], label: 'Land height above sea level', format: fmtMeters, second: { ramp: RAMP_DEPTH, ticks: [0, 200, 1000, 3000, 6000, 10000], label: 'Sea depth', format: fmtMeters } };
const tempLegend: Legend = { type: 'ramp', ramp: RAMP_TEMP, ticks: [-40, -20, 0, 10, 20, 35], label: 'Yearly mean temperature (the season shown, when seasons run)', format: fmtTemp };
const rainLegend: Legend = { type: 'ramp', ramp: RAMP_RAIN, ticks: [12, 50, 150, 500, 1500, 4000], label: 'Rain and snow per year (log scale)', format: fmtRain };

/** Biome and zone swatch lists; the panel dims the classes absent from the world. */
export const biomeSwatches = (names: readonly string[]): Legend => ({ type: 'swatches', items: names.map((name, id) => ({ color: BIOME_COLORS[id], name, id })) });
export const zoneSwatches: Legend = { type: 'swatches', items: ZONE_NAMES.map((name, id) => ({ color: ZONE_COLORS[id], name, id })), note: 'Simplified Köppen: temperature, seasonal swing and aridity (no monthly rain).' };
export const plateSwatches: Legend = { type: 'swatches', items: PLATE_COLORS.map((color, i) => ({ color, name: `Colour ${i + 1}`, id: i })), note: 'Neighbouring plates never share a colour. The list below names each plate and its speed.' };

export const BASES: readonly BaseDef[] = [
  { id: 'natural', name: 'Natural', mode: 0, hint: 'The planet as a camera would see it', legend: { type: 'text', text: 'True-colour: bare rock until plants make soil; vegetation as dense as the plants that live there, in the colour of their pigment; oceans by depth, faintly tinted by their algae; ice, snow and clouds.' } },
  { id: 'elevation', name: 'Elevation', mode: 1, hint: 'Hypsometric tints, land and sea floor', legend: elevLegend },
  { id: 'relief', name: 'Relief', mode: 7, hint: 'Grey hill-shading', legend: { type: 'text', text: 'Shaded relief: light from the north-west, no colour. A neutral ground for overlays.' } },
  { id: 'depth', name: 'Ocean depth', mode: 8, hint: 'Shelves, slopes, abyss and trenches', legend: depthLegend },
  { id: 'temperature', name: 'Temperature', mode: 3, hint: 'Yearly mean, or the month shown', legend: tempLegend },
  { id: 'precipitation', name: 'Rain', mode: 4, hint: 'Rain and snow per year', legend: rainLegend },
  { id: 'biome', name: 'Biomes', mode: 5, hint: 'The 22 biomes', legend: { type: 'swatches', items: [] } },
  { id: 'zones', name: 'Climate zones', mode: 7, hint: 'Simplified Köppen zones', legend: zoneSwatches, implies: [{ id: 'zonesFill', opacity: 0.85 }] },
  { id: 'plates', name: 'Plates', mode: 7, hint: 'Tectonic plates and their boundaries', legend: plateSwatches, implies: [{ id: 'plateTint', opacity: 0.8 }, { id: 'boundaries', opacity: 1 }] },
];
export const BASE_BY_ID: Record<string, BaseDef> = Object.fromEntries(BASES.map((b) => [b.id, b]));

const fillRain: Legend = rainLegend;
export const OVERLAYS: readonly OverlayDef[] = [
  { id: 'rivers', name: 'Rivers', group: 'Physical', kind: 'line', defaultOpacity: 0.9, hint: 'Rivers, drawn once you are close enough to see them', legend: { type: 'glyphs', items: [{ shape: 'line', color: [0.3, 0.58, 0.86], name: 'River (wider = more water)' }] } },
  { id: 'lakes', name: 'Lakes', group: 'Physical', kind: 'fill', crisp: true, defaultOpacity: 0.9, hint: 'Lakes and inland seas', legend: { type: 'swatches', items: [{ color: [0.2, 0.5, 0.9], name: 'Lake' }] } },
  { id: 'ice', name: 'Ice and snow', group: 'Physical', kind: 'shader', shaderBit: 1, defaultOpacity: 0.85, hint: 'Permanent ice, sea ice and the season’s snow', legend: { type: 'swatches', items: [{ color: [0.8, 0.84, 0.9], name: 'Ice, sea ice and snow cover' }] } },
  { id: 'contours', name: 'Contour lines', group: 'Physical', kind: 'shader', shaderBit: 2, defaultOpacity: 0.7, hint: 'A line every 500 m of height and depth', legend: { type: 'glyphs', items: [{ shape: 'line', color: [0.1, 0.1, 0.1], name: 'Every 500 m (bold every 2 km)' }] } },
  { id: 'crust', name: 'Crust type', group: 'Physical', kind: 'fill', crisp: true, defaultOpacity: 0.6, hint: 'Continental and oceanic crust', legend: { type: 'swatches', items: [{ color: [0.78, 0.62, 0.4], name: 'Continental crust' }, { color: [0.2, 0.32, 0.55], name: 'Oceanic crust' }] } },
  { id: 'plateTint', name: 'Plates', group: 'Physical', kind: 'fill', crisp: true, defaultOpacity: 0.45, hint: 'Each plate tinted', legend: plateSwatches },
  { id: 'boundaries', name: 'Plate boundaries', group: 'Physical', kind: 'line', defaultOpacity: 1, hint: 'Where plates meet, by type', legend: { type: 'glyphs', items: [
    { shape: 'line', color: [0.92, 0.25, 0.22], name: 'Convergent (subduction)' }, { shape: 'line', color: [0.85, 0.3, 0.75], name: 'Collision' },
    { shape: 'line', color: [0.3, 0.55, 0.95], name: 'Divergent (rift, ridge)' }, { shape: 'line', color: [0.95, 0.82, 0.25], name: 'Transform' }] } },
  { id: 'plateArrows', name: 'Plate motion', group: 'Physical', kind: 'glyph', defaultOpacity: 0.9, hint: 'Arrows along each plate’s motion', legend: { type: 'glyphs', items: [{ shape: 'arrow', color: [1, 1, 1], name: 'Plate motion (longer = faster, up to ~10 cm/yr)' }] } },
  { id: 'volcanoes', name: 'Volcanoes', group: 'Physical', kind: 'glyph', defaultOpacity: 0.95, hint: 'Volcanic arcs and hotspots', legend: { type: 'glyphs', items: [{ shape: 'triangle', color: [0.95, 0.3, 0.1], name: 'Volcanic centre' }] } },
  { id: 'seismic', name: 'Earthquake zones', group: 'Physical', kind: 'fill', defaultOpacity: 0.7, hint: 'Where the ground shakes most', legend: { type: 'ramp', ramp: { unit: '', stops: [[0, 0.95, 0.75, 0.3], [1, 0.8, 0.1, 0.1]] }, ticks: [0, 1], label: 'Seismic hazard (relative)', format: (v) => (v < 0.5 ? 'low' : 'high') } },
  { id: 'tempFill', name: 'Temperature', group: 'Climate', kind: 'fill', defaultOpacity: 0.6, hint: 'Yearly mean temperature as a tint', legend: tempLegend },
  { id: 'rainFill', name: 'Rain', group: 'Climate', kind: 'fill', defaultOpacity: 0.6, hint: 'Yearly rain as a tint (sea dimmed)', legend: fillRain },
  { id: 'zonesFill', name: 'Climate zones', group: 'Climate', kind: 'fill', crisp: true, defaultOpacity: 0.6, hint: 'Simplified Köppen zones as a tint', legend: zoneSwatches },
  { id: 'biomeFill', name: 'Biomes', group: 'Climate', kind: 'fill', crisp: true, defaultOpacity: 0.6, hint: 'Biomes as a tint', legend: { type: 'swatches', items: [] } },
  { id: 'clouds', name: 'Cloud cover', group: 'Climate', kind: 'fill', defaultOpacity: 0.85, hint: 'Yearly cloud cover', legend: { type: 'ramp', ramp: { unit: '', stops: [[0, 1, 1, 1], [1, 1, 1, 1]] }, ticks: [0, 1], label: 'Cloud cover (clear to overcast)', format: (v) => (v < 0.5 ? 'clear' : 'overcast') } },
  { id: 'isotherms', name: 'Isotherms', group: 'Climate', kind: 'line', defaultOpacity: 1, hint: 'Lines of equal yearly temperature: 0, 10 and 18 °C', legend: { type: 'glyphs', items: [
    { shape: 'line', color: [0.55, 0.8, 1.0], name: '0 °C' }, { shape: 'line', color: [0.95, 0.85, 0.4], name: '10 °C' }, { shape: 'line', color: [0.95, 0.5, 0.2], name: '18 °C' }] } },
  { id: 'wind', name: 'Wind flow', group: 'Climate', kind: 'flow', defaultOpacity: 0.85, hint: 'Animated surface winds', legend: { type: 'glyphs', items: [{ shape: 'line', color: [0.85, 0.95, 1.0], name: 'Wind streams (faster = brighter)' }] } },
  { id: 'richness', name: 'Species richness', group: 'Life', kind: 'fill', defaultOpacity: 0.75, hint: 'How many species live in each place', legend: { type: 'ramp', ramp: RAMP_RICHNESS, ticks: [1, 3, 10, 30, 80], label: 'Living species in the place (sea, land and fresh water)', format: fmtInt } },
  { id: 'vegetation', name: 'Vegetation', group: 'Life', kind: 'fill', defaultOpacity: 0.85, hint: 'Plant cover in the colour of the dominant plants', legend: { type: 'text', text: 'Land plants: the stronger the colour, the denser the cover. The colour is the pigment of the plants that dominate there (green on Earth; other worlds evolve other colours).' } },
  { id: 'foodChain', name: 'Food chains', group: 'Life', kind: 'fill', crisp: true, defaultOpacity: 0.6, hint: 'The highest link of the food chain in each place', legend: { type: 'swatches', items: [
    { color: TROPH_COLORS[0], name: 'Producers only (and decomposers)' }, { color: TROPH_COLORS[2], name: 'Up to grazers' }, { color: TROPH_COLORS[3], name: 'Up to omnivores' },
    { color: TROPH_COLORS[4], name: 'Up to hunters' }, { color: TROPH_COLORS[5], name: 'Apex predators' }] } },
  { id: 'foodPotential', name: 'Food for people', group: 'Life', kind: 'fill', defaultOpacity: 0.75, hint: 'How many people a place could feed: foraging, and farming, herding or fishing where crops, herd animals or a catch live in reach', legend: { type: 'ramp', ramp: RAMP_FOOD, ticks: [0.01, 0.1, 1, 10, 60], label: 'People per km² the best route could feed (faint: foraging only)', format: (v) => (v < 1 ? `${v}` : fmtInt(v)) } },
  { id: 'speciesRange', name: 'Species range', group: 'Life', kind: 'fill', defaultOpacity: 0.8, hint: 'Where the selected species lives, and how densely', legend: { type: 'ramp', ramp: RAMP_DENSITY, ticks: [0, 0.33, 0.67, 1], label: 'Density of the selected species (relative to its densest place, 1000-fold span)', format: (v) => (v === 0 ? 'sparse' : v === 1 ? 'densest' : '') } },
  { id: 'lifeMarks', name: 'Life on the map', group: 'Life', kind: 'glyph', defaultOpacity: 1, hint: 'Where life gathers: animals, plants and fungi as dots, and forest canopy where woody plants grow', legend: { type: 'glyphs', items: [
    { shape: 'dot', color: [1, 0.86, 0.3], name: 'Sapient species (also marked with a beacon and a name)' },
    { shape: 'dot', color: [1, 0.68, 0.3], name: 'Animals (red: predators)' }, { shape: 'dot', color: [0.5, 0.85, 0.45], name: 'Plants, in their own colour' },
    { shape: 'dot', color: [0.86, 0.72, 0.95], name: 'Fungi' }, { shape: 'dot', color: [0.45, 0.95, 0.9], name: 'Microbial life (faint)' },
    { shape: 'dot', color: [0.16, 0.32, 0.14], name: 'Forest canopy, once plants grow woody (seen up close)' }] } },
  { id: 'speciesEdge', name: 'Range outline', group: 'Life', kind: 'line', defaultOpacity: 1, hint: 'The edge of the selected species’ range', legend: { type: 'glyphs', items: [{ shape: 'line', color: [1, 0.95, 0.6], name: 'Range edge of the selected species' }] } },
  // ---- civilization (session 5)
  { id: 'polities', name: 'Political map', group: 'Civilization', kind: 'fill', crisp: true, defaultOpacity: 0.55, hint: 'Who rules each place: states in their colours, bands and tribes fainter', legend: { type: 'text', text: 'Each polity in its own colour: states (chiefdoms, kingdoms, nations, empires) strong, bands and tribes faint. Open the Peoples panel for the list; click a place to see who holds it.' } },
  { id: 'cultures', name: 'Cultures', group: 'Civilization', kind: 'fill', crisp: true, defaultOpacity: 0.55, hint: 'The people living in each place, whoever rules it', legend: { type: 'text', text: 'Each culture (a people with its own name, values and ways) in its own colour. Conquered peoples keep their colour until they are assimilated.' } },
  { id: 'languages', name: 'Languages', group: 'Civilization', kind: 'fill', crisp: true, defaultOpacity: 0.55, hint: 'The language spoken in each place: one hue per family, related tongues in shades of it', legend: { type: 'text', text: 'Each language family has a hue; the daughter languages of a family are shades of it, so related tongues look related. The Peoples panel has each language’s family tree and words.' } },
  { id: 'religions', name: 'Religions', group: 'Civilization', kind: 'fill', crisp: true, defaultOpacity: 0.55, hint: 'The faith held in each place (blank: the old folk beliefs)', legend: { type: 'text', text: 'Each faith in its own colour. Uncoloured land keeps its folk beliefs. Faiths are founded by prophets in pious cities and spread by conversion, by states and along trade routes.' } },
  { id: 'popDensity', name: 'Population density', group: 'Civilization', kind: 'fill', defaultOpacity: 0.75, hint: 'How many people live in each place', legend: { type: 'ramp', ramp: RAMP_POP, ticks: [0.01, 0.1, 1, 10, 100, 1000], label: 'People per km² (log scale)', format: (v) => (v < 1 ? `${v}` : fmtInt(v)) } },
  { id: 'borders', name: 'Borders', group: 'Civilization', kind: 'line', defaultOpacity: 0.9, hint: 'The borders of states (and, fainter, of tribes)', legend: { type: 'glyphs', items: [{ shape: 'line', color: [0.98, 0.94, 0.82], name: 'Border of a state' }, { shape: 'line', color: [0.7, 0.66, 0.6], name: 'Edge of a band’s or tribe’s land' }] } },
  { id: 'tradeRoutes', name: 'Trade routes', group: 'Civilization', kind: 'line', defaultOpacity: 0.9, hint: 'Routes between towns, with goods moving along them', legend: { type: 'glyphs', items: [{ shape: 'line', color: [1, 0.8, 0.35], name: 'Trade route (brighter = more trade; the dashes are goods on the move)' }, { shape: 'line', color: [0.45, 0.85, 1], name: 'Sea route' }] } },
  { id: 'warFronts', name: 'War fronts', group: 'Civilization', kind: 'line', defaultOpacity: 1, hint: 'Borders between states at war', legend: { type: 'glyphs', items: [{ shape: 'line', color: [1, 0.25, 0.2], name: 'Front between two states at war' }] } },
  { id: 'settlements', name: 'Settlements', group: 'Civilization', kind: 'glyph', defaultOpacity: 1, hint: 'Villages, towns, cities and metropolises by size, and the ruins of abandoned ones', legend: { type: 'glyphs', items: [
    { shape: 'dot', color: [1, 0.97, 0.88], name: 'Settlement: bigger dot, bigger place (village · town · city · metropolis), in its state’s colour' },
    { shape: 'dot', color: [1, 0.85, 0.3], name: 'Capital' }, { shape: 'dot', color: [0.55, 0.52, 0.5], name: 'Ruin (abandoned)' }] } },
  { id: 'battles', name: 'Battles', group: 'Civilization', kind: 'glyph', defaultOpacity: 1, hint: 'Battles of the last 50 years (brightest: the most recent)', legend: { type: 'glyphs', items: [{ shape: 'cross', color: [1, 0.3, 0.22], name: 'A battle (fading over 50 years)' }] } },
  { id: 'cityLights', name: 'City lights', group: 'Civilization', kind: 'shader', shaderBit: 4, defaultOpacity: 1, hint: 'Lights of towns and cities on the night side: firelight, then electric light with industry', legend: { type: 'text', text: 'On the night side: the glow of towns and cities, faint firelight at first and bright electric light once a people industrializes.' } },
  { id: 'polityLabels', name: 'State names', group: 'Civilization', kind: 'label', defaultOpacity: 1, hint: 'The names of states on the map; click one for its record', legend: { type: 'text', text: 'The name of each state (chiefdom or greater) over its land, larger for greater states. Click a name for its record.' } },
  { id: 'currents', name: 'Ocean currents', group: 'Climate', kind: 'flow', defaultOpacity: 0.9, hint: 'Animated surface currents: wind-driven gyres', legend: { type: 'glyphs', items: [{ shape: 'line', color: [0.4, 0.85, 1.0], name: 'Surface current (up to ~2 m/s in boundary currents)' }] } },
];
export const OVERLAY_BY_ID: Record<string, OverlayDef> = Object.fromEntries(OVERLAYS.map((o) => [o.id, o]));

// ------------------------------------------------------------------ state
export type ViewMode = 'globe' | 'flat';
export interface OverlayState {
  id: string;
  opacity: number;
}
export interface LayerState {
  base: BaseId;
  /** Shown overlays, in registry order. */
  overlays: OverlayState[];
  view: ViewMode;
  projection: ProjectionId;
  /** Flat maps: a fixed north-west sun instead of the day/night sun. */
  flatLight: boolean;
  /** Revision of the defaults this state has seen (older saved states get new default layers once). */
  rev?: number;
}
/** 2: "Life on the map" joined the defaults (session 4 review). 3: borders, settlements, city lights and state names (session 5). */
export const LAYERS_REV = 3;
/** Layers a saved state from before session 5 gets once (they draw nothing until there are peoples). */
const REV3_LAYERS = ['borders', 'settlements', 'cityLights', 'polityLabels'];

export const DEFAULT_LAYERS: LayerState = {
  base: 'natural',
  overlays: [{ id: 'rivers', opacity: 0.9 }, { id: 'lifeMarks', opacity: 1 }, { id: 'borders', opacity: 0.9 }, { id: 'settlements', opacity: 1 }, { id: 'cityLights', opacity: 1 }, { id: 'polityLabels', opacity: 1 }],
  view: 'globe', projection: 'equalEarth', flatLight: true, rev: LAYERS_REV,
};

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** A state in canonical form: known ids only, registry order, opacities in 0..1, no duplicates. */
export function normalizeLayers(s: Partial<LayerState> | null | undefined): LayerState {
  const base = s?.base && BASE_BY_ID[s.base] ? s.base : DEFAULT_LAYERS.base;
  const have = new Map<string, number>();
  for (const o of s?.overlays ?? []) if (OVERLAY_BY_ID[o.id] && !have.has(o.id)) have.set(o.id, clamp01(Number(o.opacity)));
  const overlays: OverlayState[] = [];
  for (const def of OVERLAYS) if (have.has(def.id)) overlays.push({ id: def.id, opacity: Number.isFinite(have.get(def.id)!) ? have.get(def.id)! : def.defaultOpacity });
  const proj = s?.projection && PROJECTION_ORDER.includes(s.projection) ? s.projection : DEFAULT_LAYERS.projection;
  return { base, overlays, view: s?.view === 'flat' ? 'flat' : 'globe', projection: proj, flatLight: s?.flatLight ?? DEFAULT_LAYERS.flatLight, rev: LAYERS_REV };
}

export function withBase(s: LayerState, base: BaseId): LayerState {
  return { ...s, base };
}
export function toggleOverlay(s: LayerState, id: string): LayerState {
  const def = OVERLAY_BY_ID[id];
  if (!def) return s;
  const on = s.overlays.some((o) => o.id === id);
  return normalizeLayers({ ...s, overlays: on ? s.overlays.filter((o) => o.id !== id) : [...s.overlays, { id, opacity: def.defaultOpacity }] });
}
export function setOpacity(s: LayerState, id: string, opacity: number): LayerState {
  return { ...s, overlays: s.overlays.map((o) => (o.id === id ? { ...o, opacity: clamp01(opacity) } : o)) };
}

// ------------------------------------------------------------------ tier caps
export interface LayerCaps {
  fills: number;
  lines: number;
  glyphs: number;
  flows: number;
}
/** Per tier: phone-low 1 fill and 1 line; phone-high 2 and 2; desktop 4 and 4 (DESIGN §5.5). */
export function layerCaps(tierId: string): LayerCaps {
  if (tierId === 'phone-low') return { fills: 1, lines: 1, glyphs: 1, flows: 1 };
  if (tierId === 'phone-mid' || tierId === 'phone-high') return { fills: 2, lines: 2, glyphs: 2, flows: 1 };
  return { fills: 4, lines: 4, glyphs: 3, flows: 2 };
}

export interface ActiveLayers {
  base: BaseDef;
  fills: { def: OverlayDef; opacity: number }[];
  lines: { def: OverlayDef; opacity: number }[];
  glyphs: { def: OverlayDef; opacity: number }[];
  flows: { def: OverlayDef; opacity: number }[];
  shaders: { def: OverlayDef; opacity: number }[];
  labels: { def: OverlayDef; opacity: number }[];
  /** Overlays the tier's caps leave out, in the order they were dropped (the latest listed first). */
  hidden: string[];
}

/** The overlays that will actually draw: shader overlays are free; others take the first `cap` in registry order. */
export function activeLayers(s: LayerState, caps: LayerCaps): ActiveLayers {
  const out: ActiveLayers = { base: BASE_BY_ID[s.base], fills: [], lines: [], glyphs: [], flows: [], shaders: [], labels: [], hidden: [] };
  const bucket = { fill: out.fills, line: out.lines, glyph: out.glyphs, flow: out.flows, shader: out.shaders, label: out.labels } as const;
  const cap = { fill: caps.fills, line: caps.lines, glyph: caps.glyphs, flow: caps.flows, shader: 99, label: 99 } as const;
  const used = { fill: 0, line: 0, glyph: 0, flow: 0, shader: 0, label: 0 };
  // a base's implied overlays come first and sit outside the caps
  for (const im of out.base.implies ?? []) {
    const def = OVERLAY_BY_ID[im.id];
    bucket[def.kind].push({ def, opacity: im.opacity });
  }
  for (const o of s.overlays) {
    const def = OVERLAY_BY_ID[o.id];
    if (out.base.implies?.some((im) => im.id === o.id)) continue; // already drawn by the base
    if (used[def.kind] < cap[def.kind]) {
      used[def.kind]++;
      bucket[def.kind].push({ def, opacity: o.opacity });
    } else out.hidden.push(def.id);
  }
  return out;
}

// ------------------------------------------------------------------ presets
export interface Preset {
  id: string;
  name: string;
  builtin: boolean;
  state: LayerState;
}
const P = (base: BaseId, ids: [string, number?][], extra: Partial<LayerState> = {}): LayerState =>
  normalizeLayers({ base, overlays: ids.map(([id, op]) => ({ id, opacity: op ?? OVERLAY_BY_ID[id].defaultOpacity })), ...extra });

export const BUILTIN_PRESETS: readonly Preset[] = [
  { id: 'natural', name: 'Natural', builtin: true, state: P('natural', [['rivers']]) },
  { id: 'physical', name: 'Physical map', builtin: true, state: P('elevation', [['rivers'], ['lakes'], ['contours', 0.5]]) },
  { id: 'tectonics', name: 'Tectonics', builtin: true, state: P('relief', [['plateTint', 0.4], ['boundaries'], ['plateArrows'], ['volcanoes'], ['seismic', 0.45]]) },
  { id: 'climate', name: 'Climate story', builtin: true, state: P('relief', [['zonesFill', 0.65], ['isotherms'], ['wind']]) },
  { id: 'water', name: 'Water and ice', builtin: true, state: P('depth', [['rivers'], ['lakes'], ['ice', 0.8], ['currents']]) },
  { id: 'weather', name: 'Weather', builtin: true, state: P('relief', [['tempFill', 0.5], ['clouds', 0.8], ['wind']]) },
  { id: 'life', name: 'Life', builtin: true, state: P('relief', [['rivers'], ['richness', 0.75], ['lifeMarks']]) },
  { id: 'species', name: 'Species range', builtin: true, state: P('natural', [['rivers'], ['lifeMarks'], ['speciesRange', 0.8], ['speciesEdge']]) },
  { id: 'political', name: 'Political', builtin: true, state: P('relief', [['rivers'], ['polities', 0.6], ['borders'], ['settlements'], ['warFronts'], ['battles'], ['polityLabels']]) },
  { id: 'peoples', name: 'Peoples and tongues', builtin: true, state: P('relief', [['rivers'], ['languages', 0.6], ['borders'], ['settlements'], ['polityLabels']]) },
  { id: 'faith', name: 'Faith and trade', builtin: true, state: P('relief', [['religions', 0.6], ['tradeRoutes'], ['settlements'], ['polityLabels']]) },
  { id: 'night', name: 'Night lights', builtin: true, state: P('natural', [['cityLights'], ['settlements', 0.6]]) },
];

export function presetState(p: Preset): LayerState {
  return p.state;
}

// ------------------------------------------------------------------ persistence
export const LAYERS_KEY = 'worldgen.layers.v1';
export const PRESETS_KEY = 'worldgen.presets.v1';
type Reader = Pick<Storage, 'getItem'> | null | undefined;
type Writer = Pick<Storage, 'setItem'> | null | undefined;

/** The saved layer state, or the default. Anything unreadable is ignored. */
export function loadLayerState(store: Reader): LayerState {
  try {
    const raw = store?.getItem(LAYERS_KEY);
    if (!raw) return normalizeLayers(DEFAULT_LAYERS);
    const saved = JSON.parse(raw) as Partial<LayerState> | null;
    // a state saved before life was drawn on the map gets the life layer once
    if (saved && typeof saved === 'object' && (saved.rev ?? 1) < 2 && Array.isArray(saved.overlays) && !saved.overlays.some((o) => o?.id === 'lifeMarks')) {
      saved.overlays = [...saved.overlays, { id: 'lifeMarks', opacity: 1 }];
    }
    // and one from before peoples gets the civilization defaults once
    if (saved && typeof saved === 'object' && (saved.rev ?? 1) < 3 && Array.isArray(saved.overlays)) {
      for (const id of REV3_LAYERS) if (!saved.overlays.some((o) => o?.id === id)) saved.overlays = [...saved.overlays, { id, opacity: OVERLAY_BY_ID[id].defaultOpacity }];
    }
    return normalizeLayers(saved);
  } catch {
    return normalizeLayers(DEFAULT_LAYERS);
  }
}
export function saveLayerState(store: Writer, s: LayerState): void {
  try {
    store?.setItem(LAYERS_KEY, JSON.stringify(s));
  } catch {
    /* storage full or blocked: the layers just are not remembered */
  }
}

export function loadUserPresets(store: Reader): Preset[] {
  try {
    const raw = store?.getItem(PRESETS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as { id: string; name: string; state: Partial<LayerState> }[];
    if (!Array.isArray(list)) return [];
    return list
      .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
      .slice(0, 40)
      .map((p) => ({ id: p.id, name: p.name.slice(0, 40), builtin: false, state: normalizeLayers(p.state) }));
  } catch {
    return [];
  }
}
export function saveUserPresets(store: Writer, list: Preset[]): void {
  try {
    store?.setItem(PRESETS_KEY, JSON.stringify(list.filter((p) => !p.builtin).map((p) => ({ id: p.id, name: p.name, state: p.state }))));
  } catch {
    /* ignore */
  }
}

/** A user preset from the current state; saving under an existing user name replaces it. */
export function withUserPreset(list: Preset[], name: string, state: LayerState): Preset[] {
  const clean = name.trim().slice(0, 40) || 'My view';
  const keep = list.filter((p) => p.builtin || p.name.toLowerCase() !== clean.toLowerCase());
  let n = 1;
  const taken = new Set(keep.map((p) => p.id));
  while (taken.has(`user-${n}`)) n++;
  return [...keep, { id: `user-${n}`, name: clean, builtin: false, state: normalizeLayers(state) }];
}

/** The data the worker must send for a set of active layers. */
export function layerRequest(a: ActiveLayers, species = -1): { fills: string[]; lines: string[]; glyphs: string[]; flows: string[]; labels: string[]; species: number } {
  const usesSpecies = a.fills.some((f) => f.def.id === 'speciesRange') || a.lines.some((l) => l.def.id === 'speciesEdge');
  return {
    species: usesSpecies ? species : -1,
    fills: a.fills.map((f) => f.def.id),
    lines: a.lines.map((f) => f.def.id).filter((id) => id !== 'rivers'),
    glyphs: a.glyphs.map((f) => f.def.id),
    flows: a.flows.map((f) => f.def.id).filter((id) => id === 'currents'),
    labels: a.labels.map((f) => f.def.id),
  };
}

/** Number keys: 1–9 choose the base; Shift+number toggles the overlay at that position of the overlay list. */
export const OVERLAY_KEY_ORDER: readonly string[] = ['rivers', 'lakes', 'ice', 'contours', 'boundaries', 'wind', 'currents', 'isotherms', 'clouds'];
