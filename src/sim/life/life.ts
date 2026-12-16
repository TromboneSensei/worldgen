// The life system (DESIGN.md §3.6): one life tick per tectonic tick, run inline by the scheduler
// after tectonics, disasters and sea level. It owns plant cover (read by climate, hydrology,
// biomes and carbon) and the vegetation pigment (read by the natural-colour view).

import { PI, clamp, dexp, dlog10, dpow } from '../dmath.ts';
import { hash32, hashFloat, streamKey } from '../rng.ts';
import { addEvent, type World } from '../world.ts';
import { NHAB, getRegionGrid, regionClimate, type RegionClimate, type RegionGrid } from './regions.ts';
import { allocateEnergy, climateDist, disperse, isLethal, updatePopulations } from './ecology.ts';
import {
  NGUILD, adapt, allopatric, guildOf, backgroundExtinction, climateCheck, disasterKills, ecological, intelligenceDrift, killEntry, nameSpecies,
  transitions, type LifeCtx,
} from './evolution.ts';
import { scholarPhonology, type Phonology } from './names.ts';
import { END, HIST, KINGDOM, ORIGIN, REALM, REALM_HAB, TROPH, addSpecies, hsvToRgb } from './species.ts';
import { compactEntries, createLife, pushEntry, pushSeries, sortEntries, speciesStarts, type LifeState } from './state.ts';

/** Origin: e-folding wait once a marine region has a habitable temperature (DESIGN.md §3.6). */
export const ORIGIN_TAU = 200e6;
/** Habitable temperature window of the first life, by biochemistry (°C). */
export const ORIGIN_WINDOW: readonly (readonly [number, number])[] = [[0, 80], [-60, 20], [60, 140]];
/** O₂ (PAL) model: production first titrates the crust's reduced sinks, then accumulates. */
export const O2_MAX = 1.25;
export const O2_SINK = 900;
export const O2_K = 2500;
/** Reference production: Earth's present mean, gC per m² per year. */
export const PROD_REF = 150;
/** Plant cover below which land counts as barren for biomes. */
export const BARREN_COVER = 0.1;

const phCache = new Map<string, Phonology>();
function phonologyOf(w: World): Phonology {
  const k = `${w.seed.lo}:${w.seed.hi}`;
  let ph = phCache.get(k);
  if (!ph) {
    ph = scholarPhonology(w.seed);
    phCache.set(k, ph);
  }
  return ph;
}

/** Soft diversity limit for the speciation brake, from the number of regions. */
export function softLimit(R: number): number {
  return 10 * dpow(R, 0.4);
}

/**
 * Optional phase probe for profiling scripts (scripts/lifebench.ts): `mark(name)` is called as each
 * phase of a life tick ends. The simulation never reads a clock; the probe's owner does.
 */
export const lifeProbe: { mark: ((phase: string) => void) | null } = { mark: null };
function mark(phase: string): void {
  if (lifeProbe.mark) lifeProbe.mark(phase);
}

/** Runs one life tick of length dt years. `firstSeq` is the event seq at the start of the tick. */
export function lifeTick(w: World, dt: number, firstSeq: number): void {
  if (!w.oceansExist) return;
  mark('begin');
  const rg = getRegionGrid(w.grid.f);
  const rc = regionClimate(w, rg);
  mark('regionClimate');
  if (!w.life) {
    if (!w.dead) tryOrigin(w, rg, rc, dt);
    if (w.life) finish(w, rg, rc, makeCtx(w, w.life, rg, rc, dt), 0);
    return;
  }
  const L = w.life;
  let cx = makeCtx(w, L, rg, rc, dt);
  // every species died (an early bombardment can sterilize a one-species world): the chemistry
  // that started life is still there, so life can begin again, by the same rule as the first time
  if (cx.S === 0 && !w.dead) {
    sortEntries(L, rg.R);
    compactEntries(L);
    const n0 = L.sp.n;
    tryOrigin(w, rg, rc, dt);
    if (L.sp.n === n0) {
      finish(w, rg, rc, cx, 0);
      return;
    }
    cx = makeCtx(w, L, rg, rc, dt);
    finish(w, rg, rc, cx, 0);
    return;
  }
  sortEntries(L, rg.R);
  let eStart = speciesStarts(L);
  const aliveStart = cx.S;
  mark('ctx+sort');

  if (w.dead) {
    // the world died: life never returns
    for (let i = 0; i < L.nE; i++) killEntry(cx, i, END.worldDeath);
    compactEntries(L);
    finish(w, rg, rc, cx, aliveStart);
    return;
  }

  // 1. catastrophes, then the lethal-climate rule and habitat loss
  disasterKills(cx, firstSeq, eStart);
  const eF = new Float64Array(L.nE);
  climateCheck(cx, eF);
  compactWith(L, eF);
  mark('disasters+climateCheck');
  // 2. energy flow and populations
  const en = allocateEnergy(L, rg, rc, eF);
  mark('allocateEnergy');
  updatePopulations(L, en, dt, (i) => {
    cx.lossCause[L.eSp[i]] = END.energy;
    cx.lossRef[L.eSp[i]] = -1;
  });
  compactEntries(L);
  updateOxygen(w, L, en.capturedByHab, cx.dtMyr);
  mark('populations');
  // 3. adaptation, then dispersal
  eStart = speciesStarts(L);
  adapt(cx, eStart);
  mark('adapt');
  disperse(L, rg, rc, cx.key, cx.tick, cx.dtMyr, eStart);
  mark('disperse');
  sortEntries(L, rg.R);
  mark('sort');
  // 4. speciation
  eStart = speciesStarts(L);
  allopatric(cx, eStart);
  mark('allopatric');
  sortEntries(L, rg.R);
  eStart = speciesStarts(L);
  mark('sort');
  ecological(cx, en, eStart);
  mark('ecological');
  transitions(cx, eStart);
  intelligenceDrift(cx, eStart);
  backgroundExtinction(cx, eStart);
  mark('transitions+extinction');
  // the lethal rule holds at every tick's end: when adaptation pulls T_opt toward the range mean,
  // the range's extreme edges can fall outside 2.5 tolerances and those populations die there
  for (let i = 0; i < L.nE; i++) {
    if (!(L.eN[i] > 0)) continue;
    const s = L.eSp[i], r = L.eReg[i];
    if (isLethal(L.sp, s, rc.T[r * NHAB + REALM_HAB[L.sp.realm[s]]], rc.mana[r])) {
      killEntry(cx, i, END.climate);
    }
  }
  compactEntries(L);
  sortEntries(L, rg.R);
  mark('lethalSweep');
  finish(w, rg, rc, cx, aliveStart);
  mark('plantCover');
}

function makeCtx(w: World, L: LifeState, rg: RegionGrid, rc: RegionClimate, dt: number): LifeCtx {
  let S = 0;
  const Sg: number[] = new Array(NGUILD).fill(0);
  for (let s = 1; s < L.sp.n; s++) {
    if (L.sp.died[s] >= 0) continue;
    S++;
    Sg[guildOf(L.sp, s)]++;
  }
  return {
    w,
    L,
    rg,
    rc,
    key: streamKey(w.seed, 'life'),
    tick: w.geoTicks,
    t: w.t,
    dt,
    dtMyr: dt / 1e6,
    ph: phonologyOf(w),
    Ssoft: softLimit(rg.R),
    S,
    Sg,
    nStart: L.sp.n,
    lossCause: new Uint8Array(L.sp.n + 64),
    lossRef: new Int32Array(L.sp.n + 64).fill(-1),
    births: 0,
    birthClades: [],
    regionLP: new Uint8Array(0),
  };
}

function compactWith(L: LifeState, eF: Float64Array): void {
  let j = 0;
  for (let i = 0; i < L.nE; i++) {
    if (!(L.eN[i] > 0)) continue;
    L.eSp[j] = L.eSp[i];
    L.eReg[j] = L.eReg[i];
    L.eN[j] = L.eN[i];
    L.eIso[j] = L.eIso[i];
    eF[j] = eF[i];
    j++;
  }
  L.nE = j;
}

/** O₂ rises with cumulative producer production once the crust's oxygen sinks are used up. */
function updateOxygen(w: World, L: LifeState, captured: Float64Array, dtMyr: number): void {
  const Rm = w.params.radiusKm * 1000;
  const ref = 4 * PI * Rm * Rm * PROD_REF;
  let tot = 0;
  for (let h = 0; h < NHAB; h++) tot += captured[h];
  L.prodC += (tot / ref) * dtMyr;
  const x = L.prodC - O2_SINK;
  L.o2 = x > 0 ? O2_MAX * (1 - dexp(-x / O2_K)) : 0.01 * (L.prodC / O2_SINK);
}

// ---------------------------------------------------------------- origin

function originBiochem(w: World): number {
  const odd = w.params.oddness;
  const key = streamKey(w.seed, 'life.biochem');
  if (odd < 0.5 || hashFloat(key, 1) >= (odd - 0.4) * 1.2) return 0;
  return hashFloat(key, 2) < 0.5 ? 1 : 2;
}

function tryOrigin(w: World, rg: RegionGrid, rc: RegionClimate, dt: number): void {
  const key = streamKey(w.seed, 'life.origin');
  let bio = originBiochem(w);
  const cands = (b: number) => {
    const [lo, hi] = ORIGIN_WINDOW[b];
    const out: number[] = [];
    for (let r = 0; r < rg.R; r++) {
      const i = r * NHAB;
      if (rc.area[i] > 0 && rc.T[i] > lo && rc.T[i] < hi && rc.npp[i] > 0) out.push(r);
    }
    return out;
  };
  let list = cands(bio);
  if (!list.length && bio !== 0) {
    bio = 0;
    list = cands(0);
  }
  if (!list.length) return;
  if (hashFloat(key, w.geoTicks) >= 1 - dexp(-dt / ORIGIN_TAU)) return;
  // the richest shallow waters are the likeliest cradle
  let tot = 0;
  for (const r of list) tot += rc.npp[r * NHAB];
  let x = hashFloat(key, w.geoTicks, 1) * tot;
  let r0 = list[list.length - 1];
  for (const r of list) {
    x -= rc.npp[r * NHAB];
    if (x < 0) {
      r0 = r;
      break;
    }
  }
  const again = w.life !== null;
  const L = w.life ?? createLife(w.grid.N);
  w.life = L;
  const sp = L.sp;
  const s = addSpecies(sp);
  const odd = w.params.oddness;
  sp.parent[s] = 0;
  sp.genus[s] = s;
  sp.clade[s] = s;
  sp.born[s] = w.t;
  sp.origin[s] = ORIGIN.abiogenesis;
  sp.kingdom[s] = KINGDOM.microbe;
  sp.realm[s] = REALM.marine;
  sp.troph[s] = TROPH.producer;
  sp.biochem[s] = bio;
  sp.plan[s] = 0;
  sp.logM[s] = -12;
  sp.Topt[s] = rc.T[r0 * NHAB];
  sp.Ttol[s] = 6;
  sp.Popt[s] = 3;
  sp.Ptol[s] = 1;
  sp.disp[s] = 1;
  sp.repro[s] = 1;
  sp.magic[s] = w.params.magic * 0.5 * hashFloat(key, 3);
  sp.odd[s] = odd;
  // cyanobacterial blue-green, or on odd worlds any colour (purple retinal, black, red)
  if (hashFloat(key, 4) < odd) {
    sp.hue[s] = 360 * hashFloat(key, 5);
    sp.sat[s] = 0.5 + 0.4 * hashFloat(key, 6);
    sp.val[s] = hashFloat(key, 7) < 0.15 ? 0.2 : 0.45;
  } else {
    sp.hue[s] = 165;
    sp.sat[s] = 0.6;
    sp.val[s] = 0.45;
  }
  sp.nameSeed[s] = hash32(key, 8) & 0x7fffffff;
  const cx = makeCtx(w, L, rg, rc, dt);
  nameSpecies(cx, s);
  // the founding population fills its cradle and the neighbouring shallows it can live in, so a
  // single local catastrophe does not end life the tick it begins
  pushEntry(L, s, r0, 1e6);
  for (let q = rg.nbrStart[r0]; q < rg.nbrStart[r0 + 1]; q++) {
    const n = rg.nbr[q];
    const T = rc.T[n * NHAB];
    if (rc.area[n * NHAB] > 0 && rc.npp[n * NHAB] > 0 && Math.abs(T - sp.Topt[s]) < 2 * sp.Ttol[s]) pushEntry(L, s, n, 1e5);
  }
  sortEntries(L, rg.R);
  if (!again) w.reached.firstLife = w.t;
  addEvent(w, again ? 'life_returned' : 'first_life', { name: sp.names[s], biochem: bio }, [{ kind: 'species', id: s }], [{ cell: rg.centerCell[r0] }]);
  w.events[w.events.length - 1].tier = 'A';
}

// ---------------------------------------------------------------- end of tick

function finish(w: World, rg: RegionGrid, rc: RegionClimate, cx: LifeCtx, aliveStart: number): void {
  const L = w.life!;
  const sp = L.sp;
  // totals and global extinctions
  for (let s = 1; s < sp.n; s++) {
    sp.pop[s] = 0;
    sp.nReg[s] = 0;
  }
  for (let i = 0; i < L.nE; i++) {
    sp.pop[L.eSp[i]] += L.eN[i];
    sp.nReg[L.eSp[i]]++;
  }
  let alive = 0, deaths = 0;
  const slot = L.ticks % HIST;
  for (let s = 1; s < sp.n; s++) {
    if (sp.died[s] >= 0) continue;
    if (sp.nReg[s] === 0) {
      sp.died[s] = w.t;
      sp.endCause[s] = s < cx.lossCause.length && cx.lossCause[s] ? cx.lossCause[s] : END.decline;
      sp.endRef[s] = s < cx.lossRef.length ? cx.lossRef[s] : -1;
      sp.hist[s * HIST + slot] = 0;
      deaths++;
      continue;
    }
    alive++;
    if (sp.pop[s] > sp.popPeak[s]) sp.popPeak[s] = sp.pop[s];
    sp.hist[s * HIST + slot] = clamp(Math.round(10 * dlog10(1 + sp.pop[s])), 1, 255);
  }
  L.ticks++;
  lifeEvents(w, L, cx, aliveStart, alive, deaths);
  pushSeries(L, w.t, alive, cx.births, deaths);
  mark('totals+events');
  plantCoverAndPigment(w, L, rg, rc, cx.dtMyr * 1e6);
}

/**
 * Vegetation replaces itself over centuries (DESIGN.md §3.6, historic era): with ticks shorter
 * than COVER_SMOOTH_MAX_DT the plant cover relaxes toward the producers' cover with this time
 * constant instead of jumping to it, so a change in which producers lead a region does not swap a
 * forest for scrub in one century. Deep-time ticks are unaffected.
 */
export const COVER_TAU = 500;
export const COVER_SMOOTH_MAX_DT = 1e5;

/** Mass extinctions and adaptive radiations, from the last few ticks. */
function lifeEvents(w: World, L: LifeState, cx: LifeCtx, aliveStart: number, alive: number, deaths: number): void {
  L.recent.push([w.t, aliveStart, deaths, cx.births]);
  if (L.recent.length > 4) L.recent.shift();
  L.boost = 1 + (L.boost - 1) * dexp(-cx.dtMyr / 15);
  // mass extinction: ≥ 35 % of species lost within three ticks (7.5 Myr), and standing diversity
  // down by a quarter (so fast turnover in a crowded guild is not mistaken for one)
  const win = L.recent.slice(-3);
  const start = win[0][1];
  let lost = 0;
  for (const x of win) lost += x[2];
  const t0 = win[0][0] - cx.dt;
  L.recentCauses = L.recentCauses.filter((c) => c.year > t0);
  if (start >= 10 && lost >= Math.max(8, 0.35 * start) && start - alive >= 0.25 * start && (L.lastMassExt < 0 || w.t - L.lastMassExt > 25e6)) {
    const causes = L.recentCauses.map((c) => c.seq);
    for (let e = w.events.length - 1; e >= 0 && w.events[e].year > t0; e--) {
      if (w.events[e].type === 'glaciation_began') causes.push(w.events[e].seq);
    }
    causes.sort((a, b) => a - b);
    addEvent(w, 'mass_extinction', { lost, percent: Math.round((100 * lost) / start), survivors: alive });
    const ev = w.events[w.events.length - 1];
    ev.tier = 'A';
    if (causes.length) ev.causes = causes;
    L.lastMassExt = w.t;
    L.boost = 4;
    L.recent = [];
  }
  // adaptive radiation: many new species within four ticks, mostly one clade
  let births = 0;
  for (const x of L.recent) births += x[3];
  if (births >= Math.max(10, 0.3 * alive) && (L.lastRadiation < 0 || w.t - L.lastRadiation > 50e6) && cx.birthClades.length) {
    const count = new Map<number, number>();
    for (const c of cx.birthClades) count.set(c, (count.get(c) ?? 0) + 1);
    let best = -1, bn = 0;
    for (const [c, n] of [...count.entries()].sort((a, b) => a[0] - b[0])) if (n > bn) { bn = n; best = c; }
    addEvent(w, 'adaptive_radiation', { births, clade: L.sp.names[best].split(' ')[0] }, [{ kind: 'species', id: best }]);
    w.events[w.events.length - 1].tier = 'A';
    L.lastRadiation = w.t;
  }
}

/**
 * Plant cover and pigment per cell. A land cell is covered by the land producers present in its
 * region, each by its fitness to that cell's own climate (so mountains and deserts inside a region
 * stay sparse): cover = 1 − Π(1 − f). Its pigment is the biomass-weighted colour of those
 * producers; sea cells take their region's dominant marine producer.
 */
export function plantCoverAndPigment(w: World, L: LifeState, rg: RegionGrid, rc: RegionClimate, dt = Infinity): void {
  const g = w.grid;
  const f = w.f;
  const sp = L.sp;
  const Lv = w.oceansExist ? w.seaLevel : -Infinity;
  const smooth = dt < COVER_SMOOTH_MAX_DT;
  const prev = smooth ? L.plantCover.slice() : null;
  const cover = L.plantCover;
  const pig = L.pigment;
  cover.fill(0);
  pig.fill(0);
  // per region: up to four land producers and the top marine producer, by biomass
  const R = rg.R;
  const top = new Int32Array(R * 4).fill(-1);
  const topB = new Float64Array(R * 4);
  const sea = new Int32Array(R).fill(-1);
  const seaB = new Float64Array(R);
  // per producer present, once: body mass (for biomass) and its pigment as RGB (the same values
  // the per-entry and per-cell calls would give)
  const mass = new Float64Array(sp.n);
  const rgbS = new Float64Array(sp.n * 3);
  const tmp = [0, 0, 0];
  for (let i = 0; i < L.nE; i++) {
    const s = L.eSp[i];
    if (sp.troph[s] !== TROPH.producer) continue;
    if (mass[s] === 0) {
      mass[s] = dexp(sp.logM[s] * 2.302585092994046);
      hsvToRgb(sp.hue[s], sp.sat[s], sp.val[s], tmp);
      rgbS[s * 3] = tmp[0];
      rgbS[s * 3 + 1] = tmp[1];
      rgbS[s * 3 + 2] = tmp[2];
    }
    const r = L.eReg[i];
    const bm = L.eN[i] * mass[s];
    if (sp.realm[s] === REALM.land) {
      let k = 4;
      while (k > 0 && (top[r * 4 + k - 1] < 0 || topB[r * 4 + k - 1] < bm)) k--;
      if (k < 4) {
        for (let j = 3; j > k; j--) {
          top[r * 4 + j] = top[r * 4 + j - 1];
          topB[r * 4 + j] = topB[r * 4 + j - 1];
        }
        top[r * 4 + k] = s;
        topB[r * 4 + k] = bm;
      }
    } else if (sp.realm[s] === REALM.marine && bm > seaB[r]) {
      seaB[r] = bm;
      sea[r] = s;
    }
  }
  for (let c = 0; c < g.N; c++) {
    const r = rg.cellRegion[c];
    if (f.elev[c] < Lv) {
      const s = sea[r];
      if (s >= 0) {
        pig[c * 3] = rgbS[s * 3];
        pig[c * 3 + 1] = rgbS[s * 3 + 1];
        pig[c * 3 + 2] = rgbS[s * 3 + 2];
      }
      continue;
    }
    if (top[r * 4] < 0 || f.ice[c] > 0.5 || f.lake[c] > 0.5) continue;
    const T = f.tempMean[c];
    const logP = dlog10(1 + (f.precip[c] > 0 ? f.precip[c] : 0));
    let miss = 1, wr = 0, wg = 0, wb = 0, wt = 0;
    for (let k = 0; k < 4; k++) {
      const s = top[r * 4 + k];
      if (s < 0) break;
      const fit = dexp(-climateDist(sp, s, T, logP));
      miss *= 1 - fit;
      const wgt = fit * (k === 0 ? 2 : 1);
      wr += wgt * rgbS[s * 3];
      wg += wgt * rgbS[s * 3 + 1];
      wb += wgt * rgbS[s * 3 + 2];
      wt += wgt;
    }
    cover[c] = 1 - miss;
    if (wt > 0) {
      pig[c * 3] = Math.round(wr / wt);
      pig[c * 3 + 1] = Math.round(wg / wt);
      pig[c * 3 + 2] = Math.round(wb / wt);
    }
  }
  if (prev) {
    const k = 1 - dexp(-dt / COVER_TAU);
    for (let c = 0; c < g.N; c++) cover[c] = prev[c] + (cover[c] - prev[c]) * k;
  }
  void rc;
}

/** Living species count. */
export function aliveCount(L: LifeState): number {
  let n = 0;
  for (let s = 1; s < L.sp.n; s++) if (L.sp.died[s] < 0) n++;
  return n;
}

