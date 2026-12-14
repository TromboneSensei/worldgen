// Exact direction → simulation triangle lookup (src/render/lattice.ts), mirrored in GLSL.
import { describe, expect, it } from 'vitest';
import { buildGrid } from '../../src/sim/grid.ts';
import { Lattice, buildLatticeTable, type Located } from '../../src/render/lattice.ts';
import { Rng } from '../../src/sim/rng.ts';

describe('lattice locate', () => {
  for (const f of [4, 12, 32, 48, 128]) {
    it(`f=${f}: every direction lies inside the triangle it is given; every cell finds itself`, () => {
      const g = buildGrid(f);
      const L = new Lattice(f, buildLatticeTable(g), g.pos);
      const out: Located = { c0: 0, c1: 0, c2: 0, w0: 0, w1: 0, w2: 0 };
      const r = new Rng(1234);
      const v = [0, 0, 0];
      let worst = 0;
      for (let i = 0; i < 4000; i++) {
        r.unitVector(v);
        L.locate(v[0], v[1], v[2], out);
        worst = Math.min(worst, out.w0, out.w1, out.w2);
        // the triangle is a real grid triangle (its cells are mutual neighbours)
        const nb = (a: number, b: number) => {
          for (let q = g.nbrStart[a]; q < g.nbrStart[a + 1]; q++) if (g.nbr[q] === b) return true;
          return false;
        };
        expect(nb(out.c0, out.c1) && nb(out.c1, out.c2) && nb(out.c0, out.c2)).toBe(true);
      }
      expect(worst).toBeGreaterThan(-1e-9);
      const step = Math.max(1, Math.floor(g.N / 3000));
      for (let c = 0; c < g.N; c += step) {
        L.locate(g.pos[c * 3], g.pos[c * 3 + 1], g.pos[c * 3 + 2], out);
        const w = out.c0 === c ? out.w0 : out.c1 === c ? out.w1 : out.c2 === c ? out.w2 : 0;
        expect(w).toBeGreaterThan(1 - 1e-9);
      }
    });
  }
});
