// The world event log (DESIGN.md §2.4, §8). Append-only; every later system
// (chronicle, encyclopedia, follow alerts, soundtrack, milestones) reads from it.

export type EntityKind =
  | 'world' | 'plate' | 'species' | 'culture' | 'language' | 'religion' | 'polity'
  | 'settlement' | 'person' | 'artifact' | 'ruin' | 'tech' | 'war' | 'battle';

export interface EntityRef {
  kind: EntityKind;
  id: number;
}

export interface PlaceRef {
  cell: number;
}

export type EventType =
  | 'world_created'
  | 'crust_solidified'
  | 'oceans_formed'
  | 'first_land_emerges'
  | 'plant_cover_interim'
  | 'supercontinent_formed'
  | 'supercontinent_broke'
  | 'rift'
  | 'suture'
  | 'impact'
  | 'eruption'
  | 'mass_extinction'
  | 'first_life'
  | 'first_land_life'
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
  | 'world_death';

export interface WorldEvent {
  seq: number;
  year: number;
  type: EventType;
  actors: EntityRef[];
  places: PlaceRef[];
  objects: EntityRef[];
  data: Record<string, number | string>;
}

export const MAJOR_EVENTS: ReadonlySet<EventType> = new Set<EventType>([
  'world_created', 'crust_solidified', 'oceans_formed', 'first_land_emerges', 'supercontinent_formed',
  'supercontinent_broke', 'impact', 'mass_extinction', 'first_life', 'first_land_life', 'first_people',
  'first_farming', 'first_city', 'polity_collapsed', 'world_death',
]);
