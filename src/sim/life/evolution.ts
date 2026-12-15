// Evolution (DESIGN.md §3.6): new species (allopatric, ecological, the great transitions),
// adaptation, intelligence, disaster kills and background extinction.

import { clamp, dexp, dlog, dlog10 } from '../dmath.ts';
import { Rng, hash32, hashFloat } from '../rng.ts';
import { addEvent, type World } from '../world.ts';
import { NHAB, type RegionClimate, type RegionGrid } from './regions.ts';
import { POOLS, POOL_OF, POOL_UP, founderN, isLethal, type EnergyField } from './ecology.ts';
import { epithet, genusName, type Phonology } from './names.ts';
import {
  END, KINGDOM, ODD_PLANS, ORIGIN, PLANS, REALM, REALM_HAB, TROPH, addSpecies, copyTraits, type SpeciesTable,
} from './species.ts';
import { pushEntry, type LifeState } from './state.ts';

/** Isolation (years) after which a cut-off range component becomes a daughter species. */
export const ISO_YEARS = 1.5e6;
/** A component needs this share of the species' population to speciate. */
export const ISO_MIN_SHARE = 0.01;
/** Ecological speciation rate per species, per Myr, at full unused energy (DESIGN.md §3.6). */
export const ECO_RATE = 0.02;
/**
 * Background lineage splitting per species per Myr (niche partitioning, sexual selection): keeps
 * speciation going in saturated habitats, so diversity settles where it balances background
 * extinction instead of draining away.
 */
export const SPLIT_RATE = 0.012;
/**
 * Global kill share of every notable disaster is scaled by this (session 4 review: extinction was
 * a little too frequent for watching a world, about one mass extinction per 100 Myr on EARTH002).
 */
export const DISASTER_SCALE = 0.75;
/** Background extinction per species per Myr at the soft diversity limit. */
export const BG_EXTINCTION = 0.0035;
/** Share of the soft diversity limit each habitat holds (marine, freshwater, land). */
export const HAB_SHARE = [0.35, 0.15, 0.5] as const;
/** Share of a habitat's limit each guild holds (producers, decomposers, plant-eaters, predators, top predators). */
export const GUILD_SHARE = [0.3, 0.08, 0.32, 0.2, 0.1] as const;
/** Guild pool of each trophic role (omnivores count with the plant-eaters). */
const GUILD_POOL = [0, 1, 2, 2, 3, 4] as const;

/** Share of a guild's limit held by microbes (their lineages are counted coarsely). */
export const MICROBE_SHARE = 0.7;
/** Typical temperature tolerance (°C, one σ) by kingdom, widened by oddness; and precipitation (log10). */
export const TTOL_TYPICAL = [6, 5, 6, 4] as const;
export const PTOL_TYPICAL = 0.35;
export const NGUILD = NHAB * POOLS * 2;

/** Guild index of species s: habitat × trophic pool × grade (microbial or multicellular). */
export function guildOf(sp: SpeciesTable, s: number): number {
  return (REALM_HAB[sp.realm[s]] * POOLS + GUILD_POOL[sp.troph[s]]) * 2 + (sp.kingdom[s] === KINGDOM.microbe ? 0 : 1);
}
/** O₂ (PAL) gates. */
export const O2_SEAWEED = 0.05;
export const O2_LAND_PLANTS = 0.1;
export const O2_ANIMALS = 0.2;
/** Intelligence that makes a species sapient (DESIGN.md §3.6). */
export const SAPIENCE = 0.8;

export interface LifeCtx {
  w: World;
  L: LifeState;
  rg: RegionGrid;
  rc: RegionClimate;
  key: number;
  tick: number;
  t: number;
  dt: number;
  dtMyr: number;
  ph: Phonology;
  /** Soft diversity limit (speciation brake). */
  Ssoft: number;
  /** Living species at the start of the tick, and per guild (guildOf). */
  S: number;
  Sg: number[];
  /** Species ids below this existed at the start of the tick. */
  nStart: number;
  /** Per species: cause and event of the latest local loss this tick (for the end cause). */
  lossCause: Uint8Array;
  lossRef: Int32Array;
  births: number;
  /** Clade of each birth this tick (radiation detection). */
  birthClades: number[];
  /** Regions with land producers (transitions). */
  regionLP: Uint8Array;
}

/** Diversity of guild g relative to its soft limit. */
export function crowding(cx: LifeCtx, g: number): number {
  const hp = g >> 1;
  return cx.Sg[g] / (cx.Ssoft * HAB_SHARE[(hp / POOLS) | 0] * GUILD_SHARE[hp % POOLS] * (g & 1 ? 1 : MICROBE_SHARE));
}

/**
 * Speciation brake 1/(1 + x²), x = species in the guild over its soft limit: diversity is limited
 * per guild (habitat × trophic pool), so crowded seaweeds do not stop land predators radiating.
 */
export function brake(cx: LifeCtx, g: number): number {
  const x = crowding(cx, g);
  return 1 / (1 + x * x);
}

/** log10 of the largest body mass O₂ and gravity allow, M_max = 10^(4 + 2·O₂)/g² kg. */
export function logMmax(w: World, o2: number): number {
  return 4 + 2 * (o2 < 1.3 ? o2 : 1.3) - 2 * dlog10(w.params.gravity);
}

const MASS_RANGE: readonly (readonly [number, number])[] = [[-15, -7], [-5, 99], [-8, 1], [-6, 99]];

/** r-selection from body size: r ∝ M^−0.25, mapped to 0..1. */
function reproFromMass(logM: number): number {
  return clamp((1.5 - 0.25 * logM) / 4.5, 0, 1);
}

function setLoss(cx: LifeCtx, s: number, cause: number, ref = -1): void {
  cx.lossCause[s] = cause;
  cx.lossRef[s] = ref;
}

/** Records a loss cause for an entry and empties it. */
export function killEntry(cx: LifeCtx, i: number, cause: number, ref = -1): void {
  const L = cx.L;
  if (L.eN[i] > 0) setLoss(cx, L.eSp[i], cause, ref);
  L.eN[i] = 0;
}

/** Names a species: a new genus name if it founds a genus, else the genus' name plus an epithet. */
export function nameSpecies(cx: LifeCtx, s: number): void {
  const sp = cx.L.sp;
  const used = usedNames(cx.L);
  let gen: string, genGloss: string;
  if (sp.genus[s] === s) {
    // a new genus never reuses another genus's name
    let a = 0;
    do [gen, genGloss] = genusName(cx.w.seed, cx.ph, sp, s, a++);
    while (used.genera.has(gen) && a < 16);
    used.genera.add(gen);
  } else {
    const g = sp.genus[s];
    gen = sp.names[g].split(' ')[0];
    genGloss = sp.glosses[g].split(' · ')[1] ?? '';
  }
  // binomials are unique over the whole tree of life
  let a = 0, ep: string, epGloss: string;
  do [ep, epGloss] = epithet(cx.w.seed, cx.ph, sp, s, a++);
  while (used.species.has(`${gen} ${ep}`) && a < 16);
  sp.names[s] = `${gen} ${ep}`;
  sp.glosses[s] = `${epGloss} · ${genGloss}`;
  used.species.add(sp.names[s]);
}

/** Names already given (a cache rebuilt from the table after a load: names are deterministic). */
function usedNames(L: LifeState): { species: Set<string>; genera: Set<string> } {
  if (!L.usedNames) {
    const species = new Set<string>(), genera = new Set<string>();
    const sp = L.sp;
    for (let s = 1; s < sp.n; s++) {
      if (!sp.names[s]) continue;
      species.add(sp.names[s]);
      if (sp.genus[s] === s) genera.add(sp.names[s].split(' ')[0]);
    }
    L.usedNames = { species, genera };
  }
  return L.usedNames;
}

export interface DaughterOpts {
  cause: number;
  ref?: number;
  newGenus?: boolean;
  newClade?: boolean;
  /** Changes applied before drift is clamped (realm, trophic role, niche pulls). */
  shape?: (sp: SpeciesTable, d: number, rng: Rng) => void;
}

/** Creates a daughter of `parent` with inherited, drifted traits (no occupancy yet). */
export function makeDaughter(cx: LifeCtx, parent: number, o: DaughterOpts): number {
  const sp = cx.L.sp;
  const d = addSpecies(sp);
  copyTraits(sp, parent, d);
  sp.parent[d] = parent;
  sp.born[d] = cx.t;
  sp.origin[d] = o.cause;
  sp.originRef[d] = o.ref ?? -1;
  sp.genus[d] = o.newGenus || o.newClade ? d : sp.genus[parent];
  sp.clade[d] = o.newClade ? d : sp.clade[parent];
  const rng = new Rng(hash32(cx.key, 0xda, d));
  sp.nameSeed[d] = rng.u32() & 0x7fffffff;
  // inherited drift, σ = 0.1·(1 + 2·oddness), on each trait's natural scale
  const sig = 0.1 * (1 + 2 * sp.odd[d]);
  sp.Topt[d] += rng.normal() * sig * 20;
  // tolerances drift around their grade's typical breadth (a generalist pays in peak fitness in
  // nature; here breadth reverts toward the typical value so niches stay distinct)
  const typT = TTOL_TYPICAL[sp.kingdom[d]] * (1 + sp.odd[d]);
  sp.Ttol[d] = typT * dexp(0.6 * dlog(sp.Ttol[d] / typT) + rng.normal() * sig * 1.5);
  sp.Popt[d] += rng.normal() * sig;
  sp.Ptol[d] = PTOL_TYPICAL * dexp(0.6 * dlog(sp.Ptol[d] / PTOL_TYPICAL) + rng.normal() * sig * 1.5);
  // body size diffuses away from its floor, with a slight upward drift in multicellular grades (Cope's rule)
  sp.logM[d] += rng.normal() * sig * 4 + (sp.kingdom[d] === KINGDOM.animal || sp.kingdom[d] === KINGDOM.plant ? 0.15 : 0);
  sp.disp[d] *= dexp(rng.normal() * sig * 2);
  const worldMagic = cx.w.params.magic;
  sp.magic[d] = worldMagic > 0 ? clamp(sp.magic[d] + rng.normal() * sig * 2 * worldMagic, 0, worldMagic) : 0;
  sp.odd[d] = clamp(sp.odd[d] + rng.normal() * sig * 0.5, 0, 1);
  sp.hue[d] += rng.normal() * sig * 150 * (0.3 + sp.odd[d]);
  sp.sat[d] = clamp(sp.sat[d] + rng.normal() * sig * 0.5, 0.15, 0.95);
  sp.val[d] = clamp(sp.val[d] + rng.normal() * sig * 0.5, 0.15, 0.9);
  if (rng.float() < 0.08 * (1 + sp.odd[d])) sp.plan[d] = pickPlan(sp.kingdom[d], sp.odd[d], rng);
  if (o.shape) o.shape(sp, d, rng);
  // a producer's pigment is held near the colour that best uses its light: drift, pulled back
  if (sp.troph[d] === TROPH.producer) {
    const target = photoHue(sp, sp.realm[d]);
    const dh = ((((target - sp.hue[d]) % 360) + 540) % 360) - 180;
    sp.hue[d] += PIGMENT_PULL * dh;
    sp.sat[d] += PIGMENT_PULL * (0.55 - sp.sat[d]);
    sp.val[d] += PIGMENT_PULL * (0.45 - sp.val[d]);
  }
  const k = sp.kingdom[d];
  if (k === KINGDOM.animal) {
    sp.intel[d] = clamp(sp.intel[d] + rng.normal() * sig * 0.15, 0, 1);
    sp.social[d] = clamp(sp.social[d] + rng.normal() * sig * 1.5, 0, 1);
    sp.domest[d] = clamp(sp.domest[d] + rng.normal() * sig * 2, 0, 1);
    if (!sp.manip[d] && rng.float() < 0.03) sp.manip[d] = 1;
    else if (sp.manip[d] && rng.float() < 0.04) sp.manip[d] = 0;
  } else {
    sp.intel[d] = 0;
    sp.social[d] = 0;
    sp.manip[d] = 0;
    sp.domest[d] = k === KINGDOM.plant ? clamp(sp.domest[d] + rng.normal() * sig * 2, 0, 1) : 0;
  }
  clampTraits(cx, d);
  nameSpecies(cx, d);
  cx.births++;
  cx.birthClades.push(sp.clade[d]);
  return d;
}

/** Share of the gap to the light-optimal pigment a producer closes at each speciation. */
export const PIGMENT_PULL = 0.3;

/**
 * The pigment hue photosynthesis settles on in a realm: the first life's colour in the water
 * (blue-green on Earth-like worlds, anything on odd ones) and 60° toward the yellow on land, where
 * the light is not filtered by water (green, for a blue-green start).
 */
export function photoHue(sp: SpeciesTable, realm: number): number {
  return realm === REALM.land ? sp.hue[1] - 60 : sp.hue[1];
}

export function pickPlan(kingdom: number, odd: number, rng: Rng): number {
  const n = PLANS[kingdom].length;
  for (let tries = 0; tries < 8; tries++) {
    const p = rng.int(n);
    if (!ODD_PLANS[kingdom].includes(p) || odd >= 0.4) return p;
  }
  return 0;
}

export function clampTraits(cx: LifeCtx, d: number): void {
  const sp = cx.L.sp;
  const k = sp.kingdom[d];
  const [lo, hi0] = MASS_RANGE[k];
  const hi = Math.min(hi0, logMmax(cx.w, cx.L.o2));
  sp.logM[d] = clamp(sp.logM[d], lo, hi > lo ? hi : lo);
  sp.Ttol[d] = clamp(sp.Ttol[d], 2, 30);
  sp.Ptol[d] = clamp(sp.Ptol[d], 0.15, 1.2);
  sp.Popt[d] = clamp(sp.Popt[d], 0.5, 4);
  sp.disp[d] = clamp(sp.disp[d], sp.realm[d] === REALM.air ? 1 : 0.1, sp.realm[d] === REALM.air ? 6 : 4);
  sp.repro[d] = reproFromMass(sp.logM[d]);
}

// ---------------------------------------------------------------- disasters

/**
 * Global kill fraction of an impact of diameter D km, before vulnerability: ~0.4 for a
 * Chicxulub-sized 10 km body, ~0.03 at 5 km (common, and survivable), ~0.9 at 15 km.
 */
export function impactKill(D: number): number {
  const x = D / 12;
  const x2 = x * x;
  return 1 - dexp(-x2 * x2);
}

/** Vulnerability of a species to a global catastrophe (0..1). */
export function vulnerability(sp: SpeciesTable, s: number, marineBias: number): number {
  const base = [0.05, 0.35, 0.3, 0.9][sp.kingdom[s]]; // spores and seeds carry small plants through
  const size = 1 + 0.15 * (sp.logM[s] > 0 ? sp.logM[s] : 0);
  const range = 0.6 + 0.8 / (1 + sp.nReg[s] / 10);
  const realm = sp.realm[s] === REALM.marine ? marineBias : 1;
  return clamp(base * size * range * realm, 0, 1);
}

/**
 * Direct effects of the notable disasters of this tick: impacts and supervolcanoes empty the
 * regions they strike, and kill a share of all species worldwide (impact winters, flood-basalt
 * warming and ocean anoxia), weighted toward large, land-bound and narrow-ranged species. The
 * short-lived climate forcings themselves are far below a 2.5 Myr tick, so they act here.
 */
export function disasterKills(cx: LifeCtx, firstSeq: number, eStart: Int32Array): void {
  const { w, L, rg } = cx;
  const sp = L.sp;
  for (let e = w.events.length - 1; e >= 0; e--) {
    const ev = w.events[e];
    if (ev.seq < firstSeq) break;
    let k = 0, cause = 0, marineBias = 1, localRings = 0;
    if (ev.type === 'impact') {
      const D = Number(ev.data.diameterKm);
      k = impactKill(D);
      cause = END.impact;
      localRings = D >= 10 ? 1 : 0;
      if (D >= 3) L.recentCauses.push({ seq: ev.seq, year: ev.year });
    } else if (ev.type === 'supervolcano') {
      const vei = Number(ev.data.vei);
      if (ev.data.floodBasalt) {
        // the disaster table logs ~1 flood basalt per 10 Myr; only the largest (VEI ≥ 12.5, a few
        // per Gyr) kill on a Permian scale
        k = clamp(0.35 * (vei - 11.5), 0, 0.8);
        marineBias = 1.3;
      } else k = 0.03;
      cause = END.volcanism;
      localRings = 1;
      L.recentCauses.push({ seq: ev.seq, year: ev.year });
    } else continue;
    // ground zero
    const cell = ev.places[0]?.cell ?? -1;
    if (cell >= 0) {
      const r0 = rg.cellRegion[cell];
      const hit = new Set<number>([r0]);
      if (localRings) for (let q = rg.nbrStart[r0]; q < rg.nbrStart[r0 + 1]; q++) hit.add(rg.nbr[q]);
      for (let i = 0; i < L.nE; i++) if (hit.has(L.eReg[i]) && sp.realm[L.eSp[i]] !== REALM.marine) killEntry(cx, i, cause, ev.seq);
    }
    k *= DISASTER_SCALE;
    if (k <= 0.001) continue;
    for (let s = 1; s < cx.nStart; s++) {
      if (sp.died[s] >= 0 || eStart[s + 1] <= eStart[s]) continue;
      const p = k * vulnerability(sp, s, marineBias);
      if (hashFloat(cx.key ^ 0x5eed, s, ev.seq) < p) {
        for (let i = eStart[s]; i < eStart[s + 1]; i++) killEntry(cx, i, cause, ev.seq);
      }
    }
  }
}

/** The lethal rule and habitat loss, before energy is shared. Writes fitness into eF. */
export function climateCheck(cx: LifeCtx, eF: Float64Array): void {
  const { L, rc } = cx;
  const sp = L.sp;
  for (let i = 0; i < L.nE; i++) {
    if (!(L.eN[i] > 0)) continue;
    const s = L.eSp[i];
    const r = L.eReg[i];
    const h = r * NHAB + REALM_HAB[sp.realm[s]];
    if (!(rc.area[h] > 0)) {
      killEntry(cx, i, END.habitat);
      continue;
    }
    if (isLethal(sp, s, rc.T[h], rc.mana[r])) {
      killEntry(cx, i, END.climate);
      continue;
    }
    const zt = (rc.T[h] - sp.Topt[s]) / sp.Ttol[s];
    let dd = 0.5 * zt * zt;
    if (sp.realm[s] >= REALM.land) {
      const zp = (rc.logP[h] - sp.Popt[s]) / sp.Ptol[s];
      dd += 0.5 * zp * zp;
    }
    eF[i] = dexp(-dd) * (1 + sp.magic[s] * rc.mana[r]);
  }
}

// ---------------------------------------------------------------- adaptation, intelligence

/** Slow adaptation of T_opt and logP_opt toward the climate a species actually lives in. */
export function adapt(cx: LifeCtx, eStart: Int32Array): void {
  const { L, rc } = cx;
  const sp = L.sp;
  // T_opt += 0.05·(T̄ − T_opt)·dt/100 kyr, integrated exactly over the tick
  const k = 1 - dexp((-0.05 * cx.dt) / 1e5);
  for (let s = 1; s < sp.n; s++) {
    const a = eStart[s], b = eStart[s + 1];
    if (b <= a) continue;
    let wt = 0, tt = 0, pp = 0;
    for (let i = a; i < b; i++) {
      const n = L.eN[i];
      if (!(n > 0)) continue;
      // the mean over the occupied regions (each region one vote)
      const h = L.eReg[i] * NHAB + REALM_HAB[sp.realm[s]];
      wt += 1;
      tt += rc.T[h];
      pp += rc.logP[h];
    }
    if (wt <= 0) continue;
    sp.Topt[s] += (tt / wt - sp.Topt[s]) * k;
    if (sp.realm[s] >= REALM.land) sp.Popt[s] += (pp / wt - sp.Popt[s]) * k;
  }
}

/** Eligible for the intelligence drift: social land omnivores and carnivores with hands, M ≥ 10 kg. */
export function intelligenceEligible(sp: SpeciesTable, s: number): boolean {
  return (
    sp.kingdom[s] === KINGDOM.animal &&
    (sp.troph[s] === TROPH.omnivore || sp.troph[s] === TROPH.carnivore) &&
    sp.manip[s] === 1 &&
    sp.logM[s] >= 1 &&
    sp.social[s] >= 0.5 &&
    (sp.realm[s] === REALM.land || sp.realm[s] === REALM.air)
  );
}

export function intelligenceDrift(cx: LifeCtx, eStart: Int32Array): void {
  const { L, w } = cx;
  const sp = L.sp;
  for (let s = 1; s < sp.n; s++) {
    if (sp.died[s] >= 0 || eStart[s + 1] <= eStart[s] || !intelligenceEligible(sp, s)) continue;
    sp.intel[s] = clamp(sp.intel[s] + 0.002 * (cx.dt / 1e5) * (1 + sp.social[s]), 0, 1);
    if (sp.intel[s] >= SAPIENCE && sp.sapient[s] < 0) {
      sp.sapient[s] = cx.t;
      const first = !w.reached.firstSapience;
      if (first) w.reached.firstSapience = cx.t;
      addEvent(w, 'sapience', { name: sp.names[s], first: first ? 1 : 0 }, [{ kind: 'species', id: s }], [{ cell: cx.rg.centerCell[L.eReg[eStart[s]]] }]);
      w.events[w.events.length - 1].tier = 'A';
    }
  }
}

// ---------------------------------------------------------------- allopatric speciation

/**
 * Allopatric speciation: each species' occupied regions are labelled into connected components
 * (adjacent occupied regions are connected); a component's label is its minimum region id. The
 * main component (most population) stays the parent; another that has been cut off for over
 * 1.5 Myr becomes a daughter, pulled 30 % toward its own climate. The cause is a continental rift
 * when the component sits on another plate and a rift between those plates is in the log.
 */
export function allopatric(cx: LifeCtx, eStart: Int32Array): void {
  const { L, rg, rc, w } = cx;
  const sp = L.sp;
  const R = rg.R;
  const local = new Int32Array(R).fill(-1);
  const uf = new Int32Array(R);
  const compPop = new Float64Array(R);
  const compLabel = new Int32Array(R);
  const compIso = new Float64Array(R);
  const find = (x: number): number => {
    while (uf[x] !== x) {
      uf[x] = uf[uf[x]];
      x = uf[x];
    }
    return x;
  };
  const union = (x: number, y: number) => {
    const a = find(x), b = find(y);
    if (a !== b) uf[a > b ? a : b] = a > b ? b : a;
  };
  const reach = new Int32Array(R).fill(-1);
  const owner = new Int32Array(R);
  const queue = new Int32Array(R);
  const comp = new Int32Array(R);
  const hub = new Int32Array(R).fill(-1);
  // a species whose range is exactly last tick's and was one component then is one component now
  const prev = L.prevRange;
  const single = new Uint8Array(sp.n);
  for (let s = 1; s < cx.nStart; s++) {
    const a = eStart[s], b = eStart[s + 1];
    if (b - a < 2 || sp.died[s] >= 0) {
      single[s] = 1;
      continue;
    }
    if (prev && s < prev.single.length && prev.single[s] && prev.start[s + 1] - prev.start[s] === b - a) {
      let same = true;
      for (let i = a, j = prev.start[s]; i < b; i++, j++) if (L.eReg[i] !== prev.reg[j]) { same = false; break; }
      if (same) {
        single[s] = 1;
        continue;
      }
    }
    const n = b - a;
    for (let i = a; i < b; i++) local[L.eReg[i]] = i - a;
    // gene flow joins regions that touch or share a neighbour (a one-region gap); comp[j] is the
    // component of entry a + j, named by its first entry (only the partition matters below)
    if (sp.realm[s] === REALM.air) {
      for (let j = 0; j < n; j++) uf[j] = j;
      for (let i = a; i < b; i++) {
        const r = L.eReg[i];
        for (let q = rg.ring2Start[r]; q < rg.ring2Start[r + 1]; q++) {
          const m = rg.ring2[q];
          if (m > r && local[m] >= 0) union(i - a, local[m]);
        }
      }
      // fliers carry their genes across wider gaps: populations up to FLIGHT_GAP regions apart stay one
      flightGeneFlow(rg, L, a, b, union, reach, owner, queue);
      for (let j = 0; j < n; j++) comp[j] = find(j);
    } else gapComponents(rg, L, a, b, s, local, comp, hub, queue);
    let total = 0;
    for (let j = 0; j < n; j++) {
      compPop[j] = 0;
      compLabel[j] = R;
      compIso[j] = cx.t;
    }
    let roots = 0;
    for (let i = a; i < b; i++) {
      const rt = comp[i - a];
      if (compLabel[rt] === R) roots++;
      compPop[rt] += L.eN[i];
      if (L.eReg[i] < compLabel[rt]) compLabel[rt] = L.eReg[i];
      if (L.eIso[i] >= 0 && L.eIso[i] < compIso[rt]) compIso[rt] = L.eIso[i];
      total += L.eN[i];
    }
    for (let i = a; i < b; i++) local[L.eReg[i]] = -1;
    if (roots < 2) {
      for (let i = a; i < b; i++) L.eIso[i] = -1;
      single[s] = 1;
      continue;
    }
    // main component: most population, ties to the lowest label
    let main = -1;
    for (let j = 0; j < n; j++) {
      if (compLabel[j] === R) continue;
      if (main < 0 || compPop[j] > compPop[main] || (compPop[j] === compPop[main] && compLabel[j] < compLabel[main])) main = j;
    }
    // isolation clocks; the oldest qualifying cut-off component may become a daughter
    let pick = -1;
    for (let i = a; i < b; i++) {
      const rt = comp[i - a];
      L.eIso[i] = rt === main ? -1 : compIso[rt];
    }
    for (let j = 0; j < n; j++) {
      if (compLabel[j] === R || j === main) continue;
      if (cx.t - compIso[j] < ISO_YEARS || compPop[j] < ISO_MIN_SHARE * total) continue;
      if (pick < 0 || compIso[j] < compIso[pick] || (compIso[j] === compIso[pick] && compLabel[j] < compLabel[pick])) pick = j;
    }
    if (pick < 0) continue;
    const h = REALM_HAB[sp.realm[s]];
    if (hashFloat(cx.key ^ 0xa110, s, compLabel[pick], cx.tick) >= brake(cx, guildOf(sp, s))) continue;
    const members: number[] = [];
    const mainMembers: number[] = [];
    for (let i = a; i < b; i++) {
      const rt = comp[i - a];
      if (rt === pick) members.push(i);
      else if (rt === main) mainMembers.push(i);
    }
    // cause: a recent rift of either side's plate, else drift on separate plates, else a barrier
    const plateOf = (mem: number[]) => {
      const votes = new Map<number, number>();
      for (const i of mem) votes.set(rc.plate[L.eReg[i]], (votes.get(rc.plate[L.eReg[i]]) ?? 0) + 1);
      let best = -1, bn = -1;
      for (const [p, k] of [...votes.entries()].sort((x, y) => x[0] - y[0])) if (k > bn) { bn = k; best = p; }
      return best;
    };
    const pa = plateOf(mainMembers), pb = plateOf(members);
    let cause: number = ORIGIN.barrier;
    let ref = -1;
    if (pa !== pb) {
      cause = ORIGIN.drift;
      const since = compIso[pick] - 10e6;
      for (let e = w.events.length - 1; e >= 0; e--) {
        const ev = w.events[e];
        if (ev.year < since) break;
        if (ev.type === 'rift' && (ev.data.plate === pa || ev.data.plate === pb)) {
          cause = ORIGIN.rift;
          ref = ev.seq;
          break;
        }
      }
    }
    // the component's own climate
    let tt = 0, pp = 0;
    for (const i of members) {
      const hh = L.eReg[i] * NHAB + h;
      tt += rc.T[hh];
      pp += rc.logP[hh];
    }
    const Tm = tt / members.length, Pm = pp / members.length;
    const d = makeDaughter(cx, s, {
      cause,
      ref,
      shape: (t, dd) => {
        t.Topt[dd] += 0.3 * (Tm - t.Topt[dd]);
        if (t.realm[dd] >= REALM.land) t.Popt[dd] += 0.3 * (Pm - t.Popt[dd]);
      },
    });
    for (const i of members) {
      L.eSp[i] = d;
      L.eIso[i] = -1;
    }
  }
  // remember this tick's ranges (before daughters take their components) for the skip above
  L.prevRange = { start: eStart.slice(), reg: L.eReg.slice(0, L.nE), single };
}

/**
 * Components of one species' range under "within two steps" (touching, or sharing a neighbour),
 * breadth first: an occupied region reaches its occupied neighbours directly and the occupied
 * neighbours of each empty neighbour (a one-region gap), each empty region opened once per species.
 * The same partition as joining every pair of occupied regions in each other's ring2, for about a
 * third of the neighbour visits. `local[r]` is r's entry offset in [a, b) or −1; `hub` is stamped
 * with the species id; writes comp[j] = the first entry offset of j's component.
 */
function gapComponents(rg: RegionGrid, L: LifeState, a: number, b: number, s: number, local: Int32Array, comp: Int32Array, hub: Int32Array, queue: Int32Array): void {
  const n = b - a;
  for (let j = 0; j < n; j++) comp[j] = -1;
  const ns = rg.nbrStart, nb = rg.nbr;
  for (let j0 = 0; j0 < n; j0++) {
    if (comp[j0] >= 0) continue;
    comp[j0] = j0;
    let qh = 0, qt = 0;
    queue[qt++] = L.eReg[a + j0];
    while (qh < qt) {
      const r = queue[qh++];
      for (let q = ns[r]; q < ns[r + 1]; q++) {
        const x = nb[q];
        const lx = local[x];
        if (lx >= 0) {
          if (comp[lx] < 0) {
            comp[lx] = j0;
            queue[qt++] = x;
          }
          continue;
        }
        if (hub[x] === s) continue;
        hub[x] = s;
        for (let q2 = ns[x]; q2 < ns[x + 1]; q2++) {
          const y = nb[q2];
          const ly = local[y];
          if (ly >= 0 && comp[ly] < 0) {
            comp[ly] = j0;
            queue[qt++] = y;
          }
        }
      }
    }
  }
}

/** Widest sea or barren gap (regions) a flier's populations bridge by gene flow. */
export const FLIGHT_GAP = 4;

/**
 * Gene flow of a flying species: every occupied region spreads over its neighbours for
 * FLIGHT_GAP/2 rings (through any region); where two spreads meet, their sources join. Breadth
 * first from all sources at once; two sources join exactly when their spreads touch, whatever the
 * visiting order.
 */
function flightGeneFlow(rg: RegionGrid, L: LifeState, a: number, b: number, union: (x: number, y: number) => void, reach: Int32Array, owner: Int32Array, queue: Int32Array): void {
  let head = 0, tail = 0;
  for (let i = a; i < b; i++) {
    const r = L.eReg[i];
    reach[r] = 0;
    owner[r] = i - a;
    queue[tail++] = r;
  }
  const depth = FLIGHT_GAP >> 1;
  while (head < tail) {
    const r = queue[head++];
    const d = reach[r];
    for (let q = rg.nbrStart[r]; q < rg.nbrStart[r + 1]; q++) {
      const m = rg.nbr[q];
      if (reach[m] < 0) {
        if (d >= depth) continue;
        reach[m] = d + 1;
        owner[m] = owner[r];
        queue[tail++] = m;
      } else if (owner[m] !== owner[r]) union(owner[m], owner[r]);
    }
  }
  for (let k = 0; k < tail; k++) reach[queue[k]] = -1;
}

// ---------------------------------------------------------------- ecological speciation

/**
 * Ecological speciation at 0.02/Myr × the unused energy fraction around the species: in its own
 * pool (its regions and the empty neighbours its habitat reaches) or in the pool above it (a new
 * diet). The daughter is founded where the most energy goes unused, its niche pulled toward that
 * region's climate. Faster after a mass extinction (adaptive radiation).
 */
export function ecological(cx: LifeCtx, en: EnergyField, eStart: Int32Array): void {
  const { L, rg, rc, w } = cx;
  const sp = L.sp;
  const R = rg.R;
  const mark = new Int32Array(R).fill(-1);
  for (let s = 1; s < cx.nStart; s++) {
    const a = eStart[s], b = eStart[s + 1];
    if (b <= a || sp.died[s] >= 0) continue;
    const h = REALM_HAB[sp.realm[s]];
    // the post-extinction boost only fills emptied guilds: it never pushes a full one past capacity
    const g = guildOf(sp, s);
    const br = brake(cx, g) * (1 + (L.boost - 1) * Math.max(0, 1 - crowding(cx, g)));
    const tr = sp.troph[s];
    const pSame = tr === TROPH.omnivore ? 2 : POOL_OF[tr];
    let pUp = POOL_UP[tr];
    // land consumers come from the water (transitions); plants never become consumers
    if (tr === TROPH.producer && (h === 2 || sp.kingdom[s] !== KINGDOM.microbe)) pUp = -1;
    if (tr === TROPH.carnivore && sp.kingdom[s] !== KINGDOM.animal) pUp = -1;
    let Esame = 0, Usame = 0, Eup = 0, Uup = 0;
    let bestSame = -1, bestSameU = 0, bestUp = -1, bestUpU = 0;
    // each occupied region (own pool and the pool above), then each empty neighbour its habitat
    // reaches (own pool only), in the same order as always
    const poolE = en.poolE, poolCov = en.poolCov;
    for (let i = a; i < b; i++) mark[L.eReg[i]] = s;
    for (let i = a; i < b; i++) {
      const r = L.eReg[i];
      const base = (r * NHAB + h) * POOLS;
      const e = poolE[base + pSame];
      const u = e * (1 - poolCov[base + pSame]);
      Esame += e;
      Usame += u;
      if (u > bestSameU) { bestSameU = u; bestSame = r; }
      if (pUp >= 0) {
        const e2 = poolE[base + pUp];
        const u2 = e2 * (1 - poolCov[base + pUp]);
        Eup += e2;
        Uup += u2;
        if (u2 > bestUpU) { bestUpU = u2; bestUp = r; }
      }
      for (let q = rg.nbrStart[r]; q < rg.nbrStart[r + 1]; q++) {
        const n = rg.nbr[q];
        if (mark[n] === s || !(rc.area[n * NHAB + h] > 0)) continue;
        mark[n] = s;
        const bn = (n * NHAB + h) * POOLS;
        const en2 = poolE[bn + pSame];
        const un = en2 * (1 - poolCov[bn + pSame]);
        Esame += en2;
        Usame += un;
        if (un > bestSameU) { bestSameU = un; bestSame = n; }
      }
    }
    const uS = Esame > 0 ? Usame / Esame : 0;
    const uU = Eup > 0 ? Uup / Eup : 0;
    const u = uS > uU ? uS : uU;
    const p = 1 - dexp(-(SPLIT_RATE + ECO_RATE * u) * br * cx.dtMyr);
    const hv = hash32(cx.key ^ 0xec0, s, cx.tick);
    if (hv * 2.3283064365386963e-10 >= p) continue;
    const up = pUp >= 0 && bestUp >= 0 && uS + uU > 0 && ((hv >>> 7) % 1000) / 1000 < uU / (uS + uU);
    // founded where the most energy goes unused, else somewhere in the parent's range
    const r0 = up ? bestUp : bestSame >= 0 ? bestSame : L.eReg[a + ((hv >>> 11) % (b - a))];
    const hh = r0 * NHAB + h;
    const Tt = rc.T[hh], Pt = rc.logP[hh];
    const cause = L.boost > 1.5 ? ORIGIN.radiation : ORIGIN.ecological;
    let firstAnimal = false;
    const d = makeDaughter(cx, s, {
      cause,
      newGenus: up || ((hv >>> 17) & 1) === 1,
      shape: (t, dd, rng) => {
        t.Topt[dd] += 0.6 * (Tt - t.Topt[dd]);
        if (t.realm[dd] >= REALM.land) t.Popt[dd] += 0.6 * (Pt - t.Popt[dd]);
        t.logM[dd] += rng.normal() * 0.5;
        const k = t.kingdom[dd];
        if (up) {
          if (tr === TROPH.producer) {
            t.troph[dd] = TROPH.herbivore;
            t.plan[dd] = rng.float() < 0.5 ? 3 : 4; // flagellate / amoeboid grazers
            t.logM[dd] = t.logM[dd] + 2;
          } else if (tr === TROPH.herbivore) t.troph[dd] = rng.float() < 0.3 ? TROPH.omnivore : TROPH.carnivore;
          else if (tr === TROPH.omnivore) t.troph[dd] = TROPH.carnivore;
          else if (tr === TROPH.carnivore) t.troph[dd] = TROPH.apex;
          if (k === KINGDOM.animal) t.logM[dd] += 0.3 + Math.abs(rng.normal()) * 0.3;
        } else if (tr === TROPH.carnivore && rng.float() < 0.15) t.troph[dd] = TROPH.omnivore;
        // grade changes
        if (k === KINGDOM.microbe && t.troph[dd] !== TROPH.producer && L.o2 >= O2_ANIMALS && rng.float() < 0.35) {
          becomeAnimal(t, dd, rng);
          firstAnimal = true;
        } else if (k === KINGDOM.microbe && t.troph[dd] === TROPH.producer && h !== 2 && L.o2 >= O2_SEAWEED && rng.float() < 0.3) {
          t.kingdom[dd] = KINGDOM.plant;
          t.plan[dd] = 0; // frond
          t.logM[dd] = -1 + rng.normal() * 0.5;
        }
      },
    });
    if (sp.kingdom[d] !== sp.kingdom[s]) {
      sp.clade[d] = d;
      sp.genus[d] = d;
      sp.origin[d] = firstAnimal ? ORIGIN.multicellular : ORIGIN.seaweed;
      nameSpecies(cx, d);
      if (firstAnimal) firstOf(cx, 'firstAnimals', 'first_animals', d, r0);
    } else if (up) {
      // a new diet founds a genus under the same clade
      nameSpecies(cx, d);
    }
    pushEntry(L, d, r0, founderN(sp, d));
  }
}

export function becomeAnimal(t: SpeciesTable, d: number, rng: Rng): void {
  t.kingdom[d] = KINGDOM.animal;
  t.plan[d] = pickPlan(KINGDOM.animal, t.odd[d], rng);
  t.logM[d] = -3 + rng.normal() * 0.5;
  t.intel[d] = 0.02;
  t.social[d] = rng.float() * 0.3;
  t.domest[d] = rng.float() * 0.3;
  t.disp[d] = 0.6 + rng.float() * 0.8;
}

/** Logs a first-of-kind event once. */
export function firstOf(cx: LifeCtx, key: string, type: 'first_animals' | 'first_land_life' | 'first_land_animals' | 'first_flight', s: number, r: number): void {
  const w = cx.w;
  if (w.reached[key]) return;
  w.reached[key] = cx.t;
  const sp = cx.L.sp;
  addEvent(w, type, { name: sp.names[s] }, [{ kind: 'species', id: s }], [{ cell: cx.rg.centerCell[r] }]);
  w.events[w.events.length - 1].tier = 'A';
}

// ---------------------------------------------------------------- transitions

interface Transition {
  key: string;
  /** Guild the new species joins (its diversity brake). */
  guild: number;
  /** e-folding time (Myr) of the first occurrence, then of each repeat. */
  tauFirst: number;
  tauRepeat: number;
  open: (cx: LifeCtx) => boolean;
  /** Members of what this transition founds are alive (if not, the way is open as at first). */
  present: (cx: LifeCtx) => boolean;
  /** Is (species s in region r) a candidate parent? */
  parent: (cx: LifeCtx, s: number, r: number) => boolean;
  build: (cx: LifeCtx, s: number, r: number) => number;
}

const coastal = (cx: LifeCtx, r: number) => cx.rc.landFrac[r] > 0.05 && cx.rc.landFrac[r] < 0.95 && cx.rc.area[r * NHAB + 2] > 0 && cx.rc.area[r * NHAB] > 0;

/** Living species of a kind exist (any realm when realm < 0). */
function exists(cx: LifeCtx, pred: (sp: SpeciesTable, s: number) => boolean): boolean {
  const sp = cx.L.sp;
  for (let s = 1; s < sp.n; s++) if (sp.died[s] < 0 && sp.pop[s] > 0 && pred(sp, s)) return true;
  return false;
}

const landProducer = (sp: SpeciesTable, s: number) => sp.realm[s] === REALM.land && sp.troph[s] === TROPH.producer;

/** Land producers present in region r (filled by `transitions`). */
function hasLandProducer(cx: LifeCtx, r: number): boolean {
  return cx.regionLP[r] === 1;
}

const TRANSITIONS: Transition[] = [
  {
    key: 'firstAnimals',
    guild: 5,
    tauFirst: 50,
    tauRepeat: 0,
    open: (cx) => cx.L.o2 >= O2_ANIMALS && !cx.w.reached.firstAnimals,
    present: (cx) => exists(cx, (sp, s) => sp.kingdom[s] === KINGDOM.animal),
    parent: (cx, s) => cx.L.sp.kingdom[s] === KINGDOM.microbe && cx.L.sp.troph[s] !== TROPH.producer && cx.L.sp.realm[s] === REALM.marine,
    build: (cx, s) =>
      makeDaughter(cx, s, { cause: ORIGIN.multicellular, newClade: true, shape: (t, d, rng) => becomeAnimal(t, d, rng) }),
  },
  {
    key: 'firstLandPlants',
    guild: 21,
    tauFirst: 150,
    tauRepeat: 750,
    open: (cx) => cx.L.o2 > O2_LAND_PLANTS,
    present: (cx) => exists(cx, landProducer),
    parent: (cx, s, r) => {
      const sp = cx.L.sp;
      return sp.troph[s] === TROPH.producer && sp.realm[s] === REALM.marine && coastal(cx, r) && !isLethal(sp, s, cx.rc.T[r * NHAB + 2], cx.rc.mana[r]);
    },
    build: (cx, s, r) => {
      const T = cx.rc.T[r * NHAB + 2], P = cx.rc.logP[r * NHAB + 2];
      return makeDaughter(cx, s, {
        cause: ORIGIN.landPlants,
        newClade: true,
        shape: (t, d, rng) => {
          t.kingdom[d] = KINGDOM.plant;
          t.realm[d] = REALM.land;
          t.plan[d] = 1; // moss
          t.logM[d] = -2 + rng.normal() * 0.3;
          t.Topt[d] = T;
          t.Ttol[d] = Math.max(t.Ttol[d], 6);
          t.Popt[d] = P;
          t.Ptol[d] = 0.45;
          t.disp[d] = 1;
          // land plants take the land's light-optimal colour (green, after blue-green algae)
          t.hue[d] = photoHue(t, REALM.land) + rng.normal() * 12;
          t.sat[d] = 0.55;
          t.val[d] = 0.45;
        },
      });
    },
  },
  {
    key: 'firstFungi',
    guild: 23,
    tauFirst: 100,
    tauRepeat: 1000,
    open: (cx) => !!cx.w.reached.firstLandPlants,
    present: (cx) => exists(cx, (sp, s) => sp.kingdom[s] === KINGDOM.fungus),
    parent: (cx, s, r) => {
      const sp = cx.L.sp;
      return sp.kingdom[s] === KINGDOM.microbe && sp.troph[s] !== TROPH.producer && sp.realm[s] !== REALM.land && coastal(cx, r) && hasLandProducer(cx, r);
    },
    build: (cx, s, r) => {
      const T = cx.rc.T[r * NHAB + 2], P = cx.rc.logP[r * NHAB + 2];
      return makeDaughter(cx, s, {
        cause: ORIGIN.fungi,
        newClade: true,
        shape: (t, d) => {
          t.kingdom[d] = KINGDOM.fungus;
          t.realm[d] = REALM.land;
          t.troph[d] = TROPH.decomposer;
          t.plan[d] = 0;
          t.logM[d] = -4;
          t.Topt[d] = T;
          t.Popt[d] = P;
          t.Ptol[d] = 0.5;
          t.Ttol[d] = Math.max(t.Ttol[d], 6);
        },
      });
    },
  },
  {
    key: 'firstLandAnimals',
    guild: 25,
    tauFirst: 60,
    tauRepeat: 300,
    open: (cx) => !!cx.w.reached.firstAnimals && !!cx.w.reached.firstLandPlants,
    present: (cx) => exists(cx, (sp, s) => sp.kingdom[s] === KINGDOM.animal && sp.realm[s] >= REALM.land),
    parent: (cx, s, r) => {
      const sp = cx.L.sp;
      return sp.kingdom[s] === KINGDOM.animal && sp.realm[s] !== REALM.land && sp.realm[s] !== REALM.air && coastal(cx, r) && hasLandProducer(cx, r);
    },
    build: (cx, s, r) => {
      const T = cx.rc.T[r * NHAB + 2], P = cx.rc.logP[r * NHAB + 2];
      return makeDaughter(cx, s, {
        cause: ORIGIN.landAnimals,
        newClade: true,
        shape: (t, d, rng) => {
          t.realm[d] = REALM.land;
          if (rng.float() < 0.6) t.troph[d] = TROPH.herbivore;
          t.Topt[d] = T;
          t.Popt[d] = P;
          t.Ptol[d] = 0.5;
          t.logM[d] -= 0.5;
        },
      });
    },
  },
  {
    key: 'firstFreshwater',
    guild: 14,
    tauFirst: 80,
    tauRepeat: 250,
    open: () => true,
    present: (cx) => exists(cx, (sp, s) => sp.realm[s] === REALM.fresh),
    parent: (cx, s, r) => cx.L.sp.realm[s] === REALM.marine && cx.rc.area[r * NHAB + 1] > 0,
    build: (cx, s, r) => {
      const T = cx.rc.T[r * NHAB + 1];
      return makeDaughter(cx, s, {
        cause: ORIGIN.freshwater,
        newGenus: true,
        shape: (t, d) => {
          t.realm[d] = REALM.fresh;
          t.Topt[d] = T;
        },
      });
    },
  },
  {
    key: 'firstFlight',
    guild: 25,
    tauFirst: 200,
    tauRepeat: 600,
    open: (cx) => !!cx.w.reached.firstLandAnimals && cx.L.o2 >= 0.3,
    present: (cx) => exists(cx, (sp, s) => sp.realm[s] === REALM.air),
    parent: (cx, s) => {
      const sp = cx.L.sp;
      return sp.kingdom[s] === KINGDOM.animal && sp.realm[s] === REALM.land && sp.logM[s] <= 1;
    },
    build: (cx, s) =>
      makeDaughter(cx, s, {
        cause: ORIGIN.flight,
        newClade: true,
        shape: (t, d) => {
          t.realm[d] = REALM.air;
          t.disp[d] = Math.max(2, t.disp[d] * 3);
          t.logM[d] -= 0.5;
        },
      }),
  },
];

const TRANSITION_EVENT: Record<string, 'first_animals' | 'first_land_life' | 'first_land_animals' | 'first_flight' | null> = {
  firstAnimals: 'first_animals',
  firstLandPlants: 'first_land_life',
  firstFungi: null,
  firstLandAnimals: 'first_land_animals',
  firstFreshwater: null,
  firstFlight: 'first_flight',
};

/** The great transitions: each a per-tick hazard once its gate is open. */
export function transitions(cx: LifeCtx, eStart: Int32Array): void {
  const { L, rg, w } = cx;
  const sp = L.sp;
  cx.regionLP = new Uint8Array(rg.R);
  for (let i = 0; i < L.nE; i++) if (L.eN[i] > 0 && landProducer(sp, L.eSp[i])) cx.regionLP[L.eReg[i]] = 1;
  TRANSITIONS.forEach((tr, ti) => {
    if (!tr.open(cx)) return;
    const first = !w.reached[tr.key];
    // a way of life emptied by extinction is open again as if for the first time
    const vacant = first || !tr.present(cx);
    const tau = vacant ? tr.tauFirst : tr.tauRepeat;
    if (!(tau > 0)) return;
    const p = (1 - dexp(-cx.dtMyr / tau)) * (vacant ? 1 : brake(cx, tr.guild));
    if (hashFloat(cx.key ^ 0x7a, ti, cx.tick) >= p) return;
    // candidates in canonical (species, region) order; pick one by hash
    const cand: number[] = [];
    for (let s = 1; s < cx.nStart; s++) {
      if (sp.died[s] >= 0) continue;
      for (let i = eStart[s]; i < eStart[s + 1]; i++) if (L.eN[i] > 0 && tr.parent(cx, s, L.eReg[i])) cand.push(i);
    }
    if (!cand.length) return;
    const i = cand[hash32(cx.key ^ 0x7b, ti, cx.tick) % cand.length];
    const s = L.eSp[i], r = L.eReg[i];
    const d = tr.build(cx, s, r);
    if (isLethal(sp, d, cx.rc.T[r * NHAB + REALM_HAB[sp.realm[d]]], cx.rc.mana[r])) sp.Topt[d] = cx.rc.T[r * NHAB + REALM_HAB[sp.realm[d]]];
    pushEntry(L, d, r, founderN(sp, d));
    const ev = TRANSITION_EVENT[tr.key];
    if (first) {
      if (ev) firstOf(cx, tr.key, ev, d, r);
      else w.reached[tr.key] = cx.t;
    }
  });
}

// ---------------------------------------------------------------- background extinction

/**
 * Diversity-dependent background extinction: the more crowded a habitat, the higher the risk, and
 * narrow-ranged species are the most at risk.
 */
export function backgroundExtinction(cx: LifeCtx, eStart: Int32Array): void {
  const { L } = cx;
  const sp = L.sp;
  for (let s = 1; s < cx.nStart; s++) {
    const a = eStart[s], b = eStart[s + 1];
    if (b <= a || sp.died[s] >= 0) continue;
    const x = crowding(cx, guildOf(sp, s));
    const mu = BG_EXTINCTION * x * (1 + 3 / (b - a));
    const p = 1 - dexp(-mu * cx.dtMyr);
    if (hashFloat(cx.key ^ 0xbe, s, cx.tick) >= p) continue;
    for (let i = a; i < b; i++) killEntry(cx, i, END.decline);
  }
}

