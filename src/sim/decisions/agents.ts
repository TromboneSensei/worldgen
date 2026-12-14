// Agents that answer decisions through the decision interface.
//
// UtilityAgent: the default AI ("stub agent" of milestone 1, used by every later system).
//   U(o) = Σ_k weight_k(context) · feature_k(o) + τ · Gumbel(rng); picks argmax.
// ReplayAgent: answers from a recorded decision log, so a run can be reproduced exactly.

import { dlog } from '../dmath.ts';
import type { Agent, DecisionKind, DecisionOption, DecisionRecord, DecisionRequest, DecisionResponse, DecisionRng, WorldView } from './types.ts';

/** Weight of a feature as a function of the actor's context (culture values etc.). */
export type WeightFn = (context: Readonly<Record<string, number>>) => number;

export const DEFAULT_WEIGHTS: Record<string, WeightFn> = {
  // generic economics
  gain: () => 1,
  cost: () => -1,
  risk: (c) => -(1.2 - (c.militarism ?? 0.5)),
  // tech choice: curious cultures value research speed, traditional ones distrust novelty
  research_speed: (c) => 0.5 + (c.curiosity ?? 0.5),
  novelty: (c) => (c.curiosity ?? 0.5) - (c.tradition ?? 0.5),
  military_value: (c) => c.militarism ?? 0.5,
  trade_value: (c) => c.mercantilism ?? 0.5,
  food_value: (c) => 1 - 0.5 * (c.foodSecurity ?? 0.5),
  // paradigm affinity
  arcane_affinity: (c) => (c.piety ?? 0.5) + (c.magicAffinity ?? 0),
  nature_affinity: (c) => c.harmony ?? 0.5,
  machine_affinity: (c) => (c.curiosity ?? 0.5) + (c.mercantilism ?? 0.5) * 0.5,
  // war and diplomacy
  gain_territory: (c) => c.militarism ?? 0.5,
  power_ratio: (c) => 0.5 + (c.militarism ?? 0.5),
  opinion: (c) => 1 - (c.xenophobia ?? 0.5),
  // migration
  carrying_gain: () => 1,
  distance: () => -0.3,
};

export class UtilityAgent implements Agent {
  readonly kind = 'ai' as const;
  readonly id: string;
  private weights: Record<string, WeightFn>;
  private temperature: number;

  constructor(id = 'utility', weights: Record<string, WeightFn> = DEFAULT_WEIGHTS, temperature = 0.15) {
    this.id = id;
    this.weights = weights;
    this.temperature = temperature;
  }

  score(req: DecisionRequest, optIndex: number): number {
    const o = req.options[optIndex];
    let u = 0;
    // fixed key order: sorted feature names, so scoring never depends on object insertion order
    const keys = Object.keys(o.features).sort();
    for (const k of keys) {
      const w = this.weights[k];
      if (w) u += w(req.context) * o.features[k];
    }
    return u;
  }

  decide(req: DecisionRequest, _view: WorldView, rng: DecisionRng): DecisionResponse {
    let best = 0;
    let bestU = -Infinity;
    for (let i = 0; i < req.options.length; i++) {
      let u = this.score(req, i);
      if (this.temperature > 0) {
        const x = rng.float();
        u += this.temperature * -dlog(-dlog(x < 1e-12 ? 1e-12 : x));
      }
      if (u > bestU) {
        bestU = u;
        best = i;
      }
    }
    return { optionId: req.options[best].id };
  }
}

export class ReplayAgent implements Agent {
  readonly kind = 'replay' as const;
  readonly id = 'replay';
  private bySeq = new Map<number, DecisionRecord>();
  private fallback: Agent;

  constructor(log: readonly DecisionRecord[], fallback: Agent) {
    for (const r of log) this.bySeq.set(r.seq, r);
    this.fallback = fallback;
  }

  decide(req: DecisionRequest, view: WorldView, rng: DecisionRng): DecisionResponse | Promise<DecisionResponse> {
    const rec = this.bySeq.get(req.seq);
    if (rec && rec.kind === req.kind) return { optionId: rec.optionId };
    return this.fallback.decide(req, view, rng);
  }
}

/** The standard 'do nothing' option for requests where inaction is legal. */
export function doNothingOption<K extends DecisionKind>(label = 'Do nothing'): DecisionOption<K> {
  return { id: 'none', label, payload: {}, features: { gain: 0 } };
}
