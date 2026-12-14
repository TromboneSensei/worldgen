// Carbon cycle, land ice and sea level, orbital forcing (DESIGN.md §3.3).
import { beforeAll, describe, expect, it } from 'vitest';
import { CO2_MAX, CO2_MIN, ICE_WE_M, landIceVolume, orbitalForcing, outgassing, stepCarbon, weathering } from '../../src/sim/carbon.ts';
import { energyBalance } from '../../src/sim/climate.ts';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import { solveSeaLevel } from '../../src/sim/tectonics.ts';
import type { World } from '../../src/sim/world.ts';

let sim: Simulation;
beforeAll(async () => {
  sim = await Simulation.create(defaultSettings('CARBON01', 'T'), new InlineExecutor());
  await sim.advanceTo(400e6);
  await sim.settle();
});

function clone(w: World): World {
  return { ...w, f: { ...w.f, ice: w.f.ice.slice(), volcanism: w.f.volcanism.slice(), elev: w.f.elev.slice() } };
}

describe('carbon cycle', () => {
  it('stays within its bounds and is a real number', () => {
    expect(sim.world.co2).toBeGreaterThanOrEqual(CO2_MIN);
    expect(sim.world.co2).toBeLessThanOrEqual(CO2_MAX);
  });
  it('more volcanism raises CO₂, more weathering surface lowers it', () => {
    const base = clone(sim.world);
    base.co2 = 400;
    const hot = clone(base);
    for (let c = 0; c < hot.grid.N; c++) hot.f.volcanism[c] *= 3;
    stepCarbon(base);
    stepCarbon(hot);
    expect(hot.co2).toBeGreaterThan(base.co2);
    const w = clone(sim.world);
    expect(weathering(w, 800)).toBeGreaterThan(weathering(w, 400)); // CO₂ itself speeds weathering
    expect(outgassing(w)).toBeGreaterThan(0);
  });
  it('balances: repeated steps converge where weathering meets outgassing', () => {
    // with the climate fields held fixed, weathering ∝ CO₂^β; scale the volcanoes so it balances at 500 ppm
    const w = clone(sim.world);
    const k = weathering(w, 500) / outgassing(w);
    for (let c = 0; c < w.grid.N; c++) w.f.volcanism[c] *= k;
    w.co2 = 5000;
    for (let i = 0; i < 60; i++) stepCarbon(w);
    expect(w.co2).toBeGreaterThan(495);
    expect(w.co2).toBeLessThan(505);
  });
  it('CO₂ warms the energy balance model by a few degrees per doubling', () => {
    const p = { tiltDeg: 23.4, dayHours: 24, luminosity: 1, radiusEarth: 1, gravity: 1, oceanFraction: 0.7, co2: 280, forcing: 0, aerosolC: 0 };
    const mean = (co2: number) => {
      const T = energyBalance({ ...p, co2 }).T;
      let s = 0, a = 0;
      for (let b = 0; b < 180; b++) {
        const cw = Math.cos(((-89.5 + b) * Math.PI) / 180);
        s += T[b] * cw;
        a += cw;
      }
      return s / a;
    };
    const dT = mean(560) - mean(280);
    expect(dT).toBeGreaterThan(1.5);
    expect(dT).toBeLessThan(5);
  });
});

describe('land ice and sea level', () => {
  it('ice on land lowers the sea by its water volume over the ocean area', () => {
    const w = clone(sim.world);
    w.f.ice.fill(0);
    solveSeaLevel(w);
    const L0 = w.seaLevel;
    // glaciate the highest-latitude land
    let oceanA = 0;
    for (let c = 0; c < w.grid.N; c++) {
      if (w.f.elev[c] < L0) oceanA += w.grid.area[c];
      else if (Math.abs(w.grid.lat[c]) > 0.6) w.f.ice[c] = 1;
    }
    const V = landIceVolume(w);
    expect(V).toBeGreaterThan(0);
    expect(V).toBeLessThanOrEqual(ICE_WE_M * 4 * Math.PI);
    solveSeaLevel(w);
    const drop = L0 - w.seaLevel;
    // the sea shrinks as it falls, so the drop is at least V over the old ocean area
    expect(drop).toBeGreaterThan(0.99 * (V / oceanAreaAt(w, L0)));
    expect(drop).toBeLessThan(1.2 * (V / oceanA));
  });
  it('sea ice does not count', () => {
    const w = clone(sim.world);
    w.f.ice.fill(0);
    for (let c = 0; c < w.grid.N; c++) if (w.f.elev[c] < w.seaLevel) w.f.ice[c] = 1;
    expect(landIceVolume(w)).toBe(0);
  });
});

function oceanAreaAt(w: World, L: number): number {
  let a = 0;
  for (let c = 0; c < w.grid.N; c++) if (w.f.elev[c] < L) a += w.grid.area[c];
  return a;
}

describe('orbital forcing (§3.3)', () => {
  it('is filtered out at geologic steps, so 2.5 Myr sampling cannot alias it', () => {
    for (let t = 0; t < 50e6; t += 1.37e6) expect(orbitalForcing(t, 1, 5e6)).toBe(0);
  });
  it('cycles with the 100, 41 and 23 kyr periods at fine steps, stronger tilt term without moons', () => {
    let mx = -1, mn = 1;
    for (let t = 0; t < 400e3; t += 1e3) {
      const m = orbitalForcing(t, 1, 1e3);
      if (m > mx) mx = m;
      if (m < mn) mn = m;
    }
    expect(mx).toBeGreaterThan(0.02);
    expect(mn).toBeLessThan(-0.02);
    expect(mx).toBeLessThanOrEqual(0.018 + 0.012 + 0.008);
    // 41 kyr term alone survives a 10 kyr step; no moon triples it
    const at = 41e3 / 4;
    expect(orbitalForcing(at, 0, 10e3) - 0.018 * Math.sin((2 * Math.PI * at) / 100e3)).toBeCloseTo(0.036, 3);
    // far in the future the phase is still exact (reduced before the sine)
    const common = 100e3 * 41 * 23; // 94.3 Myr holds a whole number of every cycle
    expect(orbitalForcing(40 * common + 25e3, 1, 1e3)).toBeCloseTo(orbitalForcing(25e3, 1, 1e3), 6);
  });
});
