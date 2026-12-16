// Layer data for the map modes (DESIGN.md §5.5): per-cell fill colours, line sets, glyph sets and
// the ocean currents, all derived from the world's display fields. Runs in the sim worker; nothing
// here feeds back into the world (so none of it is saved or fingerprinted).

import { lifeMarks } from './lifeview.ts';
import { peopleFill, peopleGlyphs, peopleLines } from './peopleview.ts';
import { foodOf } from './foodview.ts';
import { bestPotential } from '../sim/peoples/food.ts';
import { BIOME } from '../sim/climate.ts';
import { solveCurrents } from '../sim/currents.ts';
import { getGrid, locate, type Grid } from '../sim/grid.ts';
import { BOUNDARY, type World } from '../sim/world.ts';
import {
  BIOME_COLORS, BOUNDARY_COLORS, CRUST_COLORS, PLATE_COLORS, RAMP_DENSITY, RAMP_FOOD, RAMP_RAIN, RAMP_RICHNESS, RAMP_TEMP, TROPH_COLORS, ZONE_COLORS, ZONE_NAMES, climateZone, colorPlates, sampleRamp, type RGB,
} from '../render/palette.ts';
import { getRegionGrid, NHAB } from '../sim/life/regions.ts';
import { REALM, REALM_HAB } from '../sim/life/species.ts';
import { regionTopTroph, speciesDensity } from './lifeinfo.ts';
import { TEX_WIDTH, texHeight, type GlyphSet, type LayerPayload, type LayerRequest, type LineSet, type PlateInfo } from './protocol.ts';

// ------------------------------------------------------------------ dual edges (cached per grid)
interface Dual {
  /** Circumcentre of every triangle (unit vectors, 3T). */
  tv: Float32Array;
  /** Edges between neighbouring cells: cells (a < b) and the two triangles either side. */
  ea: Int32Array;
  eb: Int32Array;
  t1: Int32Array;
  t2: Int32Array;
}
const dualCache = new WeakMap<Grid, Dual>();
export function dualOf(g: Grid): Dual {
  const hit = dualCache.get(g);
  if (hit) return hit;
  const tv = new Float32Array(g.T * 3);
  const P = g.pos;
  for (let t = 0; t < g.T; t++) {
    const a = g.tri[t * 3] * 3, b = g.tri[t * 3 + 1] * 3, c = g.tri[t * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    // triangles are CCW from outside, so the normal points outward
    tv[t * 3] = nx; tv[t * 3 + 1] = ny; tv[t * 3 + 2] = nz;
  }
  let count = 0;
  for (let c = 0; c < g.N; c++) for (let q = g.cellTriStart[c]; q < g.cellTriStart[c + 1]; q++) if (g.nbr[q] > c) count++;
  const ea = new Int32Array(count), eb = new Int32Array(count), t1 = new Int32Array(count), t2 = new Int32Array(count);
  let k = 0;
  for (let c = 0; c < g.N; c++) {
    const s = g.cellTriStart[c], e = g.cellTriStart[c + 1], deg = e - s;
    for (let q = 0; q < deg; q++) {
      const n = g.nbr[s + q];
      if (n <= c) continue;
      // cellTri[q] spans (nbr[q], nbr[q+1]); the triangle before it spans (nbr[q-1], nbr[q])
      ea[k] = c; eb[k] = n; t1[k] = g.cellTri[s + q]; t2[k] = g.cellTri[s + ((q + deg - 1) % deg)];
      k++;
    }
  }
  const d = { tv, ea, eb, t1, t2 };
  dualCache.set(g, d);
  return d;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const byte = (x: number): number => Math.round(clamp01(x) * 255);

/** Plate-motion speed (cm/yr) and compass heading at a unit position, for the plate in slot p. */
export function plateMotion(w: World, p: number, x: number, y: number, z: number, out: { speed: number; tx: number; ty: number; tz: number }): void {
  const T = w.tect;
  const ax = T.axis[p * 3], ay = T.axis[p * 3 + 1], az = T.axis[p * 3 + 2];
  const al = Math.hypot(ax, ay, az) || 1;
  // v = ω (axis × x) in radians per Myr on the unit sphere
  let vx = (ay / al) * z - (az / al) * y, vy = (az / al) * x - (ax / al) * z, vz = (ax / al) * y - (ay / al) * x;
  const om = T.omega[p];
  vx *= om; vy *= om; vz *= om;
  const m = Math.hypot(vx, vy, vz);
  // 1 km/Myr = 1 mm/yr = 0.1 cm/yr
  out.speed = m * w.params.radiusKm * 0.1;
  if (m > 0) {
    out.tx = vx / m; out.ty = vy / m; out.tz = vz / m;
  } else {
    out.tx = out.ty = out.tz = 0;
  }
}

/** Heading (degrees clockwise from north) of a tangent vector at cell c. */
export function headingOf(g: Grid, c: number, tx: number, ty: number, tz: number): number {
  const e = tx * g.east[c * 3] + ty * g.east[c * 3 + 1] + tz * g.east[c * 3 + 2];
  const n = tx * g.north[c * 3] + ty * g.north[c * 3 + 1] + tz * g.north[c * 3 + 2];
  return ((Math.atan2(e, n) * 180) / Math.PI + 360) % 360;
}

// ------------------------------------------------------------------ builder
export class LayerBuilder {
  private plateColor = new Map<number, number>();
  private psi: Float32Array | null = null;
  private psiN = 0;
  private currents: Float32Array | null = null;
  private currentsAt = -1e9;
  private currentsTick = -1;
  private owner: World | null = null;
  /** The selected species for the range layers (−1: none). */
  private species = -1;
  private lifeMarksTick = -1;
  private lifeMarksAt = -Infinity;
  private now = 0;
  private forceGlyphs = false;

  /** Clears everything tied to one world (a new world, or a loaded save). */
  reset(): void {
    this.plateColor.clear();
    this.psi = null;
    this.currents = null;
    this.currentsAt = -1e9;
    this.currentsTick = -1;
    this.owner = null;
    this.lifeMarksTick = -1;
    this.lifeMarksAt = -Infinity;
  }

  /**
   * Data for the requested overlays. Fills are cheap and always rebuilt; lines and glyphs are
   * rebuilt with them (they are small); the currents solve is throttled to once per 2 s of wall
   * clock unless `force` (a new world or a toggle).
   */
  build(w: World, req: LayerRequest, now: number, force: boolean): LayerPayload {
    if (this.owner !== w) {
      this.reset();
      this.owner = w;
    }
    const out: LayerPayload = { fills: {}, lines: {}, glyphs: {} };
    this.species = req.species ?? -1;
    this.forceGlyphs = force;
    this.now = now;
    for (const id of req.fills) {
      const a = this.fill(w, id);
      if (a) out.fills[id] = a;
    }
    for (const id of req.lines) {
      const l = this.line(w, id);
      if (l) out.lines[id] = l;
    }
    for (const id of req.glyphs) {
      const gset = this.glyph(w, id);
      if (gset) out.glyphs[id] = gset;
    }
    const needPlates = req.fills.includes('plateTint') || req.glyphs.includes('plateArrows') || req.lines.includes('boundaries');
    if (needPlates) out.plates = this.plateInfo(w);
    if (req.flows.includes('currents')) {
      const c = this.solveCurrents(w, now, force);
      // a copy: the payload is transferred (detached) and the cache stays
      out.currents = c ? c.slice() : null;
    }
    return out;
  }

  /** Surface current at a cell (east, north; m/s) from the last solve, or zeros. */
  currentAt(c: number): [number, number] {
    const u = this.currents;
    return u ? [u[c * 2], u[c * 2 + 1]] : [0, 0];
  }

  // ---------------------------------------------------------------- fills
  private fill(w: World, id: string): Uint8Array | null {
    const g = w.grid, f = w.f, N = g.N;
    const E = w.shown?.elev ?? f.elev;
    const L = w.shown ? w.shown.seaLevel : w.seaLevel;
    const sea = (c: number): boolean => w.oceansExist && E[c] < L;
    const a = new Uint8Array(TEX_WIDTH * texHeight(N) * 4);
    const put = (c: number, rgb: RGB, alpha = 1): void => {
      const o = c * 4;
      a[o] = byte(rgb[0]);
      a[o + 1] = byte(rgb[1]);
      a[o + 2] = byte(rgb[2]);
      a[o + 3] = byte(alpha);
    };
    switch (id) {
      case 'crust':
        for (let c = 0; c < N; c++) put(c, f.crustType[c] === 1 ? CRUST_COLORS.continental : CRUST_COLORS.oceanic);
        return a;
      case 'plateTint': {
        const ci = this.plateColors(w);
        for (let c = 0; c < N; c++) put(c, PLATE_COLORS[ci.get(f.plate[c]) ?? 0]);
        return a;
      }
      case 'biomeFill':
        for (let c = 0; c < N; c++) put(c, BIOME_COLORS[f.biome[c]] ?? BIOME_COLORS[0]);
        return a;
      case 'zonesFill': {
        const pet = w.shown?.pet;
        for (let c = 0; c < N; c++) {
          if (sea(c)) {
            put(c, ZONE_COLORS[0]);
            continue;
          }
          const b = f.biome[c];
          const ai = pet && pet[c] > 0 ? f.precip[c] / pet[c] : 0;
          const z = climateZone(f.tempMean[c], f.tempAmp[c], f.precip[c], ai, b === BIOME.mediterranean, b === BIOME.alpine, b === BIOME.iceSheet || f.ice[c] > 0.5);
          put(c, ZONE_COLORS[z]);
        }
        return a;
      }
      case 'tempFill':
        for (let c = 0; c < N; c++) put(c, sampleRamp(RAMP_TEMP, f.tempMean[c]));
        return a;
      case 'rainFill':
        for (let c = 0; c < N; c++) put(c, sampleRamp(RAMP_RAIN, f.precip[c]), sea(c) ? 0.55 : 1);
        return a;
      case 'clouds':
        for (let c = 0; c < N; c++) put(c, [1, 1, 1], clamp01(f.cloud[c] * 1.15 - 0.1));
        return a;
      case 'lakes':
        for (let c = 0; c < N; c++) if (f.lake[c] > 0.5 && !sea(c)) put(c, [0.2, 0.5, 0.9]);
        return a;
      case 'richness':
      case 'vegetation':
      case 'foodChain':
      case 'speciesRange':
        this.lifeFill(w, id, a, put, sea);
        return a;
      case 'foodPotential': {
        if (!w.life) return a;
        const fp = foodOf(w);
        for (let c = 0; c < N; c++) {
          if (sea(c)) continue;
          const k = bestPotential(fp, c);
          if (k > 0.005) put(c, sampleRamp(RAMP_FOOD, k), fp.routes[c] ? 0.9 : 0.6);
        }
        return a;
      }
      case 'seismic': {
        const h = this.seismic(w);
        for (let c = 0; c < N; c++) if (h[c] > 0.04) put(c, sampleRamp({ unit: '', stops: [[0, 0.95, 0.75, 0.3], [1, 0.8, 0.1, 0.1]] }, h[c]), clamp01(h[c] * 1.4));
        return a;
      }
    }
    if (peopleFill(w, id, put)) return a;
    return null;
  }

  /**
   * Life fills (session 4). Richness and the food chain count a place's species in the cell's own
   * habitat (the sea's in the sea; land and fresh water on land); vegetation is the plant cover in
   * its pigment; a species' range is its density relative to its densest region.
   */
  private lifeFill(w: World, id: string, a: Uint8Array, put: (c: number, rgb: RGB, alpha?: number) => void, sea: (c: number) => boolean): void {
    const L = w.life;
    if (!L) return;
    const g = w.grid, N = g.N;
    const rg = getRegionGrid(g.f);
    if (id === 'vegetation') {
      for (let c = 0; c < N; c++) {
        const cv = L.plantCover[c];
        if (cv < 0.02 || sea(c)) continue;
        put(c, [L.pigment[c * 3] / 255, L.pigment[c * 3 + 1] / 255, L.pigment[c * 3 + 2] / 255], Math.pow(cv, 0.7));
      }
      return;
    }
    if (id === 'richness') {
      const n = new Int32Array(rg.R * 2);
      for (let i = 0; i < L.nE; i++) n[L.eReg[i] * 2 + (REALM_HAB[L.sp.realm[L.eSp[i]]] === 0 ? 0 : 1)]++;
      for (let c = 0; c < N; c++) {
        const k = n[rg.cellRegion[c] * 2 + (sea(c) ? 0 : 1)];
        if (k > 0) put(c, sampleRamp(RAMP_RICHNESS, k));
      }
      return;
    }
    if (id === 'foodChain') {
      const top = regionTopTroph(L, rg.R);
      for (let c = 0; c < N; c++) {
        const r = rg.cellRegion[c];
        const t = sea(c) ? top[r * NHAB] : Math.max(top[r * NHAB + 2], top[r * NHAB + 1]);
        if (t >= 0) put(c, TROPH_COLORS[t]);
      }
      return;
    }
    // speciesRange
    const s = this.species;
    const d = speciesDensity(w, s);
    if (!d) return;
    let max = 0;
    for (let r = 0; r < rg.R; r++) if (d[r] > max) max = d[r];
    if (!(max > 0)) return;
    const marine = L.sp.realm[s] === REALM.marine;
    for (let c = 0; c < N; c++) {
      const v = d[rg.cellRegion[c]];
      if (!(v > 0) || sea(c) !== marine) continue;
      const x = clamp01(1 + Math.log10(v / max) / 3);
      put(c, sampleRamp(RAMP_DENSITY, x), 0.45 + 0.55 * x);
    }
  }

  /** Whether each cell is in the selected species' range (its habitat in a region it lives in). */
  private inRange(w: World): Uint8Array | null {
    const L = w.life;
    const s = this.species;
    const d = speciesDensity(w, s);
    if (!L || !d) return null;
    const g = w.grid;
    const rg = getRegionGrid(g.f);
    const E = w.shown?.elev ?? w.f.elev;
    const Lv = w.shown ? w.shown.seaLevel : w.seaLevel;
    const marine = L.sp.realm[s] === REALM.marine;
    const m = new Uint8Array(g.N);
    for (let c = 0; c < g.N; c++) m[c] = d[rg.cellRegion[c]] > 0 && (w.oceansExist && E[c] < Lv) === marine ? 1 : 0;
    return m;
  }

  private speciesEdge(w: World): LineSet {
    const m = this.inRange(w);
    if (!m) return { pos: new Float32Array(0), col: new Float32Array(0) };
    const d = dualOf(w.grid);
    const pos: number[] = [];
    const col: number[] = [];
    for (let k = 0; k < d.ea.length; k++) {
      if (m[d.ea[k]] === m[d.eb[k]]) continue;
      const p = d.t1[k] * 3, q = d.t2[k] * 3;
      pos.push(d.tv[p], d.tv[p + 1], d.tv[p + 2], d.tv[q], d.tv[q + 1], d.tv[q + 2]);
      col.push(1, 0.95, 0.6, 1, 1, 0.95, 0.6, 1);
    }
    return { pos: new Float32Array(pos), col: new Float32Array(col) };
  }

  /** Relative earthquake hazard 0..1: plate-boundary type, mountain-building, smoothed over the neighbours. */
  seismic(w: World): Float32Array {
    const g = w.grid, f = w.f, N = g.N;
    let h = new Float32Array(N);
    for (let c = 0; c < N; c++) {
      const b = f.boundary[c];
      const base = b === BOUNDARY.convergent || b === BOUNDARY.collision ? 1 : b === BOUNDARY.transform ? 0.7 : b === BOUNDARY.divergent ? 0.35 : 0;
      h[c] = Math.min(1, base + 0.35 * f.orogeny[c]);
    }
    for (let pass = 0; pass < 2; pass++) {
      const n = new Float32Array(N);
      for (let c = 0; c < N; c++) {
        let m = 0;
        for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) m = Math.max(m, h[g.nbr[q]]);
        n[c] = Math.max(h[c], 0.62 * m);
      }
      h = n;
    }
    return h;
  }

  // ---------------------------------------------------------------- plates
  private plateColors(w: World): Map<number, number> {
    const g = w.grid, f = w.f;
    const nb = new Map<number, Set<number>>();
    for (let c = 0; c < g.N; c++) {
      const p = f.plate[c];
      let s = nb.get(p);
      if (!s) nb.set(p, (s = new Set()));
      for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
        const o = f.plate[g.nbr[q]];
        if (o !== p) s.add(o);
      }
    }
    return colorPlates(nb, this.plateColor);
  }

  private plateInfo(w: World): PlateInfo[] {
    const g = w.grid, f = w.f;
    const ci = this.plateColors(w);
    const area = new Map<number, number>();
    const cont = new Map<number, number>();
    const cx = new Map<number, number[]>();
    for (let c = 0; c < g.N; c++) {
      const p = f.plate[c];
      area.set(p, (area.get(p) ?? 0) + g.area[c]);
      if (f.crustType[c] === 1) cont.set(p, (cont.get(p) ?? 0) + g.area[c]);
      let v = cx.get(p);
      if (!v) cx.set(p, (v = [0, 0, 0]));
      v[0] += g.pos[c * 3] * g.area[c];
      v[1] += g.pos[c * 3 + 1] * g.area[c];
      v[2] += g.pos[c * 3 + 2] * g.area[c];
    }
    const m = { speed: 0, tx: 0, ty: 0, tz: 0 };
    const out: PlateInfo[] = [];
    for (const [id, a] of [...area.entries()].sort((x, y) => y[1] - x[1])) {
      const v = cx.get(id)!;
      const l = Math.hypot(v[0], v[1], v[2]) || 1;
      plateMotion(w, id, v[0] / l, v[1] / l, v[2] / l, m);
      out.push({ id, colorIndex: ci.get(id) ?? 0, areaShare: a / (4 * Math.PI), speedCmYr: m.speed, continental: (cont.get(id) ?? 0) > a / 2 });
    }
    return out;
  }

  // ---------------------------------------------------------------- lines
  private line(w: World, id: string): LineSet | null {
    if (id === 'boundaries') return this.boundaries(w);
    if (id === 'speciesEdge') return this.speciesEdge(w);
    if (id === 'isotherms') return this.isotherms(w);
    return peopleLines(w, id);
  }

  private boundaries(w: World): LineSet {
    const g = w.grid, f = w.f;
    const d = dualOf(g);
    const pos: number[] = [];
    const col: number[] = [];
    const prio = [0, 2, 3, 1, 4]; // transform < divergent < convergent < collision
    for (let k = 0; k < d.ea.length; k++) {
      const a = d.ea[k], b = d.eb[k];
      if (f.plate[a] === f.plate[b]) continue;
      let ty = Math.max(f.boundary[a], f.boundary[b]) as number;
      if (f.boundary[a] !== f.boundary[b]) ty = prio[f.boundary[a]] >= prio[f.boundary[b]] ? f.boundary[a] : f.boundary[b];
      if (ty === 0) ty = BOUNDARY.transform;
      const c = BOUNDARY_COLORS[ty];
      const p = d.t1[k] * 3, q = d.t2[k] * 3;
      pos.push(d.tv[p], d.tv[p + 1], d.tv[p + 2], d.tv[q], d.tv[q + 1], d.tv[q + 2]);
      col.push(c[0], c[1], c[2], 1, c[0], c[1], c[2], 1);
    }
    return { pos: new Float32Array(pos), col: new Float32Array(col) };
  }

  private isotherms(w: World): LineSet {
    const g = w.grid, T = w.f.tempMean, P = g.pos;
    const levels: [number, RGB][] = [[0, [0.55, 0.8, 1.0]], [10, [0.95, 0.85, 0.4]], [18, [0.95, 0.5, 0.2]]];
    const pos: number[] = [];
    const col: number[] = [];
    const pt = new Float64Array(6);
    for (const [lv, c] of levels) {
      for (let t = 0; t < g.T; t++) {
        const i0 = g.tri[t * 3], i1 = g.tri[t * 3 + 1], i2 = g.tri[t * 3 + 2];
        const v0 = T[i0] - lv, v1 = T[i1] - lv, v2 = T[i2] - lv;
        if ((v0 >= 0) === (v1 >= 0) && (v1 >= 0) === (v2 >= 0)) continue;
        let n = 0;
        const edge = (ia: number, ib: number, va: number, vb: number): void => {
          if ((va >= 0) === (vb >= 0)) return;
          const s = va / (va - vb);
          const x = P[ia * 3] + s * (P[ib * 3] - P[ia * 3]), y = P[ia * 3 + 1] + s * (P[ib * 3 + 1] - P[ia * 3 + 1]), z = P[ia * 3 + 2] + s * (P[ib * 3 + 2] - P[ia * 3 + 2]);
          const l = Math.hypot(x, y, z) || 1;
          pt[n * 3] = x / l; pt[n * 3 + 1] = y / l; pt[n * 3 + 2] = z / l;
          n++;
        };
        edge(i0, i1, v0, v1);
        edge(i1, i2, v1, v2);
        edge(i2, i0, v2, v0);
        if (n === 2) {
          pos.push(pt[0], pt[1], pt[2], pt[3], pt[4], pt[5]);
          col.push(c[0], c[1], c[2], 1, c[0], c[1], c[2], 1);
        }
      }
    }
    return { pos: new Float32Array(pos), col: new Float32Array(col) };
  }

  // ---------------------------------------------------------------- glyphs
  private glyph(w: World, id: string): GlyphSet | null {
    if (id === 'plateArrows') return this.plateArrows(w);
    if (id === 'volcanoes') return this.volcanoes(w);
    if (id === 'lifeMarks') {
      // rebuilt once per simulation tick (the hubs and canopies only change when life does), and
      // at most three times a second while time races (a build takes 5–20 ms at XS)
      if (!this.forceGlyphs && (this.lifeMarksTick === w.geoTicks || this.now - this.lifeMarksAt < 330)) return null;
      this.lifeMarksTick = w.geoTicks;
      this.lifeMarksAt = this.now;
      return lifeMarks(w);
    }
    return peopleGlyphs(w, id);
  }

  private plateArrows(w: World): GlyphSet {
    const g = w.grid;
    const sites = getGrid(8);
    const pos: number[] = [], tan: number[] = [], size: number[] = [], col: number[] = [];
    const m = { speed: 0, tx: 0, ty: 0, tz: 0 };
    let hint = -1;
    for (let s = 0; s < sites.N; s++) {
      const x = sites.pos[s * 3], y = sites.pos[s * 3 + 1], z = sites.pos[s * 3 + 2];
      const c = locate(g, x, y, z, hint);
      hint = c;
      const p = w.f.plate[c];
      if (!w.tect.alive[p]) continue;
      plateMotion(w, p, x, y, z, m);
      if (m.speed < 0.3) continue;
      // keep the tangent in the plane at x
      const dp = m.tx * x + m.ty * y + m.tz * z;
      let tx = m.tx - x * dp, ty = m.ty - y * dp, tz = m.tz - z * dp;
      const l = Math.hypot(tx, ty, tz) || 1;
      tx /= l; ty /= l; tz /= l;
      pos.push(x, y, z);
      tan.push(tx, ty, tz);
      size.push(Math.min(0.1, 0.03 + 0.0055 * m.speed));
      col.push(1, 1, 1, 0.95);
    }
    return { pos: new Float32Array(pos), tan: new Float32Array(tan), size: new Float32Array(size), col: new Float32Array(col) };
  }

  private volcanoes(w: World): GlyphSet {
    const g = w.grid, V = w.f.volcanism;
    const sites: number[] = [];
    for (let c = 0; c < g.N; c++) {
      const v = V[c];
      if (v < 0.45) continue;
      let top = true;
      for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1] && top; q++) {
        const n = g.nbr[q];
        if (V[n] > v || (V[n] === v && n < c)) top = false;
      }
      if (top) sites.push(c);
    }
    sites.sort((a, b) => V[b] - V[a] || a - b);
    const n = Math.min(sites.length, 400);
    const pos = new Float32Array(n * 3), tan = new Float32Array(n * 3), size = new Float32Array(n), col = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const c = sites[i];
      pos.set([g.pos[c * 3], g.pos[c * 3 + 1], g.pos[c * 3 + 2]], i * 3);
      tan.set([g.north[c * 3], g.north[c * 3 + 1], g.north[c * 3 + 2]], i * 3);
      size[i] = 0.016 + 0.01 * V[c];
      col.set([0.95, 0.3, 0.1, 1], i * 4);
    }
    return { pos, tan, size, col };
  }

  // ---------------------------------------------------------------- currents
  private solveCurrents(w: World, now: number, force: boolean): Float32Array | null {
    if (!w.oceansExist) return null;
    const g = w.grid, N = g.N;
    const tick = w.geoTicks;
    if (this.currents && !force && (now - this.currentsAt < 2000 || tick === this.currentsTick)) return this.currents;
    const E = w.shown?.elev ?? w.f.elev;
    const L = w.shown ? w.shown.seaLevel : w.seaLevel;
    const sea = new Uint8Array(N);
    for (let c = 0; c < N; c++) sea[c] = E[c] < L ? 1 : 0;
    const warm = this.psi && this.psiN === N ? this.psi : null;
    const r = solveCurrents(g, sea, w.f.windE, w.f.windN, warm);
    this.psi = r.psi;
    this.psiN = N;
    const out = new Float32Array(N * 2);
    for (let c = 0; c < N; c++) {
      out[c * 2] = r.u[c];
      out[c * 2 + 1] = r.v[c];
    }
    this.currents = out;
    this.currentsAt = now;
    this.currentsTick = tick;
    return out;
  }
}

export function layerTransferables(p: LayerPayload): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  const add = (a: ArrayBufferView | null | undefined): void => {
    if (a && a.buffer instanceof ArrayBuffer && !out.includes(a.buffer)) out.push(a.buffer);
  };
  for (const a of Object.values(p.fills)) add(a);
  for (const l of Object.values(p.lines)) (add(l.pos), add(l.col));
  for (const gs of Object.values(p.glyphs)) (add(gs.pos), add(gs.tan), add(gs.size), add(gs.col));
  add(p.currents);
  return out;
}

export function zoneName(id: number): string {
  return ZONE_NAMES[id] ?? 'Unknown';
}
