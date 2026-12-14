import { describe, expect, it } from 'vitest';
import { ReplayAgent, UtilityAgent, doNothingOption } from '../../src/sim/decisions/agents.ts';
import { DecisionBroker } from '../../src/sim/decisions/broker.ts';
import type { Agent, DecisionRequest } from '../../src/sim/decisions/types.ts';

const view = { year: 100, query: () => NaN };

function warRequest(seq: number, militarism: number): DecisionRequest<'declareWar'> {
  return {
    seq, year: 100, kind: 'declareWar', actor: { kind: 'polity', id: 7 },
    options: [
      { ...doNothingOption<'declareWar'>('Keep the peace') },
      { id: 'war:3', label: 'Declare war on 3', payload: { target: 3 }, features: { gain_territory: 1.2, risk: 1.0, cost: 0.3 } },
      { id: 'war:5', label: 'Declare war on 5', payload: { target: 5 }, features: { gain_territory: 0.4, risk: 0.2, cost: 0.2 } },
    ],
    defaultOptionId: 'none',
    context: { militarism },
  };
}

describe('decision interface', () => {
  it('the utility agent follows culture values', () => {
    const broker = new DecisionBroker(new UtilityAgent('u', undefined, 0), 1);
    const hawk = broker.decide(warRequest(broker.newSeq(), 1.0), view);
    const dove = broker.decide(warRequest(broker.newSeq(), 0.0), view);
    if (hawk instanceof Promise || dove instanceof Promise) throw new Error('sync expected');
    expect(hawk.option.id).toBe('war:3');
    expect(dove.option.id).toBe('none');
  });
  it('decisions are deterministic per seq', () => {
    const run = () => {
      const b = new DecisionBroker(new UtilityAgent(), 99);
      const out: string[] = [];
      for (let i = 0; i < 50; i++) {
        const r = b.decide(warRequest(b.newSeq(), 0.6), view);
        if (r instanceof Promise) throw new Error();
        out.push(r.option.id);
      }
      return out;
    };
    expect(run()).toEqual(run());
    expect(new Set(run()).size).toBeGreaterThan(1); // the Gumbel noise does vary choices
  });
  it('illegal answers fall back to the default and are logged', () => {
    const cheat: Agent = { id: 'cheat', kind: 'ai', decide: () => ({ optionId: 'war:999' }) };
    const b = new DecisionBroker(cheat, 1);
    const r = b.decide(warRequest(b.newSeq(), 0.5), view);
    if (r instanceof Promise) throw new Error();
    expect(r.option.id).toBe('none');
    expect(b.log[0].illegal).toMatch(/illegal/);
  });
  it('a player agent can take over one actor and pause the simulation with a Promise', async () => {
    const b = new DecisionBroker(new UtilityAgent(), 1);
    let resolveClick: (id: string) => void = () => {};
    const player: Agent = {
      id: 'player', kind: 'player',
      decide: () => new Promise((res) => { resolveClick = (id) => res({ optionId: id }); }),
    };
    b.assign({ kind: 'polity', id: 7 }, player);
    const pending = b.decide(warRequest(b.newSeq(), 0.5), view);
    expect(pending).toBeInstanceOf(Promise);
    resolveClick('war:5');
    const r = await pending;
    expect(r.option.id).toBe('war:5');
    expect(r.record.agent).toBe('player');
    b.release({ kind: 'polity', id: 7 });
    expect(b.controllerOf({ kind: 'polity', id: 7 }).id).toBe('utility');
  });
  it('a replay agent reproduces a recorded run', () => {
    const a = new DecisionBroker(new UtilityAgent(), 5);
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) {
      const r = a.decide(warRequest(a.newSeq(), 0.55), view);
      if (r instanceof Promise) throw new Error();
      ids.push(r.option.id);
    }
    const b = new DecisionBroker(new ReplayAgent(a.log, new UtilityAgent('other', undefined, 0)), 777);
    for (let i = 0; i < 30; i++) {
      const r = b.decide(warRequest(b.newSeq(), 0.55), view);
      if (r instanceof Promise) throw new Error();
      expect(r.option.id).toBe(ids[i]);
    }
  });
});
