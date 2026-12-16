// Food potential and the base half of the food-surplus gate (DESIGN.md §2.6 item 6, §3.7).
import { beforeAll, describe, expect, it } from 'vitest';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import { getRegionGrid, miami } from '../../src/sim/life/regions.ts';
import { KINGDOM, REALM, TROPH, addSpecies } from '../../src/sim/life/species.ts';
import { createLife, pushEntry, sortEntries, type LifeState } from '../../src/sim/life/state.ts';
import {
  MIN_CROPS, ROUTE, bestPotential, carryingCapacity, fertility, foodPotential, forageK, isCatch, isCrop, isHerd, surplusAllowsSettlement,
} from '../../src/sim/peoples/food.ts';
import { RIVER_THRESHOLD } from '../../src/sim/hydrology.ts';
import type { World } from '../../src/sim/world.ts';

const ALL = { cultivation: true, animal_husbandry: true, fishing: true };

function addSp(L: LifeState, o: { kingdom: number; realm: number; troph: number; logM: number; domest?: number; social?: number }): number {
  const sp = L.sp;
  const s = addSpecies(sp);
  sp.kingdom[s] = o.kingdom;
  sp.realm[s] = o.realm;
  sp.troph[s] = o.troph;
  sp.logM[s] = o.logM;
  sp.domest[s] = o.domest ?? 0;
  sp.social[s] = o.social ?? 0;
  sp.parent[s] = 0;
  sp.genus[s] = s;
  sp.clade[s] = s;
  return s;
}
const crop = (L: LifeState) => addSp(L, { kingdom: KINGDOM.plant, realm: REALM.land, troph: TROPH.producer, logM: 0, domest: 0.7 });
const herd = (L: LifeState) => addSp(L, { kingdom: KINGDOM.animal, realm: REALM.land, troph: TROPH.herbivore, logM: 2, domest: 0.7, social: 0.8 });
const fish = (L: LifeState) => addSp(L, { kingdom: KINGDOM.animal, realm: REALM.marine, troph: TROPH.carnivore, logM: 0 });

describe('food potential and the food-surplus gate', () => {
  let w: World;
  let inland = -1, coastal = -1;
  const R = () => getRegionGrid(w.grid.f);

  beforeAll(async () => {
    const sim = await Simulation.create(defaultSettings('FOODTEST', 'XS'), new InlineExecutor());
    await sim.advanceTo(400e6);
    await sim.settle();
    w = sim.world;
    // a dry-shod inland cell (no sea, lake or river next to it) and a coastal cell, both ice-free
    const g = w.grid, f = w.f;
    for (let c = 0; c < g.N && (inland < 0 || coastal < 0); c++) {
      if (f.elev[c] < w.seaLevel || f.ice[c] >= 0.5 || f.lake[c] > 0.5) continue;
      let sea = false, wet = f.discharge[c] >= RIVER_THRESHOLD;
      for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
        if (f.elev[g.nbr[q]] < w.seaLevel) sea = true;
        if (f.lake[g.nbr[q]] > 0.5) wet = true;
      }
      if (!sea && !wet && inland < 0 && miami(f.tempMean[c], f.precip[c]) >= 300) inland = c;
      if (sea && coastal < 0) coastal = c;
    }
    expect(inland).toBeGreaterThanOrEqual(0);
    expect(coastal).toBeGreaterThanOrEqual(0);
  }, 120000);

  /** A fresh synthetic life state with plant cover everywhere on land. */
  function life(): LifeState {
    const L = createLife(w.grid.N);
    for (let c = 0; c < w.grid.N; c++) L.plantCover[c] = w.f.elev[c] >= w.seaLevel ? 0.8 : 0;
    w.life = L;
    return L;
  }

  it('a lifeless world has no food anywhere and no settlement is possible', () => {
    w.life = null;
    const fp = foodPotential(w);
    for (let c = 0; c < w.grid.N; c++) {
      expect(bestPotential(fp, c)).toBe(0);
      expect(fp.routes[c]).toBe(0);
      expect(surplusAllowsSettlement(fp, c, ALL)).toBe(false);
    }
  });

  it('foraging follows the plants there: no plant cover, no forage', () => {
    const L = life();
    const fp = foodPotential(w);
    expect(fp.forage[inland]).toBeGreaterThan(0);
    // forage formula: no game here, so fauna = 0.4
    const f = w.f;
    expect(fp.forage[inland]).toBeCloseTo(forageK(miami(f.tempMean[inland], f.precip[inland]) * 0.8, false, false, 0.4), 6);
    L.plantCover.fill(0);
    expect(foodPotential(w).forage[inland]).toBe(0);
    // foraging alone never founds a settlement
    expect(surplusAllowsSettlement(fp, inland, ALL)).toBe(false);
  });

  it(`farming needs ${MIN_CROPS} crop species in reach, and the cultivation tech`, () => {
    const L = life();
    const r = R().cellRegion[inland];
    pushEntry(L, crop(L), r, 1e6);
    sortEntries(L, R().R);
    let fp = foodPotential(w);
    expect(fp.crops[inland]).toBe(1);
    expect(fp.routes[inland] & ROUTE.farm).toBe(0);
    expect(fp.farm[inland]).toBe(0);
    pushEntry(L, crop(L), r, 1e6);
    sortEntries(L, R().R);
    fp = foodPotential(w);
    expect(fp.crops[inland]).toBe(2);
    expect(fp.routes[inland] & ROUTE.farm).toBe(ROUTE.farm);
    expect(fp.farm[inland]).toBeGreaterThan(fp.forage[inland]);
    expect(surplusAllowsSettlement(fp, inland, { cultivation: true })).toBe(true);
    expect(surplusAllowsSettlement(fp, inland, { animal_husbandry: true, fishing: true })).toBe(false);
    expect(surplusAllowsSettlement(fp, inland, {})).toBe(false);
    expect(carryingCapacity(fp, inland, {})).toBe(fp.forage[inland]);
    expect(carryingCapacity(fp, inland, { cultivation: true })).toBe(fp.farm[inland]);
  });

  it('extinct species are no food base', () => {
    const L = life();
    const r = R().cellRegion[inland];
    const a = crop(L), b = crop(L);
    pushEntry(L, a, r, 1e6);
    pushEntry(L, b, r, 1e6);
    sortEntries(L, R().R);
    L.sp.died[b] = 1;
    expect(foodPotential(w).routes[inland] & ROUTE.farm).toBe(0);
  });

  it('herding needs a herd animal in reach; its capacity is 0.8 × grazing', () => {
    const L = life();
    pushEntry(L, herd(L), R().cellRegion[inland], 1e4);
    sortEntries(L, R().R);
    const fp = foodPotential(w);
    expect(fp.routes[inland] & ROUTE.herd).toBe(ROUTE.herd);
    expect(fp.herds[inland]).toBe(1);
    expect(fp.herd[inland]).toBeLessThanOrEqual(0.8 * 0.8 + 1e-6);
    expect(surplusAllowsSettlement(fp, inland, { animal_husbandry: true })).toBe(true);
    expect(surplusAllowsSettlement(fp, inland, { cultivation: true })).toBe(false);
  });

  it('fishing needs a coast and a catch in its water: not inland', () => {
    const L = life();
    const rg = R();
    pushEntry(L, fish(L), rg.cellRegion[coastal], 1e6);
    if (rg.cellRegion[inland] !== rg.cellRegion[coastal]) pushEntry(L, fish(L), rg.cellRegion[inland], 1e6);
    sortEntries(L, rg.R);
    const fp = foodPotential(w);
    expect(fp.routes[coastal] & ROUTE.fish).toBe(ROUTE.fish);
    expect(fp.fish[coastal]).toBeGreaterThan(0);
    expect(fp.routes[inland] & ROUTE.fish).toBe(0);
    expect(surplusAllowsSettlement(fp, coastal, { fishing: true })).toBe(true);
    expect(surplusAllowsSettlement(fp, inland, { fishing: true })).toBe(false);
  });

  it('capacity never falls when a people learns more, and is pure (no world change)', async () => {
    const L = life();
    const r = R().cellRegion[inland];
    pushEntry(L, crop(L), r, 1e6);
    pushEntry(L, crop(L), r, 1e6);
    pushEntry(L, herd(L), r, 1e4);
    sortEntries(L, R().R);
    const before = new Float32Array(w.f.elev);
    const fp = foodPotential(w);
    const fp2 = foodPotential(w);
    expect(fp2.farm).toEqual(fp.farm);
    expect(new Float32Array(w.f.elev)).toEqual(before);
    for (const c of [inland, coastal]) {
      const k0 = carryingCapacity(fp, c, {});
      const k1 = carryingCapacity(fp, c, { cultivation: true });
      const k2 = carryingCapacity(fp, c, { cultivation: true, animal_husbandry: true });
      expect(k1).toBeGreaterThanOrEqual(k0);
      expect(k2).toBeGreaterThanOrEqual(k1);
      expect(carryingCapacity(fp, c, ALL)).toBeLessThanOrEqual(bestPotential(fp, c));
    }
  });

  it('fertility follows §3.7: clamped production, river and volcanic soil, slope penalty', () => {
    expect(fertility(600, false, false, 0)).toBeCloseTo(0.5, 12);
    expect(fertility(5000, false, false, 0)).toBeCloseTo(1.2, 12);
    expect(fertility(1200, true, true, 0)).toBeCloseTo(2.5, 12);
    expect(fertility(1200, false, false, 0.3)).toBeCloseTo(0.1, 12);
  });

  it('the species roles match the species card flags', () => {
    const L = life();
    const sp = L.sp;
    const c = crop(L), h = herd(L), f = fish(L);
    expect(isCrop(sp, c) && !isHerd(sp, c) && !isCatch(sp, c)).toBe(true);
    expect(isHerd(sp, h) && !isCrop(sp, h)).toBe(true);
    expect(isCatch(sp, f)).toBe(true);
    sp.troph[f] = TROPH.apex;
    expect(isCatch(sp, f)).toBe(false);
  });
});

describe('the foundSettlement decision goes through the gate', () => {
  // a hand-made potential: cell 0 farmable, cell 1 a fishing coast, cell 2 foraging only
  const fp = {
    forage: Float32Array.from([0.05, 0.05, 0.05]), farm: Float32Array.from([20, 0, 0]), herd: new Float32Array(3), fish: Float32Array.from([0, 0.2, 0]),
    routes: Uint8Array.from([ROUTE.farm, ROUTE.fish, 0]), crops: Uint8Array.from([3, 0, 0]), herds: new Uint8Array(3), catches: Uint8Array.from([0, 2, 0]),
  };
  const actor = { kind: 'band' as const, id: 1 };

  it('offers only cells with a usable surplus, and is never asked without one', async () => {
    const { buildFoundSettlement } = await import('../../src/sim/peoples/settle.ts');
    expect(buildFoundSettlement(fp, [0, 1, 2], {}, actor, 1, 0, {})).toBeNull();
    const farm = buildFoundSettlement(fp, [2, 1, 0], { cultivation: true }, actor, 1, 0, {})!;
    expect(farm.options.map((o) => o.id)).toEqual(['none', 'cell:0']);
    const both = buildFoundSettlement(fp, [0, 1, 2], { cultivation: true, fishing: true }, actor, 1, 0, {})!;
    expect(both.options.map((o) => o.id)).toEqual(['none', 'cell:0', 'cell:1']);
    expect(both.options[1].features.capacity).toBe(20);
  });

  it('the broker rejects an off-list cell and the engine re-check throws', async () => {
    const { buildFoundSettlement, assertSettlementAllowed, SettlementGateError, surplusTechs } = await import('../../src/sim/peoples/settle.ts');
    const { DecisionBroker } = await import('../../src/sim/decisions/broker.ts');
    const cheat = { id: 'cheat', kind: 'ai' as const, decide: () => ({ optionId: 'cell:2' }) };
    const b = new DecisionBroker(cheat, 1);
    const req = buildFoundSettlement(fp, [0, 1, 2], { cultivation: true }, actor, b.newSeq(), 0, {})!;
    const r = b.decide(req, { year: 0, query: () => NaN });
    if (r instanceof Promise) throw new Error('sync expected');
    expect(r.option.id).toBe('none');
    expect(() => assertSettlementAllowed(fp, 2, ALL)).toThrow(SettlementGateError);
    expect(() => assertSettlementAllowed(fp, 0, { cultivation: true })).not.toThrow();
    const { newTechBits, setTech, techIndex } = await import('../../src/sim/tech/techLogic.ts');
    const bits = newTechBits();
    expect(surplusTechs(bits)).toEqual({ cultivation: false, animal_husbandry: false, fishing: false });
    setTech(bits, techIndex('fishing'));
    expect(surplusTechs(bits).fishing).toBe(true);
  });
});
