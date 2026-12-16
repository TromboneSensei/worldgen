// Continuous distance-dependent level of detail on the icosahedron (DESIGN.md §5.1).
//
// Each of the 20 faces is a triangle quadtree: a node at level l is a triangle in the face's
// own (u, v) coordinates, drawn as one instance of a fixed patch (an n×n triangular lattice).
// A node is split while the camera is closer than D(l+1) = K·edge(l+1); every vertex morphs
// toward the next coarser lattice over the last quarter of its node's range, so neighbours
// one level apart meet without cracks (odd vertices slide onto an even neighbour chosen by a
// rule that depends only on position, so both sides of a shared edge make the same choice).
import * as THREE from 'three';
import { icosahedron } from './lattice.ts';

export const PATCH_N = 16;
/** Edge length (radians) of a level-0 node: the icosahedron's edge angle. */
export const EDGE0 = 1.1071487177940904;
export const MAX_NODES = 6000;
/** The smallest split factor the geomorph tolerates without cracks (see globe.ts). */
export const MIN_K = 4.5;

/** The patch: lattice coordinates (i, j) per vertex and the triangle index list. */
export function patchGeometry(n = PATCH_N): { lat: Float32Array; index: Uint16Array } {
  const lat: number[] = [];
  const id = (i: number, j: number) => j * (n + 1) - (j * (j - 1)) / 2 + i;
  for (let j = 0; j <= n; j++) for (let i = 0; i + j <= n; i++) lat.push(i, j);
  const index: number[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i + j < n; i++) {
      index.push(id(i, j), id(i + 1, j), id(i, j + 1));
      if (i + j < n - 1) index.push(id(i + 1, j), id(i + 1, j + 1), id(i, j + 1));
    }
  }
  return { lat: new Float32Array(lat), index: new Uint16Array(index) };
}

export interface LodParams {
  k: number; // split distance factor: split while distance < k · edge(level + 1)
  maxLevel: number;
  heightMargin: number; // planet radii of terrain above the unit sphere (horizon culling)
}

const ico = icosahedron();
const FA = ico.faces.map((f) => ico.v[f[0]]);
const FB = ico.faces.map((f) => ico.v[f[1]]);
const FC = ico.faces.map((f) => ico.v[f[2]]);

function dirOf(face: number, u: number, v: number, out: number[]): number[] {
  const a = FA[face], b = FB[face], c = FC[face];
  const x = a[0] + u * (b[0] - a[0]) + v * (c[0] - a[0]);
  const y = a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]);
  const z = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
  const l = Math.hypot(x, y, z);
  out[0] = x / l;
  out[1] = y / l;
  out[2] = z / l;
  return out;
}

/** Selects the nodes to draw and writes them into the instance arrays. */
export class LodSelector {
  readonly instA = new Float32Array(MAX_NODES * 4); // c0.u c0.v c1.u c1.v
  readonly instB = new Float32Array(MAX_NODES * 4); // c2.u c2.v face level
  count = 0;
  truncated = false;
  /** The split factor the last fitted selection used (≤ the one asked for). */
  kUsed = 0;
  /** Fraction of the asked split factor in use, carried between frames (selectFitted). */
  private kScale = 1;
  private stack = new Float64Array(64 * 8 * 4);
  private cam = [0, 0, 0];
  private toWorld = new THREE.Matrix4();
  private frustum = new THREE.Frustum();
  private sphere = new THREE.Sphere();
  private tmp = [0, 0, 0];
  private tmpB = [0, 0, 0];
  private tmpC = [0, 0, 0];

  /**
   * @param camLocal camera position in the planet-fixed frame
   * @param bodyToWorld planet-fixed → world matrix (for frustum culling)
   * @param viewProj the camera's projection × view matrix
   */
  select(camLocal: THREE.Vector3, bodyToWorld: THREE.Matrix4, viewProj: THREE.Matrix4, p: LodParams): number {
    this.cam[0] = camLocal.x;
    this.cam[1] = camLocal.y;
    this.cam[2] = camLocal.z;
    this.toWorld.copy(bodyToWorld);
    this.frustum.setFromProjectionMatrix(viewProj);
    const dc = camLocal.length();
    // beyond this angle from the camera direction, nothing (even a peak) is above the horizon
    const horizon = dc > 1 ? Math.acos(Math.min(1, 1 / dc)) + Math.acos(1 / (1 + p.heightMargin)) : Math.PI;
    this.count = 0;
    this.truncated = false;
    for (let f = 0; f < 20; f++) this.visit(f, 0, 0, 1, 0, 0, 1, 0, dc, horizon, p);
    return this.count;
  }

  /**
   * Like select, but never leaves holes: when the view needs more than MAX_NODES nodes (a low,
   * tilted view that sees to the horizon), the split factor is lowered until everything fits,
   * so the whole view coarsens evenly instead of the last faces visited going missing. The
   * factor creeps back up while there is headroom, slowly enough not to flicker.
   */
  selectFitted(camLocal: THREE.Vector3, bodyToWorld: THREE.Matrix4, viewProj: THREE.Matrix4, p: LodParams): number {
    if (this.count < 0.7 * MAX_NODES && this.kScale < 1) this.kScale = Math.min(1, this.kScale * 1.05);
    for (;;) {
      const k = Math.max(MIN_K, p.k * this.kScale);
      this.kUsed = k;
      const n = this.select(camLocal, bodyToWorld, viewProj, { ...p, k });
      if (!this.truncated || k <= MIN_K) return n;
      this.kScale *= 0.8;
    }
  }

  private visit(face: number, u0: number, v0: number, u1: number, v1: number, u2: number, v2: number, level: number, dc: number, horizon: number, p: LodParams): void {
    // spherical cap of the node: centre and angular radius
    const c = dirOf(face, (u0 + u1 + u2) / 3, (v0 + v1 + v2) / 3, this.tmp);
    const cx = c[0], cy = c[1], cz = c[2];
    let rad = 0;
    for (const [u, v] of [[u0, v0], [u1, v1], [u2, v2]]) {
      const d = dirOf(face, u, v, this.tmpB);
      const a = Math.acos(Math.max(-1, Math.min(1, d[0] * cx + d[1] * cy + d[2] * cz)));
      if (a > rad) rad = a;
    }
    const camDot = dc > 0 ? (this.cam[0] * cx + this.cam[1] * cy + this.cam[2] * cz) / dc : 1;
    const ang = Math.acos(Math.max(-1, Math.min(1, camDot)));
    if (ang - rad > horizon) return; // behind the horizon
    // frustum: bounding sphere of the cap, lifted by the terrain margin
    const chord = 2 * Math.sin(rad / 2) + p.heightMargin;
    this.sphere.center.set(cx, cy, cz).applyMatrix4(this.toWorld);
    this.sphere.radius = chord;
    if (!this.frustum.intersectsSphere(this.sphere)) return;
    // nearest possible distance from the camera to the cap (on the unit sphere)
    const th = Math.max(0, ang - rad);
    const minDist = Math.sqrt(Math.max(0, dc * dc + 1 - 2 * dc * Math.cos(th)));
    const splitDist = p.k * EDGE0 * Math.pow(2, -(level + 1));
    if (level < p.maxLevel && minDist < splitDist) {
      const mu01 = (u0 + u1) / 2, mv01 = (v0 + v1) / 2;
      const mu12 = (u1 + u2) / 2, mv12 = (v1 + v2) / 2;
      const mu02 = (u0 + u2) / 2, mv02 = (v0 + v2) / 2;
      this.visit(face, u0, v0, mu01, mv01, mu02, mv02, level + 1, dc, horizon, p);
      this.visit(face, mu01, mv01, u1, v1, mu12, mv12, level + 1, dc, horizon, p);
      this.visit(face, mu02, mv02, mu12, mv12, u2, v2, level + 1, dc, horizon, p);
      this.visit(face, mu12, mv12, mu02, mv02, mu01, mv01, level + 1, dc, horizon, p);
      return;
    }
    if (this.count >= MAX_NODES) {
      this.truncated = true;
      return;
    }
    const i = this.count++;
    this.instA[i * 4] = u0;
    this.instA[i * 4 + 1] = v0;
    this.instA[i * 4 + 2] = u1;
    this.instA[i * 4 + 3] = v1;
    this.instB[i * 4] = u2;
    this.instB[i * 4 + 1] = v2;
    this.instB[i * 4 + 2] = face;
    this.instB[i * 4 + 3] = level;
  }
}
