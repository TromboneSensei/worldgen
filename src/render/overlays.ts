// Overlay layers on the globe and the flat map (DESIGN.md §5.5): composited fill textures, line
// sets, glyph sets and the animated particle flows. The Globe owns one OverlayRenderer; the layer
// registry (layers.ts) says which overlays exist, the sim worker (worker/layerdata.ts) makes their
// data, and this file draws it. Nothing here touches the simulation.

import * as THREE from 'three';
import { locate, type Grid } from '../sim/grid.ts';
import { TEX_WIDTH, texHeight, type GlyphSet, type LayerPayload, type LineSet } from '../worker/protocol.ts';
import { GLYPH_FS, GLYPH_VS, LINE_FS, LINE_VS } from './shaders.ts';
import { PROJECTIONS, unproject, type ProjectionId } from './projection.ts';

type Uniforms = Record<string, THREE.IUniform>;
export interface ActiveEntry {
  id: string;
  opacity: number;
  crisp?: boolean;
}
export interface OverlayConfig {
  fills: ActiveEntry[];
  lines: ActiveEntry[];
  glyphs: ActiveEntry[];
  flows: ActiveEntry[];
  /** Shader overlays: ice opacity and contour opacity (0 = off). */
  ice: number;
  contours: number;
}
export const EMPTY_CONFIG: OverlayConfig = { fills: [], lines: [], glyphs: [], flows: [], ice: 0, contours: 0 };

/** What the flows need from the globe each frame. */
export interface FlowView {
  flat: boolean;
  /** Camera direction in the planet frame and the half-angle of the visible cap (radians). */
  camDir: THREE.Vector3;
  capAngle: number;
  /** Flat map window and projection, for spawning inside the view. */
  win: [number, number, number, number];
  lon0: number;
  projection: ProjectionId;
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

function rgbaTex(data: Uint8Array, count: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, TEX_WIDTH, texHeight(count), THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------ particle flows
const TRAIL = 16; // points per trail
const SAMPLE_S = 1 / 24; // seconds between trail points

interface FlowSpec {
  id: string;
  /** Visual speed (radians of arc per second) at the typical field speed `typical`; it grows with the square root of the speed so slow water still moves visibly. */
  rate: number;
  typical: number;
  maxRate: number;
  color: [number, number, number];
  /** Speed (m/s) at which a trail is at full brightness. */
  refSpeed: number;
  /** Below this the particle is respawned (calm air, land). */
  minSpeed: number;
  life: [number, number];
}
const FLOW_SPECS: Record<string, FlowSpec> = {
  wind: { id: 'wind', rate: 0.1, typical: 8, maxRate: 0.28, color: [0.88, 0.96, 1.0], refSpeed: 14, minSpeed: 0.3, life: [2.5, 6] },
  currents: { id: 'currents', rate: 0.09, typical: 0.35, maxRate: 0.25, color: [0.42, 0.9, 1.0], refSpeed: 0.7, minSpeed: 0.015, life: [3, 8] },
};

class Flow {
  readonly spec: FlowSpec;
  readonly count: number;
  /** Trail points per particle: positions 3·TRAIL. */
  private hist: Float32Array;
  private head: Int32Array; // index of the newest point
  private age: Float32Array;
  private ttl: Float32Array;
  private cell: Int32Array;
  private carry = 0;
  private rand: () => number;
  /** Per-cell (east, north) field and its stride (4 for the sim's extra texture, 2 for currents). */
  field: Float32Array | null = null;
  stride = 2;
  offset = 0;
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private inst: THREE.InstancedInterleavedBuffer;
  private data: Float32Array; // pa(3) pb(3) col(4) per segment
  private segs: number;
  private placed = false;
  opacity = 0.85;

  constructor(spec: FlowSpec, count: number, base: THREE.BufferGeometry, mat: THREE.ShaderMaterial, seed: number) {
    this.spec = spec;
    this.count = count;
    this.rand = mulberry32(seed);
    this.hist = new Float32Array(count * TRAIL * 3);
    this.head = new Int32Array(count);
    this.age = new Float32Array(count);
    this.ttl = new Float32Array(count);
    this.cell = new Int32Array(count).fill(-1);
    this.segs = count * (TRAIL - 1);
    this.data = new Float32Array(this.segs * 10);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute('corner', base.getAttribute('corner'));
    this.inst = new THREE.InstancedInterleavedBuffer(this.data, 10, 1);
    this.inst.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('pa', new THREE.InterleavedBufferAttribute(this.inst, 3, 0));
    this.geo.setAttribute('pb', new THREE.InterleavedBufferAttribute(this.inst, 3, 3));
    this.geo.setAttribute('pcol', new THREE.InterleavedBufferAttribute(this.inst, 4, 6));
    this.geo.instanceCount = this.segs;
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1.3;
    this.mesh.name = `flow-${spec.id}`;
  }

  dispose(): void {
    this.geo.dispose();
  }

  /** Speed vector (east, north; m/s) of the field at a cell. */
  private vel(c: number, out: number[]): void {
    const f = this.field;
    if (!f || c < 0) {
      out[0] = out[1] = 0;
      return;
    }
    out[0] = f[c * this.stride + this.offset];
    out[1] = f[c * this.stride + this.offset + 1];
  }

  private spawn(i: number, grid: Grid, view: FlowView, first: boolean): void {
    const r = this.rand;
    const tmp = [0, 0];
    for (let attempt = 0; attempt < 8; attempt++) {
      let x: number, y: number, z: number;
      if (view.flat) {
        const [x0, y0, w, h] = view.win;
        const q = unproject(view.projection, x0 + r() * w, y0 + r() * h);
        if (!q) continue;
        const lon = q[0] + view.lon0, lat = q[1];
        x = Math.cos(lat) * Math.cos(lon);
        y = Math.cos(lat) * Math.sin(lon);
        z = Math.sin(lat);
      } else if (view.capAngle < 1.4) {
        // inside the visible cap: a random point at a random angle from the camera direction
        const cosT = 1 - r() * (1 - Math.cos(view.capAngle));
        const sinT = Math.sqrt(1 - cosT * cosT);
        const ph = r() * 2 * Math.PI;
        const c = view.camDir;
        // two vectors orthogonal to the camera direction
        let ax = 0, ay = 0, az = 1;
        if (Math.abs(c.z) > 0.9) { ax = 1; az = 0; }
        let ux = ay * c.z - az * c.y, uy = az * c.x - ax * c.z, uz = ax * c.y - ay * c.x;
        const ul = Math.hypot(ux, uy, uz) || 1;
        ux /= ul; uy /= ul; uz /= ul;
        const vx = c.y * uz - c.z * uy, vy = c.z * ux - c.x * uz, vz = c.x * uy - c.y * ux;
        x = c.x * cosT + sinT * (Math.cos(ph) * ux + Math.sin(ph) * vx);
        y = c.y * cosT + sinT * (Math.cos(ph) * uy + Math.sin(ph) * vy);
        z = c.z * cosT + sinT * (Math.cos(ph) * uz + Math.sin(ph) * vz);
      } else {
        z = r() * 2 - 1;
        const a = r() * 2 * Math.PI;
        const s = Math.sqrt(1 - z * z);
        x = s * Math.cos(a);
        y = s * Math.sin(a);
      }
      const l = Math.hypot(x, y, z) || 1;
      x /= l; y /= l; z /= l;
      const c = locate(grid, x, y, z, this.cell[i]);
      this.vel(c, tmp);
      if (Math.hypot(tmp[0], tmp[1]) < this.spec.minSpeed && attempt < 7) continue;
      this.cell[i] = c;
      for (let k = 0; k < TRAIL; k++) {
        const o = (i * TRAIL + k) * 3;
        this.hist[o] = x; this.hist[o + 1] = y; this.hist[o + 2] = z;
      }
      this.head[i] = 0;
      this.age[i] = 0;
      const [lo, hi] = this.spec.life;
      this.ttl[i] = lo + r() * (hi - lo);
      if (first) this.age[i] = r() * this.ttl[i];
      return;
    }
  }

  /** Moves every particle by `dt` seconds and rebuilds the trail segments. */
  update(dt: number, grid: Grid, view: FlowView, animate: boolean): void {
    if (!this.field) return;
    if (!this.placed) {
      for (let i = 0; i < this.count; i++) this.spawn(i, grid, view, true);
      this.placed = true;
      // prewarm the trails so the first frame already shows streaks
      for (let k = 0; k < TRAIL * 2; k++) this.advance(SAMPLE_S, grid, view, true);
    } else if (animate) {
      this.carry += dt;
      let steps = 0;
      while (this.carry >= SAMPLE_S && steps < 3) {
        this.carry -= SAMPLE_S;
        steps++;
        this.advance(SAMPLE_S, grid, view, true);
      }
      if (this.carry > 3 * SAMPLE_S) this.carry = 0;
    }
    this.fill(view);
  }

  private advance(dt: number, grid: Grid, view: FlowView, respawn: boolean): void {
    const v = [0, 0];
    const { rate: rate0, typical, maxRate } = this.spec;
    for (let i = 0; i < this.count; i++) {
      const h = this.head[i];
      const o = (i * TRAIL + h) * 3;
      let x = this.hist[o], y = this.hist[o + 1], z = this.hist[o + 2];
      this.age[i] += dt;
      const c = locate(grid, x, y, z, this.cell[i]);
      this.cell[i] = c;
      this.vel(c, v);
      const sp = Math.hypot(v[0], v[1]);
      if (respawn && (this.age[i] > this.ttl[i] || sp < this.spec.minSpeed)) {
        this.spawn(i, grid, view, false);
        continue;
      }
      // east and north at the point
      let ex = -y, ey = x, ez = 0;
      const el = Math.hypot(ex, ey) || 1;
      ex /= el; ey /= el;
      const nx = -z * ey, ny = z * ex, nz = x * ey - y * ex;
      let rate = rate0 * Math.sqrt(sp / typical);
      if (rate > maxRate) rate = maxRate;
      const k = sp > 0 ? (rate * dt) / sp : 0;
      x += (v[0] * ex + v[1] * nx) * k;
      y += (v[0] * ey + v[1] * ny) * k;
      z += (v[0] * ez + v[1] * nz) * k;
      const l = Math.hypot(x, y, z) || 1;
      const nh = (h + 1) % TRAIL;
      const p = (i * TRAIL + nh) * 3;
      this.hist[p] = x / l; this.hist[p + 1] = y / l; this.hist[p + 2] = z / l;
      this.head[i] = nh;
    }
  }

  private fill(view: FlowView): void {
    const d = this.data;
    const { color, refSpeed } = this.spec;
    const tmp = [0, 0];
    let o = 0;
    for (let i = 0; i < this.count; i++) {
      const h = this.head[i];
      const ageK = this.age[i];
      const life = this.ttl[i];
      // fade in over the first 0.5 s and out over the last 0.8 s
      const fade = Math.min(1, ageK / 0.5) * Math.min(1, Math.max(0, (life - ageK) / 0.8));
      this.vel(this.cell[i], tmp);
      const br = Math.min(1, 0.45 + 0.55 * Math.sqrt(Math.hypot(tmp[0], tmp[1]) / refSpeed));
      for (let s = 0; s < TRAIL - 1; s++) {
        const a = ((h - s + TRAIL) % TRAIL), b = ((h - s - 1 + TRAIL) % TRAIL);
        const pa = (i * TRAIL + a) * 3, pb = (i * TRAIL + b) * 3;
        d[o] = this.hist[pa]; d[o + 1] = this.hist[pa + 1]; d[o + 2] = this.hist[pa + 2];
        d[o + 3] = this.hist[pb]; d[o + 4] = this.hist[pb + 1]; d[o + 5] = this.hist[pb + 2];
        d[o + 6] = color[0]; d[o + 7] = color[1]; d[o + 8] = color[2];
        d[o + 9] = (1 - s / (TRAIL - 1)) * fade * br;
        o += 10;
      }
    }
    this.inst.needsUpdate = true;
    void view;
  }
}

// ------------------------------------------------------------------ renderer
function quadGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  // (end, side) for the four corners of a segment quad
  g.setAttribute('corner', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, 1, -1, 1, 1]), 2));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 2, 1, 3]), 1));
  return g;
}

/** Outline shapes in glyph units (x along the tangent, y across). Triangle lists. */
const SHAPES: Record<string, number[]> = {
  arrow: [
    -0.5, -0.06, 0.2, -0.06, 0.2, 0.06,
    -0.5, -0.06, 0.2, 0.06, -0.5, 0.06,
    0.12, -0.26, 0.5, 0, 0.12, 0.26,
  ],
  triangle: [0.6, 0, -0.4, 0.5, -0.4, -0.5],
  // crossed swords, roughly: an X of two bars (battles)
  cross: [
    -0.5, -0.38, -0.38, -0.5, 0.5, 0.38, -0.5, -0.38, 0.5, 0.38, 0.38, 0.5,
    -0.5, 0.38, 0.38, -0.5, 0.5, -0.38, -0.5, 0.38, 0.5, -0.38, -0.38, 0.5,
  ],
  // an octagon of radius 0.5: population hubs and forest canopies
  dot: (() => {
    const v: number[] = [];
    for (let i = 0; i < 8; i++) {
      const a0 = (i / 8) * 2 * Math.PI, a1 = ((i + 1) / 8) * 2 * Math.PI;
      v.push(0, 0, 0.5 * Math.cos(a0), 0.5 * Math.sin(a0), 0.5 * Math.cos(a1), 0.5 * Math.sin(a1));
    }
    return v;
  })(),
};
/** Line layers drawn as moving dashes (the distance along each route rides in the colour array). */
const DASHED = new Set(['tradeRoutes']);
/** Glyph shape of each glyph layer (arrows unless named here). */
const SHAPE_OF: Record<string, string> = { volcanoes: 'triangle', lifeMarks: 'dot', settlements: 'dot', battles: 'cross' };
/** Smallest drawn size of each layer's markers, in multiples of the line width (0: true size). */
const MIN_PX: Record<string, number> = { lifeMarks: 1.6, settlements: 2.2, battles: 3 };

interface GlyphMesh {
  main: THREE.Mesh;
  halo: THREE.Mesh;
  geo: THREE.InstancedBufferGeometry;
}

export class OverlayRenderer {
  private body: THREE.Group;
  private uniforms: Uniforms;
  private cfg: OverlayConfig = EMPTY_CONFIG;
  private fillData = new Map<string, Uint8Array>();
  private lineData = new Map<string, LineSet>();
  private glyphData = new Map<string, GlyphSet>();
  private cells = 0;
  private texS: THREE.DataTexture | null = null;
  private texC: THREE.DataTexture | null = null;
  private dummy: THREE.DataTexture;
  private lineMeshes = new Map<string, THREE.Mesh>();
  private lineMats = new Map<string, THREE.ShaderMaterial>();
  private glyphMeshes = new Map<string, GlyphMesh>();
  private quad = quadGeometry();
  private flows = new Map<string, Flow>();
  private flowMat: THREE.ShaderMaterial;
  private currents: Float32Array | null = null;
  private extra: Float32Array | null = null;
  grid: Grid | null = null;
  particles = 1800;
  reducedMotion = false;
  /** Pixel width of overlay lines (set from the device pixel ratio). */
  lineWidthPx = 2;
  private lineGen = new Map<string, LineSet>();
  private dashTime = 0;
  private glyphGen = new Map<string, GlyphSet>();

  constructor(body: THREE.Group, uniforms: Uniforms) {
    this.body = body;
    this.uniforms = uniforms;
    this.dummy = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.dummy.minFilter = this.dummy.magFilter = THREE.NearestFilter;
    this.dummy.generateMipmaps = false;
    this.dummy.needsUpdate = true;
    uniforms.texOvS = { value: this.dummy };
    uniforms.texOvC = { value: this.dummy };
    uniforms.uOv = { value: 0 };
    uniforms.uShaderOv = { value: 0 };
    uniforms.uOvIce = { value: 0.85 };
    uniforms.uOvContour = { value: 0.7 };
    uniforms.uViewport = { value: new THREE.Vector2(1, 1) };
    this.flowMat = this.lineMaterial(0.85, 1.6);
  }

  private lineMaterial(opacity: number, width: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: LINE_VS,
      fragmentShader: LINE_FS,
      uniforms: { ...this.uniforms, uOpacity: { value: opacity }, uWidth: { value: width }, uLift: { value: 0.0009 }, uDimNight: { value: 1 }, uDash: { value: 0 }, uDashTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
    });
  }

  /** True while something moves on its own (the globe keeps rendering). */
  get animating(): boolean {
    if (this.reducedMotion) return false;
    if (this.flows.size > 0 && this.cfg.flows.length > 0) return true;
    for (const id of DASHED) if (this.lineMeshes.has(id)) return true;
    return false;
  }

  setConfig(cfg: OverlayConfig): void {
    this.cfg = cfg;
    const U = this.uniforms;
    U.uShaderOv.value = (cfg.ice > 0 ? 1 : 0) | (cfg.contours > 0 ? 2 : 0);
    U.uOvIce.value = cfg.ice;
    U.uOvContour.value = cfg.contours;
    this.composite();
    this.syncLines();
    this.syncGlyphs();
    this.syncFlows();
  }

  /** New layer data from a frame (parts missing from the payload keep what they had). */
  setData(p: LayerPayload | undefined, cells: number, extra: Float32Array | null): void {
    this.cells = cells;
    this.extra = extra;
    if (p) {
      for (const [id, a] of Object.entries(p.fills)) this.fillData.set(id, a);
      for (const [id, l] of Object.entries(p.lines)) this.lineData.set(id, l);
      for (const [id, g] of Object.entries(p.glyphs)) this.glyphData.set(id, g);
      if (p.currents !== undefined) this.currents = p.currents;
    }
    this.composite();
    this.syncLines();
    this.syncGlyphs();
    this.syncFlows();
  }

  /** Forgets all data (a new world). */
  clear(): void {
    this.fillData.clear();
    this.lineData.clear();
    this.glyphData.clear();
    this.currents = null;
    this.cells = 0;
    this.texS?.dispose();
    this.texC?.dispose();
    this.texS = this.texC = null;
    this.uniforms.texOvS.value = this.dummy;
    this.uniforms.texOvC.value = this.dummy;
    this.uniforms.uOv.value = 0;
    for (const f of this.flows.values()) (this.body.remove(f.mesh), f.dispose());
    this.flows.clear();
    this.syncLines();
    this.syncGlyphs();
  }

  // ---------------------------------------------------------------- fills
  /** Composites the active fill layers into the two premultiplied textures. */
  composite(): void {
    const N = this.cells;
    const U = this.uniforms;
    const live = this.cfg.fills.filter((f) => this.fillData.has(f.id));
    if (N === 0 || live.length === 0) {
      U.uOv.value = 0;
      return;
    }
    const size = TEX_WIDTH * texHeight(N) * 4;
    const smooth = live.filter((f) => !f.crisp), crisp = live.filter((f) => f.crisp);
    const build = (layers: ActiveEntry[], old: THREE.DataTexture | null): THREE.DataTexture | null => {
      if (layers.length === 0) return null;
      const out = old && (old.image.data as Uint8Array).length === size ? (old.image.data as Uint8Array) : new Uint8Array(size);
      const srcs = layers.map((l) => ({ a: this.fillData.get(l.id)!, op: l.opacity }));
      for (let c = 0; c < N; c++) {
        const o = c * 4;
        let r = 0, g = 0, b = 0, a = 0;
        for (const s of srcs) {
          const la = (s.a[o + 3] / 255) * s.op;
          if (la <= 0) continue;
          const k = 1 - la;
          r = (s.a[o] / 255) * la + r * k;
          g = (s.a[o + 1] / 255) * la + g * k;
          b = (s.a[o + 2] / 255) * la + b * k;
          a = la + a * k;
        }
        out[o] = Math.round(r * 255);
        out[o + 1] = Math.round(g * 255);
        out[o + 2] = Math.round(b * 255);
        out[o + 3] = Math.round(a * 255);
      }
      if (old && old.image.data === out) {
        old.needsUpdate = true;
        return old;
      }
      old?.dispose();
      return rgbaTex(out, N);
    };
    this.texS = build(smooth, this.texS);
    this.texC = build(crisp, this.texC);
    if (smooth.length === 0) {
      this.texS?.dispose();
      this.texS = null;
    }
    if (crisp.length === 0) {
      this.texC?.dispose();
      this.texC = null;
    }
    U.texOvS.value = this.texS ?? this.dummy;
    U.texOvC.value = this.texC ?? this.dummy;
    U.uOv.value = 1;
  }

  // ---------------------------------------------------------------- lines
  private syncLines(): void {
    const want = new Map(this.cfg.lines.filter((l) => this.lineData.has(l.id)).map((l) => [l.id, l]));
    for (const [id, mesh] of this.lineMeshes) {
      if (!want.has(id)) {
        this.body.remove(mesh);
        mesh.geometry.dispose();
        this.lineMeshes.delete(id);
        this.lineGen.delete(id);
      }
    }
    for (const [id, cfg] of want) {
      const set = this.lineData.get(id)!;
      let mesh = this.lineMeshes.get(id);
      if (mesh && this.lineGen.get(id) !== set) {
        this.body.remove(mesh);
        mesh.geometry.dispose();
        this.lineMeshes.delete(id);
        mesh = undefined;
      }
      if (!mesh) {
        const segs = set.pos.length / 6;
        const geo = new THREE.InstancedBufferGeometry();
        geo.index = this.quad.index;
        geo.setAttribute('corner', this.quad.getAttribute('corner'));
        const pos = new THREE.InstancedInterleavedBuffer(set.pos, 6, 1);
        geo.setAttribute('pa', new THREE.InterleavedBufferAttribute(pos, 3, 0));
        geo.setAttribute('pb', new THREE.InterleavedBufferAttribute(pos, 3, 3));
        // the colour of a segment is its first vertex's: stride 8 in the vertex-pair colour array
        const col = new THREE.InstancedInterleavedBuffer(set.col, 8, 1);
        geo.setAttribute('pcol', new THREE.InterleavedBufferAttribute(col, 4, 0));
        // dashed layers keep the distance along the route in the second vertex's colour slot
        geo.setAttribute('pdash', new THREE.InterleavedBufferAttribute(col, 4, 4));
        geo.instanceCount = segs;
        geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
        let mat = this.lineMats.get(id);
        if (!mat) {
          mat = this.lineMaterial(cfg.opacity, this.lineWidthPx);
          this.lineMats.set(id, mat);
        }
        mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = 1.2;
        mesh.name = `line-${id}`;
        this.body.add(mesh);
        this.lineMeshes.set(id, mesh);
        this.lineGen.set(id, set);
      }
      const m = this.lineMats.get(id)!;
      m.uniforms.uOpacity.value = cfg.opacity;
      m.uniforms.uWidth.value = this.lineWidthPx * (DASHED.has(id) ? 1.25 : 1);
      m.uniforms.uDash.value = DASHED.has(id) && !this.reducedMotion ? 1 : 0;
    }
  }

  // ---------------------------------------------------------------- glyphs
  private syncGlyphs(): void {
    const want = new Map(this.cfg.glyphs.filter((l) => this.glyphData.has(l.id)).map((l) => [l.id, l]));
    for (const [id, gm] of this.glyphMeshes) {
      if (!want.has(id)) {
        this.body.remove(gm.main, gm.halo);
        gm.geo.dispose();
        (gm.main.material as THREE.Material).dispose();
        (gm.halo.material as THREE.Material).dispose();
        this.glyphMeshes.delete(id);
        this.glyphGen.delete(id);
      }
    }
    for (const [id, cfg] of want) {
      const set = this.glyphData.get(id)!;
      let gm = this.glyphMeshes.get(id);
      if (gm && this.glyphGen.get(id) !== set) {
        this.body.remove(gm.main, gm.halo);
        gm.geo.dispose();
        (gm.main.material as THREE.Material).dispose();
        (gm.halo.material as THREE.Material).dispose();
        this.glyphMeshes.delete(id);
        gm = undefined;
      }
      if (!gm) {
        const shape = new Float32Array(SHAPES[SHAPE_OF[id] ?? 'arrow']);
        const geo = new THREE.InstancedBufferGeometry();
        geo.setAttribute('shape', new THREE.BufferAttribute(shape, 2));
        geo.setAttribute('gPos', new THREE.InstancedBufferAttribute(set.pos, 3));
        geo.setAttribute('gTan', new THREE.InstancedBufferAttribute(set.tan, 3));
        geo.setAttribute('gSize', new THREE.InstancedBufferAttribute(set.size, 1));
        geo.setAttribute('gCol', new THREE.InstancedBufferAttribute(set.col, 4));
        geo.setDrawRange(0, shape.length / 2);
        geo.instanceCount = set.size.length;
        geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
        const mk = (halo: boolean): THREE.Mesh => {
          const mat = new THREE.ShaderMaterial({
            glslVersion: THREE.GLSL3,
            vertexShader: GLYPH_VS,
            fragmentShader: GLYPH_FS,
            uniforms: {
              ...this.uniforms,
              uOpacity: { value: cfg.opacity },
              uScale: { value: halo ? 1.35 : 1 },
              uLift: { value: halo ? 0.0010 : 0.0012 },
              uHalo: { value: halo ? new THREE.Vector3(0.02, 0.02, 0.03) : new THREE.Vector3(-1, -1, -1) },
              uMinPx: { value: (MIN_PX[id] ?? 0) * this.lineWidthPx * (halo ? 1.35 : 1) },
            },
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.frustumCulled = false;
          mesh.renderOrder = halo ? 1.4 : 1.45;
          mesh.name = `glyph-${id}${halo ? '-halo' : ''}`;
          return mesh;
        };
        gm = { main: mk(false), halo: mk(true), geo };
        this.body.add(gm.halo, gm.main);
        this.glyphMeshes.set(id, gm);
        this.glyphGen.set(id, set);
      }
      (gm.main.material as THREE.ShaderMaterial).uniforms.uOpacity.value = cfg.opacity;
      (gm.halo.material as THREE.ShaderMaterial).uniforms.uOpacity.value = cfg.opacity;
    }
  }

  // ---------------------------------------------------------------- flows
  private syncFlows(): void {
    const want = new Map(this.cfg.flows.map((f) => [f.id, f]));
    for (const [id, fl] of this.flows) {
      if (!want.has(id)) {
        this.body.remove(fl.mesh);
        fl.dispose();
        this.flows.delete(id);
      }
    }
    for (const [id, cfg] of want) {
      const spec = FLOW_SPECS[id];
      if (!spec) continue;
      let fl = this.flows.get(id);
      if (fl && fl.count !== this.particles) {
        this.body.remove(fl.mesh);
        fl.dispose();
        this.flows.delete(id);
        fl = undefined;
      }
      if (!fl) {
        const mat = this.lineMaterial(cfg.opacity, 1.6);
        fl = new Flow(spec, this.particles, this.quad, mat, id === 'wind' ? 7 : 11);
        this.body.add(fl.mesh);
        this.flows.set(id, fl);
      }
      fl.opacity = cfg.opacity;
      const mat = fl.mesh.material as THREE.ShaderMaterial;
      mat.uniforms.uOpacity.value = cfg.opacity;
      mat.uniforms.uWidth.value = Math.max(1.4, this.lineWidthPx * 0.8);
      mat.uniforms.uLift.value = 0.0011;
      if (id === 'wind') {
        fl.field = this.extra;
        fl.stride = 4;
        fl.offset = 2;
      } else {
        fl.field = this.currents;
        fl.stride = 2;
        fl.offset = 0;
      }
    }
  }

  /** Called every rendered frame: moves the flows. */
  update(dt: number, view: FlowView): void {
    this.dashTime += this.reducedMotion ? 0 : Math.min(dt, 0.1);
    for (const id of DASHED) {
      const m = this.lineMats.get(id);
      if (m) m.uniforms.uDashTime.value = this.dashTime % 1000;
    }
    if (this.flows.size === 0 || !this.grid) return;
    for (const fl of this.flows.values()) {
      if (fl.field) fl.update(dt, this.grid, view, !this.reducedMotion);
    }
  }

  /** Flow trails are not meaningful without a field: tells the UI whether currents exist yet. */
  get hasCurrents(): boolean {
    return this.currents !== null;
  }

  setViewport(w: number, h: number): void {
    (this.uniforms.uViewport.value as THREE.Vector2).set(w, h);
  }

  /** Visibility switch for everything this renderer owns (the globe hides it on the placeholder). */
  setVisible(v: boolean): void {
    for (const m of this.lineMeshes.values()) m.visible = v;
    for (const g of this.glyphMeshes.values()) g.main.visible = g.halo.visible = v;
    for (const f of this.flows.values()) f.mesh.visible = v;
  }

  info(): { lines: string[]; glyphs: string[]; flows: string[]; fillLayers: number } {
    return { lines: [...this.lineMeshes.keys()], glyphs: [...this.glyphMeshes.keys()], flows: [...this.flows.keys()], fillLayers: this.cfg.fills.length };
  }
}

export { PROJECTIONS };
