// Which events pop up as an alert (a toast across the screen). Every event still goes to the
// event log; an alert is only for the truly historic, and never more than one at a time.
//
// The sim logs about one notable disaster of each kind per 2.5 Myr tick (disasters.ts,
// NOTABLE_PER_TICK), so a world playing deep time at tens of Myr a second logs flood basalts,
// big impacts and great quakes several times a second. Alerting on all of them (session 2)
// covered the screen. The rule here, display-only (the sim, saves and fingerprints are
// untouched):
//   - "firsts" and world-changing events always alert (oceans formed, first life, world death);
//   - disasters alert only at extinction scale: an impact of a 10 km body or larger (the size
//     of the one that ended the dinosaurs, about one per 70 Myr on an Earth), a flood basalt
//     that warms the world 2.5 °C or more (Siberian-Traps class, about one per 150–200 Myr);
//     smaller flood basalts, eruptions, quakes and tsunamis never alert;
//   - recurring events (supercontinents forming and breaking, ice ages beginning and ending)
//     and extinction-scale disasters share a cooldown: at most one alert per COOLDOWN_MS of
//     wall time; the rest are dropped (they stay in the log).

import type { WorldEvent } from '../sim/events.ts';

/** Wall-clock gap between two recurring or disaster alerts. */
export const COOLDOWN_MS = 30000;
/** Smallest impactor (km) that alerts. */
export const ALERT_IMPACT_KM = 10;
/** Smallest flood-basalt warming (°C) that alerts. */
export const ALERT_BASALT_C = 2.5;

/** Once-per-world milestones and world-changing events: always alert. */
const ALWAYS = new Set<WorldEvent['type']>([
  'crust_solidified', 'oceans_formed', 'first_land_emerges', 'first_life', 'life_returned', 'first_land_life', 'first_animals',
  'first_land_animals', 'first_flight', 'first_people', 'first_farming', 'first_settlement', 'first_state', 'first_city', 'first_trade_route', 'world_death',
]);
/** Recurring events worth an alert, subject to the cooldown. */
const RECURRING = new Set<WorldEvent['type']>([
  'supercontinent_formed', 'supercontinent_broke', 'glaciation_began', 'glaciation_ended', 'polity_collapsed',
  // life (session 4): a world sees a mass extinction every few hundred Myr, so at deep-time speed
  // they share the cooldown; adaptive radiations follow them and never alert
  'mass_extinction',
  // peoples (session 5): plagues share the same cooldown
  'plague',
]);

/** 'always', 'cooldown' (alert only if none was shown recently) or 'never'. */
export function alertKind(e: WorldEvent): 'always' | 'cooldown' | 'never' {
  if (ALWAYS.has(e.type)) return 'always';
  if (RECURRING.has(e.type)) return 'cooldown';
  // the first species to become sapient is a once-per-world milestone; later ones are log-only
  if (e.type === 'sapience') return Number(e.data.first) ? 'always' : 'never';
  if (e.type === 'impact') return Number(e.data.diameterKm ?? 0) >= ALERT_IMPACT_KM ? 'cooldown' : 'never';
  if (e.type === 'supervolcano') {
    // a flood basalt by its warming; a single supereruption (VEI 8+, only logged one by one at
    // short ticks, about one per 50 kyr) is historic in human time
    if (Number(e.data.floodBasalt)) return Number(e.data.warmingC ?? 0) >= ALERT_BASALT_C ? 'cooldown' : 'never';
    return 'cooldown';
  }
  return 'never';
}

/** Picks which of a batch of new events to alert, given when the last cooldown alert was shown. */
export class AlertGate {
  private last = -Infinity;
  /** The events of a batch to show, in order; at most one cooldown alert per COOLDOWN_MS. */
  take(events: readonly WorldEvent[], now: number): WorldEvent[] {
    const out: WorldEvent[] = [];
    for (const e of events) {
      const k = alertKind(e);
      if (k === 'always') out.push(e);
      else if (k === 'cooldown' && now - this.last >= COOLDOWN_MS) {
        out.push(e);
        this.last = now;
      }
    }
    return out;
  }
  /** A new world starts with no cooldown. */
  reset(): void {
    this.last = -Infinity;
  }
}
