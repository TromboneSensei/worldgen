// World statistics for tuning (not part of the app).
//   node scripts/worldstats.ts [size=S] [maxMyr=1500] [stepMyr=100] [seeds...]
// Prints, per checkpoint: land fraction, hypsometry of land above sea level, number of land
// masses, the largest mass's share of land, and a coastline raggedness index.
import { InlineExecutor } from '../src/sim/jobs.ts';
import { defaultSettings, type WorldSize } from '../src/sim/settings.ts';
import { Simulation } from '../src/sim/simulation.ts';
import { landStats } from '../src/sim/landstats.ts';
import { computeClimate } from '../src/sim/climate.ts';
import { climateInput } from '../src/sim/simulation.ts';

const [size = 'S', maxMyr = '1500', stepMyr = '100', ...seedArgs] = process.argv.slice(2);
const seeds = seedArgs.length ? seedArgs : ['TESTWRLD', 'ALPHA001', 'BRAVO002', 'CHARLIE3', 'DELTA004', 'ECHO0005'];


const pct = (x: number) => (x * 100).toFixed(0).padStart(3);
for (const seed of seeds) {
  const sim = await Simulation.create(defaultSettings(seed, size as WorldSize), new InlineExecutor());
  console.log(`\n== ${seed} (${size}, N=${sim.world.grid.N})`);
  console.log('  Myr  land  <200 <500 <1k  <2k  <3k  <5k  5k+  masses largest crust ragged  median  mean  >3k  endo lake  in/coast  recyc  landP  plates');
  const t0 = Date.now();
  let assembled = 0, steps = 0, assemblies = 0, wasSuper = false;
  const assemblyTimes: number[] = [];
  const breakupTimes: number[] = [];
  for (let y = Number(stepMyr); y <= Number(maxMyr); y += Number(stepMyr)) {
    await sim.advanceTo(y * 1e6);
    await sim.settle();
    if (!sim.world.oceansExist) {
      console.log(`${String(y).padStart(5)}  no oceans yet`);
      continue;
    }
    const s = landStats(sim.world, sim.world.params.radiusKm);
    const w = sim.world;
    const cl = w.oceansExist
      ? computeClimate(w.grid, {
          elev: w.f.elev, seaLevel: w.seaLevel, oceansExist: w.oceansExist, surfaceTempK: w.surfaceTempK,
          orogeny: w.f.orogeny, cover: climateInput(w).cover, params: climateInput(w).params, diagnostics: true,
        }).diag
      : undefined;
    const isSuper = s.largestCrustShare >= 0.75;
    if (y >= 200) {
      steps++;
      if (isSuper) assembled++;
      if (isSuper && !wasSuper) { assemblies++; assemblyTimes.push(y); }
      if (!isSuper && wasSuper && assemblyTimes.length) breakupTimes.push(y);
    }
    wasSuper = isSuper;
    let cum = 0;
    const cumHyp = s.hyp.map((h) => (cum += h));
    console.log(
      `${String(y).padStart(5)} ${pct(s.landFrac)}%  ${cumHyp.slice(0, 6).map(pct).join('  ')}  ${pct(s.hyp[6])}   ${String(s.masses).padStart(4)}   ${pct(s.largestShare)}%  ${pct(s.largestCrustShare)}% ${s.ragged.toFixed(1).padStart(5)}  ${s.medianElev.toFixed(0).padStart(6)} ${s.meanElev.toFixed(0).padStart(5)}  ${pct(s.above3k)}  ${pct(s.endorheic)}  ${(s.lakeShare * 100).toFixed(1).padStart(4)}  ${Number.isNaN(s.interiorRatio) ? '   -' : s.interiorRatio.toFixed(2).padStart(4)}     ${cl ? pct(cl.landRecycledShare) : '  -'}%  ${cl ? cl.landMeanPrecip.toFixed(0).padStart(5) : '    -'}  ${String(w.tect.alive.reduce((x, v) => x + v, 0)).padStart(5)}`,
    );
  }
  console.log(`  supercontinent (largest crust body ≥ 75 %): ${assemblies} assemblies at [${assemblyTimes.join(', ')}] Myr, breakups at [${breakupTimes.join(', ')}] Myr, assembled ${((assembled / Math.max(steps, 1)) * 100).toFixed(0)} % of checkpoints from 200 Myr; ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
