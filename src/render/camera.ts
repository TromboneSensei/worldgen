// "Grab the globe" camera (DESIGN.md §5.2).
//
// The view is a rigid frame (quaternion `q`) around the planet's centre: up = q·Z is the
// direction of the surface point the camera looks at, fwd = q·Y points to the top of the
// screen when the view is untilted, right = q·X. There are no pole limits: the frame can
// take any orientation, and "north up" is only an action.
//
// Live finger input changes the frame directly, with no easing. Grabbing is exact: a grabbed
// surface point P is kept under the finger by rotating the whole camera rig about the
// planet's centre by the minimal rotation that takes the point now under the finger (Q) to P.
// Beyond the globe's silhouette the finger is mapped past the limb onto the far side, so a drag
// that leaves the globe keeps turning it smoothly.
//
// The ground-radius rule (do not regress): P and Q lie on the sphere whose radius is the
// *displayed ground* where the finger first touched (Globe.groundRadiusAt, or ground() here),
// never the unit sphere: with exaggerated relief the ground sits up to ~1 % of a radius above
// it, which at a low, tilted view is several times the camera's height. And the rotation alone
// is not rigid: place() rebuilds the camera from the ground height under the new target and
// lifts it clear of the ground beneath it, and both change as the view moves. A single
// rotation then left the point up to hundreds of px off the finger, and a drag toward rising
// ground or the horizon barely moved ("one-sided" panning on a Pixel 9a, session 2). So
// putUnder repeats the solve (rotate, place, cast the finger's ray again) until P is under the
// finger.
//
// Animated moves (fly-to, keyboard, wheel, double-tap) ease toward a target. Anchored zooms
// (wheel, pinch, double-tap) keep the surface point under a screen position fixed while the
// altitude changes, preserving the heading.
import * as THREE from 'three';

export const MIN_ALT = 0.003; // planet radii above the surface at the view target
export const MAX_ALT = 9;
const FLING_TAU = 0.55; // s, decay of a fling
const FLING_WINDOW = 80; // ms of motion used to measure release velocity
const FLING_PAUSE = 45; // ms without motion before release: no fling
const EASE_TAU = 0.11; // s
/** Most solve passes in putUnder (two or three are usual; low tilted views over relief need more). */
const PUT_UNDER_PASSES = 6;
/** s, how fast frozen ground heights return to the terrain after a gesture. */
const GROUND_RELAX_TAU = 0.25;
/** Planet radii: the camera never comes closer than this to the real ground, even mid-gesture. */
const GROUND_SAFE = 0.00025;
const NORTH = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

export interface ViewState {
  lat: number; // radians, of the view target
  lon: number; // radians, world frame
  alt: number; // planet radii above the target
  heading: number; // radians, 0 = north up, positive = view turned toward east
  tilt: number; // radians from looking straight down
}

/**
 * Largest tilt allowed at an altitude: a near-horizon view close to the ground, a modest one from
 * orbit. Near the ground it reaches 1.52 rad (87°): with height exaggeration the camera over high
 * land sits ~40-60 km above the sea-level sphere, where the horizon dips ~7° below level, so the
 * old 1.35 rad (77°) with a 38° field of view could not bring any sky into a flyover.
 */
export function maxTilt(alt: number): number {
  return 0.6 + 0.92 * smoothstep(1.6, 0.12, alt);
}

export class GlobeCamera {
  readonly camera: THREE.PerspectiveCamera;
  /** View frame (world): up = q·Z, fwd = q·Y, right = q·X. */
  readonly q = new THREE.Quaternion();
  alt = 2.7;
  tilt = 0;
  dragging = false;
  /**
   * Ground heights frozen for a live gesture (ground-radius rule, header): the target's ground
   * radius and the ground under the camera. With them fixed, place() is a rigid function of q,
   * so a grab is exact; after release they ease back to the terrain (GROUND_RELAX_TAU).
   */
  private holdT: number | null = null;
  private holdG: number | null = null;
  reducedMotion = false;
  /** True until the user zooms: the altitude then follows the viewport so the whole globe fits. */
  autoFit = true;
  /** Height of the highest terrain above the unit sphere (planet radii), for clipping planes. */
  terrainTop = 0;
  /** Radius of the displayed surface along a world direction (the globe installs its terrain sampler). */
  ground: (dir: THREE.Vector3) => number = () => 1;

  // animation targets (null: not animating that quantity)
  private qT: THREE.Quaternion | null = null;
  private altT: number | null = null;
  private tiltT: number | null = null;
  private anchor: { p: THREE.Vector3; x: number; y: number; r: number } | null = null;
  // fling
  private omega = new THREE.Vector3(); // world axis × rad/s
  private history: { t: number; q: THREE.Quaternion }[] = [];
  private lastMoveT = 0;
  // view offset (panels)
  private offX = 0;
  private offY = 0;
  private wantOffX = 0;
  private wantOffY = 0;
  private width = 1;
  private height = 1;
  private sized = false;
  private changed = true;

  constructor(fovDeg = 38) {
    this.camera = new THREE.PerspectiveCamera(fovDeg, 1, 0.01, 20);
    this.setView({ lat: 0.32, lon: 0.9, heading: 0, tilt: 0, alt: 2.7 }, true);
  }

  // ---------------------------------------------------------------- frame helpers
  get up(): THREE.Vector3 {
    return Z.clone().applyQuaternion(this.q);
  }
  get fwd(): THREE.Vector3 {
    return Y.clone().applyQuaternion(this.q);
  }
  get right(): THREE.Vector3 {
    return X.clone().applyQuaternion(this.q);
  }

  /** Frame looking down at `dir` with the given heading (radians from north). */
  static frameAt(dir: THREE.Vector3, heading: number): THREE.Quaternion {
    const up = dir.clone().normalize();
    let north = NORTH.clone().addScaledVector(up, -NORTH.dot(up));
    if (north.lengthSq() < 1e-10) north = Z.clone().addScaledVector(up, -Z.dot(up)); // at a pole
    north.normalize();
    const east = new THREE.Vector3().crossVectors(north, up).normalize();
    const fwd = north.multiplyScalar(Math.cos(heading)).addScaledVector(east, Math.sin(heading));
    const right = new THREE.Vector3().crossVectors(fwd, up);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, fwd, up));
  }

  static headingOf(q: THREE.Quaternion): number {
    const up = Z.clone().applyQuaternion(q);
    const fwd = Y.clone().applyQuaternion(q);
    let north = NORTH.clone().addScaledVector(up, -NORTH.dot(up));
    if (north.lengthSq() < 1e-10) north = Z.clone().addScaledVector(up, -Z.dot(up));
    north.normalize();
    const east = new THREE.Vector3().crossVectors(north, up).normalize();
    return Math.atan2(fwd.dot(east), fwd.dot(north));
  }

  get heading(): number {
    return GlobeCamera.headingOf(this.q);
  }

  /** Current view, or the view an animation is heading for (`final`). */
  view(final = false): ViewState {
    const q = final && this.qT ? this.qT : this.q;
    const up = Z.clone().applyQuaternion(q);
    return {
      lat: Math.asin(clamp(up.y, -1, 1)),
      lon: Math.atan2(up.x, up.z),
      alt: final && this.altT !== null ? this.altT : this.alt,
      heading: GlobeCamera.headingOf(q),
      tilt: final && this.tiltT !== null ? this.tiltT : this.tilt,
    };
  }

  setView(v: Partial<ViewState>, instant = false): void {
    if (!this.dragging) this.holdT = this.holdG = null;
    const cur = this.view(true);
    const lat = v.lat ?? cur.lat, lon = v.lon ?? cur.lon;
    const dir = new THREE.Vector3(Math.sin(lon) * Math.cos(lat), Math.sin(lat), Math.cos(lon) * Math.cos(lat));
    const q = GlobeCamera.frameAt(dir, v.heading ?? cur.heading);
    if (v.alt !== undefined) this.autoFit = false;
    if (instant || this.reducedMotion) {
      this.q.copy(q);
      if (v.alt !== undefined) this.alt = clamp(v.alt, MIN_ALT, MAX_ALT);
      if (v.tilt !== undefined) this.tilt = clamp(v.tilt, 0, maxTilt(this.alt));
      this.qT = this.altT = this.tiltT = null;
      this.place();
    } else {
      this.qT = q;
      if (v.alt !== undefined) this.altT = clamp(v.alt, MIN_ALT, MAX_ALT);
      if (v.tilt !== undefined) this.tiltT = v.tilt;
    }
    this.anchor = null;
    this.omega.set(0, 0, 0);
    this.changed = true;
  }

  // ---------------------------------------------------------------- size and insets
  setSize(w: number, h: number): void {
    this.width = w;
    this.height = h;
    this.camera.aspect = w / h;
    this.applyOffset();
    if (this.autoFit) {
      if (!this.sized) this.alt = this.fitAlt();
      else this.altT = this.fitAlt();
    }
    this.sized = true;
    this.place();
  }

  /** Altitude at which the globe spans 88 % of the narrower field of view (portrait phones fit by width). */
  fitAlt(): number {
    const t = Math.tan((this.camera.fov * Math.PI) / 360);
    const half = Math.min(Math.atan(t), Math.atan(t * this.camera.aspect));
    return clamp(1 / Math.sin(0.88 * half) - 1, 1.2, MAX_ALT);
  }

  /** Keeps the planet centred in the part of the canvas that panels leave visible. */
  setInsets(left: number, right: number, top: number, bottom: number): void {
    this.wantOffX = (left - right) / 2;
    this.wantOffY = (top - bottom) / 2;
  }

  private applyOffset(): void {
    this.camera.setViewOffset(this.width, this.height, -this.offX, -this.offY, this.width, this.height);
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- screen ↔ surface
  /** Normalised device coordinates of a canvas-relative CSS pixel. */
  ndc(x: number, y: number): THREE.Vector2 {
    return new THREE.Vector2((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1);
  }

  /** Canvas-relative CSS pixel of a world point (and whether it faces the camera). */
  project(p: THREE.Vector3): { x: number; y: number; front: boolean } {
    const v = p.clone().project(this.camera);
    const toCam = this.camera.position.clone().sub(p);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height, front: toCam.dot(p) > 0 };
  }

  /**
   * World point on a sphere of radius r under a canvas pixel. Off the globe, the pixel maps
   * past the limb onto the far side, continuously, so grabbing and dragging work anywhere.
   */
  surfacePoint(x: number, y: number, r = 1): THREE.Vector3 {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.ndc(x, y), this.camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    const b = o.dot(d);
    const c = o.lengthSq() - r * r;
    const disc = b * b - c;
    if (disc >= 0) {
      const t = -b - Math.sqrt(disc);
      if (t > 0) return o.clone().addScaledVector(d, t);
    }
    // past the silhouette: rotate the limb point further around, in the plane of the camera,
    // the centre and the ray, by an angle proportional to the ray's angle beyond the limb
    const cl = o.length();
    const ch = o.clone().divideScalar(cl);
    const perp = d.clone().addScaledVector(ch, -d.dot(ch));
    if (perp.lengthSq() < 1e-12) perp.copy(this.right);
    perp.normalize();
    const rr = Math.min(r, cl * 0.999);
    const alpha = Math.acos(clamp(-d.dot(ch), -1, 1));
    const alpha0 = Math.asin(rr / cl);
    const gamma0 = Math.acos(rr / cl);
    const g = gamma0 + Math.max(0, alpha - alpha0) * (cl / rr);
    return ch.multiplyScalar(Math.cos(g) * r).addScaledVector(perp, Math.sin(g) * r);
  }

  /** True when the ray through a pixel meets the sphere of radius r. */
  hits(x: number, y: number, r = 1): boolean {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.ndc(x, y), this.camera);
    return ray.ray.intersectsSphere(new THREE.Sphere(new THREE.Vector3(), r));
  }

  /**
   * Rigidly turns the view so the world point p (on the sphere of radius r) lies under pixel
   * (x, y). With `keepHeading`, the heading is then restored by turning about the axis through
   * p itself: a rotation about that axis leaves p's place on screen exactly where it is.
   */
  putUnder(p: THREE.Vector3, x: number, y: number, r = 1, keepHeading = false): void {
    const h0 = keepHeading ? this.heading : 0;
    const axis = p.clone().normalize();
    const rot = new THREE.Quaternion();
    // place() follows the ground, so the rig's rotation is not quite rigid: re-solve until the
    // point is under the finger (each pass is much smaller than the last; 1e-7 rad ≈ 0.6 m)
    for (let i = 0; i < PUT_UNDER_PASSES; i++) {
      const qp = this.surfacePoint(x, y, r).normalize();
      if (i > 0 && qp.angleTo(axis) < 1e-7) break;
      this.q.premultiply(rot.setFromUnitVectors(qp, axis)).normalize();
      if (keepHeading && Math.abs(this.up.y) < 0.995) {
        for (let k = 0; k < 4; k++) {
          let dh = this.heading - h0;
          dh = Math.atan2(Math.sin(dh), Math.cos(dh));
          if (Math.abs(dh) < 1e-9) break;
          this.q.premultiply(rot.setFromAxisAngle(axis, dh)).normalize();
        }
      }
      this.place();
    }
    this.changed = true;
  }

  /**
   * The displayed ground under a canvas pixel, by the ground-radius rule: the ray meets the
   * sphere of the ground's radius there (two refinements of the radius from the unit sphere).
   */
  groundPoint(x: number, y: number): { p: THREE.Vector3; r: number } {
    let r = 1;
    let p = this.surfacePoint(x, y, r);
    for (let i = 0; i < 2; i++) {
      r = this.ground(p.clone().normalize());
      p = this.surfacePoint(x, y, r);
    }
    return { p, r };
  }

  // ---------------------------------------------------------------- live input
  /** Starts a direct-manipulation gesture: stops animations and any fling. */
  beginGesture(): void {
    this.dragging = true;
    // freeze the ground the rig rests on, at the heights place() uses now (so nothing moves)
    this.holdT = this.ground(this.up);
    this.holdG = this.ground(this.camera.position.clone().normalize());
    this.qT = this.altT = this.tiltT = null;
    this.anchor = null;
    this.omega.set(0, 0, 0);
    this.history = [];
    this.autoFit = false;
  }

  /** Records the frame at an input timestamp (for the release velocity). */
  sample(t: number): void {
    this.history.push({ t, q: this.q.clone() });
    this.lastMoveT = t;
    while (this.history.length > 2 && this.history[1].t < t - FLING_WINDOW * 2) this.history.shift();
  }

  /** Ends a gesture; flings with the release velocity unless the finger paused or `fling` is false. */
  endGesture(t: number, fling: boolean): void {
    this.dragging = false;
    this.omega.set(0, 0, 0);
    if (!fling || this.reducedMotion || t - this.lastMoveT > FLING_PAUSE || this.history.length < 2) return;
    const last = this.history[this.history.length - 1];
    let first = this.history[0];
    for (const h of this.history) {
      if (h.t >= last.t - FLING_WINDOW) {
        first = h;
        break;
      }
    }
    const dt = (last.t - first.t) / 1000;
    if (dt < 0.008) return;
    const dq = last.q.clone().multiply(first.q.clone().invert()).normalize();
    if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
    const ang = 2 * Math.acos(clamp(dq.w, -1, 1));
    const s = Math.sqrt(Math.max(0, 1 - dq.w * dq.w));
    if (ang < 1e-6 || s < 1e-9) return;
    this.omega.set(dq.x / s, dq.y / s, dq.z / s).multiplyScalar(ang / dt);
  }

  /** Current fling angular velocity (world axis × rad/s). */
  get flingVelocity(): THREE.Vector3 {
    return this.omega.clone();
  }

  /** Twists the view by `angle` about the axis through the planet's centre and world point p. */
  twistAbout(p: THREE.Vector3, angle: number): void {
    this.q.premultiply(new THREE.Quaternion().setFromAxisAngle(p.clone().normalize(), angle)).normalize();
    this.place();
    this.changed = true;
  }

  setTilt(t: number): void {
    this.tilt = clamp(t, 0, maxTilt(this.alt));
    this.tiltT = null;
    this.place();
    this.changed = true;
  }

  setAlt(a: number): void {
    this.alt = clamp(a, MIN_ALT, MAX_ALT);
    this.altT = null;
    this.autoFit = false;
    if (this.tilt > maxTilt(this.alt)) this.tilt = maxTilt(this.alt);
    this.place();
    this.changed = true;
  }

  // ---------------------------------------------------------------- animated moves
  /** Eased zoom by a factor (<1 zooms in), keeping the surface point under (x, y) fixed if it is on the globe. */
  zoom(factor: number, at?: { x: number; y: number }): void {
    this.autoFit = false;
    const base = this.altT ?? this.alt;
    this.altT = clamp(base * factor, MIN_ALT, MAX_ALT);
    this.omega.set(0, 0, 0);
    if (at && this.hits(at.x, at.y)) {
      if (!this.anchor || Math.abs(this.anchor.x - at.x) > 2 || Math.abs(this.anchor.y - at.y) > 2) this.anchor = { ...this.groundPoint(at.x, at.y), x: at.x, y: at.y };
    } else this.anchor = null;
    if (this.reducedMotion) this.update(0);
    this.changed = true;
  }

  tiltBy(d: number): void {
    const base = this.tiltT ?? this.tilt;
    this.tiltT = clamp(base + d, 0, maxTilt(this.altT ?? this.alt));
    this.changed = true;
  }

  turn(d: number): void {
    const base = this.qT ?? this.q;
    const up = Z.clone().applyQuaternion(base);
    this.qT = new THREE.Quaternion().setFromAxisAngle(up, -d).multiply(base).normalize();
    this.changed = true;
  }

  /** Moves the view target across the surface: dx toward the screen's right, dy toward its top (radians). */
  orbitBy(dx: number, dy: number): void {
    const base = this.qT ?? this.q;
    const right = X.clone().applyQuaternion(base), fwd = Y.clone().applyQuaternion(base);
    // rotating the rig about `right` by −dy moves the target toward fwd; about fwd by dx toward right
    const r = new THREE.Quaternion().setFromAxisAngle(right, -dy).multiply(new THREE.Quaternion().setFromAxisAngle(fwd, dx));
    this.qT = r.multiply(base).normalize();
    this.anchor = null;
    this.omega.set(0, 0, 0);
    this.changed = true;
  }

  /** Flies to look down at a world direction, keeping the heading unless one is given. */
  flyTo(dir: THREE.Vector3, alt?: number, heading?: number, tilt?: number): void {
    if (!this.dragging) this.holdT = this.holdG = null;
    this.qT = GlobeCamera.frameAt(dir, heading ?? this.heading);
    if (alt !== undefined) {
      this.altT = clamp(alt, MIN_ALT, MAX_ALT);
      this.autoFit = false;
    }
    if (tilt !== undefined) this.tiltT = tilt;
    this.anchor = null;
    this.omega.set(0, 0, 0);
    if (this.reducedMotion) this.update(0);
    this.changed = true;
  }

  /** Turns north to the top of the screen; `flat` also removes the tilt. */
  northUp(flat = false): void {
    this.qT = GlobeCamera.frameAt(this.up, 0);
    if (flat) this.tiltT = 0;
    this.omega.set(0, 0, 0);
    if (this.reducedMotion) this.update(0);
    this.changed = true;
  }

  isMoving(): boolean {
    return (
      this.changed || (!this.dragging && this.holdT !== null) || this.qT !== null || this.altT !== null || this.tiltT !== null || this.omega.lengthSq() > 0 ||
      Math.abs(this.offX - this.wantOffX) > 0.3 || Math.abs(this.offY - this.wantOffY) > 0.3
    );
  }

  update(dtSec: number): void {
    const dt = Math.min(0.1, Math.max(0, dtSec));
    this.changed = false;
    // fling
    if (!this.dragging && this.omega.lengthSq() > 0) {
      const w = this.omega.length();
      this.q.premultiply(new THREE.Quaternion().setFromAxisAngle(this.omega.clone().divideScalar(w), w * dt)).normalize();
      this.omega.multiplyScalar(Math.exp(-dt / FLING_TAU));
      if (this.omega.length() < 0.004) this.omega.set(0, 0, 0);
    }
    const k = this.reducedMotion || dt === 0 ? 1 : 1 - Math.exp(-dt / EASE_TAU);
    // after a gesture, the frozen ground heights ease back to the terrain
    if (!this.dragging && this.holdT !== null && this.holdG !== null) {
      const kr = this.reducedMotion ? 1 : 1 - Math.exp(-dt / GROUND_RELAX_TAU);
      const gT = this.ground(this.up), gC = this.ground(this.camera.position.clone().normalize());
      this.holdT += (gT - this.holdT) * kr;
      this.holdG += (gC - this.holdG) * kr;
      if (Math.abs(gT - this.holdT) < 1e-7 && Math.abs(gC - this.holdG) < 1e-7) this.holdT = this.holdG = null;
    }
    const kz = this.reducedMotion || dt === 0 ? 1 : 1 - Math.exp(-dt / (EASE_TAU * 1.6));
    if (this.qT) {
      this.q.slerp(this.qT, k);
      if (this.q.angleTo(this.qT) < 1e-5) {
        this.q.copy(this.qT);
        this.qT = null;
      }
    }
    if (this.altT !== null) {
      this.alt = Math.exp(Math.log(this.alt) + (Math.log(this.altT) - Math.log(this.alt)) * kz);
      if (Math.abs(Math.log(this.alt / this.altT)) < 1e-4) {
        this.alt = this.altT;
        this.altT = null;
      }
    }
    const mt = maxTilt(this.alt);
    if (this.tiltT !== null) {
      this.tiltT = Math.min(this.tiltT, mt);
      this.tilt += (this.tiltT - this.tilt) * k;
      if (Math.abs(this.tilt - this.tiltT) < 1e-5) {
        this.tilt = this.tiltT;
        this.tiltT = null;
      }
    }
    if (this.tilt > mt) this.tilt = mt;
    const ko = this.reducedMotion ? 1 : 1 - Math.exp(-dt / 0.18);
    this.offX += (this.wantOffX - this.offX) * ko;
    this.offY += (this.wantOffY - this.offY) * ko;
    this.applyOffset();
    this.place();
    if (this.anchor) {
      const a = this.anchor;
      this.putUnder(a.p, a.x, a.y, a.r, true);
      if (this.altT === null) this.anchor = null;
    }
  }

  /** Positions the three.js camera from the frame, altitude and tilt. */
  place(): void {
    const up = this.up, fwd = this.fwd;
    const tilt = this.tilt;
    const target = up.clone().multiplyScalar(this.holdT ?? this.ground(up));
    const pos = target.clone().addScaledVector(up, this.alt * Math.cos(tilt)).addScaledVector(fwd, -this.alt * Math.sin(tilt));
    // stay above the ground under the camera as well as above the target; during a gesture
    // against the frozen ground (rigid), but never closer than GROUND_SAFE to the real ground
    const gCam = this.ground(pos.clone().normalize());
    const minR = this.holdG !== null
      ? Math.max(this.holdG + Math.max(0.0006, this.alt * 0.25), gCam + GROUND_SAFE)
      : gCam + Math.max(0.0006, this.alt * 0.25);
    if (pos.length() < minR) pos.setLength(minR);
    const camUp = up.clone().multiplyScalar(Math.sin(tilt)).addScaledVector(fwd, Math.cos(tilt)).normalize();
    const cam = this.camera;
    cam.position.copy(pos);
    cam.up.copy(camUp);
    cam.lookAt(target);
    const d = pos.length();
    cam.near = Math.max(0.00005, (d - 1 - this.terrainTop) * 0.5);
    cam.far = d + 3;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}

function clamp(x: number, a: number, b: number): number {
  return x < a ? a : x > b ? b : x;
}
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
