// The disaster table (DESIGN.md §3.5).
import { beforeAll, describe, expect, it } from 'vitest';
import { DEATH_YEARS, checkWorldDeath, disasterTick, forcingAt, harshFactor, impact, poisson } from '../../src/sim/disasters.ts';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { Rng } from '../../src/sim/rng.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import type { World } from '../../src/sim/world.ts';

let sim: Simulation;
beforeAll(async () => {
  sim = await Simulation.create(defaultSettings('DISASTR1', 'T'), new InlineExecutor());
  await sim.advanceTo(300e6);
  await sim.settle();
});

/** A copy of the world whose crust and fields can be changed without touching the simulation. */
function clone(w: World): World {
  const f = Object.fromEntries(Object.entries(w.f).map(([k, v]) => [k, (v as Float32Array).slice()])) as unknown as World['f'];
  const T = { ...w.tect, pThick: w.tect.pThick.slice() };
  return { ...w, f, tect: T, events: [], forcings: [], reached: { ...w.reached } };
}

describe('disaster rates', () => {
  it('harshness scales every rate from 0.025 to 5, 1 at the default', () => {
    expect(harshFactor(0.65)).toBeCloseTo(1, 12);
    expect(harshFactor(0)).toBeCloseTo(0.0501, 3);
    expect(harshFactor(1)).toBeCloseTo(5.01, 2);
  });
  it('Poisson draws have the right mean, small and large', () => {
    const rng = new Rng(7);
    for (const lambda of [0.25, 3, 400]) {
      let s = 0;
      for (let i = 0; i < 4000; i++) s += poisson(rng, lambda);
      expect(s / 4000).toBeGreaterThan(lambda * 0.93);
      expect(s / 4000).toBeLessThan(lambda * 1.07 + 0.02);
    }
    expect(poisson(rng, 0)).toBe(0);
  });
  it('a geologic tick logs about a quarter of a notable impact and of a notable eruption, and counts the rest', () => {
    const w = clone(sim.world);
    let impacts = 0, erupt = 0, quakes = 0;
    for (let i = 0; i < 400; i++) {
      w.geoTicks = 100000 + i;
      w.events = [];
      const tally = disasterTick(w, 2.5e6);
      // M ≥ 6: Earth has ~130 a year, so a 2.5 Myr tick counts tens to hundreds of millions
      expect(tally.quakes / 2.5e6).toBeGreaterThan(30);
      expect(tally.quakes / 2.5e6).toBeLessThan(1000);
      for (const e of w.events) {
        if (e.type === 'impact') {
          impacts++;
          expect(Number(e.data.diameterKm)).toBeGreaterThan(2);
        }
        if (e.type === 'supervolcano' || e.type === 'eruption') erupt++;
        if (e.type === 'earthquake') quakes++;
      }
    }
    expect(impacts).toBeGreaterThan(60);
    expect(impacts).toBeLessThan(150);
    expect(erupt).toBeGreaterThan(30);
    expect(erupt).toBeLessThan(200);
    expect(quakes).toBe(0); // a quake can never be rare at 2.5 Myr: only counted
  });
  it('yearly ticks log the big quakes one by one, with tsunamis from great ones at sea', () => {
    const w = clone(sim.world);
    let quakes = 0;
    for (let i = 0; i < 3000; i++) {
      w.geoTicks = 200000 + i;
      w.events = [];
      disasterTick(w, 1);
      for (const e of w.events) {
        if (e.type !== 'earthquake') continue;
        quakes++;
        expect(Number(e.data.magnitude)).toBeGreaterThanOrEqual(7);
        expect(Number(e.data.magnitude)).toBeLessThanOrEqual(9.6);
      }
    }
    expect(quakes).toBeGreaterThan(0);
  });
  it('is deterministic: the same tick draws the same events', () => {
    const a = clone(sim.world), b = clone(sim.world);
    a.geoTicks = b.geoTicks = 4242;
    disasterTick(a, 2.5e6);
    disasterTick(b, 2.5e6);
    expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events));
    expect(Array.from(a.f.elev)).toEqual(Array.from(b.f.elev));
  });
});

describe('disaster effects', () => {
  it('an impact on land digs a crater and cools the world briefly; at sea it raises a tsunami', () => {
    const w = clone(sim.world);
    const land = w.f.elev.findIndex((e) => e > w.seaLevel + 200);
    const sea = w.f.elev.findIndex((e) => e < w.seaLevel - 3000);
    const before = w.f.elev[land];
    impact(w, land, 10, w.t);
    expect(w.f.elev[land]).toBeLessThan(before - 1000);
    expect(forcingAt(w.forcings, w.t)).toBeCloseTo(-6, 6);
    expect(forcingAt(w.forcings, w.t + 40)).toBeGreaterThan(-0.05); // τ = 8 yr
    impact(w, sea, 12, w.t);
    const ts = w.events.find((e) => e.type === 'tsunami');
    expect(ts).toBeDefined();
    expect(ts!.causes).toEqual([w.events.find((e) => e.type === 'impact' && e.places[0].cell === sea)!.seq]);
  });
  it('the world dies after 5,000 years outside −60…+90 °C, only once it has been inside', () => {
    const w = clone(sim.world);
    w.reached = {};
    w.dead = false;
    w.deathSince = -1;
    w.f.tempMean = new Float32Array(w.grid.N).fill(120);
    checkWorldDeath(w);
    w.t += DEATH_YEARS * 2;
    checkWorldDeath(w);
    expect(w.dead).toBe(false); // never survivable yet: a young hot world is not dead
    w.f.tempMean.fill(15);
    checkWorldDeath(w);
    w.f.tempMean.fill(-80);
    checkWorldDeath(w);
    w.t += DEATH_YEARS - 1;
    checkWorldDeath(w);
    expect(w.dead).toBe(false);
    w.t += 1;
    checkWorldDeath(w);
    expect(w.dead).toBe(true);
    expect(w.events.at(-1)!.type).toBe('world_death');
  });
});
