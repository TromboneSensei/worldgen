// Plate tectonics with plate-frame particles (DESIGN.md §3.1).
// Crust lives at fixed frame cells of each plate; plates rotate as rigid bodies,
// so no numerical diffusion accumulates. Each tick: rotate, forward-splat,
// resolve convergence (subduction / collision), fill gaps (ridges), hotspots, age.

import { landIceVolume } from './carbon.ts';
import { DEG, clamp, dcos, dexp, dsin, dsqrt } from './dmath.ts';
import { locate } from './grid.ts';
import { MinHeap } from './heap.ts';
import { fbm3, hash32, streamKey } from './rng.ts';
import { BOUNDARY, addEvent, isostasy, type Tectonics, type World } from './world.ts';

const MAX_CAND = 8;

// Scratch buffers reused between ticks (not part of state).
let scratchN = 0;
let claimHead: Int32Array;
let winnerPlate: Int16Array;
let isHole: Uint8Array;
let scratchCap = 0;
let claimCell: Int32Array;
let claimPart: Int32Array;
let claimDot: Float64Array;
let claimNext: Int32Array;
let dead: Uint8Array;
let arcCont: Uint8Array;
let arcOcean: Uint8Array;
let collAdd: Float32Array;

function ensureScratch(N: number, cap: number): void {
  if (scratchN !== N) {
    scratchN = N;
    claimHead = new Int32Array(N);
    winnerPlate = new Int16Array(N);
    isHole = new Uint8Array(N);
  }
  if (scratchCap < cap) {
    scratchCap = cap;
    claimCell = new Int32Array(cap);
    claimPart = new Int32Array(cap);
    claimDot = new Float64Array(cap);
    claimNext = new Int32Array(cap);
    dead = new Uint8Array(cap);
    arcCont = new Uint8Array(cap);
    arcOcean = new Uint8Array(cap);
    collAdd = new Float32Array(cap);
  }
}

/** Row-major 3x3 rotation matrix of plate p into m[0..8]. */
function plateMatrix(T: Tectonics, p: number, m: Float64Array): void {
  const w = T.quat[p * 4], x = T.quat[p * 4 + 1], y = T.quat[p * 4 + 2], z = T.quat[p * 4 + 3];
  m[0] = 1 - 2 * (y * y + z * z);
  m[1] = 2 * (x * y - w * z);
  m[2] = 2 * (x * z + w * y);
  m[3] = 2 * (x * y + w * z);
  m[4] = 1 - 2 * (x * x + z * z);
  m[5] = 2 * (y * z - w * x);
  m[6] = 2 * (x * z - w * y);
  m[7] = 2 * (y * z + w * x);
  m[8] = 1 - 2 * (x * x + y * y);
}

function allocParticle(T: Tectonics): number {
  if (T.freeCount > 0) return T.freeList[--T.freeCount];
  if (T.hi >= T.cap) growParticles(T);
  return T.hi++;
}

function growParticles(T: Tectonics): void {
  const cap = T.cap * 2;
  const grow = <A extends Int16Array | Int32Array | Float32Array | Uint8Array>(a: A, fill?: number): A => {
    const b = new (a.constructor as new (n: number) => A)(cap);
    if (fill !== undefined) b.fill(fill);
    b.set(a);
    return b;
  };
  T.pPlate = grow(T.pPlate, -1);
  T.pFrame = grow(T.pFrame);
  T.pThick = grow(T.pThick);
  T.pAge = grow(T.pAge);
  T.pOrog = grow(T.pOrog);
  T.pVolc = grow(T.pVolc);
  T.pType = grow(T.pType);
  T.freeList = grow(T.freeList);
  T.cap = cap;
}

function freeParticle(T: Tectonics, N: number, k: number): void {
  const p = T.pPlate[k];
  if (p < 0) return;
  const idx = p * N + T.pFrame[k];
  if (T.frameMap[idx] === k) T.frameMap[idx] = -1;
  T.pPlate[k] = -1;
  T.freeList[T.freeCount++] = k;
}

/** Buoyancy rank: continental beats oceanic; thicker continental, younger oceanic win. */
function buoyancy(T: Tectonics, k: number): number {
  return T.pType[k] === 1 ? 1e6 + T.pThick[k] : -T.pAge[k];
}

const mat = new Float64Array(9);
const candPlate = new Int32Array(MAX_CAND);
const candPart = new Int32Array(MAX_CAND);
const candDot = new Float64Array(MAX_CAND);

/** Collects the best claim per plate for cell c into cand* arrays; returns the count. */
function gatherCandidates(T: Tectonics, c: number, skipDead: boolean): number {
  let n = 0;
  for (let i = claimHead[c]; i >= 0; i = claimNext[i]) {
    const k = claimPart[i];
    if (skipDead && (dead[k] || T.pPlate[k] < 0)) continue;
    const p = T.pPlate[k];
    let j = 0;
    while (j < n && candPlate[j] !== p) j++;
    if (j === n) {
      if (n === MAX_CAND) continue;
      candPlate[n] = p;
      candPart[n] = k;
      candDot[n] = claimDot[i];
      n++;
    } else if (claimDot[i] > candDot[j] || (claimDot[i] === candDot[j] && k < candPart[j])) {
      candPart[j] = k;
      candDot[j] = claimDot[i];
    }
  }
  return n;
}

function bestCandidate(T: Tectonics, n: number): number {
  let b = 0;
  for (let j = 1; j < n; j++) {
    const bj = buoyancy(T, candPart[j]);
    const bb = buoyancy(T, candPart[b]);
    if (bj > bb || (bj === bb && candPlate[j] < candPlate[b])) b = j;
  }
  return b;
}

export interface TectonicStats {
  newCrustCells: number;
  subducted: number;
  collisions: number;
  rifts: number;
  sutures: number;
  contConsumed: number; // continental particles lost in collisions
  contAccreted: number; // oceanic particles converted to continental crust
}

/** One tectonic tick of dtMyr million years. Updates particles and rasterizes cell fields. */
export function tectonicStep(w: World, dtMyr: number, withErosion = false): TectonicStats {
  const g = w.grid;
  const N = g.N;
  const T = w.tect;
  const P = g.pos;
  ensureScratch(N, T.cap + N);
  if (T.sink[0] === 0 && T.sink[1] === 0 && T.sink[2] === 0) seedUnit(w, 0x51c3, T.sink);
  const stats: TectonicStats = { newCrustCells: 0, subducted: 0, collisions: 0, rifts: 0, sutures: 0, contConsumed: 0, contAccreted: 0 };

  // 1. rotate plates
  for (let p = 0; p < T.Pcap; p++) {
    if (!T.alive[p]) continue;
    const half = 0.5 * T.omega[p] * dtMyr;
    const s = dsin(half);
    const dw = dcos(half), dx = T.axis[p * 3] * s, dy = T.axis[p * 3 + 1] * s, dz = T.axis[p * 3 + 2] * s;
    const qw = T.quat[p * 4], qx = T.quat[p * 4 + 1], qy = T.quat[p * 4 + 2], qz = T.quat[p * 4 + 3];
    let nw = dw * qw - dx * qx - dy * qy - dz * qz;
    let nx = dw * qx + dx * qw + dy * qz - dz * qy;
    let ny = dw * qy - dx * qz + dy * qw + dz * qx;
    let nz = dw * qz + dx * qy - dy * qx + dz * qw;
    const inv = 1 / dsqrt(nw * nw + nx * nx + ny * ny + nz * nz);
    nw *= inv;
    nx *= inv;
    ny *= inv;
    nz *= inv;
    T.quat[p * 4] = nw;
    T.quat[p * 4 + 1] = nx;
    T.quat[p * 4 + 2] = ny;
    T.quat[p * 4 + 3] = nz;
  }

  // 2. forward splat
  claimHead.fill(-1);
  let nClaims = 0;
  for (let p = 0; p < T.Pcap; p++) {
    if (!T.alive[p]) continue;
    plateMatrix(T, p, mat);
    const base = p * N;
    let hint = -1;
    for (let s = 0; s < N; s++) {
      const k = T.frameMap[base + s];
      if (k < 0) continue;
      const sx = P[s * 3], sy = P[s * 3 + 1], sz = P[s * 3 + 2];
      const x = mat[0] * sx + mat[1] * sy + mat[2] * sz;
      const y = mat[3] * sx + mat[4] * sy + mat[5] * sz;
      const z = mat[6] * sx + mat[7] * sy + mat[8] * sz;
      const c = locate(g, x, y, z, hint);
      hint = c;
      claimCell[nClaims] = c;
      claimPart[nClaims] = k;
      claimDot[nClaims] = x * P[c * 3] + y * P[c * 3 + 1] + z * P[c * 3 + 2];
      claimNext[nClaims] = claimHead[c];
      claimHead[c] = nClaims;
      nClaims++;
    }
  }

  // 3a. convergence: mark losers and record effects on winners
  dead.fill(0, 0, T.hi);
  arcCont.fill(0, 0, T.hi);
  arcOcean.fill(0, 0, T.hi);
  collAdd.fill(0, 0, T.hi);
  const boundary = w.f.boundary;
  boundary.fill(0);
  const PC = T.Pcap;
  const pairContact = new Int32Array(PC * PC); // continental collision cells per plate pair (min, max)
  for (let c = 0; c < N; c++) {
    const n = gatherCandidates(T, c, false);
    if (n < 2) continue;
    const b = bestCandidate(T, n);
    const kw = candPart[b];
    for (let j = 0; j < n; j++) {
      if (j === b) continue;
      const kl = candPart[j];
      dead[kl] = 1;
      if (T.pType[kl] === 0) {
        if (T.pType[kw] === 1) arcCont[kw] = 1;
        else arcOcean[kw] = 1;
        boundary[c] = BOUNDARY.convergent;
      } else {
        // continental crust does not subduct: the overridden crust stacks onto the winner
        // (volume-conserving; spreadCrust lets the thickened orogen collapse sideways)
        stats.contConsumed++;
        collAdd[kw] += T.pThick[kl];
        boundary[c] = BOUNDARY.collision;
        const pa = T.pPlate[kw], pb = T.pPlate[kl];
        if (pa !== pb && T.pType[kw] === 1) pairContact[pa < pb ? pa * PC + pb : pb * PC + pa]++;
      }
    }
  }
  for (let k = 0; k < T.hi; k++) {
    if (T.pPlate[k] < 0 || dead[k]) continue;
    if (collAdd[k] > 0) {
      T.pThick[k] = Math.min(COLLISION_STACK_MAX, T.pThick[k] + collAdd[k]);
      T.pOrog[k] = 1;
      stats.collisions++;
    }
    if (arcCont[k]) {
      T.pThick[k] = Math.min(MAX_CONT_THICK, T.pThick[k] + ARC_GROWTH * dtMyr);
      if (T.pOrog[k] < 0.6) T.pOrog[k] = 0.6;
      T.pVolc[k] = Math.min(1, T.pVolc[k] + 0.5);
    } else if (arcOcean[k]) {
      T.pThick[k] = Math.min(40, T.pThick[k] + 3.0 * dtMyr);
      T.pVolc[k] = Math.min(1, T.pVolc[k] + 0.5);
    }
  }

  // 3b. winners among surviving particles
  const cellPart = T.cellPart;
  const prevPlate = w.f.plate;
  for (let c = 0; c < N; c++) {
    const n = gatherCandidates(T, c, true);
    if (n === 0) {
      isHole[c] = 1;
      cellPart[c] = -1;
      winnerPlate[c] = -1;
      continue;
    }
    isHole[c] = 0;
    const b = n === 1 ? 0 : bestCandidate(T, n);
    cellPart[c] = candPart[b];
    winnerPlate[c] = candPlate[b];
  }

  // 3c. free subducted / consumed particles
  for (let k = 0; k < T.hi; k++) {
    if (dead[k] && T.pPlate[k] >= 0) {
      freeParticle(T, N, k);
      stats.subducted++;
    }
  }

  // 3d. holes: hidden-duplicate fill or new oceanic crust (divergence)
  const plateCount = new Int32Array(MAX_CAND);
  for (let c = 0; c < N; c++) {
    if (!isHole[c]) continue;
    let nc = 0;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const p = winnerPlate[g.nbr[q]];
      if (p < 0) continue;
      let j = 0;
      while (j < nc && candPlate[j] !== p) j++;
      if (j === nc) {
        if (nc === MAX_CAND) continue;
        candPlate[nc] = p;
        plateCount[nc] = 0;
        nc++;
      }
      plateCount[j]++;
    }
    if (nc === 0) {
      candPlate[0] = prevPlate[c];
      plateCount[0] = 1;
      nc = 1;
    }
    // most common neighbouring plate first (ties: lower plate id) for the backward lookups
    for (let a = 1; a < nc; a++) {
      for (let b2 = a; b2 > 0; b2--) {
        const before = plateCount[b2] > plateCount[b2 - 1] || (plateCount[b2] === plateCount[b2 - 1] && candPlate[b2] < candPlate[b2 - 1]);
        if (!before) break;
        const tp = candPlate[b2];
        candPlate[b2] = candPlate[b2 - 1];
        candPlate[b2 - 1] = tp;
        const tc = plateCount[b2];
        plateCount[b2] = plateCount[b2 - 1];
        plateCount[b2 - 1] = tc;
      }
    }
    const cx = P[c * 3], cy = P[c * 3 + 1], cz = P[c * 3 + 2];
    let found = -1;
    let foundPlate = -1;
    for (let j = 0; j < nc; j++) {
      const p = candPlate[j];
      if (!T.alive[p]) continue;
      plateMatrix(T, p, mat);
      // inverse rotation = transpose
      const x = mat[0] * cx + mat[3] * cy + mat[6] * cz;
      const y = mat[1] * cx + mat[4] * cy + mat[7] * cz;
      const z = mat[2] * cx + mat[5] * cy + mat[8] * cz;
      const s = locate(g, x, y, z);
      const k = T.frameMap[p * N + s];
      if (k >= 0 && T.pPlate[k] === p) {
        found = k;
        foundPlate = p;
        break;
      }
    }
    if (found < 0 && plateCount[0] >= 4 && T.alive[candPlate[0]]) {
      // A gap inside a plate (aliasing, or a frame cell lost earlier), not a rift: at least
      // four neighbours belong to one plate. Heal it with crust like those neighbours.
      const p = candPlate[0];
      let nCont = 0, nAll = 0, thick = 0, age = 0, orog = 0;
      for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
        const n = g.nbr[q];
        // holes before c are already filled this pass (valid cellPart); later ones are not
        if ((isHole[n] && n > c) || winnerPlate[n] !== p) continue;
        const kn = cellPart[n];
        nAll++;
        if (T.pType[kn] === 1) nCont++;
      }
      const type = nCont * 2 > nAll ? 1 : 0;
      let m = 0;
      for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
        const n = g.nbr[q];
        if ((isHole[n] && n > c) || winnerPlate[n] !== p) continue;
        const kn = cellPart[n];
        if (T.pType[kn] !== type) continue;
        thick += T.pThick[kn];
        age += T.pAge[kn];
        orog += T.pOrog[kn];
        m++;
      }
      plateMatrix(T, p, mat);
      const x = mat[0] * cx + mat[3] * cy + mat[6] * cz;
      const y = mat[1] * cx + mat[4] * cy + mat[7] * cz;
      const z = mat[2] * cx + mat[5] * cy + mat[8] * cz;
      const s = locate(g, x, y, z);
      const existing = T.frameMap[p * N + s];
      if (existing >= 0 && T.pPlate[existing] === p) {
        found = existing;
      } else {
        const k = allocParticle(T);
        if (T.cap > scratchCap) ensureScratch(N, T.cap + N);
        T.pPlate[k] = p;
        T.pFrame[k] = s;
        // no usable neighbour to copy (all still unfilled): fresh oceanic crust, never 0/0
        T.pType[k] = m > 0 ? type : 0;
        T.pThick[k] = m > 0 ? thick / m : 7;
        T.pAge[k] = m > 0 ? age / m : 0;
        T.pOrog[k] = m > 0 ? orog / m : 0;
        T.pVolc[k] = 0;
        T.frameMap[p * N + s] = k;
        found = k;
      }
      foundPlate = p;
    }
    if (found < 0) {
      // divergent gap: new oceanic crust on the plate owning most neighbours
      let p = candPlate[0];
      if (!T.alive[p]) {
        p = -1;
        for (let q = 0; q < T.Pcap; q++) if (T.alive[q]) { p = q; break; }
      }
      plateMatrix(T, p, mat);
      const x = mat[0] * cx + mat[3] * cy + mat[6] * cz;
      const y = mat[1] * cx + mat[4] * cy + mat[7] * cz;
      const z = mat[2] * cx + mat[5] * cy + mat[8] * cz;
      const s = locate(g, x, y, z);
      const existing = T.frameMap[p * N + s];
      if (existing >= 0 && T.pPlate[existing] === p) {
        found = existing;
      } else {
        const k = allocParticle(T);
        if (T.cap > scratchCap) ensureScratch(N, T.cap + N);
        T.pPlate[k] = p;
        T.pFrame[k] = s;
        T.pType[k] = 0;
        T.pThick[k] = 7;
        T.pAge[k] = 0;
        T.pOrog[k] = 0;
        T.pVolc[k] = 0.3;
        T.frameMap[p * N + s] = k;
        found = k;
        stats.newCrustCells++;
      }
      foundPlate = p;
      boundary[c] = BOUNDARY.divergent;
    }
    cellPart[c] = found;
    winnerPlate[c] = foundPlate;
  }

  // 4. hotspots (fixed in the mantle frame)
  const H = T.hotspots.length / 3;
  for (let h = 0; h < H; h++) {
    const c = locate(g, T.hotspots[h * 3], T.hotspots[h * 3 + 1], T.hotspots[h * 3 + 2]);
    hotspotGrow(T, cellPart[c], 3.0 * dtMyr);
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) hotspotGrow(T, cellPart[g.nbr[q]], 1.5 * dtMyr);
  }

  // 5. ageing and decay
  const orogDecay = dexp(-dtMyr / 60);
  const volcDecay = dexp(-dtMyr / 5);
  for (let k = 0; k < T.hi; k++) {
    if (T.pPlate[k] < 0) continue;
    T.pAge[k] += dtMyr;
    T.pOrog[k] *= orogDecay;
    T.pVolc[k] *= volcDecay;
  }

  // 6. kinematics: slab pull vs continental drag, slow random walk of the Euler axis
  const plateCells = new Int32Array(T.Pcap);
  const plateCont = new Int32Array(T.Pcap);
  const plateSub = new Int32Array(T.Pcap);
  const plateColl = new Int32Array(T.Pcap);
  const plateArea = new Float64Array(T.Pcap);
  const plateContArea = new Float64Array(T.Pcap);
  const plateCC = new Float64Array(3 * T.Pcap); // area-weighted sum of continental cell positions
  let contTotal = 0;
  for (let c = 0; c < N; c++) {
    const p = winnerPlate[c];
    plateCells[p]++;
    plateArea[p] += g.area[c];
    if (T.pType[cellPart[c]] === 1) {
      plateCont[p]++;
      plateContArea[p] += g.area[c];
      contTotal += g.area[c];
      plateCC[p * 3] += P[c * 3] * g.area[c];
      plateCC[p * 3 + 1] += P[c * 3 + 1] * g.area[c];
      plateCC[p * 3 + 2] += P[c * 3 + 2] * g.area[c];
    }
    if (boundary[c] === BOUNDARY.convergent) plateSub[p]++;
    else if (boundary[c] === BOUNDARY.collision) plateColl[p]++;
  }
  for (let p = 0; p < T.Pcap; p++) {
    if (!T.alive[p]) continue;
    if (plateCells[p] === 0) {
      // plate fully consumed: release its hidden particles
      T.alive[p] = 0;
      for (let k = 0; k < T.hi; k++) if (T.pPlate[k] === p) freeParticle(T, N, k);
      continue;
    }
    const contFrac = plateCont[p] / plateCells[p];
    const subFrac = plateSub[p] / plateCells[p];
    // share of the plate's rim locked in continental collision (rim ~ 3.5 sqrt(cells))
    const collFrac = Math.min(1, plateColl[p] / (3.5 * dsqrt(plateCells[p])));
    let om = T.omega[p] / DEG;
    om = om * (1 - 0.02 * dtMyr * contFrac) + 0.25 * dtMyr * subFrac + 0.02 * dtMyr * (0.6 - om);
    // collisions resist convergence strongly: colliding plates grind almost to a halt
    om *= dexp(-1.2 * dtMyr * collFrac);
    T.omega[p] = clamp(om, 0.02, 1.6) * DEG;
    const h1 = hash32(w.seed.lo, p, w.geoTicks, 0x5a17);
    const h2 = hash32(w.seed.lo, p, w.geoTicks, 0x5a18);
    const h3 = hash32(w.seed.lo, p, w.geoTicks, 0x5a19);
    const amp = 0.05 * dtMyr * 2.3283064365386963e-10 * 2;
    let ax = T.axis[p * 3] + amp * (h1 - 2147483648);
    let ay = T.axis[p * 3 + 1] + amp * (h2 - 2147483648);
    let az = T.axis[p * 3 + 2] + amp * (h3 - 2147483648);
    // Mantle downwelling: plates carrying continent are drawn so that their continents move
    // toward the sink (rotating about c × sink moves the continental centroid c toward it)
    if (contFrac > 0) {
      const cx = plateCC[p * 3], cy = plateCC[p * 3 + 1], cz = plateCC[p * 3 + 2];
      const sx = T.sink[0], sy = T.sink[1], sz = T.sink[2];
      let tx = cy * sz - cz * sy, ty = cz * sx - cx * sz, tz = cx * sy - cy * sx;
      const tl = dsqrt(tx * tx + ty * ty + tz * tz);
      const cl = dsqrt(cx * cx + cy * cy + cz * cz);
      if (tl > 1e-6 * cl) {
        const k = MANTLE_STEER * dtMyr * contFrac / tl;
        ax += k * tx;
        ay += k * ty;
        az += k * tz;
      }
    }
    const il = 1 / dsqrt(ax * ax + ay * ay + az * az);
    ax *= il;
    ay *= il;
    az *= il;
    T.axis[p * 3] = ax;
    T.axis[p * 3 + 1] = ay;
    T.axis[p * 3 + 2] = az;
    // Rift heat: large oceanic plates break up (this keeps the plate count up), and heat trapped
    // under continents breaks them up (an assembled supercontinent after ~150 Myr). A plate made
    // larger by welding continents therefore does not rift sooner for it.
    const oceanFrac = (plateArea[p] - plateContArea[p]) / (4 * Math.PI);
    const contSphere = plateContArea[p] / (4 * Math.PI);
    const hNext = T.heat[p] + dtMyr * (oceanFrac - RIFT_OCEAN_MIN + RIFT_K_CONT * (contSphere - RIFT_CONT_MIN));
    T.heat[p] = hNext > 0 ? hNext : 0;
  }
  // At most one rift per tick, lowest plate id first. The threshold falls as (plates / target)²
  // below the target count (the initial count's formula), so welding cannot leave a planet with
  // a handful of plates.
  let alivePlates = 0;
  for (let p = 0; p < T.Pcap; p++) alivePlates += T.alive[p];
  const plateTarget = clamp(Math.round(9 + 5 * w.params.radiusEarth), 6, 30);
  const deficit = alivePlates < plateTarget ? (alivePlates / plateTarget) * (alivePlates / plateTarget) : 1;
  const riftThreshold = 25 * (1 - 0.4 * w.params.harshness) * deficit;
  for (let p = 0; p < T.Pcap; p++) {
    if (!T.alive[p] || T.heat[p] <= riftThreshold || plateArea[p] / (4 * Math.PI) < 0.08) continue;
    if (splitPlate(w, p, winnerPlate)) {
      stats.rifts++;
      // a supercontinent breaking up turns its downwelling into an upwelling: the next one
      // forms 90° away (orthoversion), so the next assembly happens elsewhere
      const superRift = contTotal > 0 && plateContArea[p] >= 0.5 * contTotal && largestContinentShare(w, winnerPlate, p) >= SUPER_SHARE;
      addEvent(w, 'rift', { plate: p, supercontinent: superRift ? 1 : 0 });
      if (superRift) moveSink(w);
      break;
    }
  }

  // 6a. sutures: plates locked in broad continental collision weld into one (§3.1 step 7).
  // Locked boundary: continental cells with a continental neighbour on the other plate (each
  // cell counted once per pair); the pair must also still be colliding this tick.
  const pairLocked = new Int32Array(PC * PC);
  for (let c = 0; c < N; c++) {
    const pc = winnerPlate[c];
    if (pc < 0 || T.pType[cellPart[c]] !== 1) continue;
    let last = -1;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      const pn = winnerPlate[n];
      if (pn < 0 || pn === pc || pn === last || T.pType[cellPart[n]] !== 1) continue;
      last = pn;
      pairLocked[pc < pn ? pc * PC + pn : pn * PC + pc]++;
    }
  }
  for (let a = 0; a < PC; a++) {
    for (let b = a + 1; b < PC; b++) {
      const i = a * PC + b;
      if (!T.alive[a] || !T.alive[b]) {
        T.sutureRun[i] = 0;
        continue;
      }
      const small = plateCells[a] < plateCells[b] ? plateCells[a] : plateCells[b];
      // both sides of the boundary count, so the locked length in rim cells is about half of it
      const rim = 3.5 * dsqrt(small > 0 ? small : 0);
      const mature = w.t - T.born[a] >= SUTURE_MIN_AGE && w.t - T.born[b] >= SUTURE_MIN_AGE;
      if (mature && pairContact[i] > 0 && 0.5 * pairLocked[i] >= SUTURE_CONTACT * rim) {
        if (T.sutureRun[i] < 255) T.sutureRun[i]++;
      } else T.sutureRun[i] = 0;
    }
  }
  suture: for (let a = 0; a < PC; a++) {
    for (let b = a + 1; b < PC; b++) {
      if (T.sutureRun[a * PC + b] < SUTURE_TICKS) continue;
      // the smaller plate (by visible cells; ties: higher id) joins the larger
      const keep = plateCells[a] >= plateCells[b] ? a : b;
      const gone = keep === a ? b : a;
      suturePlates(w, keep, gone, winnerPlate);
      stats.sutures++;
      addEvent(w, 'suture', { plate: keep, joined: gone });
      break suture;
    }
  }

  // 6b. gravitational spreading of thick crust and margin outbuilding
  spreadCrust(w, dtMyr);

  // 7. continental growth: thick island arcs become continental crust
  const gInvA = 1 / w.params.gravity;
  let contArea = 0;
  for (let c = 0; c < N; c++) if (T.pType[cellPart[c]] === 1) contArea += g.area[c];
  for (let c = 0; c < N && contArea < w.contTarget; c++) {
    const k = cellPart[c];
    if (T.pType[k] === 0 && T.pThick[k] >= 18) {
      const e = isostasy(0, T.pThick[k], T.pAge[k]);
      // only arcs and plateaus built up near sea level join a continent; a deep sediment-filled
      // basin stays oceanic floor (before oceans exist there is no sea level to compare with)
      if (w.oceansExist && e * gInvA < w.seaLevel - 1500) continue;
      T.pType[k] = 1;
      T.pThick[k] = Math.max(15, 35 + (e - 300) / 150);
      contArea += g.area[c];
      stats.contAccreted++;
    }
  }

  if (withErosion) {
    const sed = new Float64Array(N);
    erode(w, dtMyr, sed);
    depositSediment(w, routeSediment(w, sed));
  }
  rasterize(w, winnerPlate);
  return stats;
}

/**
 * Splits plate p along a great circle through its centroid (DESIGN.md §3.1 step 8).
 * The new half shares the frame (same quaternion, same frame cells); both halves get
 * Euler axes that move them away from the rift.
 */
function splitPlate(w: World, p: number, winners: Int16Array): boolean {
  const T = w.tect;
  const g = w.grid;
  const N = g.N;
  let q = -1;
  for (let i = 0; i < T.Pcap; i++) {
    if (!T.alive[i]) {
      q = i;
      break;
    }
  }
  if (q < 0) return false;
  // a plate carrying most of the world's continent (a supercontinent) breaks up through its
  // continental centroid; any other plate splits through its own centroid
  let cx = 0, cy = 0, cz = 0, kx = 0, ky = 0, kz = 0;
  for (let c = 0; c < N; c++) {
    if (winners[c] !== p) continue;
    const a = g.area[c];
    cx += g.pos[c * 3] * a;
    cy += g.pos[c * 3 + 1] * a;
    cz += g.pos[c * 3 + 2] * a;
    if (T.pType[T.cellPart[c]] === 1) {
      kx += g.pos[c * 3] * a;
      ky += g.pos[c * 3 + 1] * a;
      kz += g.pos[c * 3 + 2] * a;
    }
  }
  const kl = dsqrt(kx * kx + ky * ky + kz * kz);
  let contAll = 0, contHere = 0;
  for (let c = 0; c < N; c++) {
    if (T.pType[T.cellPart[c]] !== 1) continue;
    contAll += g.area[c];
    if (winners[c] === p) contHere += g.area[c];
  }
  if (contAll > 0 && contHere >= 0.5 * contAll && kl > 0) {
    cx = kx;
    cy = ky;
    cz = kz;
  }
  let il = 1 / dsqrt(cx * cx + cy * cy + cz * cz);
  cx *= il;
  cy *= il;
  cz *= il;
  const r = [0, 0, 0];
  w.rngTect.unitVector(r);
  const d = r[0] * cx + r[1] * cy + r[2] * cz;
  let nx = r[0] - d * cx, ny = r[1] - d * cy, nz = r[2] - d * cz;
  il = 1 / dsqrt(nx * nx + ny * ny + nz * nz);
  nx *= il;
  ny *= il;
  nz *= il;
  plateMatrix(T, p, mat);
  const baseP = p * N;
  const baseQ = q * N;
  T.frameMap.fill(-1, baseQ, baseQ + N);
  // the rift follows the great circle, roughened by fractal noise so the new margins are ragged
  const riftKey = streamKey(w.seed, 'tectonics.rift', w.geoTicks);
  let moved = 0;
  for (let s = 0; s < N; s++) {
    const k = T.frameMap[baseP + s];
    if (k < 0) continue;
    const sx = g.pos[s * 3], sy = g.pos[s * 3 + 1], sz = g.pos[s * 3 + 2];
    const x = mat[0] * sx + mat[1] * sy + mat[2] * sz;
    const y = mat[3] * sx + mat[4] * sy + mat[5] * sz;
    const z = mat[6] * sx + mat[7] * sy + mat[8] * sz;
    const rough = 0.16 * fbm3(x * 3.5 + 1.3, y * 3.5 + 4.1, z * 3.5 + 2.9, riftKey, 5);
    if (x * nx + y * ny + z * nz + rough > 0) {
      T.frameMap[baseQ + s] = k;
      T.frameMap[baseP + s] = -1;
      T.pPlate[k] = q;
      moved++;
    }
  }
  for (let c = 0; c < N; c++) if (winners[c] === p && T.pPlate[T.cellPart[c]] === q) winners[c] = q;
  // axis a = centroid × n moves the positive half along +n (away from the rift)
  let ax = cy * nz - cz * ny, ay = cz * nx - cx * nz, az = cx * ny - cy * nx;
  il = 1 / dsqrt(ax * ax + ay * ay + az * az);
  ax *= il;
  ay *= il;
  az *= il;
  T.alive[q] = 1;
  for (let i = 0; i < 4; i++) T.quat[q * 4 + i] = T.quat[p * 4 + i];
  T.axis[q * 3] = ax;
  T.axis[q * 3 + 1] = ay;
  T.axis[q * 3 + 2] = az;
  T.omega[q] = 0.7 * DEG;
  T.axis[p * 3] = -ax;
  T.axis[p * 3 + 1] = -ay;
  T.axis[p * 3 + 2] = -az;
  T.omega[p] = 0.5 * DEG;
  T.heat[p] = 0;
  T.heat[q] = 0;
  T.born[q] = w.t;
  return moved > 0;
}

/** Locked continent-continent boundary needed, as a share of the smaller plate's rim (≈ 3.5·√cells). */
export const SUTURE_CONTACT = 0.35;
/** Rift heat per Myr from a plate's oceanic area (sphere fraction) above RIFT_OCEAN_MIN (tune). */
export const RIFT_OCEAN_MIN = 0.07;
/** Rift heat per Myr per unit of continental area (sphere fraction) above RIFT_CONT_MIN (tune). */
export const RIFT_K_CONT = 0.6;
export const RIFT_CONT_MIN = 0.05;
/** A rift is a supercontinent breakup (the mantle sink moves) when the plate carries a connected
 * continental body of at least this share of all continental crust. */
export const SUPER_SHARE = 0.6;

/** Largest connected continental body on plate p ÷ all continental crust. */
function largestContinentShare(w: World, winners: Int16Array, p: number): number {
  const g = w.grid;
  const T = w.tect;
  const N = g.N;
  const seen = new Uint8Array(N);
  let all = 0, best = 0;
  for (let c = 0; c < N; c++) if (T.pType[T.cellPart[c]] === 1) all += g.area[c];
  for (let c = 0; c < N; c++) {
    if (seen[c] || winners[c] !== p || T.pType[T.cellPart[c]] !== 1) continue;
    let a = 0;
    const st = [c];
    seen[c] = 1;
    while (st.length) {
      const x = st.pop() as number;
      a += g.area[x];
      for (let q = g.nbrStart[x]; q < g.nbrStart[x + 1]; q++) {
        const n = g.nbr[q];
        if (!seen[n] && winners[n] === p && T.pType[T.cellPart[n]] === 1) {
          seen[n] = 1;
          st.push(n);
        }
      }
    }
    if (a > best) best = a;
  }
  return all > 0 ? best / all : 0;
}

/** Steering of continent-carrying plates toward the mantle sink, per Myr at full continental share (tune). */
export const MANTLE_STEER = 0.2;

/** A unit vector from the world seed and a counter (no stream draws, so other streams are untouched). */
function seedUnit(w: World, salt: number, out: Float64Array): void {
  for (let i = 0; ; i++) {
    const x = hash32(w.seed.lo, w.seed.hi, salt, i * 3) * 4.656612873077393e-10 - 1;
    const y = hash32(w.seed.lo, w.seed.hi, salt, i * 3 + 1) * 4.656612873077393e-10 - 1;
    const z = hash32(w.seed.lo, w.seed.hi, salt, i * 3 + 2) * 4.656612873077393e-10 - 1;
    const l2 = x * x + y * y + z * z;
    if (l2 > 0.01 && l2 <= 1) {
      const il = 1 / dsqrt(l2);
      out[0] = x * il;
      out[1] = y * il;
      out[2] = z * il;
      return;
    }
  }
}

/** Moves the mantle sink 90° along a seeded direction (orthoversion). */
function moveSink(w: World): void {
  const T = w.tect;
  const r = new Float64Array(3);
  seedUnit(w, 0x51c4 + w.geoTicks, r);
  const s0 = T.sink[0], s1 = T.sink[1], s2 = T.sink[2];
  let x = s1 * r[2] - s2 * r[1], y = s2 * r[0] - s0 * r[2], z = s0 * r[1] - s1 * r[0];
  const l = dsqrt(x * x + y * y + z * z);
  if (l < 1e-9) return;
  x /= l;
  y /= l;
  z /= l;
  T.sink[0] = x;
  T.sink[1] = y;
  T.sink[2] = z;
}
/** Consecutive tectonic ticks of such contact before the plates weld (2.5 Myr each). */
export const SUTURE_TICKS = 3;
/** Years a plate must exist before it can weld (so the halves of a fresh rift do not re-weld). */
export const SUTURE_MIN_AGE = 50e6;

/**
 * Welds plate `gone` into plate `keep`: every particle moves to the frame cell of `keep` under its
 * current position. Where two particles meet in one frame cell, continental crust stacks onto the
 * thicker particle (volume-conserving, as in a collision) and oceanic crust is consumed. The merged
 * plate keeps `keep`'s motion and the larger of the two rift heats.
 */
export function suturePlates(w: World, keep: number, gone: number, winners: Int16Array): void {
  const T = w.tect;
  const g = w.grid;
  const N = g.N;
  const P = g.pos;
  const mG = new Float64Array(9);
  const mK = new Float64Array(9);
  plateMatrix(T, gone, mG);
  plateMatrix(T, keep, mK);
  const baseG = gone * N;
  const baseK = keep * N;
  const survivor = new Map<number, number>();
  let hint = -1;
  for (let s = 0; s < N; s++) {
    const k = T.frameMap[baseG + s];
    if (k < 0) continue;
    T.frameMap[baseG + s] = -1;
    if (T.pPlate[k] !== gone) continue;
    const sx = P[s * 3], sy = P[s * 3 + 1], sz = P[s * 3 + 2];
    const x = mG[0] * sx + mG[1] * sy + mG[2] * sz;
    const y = mG[3] * sx + mG[4] * sy + mG[5] * sz;
    const z = mG[6] * sx + mG[7] * sy + mG[8] * sz;
    // into keep's frame: inverse rotation = transpose
    const fl = locate(g, mK[0] * x + mK[3] * y + mK[6] * z, mK[1] * x + mK[4] * y + mK[7] * z, mK[2] * x + mK[5] * y + mK[8] * z, hint);
    hint = fl;
    const other = T.frameMap[baseK + fl];
    if (other >= 0 && T.pPlate[other] === keep) {
      const kThick = T.pType[k] === 1 && (T.pType[other] !== 1 || T.pThick[k] > T.pThick[other]);
      const win = kThick ? k : other;
      const lose = kThick ? other : k;
      if (T.pType[win] === 1 && T.pType[lose] === 1) {
        T.pThick[win] = Math.min(COLLISION_STACK_MAX, T.pThick[win] + T.pThick[lose]);
      }
      if (win === k) {
        T.frameMap[baseK + fl] = k;
        T.pPlate[k] = keep;
        T.pFrame[k] = fl;
      }
      T.pPlate[lose] = -1;
      T.freeList[T.freeCount++] = lose;
      survivor.set(lose, win);
    } else {
      T.frameMap[baseK + fl] = k;
      T.pPlate[k] = keep;
      T.pFrame[k] = fl;
    }
  }
  let goneCells = 0;
  for (let c = 0; c < N; c++) {
    if (winners[c] === gone) {
      winners[c] = keep;
      goneCells++;
    }
    const sv = survivor.get(T.cellPart[c]);
    if (sv !== undefined) T.cellPart[c] = sv;
  }
  let nK = 0, nG = 0;
  for (let c = 0; c < N; c++) {
    if (winners[c] === keep) nK++;
  }
  // (winners were already relabelled, so count the absorbed plate's share from the old labels)
  nG = goneCells;
  nK -= nG;
  const tot = nK + nG;
  if (tot > 0) T.heat[keep] = (T.heat[keep] * nK + T.heat[gone] * nG) / tot;
  T.alive[gone] = 0;
  T.omega[gone] = 0;
  T.heat[gone] = 0;
  const PC = T.Pcap;
  for (let q = 0; q < PC; q++) {
    T.sutureRun[(q < gone ? q * PC + gone : gone * PC + q)] = 0;
    T.sutureRun[(q < keep ? q * PC + keep : keep * PC + q)] = 0;
  }
}

function hotspotGrow(T: Tectonics, k: number, add: number): void {
  if (k < 0) return;
  const cap = T.pType[k] === 1 ? 45 : 30;
  if (T.pThick[k] < cap) T.pThick[k] = Math.min(cap, T.pThick[k] + add);
  T.pVolc[k] = 1;
}

/** Copies particle data to cell fields and computes isostatic elevation. */
export function rasterize(w: World, winners?: Int16Array): void {
  const T = w.tect;
  const f = w.f;
  const N = w.grid.N;
  const gInv = 1 / w.params.gravity;
  const lo = -12000 * gInv;
  const hi = 10000 * gInv;
  let contArea = 0;
  for (let c = 0; c < N; c++) {
    const k = T.cellPart[c];
    const p = winners ? winners[c] : T.pPlate[k];
    f.plate[c] = p < 0 ? 0 : p;
    f.crustType[c] = T.pType[k];
    f.thick[c] = T.pThick[k];
    f.crustAge[c] = T.pAge[k];
    f.orogeny[c] = T.pOrog[k];
    f.volcanism[c] = T.pVolc[k];
    f.elev[c] = clamp(isostasy(T.pType[k], T.pThick[k], T.pAge[k]) * gInv, lo, hi);
    if (T.pType[k] === 1) contArea += w.grid.area[c];
  }
  w.contArea = contArea;
}

/** Thickest continental crust (km), as under Tibet. */
export const MAX_CONT_THICK = 70;
/** Thickening (km/Myr) of continental crust above a subducting slab (Andean arcs). */
export const ARC_GROWTH = 0.25;
/** Momentary thickness allowed where crust stacks in a collision, before it collapses sideways. */
export const COLLISION_STACK_MAX = 110;

/** Lateral crustal flow: km² of thickness diffusion per Myr (orogenic collapse) in crust over ~45 km. */
export const CRUST_DIFFUSIVITY = 1500;
/** Background flow of normal-thickness continental crust (sediment redistribution, slow creep). */
export const CRUST_DIFFUSIVITY_COLD = 300;

/**
 * Stream-power erodibility K (1/Myr) in E = K·√Q·S (m = 0.5, n = 1; the square root keeps it engine-independent), with Q the rain-weighted drainage area (m²) and
 * S the slope to the receiver. Rock is removed at E; the surface drops by the isostatic share of it
 * (0.15 of the rock, §3.1), so old orogens persist as uplands while their roots rebound.
 */
export const SP_K = 0.25;
/** Rain weight of a cell's area in Q: 0.1 + P/1000 mm, P capped at 3000 mm. */
const spWet = (p: number): number => 0.1 + (p < 3000 ? p : 3000) / 1000;
/**
 * Sub-grid relief erosion: a cell standing r m above its graded level also relaxes toward it at
 * (0.3 + P/1500) · (r / HILL_RELIEF)² / HILL_TAU per Myr. High ground is cut by valleys finer than
 * the grid (denudation grows with local relief), so broad plateaus between gentle cell-to-cell
 * slopes still wear down; low uplands barely feel it.
 */
export const HILL_TAU = 45;
export const HILL_RELIEF = 2000;
/** Floor of stream-power erosion: graded river profiles stand this high above the sea at the coast (m)… */
export const BASE_LEVEL_M = 40;
/** …and rise this much per km from the open sea, so old interiors stay a few hundred m up. */
export const GRADE_M_PER_KM = 0.16;

/**
 * Continental crust spreads under its own weight: thickness diffuses between neighbouring
 * continental cells, and thick crust sheds material onto oceanic neighbours of the same plate
 * (passive-margin outbuilding). Volume-conserving and independent of iteration order
 * (Jacobi update from a snapshot).
 */
export function spreadCrust(w: World, dtMyr: number): void {
  const g = w.grid;
  const T = w.tect;
  const N = g.N;
  const Lkm = g.spacing * w.params.radiusKm;
  const a = Math.min(0.6, (CRUST_DIFFUSIVITY * dtMyr) / (Lkm * Lkm)) / 6;
  const aLow = Math.min(0.6, (CRUST_DIFFUSIVITY_COLD * dtMyr) / (Lkm * Lkm)) / 6;
  const delta = new Float64Array(N);
  const cp = T.cellPart;
  for (let c = 0; c < N; c++) {
    const kc = cp[c];
    const tc = T.pThick[kc];
    const cont = T.pType[kc] === 1;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      const kn = cp[n];
      const tn = T.pThick[kn];
      const contN = T.pType[kn] === 1;
      if (cont && contN) {
        if (n < c) continue; // each continental pair once
        // only thick, hot crust flows (orogenic collapse); cratons at normal thickness keep
        // their roots, so old interiors are not drained into thin accreted margins
        const tmax = tc > tn ? tc : tn;
        const s = tmax <= 38 ? 0 : tmax >= 50 ? 1 : (tmax - 38) / 12;
        const flux = (a * s * s * (3 - 2 * s) + aLow) * (tc - tn);
        delta[c] -= flux;
        delta[n] += flux;
      } else if (cont && !contN && tc > 35 && T.pPlate[kc] === T.pPlate[kn]) {
        const flux = a * 0.5 * (tc - 35);
        delta[c] -= flux;
        delta[n] += flux;
      }
    }
  }
  for (let c = 0; c < N; c++) {
    if (delta[c] === 0) continue;
    const k = cp[c];
    const t = T.pThick[k] + delta[c];
    T.pThick[k] = t > COLLISION_STACK_MAX ? COLLISION_STACK_MAX : t < 5 ? 5 : t;
  }
  // crust stacked beyond the thickest a plateau can stand (collisions) collapses at once onto
  // the continental neighbours below that limit; whatever finds no room stays for later ticks
  for (let c = 0; c < N; c++) {
    const k = cp[c];
    if (T.pType[k] !== 1 || T.pThick[k] <= MAX_CONT_THICK) continue;
    let room = 0;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const kn = cp[g.nbr[q]];
      if (kn !== k && T.pType[kn] === 1 && T.pThick[kn] < MAX_CONT_THICK) room += MAX_CONT_THICK - T.pThick[kn];
    }
    if (room <= 0) continue;
    const excess = T.pThick[k] - MAX_CONT_THICK;
    const give = excess < room ? excess : room;
    const frac = give / room;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const kn = cp[g.nbr[q]];
      if (kn !== k && T.pType[kn] === 1 && T.pThick[kn] < MAX_CONT_THICK) T.pThick[kn] += (MAX_CONT_THICK - T.pThick[kn]) * frac;
    }
    T.pThick[k] -= give;
  }
}

/**
 * Stream-power erosion on a drainage tree built from the current crust (DESIGN.md §3.1): a
 * priority flood from the sea gives every land cell a receiver and an outlets-first order, Q is
 * accumulated from the headwaters down, and each continental cell is lowered implicitly toward its
 * receiver's new surface, h' = (h + F·h_r') / (1 + F) with F = 0.15·K·dt·√Q / (g·dx), so land
 * never cuts below its receiver or the sea. Cells inside depressions (receiver higher) do not
 * erode; their outlets do, so lakes drain as their sills wear down.
 * Returns the eroded crustal volume (km·sr); with `sed`, also adds each cell's share to it, for
 * routeSediment to carry down the rivers.
 */
export function erode(w: World, dtMyr: number, sed?: Float64Array): number {
  const T = w.tect;
  const f = w.f;
  const g = w.grid;
  const N = g.N;
  const L = w.seaLevel;
  const gr = w.params.gravity;
  const gInv = 1 / gr;
  const cp = T.cellPart;
  const h = new Float64Array(N);
  for (let c = 0; c < N; c++) {
    const k = cp[c];
    h[c] = isostasy(T.pType[k], T.pThick[k], T.pAge[k]) * gInv;
  }
  // priority flood from the sea: receivers and an order in which every receiver comes first
  const recv = new Int32Array(N).fill(-1);
  const order = new Int32Array(N);
  const level = new Float64Array(N);
  const closed = new Uint8Array(N);
  const heap = new MinHeap(N);
  for (let c = 0; c < N; c++) {
    if (h[c] < L) {
      closed[c] = 1;
      level[c] = h[c];
      heap.push(h[c], c);
    }
  }
  if (heap.size === 0) {
    let lo = 0;
    for (let c = 1; c < N; c++) if (h[c] < h[lo]) lo = c;
    closed[lo] = 1;
    level[lo] = h[lo];
    heap.push(h[lo], lo);
  }
  let n = 0;
  while (heap.size > 0) {
    const c = heap.pop();
    order[n++] = c;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const nb = g.nbr[q];
      if (closed[nb]) continue;
      closed[nb] = 1;
      const raised = level[c] + 1e-3;
      level[nb] = h[nb] > raised ? h[nb] : raised;
      recv[nb] = c;
      heap.push(level[nb], nb);
    }
  }
  // rain-weighted drainage area, headwaters first
  const R2 = w.params.radiusKm * w.params.radiusKm * 1e6; // m² per steradian
  const q = new Float64Array(N);
  for (let i = n - 1; i >= 0; i--) {
    const c = order[i];
    if (h[c] < L) continue;
    q[c] += g.area[c] * R2 * spWet(f.precip[c]);
    if (recv[c] >= 0) q[recv[c]] += q[c];
  }
  // implicit lowering, outlets first
  const dx = g.spacing * w.params.radiusKm * 1000;
  const kdt = (0.15 * gInv * SP_K * dtMyr) / dx;
  const hn = h.slice();
  const done = new Uint8Array(T.hi);
  const dist = distanceToSea(w, true);
  const kmPerCell = g.spacing * w.params.radiusKm;
  let volume = 0;
  for (let i = 0; i < n; i++) {
    const c = order[i];
    const r = recv[c];
    if (r < 0 || h[c] < L) continue;
    const k = cp[c];
    if (T.pType[k] !== 1) continue;
    if (done[k]) {
      // a particle drawn in two cells erodes once; this cell shows its new surface
      hn[c] = isostasy(1, T.pThick[k], T.pAge[k]) * gInv;
      continue;
    }
    const graded = L + BASE_LEVEL_M + GRADE_M_PER_KM * kmPerCell * dist[c];
    const base = hn[r] > L ? hn[r] : L;
    if (h[c] <= graded) continue;
    const F = h[c] > base ? kdt * dsqrt(q[c]) : 0; // no stream power inside a depression
    const rr = (h[c] - graded) / HILL_RELIEF;
    const Fh = ((0.3 + f.precip[c] / 1500) * rr * rr * dtMyr) / HILL_TAU;
    const v0 = (h[c] + F * base + Fh * graded) / (1 + F + Fh);
    hn[c] = v0 > graded ? v0 : graded;
    const dThick = ((h[c] - hn[c]) * gr) / 150; // km of crust (isostasy: 150 m per km)
    T.pThick[k] -= dThick;
    done[k] = 1;
    const v = dThick * g.area[c];
    volume += v;
    if (sed) sed[c] += v;
  }
  return volume;
}

/**
 * Land cells' distance to the sea in grid steps (breadth-first; sea cells 0, unreachable large).
 * With `openOnly`, only sea connected to oceanic crust counts (not seas closed off on continents),
 * unless there is no such sea.
 */
export function distanceToSea(w: World, openOnly = false): Int32Array {
  const g = w.grid;
  const N = g.N;
  const e = w.f.elev;
  const L = w.seaLevel;
  const dist = new Int32Array(N).fill(1 << 20);
  let front: number[] = [];
  if (openOnly) {
    const open = openSea(w);
    for (let c = 0; c < N; c++) {
      if (open[c]) {
        dist[c] = 0;
        front.push(c);
      }
    }
  }
  if (front.length === 0) {
    for (let c = 0; c < N; c++) {
      if (e[c] < L) {
        dist[c] = 0;
        front.push(c);
      }
    }
  }
  let d = 0;
  while (front.length) {
    d++;
    const next: number[] = [];
    for (const c of front) {
      for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
        const n = g.nbr[q];
        if (dist[n] > d) {
          dist[n] = d;
          next.push(n);
        }
      }
    }
    front = next;
  }
  return dist;
}

/** Sea connected to oceanic crust (1), as opposed to seas closed off on continental crust (0). */
export function openSea(w: World): Uint8Array {
  const g = w.grid;
  const N = g.N;
  const e = w.f.elev;
  const L = w.seaLevel;
  const ct = w.f.crustType;
  const open = new Uint8Array(N);
  const front: number[] = [];
  for (let c = 0; c < N; c++) {
    if (e[c] < L && ct[c] === 0) {
      open[c] = 1;
      front.push(c);
    }
  }
  for (let i = 0; i < front.length; i++) {
    const c = front[i];
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const n = g.nbr[q];
      if (!open[n] && e[n] < L) {
        open[n] = 1;
        front.push(n);
      }
    }
  }
  return open;
}

/** Sediment fills a closed sea on continental crust to this depth (m)… */
export const INLAND_FILL_DEPTH_M = 20;
/** …flooded continent open to the ocean to a shelf of this depth, and oceanic crust to SLOPE_DEPTH_M. */
export const SHELF_DEPTH_M = 130;
export const SLOPE_DEPTH_M = 200;
/**
 * Share of a load reaching the open sea that stays on the delta and shelf; the rest is carried down
 * the slope into the deep ocean (depositSediment), where most of it is later subducted. This is the
 * sink that keeps continental volume, and so freeboard and land fraction, in balance (tune).
 */
export const DELTA_KEEP = 0.25;
/** How far (grid rings over the sea) sediment spreads from a river mouth before the rest goes to all margins. */
export const DELTA_RINGS = 8;

/**
 * Carries each cell's eroded volume down the river network (`flowTo`, from the last climate job)
 * to the mouth: the first cell under the sea, or the floor of a closed basin. There it fills water
 * ring by ring (sea, and lakes up to their surface), closed seas on continental crust to
 * INLAND_FILL_DEPTH_M, the open sea to its shelf, so deltas build out and inland seas and closed
 * basins silt up into lowland plains. Returns the volume that
 * found no room within DELTA_RINGS (for depositSediment). Mouths are processed in cell order and
 * the rings in breadth-first order, so the result does not depend on anything but the state.
 */
export function routeSediment(w: World, sed: Float64Array): number {
  const g = w.grid;
  const T = w.tect;
  const N = g.N;
  const e = w.f.elev;
  const L = w.seaLevel;
  const to = w.f.flowTo;
  const gr = w.params.gravity;
  if (!w.oceansExist) {
    let v = 0;
    for (let c = 0; c < N; c++) v += sed[c];
    return v;
  }
  // mouth of every cell with sediment (path-compressed walk down flowTo)
  const mouth = new Int32Array(N).fill(-1);
  const atMouth = new Float64Array(N);
  const path: number[] = [];
  for (let c0 = 0; c0 < N; c0++) {
    if (!(sed[c0] > 0)) continue;
    let c = c0;
    path.length = 0;
    let m = -1;
    for (let steps = 0; steps <= N; steps++) {
      if (mouth[c] >= 0) { m = mouth[c]; break; }
      path.push(c);
      const t = to[c];
      if (e[c] < L || t < 0 || t >= N) { m = c; break; }
      c = t;
    }
    if (m < 0) m = c;
    for (const x of path) mouth[x] = m;
    atMouth[m] += sed[c0];
  }
  // fill outward from each mouth; a particle that shows in two cells (rare aliasing) takes fill
  // only through its first cell, so the volume placed is exactly the volume routed
  const open = openSea(w);
  const lakeD = w.f.lake;
  // lakes above sea level and their water surface, fixed before anything is filled
  const isLake = new Uint8Array(N);
  const lakeTop = new Float64Array(N);
  for (let c = 0; c < N; c++) {
    if (lakeD[c] > 0 && e[c] >= L) {
      isLake[c] = 1;
      lakeTop[c] = e[c] + lakeD[c];
    }
  }
  const first = new Int32Array(T.hi).fill(-1);
  for (let c = N - 1; c >= 0; c--) first[T.cellPart[c]] = c;
  const stamp = new Int32Array(N).fill(-1);
  const queue = new Int32Array(N);
  const ring = new Int32Array(N);
  let left = 0;
  for (let m = 0; m < N; m++) {
    let v = atMouth[m];
    if (!(v > 0)) continue;
    if (open[m]) {
      left += v * (1 - DELTA_KEEP);
      v *= DELTA_KEEP;
    }
    let head = 0, tail = 0;
    queue[tail++] = m;
    ring[m] = 0;
    stamp[m] = m;
    while (head < tail && v > 0) {
      const c = queue[head++];
      const k = T.cellPart[c];
      const cont = T.pType[k] === 1;
      // a lake (closed basins' floors) silts up to its water surface; the sea to its fill depth
      const target = isLake[c] ? lakeTop[c] : e[c] >= L ? e[c] : L - (!cont ? SLOPE_DEPTH_M : open[c] ? SHELF_DEPTH_M : INLAND_FILL_DEPTH_M);
      if (e[c] < target && first[k] === c) {
        const slope = cont ? 150 : 120; // isostatic m of surface per km of crust (world.ts isostasy)
        const room = ((target - e[c]) * gr / slope) * g.area[c];
        const put = v < room ? v : room;
        T.pThick[k] += put / g.area[c];
        e[c] += (put / g.area[c]) * slope / gr;
        v -= put;
      }
      if (ring[c] >= DELTA_RINGS) continue;
      for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
        const n = g.nbr[q];
        if (stamp[n] === m || (e[n] >= L && !isLake[n])) continue;
        stamp[n] = m;
        ring[n] = ring[c] + 1;
        queue[tail++] = n;
      }
    }
    left += v;
  }
  return left;
}

/**
 * Sediment from erosion builds out continental margins: the eroded volume is spread evenly
 * (by area) over oceanic cells that touch continental crust of their own plate. Thick enough
 * margins later convert to continental crust (step 7), so continents grow by accretion.
 */
export function depositSediment(w: World, volume: number): void {
  if (!(volume > 0)) return;
  const g = w.grid;
  const T = w.tect;
  const N = g.N;
  const cp = T.cellPart;
  const margin = new Uint8Array(N);
  let area = 0;
  for (let c = 0; c < N; c++) {
    const k = cp[c];
    if (T.pType[k] !== 0) continue;
    for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
      const kn = cp[g.nbr[q]];
      if (T.pType[kn] === 1 && T.pPlate[kn] === T.pPlate[k]) {
        margin[c] = 1;
        area += g.area[c];
        break;
      }
    }
  }
  if (area <= 0) return;
  const add = volume / area;
  const done = new Uint8Array(T.hi);
  for (let c = 0; c < N; c++) {
    if (!margin[c]) continue;
    const k = cp[c];
    if (done[k]) continue;
    done[k] = 1;
    T.pThick[k] = Math.min(40, T.pThick[k] + add);
  }
}

/**
 * Solves the sea level L so the ocean holds the water inventory:
 * sum_c area_c * max(0, L - e_c) = W. Exact piecewise-linear solve over sorted elevations.
 */
export function solveSeaLevel(w: World): void {
  const g = w.grid;
  const N = g.N;
  const e = w.f.elev;
  const A = g.area;
  // water locked in land ice is out of the sea (§3.3)
  const W = Math.max(0, w.waterInventory - landIceVolume(w));
  const idx = sortedByElevation(e, N);
  // vol(L) for L between e[idx[i]] and e[idx[i+1]] = L*Acum - AEcum over the i+1 lowest cells
  let Acum = 0;
  let AEcum = 0;
  let L = e[idx[N - 1]];
  for (let i = 0; i < N; i++) {
    const c = idx[i];
    Acum += A[c];
    AEcum += A[c] * e[c];
    const next = i + 1 < N ? e[idx[i + 1]] : Infinity;
    const candidate = (W + AEcum) / Acum;
    if (candidate <= next) {
      L = candidate;
      break;
    }
  }
  w.seaLevel = L;
  let land = 0;
  for (let c = 0; c < N; c++) if (e[c] >= L) land += A[c];
  w.landFraction = land / (4 * Math.PI);
}

let sortKeys: Float64Array = new Float64Array(0);
let sortIdx: Int32Array = new Int32Array(0);
function sortedByElevation(e: Float32Array, N: number): Int32Array {
  if (sortKeys.length !== N) {
    sortKeys = new Float64Array(N);
    sortIdx = new Int32Array(N);
  }
  // key = elevation quantized to 1/16 m, shifted non-negative, then the cell index in the low 22 bits
  for (let c = 0; c < N; c++) sortKeys[c] = Math.floor((e[c] + 65536) * 16) * 4194304 + c;
  sortKeys.sort();
  for (let i = 0; i < N; i++) sortIdx[i] = sortKeys[i] % 4194304;
  return sortIdx;
}

export function updateMana(w: World): void {
  const mu = w.params.magic;
  const f = w.f;
  if (mu <= 0) {
    f.mana.fill(0);
    return;
  }
  for (let c = 0; c < w.grid.N; c++) {
    f.mana[c] = mu * clamp(f.manaBase[c] + 0.6 * f.volcanism[c] + 0.3 * f.orogeny[c], 0, 1);
  }
}
