import { describe, expect, it } from 'vitest';
import { buildGrid, cellCount, locate, locateTriangle, subdivisionSteps } from '../../src/sim/grid.ts';
import { Rng } from '../../src/sim/rng.ts';

describe('geodesic grid', () => {
  for (const f of [4, 12, 32]) {
    it(`f=${f} has the right topology and geometry`, () => {
      const g = buildGrid(f);
      expect(g.N).toBe(cellCount(f));
      expect(g.T).toBe(20 * f * f);
      let pent = 0;
      let edges = 0;
      for (let v = 0; v < g.N; v++) {
        const deg = g.nbrStart[v + 1] - g.nbrStart[v];
        expect(deg === 5 || deg === 6).toBe(true);
        if (deg === 5) pent++;
        edges += deg;
        // neighbour symmetry
        for (let q = g.nbrStart[v]; q < g.nbrStart[v + 1]; q++) {
          const u = g.nbr[q];
          let back = false;
          for (let r = g.nbrStart[u]; r < g.nbrStart[u + 1]; r++) if (g.nbr[r] === v) back = true;
          expect(back).toBe(true);
        }
      }
      expect(pent).toBe(12);
      expect(g.N - edges / 2 + g.T).toBe(2); // Euler characteristic
      let area = 0;
      for (let v = 0; v < g.N; v++) area += g.area[v];
      expect(area).toBeCloseTo(4 * Math.PI, 9);
    });
  }
  it('rings are counter-clockwise seen from outside', () => {
    const g = buildGrid(8);
    for (let v = 0; v < g.N; v++) {
      const s = g.nbrStart[v];
      const a = g.nbr[s], b = g.nbr[s + 1];
      const P = g.pos;
      const ax = P[a * 3] - P[v * 3], ay = P[a * 3 + 1] - P[v * 3 + 1], az = P[a * 3 + 2] - P[v * 3 + 2];
      const bx = P[b * 3] - P[v * 3], by = P[b * 3 + 1] - P[v * 3 + 1], bz = P[b * 3 + 2] - P[v * 3 + 2];
      const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
      expect(cx * P[v * 3] + cy * P[v * 3 + 1] + cz * P[v * 3 + 2]).toBeGreaterThan(0);
    }
  });
  it('locate finds the true nearest cell and barycentrics are valid', () => {
    const g = buildGrid(32);
    const r = new Rng(9);
    const p = [0, 0, 0];
    const w = [0, 0, 0];
    for (let i = 0; i < 400; i++) {
      r.unitVector(p);
      const c = locate(g, p[0], p[1], p[2]);
      let best = -2, bi = -1;
      for (let v = 0; v < g.N; v++) {
        const d = p[0] * g.pos[v * 3] + p[1] * g.pos[v * 3 + 1] + p[2] * g.pos[v * 3 + 2];
        if (d > best) { best = d; bi = v; }
      }
      expect(c).toBe(bi);
      locateTriangle(g, p[0], p[1], p[2], w);
      expect(Math.min(w[0], w[1], w[2])).toBeGreaterThan(-1e-9);
      expect(w[0] + w[1] + w[2]).toBeCloseTo(1, 12);
    }
  });
  it('is deterministic and rejects unsupported frequencies', () => {
    const a = buildGrid(12), b = buildGrid(12);
    expect(Buffer.from(a.pos.buffer).equals(Buffer.from(b.pos.buffer))).toBe(true);
    expect(Buffer.from(a.nbr.buffer).equals(Buffer.from(b.nbr.buffer))).toBe(true);
    expect(subdivisionSteps(96)).toEqual([3, 2, 2, 2, 2, 2]);
    expect(() => subdivisionSteps(5)).toThrow();
  });
});
