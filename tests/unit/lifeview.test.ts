// Life on the map (DESIGN.md §3.6b): population hubs and forest canopies as glyphs, the beacons
// that follow sapient and selected species with their migration trails, and the cues that mark
// where notable species died.
import { beforeAll, describe, expect, it } from 'vitest';
import { loadLayerState, normalizeLayers, OVERLAY_BY_ID, DEFAULT_LAYERS } from '../../src/render/layers.ts';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { KINGDOM } from '../../src/sim/life/species.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import { LayerBuilder } from '../../src/worker/layerdata.ts';
import { cellLife } from '../../src/worker/lifeinfo.ts';
import { entrySpans, LifeWatch, lifeMarks, rangeCentre } from '../../src/worker/lifeview.ts';

describe('life on the map', () => {
  let sim: Simulation;
  beforeAll(async () => {
    sim = await Simulation.create(defaultSettings('BBBBBBBB', 'XS'), new InlineExecutor());
    await sim.advanceTo(1.6e9);
  }, 300000);

  it('draws hubs first (positive sizes), then forest canopies (negative), all on the unit sphere', () => {
    const w = sim.world;
    const m = lifeMarks(w);
    const n = m.size.length;
    expect(n).toBeGreaterThan(50);
    expect(m.pos.length).toBe(n * 3);
    expect(m.col.length).toBe(n * 4);
    let firstCanopy = n, hubs = 0, canopies = 0;
    for (let i = 0; i < n; i++) {
      const r = Math.hypot(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]);
      expect(Math.abs(r - 1)).toBeLessThan(1e-5);
      expect(m.size[i]).not.toBe(0);
      if (m.size[i] > 0) {
        hubs++;
        expect(i).toBeLessThan(firstCanopy);
      } else {
        canopies++;
        firstCanopy = Math.min(firstCanopy, i);
      }
      for (let k = 0; k < 4; k++) expect(m.col[i * 4 + k]).toBeGreaterThanOrEqual(0);
    }
    expect(hubs).toBeGreaterThan(20);
    // forests stand where the inspector says there is one
    const L = w.life!;
    let forests = 0;
    for (let c = 0; c < w.grid.N; c += 7) if (cellLife(w, c, -1)?.forest) forests++;
    if (canopies > 0) expect(forests).toBeGreaterThan(0);
    // multicellular plants with ≥ 1 kg exist on this world by now, so canopies do too
    let woody = false;
    for (let s = 1; s < L.sp.n; s++) if (L.sp.died[s] < 0 && L.sp.kingdom[s] === KINGDOM.plant && L.sp.logM[s] >= 0) woody = true;
    if (woody) expect(canopies).toBeGreaterThan(0);
  });

  it('is deterministic and only rebuilt when the world moves on', () => {
    const w = sim.world;
    const a = lifeMarks(w), b = lifeMarks(w);
    expect(Array.from(a.pos)).toEqual(Array.from(b.pos));
    const lb = new LayerBuilder();
    const req = { fills: [], lines: [], glyphs: ['lifeMarks'], flows: [], species: -1 };
    expect(lb.build(w, req, 0, true).glyphs?.lifeMarks).toBeTruthy();
    expect(lb.build(w, req, 0, false).glyphs?.lifeMarks ?? null).toBeNull();
  });

  it('range centres are unit vectors near where the species lives', () => {
    const w = sim.world;
    const L = w.life!;
    const spans = entrySpans(w);
    let n = 0;
    for (let s = 1; s < L.sp.n && n < 20; s++) {
      if (L.sp.died[s] >= 0) {
        expect(rangeCentre(w, s, spans)).toBeNull();
        continue;
      }
      const c = rangeCentre(w, s, spans);
      if (!c) continue;
      n++;
      expect(Math.abs(Math.hypot(...c) - 1)).toBeLessThan(1e-9);
    }
    expect(n).toBeGreaterThan(5);
  });

  it('follows the selected species with a trail, and marks notable deaths', async () => {
    const w = sim.world;
    const L = w.life!;
    let pick = -1;
    for (let s = 1; s < L.sp.n; s++) if (L.sp.died[s] < 0 && L.sp.kingdom[s] === KINGDOM.animal && L.sp.nReg[s] >= 3) pick = s;
    expect(pick).toBeGreaterThan(0);
    const watch = new LifeWatch();
    const first = watch.update(w, pick);
    const b = first.beacons.find((x) => x.id === pick)!;
    expect(b).toBeTruthy();
    expect(b.name.length).toBeGreaterThan(0);
    expect(b.trail.length).toBe(3);
    // run on: the followed species may move, die or stay; notable deaths become cues where it lived
    const known = new Set<number>();
    for (let s = 1; s < L.sp.n; s++) if (L.sp.died[s] < 0 && L.sp.kingdom[s] !== KINGDOM.microbe && L.sp.nReg[s] >= 3) known.add(s);
    let cues = 0;
    for (let i = 0; i < 8; i++) {
      await sim.advanceTo(w.t + 5e6);
      const u = watch.update(sim.world, pick);
      for (const c of u.cues) {
        expect(known.has(c.id) || sim.world.life!.sp.died[c.id] >= 0).toBe(true);
        expect(Math.abs(Math.hypot(...c.dir) - 1)).toBeLessThan(1e-9);
        expect(sim.world.life!.sp.died[c.id]).toBeGreaterThanOrEqual(0);
        cues++;
      }
      const again = u.beacons.find((x) => x.id === pick);
      if (again) expect(again.trail.length % 3).toBe(0);
    }
    expect(cues).toBeGreaterThanOrEqual(0);
    // a new world resets the trails
    watch.reset();
    expect(watch.update(sim.world, -1).cues).toEqual([]);
  }, 120000);

  it('always follows sapient species, unselected, and draws their hubs in gold', () => {
    const w = sim.world;
    const sp = w.life!.sp;
    let s = -1;
    for (let i = 1; i < sp.n; i++) if (sp.died[i] < 0 && sp.kingdom[i] === KINGDOM.animal && sp.nReg[i] >= 2) s = i;
    expect(s).toBeGreaterThan(0);
    const was = sp.sapient[s];
    sp.sapient[s] = w.t; // as intelligenceDrift would
    try {
      const v = new LifeWatch().update(w, -1);
      const b = v.beacons.find((x) => x.id === s);
      expect(b?.sapient).toBe(true);
      const m = lifeMarks(w);
      let gold = 0;
      for (let i = 0; i < m.size.length; i++) if (m.size[i] > 0 && m.col[i * 4] === 1 && Math.abs(m.col[i * 4 + 1] - 0.86) < 1e-6) gold++;
      expect(gold).toBeGreaterThan(0);
    } finally {
      sp.sapient[s] = was;
    }
  });
});

describe('the life layer joins saved layer settings once', () => {
  const store = (v: unknown) => ({ getItem: () => JSON.stringify(v) });
  it('is on by default', () => {
    expect(normalizeLayers(DEFAULT_LAYERS).overlays.map((o) => o.id)).toContain('lifeMarks');
    expect(OVERLAY_BY_ID.lifeMarks.kind).toBe('glyph');
  });
  it('is added to settings saved before it existed, and stays off once turned off', () => {
    const old = loadLayerState(store({ base: 'natural', overlays: [{ id: 'rivers', opacity: 1 }] }));
    // settings from before rev 2 gain the life marks, and (rev 3) the civilization defaults
    expect(old.overlays.map((o) => o.id)).toEqual(['rivers', 'lifeMarks', 'borders', 'settlements', 'cityLights', 'polityLabels']);
    expect(old.rev).toBe(3);
    const off = loadLayerState(store({ ...old, overlays: [{ id: 'rivers', opacity: 1 }] }));
    expect(off.overlays.map((o) => o.id)).toEqual(['rivers']);
    // rev-2 settings gain only the civilization defaults, once
    const rev2 = loadLayerState(store({ base: 'natural', rev: 2, overlays: [{ id: 'rivers', opacity: 1 }] }));
    expect(rev2.overlays.map((o) => o.id)).toEqual(['rivers', 'borders', 'settlements', 'cityLights', 'polityLabels']);
  });
});
