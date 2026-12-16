// The world event log (DESIGN.md §2.4, §8). Append-only; every later system
// (chronicle, encyclopedia, follow alerts, soundtrack, milestones) reads from it.

export type EntityKind =
  | 'world' | 'plate' | 'species' | 'culture' | 'language' | 'religion' | 'polity'
  | 'settlement' | 'person' | 'artifact' | 'ruin' | 'tech' | 'war' | 'battle' | 'plague';

/** An entity: a per-kind integer serial, allocated in simulation order and never reused (DESIGN.md §2.6). */
export interface EntityRef {
  kind: EntityKind;
  id: number;
}

const KINDS: ReadonlySet<string> = new Set<EntityKind>([
  'world', 'plate', 'species', 'culture', 'language', 'religion', 'polity', 'settlement', 'person', 'artifact', 'ruin', 'tech', 'war', 'battle', 'plague',
]);

/** Text form of an entity reference, `kind:base36(id)` (saves, URLs, search, `{id}` tokens in text). */
export function refKey(r: EntityRef): string {
  return `${r.kind}:${r.id.toString(36)}`;
}

/** Inverse of `refKey`; null for anything that is not a well-formed reference. */
export function parseRefKey(s: string): EntityRef | null {
  const m = /^([a-z]+):([0-9a-z]+)$/.exec(s);
  if (!m || !KINDS.has(m[1])) return null;
  const id = parseInt(m[2], 36);
  return Number.isSafeInteger(id) ? { kind: m[1] as EntityKind, id } : null;
}

export interface PlaceRef {
  cell: number;
}

export type EventType =
  | 'world_created'
  | 'crust_solidified'
  | 'oceans_formed'
  | 'first_land_emerges'
  | 'supercontinent_formed'
  | 'supercontinent_broke'
  | 'rift'
  | 'suture'
  | 'glaciation_began'
  | 'glaciation_ended'
  | 'earthquake'
  | 'tsunami'
  | 'supervolcano'
  | 'drought'
  | 'impact'
  | 'eruption'
  | 'mass_extinction'
  | 'first_life'
  | 'life_returned'
  | 'first_land_life'
  | 'first_animals'
  | 'first_land_animals'
  | 'first_flight'
  | 'adaptive_radiation'
  | 'sapience'
  | 'first_people'
  | 'first_farming'
  | 'first_city'
  | 'tech_acquired'
  | 'tech_lost'
  | 'war_declared'
  | 'battle'
  | 'peace'
  | 'polity_founded'
  | 'polity_collapsed'
  | 'world_death'
  // session 5: peoples, settlements, languages and states
  | 'people_split'
  | 'people_vanished'
  | 'language_split'
  | 'polity_level'
  | 'first_settlement'
  | 'settlement_founded'
  | 'settlement_grew'
  | 'settlement_abandoned'
  | 'capital_moved'
  | 'polity_absorbed'
  | 'polity_conquered'
  | 'rebellion'
  | 'first_state'
  | 'religion_founded'
  | 'schism'
  | 'faith_adopted'
  | 'plague'
  | 'plague_ended'
  | 'first_trade_route';

export interface WorldEvent {
  seq: number;
  year: number;
  type: EventType;
  actors: EntityRef[];
  places: PlaceRef[];
  objects: EntityRef[];
  data: Record<string, number | string>;
  /** Seqs of the events that led to this one (DESIGN.md §2.6 item 3; filled from session 5). */
  causes?: number[];
  /** A: always kept; B: kept but cullable. Tier C is aggregated, never logged singly. Default A. */
  tier?: 'A' | 'B';
}

export const MAJOR_EVENTS: ReadonlySet<EventType> = new Set<EventType>([
  'world_created', 'crust_solidified', 'oceans_formed', 'first_land_emerges', 'supercontinent_formed',
  'supercontinent_broke', 'glaciation_began', 'glaciation_ended', 'impact', 'supervolcano', 'mass_extinction', 'first_life', 'life_returned', 'first_land_life', 'first_animals', 'first_land_animals', 'sapience', 'first_people',
  'first_farming', 'first_city', 'polity_collapsed', 'world_death', 'first_settlement', 'first_state',
]);
