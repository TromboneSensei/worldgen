// Display-path benchmark (the optimisation session): what the sim worker spends per frame on a
// rich world, beside the ticks. Loads a save (scripts/lifebench.ts make), then for each of
// <ticks> ticks times buildFrame, LifeWatch.update and the default layers (rivers + life marks).
//   node --experimental-strip-types scripts/viewbench.ts <save.wgs> [ticks]
import { readFileSync } from 'node:fs';
import { InlineExecutor } from '../src/sim/jobs.ts';
import { Simulation } from '../src/sim/simulation.ts';
import { deserializeWorld } from '../src/sim/serialize.ts';
import { buildFrame } from '../src/worker/frame.ts';
import { LifeWatch, lifeMarks } from '../src/worker/lifeview.ts';
import { LayerBuilder } from '../src/worker/layerdata.ts';

const buf = readFileSync(process.argv[2]);
const ticks = Number(process.argv[3] ?? 20);
const sim = Simulation.fromWorld(deserializeWorld(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)), new InlineExecutor());
const watch = new LifeWatch();
const layers = new LayerBuilder();
const t: Record<string, number[]> = { frame: [], watch: [], watchSame: [], lifeMarks: [], layers: [] };
let glyphs = 0;
for (let i = 0; i < ticks; i++) {
  await sim.tick();
  const w = sim.world;
  let a = performance.now();
  buildFrame(w, { tickMs: 0, yearsPerSecond: 0 });
  t.frame.push(performance.now() - a);
  a = performance.now();
  watch.update(w, -1);
  t.watch.push(performance.now() - a);
  a = performance.now();
  watch.update(w, -1); // a second frame within the same tick
  t.watchSame.push(performance.now() - a);
  a = performance.now();
  const g = lifeMarks(w);
  t.lifeMarks.push(performance.now() - a);
  glyphs = g.size.length;
  a = performance.now();
  layers.build(w, { fills: [], lines: [], glyphs: ['lifeMarks'], flows: [], species: -1 }, i * 1000, true);
  t.layers.push(performance.now() - a);
}
const med = (xs: number[]) => xs.slice(2).sort((x, y) => x - y)[(xs.length - 2) >> 1];
for (const [k, v] of Object.entries(t)) console.log(`  ${k.padEnd(12)} ${med(v).toFixed(2).padStart(7)} ms`);
console.log(`  glyphs ${glyphs}`);
