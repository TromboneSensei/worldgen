// Builds the chooseTech / chooseBranch decision requests from the tech web and applies
// the answer through the single acquisition gate (assertAvailable).

import type { ActorRef, DecisionOption, DecisionRequest } from '../decisions/types.ts';
import { ERAS, TECHS, type Paradigm } from './techs.ts';
import { assertAvailable, availableTechs, paradigmOf, setTech, type CivTechState } from './techLogic.ts';

export function techFeatures(i: number, civParadigm: Paradigm | null): Record<string, number> {
  const t = TECHS[i];
  let research = 0;
  let military = 0;
  let trade = 0;
  let food = 0;
  for (const fx of t.effects) {
    if (fx.type === 'research') research += fx.mult - 1;
    if (fx.type === 'military') military += fx.mult - 1;
    if (fx.type === 'trade') trade += fx.mult - 1;
    if (fx.type === 'carrying') food += Math.min(2, fx.mult - 1);
  }
  const p = paradigmOf(t.id);
  const offPath = p !== null && civParadigm !== null && p !== civParadigm ? 1 : 0;
  return {
    cost: (t.cost * (offPath ? 3 : 1)) / 10000,
    research_speed: research,
    military_value: military,
    trade_value: trade,
    food_value: food,
    novelty: ERAS.findIndex((e) => e.id === t.era) / ERAS.length,
    arcane_affinity: p === 'arcane' ? 1 : 0,
    nature_affinity: p === 'biotech' ? 1 : 0,
    machine_affinity: p === 'electrical' ? 1 : 0,
  };
}

export function buildTechChoice(
  civ: CivTechState,
  civParadigm: Paradigm | null,
  actor: ActorRef,
  seq: number,
  year: number,
  context: Record<string, number>,
): DecisionRequest<'chooseTech'> | null {
  const av = availableTechs(civ);
  if (av.length === 0) return null;
  const options: DecisionOption<'chooseTech'>[] = av.map((i) => ({
    id: TECHS[i].id,
    label: `Research ${TECHS[i].name}`,
    payload: { tech: TECHS[i].id },
    features: techFeatures(i, civParadigm),
  }));
  return { seq, year, kind: 'chooseTech', actor, options, defaultOptionId: options[0].id, context };
}

/** Grants a tech after re-checking every requirement. Throws on a violation. */
export function grantTech(civ: CivTechState, techId: string): void {
  const i = TECHS.findIndex((t) => t.id === techId);
  assertAvailable(civ, i);
  setTech(civ.known, i);
}
