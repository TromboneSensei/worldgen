import { describe, expect, it } from 'vitest';
import { buildGrid } from '../../src/sim/grid.ts';
import { Lattice, buildLatticeTable } from '../../src/render/lattice.ts';
import { TerrainSampler, noised, terrainParams } from '../../src/render/terrain.ts';
import { Rng } from '../../src/sim/rng.ts';

function world(f: number) {
  const g = buildGrid(f);
  const r = new Rng(99);
  const texA = new Float32Array(g.N * 4);
  const texB = new Float32Array(g.N * 4);
  for (let c = 0; c < g.N; c++) {
    // smooth continents plus noise
    const z = g.pos[c * 3 + 2], x = g.pos[c * 3];
    texA[c * 4] = 3000 * Math.sin(3 * x + 2 * z) + 1500 * (r.float() - 0.5) - 500;
    texB[c * 4 + 3] = r.float();
  }
  const s = new TerrainSampler(new Lattice(f, buildLatticeTable(g), g.pos), terrainParams(f));
  s.texA = texA;
  s.texB = texB;
  s.sea = 0;
  s.exag = 10;
  s.fade = 1;
  return { g, s, texA, r };
}

describe('terrain height function', () => {
  it('noise derivatives match finite differences', () => {
    const out = new Float64Array(4), a = new Float64Array(4), b = new Float64Array(4);
    const r = new Rng(5);
    for (let i = 0; i < 200; i++) {
      const x = r.float() * 20 - 10, y = r.float() * 20 - 10, z = r.float() * 20 - 10;
      noised(x, y, z, out);
      const e = 1e-6;
      for (let k = 0; k < 3; k++) {
        noised(x + (k === 0 ? e : 0), y + (k === 1 ? e : 0), z + (k === 2 ? e : 0), a);
        noised(x - (k === 0 ? e : 0), y - (k === 1 ? e : 0), z - (k === 2 ? e : 0), b);
        expect(Math.abs((a[0] - b[0]) / (2 * e) - out[1 + k])).toBeLessThan(1e-4);
      }
    }
  });

  it('relief keeps land and sea exactly where the interpolated fields put them', () => {
    const { s, texA, r } = world(12);
    for (let i = 0; i < 3000; i++) {
      const z = r.float() * 2 - 1, a = r.float() * 2 * Math.PI, q = Math.sqrt(1 - z * z);
      const smp = s.sample(q * Math.cos(a), q * Math.sin(a), z);
      const L = smp.loc;
      const interp = L.w0 * texA[L.c0 * 4] + L.w1 * texA[L.c1 * 4] + L.w2 * texA[L.c2 * 4];
      expect(Math.sign(smp.h - s.sea)).toBe(Math.sign(interp - s.sea));
      expect(smp.shown).toBeGreaterThanOrEqual(0);
    }
  });

  it('a ray hits the displayed surface, and the picked cell is land exactly where land is drawn', () => {
    const { s, texA, r } = world(16);
    let land = 0, sea = 0;
    for (let i = 0; i < 400; i++) {
      // rays from a camera at 1.3 radii toward random points of the near side
      const o = [0, 0, 1.3];
      const z = 0.85 + 0.15 * r.float(), a = r.float() * 2 * Math.PI, q = Math.sqrt(1 - z * z);
      const target = [q * Math.cos(a), q * Math.sin(a), z];
      const d = [target[0] - o[0], target[1] - o[1], target[2] - o[2]];
      const l = Math.hypot(d[0], d[1], d[2]);
      const t = s.intersect(o[0], o[1], o[2], d[0] / l, d[1] / l, d[2] / l, s.maxRadius(5000));
      expect(t).toBeGreaterThan(0);
      const p = [o[0] + (d[0] / l) * t, o[1] + (d[1] / l) * t, o[2] + (d[2] / l) * t];
      const pl = Math.hypot(p[0], p[1], p[2]);
      expect(Math.abs(pl - s.radius(p[0] / pl, p[1] / pl, p[2] / pl))).toBeLessThan(1e-7);
      const cell = s.pickCell(p[0] / pl, p[1] / pl, p[2] / pl, true);
      const drawnLand = s.sample(p[0] / pl, p[1] / pl, p[2] / pl).h >= s.sea;
      expect(texA[cell * 4] >= s.sea).toBe(drawnLand);
      if (drawnLand) land++;
      else sea++;
    }
    expect(land).toBeGreaterThan(20);
    expect(sea).toBeGreaterThan(20);
  });
});
