// The globe renderer (DESIGN.md §5): raised terrain from data textures, ocean, atmosphere,
// stars and rivers. All heavy geometry arrives pre-built from the mesh worker; per-frame
// world data arrives from the sim worker as texture-ready arrays.
import * as THREE from 'three';
import { locate, subdivisionSteps, type Grid } from '../sim/grid.ts';
import { GlobeCamera } from './camera.ts';
import { ATMO_FS, ATMO_VS, CLOUD_FS, CLOUD_VS, OCCLUDER_FS, OCCLUDER_VS, RIVER_FS, RIVER_VS, STAR_FS, STAR_VS, TERRAIN_FLAT_VS, TERRAIN_FS, TERRAIN_VS, type ModeName } from './shaders.ts';
import { BASE_BY_ID } from './layers.ts';
import { EMPTY_CONFIG, OverlayRenderer, type FlowView, type OverlayConfig } from './overlays.ts';
import { FlatMapView } from './flatmap.ts';
import { PROJECTION_KIND, PROJECTIONS, type ProjectionId } from './projection.ts';
import { LodSelector, MIN_K, PATCH_N, patchGeometry } from './cdlod.ts';
import { Lattice, MAX_STEPS, icosahedron } from './lattice.ts';
import { TerrainSampler, terrainParams } from './terrain.ts';
import { DynamicResolution } from './dynres.ts';
import { Beacons } from './beacons.ts';
import { TEX_WIDTH, texHeight, type FramePayload, type LifeBeacon, type MeshResult, type WorldInfo } from '../worker/protocol.ts';

export interface GlobeStats {
  frameMs: number; // smoothed interval between rendered frames
  renderMs: number; // smoothed main-thread time spent in render()
  worstFrameMs: number; // worst interval over the last ~2 s
  drawCalls: number;
  triangles: number;
  fps: number;
  patches: number; // terrain level-of-detail nodes drawn
  pixelRatio: number; // current (dynamic) canvas pixel ratio
}

export interface GlobeTier {
  detail: number;
  cloudShadows: boolean;
  lodPx: number;
  surfaceNormals: boolean;
  targetFps: number;
  /** Particles per animated flow layer. */
  particles?: number;
}

/** Colour of the placeholder planet (and of the occluder under the terrain). */
const PLACEHOLDER = new THREE.Color(0.075, 0.085, 0.1);
const FADE_MS = 600;
const STAR_PROBE = !!(globalThis as { __starProbe?: boolean }).__starProbe;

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
  private cloudMat: THREE.ShaderMaterial;
  private clouds: THREE.Mesh;
  private cloudsWanted = true;
  /** Sun direction for the annual-mean view: 16° north of the equator, as before seasons existed. */
  private sunBase = new THREE.Vector3(0.05, 0.28, 0.96).normalize();
  private season = { phase: 0, amt: 0, tilt: 23.4 };
  private terrain: THREE.Mesh;
  private terrainGeo: THREE.InstancedBufferGeometry;
  private instA: THREE.InstancedBufferAttribute;
  private instB: THREE.InstancedBufferAttribute;
  private lod = new LodSelector();
  private lodPx = 4;
  private maxLevel = 11;
  private occluder: THREE.Mesh;
  private sampler: TerrainSampler | null = null;
  private maxElev = 0;
  private minElev = 0;
  private fadeStart = -1;
  private dynres = new DynamicResolution(60);
  private rivers: THREE.LineSegments | null = null;
  readonly overlays: OverlayRenderer;
  readonly flatView = new FlatMapView();
  private viewMode: 'globe' | 'flat' = 'globe';
  private flatMesh: THREE.Mesh | null = null;
  private flatMat: THREE.ShaderMaterial | null = null;
  private flatKey = '';
  private atmo!: THREE.Mesh;
  private stars!: THREE.Points;
  private riverOpacity = 0.9;
  private flatLodPx = 4;
  private grid: Pick<Grid, 'pos' | 'nbrStart' | 'nbr' | 'hintRes' | 'hintCell'> | null = null;
  private meshInfo: MeshResult | null = null;
  private texA: THREE.DataTexture[] = [];
  private texB: THREE.DataTexture[] = [];
  private texC: THREE.DataTexture | null = null;
  private texL: THREE.DataTexture | null = null;
  private texX: THREE.DataTexture | null = null;
  private curIdx = 0;
  private blendStart = 0;
  private blendMs = 0;
  private lastPick = -1;
  private raf = 0;
  private lastT = 0;
  private time = 0;
  private dirty = true;
  private cloudDetail = 48;
  private visible = true;
  lastFrame: FramePayload | null = null;
  /** Canvas size in CSS pixels. */
  canvasSize(): { x: number; y: number } {
    return { x: this.canvas.clientWidth || window.innerWidth, y: this.canvas.clientHeight || window.innerHeight };
  }
  /** The flat map redraws when this changes (pan, zoom, projection). */
  flatChanged(): void {
    this.kick();
  }
  spinEnabled = true;
  spinRate = (2 * Math.PI) / 120; // rad/s
  private spinHoldUntil = 0;
  reducedMotion = false;
  maxDpr = 1.5;
  /** Steps the pixel ratio down while frames stay over budget (dynres.ts). */
  dynamicResolution = true;
  onStats: ((s: GlobeStats) => void) | null = null;
  onBeforeRender: ((dt: number) => void) | null = null;
  /** Test hook: called right after each rendered frame, while its pixels can still be read. */
  afterRender: ((r: THREE.WebGLRenderer) => void) | null = null;
  /** Called when the view's heading or tilt changes noticeably (for the compass). */
  onView: ((heading: number, tilt: number) => void) | null = null;
  /** Called on frames where the view moves (camera motion or auto-spin). */
  onMove: (() => void) | null = null;
  private viewSent = { h: NaN, t: NaN };
  private markers: { mesh: THREE.Mesh; born: number; life: number; size: number; dir: THREE.Vector3 }[] = [];
  private markerGeo = new THREE.RingGeometry(0.75, 1, 48);
  /** Followed species: sapient life and the selected species (beacons.ts). */
  readonly beacons = new Beacons();
  private stats: GlobeStats = { frameMs: 16.7, renderMs: 0, worstFrameMs: 0, drawCalls: 0, triangles: 0, fps: 60, patches: 0, pixelRatio: 1 };
  private worstWindow: number[] = [];
  private statsAt = 0;
  private ready = false;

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
    this.body.add(this.beacons.group);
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
      texL: { value: null },
      texX: { value: null },
      uBlend: { value: 1 },
      texLat: { value: null },
      uIcoA: { value: [] as THREE.Vector3[] },
      uIcoB: { value: [] as THREE.Vector3[] },
      uIcoC: { value: [] as THREE.Vector3[] },
      uSteps: { value: new Array(MAX_STEPS).fill(1) },
      uNumSteps: { value: 0 },
      uF: { value: 1 },
      uWarpFreq: { value: 1 },
      uWarpAmp: { value: 0 },
      uWarpOct: { value: 0 },
      uReliefFreq: { value: 1 },
      uReliefOct: { value: 0 },
      uFade: { value: 0 },
      uPlaceholder: { value: PLACEHOLDER.clone() },
      uCamLocal: { value: new THREE.Vector3() },
      uLodK: { value: 10 },
      uPatchN: { value: PATCH_N },
      uFD: { value: 1 },
      uExag: { value: 10 },
      uRadiusM: { value: 6.371e6 },
      uSea: { value: 0 },
      uOceans: { value: 1 },
      uOceansExist: { value: 1 },
      uSurfaceK: { value: 288 },
      uSoils: { value: 1 },
      uTime: { value: 0 },
      uDetail: { value: 1 },
      uMode: { value: 0 },
      uSunDir: { value: sun },
      uSunColor: { value: new THREE.Color(1.0, 0.96, 0.9).multiplyScalar(1.25) },
      /** Light on the night side, as a share of the sun (shaders: the night fill). */
      uNightFill: { value: 0.42 },
      uSun2Dir: { value: new THREE.Vector3(-0.8, 0.1, -0.6).normalize() },
      uSun2Color: { value: new THREE.Color(0, 0, 0) },
      uAtmoColor: { value: new THREE.Color(0.16, 0.36, 0.86) },
      uAtmoR: { value: 1.045 },
      uDensity: { value: 1 },
      uOpacity: { value: 0.9 },
      uRiverFade: { value: 1 }, // rivers are a few km wide: shown as lines only when zoomed in
      uPixelRatio: { value: 1 },
      uPhase: { value: 0 },
      uSeasonAmt: { value: 0 },
      uCloudShadow: { value: 0 },
      uCloudsShown: { value: 1 },
      uSunLocal: { value: new THREE.Vector3(0, 0, 1) },
      uCloudR: { value: 1.006 },
      uCityLights: { value: 1 },
      uLightsTest: { value: 0 },
      uFlat: { value: 0 },
      uFlatLight: { value: 1 },
      uWin: { value: new THREE.Vector4(-1, -1, 2, 2) },
      uLon0: { value: 0 },
      uXmax: { value: 1 },
      uMapPerRad: { value: 1 },
      uGlyphPx: { value: 1000 },
      uProjKind: { value: 0 },
      uEps: { value: 0.001 },
    };
    const ico = icosahedron();
    for (const [a, b, c] of ico.faces) {
      (this.uniforms.uIcoA.value as THREE.Vector3[]).push(new THREE.Vector3(...ico.v[a]));
      (this.uniforms.uIcoB.value as THREE.Vector3[]).push(new THREE.Vector3(...ico.v[b]));
      (this.uniforms.uIcoC.value as THREE.Vector3[]).push(new THREE.Vector3(...ico.v[c]));
    }
    this.terrainMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: TERRAIN_VS,
      fragmentShader: TERRAIN_FS,
      uniforms: this.uniforms,
    });
    // terrain: one instanced draw of the CDLOD patch (cdlod.ts)
    const patch = patchGeometry(PATCH_N);
    this.terrainGeo = new THREE.InstancedBufferGeometry();
    this.terrainGeo.setAttribute('lat', new THREE.BufferAttribute(patch.lat, 2));
    this.terrainGeo.setIndex(new THREE.BufferAttribute(patch.index, 1));
    this.instA = new THREE.InstancedBufferAttribute(this.lod.instA, 4);
    this.instB = new THREE.InstancedBufferAttribute(this.lod.instB, 4);
    this.instA.setUsage(THREE.DynamicDrawUsage);
    this.instB.setUsage(THREE.DynamicDrawUsage);
    this.terrainGeo.setAttribute('instA', this.instA);
    this.terrainGeo.setAttribute('instB', this.instB);
    this.terrainGeo.instanceCount = 0;
    this.terrainGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
    this.terrain = new THREE.Mesh(this.terrainGeo, this.terrainMat);
    this.terrain.frustumCulled = false;
    this.terrain.visible = false;
    this.terrain.name = 'terrain';
    this.body.add(this.terrain);
    // the placeholder planet, later the occluder under the terrain
    this.occluder = new THREE.Mesh(
      new THREE.SphereGeometry(1, 160, 80),
      new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: OCCLUDER_VS, fragmentShader: OCCLUDER_FS, uniforms: this.uniforms }),
    );
    this.occluder.name = 'occluder';
    this.occluder.renderOrder = 0;
    this.body.add(this.occluder);
    this.riverMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: RIVER_VS,
      fragmentShader: RIVER_FS,
      uniforms: { ...this.uniforms, uOpacity: { value: 0.9 } },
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
    // the cloud shell: cover and wind per vertex, so it needs enough vertices to follow the cells
    this.cloudMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: CLOUD_VS,
      fragmentShader: CLOUD_FS,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.clouds = new THREE.Mesh(new THREE.IcosahedronGeometry(1, this.cloudDetail), this.cloudMat);
    this.clouds.renderOrder = 1.5;
    this.clouds.frustumCulled = false;
    this.clouds.visible = false;
    this.clouds.name = 'clouds';
    this.body.add(this.clouds);
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), this.atmoMat);
    atmo.scale.setScalar(this.uniforms.uAtmoR.value as number);
    atmo.renderOrder = 2;
    atmo.name = 'atmosphere';
    this.atmo = atmo;
    this.scene.add(atmo);
    this.stars = this.makeStars(1);
    this.scene.add(this.stars);
    this.overlays = new OverlayRenderer(this.body, this.uniforms);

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
      if (STAR_PROBE) {
        // test hook: vivid magenta stars, so any star pixel inside the planet's disc is detectable
        size[i] = 4;
        color.set([1, 0, 1], i * 3);
        continue;
      }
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

  /** Installs the static grid data and the lattice lookup built by the mesh worker. */
  setMesh(m: MeshResult): void {
    this.meshInfo = m;
    this.grid = { pos: m.pos, nbrStart: m.nbrStart, nbr: m.nbr, hintRes: m.hintRes, hintCell: m.hintCell };
    this.lastPick = -1;
    const U = this.uniforms;
    (U.texPos.value as THREE.Texture | null)?.dispose();
    (U.texTri.value as THREE.Texture | null)?.dispose();
    (U.texLat.value as THREE.Texture | null)?.dispose();
    U.texPos.value = dataTex(m.texPos, m.N, 'f32');
    U.texTri.value = dataTex(m.texTri, m.T, 'u32');
    const lat = new THREE.DataTexture(m.latTable, TEX_WIDTH, texHeight(m.latCount), THREE.RedIntegerFormat, THREE.UnsignedIntType);
    lat.internalFormat = 'R32UI';
    lat.minFilter = THREE.NearestFilter;
    lat.magFilter = THREE.NearestFilter;
    lat.generateMipmaps = false;
    lat.flipY = false;
    lat.needsUpdate = true;
    U.texLat.value = lat;
    const steps = subdivisionSteps(m.f);
    if (steps.length > MAX_STEPS) throw new Error(`grid f=${m.f} needs ${steps.length} subdivision steps`);
    U.uSteps.value = [...steps, ...new Array(MAX_STEPS - steps.length).fill(1)];
    U.uNumSteps.value = steps.length;
    U.uF.value = m.f;
    const tp = terrainParams(m.f);
    U.uWarpFreq.value = tp.warpFreq;
    U.uWarpAmp.value = tp.warpAmp;
    U.uWarpOct.value = tp.warpOct;
    U.uReliefFreq.value = tp.reliefFreq;
    U.uReliefOct.value = tp.reliefOct;
    this.sampler = new TerrainSampler(new Lattice(m.f, m.latTable.subarray(0, m.latCount), m.pos), tp);
    this.syncSampler();
    for (const t of [...this.texA, ...this.texB]) t.dispose();
    this.texC?.dispose();
    this.texL?.dispose();
    this.texX?.dispose();
    this.texA = [];
    this.texB = [];
    this.texC = null;
    this.texL = null;
    this.texX = null;
    this.overlays.clear();
    this.overlays.grid = this.grid as Grid;
    this.hideTerrain();
    this.kick();
  }

  /** Back to the placeholder planet until the next frame of world data. */
  private hideTerrain(): void {
    this.ready = false;
    this.terrain.visible = false;
    this.overlays.setVisible(false);
    if (this.flatMesh) this.flatMesh.visible = false;
    this.fadeStart = -1;
    this.uniforms.uFade.value = 0;
    if (this.sampler) this.sampler.fade = 0;
    this.updateOccluder();
    this.syncClouds();
  }

  private syncSampler(): void {
    const sm = this.sampler;
    if (!sm) return;
    const U = this.uniforms;
    sm.sea = U.uSea.value as number;
    sm.exag = U.uExag.value as number;
    sm.radiusM = U.uRadiusM.value as number;
    sm.oceans = (U.uOceans.value as number) > 0.5;
    sm.fade = U.uFade.value as number;
    const f = this.lastFrame;
    sm.texA = f ? f.texA : null;
    sm.texB = f ? f.texB : null;
    this.cam.terrainTop = sm.maxRadius(this.maxElev) - 1;
    this.cam.ground = (dir) => this.groundAtWorldDir(dir);
  }

  /** The occluder sits just under the lowest displayed surface (and is the whole planet before data). */
  private updateOccluder(): void {
    const U = this.uniforms;
    if (!this.terrain.visible) {
      this.occluder.scale.setScalar(1);
      return;
    }
    const fade = U.uFade.value as number;
    const sea = U.uSea.value as number;
    const lowest = (U.uOceans.value as number) > 0.5 ? 0 : Math.min(0, 1.15 * (this.minElev - sea));
    // below the terrain's chord sag at the coarsest level too (a fully morphed level-0 patch)
    const r = 1 + (fade * (U.uExag.value as number) * lowest) / (U.uRadiusM.value as number) - 0.004;
    this.occluder.scale.setScalar(r);
  }

  private tmpV = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();
  /** Displayed ground radius under a world-frame direction (the camera's ground). */
  private groundAtWorldDir(dir: THREE.Vector3): number {
    const sm = this.sampler;
    if (!sm || !this.terrain.visible) return 1;
    this.body.getWorldQuaternion(this.tmpQ).invert();
    const l = this.tmpV.copy(dir).normalize().applyQuaternion(this.tmpQ);
    return sm.radius(l.x, l.y, l.z);
  }

  setWorld(info: WorldInfo): void {
    this.uniforms.uRadiusM.value = info.radiusKm * 1000;
    const two = info.suns >= 2;
    (this.uniforms.uSun2Color.value as THREE.Color).setRGB(two ? 0.55 : 0, two ? 0.38 : 0, two ? 0.25 : 0);
    (this.uniforms.uSunColor.value as THREE.Color).setRGB(1.0, 0.96, 0.9).multiplyScalar(two ? 1.05 : 1.25);
    this.planet.rotation.set(0, 0, 0);
    // a new world fades in over the placeholder (never cross-fades from the old one)
    this.hideTerrain();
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
      this.texL = dataTex(fr.texL, N, 'u8');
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
      (this.texL as THREE.DataTexture).image.data = fr.texL;
      (this.texL as THREE.DataTexture).needsUpdate = true;
      (this.texX as THREE.DataTexture).image.data = fr.extra;
      (this.texX as THREE.DataTexture).needsUpdate = true;
      this.curIdx = next;
      this.blendMs = this.reducedMotion || !this.ready ? 0 : blendMs;
      this.blendStart = performance.now();
      this.uniforms.uBlend.value = this.blendMs > 0 ? 0 : 1;
    }
    const prev = 1 - this.curIdx;
    this.uniforms.texA0.value = this.texA[prev];
    this.uniforms.texA1.value = this.texA[this.curIdx];
    this.uniforms.texB0.value = this.texB[prev];
    this.uniforms.texB1.value = this.texB[this.curIdx];
    this.uniforms.texC.value = this.texC;
    this.uniforms.texL.value = this.texL;
    this.uniforms.texX.value = this.texX;
    const s = fr.stats;
    // before oceans condense the sim's sea level is a −1e9 m sentinel: display relative to the datum
    this.uniforms.uSea.value = s.oceansExist ? s.seaLevel : 0;
    this.uniforms.uOceansExist.value = s.oceansExist ? 1 : 0;
    this.uniforms.uSurfaceK.value = s.surfaceTempK;
    this.uniforms.uSoils.value = s.landPlants ? 1 : 0;
    this.setRivers(fr.rivers, fr.riverQ);
    this.overlays.setData(fr.layers, N, fr.extra);
    this.lastFrame = fr;
    let lo = Infinity, hi = -Infinity;
    for (let c = 0; c < N; c++) {
      const h = fr.texA[c * 4];
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
    // the cross-fade passes through the previous frame's heights as well
    this.minElev = this.ready ? Math.min(lo, this.minElev) : lo;
    this.maxElev = this.ready ? Math.max(hi, this.maxElev) : hi;
    if (!this.ready) {
      this.ready = true;
      this.syncViewVisibility();
      this.fadeStart = -1; // starts on the next rendered frame
    }
    this.syncSampler();
    this.updateOccluder();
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
    const k = 4;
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
    (lines.material as THREE.ShaderMaterial).uniforms.uOpacity.value = this.riverOpacity;
    this.rivers = lines;
    this.body.add(lines);
  }

  riversVisible = true;
  setRiversVisible(v: boolean, opacity = this.riverOpacity): void {
    this.riversVisible = v;
    this.riverOpacity = opacity;
    this.riverMat.uniforms.uOpacity.value = opacity;
    if (this.rivers) this.rivers.visible = v;
    this.kick();
  }

  /** Installs the active overlays (layers.ts → controller): fills, lines, glyphs, flows and the shader overlays. */
  setOverlays(cfg: OverlayConfig): void {
    this.overlays.setConfig(cfg);
    this.syncClouds();
    this.kick();
  }

  setMode(mode: ModeName): void {
    this.uniforms.uMode.value = BASE_BY_ID[mode].mode;
    this.syncClouds();
    this.kick();
  }

  /** Shows or hides the cloud shell (natural colour only; data modes stay clear). */
  setCloudsVisible(v: boolean): void {
    this.cloudsWanted = v;
    this.syncClouds();
    this.kick();
  }

  private syncClouds(): void {
    const on = this.cloudsWanted && this.uniforms.uMode.value === 0 && this.ready && this.viewMode === 'globe';
    this.clouds.visible = on;
    this.uniforms.uCloudsShown.value = on ? 1 : 0;
  }

  /**
   * The moment of the year to show: `phase` is the fraction of the year since the northern spring
   * equinox, `amount` 1 shows that moment and 0 the annual mean (fast time). Moves the subsolar
   * latitude to tilt·sin(2π·phase) and drives the shader's snow line, leaves and sea ice.
   */
  setSeason(phase: number, amount: number, tiltDeg: number): void {
    const s = this.season;
    if (Math.abs(s.phase - phase) < 1e-4 && Math.abs(s.amt - amount) < 1e-3 && s.tilt === tiltDeg) return;
    s.phase = phase;
    s.amt = amount;
    s.tilt = tiltDeg;
    this.uniforms.uPhase.value = phase;
    this.uniforms.uSeasonAmt.value = amount;
    const b = this.sunBase;
    const baseDecl = Math.asin(b.y);
    const decl = baseDecl + amount * ((tiltDeg * Math.PI) / 180 * Math.sin(2 * Math.PI * phase) - baseDecl);
    const hl = Math.hypot(b.x, b.z);
    (this.uniforms.uSunDir.value as THREE.Vector3).set((b.x / hl) * Math.cos(decl), Math.sin(decl), (b.z / hl) * Math.cos(decl));
    this.dirty = true;
  }

  /** Test hook: light every land point on the night side, as if covered in cities. */
  /** City lights on the night side (the 'cityLights' layer's opacity; 0 hides them). */
  setCityLights(v: number): void {
    this.uniforms.uCityLights.value = v;
    this.kick();
  }

  setLightsTest(v: boolean): void {
    this.uniforms.uLightsTest.value = v ? 1 : 0;
    this.kick();
  }

  setExaggeration(x: number): void {
    this.uniforms.uExag.value = x;
    this.syncSampler();
    this.updateOccluder();
    this.kick();
  }

  setOceansShown(v: boolean): void {
    this.uniforms.uOceans.value = v ? 1 : 0;
    this.syncSampler();
    this.updateOccluder();
    this.kick();
  }

  // ---------------------------------------------------------------- globe / flat map
  get view(): 'globe' | 'flat' {
    return this.viewMode;
  }

  /** Shows or hides the objects of the current view (globe or flat map). */
  private syncViewVisibility(): void {
    const flat = this.viewMode === 'flat';
    const on = this.ready;
    this.terrain.visible = on && !flat;
    this.occluder.visible = !flat;
    this.atmo.visible = !flat;
    this.stars.visible = !flat;
    if (this.flatMesh) this.flatMesh.visible = on && flat;
    this.overlays.setVisible(on);
    for (const m of this.markers) m.mesh.visible = !flat;
    this.beacons.group.visible = !flat;
    this.uniforms.uFlat.value = flat ? 1 : 0;
    this.syncClouds();
    this.updateOccluder();
  }

  /** Switches between the 3D globe and the flat map. With `dissolve`, the old view fades into the new. */
  setViewMode(mode: 'globe' | 'flat', dissolve = true): void {
    if (mode === this.viewMode) return;
    const veil = dissolve && !this.reducedMotion && this.ready ? this.takeVeil() : null;
    this.viewMode = mode;
    if (mode === 'flat') this.ensureFlatMesh();
    this.syncViewVisibility();
    this.kick();
    if (veil) this.fadeVeil(veil);
  }

  /** A copy of the canvas as it is now, laid over it (the cross-dissolve between views). */
  private takeVeil(): HTMLCanvasElement | null {
    const parent = this.canvas.parentElement;
    if (!parent) return null;
    this.renderer.render(this.scene, this.cam.camera);
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    c.getContext('2d')?.drawImage(this.canvas, 0, 0);
    c.className = 'view-veil';
    c.setAttribute('aria-hidden', 'true');
    c.style.cssText = `position:absolute;left:${this.canvas.offsetLeft}px;top:${this.canvas.offsetTop}px;width:${this.canvas.clientWidth}px;height:${this.canvas.clientHeight}px;pointer-events:none;opacity:1;transition:opacity 380ms ease;z-index:1`;
    parent.appendChild(c);
    return c;
  }

  private fadeVeil(c: HTMLCanvasElement): void {
    requestAnimationFrame(() => requestAnimationFrame(() => (c.style.opacity = '0')));
    setTimeout(() => c.remove(), 520);
  }

  setProjection(id: ProjectionId): void {
    this.flatView.setProjection(id);
    this.uniforms.uProjKind.value = PROJECTION_KIND[id];
    this.uniforms.uXmax.value = PROJECTIONS[id].xmax;
    this.kick();
  }

  setFlatLight(on: boolean): void {
    this.uniforms.uFlatLight.value = on ? 1 : 0;
    this.kick();
  }

  /** The window grid the flat terrain is drawn on: about `flatLodPx` pixels per quad. */
  private ensureFlatMesh(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const dpr = this.renderer.getPixelRatio();
    let nx = Math.max(8, Math.ceil((w * dpr) / this.flatLodPx));
    let ny = Math.max(8, Math.ceil((h * dpr) / this.flatLodPx));
    while ((nx + 1) * (ny + 1) > 300000) {
      nx = Math.ceil(nx * 0.9);
      ny = Math.ceil(ny * 0.9);
    }
    const key = `${nx}x${ny}`;
    if (this.flatMesh && this.flatKey === key) return;
    const verts = new Float32Array((nx + 1) * (ny + 1) * 2);
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++) {
        const o = (j * (nx + 1) + i) * 2;
        verts[o] = i / nx;
        verts[o + 1] = j / ny;
      }
    }
    const idx = new Uint32Array(nx * ny * 6);
    let k = 0;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
        idx[k++] = a; idx[k++] = b; idx[k++] = c;
        idx[k++] = b; idx[k++] = d; idx[k++] = c;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('lat', new THREE.BufferAttribute(verts, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    if (!this.flatMat) {
      this.flatMat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: TERRAIN_FLAT_VS,
        fragmentShader: TERRAIN_FS,
        uniforms: this.uniforms,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    }
    if (this.flatMesh) {
      this.flatMesh.geometry.dispose();
      this.flatMesh.geometry = geo;
    } else {
      this.flatMesh = new THREE.Mesh(geo, this.flatMat);
      this.flatMesh.frustumCulled = false;
      this.flatMesh.renderOrder = 0.5;
      this.flatMesh.name = 'flat-terrain';
      this.body.add(this.flatMesh);
    }
    this.flatMesh.visible = this.viewMode === 'flat' && this.ready;
    this.flatKey = key;
    this.flatCells = nx;
  }
  private flatCells = 1;

  /** Window, central meridian and vertex spacing for this frame's flat shader. */
  private syncFlatUniforms(): void {
    const fv = this.flatView;
    const U = this.uniforms;
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    fv.setSize(w, h);
    const win = fv.window();
    (U.uWin.value as THREE.Vector4).set(win[0], win[1], win[2], win[3]);
    U.uLon0.value = fv.lon0;
    const perRad = PROJECTIONS[fv.projection].xmax / Math.PI;
    U.uMapPerRad.value = perRad;
    U.uEps.value = Math.max(1e-6, (fv.scale * (w / this.flatCells)) / perRad);
  }

  setTier(t: GlobeTier): void {
    this.uniforms.uDetail.value = t.detail;
    // cloud shell resolution: each vertex runs the exact cell lookup, so phones get a coarser
    // shell (cloud cover varies at cell scale, and phone worlds have large cells)
    const cloudDetail = t.detail <= 0 ? 20 : t.detail < 1 ? 32 : 48;
    if (cloudDetail !== this.cloudDetail) {
      this.cloudDetail = cloudDetail;
      this.clouds.geometry.dispose();
      this.clouds.geometry = new THREE.IcosahedronGeometry(1, cloudDetail);
    }
    this.uniforms.uCloudShadow.value = t.cloudShadows ? 1 : 0;
    this.uniforms.uFD.value = t.surfaceNormals ? 1 : 0;
    this.lodPx = t.lodPx;
    this.flatLodPx = Math.max(3, t.lodPx);
    this.overlays.particles = t.particles ?? 1800;
    this.dynres.reset(t.targetFps);
    this.resize();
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
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr) * this.dynres.scale;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.uniforms.uPixelRatio.value = dpr;
    this.cam.setSize(w, h);
    this.overlays.setViewport(Math.round(w * dpr), Math.round(h * dpr));
    this.overlays.lineWidthPx = Math.max(2, 1.5 * dpr);
    this.flatView.setSize(w, h);
    if (this.viewMode === 'flat') this.ensureFlatMesh();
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
    // fade the terrain in over the placeholder planet
    if (this.ready && (this.uniforms.uFade.value as number) < 1) {
      if (this.fadeStart < 0) this.fadeStart = t;
      const f = this.reducedMotion ? 1 : Math.min(1, (t - this.fadeStart) / FADE_MS);
      this.uniforms.uFade.value = f * f * (3 - 2 * f);
      this.syncSampler();
      this.updateOccluder();
      this.dirty = true;
    }
    // the automatic spin never runs close to the ground or under a finger
    const spinning = this.viewMode === 'globe' && this.spinEnabled && !this.reducedMotion && t > this.spinHoldUntil && !this.cam.dragging && this.cam.alt > 1.0;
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
    if (this.markers.length > 0) {
      this.animateMarkers(t);
      this.dirty = true;
    }
    if (this.beacons.count > 0 && this.viewMode === 'globe') {
      this.beacons.animate(t / 1000, this.glyphPx() / this.renderer.getPixelRatio(), this.reducedMotion);
      if (!this.reducedMotion) this.dirty = true;
    }
    this.onBeforeRender?.(dt);
    const moving = this.cam.isMoving();
    // the ground under a still cursor changes: whatever a hover tooltip said is stale
    if ((moving || spinning) && this.onMove) this.onMove();
    this.cam.update(dt);
    const alt = this.cam.alt;
    const hd = this.cam.heading, tl = this.cam.tilt;
    if (this.onView && !(Math.abs(hd - this.viewSent.h) < 0.005 && Math.abs(tl - this.viewSent.t) < 0.005)) {
      this.viewSent = { h: hd, t: tl };
      this.onView(hd, tl);
    }
    let fade = alt >= 2 ? 0 : alt <= 1 ? 1 : (2 - alt) * (2 - alt) * (1 + 2 * (alt - 1));
    if (this.viewMode === 'flat') {
      const z = Math.min(1, Math.max(0, (this.flatView.zoom - 1.6) / 2.2));
      fade = z * z * (3 - 2 * z);
    }
    this.uniforms.uRiverFade.value = fade;
    if (this.rivers) this.rivers.visible = this.riversVisible && fade > 0.01;
    if (this.overlays.animating && this.ready) this.dirty = true;
    if (!this.dirty && !moving) {
      this.recordStats(t, 0, false);
      return;
    }
    if (!this.reducedMotion) this.time += dt;
    this.uniforms.uTime.value = this.time;
    // the sun in the planet frame (cloud shadows) and the cloud layer's height: ~4 km up, scaled
    // with the exaggeration like the terrain, never below the 1.006 the shell started at
    this.body.updateWorldMatrix(true, false);
    const qInv = this.body.getWorldQuaternion(new THREE.Quaternion()).invert();
    (this.uniforms.uSunLocal.value as THREE.Vector3).copy(this.uniforms.uSunDir.value as THREE.Vector3).applyQuaternion(qInv);
    const cr = 1 + Math.max(0.006, ((this.uniforms.uFade.value as number) * (this.uniforms.uExag.value as number) * 4000) / (this.uniforms.uRadiusM.value as number));
    this.uniforms.uCloudR.value = cr;
    this.overlays.update(dt, this.flowView());
    if (this.viewMode === 'flat') this.syncFlatUniforms();
    this.uniforms.uGlyphPx.value = this.glyphPx();
    const t0 = performance.now();
    this.selectLod();
    this.renderer.render(this.scene, this.cam.camera);
    const renderMs = performance.now() - t0;
    this.afterRender?.(this.renderer);
    this.dirty = spinning || (this.overlays.animating && this.ready); // keep animating while spinning or flowing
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
          if (this.dynamicResolution && this.dynres.sample(t, s.frameMs)) this.resize();
        }
      }
      this.lastRendered = t;
      s.renderMs = s.renderMs * 0.9 + renderMs * 0.1;
      s.drawCalls = this.renderer.info.render.calls;
      s.triangles = this.renderer.info.render.triangles;
    } else {
      this.lastRendered = 0;
      this.dynres.idle();
    }
    s.pixelRatio = this.renderer.getPixelRatio();
    if (t - this.statsAt > 500) {
      this.statsAt = t;
      s.worstFrameMs = this.worstWindow.length ? Math.max(...this.worstWindow) : 0;
      s.fps = 1000 / s.frameMs;
      this.onStats?.({ ...s });
    }
  }

  private flowCam = new THREE.Vector3();
  private flowView(): FlowView {
    const fv = this.flatView;
    const flat = this.viewMode === 'flat';
    const r = Math.max(1.0001, this.cam.camera.position.length());
    this.flowCam.copy(this.cam.camera.position);
    this.body.worldToLocal(this.flowCam);
    this.flowCam.normalize();
    return { flat, camDir: this.flowCam, capAngle: Math.acos(1 / r), win: fv.window(), lon0: fv.lon0, projection: fv.projection };
  }

  private tmpM = new THREE.Matrix4();
  private tmpM2 = new THREE.Matrix4();
  private tmpCam = new THREE.Vector3();
  /** Drawing-buffer pixels per radian of arc on the ground at the view centre (glyph sizing). */
  private glyphPx(): number {
    const sz = this.renderer.getDrawingBufferSize(this.tmpV2);
    if (this.viewMode === 'flat') {
      const win = this.flatView.window();
      return (sz.x / Math.max(1e-6, win[2])) * (PROJECTIONS[this.flatView.projection].xmax / Math.PI);
    }
    const cam = this.cam.camera;
    const dist = Math.max(1e-4, cam.position.length() - 1);
    return sz.y / (2 * Math.tan((cam.fov * Math.PI) / 360) * dist);
  }

  /** Chooses the terrain nodes for this frame (cdlod.ts) and uploads them as instances. */
  private selectLod(): void {
    if (!this.terrain.visible) return;
    const cam = this.cam.camera;
    cam.updateMatrixWorld();
    this.body.updateWorldMatrix(true, false);
    const camLocal = this.tmpCam.copy(cam.position);
    this.body.worldToLocal(camLocal);
    (this.uniforms.uCamLocal.value as THREE.Vector3).copy(camLocal);
    const vp = this.tmpM.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const H = this.renderer.getDrawingBufferSize(this.tmpV2).y;
    // split distance factor: a patch triangle edge spans about lodPx pixels
    const k = Math.max(MIN_K, H / 2 / (Math.tan((cam.fov * Math.PI) / 360) * this.lodPx * this.renderer.getPixelRatio() * PATCH_N));
    const sm = this.sampler;
    const margin = sm ? sm.maxRadius(this.maxElev) - 1 : 0.02;
    const n = this.lod.selectFitted(camLocal, this.tmpM2.copy(this.body.matrixWorld), vp, { k, maxLevel: this.maxLevel, heightMargin: margin + 0.004 });
    // the geomorph must use the factor the nodes were chosen with
    this.uniforms.uLodK.value = this.lod.kUsed;
    this.terrainGeo.instanceCount = n;
    this.instA.clearUpdateRanges();
    this.instB.clearUpdateRanges();
    this.instA.addUpdateRange(0, n * 4);
    this.instB.addUpdateRange(0, n * 4);
    this.instA.needsUpdate = true;
    this.instB.needsUpdate = true;
    this.stats.patches = n;
  }
  private tmpV2 = new THREE.Vector2();

  /** Ray (planet-fixed frame) through a canvas-relative pixel. */
  private localRay(x: number, y: number): { o: THREE.Vector3; d: THREE.Vector3 } {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.cam.ndc(x, y), this.cam.camera);
    this.body.updateWorldMatrix(true, false);
    const inv = this.tmpM.copy(this.body.matrixWorld).invert();
    const o = ray.ray.origin.clone().applyMatrix4(inv);
    const d = ray.ray.direction.clone().transformDirection(inv);
    return { o, d };
  }

  /** Where a canvas-relative pixel's ray meets the displayed surface (planet-fixed), or null. */
  private surfaceHit(x: number, y: number): THREE.Vector3 | null {
    const sm = this.sampler;
    const { o, d } = this.localRay(x, y);
    if (!sm || !this.terrain.visible) {
      const hit = new THREE.Ray(o, d).intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), new THREE.Vector3());
      return hit;
    }
    const t = sm.intersect(o.x, o.y, o.z, d.x, d.y, d.z, sm.maxRadius(this.maxElev) + 1e-6);
    return t < 0 ? null : o.addScaledVector(d, t);
  }

  /** Radius of the displayed ground under a canvas-relative pixel (1 when the ray misses). */
  groundRadiusAt(x: number, y: number): number {
    const p = this.surfaceHit(x, y);
    return p ? p.length() : 1;
  }

  /** Cell under a canvas-relative CSS pixel, or null when the ray misses the planet. */
  pick(x: number, y: number): PickResult | null {
    if (!this.grid) return null;
    if (this.viewMode === 'flat') {
      const q = this.flatView.pick(x, y);
      if (!q) return null;
      const c = Math.cos(q.lat);
      const local = new THREE.Vector3(c * Math.cos(q.lon), c * Math.sin(q.lon), Math.sin(q.lat));
      const sm = this.sampler;
      const cell = sm && this.ready && sm.texA
        ? sm.pickCell(local.x, local.y, local.z, (this.uniforms.uOceansExist.value as number) > 0.5 && (this.uniforms.uOceans.value as number) > 0.5)
        : locate(this.grid as Grid, local.x, local.y, local.z, this.lastPick);
      this.lastPick = cell;
      return { cell, local, world: local.clone() };
    }
    const p = this.surfaceHit(x, y);
    if (!p) return null;
    const local = p.clone().normalize();
    const world = this.toWorld(local);
    const sm = this.sampler;
    const cell = sm && this.terrain.visible && sm.texA
      ? sm.pickCell(local.x, local.y, local.z, (this.uniforms.uOceansExist.value as number) > 0.5 && (this.uniforms.uOceans.value as number) > 0.5)
      : locate(this.grid as Grid, local.x, local.y, local.z, this.lastPick);
    this.lastPick = cell;
    return { cell, local, world };
  }

  /**
   * Marks a disaster at a cell: a ring on the ground that grows and fades over `lifeMs`. `size`
   * is its final radius in planet radii. At most 24 are shown; the oldest goes first.
   */
  addMarker(cell: number, color: number, size: number, lifeMs = 6000): void {
    const d = this.cellDirection(cell);
    if (d) this.addMarkerAt(d, color, size, lifeMs);
  }

  /** As addMarker, at a planet-frame direction (a species' last home, for extinction cues). */
  addMarkerAt(dir: THREE.Vector3, color: number, size: number, lifeMs = 6000): void {
    const d = dir.clone().normalize();
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(this.markerGeo, mat);
    mesh.renderOrder = 3;
    mesh.frustumCulled = false;
    mesh.visible = this.viewMode === 'globe';
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
    this.body.add(mesh);
    this.markers.push({ mesh, born: performance.now(), life: this.reducedMotion ? lifeMs / 2 : lifeMs, size, dir: d });
    while (this.markers.length > 24) this.dropMarker(0);
    this.kick();
  }

  /** Shows the followed species (sapient life and the selection) with their migration trails. */
  setBeacons(list: LifeBeacon[]): void {
    const sm = this.sampler;
    this.beacons.set(list, (d) => (sm ? sm.radius(d.x, d.y, d.z) : 1));
    this.kick();
  }

  /**
   * Canvas-relative CSS pixels of the beacons that can be seen now (front of the globe, or on the
   * flat map's window), for HTML labels. Also the screen point of any planet-frame direction.
   */
  screenPoint(dir: THREE.Vector3): { x: number; y: number } | null {
    if (this.viewMode === 'flat') {
      const p = this.flatView.toScreen(Math.atan2(dir.y, dir.x), Math.asin(Math.max(-1, Math.min(1, dir.z / (dir.length() || 1)))));
      return p ? { x: p[0], y: p[1] } : null;
    }
    const sm = this.sampler;
    const r = (sm ? sm.radius(dir.x, dir.y, dir.z) : 1) + 0.004;
    const w = this.toWorld(dir.clone().normalize().multiplyScalar(r));
    const q = this.cam.project(w);
    if (!q.front) return null;
    // hidden behind the limb: the camera must see the point over the horizon
    const toCam = this.cam.camera.position.clone().sub(w);
    if (toCam.dot(w) < 0.02 * toCam.length()) return null;
    return { x: q.x, y: q.y };
  }

  beaconLabels(): { id: number; name: string; sapient: boolean; x: number; y: number }[] {
    const out: { id: number; name: string; sapient: boolean; x: number; y: number }[] = [];
    if (!this.ready) return out;
    for (const b of this.beacons.list()) {
      const p = this.screenPoint(b.dir);
      if (p) out.push({ id: b.id, name: b.name, sapient: b.sapient, x: p.x, y: p.y });
    }
    return out;
  }

  /** Disaster markers on screen (tests and the inspector). */
  get markerCount(): number {
    return this.markers.length;
  }

  private dropMarker(i: number): void {
    const m = this.markers[i];
    this.body.remove(m.mesh);
    (m.mesh.material as THREE.Material).dispose();
    this.markers.splice(i, 1);
  }

  private animateMarkers(t: number): void {
    for (let i = this.markers.length - 1; i >= 0; i--) {
      const m = this.markers[i];
      const u = (t - m.born) / m.life;
      if (u >= 1) {
        this.dropMarker(i);
        continue;
      }
      // grows quickly, then holds and fades; reduced motion: no growth, just a fade
      const grow = this.reducedMotion ? 1 : 1 - (1 - Math.min(1, u * 3)) ** 3;
      const s = m.size * (0.25 + 0.75 * grow);
      const r = (this.sampler ? this.sampler.radius(m.dir.x, m.dir.y, m.dir.z) : 1) + 0.002;
      m.mesh.position.copy(m.dir).multiplyScalar(r);
      m.mesh.scale.setScalar(s);
      (m.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * Math.min(1, u * 8) * (1 - u) ** 1.5;
    }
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
    return this.meshInfo ? `${this.meshInfo.f}` : '';
  }

  get isReady(): boolean {
    return this.ready && (this.uniforms.uFade.value as number) >= 1;
  }

  dispose(): void {
    this.stop();
    this.renderer.dispose();
  }
}
