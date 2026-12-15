import { describe, expect, it } from 'vitest';
import { AlertGate, alertKind, COOLDOWN_MS } from '../../src/app/alerts.ts';
import type { WorldEvent } from '../../src/sim/events.ts';

const ev = (type: WorldEvent['type'], data: Record<string, number> = {}): WorldEvent =>
  ({ seq: 0, year: 0, type, data, actors: [], places: [] }) as unknown as WorldEvent;

describe('alerts: only historic events pop up', () => {
  it('routine disasters never alert', () => {
    expect(alertKind(ev('supervolcano', { floodBasalt: 1, warmingC: 0.8 }))).toBe('never');
    expect(alertKind(ev('impact', { diameterKm: 5 }))).toBe('never');
    expect(alertKind(ev('earthquake', { magnitude: 9.4 }))).toBe('never');
    expect(alertKind(ev('tsunami'))).toBe('never');
    expect(alertKind(ev('eruption', { vei: 7 }))).toBe('never');
    expect(alertKind(ev('rift'))).toBe('never');
    expect(alertKind(ev('world_created'))).toBe('never');
  });
  it('extinction-scale disasters and recurring milestones alert with a cooldown; firsts always', () => {
    expect(alertKind(ev('impact', { diameterKm: 12 }))).toBe('cooldown');
    expect(alertKind(ev('supervolcano', { floodBasalt: 1, warmingC: 3 }))).toBe('cooldown');
    expect(alertKind(ev('supercontinent_formed'))).toBe('cooldown');
    expect(alertKind(ev('oceans_formed'))).toBe('always');
    expect(alertKind(ev('world_death'))).toBe('always');
  });
  it('life: firsts alert, mass extinctions share the cooldown, radiations and later sapience never', () => {
    expect(alertKind(ev('first_life'))).toBe('always');
    expect(alertKind(ev('first_animals'))).toBe('always');
    expect(alertKind(ev('first_flight'))).toBe('always');
    expect(alertKind(ev('mass_extinction', { percent: 60 }))).toBe('cooldown');
    expect(alertKind(ev('adaptive_radiation', { births: 30 }))).toBe('never');
    expect(alertKind(ev('sapience', { first: 1 }))).toBe('always');
    expect(alertKind(ev('sapience', { first: 0 }))).toBe('never');
  });
  it('at most one cooldown alert per window, however many events arrive', () => {
    const g = new AlertGate();
    const burst = Array.from({ length: 50 }, () => ev('impact', { diameterKm: 15 }));
    let shown = 0;
    // ten minutes of a fast deep-time run, a batch every 100 ms
    for (let t = 0; t < 600000; t += 100) shown += g.take(burst, t).length;
    expect(shown).toBe(600000 / COOLDOWN_MS);
    expect(g.take([ev('first_life')], 600001)).toHaveLength(1);
  });
});
