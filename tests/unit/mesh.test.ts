import { describe, expect, it } from 'vitest';
import { buildGrid } from '../../src/sim/grid.ts';
import { CHUNKS, buildRenderMesh, decodeVertex } from '../../src/render/meshBuild.ts';

function vertexPos(g: ReturnType<typeof buildGrid>, k: number, code: number): number[] {
  const [t, i, j] = decodeVertex(code);
  const w = [(k - i - j) / k, i / k, j / k];
  const p = [0, 0, 0];
  for (let q = 0; q < 3; q++) {
    const c = g.tri[t * 3 + q];
    for (let d = 0; d < 3; d++) p[d] += w[q] * g.pos[c * 3 + d];
  }
  const l = Math.hypot(p[0], p[1], p[2]);
  return p.map((x) => x / l);
}

describe('render mesh', () => {
  for (const [f, k] of [[4, 3], [8, 4], [12, 1], [12, 2]] as const) {
    it(`f=${f} k=${k}: shared vertices, full coverage, consistent lattice`, () => {
      const g = buildGrid(f);
      const m = buildRenderMesh(g, k);
      expect(m.vertexCount).toBe(g.N + ((3 * g.T) / 2) * (k - 1) + (g.T * (k - 1) * (k - 2)) / 2);
      expect(m.index.length).toBe(g.T * k * k * 3);
      expect(m.chunkStart[CHUNKS]).toBe(m.index.length);
      const used = new Uint8Array(m.vertexCount);
      for (const v of m.index) {
        expect(v).toBeLessThan(m.vertexCount);
        used[v] = 1;
      }
      expect(used.every((u) => u === 1)).toBe(true);
      // corners decode to their own cell
      for (let c = 0; c < g.N; c++) {
        const p = vertexPos(g, k, m.codes[c]);
        expect(Math.abs(p[0] - g.pos[c * 3]) + Math.abs(p[1] - g.pos[c * 3 + 1]) + Math.abs(p[2] - g.pos[c * 3 + 2])).toBeLessThan(1e-12);
      }
      // all small triangles face outward and have positive area (no folded or degenerate triangles)
      let total = 0;
      for (let q = 0; q < m.index.length; q += 3) {
        const a = vertexPos(g, k, m.codes[m.index[q]]);
        const b = vertexPos(g, k, m.codes[m.index[q + 1]]);
        const c = vertexPos(g, k, m.codes[m.index[q + 2]]);
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const out = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
        expect(out).toBeGreaterThan(0);
        total += Math.hypot(n[0], n[1], n[2]) / 2;
      }
      expect(total).toBeGreaterThan(4 * Math.PI * 0.9);
      expect(total).toBeLessThan(4 * Math.PI);
    });
  }
});
