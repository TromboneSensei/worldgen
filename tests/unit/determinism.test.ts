// Same seed + settings => identical fingerprints at every checkpoint, under inline,
// 1-worker and 3-worker execution (real Node worker threads).
import { afterAll, describe, expect, it } from 'vitest';
import type { JobExecutor } from '../../src/sim/jobs.ts';
import { defaultSettings, type WorldSize } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import { makeExecutor } from './helpers/pool.ts';

const LONG = process.env.WORLDGEN_LONG === '1';
const executors: JobExecutor[] = [];
afterAll(() => executors.forEach((e) => e.dispose()));

async function run(size: WorldSize, seed: string, helpers: number, checkpoints: number[]): Promise<string[]> {
  const exec = makeExecutor(helpers);
  executors.push(exec);
  const s = { ...defaultSettings(seed, size), ocean: 20, tilt: 9 };
  const sim = await Simulation.create(s, exec);
  const out: string[] = [];
  for (const cp of checkpoints) {
    await sim.advanceTo(cp);
    out.push(`${cp}:${sim.fingerprint()}`);
  }
  return out;
}

describe('determinism', () => {
  // Quick checkpoints: 10,000 years (spec) plus geologic-scale ones, because in the
  // geologic era a tick is 2.5 Myr long.
  const quick = [1e4, 50e6, 150e6, 300e6];
  it('test planet: repeated runs and worker setups agree', async () => {
    const a = await run('T', 'DETERM01', 0, quick);
    const b = await run('T', 'DETERM01', 0, quick);
    const c = await run('T', 'DETERM01', 1, quick);
    const d = await run('T', 'DETERM01', 3, quick);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    expect(d).toEqual(a);
    // and the world actually changed between checkpoints
    expect(new Set(a.map((x) => x.split(':')[1])).size).toBeGreaterThan(2);
  });
  it('XS world (10,242 cells): inline vs 2 workers agree', async () => {
    const cps = [1e4, 40e6, 120e6];
    const a = await run('XS', 'DETERM02', 0, cps);
    const b = await run('XS', 'DETERM02', 2, cps);
    expect(b).toEqual(a);
  });
  // Golden values: a change here means the simulation changed. Update them only on purpose (and
  // bump FORMAT_VERSION in serialize.ts when saved worlds would no longer continue the same way).
  const GOLDEN: string[] = ['10000:be3f80f7c2b3ccac', '50000000:dcece32bb35ae35c', '150000000:cf90d80f39c03b3a', '300000000:773945032ab14493'];
  it('golden fingerprints of the test planet', async () => {
    const a = await run('T', 'DETERM01', 0, quick);
    expect(a).toEqual(GOLDEN);
  });
  it('different seeds give different worlds', async () => {
    const a = await run('T', 'DETERM01', 0, [100e6]);
    const b = await run('T', 'DETERM03', 0, [100e6]);
    expect(a).not.toEqual(b);
  });
  it.runIf(LONG)('long checkpoints: 100,000 yr, 1,000,000 yr and 1 Gyr at size S, 1 vs 3 workers', async () => {
    const cps = [1e5, 1e6, 250e6, 1e9];
    const a = await run('S', 'LONGRUN1', 1, cps);
    const b = await run('S', 'LONGRUN1', 3, cps);
    const c = await run('S', 'LONGRUN1', 0, cps);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    console.log('long checkpoints', a);
  }, 900000);
});
