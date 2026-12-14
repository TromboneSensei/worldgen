// Interfaces for later pieces (DESIGN.md §8). Implementations arrive in later sessions;
// the template narrator is the working default from session 1.
import type { EntityRef, EventType, WorldEvent } from '../sim/events.ts';
import { formatYear } from './format.ts';

export interface NarrationContext {
  worldName: string;
  nameOf(ref: EntityRef): string;
}

export interface EraSummary {
  fromYear: number;
  toYear: number;
  events: WorldEvent[];
}

export interface Narrator {
  id: string;
  label: string;
  available(): Promise<boolean>;
  narrateEvent(e: WorldEvent, ctx: NarrationContext): Promise<string>;
  narrateEra(era: EraSummary, ctx: NarrationContext): Promise<string>;
}

const TEMPLATES: Partial<Record<EventType, (e: WorldEvent, c: NarrationContext) => string>> = {
  world_created: (_e, c) => `${c.worldName} coalesces from the dust around its star, a sphere of molten rock.`,
  crust_solidified: (e) => `The surface cools below ${e.data.surfaceTempK ?? 1300} K and a first dark crust closes over the magma ocean.`,
  oceans_formed: (_e, c) => `Steam condenses into rain that falls for ages; the first oceans of ${c.worldName} fill the basins.`,
  first_land_emerges: () => 'Thickened crust rises above the waves: the first land.',
  glaciation_began: (e) => `An ice age begins: with CO₂ down to ${e.data.co2} ppm, ice sheets spread over ${Math.round(Number(e.data.iceShare) * 100)} % of the land and draw the sea down.`,
  impact: (e) => `A ${e.data.diameterKm} km body strikes${Number(e.data.ocean) ? ' the sea, raising a great wave,' : ''} and leaves a ${e.data.craterKm} km crater; dust darkens the sky for years.`,
  supervolcano: (e) => (Number(e.data.floodBasalt) ? `A flood basalt wells up: lava floods a region the size of a country, and its CO₂ warms the world.` : `A supereruption (VEI ${e.data.vei}) blows out a caldera; ash cools the whole world for a decade.`),
  glaciation_ended: (e) => `The ice age ends: CO₂ back up to ${e.data.co2} ppm, the sheets melt and the sea returns.`,
};

/** Default narrator: deterministic templates, always available, offline. */
export class TemplateNarrator implements Narrator {
  id = 'template';
  label = 'Built-in';
  async available(): Promise<boolean> {
    return true;
  }
  async narrateEvent(e: WorldEvent, ctx: NarrationContext): Promise<string> {
    const t = TEMPLATES[e.type];
    return t ? t(e, ctx) : `${formatYear(e.year)}: ${e.type.replace(/_/g, ' ')}.`;
  }
  async narrateEra(era: EraSummary, ctx: NarrationContext): Promise<string> {
    const lines = await Promise.all(era.events.map((e) => this.narrateEvent(e, ctx)));
    return `From ${formatYear(era.fromYear)} to ${formatYear(era.toYear)}: ${lines.join(' ')}`;
  }
}

export interface Mood {
  era: string;
  tension: number;
  life: number;
  cultureTimbre: number;
  tempo: number;
  darkness: number;
}
export interface MoodSource {
  mood(): Mood;
}
export interface SoundEngine {
  setMood(m: Mood): void;
  setVolume(v: number): void;
  enabled: boolean;
}

export type ExportTarget = { kind: 'globe' } | { kind: 'map'; projection: 'equal-earth' | 'equirectangular' } | { kind: 'chronicle' } | { kind: 'entity'; ref: EntityRef };
export interface Exporter {
  id: string;
  label: string;
  formats: ('png' | 'md')[];
  run(target: ExportTarget, opts: Record<string, unknown>): Promise<Blob>;
}

export interface FollowSubscription {
  id: string;
  entity: EntityRef;
  filter: EventType[] | 'major';
}
export interface Alert {
  id: string;
  event: WorldEvent;
  subscription: string;
}
export interface AlertCenter {
  subscribe(s: FollowSubscription): void;
  unsubscribe(id: string): void;
  onEvents(batch: WorldEvent[]): Alert[];
}

export interface SnapshotStore {
  put(year: number, bytes: ArrayBuffer): Promise<void>;
  nearestBefore(year: number): Promise<{ year: number; bytes: ArrayBuffer } | null>;
}
