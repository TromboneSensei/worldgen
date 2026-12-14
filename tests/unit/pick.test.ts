// Render/pick agreement on generated worlds (research regression, DESIGN.md §5.1): wherever a ray
// from the camera meets the displayed surface, the cell the inspector picks is land exactly where
// land is drawn, at true scale, at 10× and 50× height exaggeration, and with the sea drained.
import { beforeAll, describe, expect, it } from 'vitest';
import { Lattice, buildLatticeTable } from '../../src/render/lattice.ts';
import { TerrainSampler, terrainParams } from '../../src/render/terrain.ts';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { Rng } from '../../src/sim/rng.ts';
import { defaultSettings, type Sliders } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import { buildFrame } from '../../src/worker/frame.ts';

const WORLDS: [string, Partial<Sliders>][] = [
  ['almost all land', { ocean: 1 }],
  ['90 degree tilt', { tilt: 30 }],
  ['very high gravity', { gravity: 15 }],
  ['tiny, fast-spinning', { planetSize: 0, dayLength: 0 }],
  ['huge, slow-spinning', { planetSize: 15, dayLength: 15 }],
];
const POINTS_PER_WORLD = 2000; // 10,000 across the five worlds, for each view setting

const samplers: { name: string; s: TerrainSampler; elev: Float32Array }[] = [];
beforeAll(async () => {
  for (const [name, over] of WORLDS) {
    const sim = await Simulation.create({ ...defaultSettings('PICKWRLD', 'T'), ...over }, new InlineExecutor());
    await sim.advanceTo(400e6);
    await sim.settle();
    const w = sim.world;
    const fr = buildFrame(w, { tickMs: 0, yearsPerSecond: 0 });
    const s = new TerrainSampler(new Lattice(w.grid.f, buildLatticeTable(w.grid), w.grid.pos), terrainParams(w.grid.f));
    s.texA = fr.texA;
    s.texB = fr.texB;
    s.sea = w.seaLevel;
    s.radiusM = w.params.radiusKm * 1000;
    s.fade = 1;
    samplers.push({ name, s, elev: w.f.elev });
  }
}, 120000);

describe('render and pick agree on stress worlds', () => {
  for (const [exag, drained] of [[1, false], [10, false], [50, false], [10, true]] as const) {
    it(`×${exag}${drained ? ', sea drained' : ''}: 10,000 rays`, () => {
      const rng = new Rng(4242 + exag + (drained ? 1 : 0));
      let land = 0, sea = 0;
      for (const { name, s } of samplers) {
        s.exag = exag;
        s.oceans = !drained;
        let maxE = 0;
        for (let c = 0; c < s.texA!.length / 4; c++) maxE = Math.max(maxE, s.texA![c * 4]);
        const rMax = s.maxRadius(maxE) + 1e-6;
        for (let i = 0; i < POINTS_PER_WORLD; i++) {
          // a camera anywhere from just above the highest displayed peak (the camera never goes
          // below ground) to far away, looking at a random point of its near side
          const cam = [0, 0, 0];
          rng.unitVector(cam);
          const dist = rMax + 0.002 + 2 * rng.float() * rng.float();
          const o = [cam[0] * dist, cam[1] * dist, cam[2] * dist];
          const t3 = [0, 0, 0];
          rng.unitVector(t3);
          if (t3[0] * cam[0] + t3[1] * cam[1] + t3[2] * cam[2] < 0.3) {
            t3[0] = cam[0] * 0.8 + t3[0] * 0.2;
            t3[1] = cam[1] * 0.8 + t3[1] * 0.2;
            t3[2] = cam[2] * 0.8 + t3[2] * 0.2;
          }
          const d = [t3[0] - o[0], t3[1] - o[1], t3[2] - o[2]];
          const l = Math.hypot(d[0], d[1], d[2]);
          const t = s.intersect(o[0], o[1], o[2], d[0] / l, d[1] / l, d[2] / l, rMax);
          if (t < 0) continue;
          const p = [o[0] + (d[0] / l) * t, o[1] + (d[1] / l) * t, o[2] + (d[2] / l) * t];
          const pl = Math.hypot(p[0], p[1], p[2]);
          const x = p[0] / pl, y = p[1] / pl, z = p[2] / pl;
          // the hit is on the displayed surface
          expect(Math.abs(pl - s.radius(x, y, z)), name).toBeLessThan(1e-6);
          const drawnWater = !drained && s.sample(x, y, z).h < s.sea;
          const cell = s.pickCell(x, y, z, !drained);
          const pickedWater = !drained && s.texA![cell * 4] < s.sea;
          expect(pickedWater, `${name} at (${x.toFixed(4)}, ${y.toFixed(4)}, ${z.toFixed(4)})`).toBe(drawnWater);
          if (drawnWater) sea++;
          else land++;
        }
      }
      expect(land + sea).toBeGreaterThan(9000);
      expect(land).toBeGreaterThan(500);
      if (!drained) expect(sea).toBeGreaterThan(500);
    }, 120000);
  }
});
