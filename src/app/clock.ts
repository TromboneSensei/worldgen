// The era-aware clock (session 4 review). The simulation's rates stay physical: a plate moves
// as far in a million years whatever the speed. What changes with the era is how fast the clock
// may run, and the clock slows down by itself for a historic moment so it can be seen.
import type { WorldEvent } from '../sim/events.ts';
import { SPEEDS } from '../worker/protocol.ts';

export type Era = 'deep' | 'sapient' | 'historic';

const at = (v: number): number => SPEEDS.findIndex((s) => s === v);

/**
 * Fastest speed index allowed in an era. Once a sapient species lives, the ladder stops at
 * 1 Myr/s: a people's whole history (thousands of years) would otherwise pass inside one frame.
 * Once its first people live (the historic era, one tick a year), the ladder runs from 1 yr/s to
 * 1 kyr/s.
 */
export function maxSpeedIndex(era: Era): number {
  if (era === 'deep') return SPEEDS.length - 1;
  if (era === 'historic') return at(1000);
  return at(1e6);
}
/** Slowest speed index of an era: deep time starts at 100 kyr/s (a tick is up to 2.5 Myr). */
export function minSpeedIndex(era: Era): number {
  return era === 'historic' ? 0 : at(1e5);
}
/** The speed the clock takes when the historic era begins (50 yr/s). */
export const HISTORIC_START_INDEX = at(50);

/**
 * The sapient era begins with the first mind and does not end (its history is still told); the
 * historic era with the first people.
 */
export function eraOf(life: { sapient: number; sapientEver: boolean } | null | undefined, peoples?: unknown): Era {
  if (peoples) return 'historic';
  return life && (life.sapientEver || life.sapient > 0) ? 'sapient' : 'deep';
}

/** Index of the speed a historic moment slows the clock to (1 Myr/s). */
export const MOMENT_INDEX = at(1e6);
/** In the historic era a moment slows the clock to 10 yr/s. */
export const HISTORIC_MOMENT_INDEX = at(10);
export function momentIndex(era: Era): number {
  return era === 'historic' ? HISTORIC_MOMENT_INDEX : MOMENT_INDEX;
}
/** How long the clock lingers on a moment (wall-clock ms) before it returns to the chosen speed. */
export const MOMENT_MS = 6000;

const MOMENTS = new Set<WorldEvent['type']>([
  'first_life', 'life_returned', 'first_land_life', 'first_animals', 'first_land_animals', 'first_flight', 'mass_extinction',
  'first_people', 'first_farming', 'first_city', 'world_death', 'supercontinent_formed', 'supercontinent_broke',
  'first_settlement', 'first_state', 'first_trade_route',
]);

/** Events worth slowing time for: the milestones of life and of the planet, and the first mind. */
export function isMoment(e: WorldEvent): boolean {
  if (MOMENTS.has(e.type)) return true;
  if (e.type === 'sapience') return true;
  if (e.type === 'impact') return Number(e.data.diameterKm ?? 0) >= 10;
  return false;
}

/** Plain words for a moment, for the time bar's note. */
export function momentLabel(e: WorldEvent): string {
  const t = e.type.replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * The clock's moment state machine, kept pure for tests. `slowFor` returns the index to run at
 * now and the index to return to later (or null: no change).
 */
export interface MomentState {
  /** The speed chosen by the person, to return to. */
  resume: number;
  until: number;
  label: string;
}

export function slowFor(current: number, playing: boolean, now: number, label: string, prev: MomentState | null, slowTo = MOMENT_INDEX): { index: number; moment: MomentState } | null {
  if (!playing) return null;
  if (prev) return { index: current, moment: { ...prev, until: now + MOMENT_MS, label } };
  if (current <= slowTo) return null;
  return { index: slowTo, moment: { resume: current, until: now + MOMENT_MS, label } };
}
