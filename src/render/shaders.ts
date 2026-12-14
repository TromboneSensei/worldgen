// GLSL ES 3.00 shaders for the globe (DESIGN.md §5). Used with THREE.ShaderMaterial
// and glslVersion GLSL3, so Three supplies matrices, cameraPosition and precision.
import { LATTICE_GLSL } from './lattice.ts';
import { TERRAIN_GLSL } from './terrain.ts';
import { EDGE0 } from './cdlod.ts';

export const MODE = { natural: 0, elevation: 1, plates: 2, temperature: 3, precipitation: 4, biome: 5, crust: 6 } as const;
export type ModeName = keyof typeof MODE;

const COMMON = /* glsl */ `
precision highp usampler2D;
precision highp sampler2D;
ivec2 cellUV(uint c) { return ivec2(int(c & 1023u), int(c >> 10u)); }

uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hgrad(ivec3 p) {
  uvec3 h = pcg3d(uvec3(p + 32768));
  return vec3(h >> 8u) * (2.0 / 16777215.0) - 1.0;
}
// Gradient noise with analytic derivatives (value in x, d/dp in yzw).
vec4 noised(vec3 x) {
  ivec3 i = ivec3(floor(x));
  vec3 f = fract(x);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec3 ga = hgrad(i + ivec3(0, 0, 0));
  vec3 gb = hgrad(i + ivec3(1, 0, 0));
  vec3 gc = hgrad(i + ivec3(0, 1, 0));
  vec3 gd = hgrad(i + ivec3(1, 1, 0));
  vec3 ge = hgrad(i + ivec3(0, 0, 1));
  vec3 gf = hgrad(i + ivec3(1, 0, 1));
  vec3 gg = hgrad(i + ivec3(0, 1, 1));
  vec3 gh = hgrad(i + ivec3(1, 1, 1));
  float va = dot(ga, f - vec3(0.0, 0.0, 0.0));
  float vb = dot(gb, f - vec3(1.0, 0.0, 0.0));
  float vc = dot(gc, f - vec3(0.0, 1.0, 0.0));
  float vd = dot(gd, f - vec3(1.0, 1.0, 0.0));
  float ve = dot(ge, f - vec3(0.0, 0.0, 1.0));
  float vf = dot(gf, f - vec3(1.0, 0.0, 1.0));
  float vg = dot(gg, f - vec3(0.0, 1.0, 1.0));
  float vh = dot(gh, f - vec3(1.0, 1.0, 1.0));
  float v = va + u.x * (vb - va) + u.y * (vc - va) + u.z * (ve - va)
    + u.x * u.y * (va - vb - vc + vd) + u.y * u.z * (va - vc - ve + vg) + u.z * u.x * (va - vb - ve + vf)
    + u.x * u.y * u.z * (-va + vb + vc - vd + ve - vf - vg + vh);
  vec3 d = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.z * (ge - ga)
    + u.x * u.y * (ga - gb - gc + gd) + u.y * u.z * (ga - gc - ge + gg) + u.z * u.x * (ga - gb - ge + gf)
    + u.x * u.y * u.z * (-ga + gb + gc - gd + ge - gf - gg + gh)
    + du * (vec3(vb - va, vc - va, ve - va)
      + u.yzx * vec3(va - vb - vc + vd, va - vc - ve + vg, va - vb - ve + vf)
      + u.zxy * vec3(va - vb - ve + vf, va - vb - vc + vd, va - vc - ve + vg)
      + u.yzx * u.zxy * (-va + vb + vc - vd + ve - vf - vg + vh));
  return vec4(v, d);
}
vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
vec3 srgbToLinear(vec3 c) { return pow(c, vec3(2.2)); }
`;

export const TERRAIN_VS = /* glsl */ `
${COMMON}
${LATTICE_GLSL}
${TERRAIN_GLSL}
// one CDLOD node per instance: corners in face (u, v), the face and the level (cdlod.ts)
in vec2 lat;
in vec4 instA;
in vec4 instB;
uniform usampler2D texTri;
uniform sampler2D texC;
uniform sampler2D texX;
uniform vec3 uCamLocal;
uniform float uLodK;
uniform float uPatchN;
uniform int uFD; // 1 = normals from the displayed surface, 0 = from the simulation gradient
uniform int uMode;

out vec3 vDir;
out vec3 vWorldPos;
out float vH;
out vec3 vClim;
out vec3 vNrm;
out float vRough;
out vec2 vIce;
out vec3 vCat;
out float vWet;

vec3 biomeColor(int b) {
  // categorical palette (sRGB)
  vec3 c = vec3(0.5);
  if (b == 0) c = vec3(0.05, 0.12, 0.30); else if (b == 1) c = vec3(0.08, 0.22, 0.45);
  else if (b == 2) c = vec3(0.16, 0.40, 0.58); else if (b == 3) c = vec3(0.20, 0.70, 0.70);
  else if (b == 4) c = vec3(0.80, 0.88, 0.95); else if (b == 5) c = vec3(0.25, 0.50, 0.80);
  else if (b == 6) c = vec3(0.95, 0.97, 1.00); else if (b == 7) c = vec3(0.60, 0.62, 0.52);
  else if (b == 8) c = vec3(0.18, 0.36, 0.30); else if (b == 9) c = vec3(0.65, 0.62, 0.50);
  else if (b == 10) c = vec3(0.70, 0.72, 0.38); else if (b == 11) c = vec3(0.24, 0.50, 0.20);
  else if (b == 12) c = vec3(0.10, 0.42, 0.32); else if (b == 13) c = vec3(0.62, 0.60, 0.30);
  else if (b == 14) c = vec3(0.90, 0.78, 0.50); else if (b == 15) c = vec3(0.78, 0.68, 0.30);
  else if (b == 16) c = vec3(0.35, 0.55, 0.15); else if (b == 17) c = vec3(0.05, 0.35, 0.10);
  else if (b == 18) c = vec3(0.55, 0.50, 0.55); else if (b == 19) c = vec3(0.30, 0.48, 0.42);
  else if (b == 20) c = vec3(0.40, 0.37, 0.34); else if (b == 21) c = vec3(0.90, 0.30, 0.05);
  return c;
}

int gFace;
vec2 gC0, gC1, gC2;
vec3 nodeDir(vec2 ij) {
  vec2 uv = gC0 + (ij.x * (gC1 - gC0) + ij.y * (gC2 - gC0)) / uPatchN;
  vec3 A = uIcoA[gFace], B = uIcoB[gFace], C = uIcoC[gFace];
  return normalize(A + uv.x * (B - A) + uv.y * (C - A));
}

void main() {
  gC0 = instA.xy;
  gC1 = instA.zw;
  gC2 = instB.xy;
  gFace = int(instB.z + 0.5);
  float edgeL = ${EDGE0} * exp2(-instB.w);
  vec3 d0 = nodeDir(lat);
  // geomorph: over the last quarter of the node's range, odd vertices slide onto an even
  // neighbour (the one further along a fixed direction, so both sides of an edge agree)
  float D = uLodK * edgeL;
  float m = clamp((length(uCamLocal - d0) - 0.75 * D) / (0.25 * D), 0.0, 1.0);
  vec2 ij = lat;
  bool oi = mod(lat.x, 2.0) > 0.5, oj = mod(lat.y, 2.0) > 0.5;
  if (oi || oj) {
    vec2 e1 = oi && oj ? lat + vec2(1.0, -1.0) : (oi ? lat - vec2(1.0, 0.0) : lat - vec2(0.0, 1.0));
    vec2 e2 = oi && oj ? lat + vec2(-1.0, 1.0) : (oi ? lat + vec2(1.0, 0.0) : lat + vec2(0.0, 1.0));
    const vec3 g = vec3(0.5773, 0.6123, 0.5401);
    vec2 e = dot(nodeDir(e1), g) >= dot(nodeDir(e2), g) ? e1 : e2;
    ij = mix(lat, e, m);
  }
  vec3 dir = nodeDir(ij);

  vec3 wd = warpDir(dir);
  uvec3 cs; vec3 w;
  locateCells(wd, cs, w);
  ivec2 u0 = cellUV(cs.x), u1 = cellUV(cs.y), u2 = cellUV(cs.z);
  vec4 A = w.x * fieldA(cs.x) + w.y * fieldA(cs.y) + w.z * fieldA(cs.z);
  vec4 B = w.x * fieldB(cs.x) + w.y * fieldB(cs.y) + w.z * fieldB(cs.z);
  vec4 c0 = texelFetch(texC, u0, 0), c1 = texelFetch(texC, u1, 0), c2 = texelFetch(texC, u2, 0);
  vIce = vec2(w.x * c0.g + w.y * c1.g + w.z * c2.g, 0.0);
  float flags0 = floor(c0.a * 255.0 + 0.5), flags1 = floor(c1.a * 255.0 + 0.5), flags2 = floor(c2.a * 255.0 + 0.5);
  vWet = w.x * step(2.0, mod(flags0, 4.0)) + w.y * step(2.0, mod(flags1, 4.0)) + w.z * step(2.0, mod(flags2, 4.0));

  // categorical value of the heaviest cell
  vec4 cn = w.x >= w.y && w.x >= w.z ? c0 : (w.y >= w.z ? c1 : c2);
  if (uMode == 2) {
    float plate = floor(cn.b * 255.0 + 0.5);
    vCat = hsv2rgb(vec3(fract(plate * 0.618034 + 0.13), 0.55, 0.85));
  } else if (uMode == 5) {
    vCat = biomeColor(int(floor(cn.r * 255.0 + 0.5)));
  } else if (uMode == 6) {
    float fl = floor(cn.a * 255.0 + 0.5);
    vCat = mod(fl, 2.0) > 0.5 ? vec3(0.78, 0.62, 0.40) : vec3(0.20, 0.32, 0.55);
  } else {
    vCat = vec3(0.0);
  }

  float h = relief(dir, A.x, B.w);
  vec3 p = dir * shownR(h, uExag);
  // shading exaggeration: relief stays readable even at true scale
  float xs = max(uExag, 6.0);
  if (uFD == 1) {
    vec3 t1 = normalize(cross(dir, abs(dir.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
    vec3 t2 = cross(dir, t1);
    float eps = edgeL / uPatchN * (1.0 + m);
    vec3 da = normalize(dir + t1 * eps), db = normalize(dir + t2 * eps);
    vec3 p0 = dir * shownR(h, xs);
    vec3 pa = da * shownR(terrainH(da), xs);
    vec3 pb = db * shownR(terrainH(db), xs);
    vNrm = normalize(cross(pa - p0, pb - p0));
  } else {
    vec3 grad = B.xyz - dir * dot(B.xyz, dir);
    float water = uOceans > 0.5 && h < uSea ? 0.0 : 1.0;
    vNrm = normalize(dir - grad * xs * water * uFade);
  }
  vDir = dir;
  vH = h;
  vClim = A.yzw;
  vRough = B.w;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

// The placeholder planet and the occluder behind the terrain: an opaque sphere just below the
// lowest displayed surface, so stars never show through gaps, and the globe's stand-in until the
// first world data arrives.
export const OCCLUDER_VS = /* glsl */ `
out vec3 vG;
void main() {
  vG = normalize(mat3(modelMatrix) * position);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;

export const OCCLUDER_FS = /* glsl */ `
in vec3 vG;
out vec4 fragColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAtmoColor;
uniform vec3 uPlaceholder;
void main() {
  vec3 G = normalize(vG);
  float geoDay = smoothstep(-0.12, 0.18, dot(G, uSunDir));
  float wrap = clamp((dot(G, uSunDir) + 0.15) / 1.15, 0.0, 1.0);
  vec3 lit = uPlaceholder * (uSunColor * wrap * geoDay + vec3(0.020, 0.028, 0.045) + uAtmoColor * 0.06 * geoDay);
  vec3 x = lit * 1.35;
  vec3 tm = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  fragColor = vec4(pow(clamp(tm, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

export const TERRAIN_FS = /* glsl */ `
${COMMON}
in vec3 vDir;
in vec3 vWorldPos;
in float vH;
in vec3 vClim; // tempMean, precip, tempAmp
in vec3 vNrm;
in float vRough;
in vec2 vIce;
in vec3 vCat;
in float vWet;
out vec4 fragColor;

uniform mat4 modelMatrix;
uniform float uSea;
uniform float uOceans;
uniform float uOceansExist;
uniform float uExag;
uniform float uSurfaceK;
uniform float uVegetated;
uniform float uTime;
uniform float uDetail; // detail octaves scale (0..1)
uniform int uMode;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSun2Dir;
uniform vec3 uSun2Color;
uniform vec3 uAtmoColor;
uniform vec3 uPlaceholder;
uniform float uFade;

vec3 blackbody(float t) {
  // approximate colour of a black body at t kelvin (linear RGB, normalised)
  t = clamp(t, 800.0, 6500.0) / 100.0;
  vec3 c;
  c.r = t <= 66.0 ? 1.0 : clamp(1.2929 * pow(t - 60.0, -0.1332), 0.0, 1.0);
  c.g = t <= 66.0 ? clamp(0.3901 * log(t) - 0.6318, 0.0, 1.0) : clamp(1.1298 * pow(t - 60.0, -0.0755), 0.0, 1.0);
  c.b = t >= 66.0 ? 1.0 : (t <= 19.0 ? 0.0 : clamp(0.5432 * log(t - 10.0) - 1.1962, 0.0, 1.0));
  return srgbToLinear(c);
}

vec3 rampElevation(float h, float sea) {
  float d = h - sea;
  if (d < 0.0) {
    float t = clamp(-d / 6000.0, 0.0, 1.0);
    return mix(vec3(0.33, 0.62, 0.85), vec3(0.03, 0.10, 0.32), t);
  }
  float t = clamp(d / 5000.0, 0.0, 1.0);
  vec3 c = mix(vec3(0.20, 0.50, 0.25), vec3(0.85, 0.80, 0.45), smoothstep(0.0, 0.35, t));
  c = mix(c, vec3(0.55, 0.36, 0.22), smoothstep(0.35, 0.7, t));
  return mix(c, vec3(0.97, 0.97, 0.97), smoothstep(0.7, 1.0, t));
}

vec3 rampTemp(float t) {
  float x = clamp((t + 40.0) / 75.0, 0.0, 1.0);
  vec3 c = mix(vec3(0.25, 0.20, 0.65), vec3(0.20, 0.60, 0.90), smoothstep(0.0, 0.3, x));
  c = mix(c, vec3(0.95, 0.95, 0.70), smoothstep(0.3, 0.6, x));
  c = mix(c, vec3(0.95, 0.55, 0.15), smoothstep(0.6, 0.8, x));
  return mix(c, vec3(0.75, 0.10, 0.10), smoothstep(0.8, 1.0, x));
}

vec3 rampPrecip(float p) {
  float x = clamp(log(max(p, 1.0)) / log(4000.0), 0.0, 1.0);
  vec3 c = mix(vec3(0.70, 0.55, 0.30), vec3(0.85, 0.85, 0.55), smoothstep(0.3, 0.6, x));
  c = mix(c, vec3(0.30, 0.70, 0.40), smoothstep(0.6, 0.8, x));
  return mix(c, vec3(0.15, 0.30, 0.75), smoothstep(0.8, 1.0, x));
}

vec3 naturalLand(float T, float P, float amp, float slope, float n, float hAbove) {
  vec3 rock = vec3(0.13, 0.11, 0.095);
  if (uVegetated < 0.5) {
    // barren world: basalt and regolith, lighter on dry highlands
    vec3 basalt = vec3(0.06, 0.055, 0.05);
    vec3 regolith = vec3(0.20, 0.15, 0.11);
    vec3 c = mix(basalt, regolith, clamp(0.45 + 0.35 * n + hAbove / 8000.0, 0.0, 1.0));
    return c;
  }
  float wet = smoothstep(100.0, 1500.0, P * (1.0 + 0.012 * clamp(15.0 - T, -10.0, 25.0)));
  float warm = smoothstep(-6.0, 26.0, T);
  vec3 dry = mix(vec3(0.24, 0.21, 0.15), vec3(0.55, 0.38, 0.19), warm);
  vec3 grass = mix(vec3(0.15, 0.17, 0.08), vec3(0.30, 0.25, 0.07), warm);
  vec3 forest = mix(vec3(0.025, 0.06, 0.035), vec3(0.018, 0.07, 0.015), warm);
  vec3 c = mix(dry, grass, smoothstep(0.05, 0.38, wet + 0.06 * n));
  c = mix(c, forest, smoothstep(0.38, 0.75, wet + 0.08 * n));
  // tundra
  c = mix(vec3(0.17, 0.16, 0.12), c, smoothstep(-9.0, 1.0, T + 2.0 * n));
  // bare rock on steep or very high terrain
  c = mix(c, rock, smoothstep(0.55, 0.9, slope + 0.15 * n) );
  return c;
}

void main() {
  vec3 dir = normalize(vDir);
  float T = vClim.x;
  float P = vClim.y;
  float amp = vClim.z;
  bool water = uOceans > 0.5 && uOceansExist > 0.5 && vH < uSea;
  float depth = uSea - vH;

  // ---- normal: the displayed surface's plus analytic detail noise ----
  vec4 nd = vec4(0.0);
  float freq = 60.0;
  float ampN = 1.0;
  for (int o = 0; o < 4; o++) {
    if (float(o) > 1.0 + 2.0 * uDetail) break;
    vec4 q = noised(dir * freq);
    nd += vec4(q.x, q.yzw * freq) * ampN;
    freq *= 2.03;
    ampN *= 0.5;
  }
  vec3 dgrad = nd.yzw - dir * dot(nd.yzw, dir);
  float hAbove = vH - uSea;
  float rough = vRough;
  // the sea surface is flat: water ignores the seafloor gradient
  vec3 sn = normalize(vNrm);
  vec3 nrm = water ? dir : normalize(sn - dgrad * (0.0009 + 0.006 * rough) * uFade);
  float cosS = max(dot(sn, dir), 0.05);
  float slope = sqrt(max(0.0, 1.0 - cosS * cosS)) / cosS * 0.5 + rough * 0.35 + (hAbove > 2500.0 ? 0.25 : 0.0);

  vec3 N = normalize(mat3(modelMatrix) * nrm);
  vec3 G = normalize(mat3(modelMatrix) * dir);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndl = dot(N, uSunDir);
  float wrap = clamp((ndl + 0.15) / 1.15, 0.0, 1.0);
  float geoDay = smoothstep(-0.12, 0.18, dot(G, uSunDir));
  float ndl2 = clamp((dot(N, uSun2Dir) + 0.15) / 1.15, 0.0, 1.0);
  float geoDay2 = smoothstep(-0.12, 0.18, dot(G, uSun2Dir));
  vec3 light = uSunColor * wrap * geoDay + uSun2Color * ndl2 * geoDay2;
  vec3 ambient = vec3(0.020, 0.028, 0.045) + uAtmoColor * 0.06 * max(geoDay, geoDay2);

  vec3 col;
  vec3 emissive = vec3(0.0);
  float n = nd.x;

  if (uMode == 0) {
    if (uSurfaceK > 1300.0) {
      // molten surface: glowing lava with darker cooling crust
      float crust = smoothstep(-0.05, 0.25, n + 0.1 * sin(uTime * 0.3 + dir.x * 40.0));
      vec3 lava = blackbody(uSurfaceK + 250.0 * n);
      emissive = mix(lava * 1.6, lava * 0.12, crust);
      col = vec3(0.02);
    } else if (water) {
      float k = 1.0 - exp(-depth / 900.0);
      vec3 shallow = vec3(0.020, 0.150, 0.170);
      vec3 deep = vec3(0.002, 0.016, 0.060);
      col = mix(shallow, deep, k);
      float seaIce = smoothstep(-1.0, -5.0, T) * smoothstep(0.2, 0.6, vIce.x);
      col = mix(col, vec3(0.62, 0.68, 0.74), seaIce);
    } else {
      col = naturalLand(T, P, amp, slope, n, hAbove);
      // beaches
      if (uOceansExist > 0.5) col = mix(vec3(0.42, 0.36, 0.25), col, smoothstep(5.0, 40.0, hAbove + 15.0 * n));
      // lakes and wetlands
      col = mix(col, vec3(0.018, 0.095, 0.125), clamp(vWet, 0.0, 1.0) * 0.9);
      // permanent snow and ice sheets
      float snow = max(smoothstep(1.0, -4.0, T + amp + 3.0 * n), smoothstep(0.35, 0.7, vIce.x + 0.1 * n));
      col = mix(col, vec3(0.80, 0.84, 0.90), snow);
      if (uSurfaceK > 450.0) {
        // cooling crust still glows in cracks
        float crack = smoothstep(0.035, 0.0, abs(n)) * smoothstep(450.0, 1300.0, uSurfaceK);
        emissive += blackbody(uSurfaceK + 400.0) * crack * 1.2;
      }
    }
  } else if (uMode == 1) {
    col = srgbToLinear(rampElevation(vH, uSea));
  } else if (uMode == 3) {
    col = srgbToLinear(rampTemp(T));
  } else if (uMode == 4) {
    col = srgbToLinear(rampPrecip(P));
    if (water) col *= 0.55;
  } else {
    col = srgbToLinear(vCat);
    if (water && uMode != 2 && uMode != 6) col *= 0.8;
  }

  vec3 lit = col * (light + ambient) + emissive;
  if (uMode != 0) lit = col * (0.35 + 0.65 * (wrap * 0.8 + 0.2)) + emissive;

  if (uMode == 0 && water && uSurfaceK <= 1300.0) {
    // specular sun glint on a gently rippled sea and sky reflection (Fresnel)
    vec4 ripple = noised(dir * 900.0 + vec3(uTime * 0.05, 0.0, uTime * 0.04));
    vec3 wn = normalize(G + 0.08 * (mat3(modelMatrix) * (ripple.yzw - dir * dot(ripple.yzw, dir))) * 0.05);
    vec3 H = normalize(uSunDir + V);
    float nh = max(dot(wn, H), 0.0);
    // a tight core plus a faint broad sheen, as the sun glint looks from orbit
    float spec = (pow(nh, 2600.0) * 0.55 + pow(nh, 120.0) * 0.035) * geoDay;
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(wn, V), 0.0), 5.0);
    lit += uSunColor * spec + uAtmoColor * fres * 0.22 * max(geoDay, 0.05);
  }

  // night side: faint blue so the terminator stays readable
  lit += col * vec3(0.004, 0.006, 0.012);

  // aerial perspective: from orbit it grows toward the limb; near the ground it grows with the
  // length of the view ray (a grazing angle alone would wash out every low, tilted view)
  float rim = 1.0 - max(dot(G, V), 0.0);
  float camAlt = length(cameraPosition) - 1.0;
  float rayLen = length(cameraPosition - vWorldPos);
  float haze = mix(0.75 * (1.0 - exp(-rayLen / 1.4)), pow(rim, 3.0) * 0.75, smoothstep(0.25, 0.9, camAlt));
  lit = mix(lit, uAtmoColor * (0.25 + 0.75 * max(geoDay, geoDay2)), haze * (uMode == 0 ? 1.0 : 0.3));
  // fade in from the placeholder planet
  if (uFade < 1.0) {
    float geoDayP = smoothstep(-0.12, 0.18, dot(G, uSunDir));
    float wrapP = clamp((dot(G, uSunDir) + 0.15) / 1.15, 0.0, 1.0);
    vec3 ph = uPlaceholder * (uSunColor * wrapP * geoDayP + vec3(0.020, 0.028, 0.045) + uAtmoColor * 0.06 * geoDayP);
    lit = mix(ph, lit, uFade);
  }

  // filmic tone map and sRGB encode
  vec3 x = lit * 1.35;
  vec3 tm = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  fragColor = vec4(pow(clamp(tm, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

export const ATMO_VS = /* glsl */ `
out vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const ATMO_FS = /* glsl */ `
in vec3 vWorld;
out vec4 fragColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAtmoColor;
uniform float uAtmoR;
uniform float uDensity;
vec2 sphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float d = b * b - c;
  if (d < 0.0) return vec2(1e9, -1e9);
  d = sqrt(d);
  return vec2(-b - d, -b + d);
}
void main() {
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vWorld - ro);
  vec2 ta = sphere(ro, rd, uAtmoR);
  float t0 = max(ta.x, 0.0);
  float t1 = ta.y;
  vec2 tp = sphere(ro, rd, 1.0);
  if (tp.x > 0.0) t1 = min(t1, tp.x);
  if (t1 <= t0) discard;
  float H = (uAtmoR - 1.0) * 0.28;
  vec3 sum = vec3(0.0);
  float mie = 0.0;
  float tau = 0.0;
  const int S = 6;
  float dt = (t1 - t0) / float(S);
  for (int i = 0; i < S; i++) {
    vec3 p = ro + rd * (t0 + (float(i) + 0.5) * dt);
    float hgt = max(length(p) - 1.0, 0.0);
    float dens = exp(-hgt / H) * dt / H;
    tau += dens;
    float sunUp = smoothstep(-0.25, 0.35, dot(normalize(p), uSunDir));
    sum += dens * sunUp * exp(-tau * 0.12);
    mie += dens * sunUp;
  }
  float mu = dot(rd, uSunDir);
  float phaseR = 0.75 * (1.0 + mu * mu);
  float g = 0.76;
  float phaseM = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) * 0.08;
  vec3 col = uAtmoColor * sum * phaseR * 0.11 * uDensity + uSunColor * mie * phaseM * 0.02 * uDensity;
  vec3 x = col;
  vec3 tm = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  fragColor = vec4(pow(clamp(tm, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

export const STAR_VS = /* glsl */ `
in float size;
in vec3 color;
out vec3 vColor;
uniform float uPixelRatio;
void main() {
  vec3 d = mat3(viewMatrix) * normalize(position);
  vec4 clip = projectionMatrix * vec4(d, 1.0);
  clip.z = clip.w * 0.99999;
  gl_Position = clip;
  gl_PointSize = size * uPixelRatio;
  vColor = color;
}
`;

export const STAR_FS = /* glsl */ `
in vec3 vColor;
out vec4 fragColor;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float a = exp(-dot(q, q) * 3.5);
  fragColor = vec4(vColor * a, 1.0);
}
`;

export const RIVER_VS = /* glsl */ `
${COMMON}
${LATTICE_GLSL}
${TERRAIN_GLSL}
in uint fromCell;
in uint toCell;
in float along;
in float flow;
out float vFlow;
out vec3 vWorldPos;
out vec3 vG;
void main() {
  ivec2 ua = cellUV(fromCell), ub = cellUV(toCell);
  vec3 y = normalize(mix(texelFetch(texPos, ua, 0).xyz, texelFetch(texPos, ub, 0).xyz, along));
  // the terrain shows the fields at warpDir(x): draw the river where warpDir(x) = y
  vec3 x = y;
  for (int i = 0; i < 3; i++) x = normalize(x + (y - warpDir(x)));
  float r = shownR(terrainH(x), uExag) + 0.0006;
  vec4 wp = modelMatrix * vec4(x * r, 1.0);
  vWorldPos = wp.xyz;
  vG = normalize(mat3(modelMatrix) * x);
  vFlow = flow;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const RIVER_FS = /* glsl */ `
in float vFlow;
in vec3 vWorldPos;
in vec3 vG;
out vec4 fragColor;
uniform vec3 uSunDir;
uniform float uOpacity;
uniform float uRiverFade;
void main() {
  float s = clamp(log(vFlow / 40.0) / log(200.0), 0.0, 1.0);
  float day = 0.25 + 0.75 * smoothstep(-0.12, 0.2, dot(vG, uSunDir));
  vec3 c = mix(vec3(0.16, 0.36, 0.55), vec3(0.30, 0.58, 0.86), s) * day;
  fragColor = vec4(c, (0.35 + 0.65 * s) * uOpacity * uRiverFade);
}
`;
