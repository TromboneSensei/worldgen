// Life-tick benchmark (the optimisation session). Two modes:
//   node --experimental-strip-types scripts/lifebench.ts make <size> <seed> <year> <out.wgs>
//     advances a world to <year> and saves it (the save is the benchmark's fixed starting point)
//   node --experimental-strip-types scripts/lifebench.ts run <save.wgs> <ticks> [repeats]
//     loads the save, runs <ticks> ticks, prints per-phase life-tick times (median over repeats)
//     and the final fingerprint, which must not change when the code is only made faster
import { readFileSync, writeFileSync } from 'node:fs';
import { InlineExecutor } from '../src/sim/jobs.ts';
import { defaultSettings, parseWorldCode } from '../src/sim/settings.ts';
import { Simulation } from '../src/sim/simulation.ts';
import { deserializeWorld, serializeWorld } from '../src/sim/serialize.ts';
import { lifeProbe } from '../src/sim/life/life.ts';

const mode = process.argv[2];
if (mode === 'make') {
  const size = process.argv[3] as any;
  const seed = process.argv[4];
  const year = Number(process.argv[5]);
  const out = process.argv[6];
  const sim = await Simulation.create(seed.includes('-') ? parseWorldCode(seed) : { ...defaultSettings(seed, size) }, new InlineExecutor());
  const t0 = performance.now();
  await sim.advanceTo(year);
  await sim.settle();
  writeFileSync(out, new Uint8Array(serializeWorld(sim.world)));
  const L = sim.world.life;
  let alive = 0;
  if (L) for (let s = 1; s < L.sp.n; s++) if (L.sp.died[s] < 0) alive++;
  console.log(`saved ${out}: t=${(sim.world.t / 1e6).toFixed(0)} Myr, ${alive} living of ${L ? L.sp.n - 1 : 0} ever, ${L?.nE ?? 0} entries, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
} else if (mode === 'run') {
  const file = process.argv[3];
  const ticks = Number(process.argv[4] ?? 40);
  const repeats = Number(process.argv[5] ?? 3);
  const buf = readFileSync(file);
  const runs: { phases: Map<string, number>; life: number; tick: number; fp: string }[] = [];
  for (let rep = 0; rep < repeats; rep++) {
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const sim = Simulation.fromWorld(deserializeWorld(ab), new InlineExecutor());
    const phases = new Map<string, number>();
    let last = 0, life = 0;
    lifeProbe.mark = (p) => {
      const now = performance.now();
      if (p !== 'begin') {
        phases.set(p, (phases.get(p) ?? 0) + now - last);
        life += now - last;
      }
      last = now;
    };
    const t0 = performance.now();
    for (let i = 0; i < ticks; i++) await sim.tick();
    await sim.settle();
    const tick = performance.now() - t0;
    lifeProbe.mark = null;
    runs.push({ phases, life, tick, fp: sim.fingerprint() });
  }
  const med = (xs: number[]) => xs.slice().sort((a, b) => a - b)[xs.length >> 1];
  const names = [...runs[0].phases.keys()];
  const lifeMed = med(runs.map((r) => r.life)) / ticks;
  {
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const w = deserializeWorld(ab);
    const L = w.life;
    let alive = 0;
    if (L) for (let s = 1; s < L.sp.n; s++) if (L.sp.died[s] < 0) alive++;
    console.log(`${file}: t=${(w.t / 1e6).toFixed(0)} Myr, cells ${w.grid.N}, ${alive} living of ${L ? L.sp.n - 1 : 0}, ${L?.nE ?? 0} entries; ${ticks} ticks x ${repeats}`);
  }
  for (const n of names) {
    const v = med(runs.map((r) => r.phases.get(n) ?? 0)) / ticks;
    console.log(`  ${n.padEnd(26)} ${v.toFixed(2).padStart(7)} ms  ${((100 * v) / lifeMed).toFixed(0).padStart(3)} %`);
  }
  console.log(`  ${'LIFE TICK'.padEnd(26)} ${lifeMed.toFixed(2).padStart(7)} ms`);
  console.log(`  ${'whole tick (incl. climate)'.padEnd(26)} ${(med(runs.map((r) => r.tick)) / ticks).toFixed(2).padStart(7)} ms`);
  const fps = new Set(runs.map((r) => r.fp));
  console.log(`  fingerprint ${[...fps].join(' / ')}${fps.size > 1 ? '  ** NOT DETERMINISTIC **' : ''}`);
}
