// Peoples on the map (DESIGN.md §5.5, session 5): the civilization fills (political map, cultures,
// languages, religions, population density), lines (borders, trade routes, war fronts), glyphs
// (settlements, battles), state labels and city lights. Display only: reads the world, writes
// nothing back, so none of it is saved or fingerprinted.

import { RAMP_POP, sampleRamp, type RGB } from '../render/palette.ts';
import { ERAS, TECHS } from '../sim/tech/techs.ts';
import { nameAt } from '../sim/lang/language.ts';
import { entityColor, LEVEL, type PeoplesState, type Polity } from '../sim/peoples/state.ts';
import type { World } from '../sim/world.ts';
import { dualOf } from './layerdata.ts';
import type { GlyphSet, LineSet, MapLabel } from './protocol.ts';

/** Entity colour kinds (stable hues per kind, state.ts entityColor). */
export const COLOR_KIND = { polity: 1, culture: 2, language: 3, religion: 4 } as const;

const ERA_INDEX = new Map(ERAS.map((e, i) => [e.id, i]));
const eraCache = new WeakMap<Polity, { n: number; era: number }>();
/** Era index (0 stone … 7 future) of the most advanced tech a polity knows. */
export function polityEra(p: Polity): number {
  const hit = eraCache.get(p);
  if (hit && hit.n === p.techLog.length) return hit.era;
  let era = 0;
  for (const r of p.techLog) if (r.method !== 'lost') era = Math.max(era, ERA_INDEX.get(TECHS[r.tech].era) ?? 0);
  eraCache.set(p, { n: p.techLog.length, era });
  return era;
}

function areaKm(w: World, c: number): number {
  const R = w.params.radiusKm;
  return w.grid.area[c] * R * R;
}

/** A language's colour: its family's hue, shaded toward its own. */
export function languageColor(P: PeoplesState, id: number): RGB {
  const L = P.languages[id];
  const fam = entityColor(COLOR_KIND.language, L.proto);
  if (L.proto === id) return fam;
  const own = entityColor(COLOR_KIND.language + 10, id);
  return [fam[0] * 0.7 + own[0] * 0.3, fam[1] * 0.7 + own[1] * 0.3, fam[2] * 0.7 + own[2] * 0.3];
}

type Put = (c: number, rgb: RGB, alpha?: number) => void;

/** Civilization fills; returns false for an id this module does not draw. */
export function peopleFill(w: World, id: string, put: Put): boolean {
  const P = w.peoples;
  const ids = ['polities', 'cultures', 'languages', 'religions', 'popDensity'];
  if (!ids.includes(id)) return false;
  if (!P) return true;
  const N = w.grid.N;
  const memo = new Map<number, RGB>();
  const col = (kind: number, k: number): RGB => {
    let c = memo.get(k);
    if (!c) memo.set(k, (c = kind === COLOR_KIND.language ? languageColor(P, k) : entityColor(kind, k)));
    return c;
  };
  for (let c = 0; c < N; c++) {
    if (!(P.pop[c] > 0)) continue;
    switch (id) {
      case 'polities': {
        const o = P.owner[c];
        if (o) put(c, col(COLOR_KIND.polity, o), P.polities[o].level >= LEVEL.chiefdom ? 1 : 0.45);
        break;
      }
      case 'cultures':
        if (P.culture[c]) put(c, col(COLOR_KIND.culture, P.culture[c]));
        break;
      case 'languages': {
        const cu = P.culture[c];
        if (cu) put(c, col(COLOR_KIND.language, P.cultures[cu].language));
        break;
      }
      case 'religions':
        if (P.religion[c]) put(c, col(COLOR_KIND.religion, P.religion[c]));
        break;
      case 'popDensity':
        if (P.pop[c] >= 0.005) put(c, sampleRamp(RAMP_POP, P.pop[c]), 0.9);
        break;
    }
  }
  return true;
}


/** Civilization lines; null for an id this module does not draw. */
export function peopleLines(w: World, id: string): LineSet | null {
  if (id !== 'borders' && id !== 'warFronts' && id !== 'tradeRoutes') return null;
  const P = w.peoples;
  // a fresh empty set each time: frames transfer their buffers, so a shared one would be detached
  if (!P) return { pos: new Float32Array(0), col: new Float32Array(0) };
  if (id === 'tradeRoutes') return routeLines(w, P);
  const d = dualOf(w.grid);
  const pos: number[] = [];
  const col: number[] = [];
  const enemies = id === 'warFronts' ? warPairs(P) : null;
  for (let k = 0; k < d.ea.length; k++) {
    const a = P.owner[d.ea[k]], b = P.owner[d.eb[k]];
    if (a === b) continue;
    let rgb: RGB, alpha: number;
    if (enemies) {
      if (!a || !b || !enemies.has(Math.min(a, b) * 65536 + Math.max(a, b))) continue;
      rgb = [1, 0.25, 0.2];
      alpha = 1;
    } else {
      const state = (a && P.polities[a].level >= LEVEL.chiefdom) || (b && P.polities[b].level >= LEVEL.chiefdom);
      rgb = state ? [0.98, 0.94, 0.82] : [0.7, 0.66, 0.6];
      alpha = state ? 0.95 : 0.45;
    }
    const p = d.t1[k] * 3, q = d.t2[k] * 3;
    pos.push(d.tv[p], d.tv[p + 1], d.tv[p + 2], d.tv[q], d.tv[q + 1], d.tv[q + 2]);
    col.push(rgb[0], rgb[1], rgb[2], alpha, rgb[0], rgb[1], rgb[2], alpha);
  }
  return { pos: new Float32Array(pos), col: new Float32Array(col) };
}

function warPairs(P: PeoplesState): Set<number> {
  const s = new Set<number>();
  for (let i = P.wars.length - 1; i >= 1; i--) {
    const wr = P.wars[i];
    if (wr.end < 0) s.add(Math.min(wr.attacker, wr.defender) * 65536 + Math.max(wr.attacker, wr.defender));
  }
  return s;
}

/**
 * Trade routes: a segment between each pair of consecutive path cells. The second vertex colour of
 * each segment carries the distance along the route (1000 km) at both ends, for the moving dashes
 * (overlays.ts DASHED).
 */
function routeLines(w: World, P: PeoplesState): LineSet {
  const g = w.grid, X = g.pos, R = w.params.radiusKm;
  const E = w.shown?.elev ?? w.f.elev;
  const L = w.shown ? w.shown.seaLevel : w.seaLevel;
  let max = 0;
  for (const r of P.routes) max = Math.max(max, r.value);
  const pos: number[] = [];
  const col: number[] = [];
  for (const r of P.routes) {
    const br = 0.45 + 0.55 * Math.min(1, Math.sqrt(r.value / Math.max(1e-9, max)));
    let along = 0;
    for (let i = 0; i + 1 < r.path.length; i++) {
      const a = r.path[i], b = r.path[i + 1];
      const step = Math.hypot(X[b * 3] - X[a * 3], X[b * 3 + 1] - X[a * 3 + 1], X[b * 3 + 2] - X[a * 3 + 2]) * R;
      const sea = E[a] < L || E[b] < L;
      const rgb: RGB = sea ? [0.45, 0.85, 1] : [1, 0.8, 0.35];
      pos.push(X[a * 3], X[a * 3 + 1], X[a * 3 + 2], X[b * 3], X[b * 3 + 1], X[b * 3 + 2]);
      col.push(rgb[0], rgb[1], rgb[2], br, along / 1000, (along + step) / 1000, 0, 0);
      along += step;
    }
  }
  return { pos: new Float32Array(pos), col: new Float32Array(col) };
}

/** Settlement and battle markers; null for an id this module does not draw. */
export function peopleGlyphs(w: World, id: string): GlyphSet | null {
  if (id !== 'settlements' && id !== 'battles') return null;
  const P = w.peoples;
  const g = w.grid;
  const pos: number[] = [], tan: number[] = [], size: number[] = [], col: number[] = [];
  const add = (c: number, s: number, rgb: RGB, a: number): void => {
    pos.push(g.pos[c * 3], g.pos[c * 3 + 1], g.pos[c * 3 + 2]);
    tan.push(g.north[c * 3], g.north[c * 3 + 1], g.north[c * 3 + 2]);
    size.push(s);
    col.push(rgb[0], rgb[1], rgb[2], a);
  };
  if (P && id === 'settlements') {
    const capitals = new Set<number>();
    for (let i = 1; i < P.polities.length; i++) if (P.polities[i].ended < 0 && P.polities[i].capital) capitals.add(P.polities[i].capital);
    for (let i = 1; i < P.settlements.length; i++) {
      const s = P.settlements[i];
      if (s.abandoned >= 0) {
        add(s.cell, 0.006, [0.55, 0.52, 0.5], 0.7);
        continue;
      }
      const sz = Math.max(0, s.size);
      const base = s.polity ? entityColor(COLOR_KIND.polity, s.polity) : ([0.9, 0.9, 0.9] as RGB);
      // light toward white so a dot reads over its own state's tint
      const rgb: RGB = capitals.has(i) ? [1, 0.85, 0.3] : [0.45 + 0.55 * base[0], 0.45 + 0.55 * base[1], 0.45 + 0.55 * base[2]];
      add(s.cell, [0.005, 0.0072, 0.0098, 0.0135][sz] * (capitals.has(i) ? 1.25 : 1), rgb, 1);
    }
  } else if (P) {
    for (let i = P.battles.length - 1; i >= 1; i--) {
      const b = P.battles[i];
      const age = w.t - b.year;
      if (age > 50) break;
      add(b.cell, 0.012, [1, 0.3, 0.22], 1 - 0.75 * (age / 50));
    }
  }
  return { pos: new Float32Array(pos), tan: new Float32Array(tan), size: new Float32Array(size), col: new Float32Array(col) };
}

/** State names over their lands: at the owned cell nearest the centre of their people. */
export function mapLabels(w: World): MapLabel[] {
  const P = w.peoples;
  if (!P) return [];
  const g = w.grid, N = g.N;
  const n = P.polities.length;
  const sx = new Float64Array(n), sy = new Float64Array(n), sz = new Float64Array(n);
  for (let c = 0; c < N; c++) {
    const o = P.owner[c];
    if (!o || P.polities[o].level < LEVEL.chiefdom) continue;
    const m = P.pop[c] * areaKm(w, c) + 1;
    sx[o] += g.pos[c * 3] * m;
    sy[o] += g.pos[c * 3 + 1] * m;
    sz[o] += g.pos[c * 3 + 2] * m;
  }
  const best = new Int32Array(n).fill(-1);
  const bestDot = new Float64Array(n).fill(-2);
  for (let c = 0; c < N; c++) {
    const o = P.owner[c];
    if (!o || P.polities[o].level < LEVEL.chiefdom) continue;
    const l = Math.hypot(sx[o], sy[o], sz[o]) || 1;
    const dot = (g.pos[c * 3] * sx[o] + g.pos[c * 3 + 1] * sy[o] + g.pos[c * 3 + 2] * sz[o]) / l;
    if (dot > bestDot[o]) {
      bestDot[o] = dot;
      best[o] = c;
    }
  }
  const out: MapLabel[] = [];
  for (let i = 1; i < n; i++) {
    const c = best[i];
    if (c < 0 || P.polities[i].ended >= 0) continue;
    const p = P.polities[i];
    out.push({ kind: 'polity', id: i, name: nameAt(P.languages, p.name, w.t), dir: [g.pos[c * 3], g.pos[c * 3 + 1], g.pos[c * 3 + 2]], rank: p.level - LEVEL.chiefdom, color: entityColor(COLOR_KIND.polity, i) });
  }
  return out;
}

/**
 * Night light of each cell, 0–31 (frame.ts texC flags): a settlement's glow grows with the log of
 * its people, faint firelight before industry and four times brighter once its state has
 * industrialized; industrial countryside glows by its density.
 */
export function cityLightsOf(w: World): Uint8Array | null {
  const P = w.peoples;
  if (!P) return null;
  const g = w.grid, N = g.N;
  const out = new Uint8Array(N);
  const IND = ERA_INDEX.get('industrial') ?? 5;
  for (let i = 1; i < P.settlements.length; i++) {
    const s = P.settlements[i];
    if (s.abandoned >= 0 || s.pop < 100) continue;
    const ind = s.polity && polityEra(P.polities[s.polity]) >= IND;
    const base = Math.log10(Math.max(1, s.pop / 100));
    const v = ind ? 7 * base : 1.8 * base;
    out[s.cell] = Math.min(31, Math.max(out[s.cell], Math.round(v)));
  }
  for (let c = 0; c < N; c++) {
    const o = P.owner[c];
    if (!o || P.pop[c] < 2 || polityEra(P.polities[o]) < IND) continue;
    out[c] = Math.max(out[c], Math.min(12, Math.round(4 * Math.log10(P.pop[c]))));
  }
  return out;
}
