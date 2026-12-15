// Life (DESIGN.md §3.6): region grid, fitness and the lethal rule, energy flow with γ = 3, Kleiber
// populations with the lagged update, speciation, extinction, naming, the tree of life, plant
// cover, determinism across spans and worker counts, save/load with life, and the kill criteria.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InlineExecutor, type JobExecutor } from '../../src/sim/jobs.ts';
import { deserializeWorld, serializeWorld } from '../../src/sim/serialize.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';
import { getGrid } from '../../src/sim/grid.ts';
import { getRegionGrid, miami, NHAB, regionClimate, type RegionClimate } from '../../src/sim/life/regions.ts';
import {
  addSpecies, END, KINGDOM, ORIGIN, REALM, REALM_HAB, TROPH, createSpeciesTable,
} from '../../src/sim/life/species.ts';
import { createLife, pushEntry, sortEntries, type LifeState } from '../../src/sim/life/state.ts';
import {
  GAMMA, LETHAL_Z, METABOLIC_C, POOLS, TROPHIC_EFF, allocateEnergy, climateDist, fitness, isLethal, mvp, pow10, updatePopulations,
} from '../../src/sim/life/ecology.ts';
import { impactKill, logMmax, vulnerability } from '../../src/sim/life/evolution.ts';
import { makeExecutor } from './helpers/pool.ts';

const executors: JobExecutor[] = [];
afterAll(() => executors.forEach((e) => e.dispose()));

// ---------------------------------------------------------------- synthetic fixtures
/** A climate for the 12-region grid of a size-T world: every region offers sea and land. */
function fakeClimate(R: number, T = 20, P = 1000, npp = 1e15): RegionClimate {
  const n = R * NHAB;
  const rc: RegionClimate = {
    area: new Float64Array(n).fill(1e12),
    T: new Float64Array(n).fill(T),
    logP: new Float64Array(n).fill(Math.log10(1 + P)),
    npp: new Float64Array(n).fill(npp),
    mana: new Float64Array(R),
    landFrac: new Float64Array(R).fill(0.5),
    plate: new Int16Array(R),
  };
  return rc;
}
function species(L: LifeState, o: { kingdom?: number; realm?: number; troph?: number; logM?: number; Topt?: number; Ttol?: number; Popt?: number; Ptol?: number }): number {
  const sp = L.sp;
  const s = addSpecies(sp);
  sp.kingdom[s] = o.kingdom ?? KINGDOM.microbe;
  sp.realm[s] = o.realm ?? REALM.marine;
  sp.troph[s] = o.troph ?? TROPH.producer;
  sp.logM[s] = o.logM ?? -12;
  sp.Topt[s] = o.Topt ?? 20;
  sp.Ttol[s] = o.Ttol ?? 6;
  sp.Popt[s] = o.Popt ?? 3;
  sp.Ptol[s] = o.Ptol ?? 0.35;
  sp.disp[s] = 1;
  sp.parent[s] = 0;
  sp.genus[s] = s;
  sp.clade[s] = s;
  return s;
}

describe('region grid (f_L = f/4)', () => {
  it('covers every cell once, with symmetric adjacency', () => {
    const f = 32;
    const rg = getRegionGrid(f);
    const g = getGrid(f);
    expect(rg.fL).toBe(8);
    expect(rg.R).toBe(getGrid(8).N);
    const seen = new Uint8Array(g.N);
    for (let r = 0; r < rg.R; r++) for (let k = rg.rcStart[r]; k < rg.rcStart[r + 1]; k++) {
      const c = rg.rcCells[k];
      expect(rg.cellRegion[c]).toBe(r);
      seen[c]++;
    }
    expect(seen.every((x) => x === 1)).toBe(true);
    for (let r = 0; r < rg.R; r++) {
      for (let q = rg.nbrStart[r]; q < rg.nbrStart[r + 1]; q++) {
        const m = rg.nbr[q];
        let back = false;
        for (let q2 = rg.nbrStart[m]; q2 < rg.nbrStart[m + 1]; q2++) if (rg.nbr[q2] === r) back = true;
        expect(back).toBe(true);
      }
      expect(rg.cellRegion[rg.centerCell[r]]).toBe(r);
    }
  });
});

describe('fitness and the lethal rule', () => {
  const L = createLife(1);
  const land = species(L, { realm: REALM.land, Topt: 15, Ttol: 5, Popt: 3, Ptol: 0.3 });
  const sea = species(L, { realm: REALM.marine, Topt: 15, Ttol: 5 });
  it('is 1 at the optimum and falls off as a Gaussian in T (and log P on land)', () => {
    expect(climateDist(L.sp, land, 15, 3)).toBe(0);
    expect(climateDist(L.sp, land, 20, 3)).toBeCloseTo(0.5, 12);
    expect(climateDist(L.sp, land, 15, 3.3)).toBeCloseTo(0.5, 12);
    expect(climateDist(L.sp, land, 25, 3)).toBeGreaterThan(climateDist(L.sp, land, 20, 3));
  });
  it('ignores rain for sea species', () => {
    expect(climateDist(L.sp, sea, 15, 0)).toBe(0);
  });
  it('kills beyond 2.5 tolerances, widened by magic affinity × mana', () => {
    expect(LETHAL_Z).toBe(2.5);
    expect(isLethal(L.sp, land, 15 + 12.4, 0)).toBe(false);
    expect(isLethal(L.sp, land, 15 + 12.6, 0)).toBe(true);
    expect(isLethal(L.sp, land, 15 - 12.6, 0)).toBe(true);
    L.sp.magic[land] = 1;
    expect(isLethal(L.sp, land, 15 + 20, 1)).toBe(false);
    L.sp.magic[land] = 0;
  });
  it('fitness in a region uses the region climate of the species’ habitat', () => {
    const rg = getRegionGrid(4);
    const rc = fakeClimate(rg.R, 15, 999);
    expect(fitness(L.sp, sea, rc, 0)).toBeCloseTo(1, 12);
    rc.area[0 * NHAB + REALM_HAB[REALM.marine]] = 0;
    expect(fitness(L.sp, sea, rc, 0)).toBe(0);
  });
});

describe('energy flow (NPP, trophic cascade, γ = 3, Kleiber)', () => {
  it('Miami NPP is limited by the scarcer of warmth and water', () => {
    expect(miami(30, 3000)).toBeGreaterThan(2000);
    expect(miami(30, 100)).toBeLessThan(200);
    expect(miami(-20, 3000)).toBeLessThan(400);
  });
  it('shares a pool by fitness cubed, passes 10 % up each level, and sets N* = E / (c·M^0.75)', () => {
    const rg = getRegionGrid(4);
    const L = createLife(1);
    const a = species(L, {});
    const b = species(L, {});
    const grazer = species(L, { kingdom: KINGDOM.animal, troph: TROPH.herbivore, logM: 0 });
    pushEntry(L, a, 0, 1e6);
    pushEntry(L, b, 0, 1e6);
    pushEntry(L, grazer, 0, 100);
    sortEntries(L, rg.R);
    const rc = fakeClimate(rg.R);
    const eF = new Float64Array(L.nE);
    // entries are sorted by species: a, b, grazer
    eF[0] = 1;
    eF[1] = 0.5;
    eF[2] = 1;
    const en = allocateEnergy(L, rg, rc, eF);
    expect(GAMMA).toBe(3);
    expect(en.eE[0] / en.eE[1]).toBeCloseTo(8, 9);
    // coverage 1 − (1 − 1)(1 − 0.5) = 1: the producers capture all of the NPP
    const base = (0 * NHAB + 0) * POOLS;
    expect(en.poolCov[base]).toBeCloseTo(1, 12);
    expect(en.eE[0] + en.eE[1]).toBeCloseTo(rc.npp[0], 0);
    expect(en.poolE[base + 2]).toBeCloseTo(TROPHIC_EFF * rc.npp[0], 0);
    expect(en.eE[2]).toBeCloseTo(TROPHIC_EFF * rc.npp[0], 0);
    expect(en.eStar[2]).toBeCloseTo(en.eE[2] / (METABOLIC_C[KINGDOM.animal] * pow10(0)), 6);
    expect(en.eStar[0]).toBeCloseTo(en.eE[0] / (METABOLIC_C[KINGDOM.microbe] * pow10(0.75 * -12)), 0);
  });
  it('relaxes populations toward N* with τ = 50·M^0.25 years, and the minimum viable population kills', () => {
    const rg = getRegionGrid(4);
    const L = createLife(1);
    const s = species(L, { kingdom: KINGDOM.animal, troph: TROPH.herbivore, logM: 4 }); // τ = 500 yr
    pushEntry(L, s, 0, 1000);
    const en = { poolE: new Float64Array(0), poolCov: new Float64Array(0), capturedByHab: new Float64Array(3), eE: new Float64Array(1), eStar: new Float64Array([3000]) };
    const lost: number[] = [];
    updatePopulations(L, en, 500, (i) => lost.push(i));
    expect(L.eN[0]).toBeCloseTo(1000 + 2000 * (1 - Math.exp(-1)), 6);
    expect(lost).toEqual([]);
    en.eStar[0] = 0;
    updatePopulations(L, en, 1e6, (i) => lost.push(i));
    expect(L.eN[0]).toBe(0);
    expect(lost).toEqual([0]);
    expect(mvp(4)).toBeCloseTo(5, 9);
  });
});

describe('extinction drivers', () => {
  it('impacts kill more the bigger they are; widespread microbes are the safest', () => {
    expect(impactKill(2)).toBeLessThan(0.01);
    expect(impactKill(12)).toBeCloseTo(1 - Math.exp(-1), 6);
    expect(impactKill(30)).toBeGreaterThan(0.99);
    const L = createLife(1);
    const mic = species(L, {});
    const big = species(L, { kingdom: KINGDOM.animal, troph: TROPH.carnivore, logM: 3, realm: REALM.land });
    L.sp.nReg[mic] = 200;
    L.sp.nReg[big] = 3;
    expect(vulnerability(L.sp, mic, 1)).toBeLessThan(vulnerability(L.sp, big, 1));
  });
});

// ---------------------------------------------------------------- a living world
describe('a living world (size XS, 0–700 Myr)', () => {
  let sim: Simulation;
  beforeAll(async () => {
    sim = await Simulation.create(defaultSettings('SAVELOAD', 'XS'), new InlineExecutor());
    await sim.advanceTo(700e6);
  }, 120000);

  it('life began as a marine microbial-mat producer and diversified', () => {
    const L = sim.world.life!;
    expect(L).toBeTruthy();
    const sp = L.sp;
    expect(sp.kingdom[1]).toBe(KINGDOM.microbe);
    expect(sp.realm[1]).toBe(REALM.marine);
    expect(sp.troph[1]).toBe(TROPH.producer);
    expect(sp.origin[1]).toBe(ORIGIN.abiogenesis);
    expect(sp.parent[1]).toBe(0);
    expect(sim.world.events.some((e) => e.type === 'first_life')).toBe(true);
    expect(sp.n - 1).toBeGreaterThan(20);
    const causes = new Set<number>();
    for (let s = 2; s < sp.n; s++) causes.add(sp.origin[s]);
    // both allopatric (a barrier, rift or plate drift) and ecological speciation happened
    expect([ORIGIN.barrier, ORIGIN.rift, ORIGIN.drift].some((c) => causes.has(c))).toBe(true);
    expect([ORIGIN.ecological, ORIGIN.radiation].some((c) => causes.has(c))).toBe(true);
  });

  it('the tree of life is consistent: parents older, genus and clade founders are ancestors', () => {
    const sp = sim.world.life!.sp;
    const ancestors = (s: number): Set<number> => {
      const a = new Set<number>([s]);
      for (let p = sp.parent[s]; p > 0; p = sp.parent[p]) a.add(p);
      return a;
    };
    for (let s = 2; s < sp.n; s++) {
      const p = sp.parent[s];
      // a new start of life after a total wipe-out has no parent, like the first
      if (sp.origin[s] === ORIGIN.abiogenesis) {
        expect(p).toBe(0);
        continue;
      }
      expect(p).toBeGreaterThan(0);
      expect(p).toBeLessThan(s);
      expect(sp.born[p]).toBeLessThanOrEqual(sp.born[s]);
      const anc = ancestors(s);
      expect(anc.has(sp.genus[s])).toBe(true);
      expect(anc.has(sp.clade[s])).toBe(true);
      if (sp.died[s] >= 0) {
        expect(sp.died[s]).toBeGreaterThanOrEqual(sp.born[s]);
        expect(sp.endCause[s]).not.toBe(END.none);
      }
    }
  });

  it('names are unique binomials, and the same seed names the same species', async () => {
    const sp = sim.world.life!.sp;
    const names = sp.names.slice(1, sp.n);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^[A-Z][a-z]+ [a-z]+$/);
    const again = await Simulation.create(defaultSettings('SAVELOAD', 'XS'), new InlineExecutor());
    await again.advanceTo(300e6);
    const sp2 = again.world.life!.sp;
    for (let s = 1; s < sp2.n; s++) if (sp.born[s] <= 300e6 && s < sp.n) expect(sp2.names[s]).toBe(sp.names[s]);
  }, 60000);

  it('kill criteria: no negative or non-finite populations, no dead species with a range, nobody in a lethal climate', () => {
    const w = sim.world;
    const L = w.life!;
    const rg = getRegionGrid(w.grid.f);
    const rc = regionClimate(w, rg);
    for (let i = 0; i < L.nE; i++) {
      const s = L.eSp[i];
      expect(Number.isFinite(L.eN[i])).toBe(true);
      expect(L.eN[i]).toBeGreaterThan(0);
      expect(L.sp.died[s]).toBeLessThan(0);
      // the climate check runs before a tick's growth: a species is never left where it cannot live
      const h = L.eReg[i] * NHAB + REALM_HAB[L.sp.realm[s]];
      expect(isLethal(L.sp, s, rc.T[h], rc.mana[L.eReg[i]])).toBe(false);
    }
    for (let s = 1; s < L.sp.n; s++) expect(L.sp.pop[s]).toBeGreaterThanOrEqual(0);
  });

  it('life owns plant cover: 0..1, only on land, and the interim vegetation flag is gone', () => {
    const w = sim.world;
    const L = w.life!;
    expect('vegetated' in w).toBe(false);
    for (let c = 0; c < w.grid.N; c++) {
      const v = L.plantCover[c];
      expect(v >= 0 && v <= 1).toBe(true);
      if (w.oceansExist && w.f.elev[c] < w.seaLevel) expect(v).toBe(0);
    }
    if (!w.reached.firstLandPlants) expect(L.plantCover.every((x) => x === 0)).toBe(true);
  });

  it('saves and loads with life, then continues bit-identically', async () => {
    const exec = new InlineExecutor();
    const bytes = serializeWorld(sim.world);
    const b = Simulation.fromWorld(deserializeWorld(bytes.slice(0)), exec);
    expect(b.fingerprint()).toBe(sim.fingerprint());
    expect(Buffer.from(serializeWorld(b.world)).equals(Buffer.from(bytes))).toBe(true);
    const a = Simulation.fromWorld(deserializeWorld(bytes.slice(0)), exec);
    await a.advanceTo(760e6);
    await b.advanceTo(760e6);
    expect(b.fingerprint()).toBe(a.fingerprint());
    expect(b.world.life!.sp.names).toEqual(a.world.life!.sp.names);
  }, 60000);
});

describe('determinism with life across spans and worker counts', () => {
  it('XS world: inline and 2 workers agree from the first life through radiation', async () => {
    const run = async (helpers: number) => {
      const exec = makeExecutor(helpers);
      executors.push(exec);
      const s = await Simulation.create(defaultSettings('LIFEDET1', 'XS'), exec);
      const out: string[] = [];
      for (const y of [150e6, 300e6, 500e6]) {
        await s.advanceTo(y);
        out.push(`${y}:${s.fingerprint()}:${s.world.life ? s.world.life.sp.n : 0}`);
      }
      return out;
    };
    const a = await run(0);
    const b = await run(2);
    expect(b).toEqual(a);
    // life is there by the last checkpoint and the fingerprints moved
    expect(Number(a[2].split(':')[2])).toBeGreaterThan(1);
    expect(new Set(a.map((x) => x.split(':')[1])).size).toBe(3);
  }, 180000);
});

describe('deep time (size XS, BBBBBBBB to 2 Gyr): transitions, O₂, body size, mass extinctions', () => {
  let sim: Simulation;
  const o2At: [number, number][] = [];
  beforeAll(async () => {
    sim = await Simulation.create(defaultSettings('BBBBBBBB', 'XS'), new InlineExecutor());
    for (let t = 25e6; t <= 2000e6; t += 25e6) {
      await sim.advanceTo(t);
      const L = sim.world.life;
      o2At.push([t, L ? L.o2 : 0]);
      // the body-size cap holds at every step for every living species
      if (L) {
        const cap = logMmax(sim.world, L.o2);
        for (let s = 1; s < L.sp.n; s++) if (L.sp.died[s] < 0) expect(L.sp.logM[s]).toBeLessThanOrEqual(cap + 1e-9);
      }
    }
  }, 240000);

  it('O₂ rises only after life, never falls, and reaches a large share of Earth’s', () => {
    for (let i = 1; i < o2At.length; i++) expect(o2At[i][1]).toBeGreaterThanOrEqual(o2At[i - 1][1]);
    expect(o2At[o2At.length - 1][1]).toBeGreaterThan(0.3);
  });

  it('the great transitions happen in order, and animals only once O₂ ≥ 0.2', () => {
    const w = sim.world;
    const L = w.life!;
    const year = (type: string) => w.events.find((e) => e.type === type)?.year ?? Infinity;
    expect(year('first_life')).toBeLessThan(year('first_land_life'));
    expect(year('first_animals')).toBeLessThan(Infinity);
    expect(year('first_animals')).toBeLessThanOrEqual(year('first_land_animals'));
    // the last checkpoint with O₂ below the animal gate bounds the first animal's birth from below
    let before = 0;
    for (const [t, o] of o2At) if (o < 0.2) before = t;
    for (let s = 1; s < L.sp.n; s++) if (L.sp.kingdom[s] === KINGDOM.animal) expect(L.sp.born[s]).toBeGreaterThan(before);
    // land plants now own the land's cover
    let covered = 0;
    for (let c = 0; c < w.grid.N; c++) if (L.plantCover[c] > 0.3) covered++;
    expect(covered).toBeGreaterThan(0);
  });

  it('mass extinctions link the disasters that caused them, and radiations follow', () => {
    const w = sim.world;
    const L = w.life!;
    const bySeq = new Map(w.events.map((e) => [e.seq, e]));
    const mass = w.events.filter((e) => e.type === 'mass_extinction');
    expect(mass.length).toBeGreaterThan(0);
    for (const m of mass) {
      expect(m.causes?.length ?? 0).toBeGreaterThan(0);
      for (const c of m.causes!) expect(['impact', 'supervolcano', 'glaciation_began']).toContain(bySeq.get(c)?.type);
      expect(Number(m.data.percent)).toBeGreaterThanOrEqual(35);
    }
    // in the recovery after the first one, some daughters are radiation-born into emptied niches
    const t0 = mass[0].year;
    let rad = 0;
    for (let s = 1; s < L.sp.n; s++) if (L.sp.origin[s] === ORIGIN.radiation && L.sp.born[s] >= t0) rad++;
    expect(rad).toBeGreaterThan(0);
    // and species that died in a disaster name it
    let linked = 0;
    for (let s = 1; s < L.sp.n; s++) {
      if ((L.sp.endCause[s] === END.impact || L.sp.endCause[s] === END.volcanism) && L.sp.endRef[s] >= 0) {
        expect(bySeq.get(L.sp.endRef[s])?.type).toMatch(/impact|supervolcano/);
        linked++;
      }
    }
    expect(linked).toBeGreaterThan(0);
  });
});

describe('life survives an early bombardment (session 4 review)', () => {
  // seeds AAAAAAAA and HHHHHHHH lost every species to impacts and flood basalts within a few
  // hundred Myr; life never came back, and a "First people" start reached 4 Gyr empty
  for (const [seed, until] of [['AAAAAAAA', 500e6], ['HHHHHHHH', 900e6]] as const) {
    it(`${seed}: life begins again after a total wipe-out, and the world is alive afterwards`, async () => {
      const sim = await Simulation.create(defaultSettings(seed, 'XS'), new InlineExecutor());
      await sim.advanceTo(until);
      const w = sim.world;
      const L = w.life!;
      expect(L).toBeTruthy();
      let alive = 0;
      for (let s = 1; s < L.sp.n; s++) if (L.sp.died[s] < 0) alive++;
      expect(alive).toBeGreaterThan(0);
      const back = w.events.filter((e) => e.type === 'life_returned');
      expect(back.length).toBeGreaterThan(0);
      // a returned origin is a new root: no parent, abiogenesis, linked to its event
      const s = back[0].actors[0].id;
      expect(L.sp.parent[s]).toBe(0);
      expect(L.sp.origin[s]).toBe(ORIGIN.abiogenesis);
      expect(w.events.filter((e) => e.type === 'first_life')).toHaveLength(1);
    }, 120000);
  }
});
