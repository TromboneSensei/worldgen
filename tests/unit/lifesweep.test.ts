// Life across many seeds (long suite: WORLDGEN_LONG=1). Every world that gets life keeps it,
// reaches animals and land life, and has a believable number of mass extinctions.
import { describe, expect, it } from 'vitest';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import { aliveCount } from '../../src/sim/life/life.ts';

const LONG = process.env.WORLDGEN_LONG === '1';
const SEEDS = ['AAAAAAAA', 'BBBBBBBB', 'CCCCCCCC', 'DDDDDDDD', 'EEEEEEEE', 'FFFFFFFF', 'GGGGGGGG', 'HHHHHHHH', 'IIIIIIII', 'JJJJJJJJ', 'LIFE0001', 'EARTH002'];

describe('life sweep (XS, 12 seeds to 2.5 Gyr)', () => {
  for (const seed of SEEDS) {
    it.runIf(LONG)(seed, async () => {
      const sim = await Simulation.create(defaultSettings(seed, 'XS'), new InlineExecutor());
      await sim.advanceTo(2500e6);
      const w = sim.world;
      const L = w.life!;
      expect(L).toBeTruthy();
      expect(aliveCount(L)).toBeGreaterThan(10);
      const n = (t: string) => w.events.filter((e) => e.type === t).length;
      expect(n('first_animals')).toBe(1);
      expect(n('first_land_life')).toBe(1);
      expect(n('mass_extinction')).toBeLessThanOrEqual(6);
      console.log(`${seed}: alive ${aliveCount(L)}, ever ${L.sp.n - 1}, mass extinctions ${n('mass_extinction')}, life returned ${n('life_returned')}`);
    }, 300000);
  }
});
