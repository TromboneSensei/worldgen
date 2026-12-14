// DecisionBroker: routes requests to the agent controlling each actor, validates the
// answer against the legal option list, and logs every resolved decision for replay.

import { Rng, hash32 } from '../rng.ts';
import {
  actorKey, type ActorRef, type Agent, type DecisionKind, type DecisionOption, type DecisionRecord,
  type DecisionRequest, type DecisionRng, type WorldView,
} from './types.ts';

export interface ResolvedDecision<K extends DecisionKind = DecisionKind> {
  option: DecisionOption<K>;
  record: DecisionRecord;
}

export class DecisionBroker {
  private assigned = new Map<string, Agent>();
  private defaultAgent: Agent;
  private seedKey: number;
  private nextSeq = 0;
  readonly log: DecisionRecord[] = [];

  constructor(defaultAgent: Agent, seedKey: number) {
    this.defaultAgent = defaultAgent;
    this.seedKey = seedKey >>> 0;
  }

  /** Hands control of an actor to an agent (e.g. a player taking over a civilization). */
  assign(actor: ActorRef, agent: Agent): void {
    this.assigned.set(actorKey(actor), agent);
  }

  release(actor: ActorRef): void {
    this.assigned.delete(actorKey(actor));
  }

  controllerOf(actor: ActorRef): Agent {
    return this.assigned.get(actorKey(actor)) ?? this.defaultAgent;
  }

  /** Allocates the next deterministic sequence number for a request. */
  newSeq(): number {
    return this.nextSeq++;
  }

  /** Deterministic RNG for one decision: depends only on world seed and seq. */
  rngFor(seq: number): DecisionRng {
    const r = new Rng(hash32(this.seedKey, 0x64656369, seq));
    return { float: () => r.float(), normal: () => r.normal() };
  }

  /**
   * Resolves a request. Returns synchronously when the agent is synchronous (all AI agents);
   * returns a Promise when the agent is a player and the simulation must pause.
   */
  decide<K extends DecisionKind>(req: DecisionRequest<K>, view: WorldView): ResolvedDecision<K> | Promise<ResolvedDecision<K>> {
    if (req.options.length === 0) throw new Error(`decision ${req.kind} for ${actorKey(req.actor)} has no options`);
    const agent = this.controllerOf(req.actor);
    let answer;
    try {
      answer = agent.decide(req as DecisionRequest, view, this.rngFor(req.seq));
    } catch (err) {
      return this.finish(req, agent, { optionId: req.defaultOptionId }, `agent threw: ${String(err)}`);
    }
    if (answer instanceof Promise) {
      return answer.then(
        (a) => this.finish(req, agent, a),
        (err) => this.finish(req, agent, { optionId: req.defaultOptionId }, `agent rejected: ${String(err)}`),
      );
    }
    return this.finish(req, agent, answer);
  }

  private finish<K extends DecisionKind>(req: DecisionRequest<K>, agent: Agent, answer: { optionId: string }, error?: string): ResolvedDecision<K> {
    let option = req.options.find((o) => o.id === answer.optionId);
    let illegal = error;
    if (!option) {
      illegal = illegal ?? `illegal option '${answer.optionId}'`;
      option = req.options.find((o) => o.id === req.defaultOptionId) ?? req.options[0];
    }
    const record: DecisionRecord = {
      seq: req.seq,
      year: req.year,
      actor: req.actor,
      kind: req.kind,
      optionId: option.id,
      agent: agent.id,
      ...(illegal ? { illegal } : {}),
    };
    this.log.push(record);
    return { option, record };
  }

  getState(): { nextSeq: number } {
    return { nextSeq: this.nextSeq };
  }

  setState(s: { nextSeq: number }): void {
    this.nextSeq = s.nextSeq;
  }
}
