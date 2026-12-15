// Read-only views of the life state for the UI (DESIGN.md §3.6, §6): the species list, a species'
// detail, and what lives in a place. Runs in the sim worker; nothing here changes the world.

import { getRegionGrid, NHAB, type RegionGrid } from '../sim/life/regions.ts';
import {
  BIOCHEM_NAMES, END, END_TEXT, HIST, KINGDOM, KINGDOM_SINGULAR, ORIGIN, ORIGIN_TEXT, REALM, REALM_HAB, REALM_NAMES, TROPH, TROPH_NAMES, hsvToRgb,
} from '../sim/life/species.ts';
import { planName } from '../sim/life/names.ts';
import type { LifeState } from '../sim/life/state.ts';
import { geoDt, type World } from '../sim/world.ts';
import type { CellLife, SpeciesDetail, SpeciesLink, SpeciesRow, TreeData } from './protocol.ts';

const LN10 = Math.LN10;

/** The history ring of species s, oldest first (log10 population ×10; 0 = absent). */
export function speciesHistory(L: LifeState, s: number): number[] {
  const out: number[] = [];
  const n = Math.min(L.ticks, HIST);
  for (let k = n; k >= 1; k--) out.push(L.sp.hist[s * HIST + ((L.ticks - k) % HIST + HIST) % HIST]);
  return out;
}

/** Population trend over the last ~10 ticks: +1 growing, −1 shrinking, 0 steady (within ×1.6). */
export function speciesTrend(L: LifeState, s: number): number {
  const h = speciesHistory(L, s);
  if (h.length < 2) return 0;
  const now = h[h.length - 1];
  const then = h[Math.max(0, h.length - 11)];
  if (now === 0 || then === 0) return now === 0 ? -1 : 1;
  return now - then >= 2 ? 1 : then - now >= 2 ? -1 : 0;
}

function link(L: LifeState, s: number): SpeciesLink {
  return { id: s, name: L.sp.names[s], alive: L.sp.died[s] < 0 };
}

/** One row per species that ever lived (id ascending). */
export function speciesRows(w: World): SpeciesRow[] {
  const L = w.life;
  if (!L) return [];
  const sp = L.sp;
  const out: SpeciesRow[] = [];
  for (let s = 1; s < sp.n; s++) {
    out.push({
      id: s,
      name: sp.names[s],
      kingdom: sp.kingdom[s],
      realm: sp.realm[s],
      troph: sp.troph[s],
      logM: sp.logM[s],
      pop: sp.died[s] < 0 ? sp.pop[s] : 0,
      popPeak: sp.popPeak[s],
      born: sp.born[s],
      died: sp.died[s],
      intel: sp.intel[s],
      regions: sp.died[s] < 0 ? sp.nReg[s] : 0,
      trend: sp.died[s] < 0 ? speciesTrend(L, s) : 0,
    });
  }
  return out;
}

/** Human-readable body mass. */
export function massText(logM: number): string {
  const kg = Math.pow(10, logM);
  if (kg >= 1000) return `${(kg / 1000).toPrecision(2)} t`;
  if (kg >= 1) return `${kg.toPrecision(2)} kg`;
  if (kg >= 1e-3) return `${(kg * 1000).toPrecision(2)} g`;
  if (kg >= 1e-6) return `${(kg * 1e6).toPrecision(2)} mg`;
  return `${(kg * 1e9).toPrecision(2)} µg`;
}

function level(x: number, words: [string, string, string, string]): string {
  return x < 0.2 ? words[0] : x < 0.45 ? words[1] : x < 0.7 ? words[2] : words[3];
}

/**
 * What a species could be to a future people (session 5 reads these): a crop, a herd, a mount or
 * draught beast, a catch, a companion. From its kingdom, realm, size, diet and the domesticability
 * and sociality traits; the thresholds are DESIGN §3.6's "domestication flags".
 */
export function domesticFlags(L: LifeState, s: number): string[] {
  const sp = L.sp;
  const k = sp.kingdom[s], r = sp.realm[s], t = sp.troph[s], M = sp.logM[s], d = sp.domest[s], soc = sp.social[s];
  const out: string[] = [];
  if (k === KINGDOM.plant && r === REALM.land && d >= 0.45 && M >= -2 && M <= 2.5) out.push('Crop: could be gathered and then farmed');
  if (k === KINGDOM.plant && r === REALM.land && M > 2.5) out.push('Timber');
  if (k === KINGDOM.fungus && d >= 0.5) out.push('Edible fungus: could be cultivated');
  if (k === KINGDOM.animal && r === REALM.land && (t === TROPH.herbivore || t === TROPH.omnivore) && d >= 0.5 && soc >= 0.45 && M >= 0.5 && M <= 3.3) {
    out.push('Herd animal: could be kept for food');
    if (M >= 2.2) out.push('Large enough to ride or pull loads');
  }
  if (k === KINGDOM.animal && (r === REALM.marine || r === REALM.fresh) && M >= -1.5 && M <= 2.5 && t !== TROPH.apex) out.push('Food catch: could be fished');
  if (k === KINGDOM.animal && r === REALM.air && d >= 0.5 && M <= 1) out.push('Could be kept for eggs or messages');
  if (k === KINGDOM.animal && (t === TROPH.carnivore || t === TROPH.omnivore) && d >= 0.6 && soc >= 0.5 && M >= 0 && M <= 2) out.push('Companion: could be tamed to hunt or guard');
  if (k === KINGDOM.animal && t === TROPH.apex && M >= 1.5) out.push('Dangerous to people');
  return out;
}

/** The full record of one species. */
export function speciesDetail(w: World, s: number): SpeciesDetail | null {
  const L = w.life;
  if (!L || s <= 0 || s >= L.sp.n) return null;
  const sp = L.sp;
  const rg = getRegionGrid(w.grid.f);
  // ancestry: parent chain to the root (first life)
  const anc: SpeciesLink[] = [];
  for (let p = sp.parent[s]; p > 0 && anc.length < 64; p = sp.parent[p]) anc.push(link(L, p));
  anc.reverse();
  const children: SpeciesLink[] = [];
  for (let c = s + 1; c < sp.n; c++) if (sp.parent[c] === s) children.push(link(L, c));
  const rgb = [0, 0, 0];
  hsvToRgb(sp.hue[s], sp.sat[s], sp.val[s], rgb);
  // range: area of the regions it lives in
  let area = 0, best = -1, bestD = 0;
  const rArea = regionAreas(w, rg);
  for (let i = 0; i < L.nE; i++) {
    if (L.eSp[i] !== s) continue;
    const a = rArea[L.eReg[i] * NHAB + REALM_HAB[sp.realm[s]]];
    area += a;
    const dens = a > 0 ? L.eN[i] / a : 0;
    if (best < 0 || dens > bestD) { best = L.eReg[i]; bestD = dens; }
  }
  const total = 4 * Math.PI * (w.params.radiusKm * 1000) ** 2;
  const traits: [string, string][] = [
    ['Body plan', planName(sp, s)],
    ['Body mass', massText(sp.logM[s])],
    ['Climate', `best at ${sp.Topt[s].toFixed(0)} °C, tolerates ±${sp.Ttol[s].toFixed(0)} °C`],
  ];
  if (sp.realm[s] >= REALM.land) {
    const mm = Math.pow(10, sp.Popt[s]) - 1;
    traits.push(['Rain', `prefers about ${Math.round(mm).toLocaleString('en-US')} mm/yr${sp.Ptol[s] > 0.5 ? ', widely tolerant' : sp.Ptol[s] < 0.25 ? ', narrowly' : ''}`]);
  }
  traits.push(['Spreads', level(sp.disp[s] / 3, ['very slowly', 'slowly', 'readily', 'fast and far'])]);
  traits.push(['Breeds', level(sp.repro[s], ['slowly, few young', 'at a modest rate', 'quickly', 'in vast numbers'])]);
  if (sp.kingdom[s] === KINGDOM.animal) {
    traits.push(['Intelligence', level(sp.intel[s], ['instinctive', 'clever', 'very clever', 'near-sapient'])]);
    traits.push(['Social', level(sp.social[s], ['solitary', 'loose groups', 'herds or packs', 'highly social'])]);
    if (sp.manip[s]) traits.push(['Grasping limbs', 'yes: it can handle objects']);
  }
  if (sp.magic[s] > 0.05) traits.push(['Arcane affinity', `${Math.round(sp.magic[s] * 100)} %: thrives where mana is strong`]);
  if (sp.odd[s] > 0.3) traits.push(['Strangeness', `${Math.round(sp.odd[s] * 100)} %`]);
  traits.push(['Biochemistry', BIOCHEM_NAMES[sp.biochem[s]]]);
  traits.push(['Colour', colourWord(sp.hue[s], sp.sat[s], sp.val[s])]);
  const gloss = sp.glosses[s].split(' · ');
  return {
    id: s,
    name: sp.names[s],
    gloss: `“${gloss[1] ? `${gloss[1]}, ` : ''}${gloss[0]}”`,
    genus: link(L, sp.genus[s]),
    clade: link(L, sp.clade[s]),
    kingdom: sp.kingdom[s],
    kingdomName: KINGDOM_SINGULAR[sp.kingdom[s]],
    realm: sp.realm[s],
    realmName: REALM_NAMES[sp.realm[s]],
    troph: sp.troph[s],
    trophName: TROPH_NAMES[sp.troph[s]],
    logM: sp.logM[s],
    pop: sp.died[s] < 0 ? sp.pop[s] : 0,
    popPeak: sp.popPeak[s],
    trend: sp.died[s] < 0 ? speciesTrend(L, s) : 0,
    history: speciesHistory(L, s),
    tickYears: geoDt(w),
    regions: sp.died[s] < 0 ? sp.nReg[s] : 0,
    rangeShare: area / total,
    focusCell: best >= 0 ? rg.centerCell[best] : -1,
    born: sp.born[s],
    originText: ORIGIN_TEXT[sp.origin[s]] ?? '',
    originRef: sp.originRef[s],
    died: sp.died[s],
    endText: sp.died[s] >= 0 ? END_TEXT[sp.endCause[s]] || END_TEXT[END.decline] : '',
    endRef: sp.endRef[s],
    parent: sp.parent[s] > 0 ? link(L, sp.parent[s]) : null,
    ancestry: anc,
    children,
    traits,
    domestic: domesticFlags(L, s),
    sapient: sp.sapient[s] >= 0 || sp.origin[s] === ORIGIN.sapience,
    color: [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255],
  };
}

function colourWord(h: number, s: number, v: number): string {
  if (v < 0.25) return 'black';
  if (s < 0.2) return v > 0.7 ? 'pale' : 'grey';
  const hh = ((h % 360) + 360) % 360;
  const tone = v < 0.5 ? 'dark ' : s < 0.45 ? 'dull ' : '';
  const name = hh < 15 || hh >= 345 ? 'red' : hh < 40 ? 'orange' : hh < 70 ? 'yellow' : hh < 150 ? 'green' : hh < 190 ? 'teal' : hh < 255 ? 'blue' : hh < 290 ? 'violet' : 'magenta';
  return tone + name;
}

const areaCache = new WeakMap<World, { at: number; a: Float64Array }>();
/** Area (m²) of each region's habitat (r·NHAB + h), from the cells (cached per world and tick). */
export function regionAreas(w: World, rg: RegionGrid): Float64Array {
  const hit = areaCache.get(w);
  if (hit && hit.at === w.geoTicks) return hit.a;
  const a = new Float64Array(rg.R * NHAB);
  const g = w.grid, f = w.f;
  const Lv = w.oceansExist ? w.seaLevel : -Infinity;
  const R2 = (w.params.radiusKm * 1000) ** 2;
  for (let c = 0; c < g.N; c++) {
    const r = rg.cellRegion[c];
    const h = f.elev[c] < Lv ? 0 : 2;
    a[r * NHAB + h] += g.area[c] * R2;
    if (h === 2 && f.lake[c] > 0.5) a[r * NHAB + 1] += g.area[c] * R2;
  }
  // rivers carry fresh water through land cells: count a sliver so river species have an area
  for (let r = 0; r < rg.R; r++) if (a[r * NHAB + 1] === 0) a[r * NHAB + 1] = 0.01 * a[r * NHAB + 2];
  areaCache.set(w, { at: w.geoTicks, a });
  return a;
}

/** Living species per region, all habitats. */
export function regionRichness(L: LifeState, R: number): Int32Array {
  const out = new Int32Array(R);
  for (let i = 0; i < L.nE; i++) out[L.eReg[i]]++;
  return out;
}

/** Highest trophic role present per region and habitat (−1: nothing lives there). */
export function regionTopTroph(L: LifeState, R: number): Int8Array {
  const out = new Int8Array(R * NHAB).fill(-1);
  const sp = L.sp;
  for (let i = 0; i < L.nE; i++) {
    const s = L.eSp[i];
    const k = L.eReg[i] * NHAB + REALM_HAB[sp.realm[s]];
    const t = sp.troph[s] === TROPH.decomposer ? 0 : sp.troph[s];
    if (t > out[k]) out[k] = t;
  }
  return out;
}

/** Population density (individuals per km²) of species s in each region, 0 where absent. */
export function speciesDensity(w: World, s: number): Float64Array | null {
  const L = w.life;
  if (!L || s <= 0 || s >= L.sp.n) return null;
  const rg = getRegionGrid(w.grid.f);
  const area = regionAreas(w, rg);
  const h = REALM_HAB[L.sp.realm[s]];
  const out = new Float64Array(rg.R);
  for (let i = 0; i < L.nE; i++) {
    if (L.eSp[i] !== s) continue;
    const a = area[L.eReg[i] * NHAB + h];
    out[L.eReg[i]] = a > 0 ? L.eN[i] / (a / 1e6) : 0;
  }
  return out;
}

/** What lives at a cell: its region's species in the cell's habitat (and fresh water nearby). */
export function cellLife(w: World, c: number, selected: number): CellLife | null {
  const L = w.life;
  if (!L) return null;
  const rg = getRegionGrid(w.grid.f);
  const r = rg.cellRegion[c];
  const sea = w.oceansExist && w.f.elev[c] < w.seaLevel;
  const sp = L.sp;
  const here: { s: number; bm: number }[] = [];
  let richness = 0;
  for (let i = 0; i < L.nE; i++) {
    if (L.eReg[i] !== r) continue;
    richness++;
    const s = L.eSp[i];
    const h = REALM_HAB[sp.realm[s]];
    if (sea ? h !== 0 : h === 0) continue;
    here.push({ s, bm: L.eN[i] * Math.exp(sp.logM[s] * LN10) });
  }
  here.sort((a, b) => b.bm - a.bm || a.s - b.s);
  const producer = here.find((x) => sp.troph[x.s] === TROPH.producer);
  let top = -1, topS = -1;
  for (const x of here) {
    const t = sp.troph[x.s] === TROPH.decomposer ? 0 : sp.troph[x.s];
    if (t > top) { top = t; topS = x.s; }
  }
  // the forest here: the commonest woody land plant (≥ 1 kg) under dense cover, as lifeview draws it
  let forest: CellLife['forest'] = null;
  const cv = sea ? 0 : L.plantCover[c];
  const tree = here.find((x) => sp.troph[x.s] === TROPH.producer && sp.realm[x.s] === REALM.land && sp.kingdom[x.s] === KINGDOM.plant);
  if (!sea && cv >= 0.45 && w.f.ice[c] <= 0.5 && tree && sp.logM[tree.s] >= 0) {
    const m = sp.logM[tree.s];
    forest = { ...link(L, tree.s), kind: m < 1 ? 'Scrub woodland' : m < 2.5 ? 'Forest' : 'Tall forest' };
  }
  let selDensity = -1;
  if (selected > 0 && selected < sp.n) {
    const d = speciesDensity(w, selected);
    selDensity = d ? d[r] : 0;
  }
  return {
    richness,
    regionSpecies: here.length,
    cover: sea ? 0 : L.plantCover[c],
    producer: producer ? link(L, producer.s) : null,
    forest,
    topConsumer: topS > 0 && top >= TROPH.herbivore ? { ...link(L, topS), role: TROPH_NAMES[sp.troph[topS]] } : null,
    species: here.slice(0, 8).map((x) => ({ ...link(L, x.s), role: `${KINGDOM_SINGULAR[sp.kingdom[x.s]]}, ${TROPH_NAMES[sp.troph[x.s]].toLowerCase()}` })),
    selectedDensity: selDensity,
    o2: L.o2,
  };
}

/** Planet-wide life summary for the status readouts. */
export function lifeSummary(w: World): { alive: number; ever: number; o2: number; kingdoms: number[]; sapient: number; sapientEver: boolean } | null {
  const L = w.life;
  if (!L) return null;
  const k = [0, 0, 0, 0];
  let alive = 0, sapient = 0;
  for (let s = 1; s < L.sp.n; s++) {
    if (L.sp.died[s] >= 0) continue;
    alive++;
    k[L.sp.kingdom[s]]++;
    if (L.sp.sapient[s] >= 0) sapient++;
  }
  return { alive, ever: L.sp.n - 1, o2: L.o2, kingdoms: k, sapient, sapientEver: !!w.reached.firstSapience };
}

/** The whole tree of life (every species ever), for the tree workspace. */
export function speciesTree(w: World): TreeData | null {
  const L = w.life;
  if (!L) return null;
  const sp = L.sp, n = sp.n;
  const peak = new Float32Array(n);
  const sapient = new Uint8Array(n);
  for (let s = 1; s < n; s++) {
    peak[s] = sp.popPeak[s] > 0 ? Math.log10(sp.popPeak[s]) : 0;
    sapient[s] = sp.sapient[s] >= 0 ? 1 : 0;
  }
  return {
    year: w.t, n,
    parent: Int32Array.from(sp.parent.subarray(0, n)),
    born: Float64Array.from(sp.born.subarray(0, n)),
    died: Float64Array.from(sp.died.subarray(0, n)),
    kingdom: Uint8Array.from(sp.kingdom.subarray(0, n)),
    end: Uint8Array.from(sp.endCause.subarray(0, n)),
    sapient, peak,
    names: sp.names.slice(0, n),
  };
}
