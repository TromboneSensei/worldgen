// World statistics for tuning (not part of the app).
//   node scripts/worldstats.ts [size=S] [maxMyr=1500] [stepMyr=100] [seeds...]
// Prints, per checkpoint: land fraction, hypsometry of land above sea level, number of land
// masses, the largest mass's share of land, and a coastline raggedness index.
import { InlineExecutor } from '../src/sim/jobs.ts';
import { defaultSettings, type WorldSize } from '../src/sim/settings.ts';
import { Simulation } from '../src/sim/simulation.ts';
import { landStats } from '../src/sim/landstats.ts';

const [size = 'S', maxMyr = '1500', stepMyr = '100', ...seedArgs] = process.argv.slice(2);
const seeds = seedArgs.length ? seedArgs : ['TESTWRLD', 'ALPHA001', 'BRAVO002', 'CHARLIE3', 'DELTA004', 'ECHO0005'];


const pct = (x: number) => (x * 100).toFixed(0).padStart(3);
for (const seed of seeds) {
  const sim = await Simulation.create(defaultSettings(seed, size as WorldSize), new InlineExecutor());
  console.log(`\n== ${seed} (${size}, N=${sim.world.grid.N})`);
  console.log('  Myr  land  <200 <500 <1k  <2k  <3k  <5k  5k+  masses largest ragged');
  const t0 = Date.now();
  let superAt = -1, breakAt = -1;
  for (let y = Number(stepMyr); y <= Number(maxMyr); y += Number(stepMyr)) {
    await sim.advanceTo(y * 1e6);
    await sim.settle();
    const s = landStats(sim.world);
    if (s.largestShare > 0.75 && superAt < 0 && y >= 200) superAt = y;
    if (superAt >= 0 && breakAt < 0 && s.largestShare < 0.5) breakAt = y;
    let cum = 0;
    const cumHyp = s.hyp.map((h) => (cum += h));
    console.log(
      `${String(y).padStart(5)} ${pct(s.landFrac)}%  ${cumHyp.slice(0, 6).map(pct).join('  ')}  ${pct(s.hyp[6])}   ${String(s.masses).padStart(4)}   ${pct(s.largestShare)}%  ${s.ragged.toFixed(1)}`,
    );
  }
  console.log(`  supercontinent (largest > 75 % of land) at ${superAt} Myr, broken (< 50 %) at ${breakAt} Myr; ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
