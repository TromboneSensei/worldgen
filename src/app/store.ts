// Application state as signals. Components read `.value`; high-frequency text binds
// directly through computed signals so panels never re-render for a year tick.
import { computed, signal } from '@preact/signals';
import type { WorldEvent } from '../sim/events.ts';
import { PRESET_SLIDERS, defaultSettings, seedFromEntropy, type WorldSettings } from '../sim/settings.ts';

import type { GlobeStats } from '../render/globe.ts';
import { BUILTIN_PRESETS, DEFAULT_LAYERS, loadLayerState, loadUserPresets, normalizeLayers, type BaseId, type LayerState, type Preset } from '../render/layers.ts';
import type { PlateInfo } from '../worker/protocol.ts';
import type { CellInfo, EntityDetail, FrameStats, MapLabel, PeopleKind, PeoplesIndex, SpeciesDetail, SpeciesRow, TreeData, WorldInfo } from '../worker/protocol.ts';
import { DEFAULT_SPEED_INDEX } from '../worker/protocol.ts';
import { eraLabel, formatRate, formatYear } from './format.ts';
import { loadShell, type PanelId, type Shell, type WorkspaceId } from './shell.ts';
import type { MomentState } from './clock.ts';
import type { Overrides, Probe, TierConfig } from './tiers.ts';

export const worldInfo = signal<WorldInfo | null>(null);
export const frameStats = signal<FrameStats | null>(null);
export const simYear = signal(0);
export const displayYear = signal(0);
export const playing = signal(false);
export const speedIndex = signal(DEFAULT_SPEED_INDEX);
export const achievedRate = signal(0);
export const progress = signal<{ label: string; fraction: number } | null>(null);
export const events = signal<WorldEvent[]>([]);
export const selectedCell = signal(-1);
export const cellInfo = signal<CellInfo | null>(null);
/** The species selected in the browser (its range layers follow it), or −1. */
export const selectedSpecies = signal(-1);
export const speciesRows = signal<SpeciesRow[]>([]);
export const speciesDetail = signal<SpeciesDetail | null>(null);
/** The whole tree of life, while the tree workspace is open. */
export const tree = signal<TreeData | null>(null);
/** Peoples (session 5): the browser's lists, the selected entity and its record, state names on the map. */
export const peoplesIndex = signal<PeoplesIndex | null>(null);
export const selectedEntity = signal<{ kind: PeopleKind; id: number } | null>(null);
export const entityDetail = signal<EntityDetail | null>(null);
export const mapLabels = signal<MapLabel[]>([]);
export const hover = signal<{ x: number; y: number; cell: number } | null>(null);
/** The layer state: one base map plus overlays with opacity, and the view (globe or flat map). */
export const layers = signal<LayerState>(
  loadLayerState(typeof localStorage === 'undefined' ? null : localStorage) ?? normalizeLayers(DEFAULT_LAYERS),
);
export type LayerStateT = LayerState;
export const mode = computed<BaseId>(() => layers.value.base);
export const userPresets = signal<Preset[]>(loadUserPresets(typeof localStorage === 'undefined' ? null : localStorage));
export const allPresets = computed<Preset[]>(() => [...BUILTIN_PRESETS, ...userPresets.value]);
/** Overlays on but not drawn because the device tier's caps leave them out. */
export const layerHidden = signal<string[]>([]);
/** Per-plate colour, size and speed for the plate legend (arrives with the plate layers). */
export const plateInfo = signal<PlateInfo[]>([]);
export const exaggeration = signal(10);
export const oceansShown = signal(true);
export const riversShown = signal(true);
export const cloudsShown = signal(true);
/** Show a typical year cycling (12 s a year) instead of the moment the clock says. */
export const seasonCycle = signal(false);
/** What the globe's seasons show now ("Annual mean", "Northern summer · Jul", …). */
export const seasonLabel = signal('Annual mean');
export const autoSpin = signal(true);
/** View heading (radians, 0 = north up) and tilt, for the compass. */
export const viewHeading = signal(0);
export const viewTilt = signal(0);
export const reducedMotion = signal(false);
export const probe = signal<(Probe & { gpuMs: number; gpuRaw: number; cpuMs: number }) | null>(null);
export const overrides = signal<Overrides>({});
export const tier = signal<(TierConfig & { auto: string }) | null>(null);
export const globeStats = signal<GlobeStats | null>(null);
export const simHelpers = signal(0);
export const meshMs = signal(0);
export const shell = signal<Shell>(loadShell(typeof localStorage === 'undefined' ? null : localStorage));
/** A full-screen workspace (species atlas, tree of life, timeline, tech, saves), or none. */
export const workspace = signal<WorkspaceId | null>(null);
/** Where the floating inspector card points (canvas px of the inspected place), or none. */
export const inspectCard = signal<{ x: number; y: number } | null>(null);
export const paletteOpen = signal(false);
/** Slow the clock down by itself for historic moments (clock.ts). */
export const autoSlow = signal(true);
/** The moment the clock is lingering on, and the speed it returns to afterwards. */
export const moment = signal<MomentState | null>(null);
export const uiMode = signal<'regular' | 'compact'>('regular');
export const sheet = signal<{ panel: PanelId; snap: number } | null>(null);
export const page = signal<PanelId | null>(null);
export const helpOpen = signal(false);
export const toasts = signal<{ id: number; text: string }[]>([]);
export const errorText = signal<string | null>(null);
/** A full-screen flash for a historic moment (a mass extinction, the loss of a sapient species). */
export const flash = signal<{ kind: 'extinction' | 'sapientLost'; at: number } | null>(null);
/** Followed species shown on the globe (sapient life and the selection). */
export const beaconCount = signal(0);
/** F hides every control so only the world shows. */
export const chromeHidden = signal(false);
export const bootMs = signal<{ firstFrame?: number; probe?: number }>({});

/** A fresh random seed (UI only; the simulation never draws entropy). */
export function randomSeed(): string {
  const a = new Uint32Array(2);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(a);
  else {
    a[0] = Math.floor(Math.random() * 2 ** 32);
    a[1] = Math.floor(Math.random() * 256);
  }
  return seedFromEntropy(a[0], a[1]);
}

const initialSeed = randomSeed();
export const draft = signal<WorldSettings>({ ...defaultSettings(initialSeed, 'M'), ...PRESET_SLIDERS.realistic });

export const yearText = computed(() => formatYear(displayYear.value));
export const rateText = computed(() => (playing.value ? formatRate(achievedRate.value) : 'paused'));
export const eraText = computed(() => {
  const s = frameStats.value;
  return s ? eraLabel(s.era, s.surfaceTempK, s.oceansExist) : '';
});

let toastId = 0;
export function toast(text: string, ms = 4000): void {
  const id = ++toastId;
  toasts.value = [...toasts.value.slice(-3), { id, text }];
  setTimeout(() => (toasts.value = toasts.value.filter((t) => t.id !== id)), ms);
}
