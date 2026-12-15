// Surface ocean currents (DESIGN.md §3.2b, session 3): the wind-driven gyres, from a steady,
// linear, barotropic vorticity balance on the sphere (Stommel's model with the beta effect):
//
//     r ∇²ψ + β ∂ψ/∂x = F,      u = −∂ψ/∂y,  v = ∂ψ/∂x,
//
// with F the curl of the wind stress τ = |U|·U, β = 2Ω·cos φ / R (R = Ω = 1 here), ψ = 0 on every
// coast (no flow through land), friction r. The beta effect piles each gyre's return flow into a
// narrow western boundary current (Gulf Stream, Kuroshio, Agulhas); subtropical gyres turn
// anticyclonically and subpolar gyres the other way. It is not a full ocean model: no
// stratification, no thermohaline flow, one value of ψ for all coasts (no flow round islands).
// What it gives a world is the right pattern on its own continents, from its own winds.
//
// Pure and deterministic: only + − × ÷ √ and a fixed iteration order (fdlibm trig via dmath for
// the latitude weights). It reads world fields and writes nothing back; the globe and the
// inspector use it, and later systems (sailing, species dispersal) can too.

import { dcos, dsqrt } from './dmath.ts';
import { getGrid, locate, type Grid } from './grid.ts';

export interface CurrentField {
  /** Eastward and northward surface current, m/s (0 on land). */
  u: Float32Array;
  v: Float32Array;
  /** Stream function (the warm start for the next solve). */
  psi: Float32Array;
  /** Fastest current, m/s. */
  max: number;
  iterations: number;
}

interface Stencil {
  /** Laplacian weights, ∂x weights, ∂y weights per neighbour slot (aligned with grid.nbr). */
  lw: Float64Array;
  wx: Float64Array;
  wy: Float64Array;
  beta: Float64Array;
  /** Friction per cell: the least that keeps the scheme monotone (and a floor, see below). */
  r: Float64Array;
}

const cache = new WeakMap<Grid, Stencil>();

function stencil(g: Grid): Stencil {
  let s = cache.get(g);
  if (s) return s;
  const N = g.N, M = g.nbr.length;
  const lw = new Float64Array(M), wx = new Float64Array(M), wy = new Float64Array(M);
  const beta = new Float64Array(N), r = new Float64Array(N);
  for (let c = 0; c < N; c++) {
    const px = g.pos[c * 3], py = g.pos[c * 3 + 1], pz = g.pos[c * 3 + 2];
    const ex = g.east[c * 3], ey = g.east[c * 3 + 1], ez = g.east[c * 3 + 2];
    const nx = g.north[c * 3], ny = g.north[c * 3 + 1], nz = g.north[c * 3 + 2];
    const a = g.nbrStart[c], b = g.nbrStart[c + 1];
    const deg = b - a;
    let sxx = 0, sxy = 0, syy = 0;
    const U = new Float64Array(deg), V = new Float64Array(deg);
    for (let q = 0; q < deg; q++) {
      const n = g.nbr[a + q];
      const dx = g.pos[n * 3] - px, dy = g.pos[n * 3 + 1] - py, dz = g.pos[n * 3 + 2] - pz;
      U[q] = dx * ex + dy * ey + dz * ez;
      V[q] = dx * nx + dy * ny + dz * nz;
      sxx += U[q] * U[q];
      sxy += U[q] * V[q];
      syy += V[q] * V[q];
    }
    const det = sxx * syy - sxy * sxy;
    // least-squares gradient: ∂x f = Σ wx (f_n − f_c), ∂y f = Σ wy (f_n − f_c)
    for (let q = 0; q < deg; q++) {
      wx[a + q] = det > 0 ? (syy * U[q] - sxy * V[q]) / det : 0;
      wy[a + q] = det > 0 ? (sxx * V[q] - sxy * U[q]) / det : 0;
      const d2 = U[q] * U[q] + V[q] * V[q];
      lw[a + q] = d2 > 0 ? 4 / (deg * d2) : 0;
    }
    beta[c] = 2 * dcos(g.lat[c]);
    // monotone friction: r·lw + β·wx ≥ 0 for every neighbour; and a floor so the poles stay damped
    let rr = 0.6 * g.spacing; // = 0.6 h · β(60°) with β(60°) = 1
    for (let q = 0; q < deg; q++) {
      if (lw[a + q] > 0 && wx[a + q] < 0) rr = Math.max(rr, (-beta[c] * wx[a + q]) / lw[a + q]);
    }
    r[c] = rr;
  }
  s = { lw, wx, wy, beta, r };
  cache.set(g, s);
  return s;
}

/** For each cell of g, the nearest cell of the coarser grid `c` (cached). */
const downMap = new WeakMap<Grid, Map<Grid, Int32Array>>();
function nearestMap(g: Grid, c: Grid): Int32Array {
  let m = downMap.get(g);
  if (!m) downMap.set(g, (m = new Map()));
  let r = m.get(c);
  if (!r) {
    r = new Int32Array(g.N);
    let hint = -1;
    for (let i = 0; i < g.N; i++) {
      hint = locate(c, g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2], hint);
      r[i] = hint;
    }
    m.set(c, r);
  }
  return r;
}

/** Successive over-relaxation of ψ (Float64, modified in place). Returns the iterations used. */
function relax(g: Grid, sea: Uint8Array, F: Float64Array, psi: Float64Array, maxIter: number, tol: number): number {
  const N = g.N;
  const st = stencil(g);
  const omega = 1.2; // 1.4 and up stall or diverge at fine grids: the beta term makes the system non-symmetric
  let iters = 0;
  for (; iters < maxIter; iters++) {
    let change = 0, mag = 1e-12;
    for (let c = 0; c < N; c++) {
      if (!sea[c]) continue;
      const a = g.nbrStart[c], b = g.nbrStart[c + 1];
      const r = st.r[c], be = st.beta[c];
      let sa = 0, sp = 0;
      for (let q = a; q < b; q++) {
        const k = r * st.lw[q] + be * st.wx[q];
        sa += k;
        sp += k * psi[g.nbr[q]];
      }
      if (sa <= 0) continue;
      const d = omega * ((sp - F[c]) / sa - psi[c]);
      psi[c] += d;
      const ad = d < 0 ? -d : d;
      if (ad > change) change = ad;
      const ap = psi[c] < 0 ? -psi[c] : psi[c];
      if (ap > mag) mag = ap;
    }
    if (change < tol * mag) return iters + 1;
  }
  return iters;
}

/** Curl of the wind stress τ = |U|·U, per sea cell (0 elsewhere). */
function windCurl(g: Grid, sea: Uint8Array, windE: Float32Array, windN: Float32Array): Float64Array {
  const N = g.N;
  const st = stencil(g);
  const tx = new Float64Array(N * 3), F = new Float64Array(N);
  for (let c = 0; c < N; c++) {
    const w = dsqrt(windE[c] * windE[c] + windN[c] * windN[c]);
    const se = windE[c] * w, sn = windN[c] * w;
    tx[c * 3] = se * g.east[c * 3] + sn * g.north[c * 3];
    tx[c * 3 + 1] = se * g.east[c * 3 + 1] + sn * g.north[c * 3 + 1];
    tx[c * 3 + 2] = se * g.east[c * 3 + 2] + sn * g.north[c * 3 + 2];
  }
  for (let c = 0; c < N; c++) {
    if (!sea[c]) continue;
    const a = g.nbrStart[c], b = g.nbrStart[c + 1];
    // curl_z τ = ∂x τ_n − ∂y τ_e, the neighbours' vectors projected on this cell's frame
    const ex = g.east[c * 3], ey = g.east[c * 3 + 1], ez = g.east[c * 3 + 2];
    const nx = g.north[c * 3], ny = g.north[c * 3 + 1], nz = g.north[c * 3 + 2];
    const te = tx[c * 3] * ex + tx[c * 3 + 1] * ey + tx[c * 3 + 2] * ez;
    const tn = tx[c * 3] * nx + tx[c * 3 + 1] * ny + tx[c * 3 + 2] * nz;
    let dnx = 0, dey = 0;
    for (let q = a; q < b; q++) {
      const n = g.nbr[q];
      const e2 = tx[n * 3] * ex + tx[n * 3 + 1] * ey + tx[n * 3 + 2] * ez;
      const n2 = tx[n * 3] * nx + tx[n * 3 + 1] * ny + tx[n * 3 + 2] * nz;
      dnx += st.wx[q] * (n2 - tn);
      dey += st.wy[q] * (e2 - te);
    }
    F[c] = dnx - dey;
  }
  return F;
}

/** ψ on grid g: from `start` when given, else from the solution on the half-resolution grid. */
function solvePsi(g: Grid, sea: Uint8Array, windE: Float32Array, windN: Float32Array, start: Float32Array | null, maxIter: number, tol: number): { psi: Float64Array; iters: number } {
  const N = g.N;
  const F = windCurl(g, sea, windE, windN);
  const psi = new Float64Array(N);
  if (start && start.length === N) {
    for (let c = 0; c < N; c++) psi[c] = sea[c] ? start[c] : 0;
  } else if (g.f >= 64 && g.f % 2 === 0) {
    // nested iteration: the half-resolution solution is the first guess (its coarse errors are
    // smooth, the relaxation here only has to sharpen the coasts and the boundary currents)
    const cg = getGrid(g.f / 2);
    const down = nearestMap(cg, g); // coarse cell → nearest fine cell
    const up = nearestMap(g, cg); // fine cell → nearest coarse cell
    const cs = new Uint8Array(cg.N), ce = new Float32Array(cg.N), cn = new Float32Array(cg.N);
    for (let i = 0; i < cg.N; i++) {
      cs[i] = sea[down[i]];
      ce[i] = windE[down[i]];
      cn[i] = windN[down[i]];
    }
    const coarse = solvePsi(cg, cs, ce, cn, null, 700, 1e-3);
    for (let c = 0; c < N; c++) psi[c] = sea[c] ? coarse.psi[up[c]] : 0;
  }
  const iters = relax(g, sea, F, psi, maxIter, tol);
  return { psi, iters };
}

/**
 * Solves the currents. `sea[c]` is 1 for sea, 0 for land. `windE/windN` are the near-surface
 * wind (m/s). `warm` is a previous ψ on the same grid: with it, a few iterations are enough when
 * the winds or coasts have only changed a little; without it the solve starts from the
 * half-resolution grid's solution (nested iteration).
 */
export function solveCurrents(g: Grid, sea: Uint8Array, windE: Float32Array, windN: Float32Array, warm: Float32Array | null = null, maxIter = 700, tol = 2e-4): CurrentField {
  const N = g.N;
  const st = stencil(g);
  const { psi, iters } = solvePsi(g, sea, windE, windN, warm, maxIter, tol);
  // velocities from ψ (land ψ = 0): u = −∂y ψ, v = ∂x ψ
  const u = new Float32Array(N), v = new Float32Array(N);
  let raw = 0;
  const speeds: number[] = [];
  for (let c = 0; c < N; c++) {
    if (!sea[c]) continue;
    const a = g.nbrStart[c], b = g.nbrStart[c + 1];
    let dx = 0, dy = 0;
    for (let q = a; q < b; q++) {
      const d = psi[g.nbr[q]] - psi[c];
      dx += st.wx[q] * d;
      dy += st.wy[q] * d;
    }
    u[c] = -dy;
    v[c] = dx;
    const sp = dsqrt(dy * dy + dx * dx);
    if (sp > raw) raw = sp;
    speeds.push(sp);
  }
  // scale: the 95th percentile of the sea is 0.35 m/s (open-ocean gyre interiors run 0.05–0.2,
  // boundary currents 1–2 m/s); cap the fastest at 2.5 m/s
  speeds.sort((p, q) => p - q);
  const p95 = speeds.length ? speeds[Math.floor(speeds.length * 0.95)] : 0;
  let k = p95 > 0 ? 0.35 / p95 : 0;
  if (raw * k > 2.5) k = 2.5 / raw;
  let max = 0;
  for (let c = 0; c < N; c++) {
    u[c] *= k;
    v[c] *= k;
    const sp = dsqrt(u[c] * u[c] + v[c] * v[c]);
    if (sp > max) max = sp;
  }
  const psi32 = new Float32Array(N);
  for (let c = 0; c < N; c++) psi32[c] = psi[c];
  return { u, v, psi: psi32, max, iterations: iters };
}
