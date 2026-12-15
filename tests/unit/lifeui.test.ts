// Life in the UI (DESIGN.md §3.6, §5.5, §6): the species browser's filters and sorts, the life
// layers' colorizers and outline, their inspector rows, the species record and the place summary.
import { beforeAll, describe, expect, it } from 'vitest';
import { thisLayerSections } from '../../src/app/layerinfo.ts';
import { DEFAULT_FILTER, filterSpecies, popShort, popText } from '../../src/app/species.ts';
import { activeLayers, layerCaps, layerRequest, normalizeLayers, OVERLAY_BY_ID } from '../../src/render/layers.ts';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { getRegionGrid } from '../../src/sim/life/regions.ts';
import { KINGDOM, REALM, TROPH } from '../../src/sim/life/species.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import { cellInfo } from '../../src/worker/frame.ts';
import { LayerBuilder } from '../../src/worker/layerdata.ts';
import { cellLife, domesticFlags, speciesDetail, speciesRows } from '../../src/worker/lifeinfo.ts';
import type { CellInfo, SpeciesRow } from '../../src/worker/protocol.ts';

const row = (o: Partial<SpeciesRow>): SpeciesRow => ({
  id: 1, name: 'Aa bb', kingdom: 0, realm: 0, troph: 0, logM: -12, pop: 1e9, popPeak: 1e9, born: 0, died: -1, intel: 0, regions: 10, trend: 0, ...o,
});

describe('species browser', () => {
  const rows: SpeciesRow[] = [
    row({ id: 1, name: 'Mata primus', pop: 1e20, born: 100e6, regions: 300 }),
    row({ id: 2, name: 'Bestia magna', kingdom: KINGDOM.animal, realm: REALM.land, troph: TROPH.herbivore, logM: 2.5, pop: 1e6, born: 900e6, intel: 0.3 }),
    row({ id: 3, name: 'Bestia parva', kingdom: KINGDOM.animal, realm: REALM.land, troph: TROPH.carnivore, logM: 0.5, pop: 2e5, born: 950e6, intel: 0.75 }),
    row({ id: 4, name: 'Herba viridis', kingdom: KINGDOM.plant, realm: REALM.land, logM: -1, pop: 1e13, born: 800e6 }),
    row({ id: 5, name: 'Mata mortua', pop: 0, popPeak: 1e15, born: 120e6, died: 400e6 }),
  ];
  const ids = (f: Partial<typeof DEFAULT_FILTER>) => filterSpecies(rows, { ...DEFAULT_FILTER, ...f }, 1e9).map((r) => r.id);
  it('shows the living by default, largest population first', () => {
    expect(ids({})).toEqual([1, 4, 2, 3]);
    expect(ids({ desc: false })).toEqual([3, 2, 4, 1]);
  });
  it('filters by status, kingdom, realm, trophic level and name', () => {
    expect(ids({ status: 'extinct' })).toEqual([5]);
    expect(ids({ status: 'all' })).toContain(5);
    expect(ids({ kingdom: KINGDOM.animal })).toEqual([2, 3]);
    expect(ids({ realm: REALM.marine })).toEqual([1]);
    expect(ids({ troph: TROPH.carnivore })).toEqual([3]);
    expect(ids({ text: 'bestia' })).toEqual([2, 3]);
  });
  it('filters by body mass, age, intelligence and population', () => {
    expect(ids({ mass: 'large' })).toEqual([2]);
    expect(ids({ mass: 'micro' })).toEqual([1]);
    expect(ids({ age: 'young' })).toEqual([3]);
    expect(ids({ age: 'old' })).toEqual([1]);
    expect(ids({ intelligence: 'nearSapient' })).toEqual([3]);
    expect(ids({ intelligence: 'clever' })).toEqual([2, 3]);
    expect(ids({ population: 'rare' })).toEqual([3]);
    expect(ids({ population: 'abundant' })).toEqual([1, 4]);
  });
  it('sorts by body mass, age, newest, intelligence, range and name', () => {
    expect(ids({ sort: 'mass' })).toEqual([2, 3, 4, 1]);
    expect(ids({ sort: 'age' })).toEqual([1, 4, 2, 3]);
    expect(ids({ sort: 'newest' })).toEqual([3, 2, 4, 1]);
    expect(ids({ sort: 'intelligence' })[0]).toBe(3);
    expect(ids({ sort: 'range' })[0]).toBe(1);
    expect(ids({ sort: 'name' })).toEqual([2, 3, 4, 1]);
    // extinct species sort by their peak
    expect(filterSpecies(rows, { ...DEFAULT_FILTER, status: 'all' }, 1e9).map((r) => r.id)).toEqual([1, 5, 4, 2, 3]);
  });
  it('words populations', () => {
    expect(popText(3.4e9)).toBe('3.4 billion');
    expect(popText(2.2e22)).toBe('2.2 × 10²²');
    expect(popShort(5200)).toBe('5.2 k');
    expect(popText(5.8e14)).toBe('580 trillion');
    expect(popText(5.84e7)).toBe('58 million');
    expect(popShort(1.234e11)).toBe('120 B');
    expect(popShort(1e20)).toBe('10²⁰');
  });
});

describe('life layers in the registry', () => {
  it('registers the life layers in the Life group with legends', () => {
    for (const id of ['richness', 'vegetation', 'foodChain', 'speciesRange', 'speciesEdge']) {
      const d = OVERLAY_BY_ID[id];
      expect(d, id).toBeTruthy();
      expect(d.group).toBe('Life');
      expect(d.legend).toBeTruthy();
    }
  });
  it('asks the worker for the selected species only when a range layer is on', () => {
    const caps = layerCaps('desktop-high');
    const off = layerRequest(activeLayers(normalizeLayers({ base: 'natural', overlays: [{ id: 'richness', opacity: 1 }] }), caps), 7);
    expect(off.species).toBe(-1);
    const on = layerRequest(activeLayers(normalizeLayers({ base: 'natural', overlays: [{ id: 'speciesRange', opacity: 1 }] }), caps), 7);
    expect(on.species).toBe(7);
    expect(on.fills).toEqual(['speciesRange']);
    const edge = layerRequest(activeLayers(normalizeLayers({ base: 'natural', overlays: [{ id: 'speciesEdge', opacity: 1 }] }), caps), 7);
    expect(edge.lines).toEqual(['speciesEdge']);
    expect(edge.species).toBe(7);
  });
});

describe('life views of a living world', () => {
  let sim: Simulation;
  beforeAll(async () => {
    sim = await Simulation.create(defaultSettings('SAVELOAD', 'XS'), new InlineExecutor());
    await sim.advanceTo(500e6);
  }, 120000);

  it('the colorizers draw richness, the food chain and a species range; the outline encloses it', () => {
    const w = sim.world;
    const N = w.grid.N;
    const lb = new LayerBuilder();
    const top = speciesRows(w).filter((r) => r.died < 0).sort((a, b) => b.regions - a.regions)[0];
    const p = lb.build(w, { fills: ['richness', 'foodChain', 'speciesRange', 'vegetation'], lines: ['speciesEdge'], glyphs: [], flows: [], species: top.id }, 0, true);
    const painted = (a: Uint8Array) => {
      let n = 0;
      for (let c = 0; c < N; c++) if (a[c * 4 + 3] > 0) n++;
      return n;
    };
    expect(painted(p.fills.richness)).toBeGreaterThan(N * 0.3);
    expect(painted(p.fills.foodChain)).toBeGreaterThan(N * 0.3);
    const range = painted(p.fills.speciesRange);
    expect(range).toBeGreaterThan(0);
    expect(p.lines.speciesEdge.pos.length).toBeGreaterThan(0);
    // vegetation is only drawn where land plants grow
    const veg = painted(p.fills.vegetation);
    if (!w.reached.firstLandPlants) expect(veg).toBe(0);
    // no species selected: an empty range
    const none = lb.build(w, { fills: ['speciesRange'], lines: ['speciesEdge'], glyphs: [], flows: [], species: -1 }, 0, true);
    expect(painted(none.fills.speciesRange)).toBe(0);
    expect(none.lines.speciesEdge.pos.length).toBe(0);
  });

  it('a species record has ancestry back to the first life, traits, history and its range', () => {
    const w = sim.world;
    const L = w.life!;
    const s = L.sp.n - 1;
    const d = speciesDetail(w, s)!;
    expect(d.name).toBe(L.sp.names[s]);
    if (s > 1) {
      expect(d.ancestry[0].id).toBe(1);
      expect(d.parent!.id).toBe(L.sp.parent[s]);
    }
    expect(d.traits.find(([k]) => k === 'Body mass')).toBeTruthy();
    expect(d.originText.length).toBeGreaterThan(5);
    expect(d.history.length).toBeGreaterThan(0);
    expect(Array.isArray(d.domestic)).toBe(true);
    const first = speciesDetail(w, 1)!;
    expect(first.ancestry).toEqual([]);
    expect(first.children.length).toBeGreaterThan(0);
    expect(speciesDetail(w, 0)).toBeNull();
    expect(speciesDetail(w, L.sp.n)).toBeNull();
  });

  it('flags what a species could be to a people', () => {
    const L = sim.world.life!;
    const sp = L.sp;
    // borrow a row and dress it as a land grazer
    const s = 1;
    const save = { k: sp.kingdom[s], r: sp.realm[s], t: sp.troph[s], m: sp.logM[s], d: sp.domest[s], so: sp.social[s] };
    sp.kingdom[s] = KINGDOM.animal; sp.realm[s] = REALM.land; sp.troph[s] = TROPH.herbivore; sp.logM[s] = 2.6; sp.domest[s] = 0.7; sp.social[s] = 0.7;
    const f = domesticFlags(L, s);
    expect(f.some((x) => /Herd/.test(x))).toBe(true);
    expect(f.some((x) => /ride/.test(x))).toBe(true);
    sp.kingdom[s] = save.k; sp.realm[s] = save.r; sp.troph[s] = save.t; sp.logM[s] = save.m; sp.domest[s] = save.d; sp.social[s] = save.so;
  });

  it('the inspector knows what lives in a place, and its life rows follow the layers', () => {
    const w = sim.world;
    const rg = getRegionGrid(w.grid.f);
    let c = 0;
    while (c < w.grid.N && !(w.oceansExist && w.f.elev[c] < w.seaLevel)) c++;
    const life = cellLife(w, c, 1)!;
    expect(life.richness).toBeGreaterThan(0);
    expect(life.species.length).toBeGreaterThan(0);
    expect(life.selectedDensity).toBeGreaterThanOrEqual(0);
    void rg;
    const info: CellInfo = cellInfo(w, c, undefined, 1);
    expect(info.life).toBeTruthy();
    const L = normalizeLayers({ base: 'elevation', overlays: ['richness', 'vegetation', 'foodChain', 'speciesRange', 'speciesEdge'].map((id) => ({ id, opacity: 1 })) });
    const rows = thisLayerSections(info, L).flatMap((x) => x.rows.map(([k]) => k));
    expect(rows).toContain('Species here');
    expect(rows).toContain('Top of the food chain');
    expect(rows).toContain('Selected species here');
  });
});
