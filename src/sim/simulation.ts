// The simulation scheduler (DESIGN.md §3.0). Advances a World through whole ticks.
// This module never reads a clock: the driver decides when to call it.

import { orbitalForcing, stepCarbon } from './carbon.ts';
import { checkWorldDeath, disasterTick, forcingAt } from './disasters.ts';
import { dexp } from './dmath.ts';
import { fingerprint } from './fingerprint.ts';
import type { ClimateHydroInput, ClimateHydroOutput, JobExecutor } from './jobs.ts';
import { planetName, type WorldSettings } from './settings.ts';
import { rasterize, solveSeaLevel, tectonicStep, updateMana } from './tectonics.ts';
import { FORMATION_TAU, T_EQ, addEvent, createWorld, era, geoDt, peoplesDt, type World } from './world.ts';
import { lifeTick } from './life/life.ts';
import { ensurePeople, peoplesTick, upliftForStart } from './peoples/peoples.ts';
import { invalidateCtx } from './peoples/context.ts';

/**
 * Years at which the starts begin. 'life' and 'people' are floors: the 'First life' start
 * fast-forwards until the first life appears (`START_LIFE_MAX` at most), the 'First people' start
 * until the first people (`START_PEOPLE_MAX` at most; from 2.5 Gyr it raises a species to sapience,
 * see peoples.ts `upliftForStart`).
 */
export const START_YEAR = { molten: 0, life: 0, people: 0 } as const;
/** The 'First life' start gives up waiting for life at this year (a world too hot or cold for it). */
export const START_LIFE_MAX = 3e9;
/** The 'First people' start gives up at this year (a world without any land animal by then). */
export const START_PEOPLE_MAX = 5e9;
/** In the historic era life, climate and disasters step every SLOW_YEARS and tectonics every TECT_YEARS (§3.0). */
export const SLOW_YEARS = 100;
export const TECT_YEARS = 1e6;
/** Tectonic ticks per climate solve in formation, geologic and biologic time (DESIGN.md §3.0: every 2–5). */
export const CLIMATE_EVERY = 2;

export class Simulation {
  world: World;
  private exec: JobExecutor;
  private pending: Promise<ClimateHydroOutput> | null = null;
  private shownNext: { elev: Float32Array; seaLevel: number } | null = null;

  private constructor(world: World, exec: JobExecutor) {
    this.world = world;
    this.exec = exec;
  }

  /** Creates a world at t = 0 and solves its initial climate. */
  static async create(settings: WorldSettings, exec: JobExecutor): Promise<Simulation> {
    const w = createWorld(settings);
    w.name = planetName(w.seed);
    rasterize(w);
    updateMana(w);
    addEvent(w, 'world_created', { name: w.name });
    const sim = new Simulation(w, exec);
    sim.apply(await exec.submit(climateInput(w)));
    return sim;
  }

  /** Wraps an already-built world (after loading a save). Re-submits the pending climate job. */
  static fromWorld(world: World, exec: JobExecutor): Simulation {
    const sim = new Simulation(world, exec);
    if (world.climatePending) sim.pending = exec.submit(climateInput(world));
    return sim;
  }

  /** Year at which the next tick would leave the current state. */
  nextTickYear(): number {
    return this.world.t + geoDt(this.world);
  }

  /** Runs exactly one tick. */
  async tick(): Promise<void> {
    const w = this.world;
    if (this.pending) {
      this.apply(await this.pending);
      this.pending = null;
      w.climatePending = false;
    }
    if (w.peoples) {
      this.historicTick();
      return;
    }
    const dt = geoDt(w);
    const dtMyr = dt / 1e6;
    w.t += dt;
    w.geoTicks++;

    // formation: surface cooling, crust, oceans
    w.surfaceTempK = T_EQ + (1800 - T_EQ) * dexp(-w.t / FORMATION_TAU);
    if (!w.crustSolid && w.surfaceTempK < 1300) {
      w.crustSolid = true;
      addEvent(w, 'crust_solidified', { surfaceTempK: Math.round(w.surfaceTempK) });
    }

    tectonicStep(w, dtMyr, w.oceansExist);
    const firstSeq = w.eventSeq;
    w.tally = disasterTick(w, dt);

    const oceansWere = w.oceansExist;
    if (!w.oceansExist && w.surfaceTempK < 400) {
      w.oceansExist = true;
      w.oceansSince = w.t;
      w.waterInventory = (w.params.oceanFraction * 3700 * 4 * Math.PI) / w.params.gravity;
      addEvent(w, 'oceans_formed', {});
    }
    if (w.oceansExist) {
      solveSeaLevel(w);
      if (!w.reached.firstLand && w.landFraction > 0.005) {
        w.reached.firstLand = w.t;
        addEvent(w, 'first_land_emerges', { landFraction: Math.round(w.landFraction * 1000) / 1000 });
      }
    } else {
      w.landFraction = 1;
    }
    updateMana(w);
    // life runs inline after tectonics, disasters and sea level, on the climate applied this tick
    lifeTick(w, dt, firstSeq);
    // the first people: a species that became sapient (or, in the 'First people' start, was raised to it)
    if (w.settings.start === 'people') upliftForStart(w);
    ensurePeople(w);

    // Climate (lag-1 job) every CLIMATE_EVERY tectonic ticks in deep time, and whenever the oceans
    // appear; keyed to the tick count, so the schedule is part of the deterministic state.
    const e = era(w);
    const geo = e === 'formation' || e === 'geologic' || e === 'biologic';
    if (!geo || w.geoTicks % CLIMATE_EVERY === 0 || w.oceansExist !== oceansWere) {
      stepCarbon(w);
      glaciationEvents(w);
      checkWorldDeath(w);
      const input = climateInput(w);
      // the job's buffers are transferred to a helper, so keep our own copy for display
      this.shownNext = { elev: input.elev.slice(), seaLevel: input.seaLevel };
      this.pending = this.exec.submit(input);
      w.climatePending = true;
    }
  }

  /**
   * A historic-era tick (DESIGN.md §3.0): peoples every year (every ten while no settlement exists);
   * life, disasters, sea level and a climate solve every SLOW_YEARS; tectonics every TECT_YEARS.
   */
  private historicTick(): void {
    const w = this.world;
    const P = w.peoples as NonNullable<World['peoples']>;
    const dt = peoplesDt(P);
    w.t += dt;
    peoplesTick(w, dt);
    if (w.t < P.nextSlow) return;
    P.nextSlow += SLOW_YEARS;
    w.geoTicks++;
    if (w.t >= P.nextTect) {
      P.nextTect += TECT_YEARS;
      tectonicStep(w, TECT_YEARS / 1e6, w.oceansExist);
      updateMana(w);
      // the carbon cycle relaxes over ~10⁵–10⁶ years: one step per tectonic tick, not per climate solve
      stepCarbon(w);
    }
    const firstSeq = w.eventSeq;
    w.tally = disasterTick(w, SLOW_YEARS);
    if (w.oceansExist) solveSeaLevel(w);
    lifeTick(w, SLOW_YEARS, firstSeq);
    ensurePeople(w);
    glaciationEvents(w);
    checkWorldDeath(w);
    const input = climateInput(w);
    this.shownNext = { elev: input.elev.slice(), seaLevel: input.seaLevel };
    this.pending = this.exec.submit(input);
    w.climatePending = true;
  }

  /** Processes every tick that completes at or before `year`. `stop()` is polled between ticks. */
  async advanceTo(year: number, stop?: () => boolean): Promise<void> {
    while (this.nextTickYear() <= year) {
      await this.tick();
      if (stop && stop()) return;
    }
  }

  /** Waits for the outstanding climate job and applies it (used before saving or inspecting). */
  async settle(): Promise<void> {
    if (this.pending) {
      const out = await this.pending;
      this.pending = null;
      this.apply(out);
      this.world.climatePending = false;
    }
  }

  fingerprint(): string {
    return fingerprint(this.world);
  }

  era(): string {
    return era(this.world);
  }

  private apply(o: ClimateHydroOutput): void {
    const f = this.world.f;
    f.tempMean = o.tempMean;
    f.tempAmp = o.tempAmp;
    f.precip = o.precip;
    f.windE = o.windE;
    f.windN = o.windN;
    f.cloud = o.cloud;
    f.ice = o.ice;
    f.biome = o.biome;
    f.flowTo = o.flowTo;
    f.discharge = o.discharge;
    f.lake = o.lake;
    this.world.shown = this.shownNext ? { ...this.shownNext, pet: o.pet, gdd5: o.gdd5 } : null;
    invalidateCtx(this.world);
  }
}

/** Years between climate solves now (the orbital filter's sampling step). */
export function climateStepYears(w: World): number {
  const e = era(w);
  return e === 'historic' ? SLOW_YEARS : geoDt(w) * CLIMATE_EVERY;
}

/** Land ice share of land that starts (5 %, an Antarctica-sized sheet on an Earth) and ends (2.5 %) a glaciation in the event log. */
export const GLACIATION_ON = 0.05;
export const GLACIATION_OFF = 0.025;

function glaciationEvents(w: World): void {
  if (!w.oceansExist) return;
  const g = w.grid;
  let land = 0, ice = 0;
  for (let c = 0; c < g.N; c++) {
    if (w.f.elev[c] < w.seaLevel) continue;
    land += g.area[c];
    if (w.f.ice[c] > 0.5) ice += g.area[c];
  }
  const share = land > 0 ? ice / land : 0;
  const data = { iceShare: Math.round(share * 1000) / 1000, co2: Math.round(w.co2), seaLevel: Math.round(w.seaLevel) };
  if (!w.glaciated && share > GLACIATION_ON) {
    w.glaciated = true;
    addEvent(w, 'glaciation_began', data);
  } else if (w.glaciated && share < GLACIATION_OFF) {
    w.glaciated = false;
    addEvent(w, 'glaciation_ended', data);
  }
}

export function climateInput(w: World): ClimateHydroInput {
  return {
    kind: 'climateHydro',
    f: w.grid.f,
    elev: w.f.elev.slice(),
    orogeny: w.f.orogeny.slice(),
    seaLevel: w.seaLevel,
    oceansExist: w.oceansExist,
    surfaceTempK: w.surfaceTempK,
    cover: w.life && w.reached.firstLandPlants ? w.life.plantCover.slice() : null,
    lifeExists: !!w.life,
    radiusKm: w.params.radiusKm,
    params: {
      tiltDeg: w.params.tiltDeg,
      dayHours: w.params.dayHours,
      luminosity: w.params.luminosity,
      radiusEarth: w.params.radiusEarth,
      gravity: w.params.gravity,
      oceanFraction: w.params.oceanFraction,
      co2: w.co2,
      forcing: orbitalForcing(w.t, w.params.moons, climateStepYears(w)),
      aerosolC: forcingAt(w.forcings, w.t),
    },
  };
}
