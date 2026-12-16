import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { EDGE0, LodSelector, MAX_NODES, MIN_K, PATCH_N, patchGeometry } from '../../src/render/cdlod.ts';
import { icosahedron } from '../../src/render/lattice.ts';
import { DynamicResolution, DYNRES_STEPS } from '../../src/render/dynres.ts';

const ico = icosahedron();
const G = [0.5773, 0.6123, 0.5401];

/** JS mirror of the terrain vertex shader's node position and geomorph. */
function vertex(A: Float32Array, B: Float32Array, n: number, i: number, j: number, cam: number[], K: number): number[] {
  const c0 = [A[n * 4], A[n * 4 + 1]], c1 = [A[n * 4 + 2], A[n * 4 + 3]], c2 = [B[n * 4], B[n * 4 + 1]];
  const face = Math.round(B[n * 4 + 2]), level = B[n * 4 + 3];
  const [fa, fb, fc] = ico.faces[face].map((q) => ico.v[q]);
  const dir = (ii: number, jj: number) => {
    const u = c0[0] + (ii * (c1[0] - c0[0]) + jj * (c2[0] - c0[0])) / PATCH_N;
    const v = c0[1] + (ii * (c1[1] - c0[1]) + jj * (c2[1] - c0[1])) / PATCH_N;
    const p = [0, 1, 2].map((k) => fa[k] + u * (fb[k] - fa[k]) + v * (fc[k] - fa[k]));
    const l = Math.hypot(p[0], p[1], p[2]);
    return p.map((x) => x / l);
  };
  const d0 = dir(i, j);
  const D = K * EDGE0 * 2 ** -level;
  const dist = Math.hypot(cam[0] - d0[0], cam[1] - d0[1], cam[2] - d0[2]);
  const m = Math.min(1, Math.max(0, (dist - 0.75 * D) / (0.25 * D)));
  const oi = i % 2 === 1, oj = j % 2 === 1;
  if (!oi && !oj) return d0;
  const e1 = oi && oj ? [i + 1, j - 1] : oi ? [i - 1, j] : [i, j - 1];
  const e2 = oi && oj ? [i - 1, j + 1] : oi ? [i + 1, j] : [i, j + 1];
  const p1 = dir(e1[0], e1[1]), p2 = dir(e2[0], e2[1]);
  const e = p1[0] * G[0] + p1[1] * G[1] + p1[2] * G[2] >= p2[0] * G[0] + p2[1] * G[1] + p2[2] * G[2] ? e1 : e2;
  return dir(i + (e[0] - i) * m, j + (e[1] - j) * m);
}

function select(camDist: number, K: number, maxLevel: number) {
  const sel = new LodSelector();
  const cam = new THREE.Vector3(0.3, 0.5, 0.81).normalize().multiplyScalar(camDist);
  // a frustum that sees everything: no frustum culling, only the horizon
  const proj = new THREE.Matrix4().makeOrthographic(-10, 10, 10, -10, -10, 10);
  const n = sel.select(cam, new THREE.Matrix4(), proj, { k: K, maxLevel, heightMargin: 0.01 });
  return { sel, n, cam: [cam.x, cam.y, cam.z] };
}

describe('CDLOD terrain', () => {
  it('patch: (n+1)(n+2)/2 vertices, n² outward triangles', () => {
    const p = patchGeometry(4);
    expect(p.lat.length / 2).toBe(15);
    expect(p.index.length / 3).toBe(16);
    for (let t = 0; t < p.index.length; t += 3) {
      const [a, b, c] = [p.index[t], p.index[t + 1], p.index[t + 2]].map((v) => [p.lat[v * 2], p.lat[v * 2 + 1]]);
      expect((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).toBeGreaterThan(0);
    }
  });

  it('far away: the whole visible hemisphere at level 0', () => {
    const { sel, n } = select(50, 6, 10);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(20);
    for (let i = 0; i < n; i++) expect(sel.instB[i * 4 + 3]).toBe(0);
  });

  for (const [alt, K] of [[0.01, 8], [0.05, 6], [0.4, 12], [1.5, 5]] as const) {
    it(`close up (alt ${alt}, K ${K}): bounded node count, neighbours within one level, no cracks`, () => {
      const { sel, n, cam } = select(1 + alt, K, 11);
      expect(sel.truncated).toBe(false);
      expect(n).toBeLessThan(3000);
      // every boundary vertex of every node (after morphing) coincides with a boundary vertex
      // of another node, unless it is beyond the horizon cut
      const q = 1e7;
      const key = (p: number[]) => `${Math.round(p[0] * q)},${Math.round(p[1] * q)},${Math.round(p[2] * q)}`;
      const owners = new Map<string, Set<number>>();
      const pts: { p: number[]; node: number }[] = [];
      for (let nd = 0; nd < n; nd++) {
        for (let s = 0; s <= PATCH_N; s++) {
          for (const [i, j] of [[s, 0], [0, s], [s, PATCH_N - s]]) {
            const p = vertex(sel.instA, sel.instB, nd, i, j, cam, K);
            pts.push({ p, node: nd });
            for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) for (const dz of [-1, 0, 1]) {
              const k = key([p[0] + dx / q, p[1] + dy / q, p[2] + dz / q]);
              let set = owners.get(k);
              if (!set) owners.set(k, (set = new Set()));
              set.add(nd);
            }
          }
        }
      }
      const camLen = Math.hypot(cam[0], cam[1], cam[2]);
      let checked = 0, bad = 0;
      for (const { p, node } of pts) {
        // only points well inside the horizon (culled nodes leave open edges beyond it)
        const ang = Math.acos(Math.min(1, (p[0] * cam[0] + p[1] * cam[1] + p[2] * cam[2]) / camLen));
        if (ang > 0.8 * Math.acos(1 / camLen)) continue;
        checked++;
        const set = owners.get(key(p));
        if (!set || [...set].every((o) => o === node)) bad++;
      }
      expect(checked).toBeGreaterThan(100);
      expect(bad).toBe(0);
      // adjacent nodes differ by at most one level: compare levels of nodes sharing a point
      const levelAt = new Map<string, Set<number>>();
      for (const { p, node } of pts) {
        const k = key(p);
        let set = levelAt.get(k);
        if (!set) levelAt.set(k, (set = new Set()));
        set.add(sel.instB[node * 4 + 3]);
      }
      for (const set of levelAt.values()) expect(Math.max(...set) - Math.min(...set)).toBeLessThanOrEqual(1);
    });
  }
});

describe('CDLOD node budget', () => {
  it('a low view toward the horizon coarsens evenly instead of dropping nodes', () => {
    // camera 0.02 radii up, looking along the surface: the view that used to lose whole faces
    const cam = new THREE.PerspectiveCamera(38, 1.6, 0.00005, 4);
    cam.position.set(0, 0, 1.02);
    cam.up.set(0, 0, 1);
    cam.lookAt(new THREE.Vector3(0, 1, 0.9));
    cam.updateMatrixWorld();
    const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const p = { k: 60, maxLevel: 11, heightMargin: 0.01 };
    const plain = new LodSelector();
    plain.select(cam.position, new THREE.Matrix4(), vp, p);
    expect(plain.truncated).toBe(true);
    const fitted = new LodSelector();
    const n = fitted.selectFitted(cam.position, new THREE.Matrix4(), vp, p);
    expect(fitted.truncated).toBe(false);
    expect(n).toBeLessThanOrEqual(MAX_NODES);
    expect(fitted.kUsed).toBeLessThan(60);
    expect(fitted.kUsed).toBeGreaterThanOrEqual(MIN_K);
    // the same view again keeps the same factor (no flicker between frames)
    const k1 = fitted.kUsed;
    for (let i = 0; i < 5; i++) fitted.selectFitted(cam.position, new THREE.Matrix4(), vp, p);
    expect(fitted.truncated).toBe(false);
    expect(fitted.kUsed / k1).toBeGreaterThan(0.79);
    // a view that fits is drawn at the asked factor again after a while
    const far = new THREE.Vector3(0, 0, 3);
    for (let i = 0; i < 200; i++) fitted.selectFitted(far, new THREE.Matrix4(), vp, p);
    expect(fitted.kUsed).toBe(60);
  });
});

describe('dynamic resolution', () => {
  it('steps down after 1.5 s over budget, up after 4 s within it, and backs off a failed level', () => {
    const d = new DynamicResolution(60);
    let t = 0;
    const run = (ms: number, frame: number) => {
      for (const end = t + ms; t < end; t += 16) d.sample(t, frame);
    };
    run(1400, 25);
    expect(d.level).toBe(0);
    run(200, 25);
    expect(d.level).toBe(1);
    expect(d.scale).toBe(DYNRES_STEPS[1]);
    run(4100, 16.7);
    // level 0 failed: not retried yet
    expect(d.level).toBe(1);
    run(30000, 16.7);
    expect(d.level).toBe(0);
    // idle time tells nothing
    d.idle();
    run(1000, 25);
    expect(d.level).toBe(0);
  });
  it('never leaves its range', () => {
    const d = new DynamicResolution(30);
    for (let t = 0; t < 60000; t += 33) d.sample(t, 200);
    expect(d.level).toBe(DYNRES_STEPS.length - 1);
  });
});
