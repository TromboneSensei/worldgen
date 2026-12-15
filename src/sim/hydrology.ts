// Hydrology (DESIGN.md §3.3): priority-flood depression filling (Barnes et al. 2014,
// epsilon variant), flow directions, flow accumulation, and water-balance lakes: a depression
// overflows only if its inflow beats evaporation from a full lake; otherwise it is a closed
// (endorheic) basin whose lake covers just the lowest part. Pure function.

import { landET } from './climate.ts';
import type { Grid } from './grid.ts';
import { MinHeap } from './heap.ts';

export interface HydroInput {
  elev: Float32Array;
  seaLevel: number;
  oceansExist: boolean;
  precip: Float32Array;
  /** Potential evapotranspiration, mm/yr (climate output). */
  pet: Float32Array;
  radiusKm: number;
  /** Land plant cover per cell (sets land ET, as in the climate's recycling); null = bare. */
  cover: Float32Array | null;
}

/** Open water evaporates this much more than the land PET formula (tune). */
export const LAKE_EVAP = 1.2;
/** Depth (m) above which a filled cell is a lake candidate. */
const LAKE_MIN_M = 0.5;

export interface HydroOutput {
  /**
   * Receiver cell, −1 for the ocean and for the floor (lowest cell) of a closed basin. Every cell of
   * a closed basin's depression drains straight to its floor, even when that is not a neighbour
   * (no discharge is drawn across a basin bed).
   */
  flowTo: Int32Array;
  discharge: Float32Array; // m³/s
  lake: Float32Array; // m of standing water above ground
  filled: Float32Array;
  /** Water budget (m³/s): what land and lakes take in = what reaches the sea + what lakes evaporate. */
  budget: { input: number; toSea: number; evaporated: number };
}

const EPS = 0.01;

export function computeHydrology(g: Grid, inp: HydroInput): HydroOutput {
  const N = g.N;
  const flowTo = new Int32Array(N).fill(-1);
  const discharge = new Float32Array(N);
  const lake = new Float32Array(N);
  const filled = new Float32Array(N);
  if (!inp.oceansExist) {
    filled.set(inp.elev);
    return { flowTo, discharge, lake, filled, budget: { input: 0, toSea: 0, evaporated: 0 } };
  }
  const e = inp.elev;
  const L = inp.seaLevel;
  const closed = new Uint8Array(N);
  const heap = new MinHeap(N);
  const order = new Int32Array(N);
  let seeds = 0;
  for (let c = 0; c < N; c++) {
    if (e[c] < L) {
      closed[c] = 1;
      filled[c] = e[c];
      heap.push(e[c], c);
      seeds++;
    }
  }
  if (seeds === 0) {
    // no sea: the lowest cell is a terminal basin
    let lo = 0;
    for (let c = 1; c < N; c++) if (e[c] < e[lo]) lo = c;
    closed[lo] = 1;
    filled[lo] = e[lo];
    heap.push(e[lo], lo);
  }
  let n = 0;
  while (heap.size > 0) {
    const c = heap.pop();
    const fc = heap.topKey;
    order[n++] = c;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const nb = g.nbr[q];
      if (closed[nb]) continue;
      closed[nb] = 1;
      const raised = fc + EPS;
      const fv = e[nb] > raised ? e[nb] : raised;
      filled[nb] = fv;
      flowTo[nb] = c;
      heap.push(fv, nb);
    }
  }
  // Ocean cells are sinks.
  for (let c = 0; c < N; c++) if (e[c] < L) flowTo[c] = -1;

  // Depressions: connected cells filled deeper than LAKE_MIN_M. Within one, the epsilon fill drains
  // every cell toward a single outlet, the cell whose receiver lies outside it (or the sea).
  const R2 = inp.radiusKm * inp.radiusKm;
  const cellM2 = R2 * 1e6; // m² per steradian
  const dep = new Int32Array(N).fill(-1);
  const depCells: number[][] = [];
  for (let c = 0; c < N; c++) {
    if (e[c] < L || dep[c] >= 0 || filled[c] - e[c] <= LAKE_MIN_M) continue;
    const id = depCells.length;
    const cells = [c];
    dep[c] = id;
    for (let i = 0; i < cells.length; i++) {
      const x = cells[i];
      for (let q = g.nbrStart[x]; q < g.nbrStart[x + 1]; q++) {
        const nb = g.nbr[q];
        if (dep[nb] < 0 && e[nb] >= L && filled[nb] - e[nb] > LAKE_MIN_M) {
          dep[nb] = id;
          cells.push(nb);
        }
      }
    }
    depCells.push(cells);
  }
  // Water balance in upstream-first order (reverse priority order). Land cells add their runoff,
  // P − ET (Budyko); lake cells take all the rain that falls on them. At a depression's outlet the
  // full lake's evaporation is taken from what arrived: a surplus spills on downstream; a deficit
  // closes the basin, and the lake shrinks to its lowest cells (§3.3).
  const acc = new Float64Array(N);
  const evap = new Float64Array(N); // open-water evaporation of a cell, m³/yr
  for (let c = 0; c < N; c++) {
    if (e[c] < L) continue;
    const P = inp.precip[c];
    const pet = inp.pet[c];
    const m3 = g.area[c] * cellM2 * 1e-3; // m³ per mm over the cell
    if (dep[c] >= 0) {
      acc[c] = P * m3;
      evap[c] = LAKE_EVAP * pet * m3;
    } else {
      const runoff = P - landET(P, pet, inp.cover ? inp.cover[c] : 0);
      if (runoff > 0) acc[c] = runoff * m3;
    }
  }
  let input = 0, toSea = 0, evaporated = 0;
  for (let c = 0; c < N; c++) input += acc[c];
  for (let i = n - 1; i >= 0; i--) {
    const c = order[i];
    const t = flowTo[c];
    const d = dep[c];
    if (d >= 0 && (t < 0 || dep[t] !== d)) {
      // outlet of depression d: everything upstream (lake and catchment) has arrived
      const cells = depCells[d];
      let cap = 0;
      for (const x of cells) cap += evap[x];
      if (acc[c] >= cap) {
        acc[c] -= cap;
        evaporated += cap;
        for (const x of cells) lake[x] = filled[x] - e[x];
      } else {
        // closed basin: wet the lowest cells (ties by index) until their evaporation uses the inflow
        const inflow = acc[c];
        evaporated += inflow;
        const byDepth = cells.slice().sort((a, b) => e[a] - e[b] || a - b);
        let used = 0;
        let wet = 0;
        while (wet < byDepth.length && used < inflow) used += evap[byDepth[wet++]];
        // the water surface stands at the highest wet cell's ground (it is the partly wet one)
        const level = wet > 0 ? e[byDepth[wet - 1]] : 0;
        for (let j = 0; j < wet; j++) {
          const dd = level - e[byDepth[j]];
          lake[byDepth[j]] = dd > LAKE_MIN_M ? dd : LAKE_MIN_M + 0.01;
        }
        // rivers end where the basin begins: no discharge drawn across its bed, all of it drains to
        // the floor, which is terminal
        const floor = byDepth[0];
        for (const x of cells) {
          acc[x] = 0;
          flowTo[x] = x === floor ? -1 : floor;
        }
      }
    }
    if (flowTo[c] >= 0) acc[flowTo[c]] += acc[c];
    if (flowTo[c] >= 0 && e[flowTo[c]] < L) toSea += acc[c];
  }
  for (let c = 0; c < N; c++) discharge[c] = acc[c] / 31557600;
  const s = 1 / 31557600;
  return { flowTo, discharge, lake, filled, budget: { input: input * s, toSea: toSea * s, evaporated: evaporated * s } };
}

/** Discharge (m³/s) above which a cell carries a named river. Physical, so independent of resolution. */
export const RIVER_THRESHOLD = 40;
