// Life drawn on the planet (session 4 review): population hubs, forest canopies, sapient
// beacons with their migration trails, and the cues for species that die out. Display only:
// everything here is worked out from the world for a frame and never feeds back into the sim.

import { getRegionGrid } from '../sim/life/regions.ts';
import { KINGDOM, REALM, REALM_HAB, TROPH, hsvToRgb } from '../sim/life/species.ts';
import type { World } from '../sim/world.ts';
import type { GlyphSet, LifeBeacon, LifeCue } from './protocol.ts';
import { regionAreas } from './lifeinfo.ts';

const LN10 = Math.LN10;

/** A display hash in 0..1 (positions only; not the simulation's streams). */
function h01(a: number, b: number, c: number): number {
  let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(c + 0x27d4eb2f, 0x165667b1);
  x ^= x >>> 15;
  x = Math.imul(x, 0x2c1b3c6d);
  x ^= x >>> 12;
  x = Math.imul(x, 0x297a2d39);
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

/** Dot colour of a species: what kind of life it is, readable against land and sea. */
export function hubColor(w: World, s: number): [number, number, number] {
  const sp = w.life!.sp;
  if (sp.sapient[s] >= 0) return [1, 0.86, 0.3];
  switch (sp.kingdom[s]) {
    case KINGDOM.animal:
      if (sp.troph[s] >= TROPH.carnivore) return sp.troph[s] === TROPH.apex ? [0.95, 0.25, 0.25] : [1, 0.45, 0.25];
      return sp.troph[s] === TROPH.omnivore ? [1, 0.68, 0.3] : [1, 0.82, 0.45];
    case KINGDOM.fungus:
      return [0.86, 0.72, 0.95];
    case KINGDOM.plant: {
      const c = [0, 0, 0];
      hsvToRgb(sp.hue[s], Math.min(0.9, sp.sat[s] + 0.15), Math.min(0.95, sp.val[s] + 0.35), c);
      return [c[0] / 255, c[1] / 255, c[2] / 255];
    }
    default:
      return [0.45, 0.95, 0.9];
  }
}

/** Kinds of dot, drawn in this order so the rarest, most interesting life is never culled first. */
const GROUPS = [
  (k: number, sap: boolean) => sap,
  (k: number) => k === KINGDOM.animal,
  (k: number) => k === KINGDOM.plant,
  (k: number) => k === KINGDOM.fungus,
  (k: number) => k === KINGDOM.microbe,
];

/**
 * The "Life on the map" glyph layer. Population hubs first (sapient, animals, plants, fungi, then
 * microbes), then forest canopies, so a renderer that caps the instance count keeps the hubs.
 * A positive size is a marker the renderer keeps a few pixels wide at any zoom (sapient life and
 * animals); a negative size is scenery at true size that fades out below a pixel or two (plant,
 * fungus and microbe hubs, canopies). Scenery with alpha under 0.9 (microbes, canopies) gets no
 * dark halo, so it reads as texture on the ground rather than as a marker.
 */
export function lifeMarks(w: World): GlyphSet {
  const empty = { pos: new Float32Array(0), tan: new Float32Array(0), size: new Float32Array(0), col: new Float32Array(0) };
  const L = w.life;
  if (!L || L.nE === 0) return empty;
  const g = w.grid, f = w.f, sp = L.sp;
  const rg = getRegionGrid(g.f);
  const R = rg.R;
  const E = w.shown?.elev ?? f.elev;
  const Lv = w.oceansExist ? (w.shown ? w.shown.seaLevel : w.seaLevel) : -Infinity;
  const area = regionAreas(w, rg);
  // glyph arrays, grown by doubling (written in place rather than pushed and copied)
  let cap = 4096, m = 0;
  let pos = new Float32Array(cap * 3), tan = new Float32Array(cap * 3), size = new Float32Array(cap), col = new Float32Array(cap * 4);
  const sp0 = g.spacing;

  const put = (c: number, j: number, k: number, sz: number, r0: number, g0: number, b0: number, a: number, spread: number) => {
    if (m === cap) {
      cap *= 2;
      const p2 = new Float32Array(cap * 3); p2.set(pos); pos = p2;
      const t2 = new Float32Array(cap * 3); t2.set(tan); tan = t2;
      const s2 = new Float32Array(cap); s2.set(size); size = s2;
      const c2 = new Float32Array(cap * 4); c2.set(col); col = c2;
    }
    // jitter inside the cell so hubs read as scattered populations, not a lattice
    const u = (h01(c, j, k) - 0.5) * spread * sp0, v = (h01(c, j, k + 7) - 0.5) * spread * sp0;
    const x = g.pos[c * 3] + u * g.east[c * 3] + v * g.north[c * 3];
    const y = g.pos[c * 3 + 1] + u * g.east[c * 3 + 1] + v * g.north[c * 3 + 1];
    const z = g.pos[c * 3 + 2] + u * g.east[c * 3 + 2] + v * g.north[c * 3 + 2];
    const n = Math.hypot(x, y, z);
    pos[m * 3] = x / n;
    pos[m * 3 + 1] = y / n;
    pos[m * 3 + 2] = z / n;
    tan[m * 3] = g.north[c * 3];
    tan[m * 3 + 1] = g.north[c * 3 + 1];
    tan[m * 3 + 2] = g.north[c * 3 + 2];
    size[m] = sz;
    col[m * 4] = r0;
    col[m * 4 + 1] = g0;
    col[m * 4 + 2] = b0;
    col[m * 4 + 3] = a;
    m++;
  };

  // the most numerous species of each kind in each region (and its density, per km²)
  const best = new Int32Array(R * GROUPS.length).fill(-1);
  const bestD = new Float64Array(R * GROUPS.length);
  // the largest land producer by biomass per region (woody plants make forests)
  const tree = new Int32Array(R).fill(-1);
  const treeB = new Float64Array(R);
  // per species, once: its kind of dot (−1: none), its biomass weight and its body mass
  const grp = new Int8Array(sp.n).fill(-2);
  const wgtS = new Float64Array(sp.n);
  const massS = new Float64Array(sp.n);
  for (let i = 0; i < L.nE; i++) {
    const s = L.eSp[i], r = L.eReg[i];
    if (grp[s] === -2) {
      const k = sp.kingdom[s], sap = sp.sapient[s] >= 0;
      grp[s] = -1;
      for (let gi = 0; gi < GROUPS.length; gi++) {
        if (GROUPS[gi](k, sap)) {
          grp[s] = gi;
          break;
        }
      }
      // weigh by biomass so a few large animals beat a cloud of tiny ones
      wgtS[s] = Math.exp(Math.max(0, sp.logM[s]) * LN10 * 0.25);
      massS[s] = Math.exp(sp.logM[s] * LN10);
    }
    const gi = grp[s];
    if (gi >= 0) {
      const a = area[r * 3 + REALM_HAB[sp.realm[s]]];
      const d = a > 0 ? L.eN[i] / (a / 1e6) : 0;
      const o = r * GROUPS.length + gi;
      const score = d * wgtS[s];
      if (score > bestD[o]) {
        bestD[o] = score;
        best[o] = s;
      }
    }
    if (sp.troph[s] === TROPH.producer && sp.realm[s] === REALM.land && sp.kingdom[s] === KINGDOM.plant) {
      const bm = L.eN[i] * massS[s];
      if (bm > treeB[r]) {
        treeB[r] = bm;
        tree[r] = s;
      }
    }
  }
  // hubs: one to five dots per region and kind, more where denser
  const colors = new Map<number, [number, number, number]>();
  for (let gi = 0; gi < GROUPS.length; gi++) {
    for (let r = 0; r < R; r++) {
      const s = best[r * GROUPS.length + gi];
      if (s < 0) continue;
      const sea = REALM_HAB[sp.realm[s]] === 0;
      const sap = gi === 0;
      const n = Math.max(1, Math.min(sap ? 6 : 4, Math.round(Math.log10(1 + bestD[r * GROUPS.length + gi]) * 0.6)));
      let rgb = colors.get(s);
      if (!rgb) colors.set(s, (rgb = hubColor(w, s)));
      // sapient life and animals stay visible from orbit (a positive size keeps a few pixels);
      // plants, fungi and microbes are scenery that appears as you zoom in (a negative size)
      const sz = (sap ? 0.12 : gi === 4 ? -0.045 : gi === 1 ? 0.075 : -0.06) * sp0;
      let placed = 0;
      const a = rg.rcStart[r], b = rg.rcStart[r + 1];
      for (let t = 0; t < 4 * n && placed < n; t++) {
        const c = rg.rcCells[a + Math.floor(h01(r, s, t) * (b - a))];
        if ((E[c] < Lv) !== sea) continue;
        put(c, s, t, sz, rgb[0], rgb[1], rgb[2], gi === 4 ? 0.55 : 0.95, 0.8);
        placed++;
      }
    }
  }
  // forest canopies: where plants have become woody (≥ 1 kg) and cover is dense
  for (let c = 0; c < g.N; c++) {
    if (E[c] < Lv || f.ice[c] > 0.5) continue;
    const cv = L.plantCover[c];
    if (cv < 0.45) continue;
    const s = tree[rg.cellRegion[c]];
    if (s < 0 || sp.logM[s] < 0) continue;
    const woody = Math.min(1, (sp.logM[s] + 0.5) / 3);
    const n = 2 + Math.floor(cv * 4 * woody);
    const r8 = L.pigment[c * 3] / 255, g8 = L.pigment[c * 3 + 1] / 255, b8 = L.pigment[c * 3 + 2] / 255;
    for (let j = 0; j < n; j++) {
      const shade = 0.45 + 0.25 * h01(c, j, 3);
      put(c, j, 11, -(0.08 + 0.07 * woody) * sp0 * (0.8 + 0.4 * h01(c, j, 5)), r8 * shade, g8 * shade, b8 * shade, 0.85, 1.0);
    }
  }
  return { pos: pos.slice(0, m * 3), tan: tan.slice(0, m * 3), size: size.slice(0, m), col: col.slice(0, m * 4) };
}

/** Entry indices grouped by species (a counting sort): entries of s are idx[start[s]..start[s+1]). */
export function entrySpans(w: World): { start: Int32Array; idx: Int32Array } {
  const L = w.life!;
  const start = new Int32Array(L.sp.n + 1);
  for (let i = 0; i < L.nE; i++) start[L.eSp[i] + 1]++;
  for (let s = 0; s < L.sp.n; s++) start[s + 1] += start[s];
  const fill = start.slice(0, L.sp.n);
  const idx = new Int32Array(L.nE);
  for (let i = 0; i < L.nE; i++) idx[fill[L.eSp[i]]++] = i;
  return { start, idx };
}

/** Population-weighted centre of the heart of a species' range (a unit vector), or null. */
export function rangeCentre(w: World, s: number, spans = entrySpans(w)): [number, number, number] | null {
  const L = w.life;
  if (!L || s <= 0 || s >= L.sp.n) return null;
  const a0 = spans.start[s], b0 = spans.start[s + 1];
  if (b0 <= a0) return null;
  const rg = getRegionGrid(w.grid.f);
  const area = regionAreas(w, rg);
  const h = REALM_HAB[L.sp.realm[s]];
  const g = w.grid;
  // ranked by density (densest first, ties to the lower region id); one pass finds the densest
  const dens = (i: number) => {
    const a = area[L.eReg[i] * 3 + h];
    return a > 0 ? L.eN[i] / a : 0;
  };
  const before = (i: number, j: number) => {
    const di = dens(i), dj = dens(j);
    return di > dj || (di === dj && L.eReg[i] < L.eReg[j]);
  };
  let top = spans.idx[a0];
  for (let k = a0 + 1; k < b0; k++) if (before(spans.idx[k], top)) top = spans.idx[k];
  // the densest region and the five densest regions near it (within ~25°): the heart of the range,
  // so a species living on two continents does not get a centre in the sea between them
  const c0 = rg.centerCell[L.eReg[top]];
  const best: number[] = [];
  for (let k = a0; k < b0; k++) {
    const i = spans.idx[k];
    const c = rg.centerCell[L.eReg[i]];
    if (g.pos[c * 3] * g.pos[c0 * 3] + g.pos[c * 3 + 1] * g.pos[c0 * 3 + 1] + g.pos[c * 3 + 2] * g.pos[c0 * 3 + 2] <= 0.9) continue;
    // keep the five best, in rank order (insertion into a short list)
    let j = best.length;
    if (j === 5 && !before(i, best[4])) continue;
    if (j < 5) best.push(i);
    else j = 4;
    while (j > 0 && before(i, best[j - 1])) {
      best[j] = best[j - 1];
      j--;
    }
    best[j] = i;
  }
  let x = 0, y = 0, z = 0;
  for (const i of best) {
    const c = rg.centerCell[L.eReg[i]];
    const n = L.eN[i];
    x += g.pos[c * 3] * n;
    y += g.pos[c * 3 + 1] * n;
    z += g.pos[c * 3 + 2] * n;
  }
  const n = Math.hypot(x, y, z);
  if (!(n > 0)) return [g.pos[c0 * 3], g.pos[c0 * 3 + 1], g.pos[c0 * 3 + 2]];
  return [x / n, y / n, z / n];
}

/** Notable species: multicellular, and spread over at least three regions. */
function notable(w: World, s: number): boolean {
  const sp = w.life!.sp;
  return sp.kingdom[s] !== KINGDOM.microbe && sp.nReg[s] >= 3;
}

/**
 * Worker-side memory for the life view: migration trails of the species being followed (every
 * sapient species and the selected one) and the last place of each notable species, so its
 * death can be marked where it lived. Display only; reset with the world.
 */
export class LifeWatch {
  private trails = new Map<number, number[]>();
  private lastAt = new Map<number, [number, number, number]>();
  private world: World | null = null;
  private tick = -1;

  reset(): void {
    this.trails.clear();
    this.lastAt.clear();
    this.world = null;
    this.tick = -1;
  }

  /** Beacons for sapient species (and the followed one), and the cues for deaths since last time. */
  update(w: World, follow: number): { beacons: LifeBeacon[]; cues: LifeCue[] } {
    const L = w.life;
    if (this.world !== w) {
      this.reset();
      this.world = w;
    }
    if (!L) return { beacons: [], cues: [] };
    const fresh = this.tick !== w.geoTicks;
    this.tick = w.geoTicks;
    const sp = L.sp;
    const cues: LifeCue[] = [];
    const spans = entrySpans(w);
    if (fresh) {
      // deaths since the last frame, where the species last lived
      for (const [s, at] of this.lastAt) {
        if (sp.died[s] >= 0) {
          cues.push({ dir: at, kind: sp.sapient[s] >= 0 ? 'sapient' : sp.kingdom[s] === KINGDOM.animal ? 'animal' : 'plant', name: sp.names[s], id: s });
          this.lastAt.delete(s);
        }
      }
      for (let s = 1; s < sp.n; s++) {
        if (sp.died[s] >= 0 || !notable(w, s)) continue;
        const c = rangeCentre(w, s, spans);
        if (c) this.lastAt.set(s, c);
      }
    }
    const beacons: LifeBeacon[] = [];
    const watch = new Set<number>();
    for (let s = 1; s < sp.n; s++) if (sp.sapient[s] >= 0 && sp.died[s] < 0) watch.add(s);
    if (follow > 0 && follow < sp.n && sp.died[follow] < 0) watch.add(follow);
    for (const s of [...watch].sort((a, b) => a - b)) {
      const c = rangeCentre(w, s, spans);
      if (!c) continue;
      let tr = this.trails.get(s);
      if (!tr) this.trails.set(s, (tr = []));
      const n = tr.length;
      // a new trail point once the centre has moved about a degree
      if (fresh && (n === 0 || (tr[n - 3] - c[0]) ** 2 + (tr[n - 2] - c[1]) ** 2 + (tr[n - 1] - c[2]) ** 2 > 3e-4)) {
        tr.push(c[0], c[1], c[2]);
        if (tr.length > 64 * 3) tr.splice(0, 3);
      }
      beacons.push({ id: s, name: sp.names[s], dir: c, sapient: sp.sapient[s] >= 0, trail: tr.slice() });
    }
    for (const s of [...this.trails.keys()]) if (!watch.has(s)) this.trails.delete(s);
    return { beacons, cues: cues.slice(0, 12) };
  }
}
