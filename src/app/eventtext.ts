// Words for an event's log row (the event log, the timeline, entity histories). Names are as they
// were spelled when the event happened: they are stored in the event (a name drifts later).
import type { EntityRef, WorldEvent } from '../sim/events.ts';
import type { PeopleKind } from '../worker/protocol.ts';

const n0 = (x: unknown): string => Number(x).toLocaleString('en-US');

/** A few words of an event's size or who took part, after its title. */
export function eventDetail(e: WorldEvent): string {
  const d = e.data;
  switch (e.type) {
    case 'impact': return ` · ${d.diameterKm} km body, ${d.craterKm} km crater${d.ocean ? ', at sea' : ''}`;
    case 'supervolcano': return d.floodBasalt ? ` · flood basalt, VEI ${d.vei}` : ` · VEI ${d.vei}`;
    case 'eruption': return ` · VEI ${d.vei}`;
    case 'earthquake': return ` · M${d.magnitude}`;
    case 'tsunami': return d.cause ? ` · from the ${d.cause}` : '';
    case 'glaciation_began': return ` · ${Math.round(Number(d.iceShare) * 100)} % of land iced, CO₂ ${d.co2} ppm`;
    case 'glaciation_ended': return ` · CO₂ ${d.co2} ppm`;
    case 'first_life': case 'life_returned': case 'first_land_life': case 'first_animals': case 'first_land_animals': case 'first_flight': case 'sapience':
      return d.name ? ` · ${d.name}` : '';
    case 'mass_extinction': return ` · ${d.percent} % of species lost, ${d.survivors} survive`;
    case 'adaptive_radiation': return ` · ${d.births} new species, mostly ${d.clade}`;
    // peoples (session 5)
    case 'first_people': return ` · the ${d.name}, of the ${d.species}`;
    case 'people_split': return ` · the ${d.name} from the ${d.from}`;
    case 'people_vanished': return ` · the ${d.name}`;
    case 'language_split': return ` · ${d.name} from ${d.from}`;
    case 'polity_level': return ` · ${d.name} ${Number(d.up) ? 'rises to' : 'falls to'} ${d.level}`;
    case 'first_state': return ` · ${d.name}`;
    case 'first_farming': return ` · ${d.polity}`;
    case 'first_settlement': case 'settlement_founded': return ` · ${d.name} (${d.polity})`;
    case 'settlement_grew': return ` · ${d.name} becomes a ${d.size} of ${n0(d.pop)}`;
    case 'first_city': return ` · ${d.name}, ${n0(d.pop)} people`;
    case 'settlement_abandoned': return ` · ${d.name} lies in ruins`;
    case 'capital_moved': return ` · ${d.polity} rules from ${d.name}`;
    case 'tech_acquired': return ` · ${d.polity}: ${d.name}${Number(d.first) ? ' (first in the world)' : ''}`;
    case 'war_declared': return ` · ${d.attacker} against ${d.defender}`;
    case 'battle': return ` · ${d.name}, ${d.victor} wins`;
    case 'peace': return ` · ${d.name} ends: ${d.outcome}`;
    case 'polity_absorbed': return ` · ${d.name} joins ${d.by}`;
    case 'polity_conquered': return ` · ${d.name} falls to ${d.by}`;
    case 'rebellion': return ` · ${d.name} breaks from ${d.from}`;
    case 'polity_collapsed': return ` · ${d.name} → ${d.count} successors`;
    case 'religion_founded': return ` · ${d.name}${d.city ? `, in ${d.city}` : ''}`;
    case 'schism': return ` · ${d.name} breaks from ${d.from}`;
    case 'faith_adopted': return ` · ${d.name} takes up ${d.faith}`;
    case 'plague': return ` · ${d.name} breaks out in ${d.city} (kills ${d.mortality} %)`;
    case 'plague_ended': return ` · ${d.name}: ${n0(d.deaths)} dead in ${d.places} places`;
    case 'first_trade_route': return ` · ${d.a} to ${d.b}, ${n0(d.km)} km`;
    default: return '';
  }
}

const PEOPLE_KINDS: EntityRef['kind'][] = ['polity', 'settlement', 'religion', 'war', 'battle', 'plague', 'language', 'culture'];

/** The peoples entity an event is chiefly about (for its link to the Peoples panel), or null. */
export function peopleEntityOf(e: WorldEvent): { kind: PeopleKind; id: number } | null {
  for (const a of e.actors) {
    if (!PEOPLE_KINDS.includes(a.kind)) continue;
    if (a.kind === 'battle') {
      const w = e.actors.find((x) => x.kind === 'war');
      if (w) return { kind: 'war', id: w.id };
      continue;
    }
    return { kind: a.kind as PeopleKind, id: a.id };
  }
  return null;
}
