import * as THREE from 'three';
import type { LifeBeacon } from '../worker/protocol.ts';

/**
 * Followed species on the globe: a pulsing ring at the centre of each one's range, and the trail
 * that centre has taken (its migration). Sapient species are gold and never shrink below a few
 * pixels, so intelligent life can be seen from any distance. The meshes live in the planet frame
 * (they turn with it); labels are HTML, placed by the app from `screenPoints()`.
 */
export class Beacons {
  readonly group = new THREE.Group();
  private items = new Map<number, { ring: THREE.Mesh; core: THREE.Mesh; trail: THREE.LineSegments; dir: THREE.Vector3; sapient: boolean; data: LifeBeacon }>();
  private ringGeo = new THREE.RingGeometry(0.7, 1, 40);
  private coreGeo = new THREE.CircleGeometry(0.35, 20);

  constructor() {
    this.group.renderOrder = 4;
  }

  /** Replaces the set of beacons; `radius` gives the displayed ground radius along a direction. */
  set(list: LifeBeacon[], radius: (d: THREE.Vector3) => number): void {
    const keep = new Set<number>();
    for (const b of list) {
      keep.add(b.id);
      let it = this.items.get(b.id);
      const col = b.sapient ? 0xffd34d : 0x9fe8ff;
      if (!it) {
        const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
        const core = new THREE.Mesh(this.coreGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }));
        const trail = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.75, depthWrite: false }));
        for (const m of [ring, core, trail]) {
          m.frustumCulled = false;
          m.renderOrder = 4;
          this.group.add(m);
        }
        it = { ring, core, trail, dir: new THREE.Vector3(), sapient: b.sapient, data: b };
        this.items.set(b.id, it);
      }
      it.data = b;
      it.sapient = b.sapient;
      it.dir.set(b.dir[0], b.dir[1], b.dir[2]).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), it.dir);
      const r = radius(it.dir) + 0.003;
      for (const m of [it.ring, it.core]) {
        m.quaternion.copy(q);
        m.position.copy(it.dir).multiplyScalar(r);
      }
      // the trail: lifted points, joined along great circles so it hugs the curve
      const pts: number[] = [];
      const breaks: number[] = [];
      const t = b.trail;
      const p = new THREE.Vector3(), a = new THREE.Vector3(), c = new THREE.Vector3();
      for (let i = 0; i + 2 < t.length; i += 3) {
        c.set(t[i], t[i + 1], t[i + 2]).normalize();
        if (i > 0) {
          const ang = a.angleTo(c);
          // a leap of more than ~20° (the heart of the range moved to another land) is not a walk:
          // the line breaks there
          if (ang > 0.35) {
            breaks.push(pts.length / 3);
            const rr = radius(c) + 0.004;
            pts.push(c.x * rr, c.y * rr, c.z * rr);
            a.copy(c);
            continue;
          }
          const steps = Math.min(16, Math.max(1, Math.ceil(ang / 0.02)));
          for (let k = 1; k < steps; k++) {
            p.copy(a).lerp(c, k / steps).normalize();
            const rr = radius(p) + 0.004;
            pts.push(p.x * rr, p.y * rr, p.z * rr);
          }
        }
        const rr = radius(c) + 0.004;
        pts.push(c.x * rr, c.y * rr, c.z * rr);
        a.copy(c);
      }
      const rr = radius(it.dir) + 0.004;
      if (pts.length) {
        const n = pts.length;
        if (a.angleTo(it.dir) > 0.35) breaks.push(n / 3);
        pts.push(it.dir.x * rr, it.dir.y * rr, it.dir.z * rr);
      }
      // drawn as segments (pairs), skipping the joins at the breaks
      const seg: number[] = [];
      const nv = pts.length / 3;
      const brk = new Set(breaks);
      for (let v = 1; v < nv; v++) {
        if (brk.has(v)) continue;
        seg.push(pts[(v - 1) * 3], pts[(v - 1) * 3 + 1], pts[(v - 1) * 3 + 2], pts[v * 3], pts[v * 3 + 1], pts[v * 3 + 2]);
      }
      it.trail.geometry.dispose();
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
      it.trail.geometry = g;
      it.trail.visible = seg.length >= 6;
    }
    for (const [id, it] of this.items) {
      if (keep.has(id)) continue;
      for (const m of [it.ring, it.core, it.trail]) {
        this.group.remove(m);
        (m.material as THREE.Material).dispose();
      }
      it.trail.geometry.dispose();
      this.items.delete(id);
    }
  }

  get count(): number {
    return this.items.size;
  }

  /** Pulses the rings; `pxPerUnit` is screen pixels per planet radius at the ground. */
  animate(timeS: number, pxPerUnit: number, still: boolean): void {
    for (const it of this.items.values()) {
      // never smaller than a few pixels: a sapient beacon must read from orbit
      const minPx = it.sapient ? 9 : 6;
      const base = minPx / Math.max(pxPerUnit, 1e-3);
      const u = still ? 0.5 : (timeS * 0.6 + it.data.id * 0.37) % 1;
      it.ring.scale.setScalar(base * (0.8 + 1.4 * u));
      (it.ring.material as THREE.MeshBasicMaterial).opacity = 0.95 * (1 - u) ** 1.2;
      it.core.scale.setScalar(base);
    }
  }

  /** Planet-frame directions of the beacons, with their labels. */
  list(): { id: number; name: string; sapient: boolean; dir: THREE.Vector3 }[] {
    return [...this.items.values()].map((it) => ({ id: it.data.id, name: it.data.name, sapient: it.sapient, dir: it.dir }));
  }

  dispose(): void {
    this.set([], () => 1);
    this.ringGeo.dispose();
    this.coreGeo.dispose();
  }
}
