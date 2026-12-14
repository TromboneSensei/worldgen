// Dumps equirectangular elevation maps (relative to sea level) for visual checks (not part of the app).
//   node scripts/mapdump.ts <seed> <size> <outPrefix> <myr...>
import { writeFileSync } from 'node:fs';
import { locate } from '../src/sim/grid.ts';
import { InlineExecutor } from '../src/sim/jobs.ts';
import { defaultSettings, type WorldSize } from '../src/sim/settings.ts';
import { Simulation } from '../src/sim/simulation.ts';

const [seed, size, out, ...years] = process.argv.slice(2);
const sim = await Simulation.create(defaultSettings(seed, size as WorldSize), new InlineExecutor());
const W = 720, H = 360;
for (const y of years) {
  await sim.advanceTo(Number(y) * 1e6);
  await sim.settle();
  const w = sim.world;
  const buf = new Float32Array(W * H * 2);
  let hint = 0;
  for (let j = 0; j < H; j++) {
    const lat = Math.PI / 2 - ((j + 0.5) / H) * Math.PI;
    for (let i = 0; i < W; i++) {
      const lon = ((i + 0.5) / W) * 2 * Math.PI - Math.PI;
      const x = Math.cos(lat) * Math.cos(lon), yy = Math.cos(lat) * Math.sin(lon), z = Math.sin(lat);
      hint = locate(w.grid, x, yy, z, hint);
      buf[(j * W + i) * 2] = w.f.elev[hint] - w.seaLevel;
      buf[(j * W + i) * 2 + 1] = w.f.crustType[hint];
    }
  }
  writeFileSync(`${out}-${y}.bin`, Buffer.from(buf.buffer));
}
