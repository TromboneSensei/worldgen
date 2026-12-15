// The era-aware clock (session 4 review). The simulation's rates stay physical: a plate moves
// as far in a million years whatever the speed. What changes with the era is how fast the clock
// may run, and the clock slows down by itself for a historic moment so it can be seen.
import type { WorldEvent } from '../sim/events.ts';
import { SPEEDS } from '../worker/protocol.ts';

export type Era = 'deep' | 'sapient';

/**
 * Fastest speed index allowed in an era. Once a sapient species lives, the ladder stops at
 * 1 Myr/s: a people's whole history (thousands of years) would otherwise pass inside one frame.
 * Milestone 5 adds finer steps (kyr/s and slower) when peoples and their shorter ticks arrive.
 */
export function maxSpeedIndex(era: Era): number {
  if (era === 'deep') return SPEEDS.length - 1;
  return SPEEDS.findIndex((s) => s === 1e6);
}

/** The sapient era begins with the first mind and does not end (its history is still told). */
export function eraOf(life: { sapient: number; sapientEver: boolean } | null | undefined): Era {
  return life && (life.sapientEver || life.sapient > 0) ? 'sapient' : 'deep';
}

/** Index of the speed a historic moment slows the clock to (1 Myr/s). */
export const MOMENT_INDEX = SPEEDS.findIndex((s) => s === 1e6);
/** How long the clock lingers on a moment (wall-clock ms) before it returns to the chosen speed. */
export const MOMENT_MS = 6000;

const MOMENTS = new Set<WorldEvent['type']>([
  'first_life', 'life_returned', 'first_land_life', 'first_animals', 'first_land_animals', 'first_flight', 'mass_extinction',
  'first_people', 'first_farming', 'first_city', 'world_death', 'supercontinent_formed', 'supercontinent_broke',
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

export function slowFor(current: number, playing: boolean, now: number, label: string, prev: MomentState | null): { index: number; moment: MomentState } | null {
  if (!playing) return null;
  if (prev) return { index: current, moment: { ...prev, until: now + MOMENT_MS, label } };
  if (current <= MOMENT_INDEX) return null;
  return { index: MOMENT_INDEX, moment: { resume: current, until: now + MOMENT_MS, label } };
}
