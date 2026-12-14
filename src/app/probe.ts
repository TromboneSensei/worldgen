// Device probe (DESIGN.md §1.2): measurements only; tiers.ts decides.
import type { Probe } from './tiers.ts';

/**
 * Megapixels per ms of the benchmark shader on the reference GPU (Intel UHD / Xe G4 in a
 * Chromebook). Estimated, not measured on the device; recalibrate in session 9.
 */
export const REFERENCE_GPU_MP_PER_MS = 1.5;

const VS = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float;
out vec4 o;
uniform float seed;
float h(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  vec3 q = vec3(gl_FragCoord.xy * 0.01, seed);
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 6; i++) { s += a * n(q); q *= 2.03; a *= 0.5; }
  vec3 nrm = normalize(vec3(dFdx(s), dFdy(s), 0.02));
  o = vec4(vec3(s) * max(dot(nrm, normalize(vec3(0.3, 0.5, 0.8))), 0.0), 1.0);
}`;

/** Fragment throughput in megapixels per ms, or 0 if WebGL2 is unavailable. */
export function gpuBenchmark(): { mpPerMs: number; ms: number } {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 4;
  const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
  if (!gl) return { mpPerMs: 0, ms: 0 };
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type) as WebGLShader;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram() as WebGLProgram;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return { mpPerMs: 0, ms: 0 };
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const size = 1024;
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const seedLoc = gl.getUniformLocation(prog, 'seed');
  const px = new Uint8Array(4);
  const run = (w: number, passes: number) => {
    gl.viewport(0, 0, w, w);
    const t0 = performance.now();
    for (let i = 0; i < passes; i++) {
      gl.uniform1f(seedLoc, i * 1.7);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return performance.now() - t0;
  };
  run(64, 1); // warm-up and shader compile
  // calibrate: a small run, then size the real run to ~25 ms (capped at 8 × 1024²)
  const tSmall = Math.max(0.05, run(256, 1));
  const rate = (256 * 256) / 1e6 / tSmall;
  const passes = Math.max(1, Math.min(8, Math.round((25 * rate) / ((size * size) / 1e6))));
  const w = passes === 1 && rate < 0.5 ? 512 : size;
  const ms = run(w, passes);
  const mp = (w * w * passes) / 1e6;
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return { mpPerMs: mp / Math.max(0.01, ms), ms };
}

export function deviceFamily(): 'phone' | 'desktop' {
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const small = Math.min(screen.width, screen.height) <= 600;
  return coarse && small ? 'phone' : 'desktop';
}

export function probeDevice(cpuScore: number): Probe & { gpuMs: number; gpuRaw: number } {
  const g = gpuBenchmark();
  const nav = navigator as Navigator & { deviceMemory?: number };
  const dpr = window.devicePixelRatio || 1;
  return {
    family: deviceFamily(),
    cores: navigator.hardwareConcurrency || 4,
    memGB: nav.deviceMemory ?? 4,
    cpuScore,
    gpuScore: g.mpPerMs / REFERENCE_GPU_MP_PER_MS,
    pixels: Math.round(window.innerWidth * window.innerHeight * dpr * dpr),
    gpuMs: g.ms,
    gpuRaw: g.mpPerMs,
  };
}
