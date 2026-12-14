// Orbit camera (DESIGN.md §5): eased state, inertia, exponential zoom, automatic tilt
// toward the horizon near the surface.
import * as THREE from 'three';

export interface CameraState {
  yaw: number; // longitude of the point under the camera (world frame), radians
  pitch: number; // latitude, radians
  alt: number; // altitude above the unit sphere, planet radii
  heading: number; // radians, 0 = north up
  tilt: number; // user tilt offset, radians
}

const MIN_ALT = 0.03;
const MAX_ALT = 9;
const MAX_PITCH = 1.45;
const INERTIA_TAU = 0.35;
const EASE_TAU = 0.11;

export class OrbitCamera {
  readonly camera: THREE.PerspectiveCamera;
  cur: CameraState = { yaw: 0.9, pitch: 0.32, alt: 2.7, heading: 0, tilt: 0 };
  target: CameraState = { yaw: 0.9, pitch: 0.32, alt: 2.7, heading: 0, tilt: 0 };
  private velYaw = 0;
  private velPitch = 0;
  dragging = false;
  reducedMotion = false;
  private offX = 0;
  private offY = 0;
  private wantOffX = 0;
  private wantOffY = 0;
  private width = 1;
  private height = 1;

  constructor(fovDeg = 38) {
    this.camera = new THREE.PerspectiveCamera(fovDeg, 1, 0.01, 20);
  }

  /** True until the user zooms: the altitude then follows the viewport so the whole globe fits. */
  autoFit = true;
  private sized = false;

  setSize(w: number, h: number): void {
    this.width = w;
    this.height = h;
    this.camera.aspect = w / h;
    this.applyOffset();
    if (this.autoFit) {
      this.target.alt = this.fitAlt();
      if (!this.sized) this.cur.alt = this.target.alt;
    }
    this.sized = true;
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

  /** Radians of rotation per CSS pixel of drag at the current altitude. */
  radiansPerPixel(): number {
    const fov = (this.camera.fov * Math.PI) / 180;
    return (fov * Math.min(this.cur.alt, 2.5) * 0.9) / Math.max(200, this.height);
  }

  drag(dx: number, dy: number, dtMs: number): void {
    const k = this.radiansPerPixel();
    const c = Math.cos(this.cur.heading);
    const s = Math.sin(this.cur.heading);
    const ex = dx * c + dy * s;
    const ey = -dx * s + dy * c;
    const dYaw = -ex * k / Math.max(0.3, Math.cos(this.target.pitch));
    const dPitch = ey * k;
    this.target.yaw += dYaw;
    this.target.pitch = clamp(this.target.pitch + dPitch, -MAX_PITCH, MAX_PITCH);
    const dt = Math.max(8, dtMs) / 1000;
    this.velYaw = this.velYaw * 0.5 + (dYaw / dt) * 0.5;
    this.velPitch = this.velPitch * 0.5 + (dPitch / dt) * 0.5;
  }

  endDrag(idleMs: number): void {
    this.dragging = false;
    if (idleMs > 80 || this.reducedMotion) {
      this.velYaw = 0;
      this.velPitch = 0;
    }
  }

  startDrag(): void {
    this.dragging = true;
    this.velYaw = 0;
    this.velPitch = 0;
  }

  /** Zoom by a factor (<1 zooms in). Optionally drift toward a picked direction (world frame). */
  zoom(factor: number, toward?: THREE.Vector3): void {
    const before = this.target.alt;
    this.autoFit = false;
    this.target.alt = clamp(before * factor, MIN_ALT, MAX_ALT);
    if (toward && factor < 1) {
      const frac = 1 - this.target.alt / before;
      const yaw = Math.atan2(toward.x, toward.z);
      const pitch = Math.asin(clamp(toward.y, -1, 1));
      let dy = yaw - this.target.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.target.yaw += dy * frac;
      this.target.pitch = clamp(this.target.pitch + (pitch - this.target.pitch) * frac, -MAX_PITCH, MAX_PITCH);
    }
  }

  tiltBy(d: number): void {
    this.target.tilt = clamp(this.target.tilt + d, -0.5, 1.2);
  }

  turn(d: number): void {
    this.target.heading += d;
  }

  orbitBy(dYaw: number, dPitch: number): void {
    this.target.yaw += dYaw;
    this.target.pitch = clamp(this.target.pitch + dPitch, -MAX_PITCH, MAX_PITCH);
  }

  flyTo(dir: THREE.Vector3, alt?: number): void {
    this.target.yaw = this.cur.yaw + wrapAngle(Math.atan2(dir.x, dir.z) - this.cur.yaw);
    this.target.pitch = clamp(Math.asin(clamp(dir.y, -1, 1)), -MAX_PITCH, MAX_PITCH);
    if (alt !== undefined) this.target.alt = clamp(alt, MIN_ALT, MAX_ALT);
  }

  isMoving(): boolean {
    const a = this.cur, b = this.target;
    return (
      Math.abs(a.yaw - b.yaw) > 1e-5 || Math.abs(a.pitch - b.pitch) > 1e-5 || Math.abs(a.alt - b.alt) > 1e-5 ||
      Math.abs(a.heading - b.heading) > 1e-5 || Math.abs(a.tilt - b.tilt) > 1e-5 ||
      Math.abs(this.velYaw) > 1e-4 || Math.abs(this.velPitch) > 1e-4 ||
      Math.abs(this.offX - this.wantOffX) > 0.3 || Math.abs(this.offY - this.wantOffY) > 0.3
    );
  }

  update(dtSec: number): void {
    const dt = Math.min(0.1, Math.max(0, dtSec));
    if (!this.dragging && (this.velYaw !== 0 || this.velPitch !== 0)) {
      this.target.yaw += this.velYaw * dt;
      this.target.pitch = clamp(this.target.pitch + this.velPitch * dt, -MAX_PITCH, MAX_PITCH);
      const decay = Math.exp(-dt / INERTIA_TAU);
      this.velYaw *= decay;
      this.velPitch *= decay;
      if (Math.abs(this.velYaw) < 1e-4) this.velYaw = 0;
      if (Math.abs(this.velPitch) < 1e-4) this.velPitch = 0;
    }
    const k = this.reducedMotion ? 1 : 1 - Math.exp(-dt / EASE_TAU);
    const kz = this.reducedMotion ? 1 : 1 - Math.exp(-dt / (EASE_TAU * 1.6));
    const c = this.cur, t = this.target;
    c.yaw += (t.yaw - c.yaw) * k;
    c.pitch += (t.pitch - c.pitch) * k;
    c.alt = Math.exp(Math.log(c.alt) + (Math.log(t.alt) - Math.log(c.alt)) * kz);
    c.heading += (t.heading - c.heading) * k;
    c.tilt += (t.tilt - c.tilt) * k;
    const ko = this.reducedMotion ? 1 : 1 - Math.exp(-dt / 0.18);
    this.offX += (this.wantOffX - this.offX) * ko;
    this.offY += (this.wantOffY - this.offY) * ko;
    this.applyOffset();
    this.place();
  }

  private place(): void {
    const { yaw, pitch, alt, heading } = this.cur;
    const up = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const east = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const north = new THREE.Vector3().crossVectors(up, east);
    const fwd = north.clone().multiplyScalar(Math.cos(heading)).addScaledVector(east, Math.sin(heading));
    const autoTilt = smoothstep(0.45, 0.05, alt) * 1.15;
    const tilt = clamp(autoTilt + this.cur.tilt, 0, 1.3);
    // tilt limited so the camera stays above the surface
    const target = up.clone();
    const pos = target.clone().addScaledVector(up, alt * Math.cos(tilt)).addScaledVector(fwd, -alt * Math.sin(tilt));
    if (pos.length() < 1 + alt * 0.35) pos.setLength(1 + alt * 0.35);
    const camUp = up.clone().multiplyScalar(Math.sin(tilt)).addScaledVector(fwd, Math.cos(tilt)).normalize();
    const cam = this.camera;
    cam.position.copy(pos);
    cam.up.copy(camUp);
    cam.lookAt(target);
    const d = pos.length();
    cam.near = Math.max(0.0005, (d - 1) * 0.2);
    cam.far = d + 3;
    cam.updateProjectionMatrix();
  }

  get state(): CameraState {
    return { ...this.target };
  }
}

function clamp(x: number, a: number, b: number): number {
  return x < a ? a : x > b ? b : x;
}
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
