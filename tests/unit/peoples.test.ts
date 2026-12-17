// Peoples (DESIGN.md §3.7; milestone 5 done-when): one Earth-like world from its first people
// through 20,000 years of history, checked as it runs. Farming comes before settlements and
// cities, no settlement without a food surplus, no tech without its requirements, no negative
// population; nations form, fight and fall; names drift; trade, faiths and plagues stay
// consistent. Then determinism: save/load continuation, inline vs worker pool, and peeking (the
// panels and layers reading the world) changes nothing. The multi-seed sweep runs in the long
// suite (WORLDGEN_LONG=1).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JobExecutor } from '../../src/sim/jobs.ts';
import { nameAt, nameWord, editDistance } from '../../src/sim/lang/language.ts';
import { surplusTechs } from '../../src/sim/peoples/settle.ts';
import { deserializeWorld, serializeWorld } from '../../src/sim/serialize.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import { techIndex, hasTech } from '../../src/sim/tech/techLogic.ts';
import { TECHS } from '../../src/sim/tech/techs.ts';
import type { World } from '../../src/sim/world.ts';
import { cellPeople, entityDetail, peoplesIndex, peoplesStats } from '../../src/worker/peoplesinfo.ts';
import { cityLightsOf, mapLabels, peopleFill, peopleGlyphs, peopleLines } from '../../src/worker/peopleview.ts';
import { makeExecutor } from './helpers/pool.ts';

const LONG = process.env.WORLDGEN_LONG === '1';
const HISTORY = 20000;
const executors: JobExecutor[] = [];
afterAll(() => executors.forEach((e) => e.dispose()));
const exec = (n: number) => {
  const e = makeExecutor(n);
  executors.push(e);
  return e;
};

/** Every invariant that must hold at any moment; returns the problems found. */
function invariants(w: World): string[] {
  const P = w.peoples!;
  const bad: string[] = [];
  for (let c = 0; c < P.pop.length; c++) if (!(P.pop[c] >= 0) || !isFinite(P.pop[c])) bad.push(`pop[${c}] = ${P.pop[c]}`);
  for (let i = 1; i < P.settlements.length; i++) {
    const s = P.settlements[i];
    if (!(s.pop >= 0)) bad.push(`settlement ${i} pop ${s.pop}`);
    if (s.abandoned >= 0) continue;
    // a living settlement's state knows a way to make a food surplus
    if (s.polity) {
      const k = surplusTechs(P.polities[s.polity].tech);
      if (!k.cultivation && !k.animal_husbandry && !k.fishing) bad.push(`settlement ${i} without a surplus tech`);
    }
  }
  for (let i = 1; i < P.polities.length; i++) {
    const p = P.polities[i];
    if (p.ended >= 0) continue;
    if (!(p.army >= 0) || !(p.treasury >= -1e-6) || !(p.stability >= 0 && p.stability <= 1)) bad.push(`polity ${i}: army ${p.army} treasury ${p.treasury} stability ${p.stability}`);
    // known techs are closed under their knowledge requirements
    for (let t = 0; t < TECHS.length; t++) {
      if (!hasTech(p.tech, t)) continue;
      for (const r of TECHS[t].requires.knowledge) if (!hasTech(p.tech, techIndex(r))) bad.push(`polity ${i} knows ${TECHS[t].id} without ${r}`);
    }
  }
  for (const r of P.routes) {
    const a = P.settlements[r.a], b = P.settlements[r.b];
    if (!a || !b || r.path[0] !== a.cell || r.path[r.path.length - 1] !== b.cell) bad.push(`route ${r.a}-${r.b} path does not join its ends`);
  }
  for (let c = 0; c < P.religion.length; c++) {
    const id = P.religion[c];
    if (id && (!P.religions[id] || P.religions[id].ended >= 0)) bad.push(`cell ${c} holds ended religion ${id}`);
  }
  return bad;
}

let sim: Simulation;
let w: World;
const problems: string[] = [];
let snapshot: ArrayBuffer;

beforeAll(async () => {
  sim = await Simulation.create({ ...defaultSettings('EARTH001', 'XS'), start: 'people' }, exec(0));
  w = sim.world;
  while (!w.peoples && w.t < 5e9) await sim.tick();
  await sim.settle();
  const s0 = w.peoples!.since;
  for (let y = 50; y <= HISTORY; y += 50) {
    await sim.advanceTo(s0 + y);
    if (problems.length < 20) problems.push(...invariants(w).map((x) => `year ${y}: ${x}`));
  }
  await sim.settle();
  snapshot = serializeWorld(w);
}, 600000);

describe('peoples: a world through 20,000 years', () => {
  it('has people, and every invariant held at every check', () => {
    expect(w.peoples).not.toBeNull();
    expect(problems).toEqual([]);
    const st = peoplesStats(w)!;
    expect(st.persons).toBeGreaterThan(1e6);
  });

  it('farming comes before settlements, and settlements before cities', () => {
    const first = (t: string) => w.events.find((e) => e.type === t)?.year ?? Infinity;
    const farm = first('first_farming');
    expect(farm).toBeLessThan(Infinity);
    expect(first('first_settlement')).toBeGreaterThanOrEqual(farm);
    expect(first('first_city')).toBeGreaterThan(farm);
    expect(first('first_city')).toBeGreaterThanOrEqual(first('first_settlement'));
  });

  it('nations form, fight and fall', () => {
    const types = new Set(w.events.map((e) => e.type));
    expect(types.has('first_state')).toBe(true);
    expect(types.has('war_declared')).toBe(true);
    expect(types.has('polity_conquered') || types.has('polity_collapsed')).toBe(true);
    const P = w.peoples!;
    expect(P.polities.filter((p, i) => i > 0 && p.ended >= 0 && p.level >= 2).length).toBeGreaterThan(0);
    expect(P.wars.length - 1).toBeGreaterThan(3);
  });

  it('names come from languages and drift over time', () => {
    const P = w.peoples!;
    // settlements founded at least 2,000 years ago: their names now differ from when founded
    const old = P.settlements.filter((s, i) => i > 0 && w.t - s.founded >= 2000);
    expect(old.length).toBeGreaterThan(5);
    let drifted = 0;
    for (const s of old) if (editDistance(nameWord(P.languages, s.name, s.founded), nameWord(P.languages, s.name, w.t)) >= 1) drifted++;
    expect(drifted / old.length).toBeGreaterThan(0.5);
    for (const s of old) expect(nameAt(P.languages, s.name, w.t)).toMatch(/^\S+$/);
    // language family trees: languages split, and daughters point at real parents
    const langs = P.languages.filter((l, i) => i > 0 && l);
    expect(langs.filter((l) => l.parent).length).toBeGreaterThan(3);
    for (const l of langs) if (l.parent) expect(P.languages[l.parent].born).toBeLessThanOrEqual(l.born);
  });

  it('every entity has a record, and the panels and layers can read the world', () => {
    const ix = peoplesIndex(w)!;
    expect(ix.polities.length).toBeGreaterThan(0);
    for (const kind of ['polity', 'settlement', 'culture', 'language', 'religion', 'war', 'plague'] as const) {
      const list = { polity: ix.polities, settlement: ix.settlements, culture: ix.cultures, language: ix.languages, religion: ix.religions, war: ix.wars, plague: ix.plagues }[kind];
      for (const row of list.slice(0, 5)) {
        const d = entityDetail(w, kind, row.id)!;
        expect(d, `${kind} ${row.id}`).not.toBeNull();
        expect(d.name.length).toBeGreaterThan(0);
      }
    }
    const lang = entityDetail(w, 'language', ix.languages[0].id)!;
    expect(lang.language!.tree.length).toBeGreaterThan(0);
    expect(lang.language!.words.length).toBeGreaterThan(5);
  });
});

/** Calls everything the UI and the layers call on a world. */
function peekAll(x: World): void {
  const ix = peoplesIndex(x);
  peoplesStats(x);
  if (ix) {
    for (const p of ix.polities.slice(0, 3)) entityDetail(x, 'polity', p.id);
    for (const l of ix.languages.slice(0, 3)) entityDetail(x, 'language', l.id);
    for (const s of ix.settlements.slice(0, 3)) entityDetail(x, 'settlement', s.id);
  }
  for (let c = 0; c < x.grid.N; c += 97) cellPeople(x, c);
  for (const id of ['polities', 'cultures', 'languages', 'religions', 'popDensity']) peopleFill(x, id, () => {});
  for (const id of ['borders', 'warFronts', 'tradeRoutes']) peopleLines(x, id);
  for (const id of ['settlements', 'battles']) peopleGlyphs(x, id);
  mapLabels(x);
  cityLightsOf(x);
}

describe('peoples: determinism', () => {
  const load = (helpers: number) => Simulation.fromWorld(deserializeWorld(snapshot.slice(0)), exec(helpers));
  it('a saved world continues exactly as the original', async () => {
    const t = w.t + 300;
    await sim.advanceTo(t);
    const b = load(0);
    await b.advanceTo(t);
    expect(b.fingerprint()).toBe(sim.fingerprint());
  }, 300000);

  it('inline and a two-worker pool agree, and peeking changes nothing', async () => {
    const t = deserializeWorld(snapshot.slice(0)).t + 200;
    const a = load(0);
    await a.advanceTo(t);
    const b = load(2);
    await b.advanceTo(t);
    expect(b.fingerprint()).toBe(a.fingerprint());
    const c = load(0);
    for (let y = c.world.t + 10; y <= t; y += 10) {
      await c.advanceTo(y);
      peekAll(c.world);
    }
    await c.advanceTo(t);
    expect(c.fingerprint()).toBe(a.fingerprint());
  }, 300000);
});

describe('peoples: seed sweep (long)', () => {
  it.runIf(LONG)('farming comes before cities in every world, and every world that gets states sees them fight', async () => {
    const seeds = ['EARTH002', 'EARTH003', 'EARTH004', 'PEOPLE01', 'PEOPLE02', 'PEOPLE03'];
    for (const seed of seeds) {
      const s = await Simulation.create({ ...defaultSettings(seed, 'XS'), start: 'people' }, exec(0));
      const x = s.world;
      while (!x.peoples && x.t < 5e9) await s.tick();
      await s.settle();
      if (!x.peoples) continue;
      const s0 = x.peoples.since;
      const bad: string[] = [];
      for (let y = 100; y <= HISTORY; y += 100) {
        await s.advanceTo(s0 + y);
        bad.push(...invariants(x));
        if (bad.length) break;
      }
      expect(bad, seed).toEqual([]);
      const first = (t: string) => x.events.find((e) => e.type === t)?.year ?? Infinity;
      if (first('first_city') < Infinity) expect(first('first_city'), seed).toBeGreaterThan(first('first_farming'));
      const wars = x.events.filter((e) => e.type === 'war_declared').length;
      const falls = x.events.filter((e) => e.type === 'polity_conquered' || e.type === 'polity_collapsed').length;
      console.log(`${seed}: farming +${Math.round(first('first_farming') - s0)}, settlement +${Math.round(first('first_settlement') - s0)}, city +${Math.round(first('first_city') - s0)}, state +${Math.round(first('first_state') - s0)}; ${wars} wars, ${falls} falls`);
      // states that have stood for 2,000 years have fought
      if (first('first_state') < x.t - 2000) expect(wars, seed).toBeGreaterThan(0);
    }
  }, 3600000);
});
