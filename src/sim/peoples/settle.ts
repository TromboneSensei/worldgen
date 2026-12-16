// The foundSettlement decision (DESIGN.md §4, §3.7), built ahead of session 5: the legal options
// a people is offered and the engine's re-check when a choice is applied. Both go through the
// food-surplus gate (§2.6 item 6), so no settlement can exist without a reliable food income,
// whichever agent (AI, replay or a player) answers. settlements.ts asks it every ten years.

import { doNothingOption } from '../decisions/agents.ts';
import type { ActorRef, DecisionOption, DecisionRequest } from '../decisions/types.ts';
import { hasTech, techIndex } from '../tech/techLogic.ts';
import { ROUTE, carryingCapacity, surplusAllowsSettlement, usableRoutes, type FoodPotential, type SurplusTechs } from './food.ts';

/** The surplus techs a tech bitset knows. */
export function surplusTechs(bits: Uint32Array): SurplusTechs {
  return {
    cultivation: hasTech(bits, techIndex('cultivation')),
    animal_husbandry: hasTech(bits, techIndex('animal_husbandry')),
    fishing: hasTech(bits, techIndex('fishing')),
  };
}

/**
 * A foundSettlement request over the candidate cells (the people's territory), offering only the
 * cells the food-surplus gate allows, plus "not yet" (the default). Null when no cell qualifies:
 * a people without a surplus is never asked.
 */
export function buildFoundSettlement(
  fp: FoodPotential,
  cells: readonly number[],
  known: SurplusTechs,
  actor: ActorRef,
  seq: number,
  year: number,
  context: Record<string, number>,
  extra?: (c: number) => Record<string, number>,
): DecisionRequest<'foundSettlement'> | null {
  const options: DecisionOption<'foundSettlement'>[] = [];
  for (const c of [...cells].sort((a, b) => a - b)) {
    if (!surplusAllowsSettlement(fp, c, known)) continue;
    const u = usableRoutes(fp, c, known);
    options.push({
      id: `cell:${c}`,
      label: `Found a settlement at cell ${c}`,
      payload: { cell: c },
      features: {
        capacity: carryingCapacity(fp, c, known),
        farming: u & ROUTE.farm ? 1 : 0,
        herding: u & ROUTE.herd ? 1 : 0,
        fishing: u & ROUTE.fish ? 1 : 0,
        ...(extra ? extra(c) : {}),
      },
    });
  }
  if (!options.length) return null;
  options.unshift(doNothingOption<'foundSettlement'>('Not yet'));
  return { seq, year, kind: 'foundSettlement', actor, options, defaultOptionId: 'none', context };
}

export class SettlementGateError extends Error {}

/** The engine's re-check when a foundSettlement choice is applied. Throws when the gate fails. */
export function assertSettlementAllowed(fp: FoodPotential, cell: number, known: SurplusTechs): void {
  if (!surplusAllowsSettlement(fp, cell, known)) throw new SettlementGateError(`no food surplus at cell ${cell}: a settlement needs farming, herding or fishing with its base in reach`);
}
