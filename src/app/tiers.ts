// Device tiers (DESIGN.md §1.2). Pure functions: the probe measures, this decides.
import type { WorldSize } from '../sim/settings.ts';

export type TierId = 'phone-low' | 'phone-mid' | 'phone-high' | 'desktop-low' | 'desktop-mid' | 'desktop-high';

export interface Probe {
  family: 'phone' | 'desktop';
  cores: number;
  memGB: number;
  cpuScore: number; // 1.0 = reference Chromebook
  gpuScore: number; // 1.0 = reference Intel UHD
  pixels: number; // CSS width × height × dpr²
}

export interface TierConfig {
  id: TierId;
  label: string;
  worldSize: WorldSize;
  lodPx: number; // terrain level of detail: target screen-space size of a terrain triangle edge, px
  surfaceNormals: boolean; // terrain normals from the displayed relief (else from the sim gradient)
  maxDpr: number;
  helpers: number; // sim helper workers
  atmosphere: 'simple' | 'full';
  cloudShadows: boolean;
  targetFps: number;
  detail: number; // fragment detail octaves scale 0..1
  particles: number; // trail particles per animated flow layer (wind, currents)
}

export const TIERS: Record<TierId, TierConfig> = {
  'phone-low': { id: 'phone-low', label: 'Phone · low', worldSize: 'XS', lodPx: 7, surfaceNormals: false, maxDpr: 1.5, helpers: 1, atmosphere: 'simple', cloudShadows: false, targetFps: 30, detail: 0, particles: 700 },
  'phone-mid': { id: 'phone-mid', label: 'Phone · mid', worldSize: 'S', lodPx: 6, surfaceNormals: true, maxDpr: 2, helpers: 2, atmosphere: 'full', cloudShadows: false, targetFps: 30, detail: 0.5, particles: 1200 },
  'phone-high': { id: 'phone-high', label: 'Phone · high', worldSize: 'M', lodPx: 5, surfaceNormals: true, maxDpr: 2, helpers: 2, atmosphere: 'full', cloudShadows: false, targetFps: 30, detail: 0.5, particles: 1400 },
  'desktop-low': { id: 'desktop-low', label: 'Desktop · low', worldSize: 'M', lodPx: 5, surfaceNormals: true, maxDpr: 1.25, helpers: 2, atmosphere: 'full', cloudShadows: false, targetFps: 60, detail: 0.5, particles: 1600 },
  'desktop-mid': { id: 'desktop-mid', label: 'Desktop · mid', worldSize: 'L', lodPx: 4, surfaceNormals: true, maxDpr: 1.5, helpers: 3, atmosphere: 'full', cloudShadows: true, targetFps: 60, detail: 1, particles: 2600 },
  'desktop-high': { id: 'desktop-high', label: 'Desktop · high', worldSize: 'XL', lodPx: 3, surfaceNormals: true, maxDpr: 2, helpers: 6, atmosphere: 'full', cloudShadows: true, targetFps: 60, detail: 1, particles: 3200 },
};

export const TIER_ORDER: TierId[] = ['phone-low', 'phone-mid', 'phone-high', 'desktop-low', 'desktop-mid', 'desktop-high'];

/** S = 0.5·gpu + 0.3·cpu + 0.1·cores/8 + 0.1·mem/8 */
export function deviceScore(p: Probe): number {
  return 0.5 * p.gpuScore + 0.3 * p.cpuScore + 0.1 * (Math.min(p.cores, 16) / 8) + 0.1 * (Math.min(p.memGB, 8) / 8);
}

export function chooseTier(p: Probe): TierId {
  const s = deviceScore(p);
  if (p.family === 'phone') return s < 0.6 ? 'phone-low' : s < 1.2 ? 'phone-mid' : 'phone-high';
  return s < 1.6 ? 'desktop-low' : s < 3.5 ? 'desktop-mid' : 'desktop-high';
}

/** The tier's config with the helper count limited by the core count. */
export function tierConfig(id: TierId, cores: number): TierConfig {
  const t = TIERS[id];
  const maxHelpers = Math.max(0, cores - 2);
  return { ...t, helpers: id === 'desktop-high' ? Math.min(Math.max(1, cores - 2), 6) : Math.min(t.helpers, Math.max(1, maxHelpers)) };
}

export interface Overrides {
  tier?: TierId;
  worldSize?: WorldSize;
  maxDpr?: number;
  helpers?: number;
  detail?: number;
}

export function effectiveConfig(probe: Probe, o: Overrides): TierConfig & { auto: TierId } {
  const auto = chooseTier(probe);
  const base = tierConfig(o.tier ?? auto, probe.cores);
  return {
    ...base,
    worldSize: o.worldSize ?? base.worldSize,
    maxDpr: o.maxDpr ?? base.maxDpr,
    helpers: o.helpers ?? base.helpers,
    detail: o.detail ?? base.detail,
    auto,
  };
}
