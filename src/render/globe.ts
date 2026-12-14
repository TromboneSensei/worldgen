// The globe renderer (DESIGN.md §5): raised terrain from data textures, ocean, atmosphere,
// stars and rivers. All heavy geometry arrives pre-built from the mesh worker; per-frame
// world data arrives from the sim worker as texture-ready arrays.
import * as THREE from 'three';
import { locate, type Grid } from '../sim/grid.ts';
import { CHUNKS } from './meshBuild.ts';
import { GlobeCamera } from './camera.ts';
import { ATMO_FS, ATMO_VS, MODE, RIVER_FS, RIVER_VS, STAR_FS, STAR_VS, TERRAIN_FS, TERRAIN_VS, type ModeName } from './shaders.ts';
import { TEX_WIDTH, texHeight, type FramePayload, type MeshResult, type WorldInfo } from '../worker/protocol.ts';

export interface GlobeStats {
  frameMs: number; // smoothed interval between rendered frames
  renderMs: number; // smoothed main-thread time spent in render()
  worstFrameMs: number; // worst interval over the last ~2 s
  drawCalls: number;
  triangles: number;
  fps: number;
}

export interface PickResult {
  cell: number;
  local: THREE.Vector3; // planet-fixed unit direction
  world: THREE.Vector3;
}

type Uniforms = Record<string, THREE.IUniform>;

function dataTex(data: ArrayBufferView, count: number, kind: 'f32' | 'u8' | 'u32'): THREE.DataTexture {
  const h = texHeight(count);
  const tex =
    kind === 'f32'
      ? new THREE.DataTexture(data as Float32Array, TEX_WIDTH, h, THREE.RGBAFormat, THREE.FloatType)
      : kind === 'u8'
        ? new THREE.DataTexture(data as Uint8Array, TEX_WIDTH, h, THREE.RGBAFormat, THREE.UnsignedByteType)
        : new THREE.DataTexture(data as Uint32Array, TEX_WIDTH, h, THREE.RGBAIntegerFormat, THREE.UnsignedIntType);
  if (kind === 'u32') tex.internalFormat = 'RGBA32UI';
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Globe {
  readonly renderer: THREE.WebGLRenderer;
  readonly cam: GlobeCamera;
  readonly scene = new THREE.Scene();
  /** Spins about world +Y. */
  readonly planet = new THREE.Group();
  /** Planet-fixed frame: the grid's +Z pole is turned to world +Y. */
  readonly body = new THREE.Group();
  private canvas: HTMLCanvasElement;
  private uniforms: Uniforms;
  private terrainMat: THREE.ShaderMaterial;
  private riverMat: THREE.ShaderMaterial;
  private atmoMat: THREE.ShaderMaterial;
  private chunkMeshes: THREE.Mesh[] = [];
  private pendingChunks: THREE.Mesh[] = [];
  private chunkCenters: THREE.Vector3[] = [];
  private chunkRadii: number[] = [];
  private rivers: THREE.LineSegments | null = null;
  private grid: Pick<Grid, 'pos' | 'nbrStart' | 'nbr' | 'hintRes' | 'hintCell'> | null = null;
  private meshInfo: MeshResult | null = null;
  private texA: THREE.DataTexture[] = [];
  private texB: THREE.DataTexture[] = [];
  private texC: THREE.DataTexture | null = null;
  private texX: THREE.DataTexture | null = null;
  private curIdx = 0;
  private blendStart = 0;
  private blendMs = 0;
  private lastPick = -1;
  private raf = 0;
  private lastT = 0;
  private time = 0;
  private dirty = true;
  private visible = true;
  lastFrame: FramePayload | null = null;
  spinEnabled = true;
  spinRate = (2 * Math.PI) / 120; // rad/s
  private spinHoldUntil = 0;
  reducedMotion = false;
  maxDpr = 1.5;
  onStats: ((s: GlobeStats) => void) | null = null;
  onBeforeRender: ((dt: number) => void) | null = null;
  /** Called when the view's heading or tilt changes noticeably (for the compass). */
  onView: ((heading: number, tilt: number) => void) | null = null;
  private viewSent = { h: NaN, t: NaN };
  private stats: GlobeStats = { frameMs: 16.7, renderMs: 0, worstFrameMs: 0, drawCalls: 0, triangles: 0, fps: 60 };
  private worstWindow: number[] = [];
  private statsAt = 0;
  private ready = false;
  private riverK = 3;

  constructor(canvas: HTMLCanvasElement, opts: { maxDpr: number; antialias?: boolean }) {
    this.canvas = canvas;
    this.maxDpr = opts.maxDpr;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: opts.antialias ?? true, powerPreference: 'high-performance', alpha: false, stencil: false });
    this.renderer.setClearColor(0x03050a, 1);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.maxDpr));
    this.cam = new GlobeCamera();
    this.body.rotation.x = -Math.PI / 2;
    this.planet.add(this.body);
    this.scene.add(this.planet);

    const sun = new THREE.Vector3(0.05, 0.28, 0.96).normalize();
    this.uniforms = {
      texTri: { value: null },
      texPos: { value: null },
      texA0: { value: null },
      texA1: { value: null },
      texB0: { value: null },
      texB1: { value: null },
      texC: { value: null },
      texX: { value: null },
      uBlend: { value: 1 },
      uK: { value: 3 },
      uExag: { value: 10 },
      uRadiusM: { value: 6.371e6 },
      uSea: { value: 0 },
      uOceans: { value: 1 },
      uOceansExist: { value: 1 },
      uSurfaceK: { value: 288 },
      uVegetated: { value: 1 },
      uTime: { value: 0 },
      uDetail: { value: 1 },
      uMode: { value: 0 },
      uSunDir: { value: sun },
      uSunColor: { value: new THREE.Color(1.0, 0.96, 0.9).multiplyScalar(1.25) },
      uSun2Dir: { value: new THREE.Vector3(-0.8, 0.1, -0.6).normalize() },
      uSun2Color: { value: new THREE.Color(0, 0, 0) },
      uAtmoColor: { value: new THREE.Color(0.16, 0.36, 0.86) },
      uAtmoR: { value: 1.045 },
      uDensity: { value: 1 },
      uOpacity: { value: 0.9 },
      uRiverFade: { value: 1 }, // rivers are a few km wide: shown as lines only when zoomed in
      uPixelRatio: { value: 1 },
    };
    this.terrainMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: TERRAIN_VS,
      fragmentShader: TERRAIN_FS,
      uniforms: this.uniforms,
    });
    this.riverMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: RIVER_VS,
      fragmentShader: RIVER_FS,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
    });
    this.atmoMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: ATMO_VS,
      fragmentShader: ATMO_FS,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), this.atmoMat);
    atmo.scale.setScalar(this.uniforms.uAtmoR.value as number);
    atmo.renderOrder = 2;
    atmo.name = 'atmosphere';
    this.scene.add(atmo);
    this.scene.add(this.makeStars(1));

    document.addEventListener('visibilitychange', () => {
      this.visible = document.visibilityState === 'visible';
      if (this.visible) this.kick();
    });
  }

  private makeStars(seed: number): THREE.Points {
    const rand = mulberry32(seed * 7919 + 17);
    const n = 3500;
    const pos = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const color = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const z = rand() * 2 - 1;
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(1 - z * z);
      pos[i * 3] = r * Math.cos(a);
      pos[i * 3 + 1] = z;
      pos[i * 3 + 2] = r * Math.sin(a);
      const m = Math.pow(rand(), 6);
      size[i] = 1.2 + m * 3.2;
      const temp = rand();
      const b = 0.18 + 0.82 * m;
      color[i * 3] = b * (temp < 0.2 ? 1.0 : temp < 0.7 ? 0.95 : 0.75);
      color[i * 3 + 1] = b * (temp < 0.2 ? 0.8 : temp < 0.7 ? 0.95 : 0.85);
      color[i * 3 + 2] = b * (temp < 0.2 ? 0.6 : temp < 0.7 ? 1.0 : 1.0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: STAR_VS,
      fragmentShader: STAR_FS,
      uniforms: this.uniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    pts.renderOrder = -1;
    pts.name = 'stars';
    return pts;
  }

  /** Installs the static grid data and render mesh built by the mesh worker. */
  setMesh(m: MeshResult): void {
    for (const c of this.chunkMeshes) {
      this.body.remove(c);
      c.geometry.dispose();
    }
    this.chunkMeshes = [];
    this.pendingChunks = [];
    this.meshInfo = m;
    this.grid = { pos: m.pos, nbrStart: m.nbrStart, nbr: m.nbr, hintRes: m.hintRes, hintCell: m.hintCell };
    this.lastPick = -1;
    (this.uniforms.texPos.value as THREE.Texture | null)?.dispose();
    (this.uniforms.texTri.value as THREE.Texture | null)?.dispose();
    this.uniforms.texPos.value = dataTex(m.texPos, m.N, 'f32');
    this.uniforms.texTri.value = dataTex(m.texTri, m.T, 'u32');
    this.uniforms.uK.value = m.k;
    this.riverK = m.k;
    for (const t of [...this.texA, ...this.texB]) t.dispose();
    this.texC?.dispose();
    this.texX?.dispose();
    this.texA = [];
    this.texB = [];
    this.texC = null;
    this.texX = null;
    this.ready = false;

    const codes = new THREE.BufferAttribute(m.codes, 1);
    codes.gpuType = THREE.IntType;
    this.chunkCenters = [];
    this.chunkRadii = [];
    for (let c = 0; c < CHUNKS; c++) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('code', codes);
      g.setIndex(new THREE.BufferAttribute(m.index.subarray(m.chunkStart[c], m.chunkStart[c + 1]), 1));
      const center = new THREE.Vector3(m.chunkCenter[c * 3], m.chunkCenter[c * 3 + 1], m.chunkCenter[c * 3 + 2]);
      const r = m.chunkRadius[c];
      g.boundingSphere = new THREE.Sphere(center.clone(), 2 * Math.sin(r / 2) + 0.08);
      const mesh = new THREE.Mesh(g, this.terrainMat);
      mesh.name = `chunk${c}`;
      this.chunkCenters.push(center);
      this.chunkRadii.push(r);
      this.pendingChunks.push(mesh);
      this.chunkMeshes.push(mesh);
    }
    this.kick();
  }

  setWorld(info: WorldInfo): void {
    this.uniforms.uRadiusM.value = info.radiusKm * 1000;
    const two = info.suns >= 2;
    (this.uniforms.uSun2Color.value as THREE.Color).setRGB(two ? 0.55 : 0, two ? 0.38 : 0, two ? 0.25 : 0);
    (this.uniforms.uSunColor.value as THREE.Color).setRGB(1.0, 0.96, 0.9).multiplyScalar(two ? 1.05 : 1.25);
    this.planet.rotation.set(0, 0, 0);
    this.kick();
  }

  /** Uploads a new sim frame. The display cross-fades from the previous one over `blendMs`. */
  setFrame(fr: FramePayload, blendMs: number): void {
    const m = this.meshInfo;
    if (!m) return;
    const N = m.N;
    if (this.texA.length === 0) {
      this.texA = [dataTex(fr.texA, N, 'f32'), dataTex(fr.texA.slice(), N, 'f32')];
      this.texB = [dataTex(fr.texB, N, 'f32'), dataTex(fr.texB.slice(), N, 'f32')];
      this.texC = dataTex(fr.texC, N, 'u8');
      this.texX = dataTex(fr.extra, N, 'f32');
      this.curIdx = 1;
      this.uniforms.uBlend.value = 1;
      this.blendMs = 0;
    } else {
      const next = 1 - this.curIdx;
      this.texA[next].image.data = fr.texA;
      this.texA[next].needsUpdate = true;
      this.texB[next].image.data = fr.texB;
      this.texB[next].needsUpdate = true;
      (this.texC as THREE.DataTexture).image.data = fr.texC;
      (this.texC as THREE.DataTexture).needsUpdate = true;
      (this.texX as THREE.DataTexture).image.data = fr.extra;
      (this.texX as THREE.DataTexture).needsUpdate = true;
      this.curIdx = next;
      this.blendMs = this.reducedMotion ? 0 : blendMs;
      this.blendStart = performance.now();
      this.uniforms.uBlend.value = this.blendMs > 0 ? 0 : 1;
    }
    const prev = 1 - this.curIdx;
    this.uniforms.texA0.value = this.texA[prev];
    this.uniforms.texA1.value = this.texA[this.curIdx];
    this.uniforms.texB0.value = this.texB[prev];
    this.uniforms.texB1.value = this.texB[this.curIdx];
    this.uniforms.texC.value = this.texC;
    this.uniforms.texX.value = this.texX;
    const s = fr.stats;
    this.uniforms.uSea.value = s.seaLevel;
    this.uniforms.uOceansExist.value = s.oceansExist ? 1 : 0;
    this.uniforms.uSurfaceK.value = s.surfaceTempK;
    this.uniforms.uVegetated.value = s.vegetated ? 1 : 0;
    this.setRivers(fr.rivers, fr.riverQ);
    this.lastFrame = fr;
    this.ready = true;
    this.kick();
  }

  private setRivers(pairs: Uint32Array, q: Float32Array): void {
    if (this.rivers) {
      this.body.remove(this.rivers);
      this.rivers.geometry.dispose();
      this.rivers = null;
    }
    const segs = q.length;
    if (segs === 0) return;
    const k = this.riverK;
    const nv = segs * k * 2;
    const from = new Uint32Array(nv);
    const to = new Uint32Array(nv);
    const along = new Float32Array(nv);
    const flow = new Float32Array(nv);
    let o = 0;
    for (let s = 0; s < segs; s++) {
      for (let i = 0; i < k; i++) {
        for (let e = 0; e < 2; e++) {
          from[o] = pairs[s * 2];
          to[o] = pairs[s * 2 + 1];
          along[o] = (i + e) / k;
          flow[o] = q[s];
          o++;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    const fa = new THREE.BufferAttribute(from, 1);
    fa.gpuType = THREE.IntType;
    const ta = new THREE.BufferAttribute(to, 1);
    ta.gpuType = THREE.IntType;
    g.setAttribute('fromCell', fa);
    g.setAttribute('toCell', ta);
    g.setAttribute('along', new THREE.BufferAttribute(along, 1));
    g.setAttribute('flow', new THREE.BufferAttribute(flow, 1));
    g.setDrawRange(0, nv);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.1);
    const lines = new THREE.LineSegments(g, this.riverMat);
    lines.renderOrder = 1;
    lines.frustumCulled = false;
    lines.visible = this.riversVisible;
    this.rivers = lines;
    this.body.add(lines);
  }

  riversVisible = true;
  setRiversVisible(v: boolean): void {
    this.riversVisible = v;
    if (this.rivers) this.rivers.visible = v;
    this.kick();
  }

  setMode(mode: ModeName): void {
    this.uniforms.uMode.value = MODE[mode];
    this.kick();
  }

  setExaggeration(x: number): void {
    this.uniforms.uExag.value = x;
    this.kick();
  }

  setOceansShown(v: boolean): void {
    this.uniforms.uOceans.value = v ? 1 : 0;
    this.kick();
  }

  setDetail(d: number): void {
    this.uniforms.uDetail.value = d;
    this.kick();
  }

  setMaxDpr(d: number): void {
    this.maxDpr = d;
    this.resize();
  }

  /** Pauses the automatic spin while the user is interacting. */
  holdSpin(ms = 6000): void {
    this.spinHoldUntil = performance.now() + ms;
  }

  kick(): void {
    this.dirty = true;
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.uniforms.uPixelRatio.value = dpr;
    this.cam.setSize(w, h);
    this.kick();
  }

  /** Compiles shaders without blocking, then starts the loop. */
  async start(): Promise<void> {
    this.resize();
    window.addEventListener('resize', () => this.resize());
    try {
      await this.renderer.compileAsync(this.scene, this.cam.camera);
    } catch {
      /* compileAsync is an optimisation; rendering compiles synchronously otherwise */
    }
    this.lastT = performance.now();
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(t);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
  }

  /** Skips rendering while true (the loop keeps running). Used by tests to separate UI work from GPU load. */
  suspended = false;

  private frame(t: number): void {
    const dt = Math.min(0.1, (t - this.lastT) / 1000);
    this.lastT = t;
    if (!this.visible || this.suspended) return;
    // upload pending chunks gradually (2 per frame) so the first frames never hitch
    for (let i = 0; i < 2 && this.pendingChunks.length > 0 && this.ready; i++) {
      const c = this.pendingChunks.shift() as THREE.Mesh;
      this.body.add(c);
      this.dirty = true;
    }
    // the automatic spin never runs close to the ground or under a finger
    const spinning = this.spinEnabled && !this.reducedMotion && t > this.spinHoldUntil && !this.cam.dragging && this.cam.alt > 1.0;
    if (spinning) {
      this.planet.rotation.y += this.spinRate * dt;
      this.dirty = true;
    }
    if (this.blendMs > 0) {
      const b = Math.min(1, (t - this.blendStart) / this.blendMs);
      this.uniforms.uBlend.value = b;
      if (b >= 1) this.blendMs = 0;
      this.dirty = true;
    }
    this.onBeforeRender?.(dt);
    const moving = this.cam.isMoving();
    this.cam.update(dt);
    const alt = this.cam.alt;
    const hd = this.cam.heading, tl = this.cam.tilt;
    if (this.onView && !(Math.abs(hd - this.viewSent.h) < 0.005 && Math.abs(tl - this.viewSent.t) < 0.005)) {
      this.viewSent = { h: hd, t: tl };
      this.onView(hd, tl);
    }
    const fade = alt >= 2 ? 0 : alt <= 1 ? 1 : (2 - alt) * (2 - alt) * (1 + 2 * (alt - 1));
    this.uniforms.uRiverFade.value = fade;
    if (this.rivers) this.rivers.visible = this.riversVisible && fade > 0.01;
    if (!this.dirty && !moving) {
      this.recordStats(t, 0, false);
      return;
    }
    if (!this.reducedMotion) this.time += dt;
    this.uniforms.uTime.value = this.time;
    this.cullChunks();
    const t0 = performance.now();
    this.renderer.render(this.scene, this.cam.camera);
    const renderMs = performance.now() - t0;
    this.dirty = spinning; // keep animating while spinning
    this.recordStats(t, renderMs, true);
  }

  private lastRendered = 0;
  private recordStats(t: number, renderMs: number, rendered: boolean): void {
    const s = this.stats;
    if (rendered) {
      if (this.lastRendered > 0) {
        const interval = t - this.lastRendered;
        if (interval < 250) {
          s.frameMs = s.frameMs * 0.9 + interval * 0.1;
          this.worstWindow.push(interval);
          if (this.worstWindow.length > 120) this.worstWindow.shift();
        }
      }
      this.lastRendered = t;
      s.renderMs = s.renderMs * 0.9 + renderMs * 0.1;
      s.drawCalls = this.renderer.info.render.calls;
      s.triangles = this.renderer.info.render.triangles;
    } else {
      this.lastRendered = 0;
    }
    if (t - this.statsAt > 500) {
      this.statsAt = t;
      s.worstFrameMs = this.worstWindow.length ? Math.max(...this.worstWindow) : 0;
      s.fps = 1000 / s.frameMs;
      this.onStats?.({ ...s });
    }
  }

  private cullChunks(): void {
    const camPos = this.cam.camera.position;
    const d = camPos.length();
    const horizon = d > 1 ? Math.acos(Math.min(1, 1 / d)) : Math.PI;
    const camDir = camPos.clone().normalize();
    this.body.updateWorldMatrix(true, false);
    const q = this.body.getWorldQuaternion(new THREE.Quaternion());
    const v = new THREE.Vector3();
    for (let c = 0; c < this.chunkMeshes.length; c++) {
      v.copy(this.chunkCenters[c]).applyQuaternion(q);
      const ang = Math.acos(Math.max(-1, Math.min(1, v.dot(camDir))));
      this.chunkMeshes[c].visible = ang - this.chunkRadii[c] < horizon + 0.15;
    }
  }

  /** Radius of the displayed ground under a canvas-relative pixel (1 when the ray misses). */
  groundRadiusAt(_x: number, _y: number): number {
    return 1;
  }

  /** Cell under a canvas-relative CSS pixel, or null when the ray misses the planet. */
  pick(x: number, y: number): PickResult | null {
    if (!this.grid) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.cam.ndc(x, y), this.cam.camera);
    const hit = ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), new THREE.Vector3());
    if (!hit) return null;
    const world = hit.clone().normalize();
    const local = world.clone().applyQuaternion(this.body.getWorldQuaternion(new THREE.Quaternion()).invert());
    const cell = locate(this.grid as Grid, local.x, local.y, local.z, this.lastPick);
    this.lastPick = cell;
    return { cell, local, world };
  }

  /** World-frame direction of a planet-fixed direction (for flying the camera to a cell). */
  toWorld(local: THREE.Vector3): THREE.Vector3 {
    return local.clone().applyQuaternion(this.body.getWorldQuaternion(new THREE.Quaternion()));
  }

  cellDirection(cell: number): THREE.Vector3 | null {
    const m = this.meshInfo;
    if (!m) return null;
    return new THREE.Vector3(m.pos[cell * 3], m.pos[cell * 3 + 1], m.pos[cell * 3 + 2]);
  }

  /** Reads a PNG of the current view (for exports and visual checks). */
  snapshot(): string {
    this.renderer.render(this.scene, this.cam.camera);
    return this.canvas.toDataURL('image/png');
  }

  /** "f:k" of the installed mesh, or '' before the first mesh arrives. */
  get meshKey(): string {
    return this.meshInfo ? `${this.meshInfo.f}:${this.meshInfo.k}` : '';
  }

  get isReady(): boolean {
    return this.ready && this.pendingChunks.length === 0;
  }

  dispose(): void {
    this.stop();
    this.renderer.dispose();
  }
}
