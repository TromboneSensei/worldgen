// Hydrology (DESIGN.md §3.3): priority-flood depression filling (Barnes et al. 2014,
// epsilon variant), flow directions, flow accumulation, lakes. Pure function.

import { clamp } from './dmath.ts';
import type { Grid } from './grid.ts';
import { MinHeap } from './heap.ts';

export interface HydroInput {
  elev: Float32Array;
  seaLevel: number;
  oceansExist: boolean;
  precip: Float32Array;
  tempMean: Float32Array;
  radiusKm: number;
}

export interface HydroOutput {
  flowTo: Int32Array; // receiver cell, -1 for ocean or terminal basin
  discharge: Float32Array; // m³/s
  lake: Float32Array; // m of standing water above ground
  filled: Float32Array;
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
    return { flowTo, discharge, lake, filled };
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

  // lakes and flow accumulation (reverse priority order = highest filled first)
  const R2 = inp.radiusKm * inp.radiusKm;
  const acc = new Float64Array(N);
  for (let c = 0; c < N; c++) {
    if (e[c] < L) continue;
    const d = filled[c] - e[c];
    if (d > 0.5) lake[c] = d;
    const T = inp.tempMean[c];
    const et = clamp(300 + 25 * T, 0, 1200);
    const runoff = inp.precip[c] - et;
    if (runoff > 0) acc[c] = runoff * g.area[c] * R2 * 1e3; // m³/yr
  }
  for (let i = n - 1; i >= 0; i--) {
    const c = order[i];
    const t = flowTo[c];
    if (t >= 0) acc[t] += acc[c];
  }
  for (let c = 0; c < N; c++) discharge[c] = acc[c] / 31557600;
  return { flowTo, discharge, lake, filled };
}

/** Discharge (m³/s) above which a cell carries a named river. Physical, so independent of resolution. */
export const RIVER_THRESHOLD = 40;
