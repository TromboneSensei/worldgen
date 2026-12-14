import { describe, expect, it } from 'vitest';
import { DecisionBroker } from '../../src/sim/decisions/broker.ts';
import { UtilityAgent } from '../../src/sim/decisions/agents.ts';
import { buildTechChoice, grantTech } from '../../src/sim/tech/techDecisions.ts';
import {
  TECH_COUNT, assertAvailable, availableTechs, hasTech, impliedMinPolity, mandatoryClosure, missingRequirements,
  newTechBits, techById, techIndex, validateTechWeb, type CivTechState,
} from '../../src/sim/tech/techLogic.ts';
import { BRANCHES, FOOD_SURPLUS_TECHS, TECHS, type ResourceId } from '../../src/sim/tech/techs.ts';

function civ(resources: ResourceId[] = [], over: Partial<CivTechState> = {}): CivTechState {
  return {
    known: newTechBits(), population: 200, largestSettlement: null, polityLevel: 'band',
    territoryResources: new Set(resources), tradeResources: new Set(), worldMagic: 0, ...over,
  };
}

describe('tech web data model', () => {
  it('is valid: unique, resolvable, acyclic, reachable, food-surplus-before-settlements, no spaceflight shortcuts', () => {
    expect(validateTechWeb()).toEqual([]);
    expect(TECH_COUNT).toBeGreaterThanOrEqual(80);
  });
  it('every branch has techs and every orbital route needs farming, writing and a state', () => {
    for (const b of BRANCHES) expect(TECHS.some((t) => t.branch === b.id)).toBe(true);
    for (const id of ['spaceflight', 'astral_voyage', 'seed_ships']) {
      const cl = mandatoryClosure(id);
      expect(cl.has('cultivation')).toBe(true);
      expect(cl.has('writing')).toBe(true);
      expect(['kingdom', 'nation', 'empire']).toContain(impliedMinPolity(id));
    }
  });
  it('a fresh band can only take stone-age techs without requirements', () => {
    const av = availableTechs(civ()).map((i) => TECHS[i].id);
    expect(av).toContain('control_of_fire');
    expect(av).not.toContain('cultivation');
    expect(av).not.toContain('writing');
  });
  it('cultivation needs a domesticable plant in the territory', () => {
    const c = civ([], { population: 1000 });
    grantTech(c, 'foraging_lore');
    expect(missingRequirements(c, techById('cultivation'))).toEqual([{ kind: 'resource', resource: 'domesticable_plant', access: 'territory' }]);
    const c2 = civ(['domesticable_plant'], { population: 1000 });
    grantTech(c2, 'foraging_lore');
    expect(() => grantTech(c2, 'cultivation')).not.toThrow();
  });
  it('food-surplus gate: farming, herding or fishing lets a settlement begin, and nothing else does', () => {
    const founders = TECHS.filter((t) => t.effects.some((f) => f.type === 'settlement')).map((t) => t.id).sort();
    expect(founders).toEqual([...FOOD_SURPLUS_TECHS].sort());
    // fishing needs a coast in the territory, herding a domesticable animal
    const inland = civ([], { population: 1000 });
    grantTech(inland, 'foraging_lore');
    grantTech(inland, 'stone_tools');
    grantTech(inland, 'cordage');
    expect(missingRequirements(inland, techById('fishing'))).toEqual([{ kind: 'resource', resource: 'coast', access: 'territory' }]);
    const coastal = civ(['coast'], { population: 1000 });
    for (const id of ['foraging_lore', 'stone_tools', 'cordage', 'fishing']) grantTech(coastal, id);
    expect(hasTech(coastal.known, techIndex('fishing'))).toBe(true);
    const herders = civ(['domesticable_animal'], { population: 1000 });
    for (const id of ['foraging_lore', 'stone_tools', 'hunting_weapons', 'animal_husbandry']) grantTech(herders, id);
    expect(hasTech(herders.known, techIndex('animal_husbandry'))).toBe(true);
  });
  it('the acquisition gate rejects skipped stages', () => {
    const c = civ();
    expect(() => assertAvailable(c, techIndex('spaceflight'))).toThrow();
    expect(() => grantTech(c, 'iron_working')).toThrow();
    expect(hasTech(c.known, techIndex('iron_working'))).toBe(false);
  });
  it('arcane techs never appear in a world without magic', () => {
    const all = new Set<ResourceId>(['mana', 'domesticable_plant']);
    const c = civ([...all], { population: 1e9, largestSettlement: 'metropolis', polityLevel: 'empire' });
    for (let pass = 0; pass < 40; pass++) for (const i of availableTechs(c)) grantTech(c, TECHS[i].id);
    for (const t of TECHS) if (t.branch === 'arcane') expect(hasTech(c.known, techIndex(t.id))).toBe(false);
  });
  it('a utility agent picks only legal techs through the decision interface', () => {
    const broker = new DecisionBroker(new UtilityAgent(), 1234);
    const c = civ(['domesticable_plant', 'domesticable_animal', 'copper', 'river'], { population: 5000, largestSettlement: 'village', polityLevel: 'tribe' });
    const view = { year: 0, query: () => NaN };
    const chosen: string[] = [];
    for (let step = 0; step < 25; step++) {
      const req = buildTechChoice(c, null, { kind: 'polity', id: 1 }, broker.newSeq(), step, { curiosity: 0.7, militarism: 0.3 });
      if (!req) break;
      const res = broker.decide(req, view);
      if (res instanceof Promise) throw new Error('AI agents must be synchronous');
      expect(req.options.some((o) => o.id === res.option.id)).toBe(true);
      grantTech(c, res.option.id);
      chosen.push(res.option.id);
    }
    expect(chosen.length).toBe(25);
    expect(broker.log.every((r) => !r.illegal)).toBe(true);
  });
});
