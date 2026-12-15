// The worker-built layer data (DESIGN.md §5.5) on a real generated world: fills, boundary and
// isotherm lines, plate arrows, volcanoes, seismic hazard and the ocean currents.
import { beforeAll, describe, expect, it } from 'vitest';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import type { World } from '../../src/sim/world.ts';
import { LayerBuilder, dualOf, layerTransferables, zoneName } from '../../src/worker/layerdata.ts';
import { TEX_WIDTH, texHeight } from '../../src/worker/protocol.ts';
import { ZONE_NAMES } from '../../src/render/palette.ts';

let w: World;
const lb = new LayerBuilder();
const ALL = {
  fills: ['crust', 'plateTint', 'biomeFill', 'zonesFill', 'tempFill', 'rainFill', 'clouds', 'lakes', 'seismic'],
  lines: ['boundaries', 'isotherms'],
  glyphs: ['plateArrows', 'volcanoes'],
  flows: ['currents'],
};

beforeAll(async () => {
  const sim = await Simulation.create(defaultSettings('TESTWRLD', 'XS'), new InlineExecutor());
  await sim.advanceTo(600e6);
  w = sim.world;
}, 120_000);

describe('layer data on a generated world', () => {
  it('builds every requested layer with the right sizes and no NaN', () => {
    const p = lb.build(w, ALL, 0, true);
    const N = w.grid.N;
    for (const id of ALL.fills) {
      const a = p.fills[id];
      expect(a, id).toBeTruthy();
      expect(a.length).toBe(TEX_WIDTH * texHeight(N) * 4);
    }
    for (const id of ALL.lines) {
      const l = p.lines[id];
      expect(l.pos.length % 6).toBe(0);
      expect(l.col.length).toBe((l.pos.length / 3) * 4);
      for (const v of l.pos) expect(Number.isFinite(v)).toBe(true);
    }
    for (const id of ALL.glyphs) {
      const gs = p.glyphs[id];
      const n = gs.size.length;
      expect(n).toBeGreaterThan(0);
      expect(gs.pos.length).toBe(n * 3);
      expect(gs.tan.length).toBe(n * 3);
      expect(gs.col.length).toBe(n * 4);
    }
    expect(p.currents!.length).toBe(N * 2);
  });

  it('colours every cell opaquely for the full fills and leaves land-only or sparse fills partly clear', () => {
    const p = lb.build(w, ALL, 0, true);
    const N = w.grid.N;
    const alphaAt = (id: string, c: number) => p.fills[id][c * 4 + 3];
    for (const id of ['crust', 'plateTint', 'biomeFill', 'zonesFill', 'tempFill']) for (let c = 0; c < N; c += 7) expect(alphaAt(id, c), id).toBe(255);
    let lakes = 0, clear = 0;
    for (let c = 0; c < N; c++) {
      if (alphaAt('lakes', c) > 0) lakes++;
      else clear++;
    }
    expect(clear).toBeGreaterThan(lakes);
  });

  it('dual edges: one per neighbour pair, ends are triangle centres around the pair', () => {
    const g = w.grid;
    const d = dualOf(g);
    let pairs = 0;
    for (let c = 0; c < g.N; c++) for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) if (g.nbr[q] > c) pairs++;
    expect(d.ea.length).toBe(pairs);
    for (let k = 0; k < d.ea.length; k += 11) {
      const a = d.ea[k], b = d.eb[k];
      for (const t of [d.t1[k], d.t2[k]]) {
        const tris = [g.tri[t * 3], g.tri[t * 3 + 1], g.tri[t * 3 + 2]];
        expect(tris).toContain(a);
        expect(tris).toContain(b);
      }
      expect(d.t1[k]).not.toBe(d.t2[k]);
    }
    expect(dualOf(g)).toBe(d); // cached
  });

  it('boundary segments run only between different plates, as unit-length points', () => {
    const g = w.grid;
    const p = lb.build(w, { fills: [], lines: ['boundaries'], glyphs: [], flows: [] }, 0, true);
    const l = p.lines.boundaries;
    expect(l.pos.length / 6).toBeGreaterThan(50);
    for (let i = 0; i < l.pos.length; i += 3) expect(Math.hypot(l.pos[i], l.pos[i + 1], l.pos[i + 2])).toBeCloseTo(1, 4);
    // every plate-boundary dual edge is drawn: count them
    const d = dualOf(g);
    let expected = 0;
    for (let k = 0; k < d.ea.length; k++) if (w.f.plate[d.ea[k]] !== w.f.plate[d.eb[k]]) expected++;
    expect(l.pos.length / 6).toBe(expected);
  });

  it('isotherm points sit where the interpolated temperature crosses the level', () => {
    const g = w.grid;
    const p = lb.build(w, { fills: [], lines: ['isotherms'], glyphs: [], flows: [] }, 0, true);
    const l = p.lines.isotherms;
    const levels: Record<string, number> = { '0.55,0.8,1': 0, '0.95,0.85,0.4': 10, '0.95,0.5,0.2': 18 };
    expect(l.pos.length).toBeGreaterThan(0);
    const T = w.f.tempMean;
    let checked = 0;
    for (let s = 0; s < l.pos.length / 3; s += 37) {
      const key = [l.col[s * 4], l.col[s * 4 + 1], l.col[s * 4 + 2]].map((x) => +x.toFixed(2)).join(',');
      const level = levels[key];
      expect(level, key).not.toBeUndefined();
      const x = l.pos[s * 3], y = l.pos[s * 3 + 1], z = l.pos[s * 3 + 2];
      // temperature of the nearest cells brackets the level within a cell spacing's worth of gradient
      let best = 0, bd = -2;
      for (let c = 0; c < g.N; c++) {
        const dd = g.pos[c * 3] * x + g.pos[c * 3 + 1] * y + g.pos[c * 3 + 2] * z;
        if (dd > bd) { bd = dd; best = c; }
      }
      let lo = T[best], hi = T[best];
      for (let q = g.nbrStart[best]; q < g.nbrStart[best + 1]; q++) { lo = Math.min(lo, T[g.nbr[q]]); hi = Math.max(hi, T[g.nbr[q]]); }
      expect(lo - 1e-3).toBeLessThanOrEqual(level + 1e-3);
      expect(hi + 1e-3).toBeGreaterThanOrEqual(level - 1e-3);
      checked++;
    }
    expect(checked).toBeGreaterThan(3);
  });

  it('seismic hazard is 0..1 and highest on convergent boundaries', () => {
    const h = lb.seismic(w);
    let max = 0;
    for (const v of h) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      max = Math.max(max, v);
    }
    expect(max).toBeGreaterThan(0.9);
    // the interior of a quiet plate sits well below the boundaries
    let quiet = 0;
    for (const v of h) if (v < 0.05) quiet++;
    expect(quiet).toBeGreaterThan(w.grid.N * 0.1);
  });

  it('plate info: shares sum to 1, speeds are plausible, colours are valid', () => {
    const p = lb.build(w, { fills: ['plateTint'], lines: ['boundaries'], glyphs: ['plateArrows'], flows: [] }, 0, true);
    const info = p.plates!;
    expect(info.length).toBeGreaterThan(3);
    expect(info.reduce((s, x) => s + x.areaShare, 0)).toBeCloseTo(1, 2);
    for (const pl of info) {
      expect(pl.speedCmYr).toBeGreaterThanOrEqual(0);
      expect(pl.speedCmYr).toBeLessThan(25);
      expect(pl.colorIndex).toBeGreaterThanOrEqual(0);
      expect(pl.colorIndex).toBeLessThan(6);
    }
    for (let i = 1; i < info.length; i++) expect(info[i].areaShare).toBeLessThanOrEqual(info[i - 1].areaShare);
  });

  it('plate arrows: unit positions, tangents perpendicular and unit, sizes bounded', () => {
    const p = lb.build(w, { fills: [], lines: [], glyphs: ['plateArrows', 'volcanoes'], flows: [] }, 0, true);
    for (const id of ['plateArrows', 'volcanoes']) {
      const gs = p.glyphs[id];
      for (let i = 0; i < gs.size.length; i++) {
        const x = gs.pos[i * 3], y = gs.pos[i * 3 + 1], z = gs.pos[i * 3 + 2];
        const tx = gs.tan[i * 3], ty = gs.tan[i * 3 + 1], tz = gs.tan[i * 3 + 2];
        expect(Math.hypot(x, y, z)).toBeCloseTo(1, 4);
        expect(Math.hypot(tx, ty, tz)).toBeCloseTo(1, 3);
        expect(Math.abs(x * tx + y * ty + z * tz)).toBeLessThan(1e-3);
        expect(gs.size[i]).toBeGreaterThan(0);
        expect(gs.size[i]).toBeLessThanOrEqual(0.1);
      }
    }
    expect(p.glyphs.volcanoes.size.length).toBeLessThanOrEqual(400);
  });

  it('volcanoes are local maxima of volcanism, strongest first', () => {
    const p = lb.build(w, { fills: [], lines: [], glyphs: ['volcanoes'], flows: [] }, 0, true);
    const gs = p.glyphs.volcanoes;
    const g = w.grid, V = w.f.volcanism;
    const at = (i: number) => {
      const x = gs.pos[i * 3], y = gs.pos[i * 3 + 1], z = gs.pos[i * 3 + 2];
      let best = 0, bd = -2;
      for (let c = 0; c < g.N; c++) {
        const dd = g.pos[c * 3] * x + g.pos[c * 3 + 1] * y + g.pos[c * 3 + 2] * z;
        if (dd > bd) { bd = dd; best = c; }
      }
      return best;
    };
    let prev = Infinity;
    for (let i = 0; i < gs.size.length; i++) {
      const c = at(i);
      expect(V[c]).toBeGreaterThanOrEqual(0.45);
      expect(V[c]).toBeLessThanOrEqual(prev + 1e-6);
      prev = V[c];
      for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) expect(V[g.nbr[q]]).toBeLessThanOrEqual(V[c]);
    }
  });

  it('currents: finite, sea only, deterministic, and throttled between solves', () => {
    const N = w.grid.N;
    const a = new LayerBuilder();
    const req = { fills: [], lines: [], glyphs: [], flows: ['currents'] };
    const p1 = a.build(w, req, 0, true);
    const u = p1.currents!;
    const E = w.shown?.elev ?? w.f.elev;
    const L = w.shown ? w.shown.seaLevel : w.seaLevel;
    let moving = 0, maxSp = 0;
    for (let c = 0; c < N; c++) {
      expect(Number.isFinite(u[c * 2])).toBe(true);
      expect(Number.isFinite(u[c * 2 + 1])).toBe(true);
      const sp = Math.hypot(u[c * 2], u[c * 2 + 1]);
      if (E[c] >= L) expect(sp).toBe(0);
      else if (sp > 0.01) moving++;
      maxSp = Math.max(maxSp, sp);
    }
    expect(moving).toBeGreaterThan(N * 0.1);
    expect(maxSp).toBeLessThan(3);
    // same world, cold start: the same field
    const b = new LayerBuilder().build(w, req, 0, true).currents!;
    expect(Array.from(b.slice(0, 400))).toEqual(Array.from(u.slice(0, 400)));
    // within 2 s and the same tick: the cached field comes back (no re-solve)
    const cur = a.currentAt(1234);
    const p2 = a.build(w, req, 500, false);
    expect(Array.from(p2.currents!.slice(0, 400))).toEqual(Array.from(u.slice(0, 400)));
    expect(a.currentAt(1234)).toEqual(cur);
  });

  it('payload buffers are transferable and distinct from the builder\'s cache', () => {
    const b = new LayerBuilder();
    const p = b.build(w, { ...ALL, fills: ['crust'] }, 0, true);
    const tr = layerTransferables(p);
    expect(tr.length).toBeGreaterThan(5);
    expect(new Set(tr).size).toBe(tr.length);
    const before = b.currentAt(5000);
    // detaching the payload copy must not touch the cache
    structuredClone(p, { transfer: tr });
    expect(b.currentAt(5000)).toEqual(before);
  });

  it('zone names cover every zone id', () => {
    for (let i = 0; i < ZONE_NAMES.length; i++) expect(zoneName(i)).toBe(ZONE_NAMES[i]);
  });
});
