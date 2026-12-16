// GLSL ES 3.00 shaders for the globe (DESIGN.md §5). Used with THREE.ShaderMaterial
// and glslVersion GLSL3, so Three supplies matrices, cameraPosition and precision.
import { LATTICE_GLSL } from './lattice.ts';
import { TERRAIN_GLSL } from './terrain.ts';
import { EDGE0 } from './cdlod.ts';
import { paletteGlsl } from './palette.ts';
import { PROJECTION_GLSL } from './projection.ts';
import type { BaseId } from './layers.ts';

/** The base modes are named in layers.ts (BASES); the shader's `uMode` is their `mode` number. */
export type ModeName = BaseId;
const PALETTE = paletteGlsl();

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

// ---- clouds (§5): the sim's cloud fraction sets the cover, fbm noise the shapes, and the wind
// carries them (a two-phase flow map, so the noise never shears apart over time)
float gnoise(vec3 x) {
  ivec3 i = ivec3(floor(x));
  vec3 f = fract(x);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = dot(hgrad(i), f);
  float b = dot(hgrad(i + ivec3(1, 0, 0)), f - vec3(1.0, 0.0, 0.0));
  float c = dot(hgrad(i + ivec3(0, 1, 0)), f - vec3(0.0, 1.0, 0.0));
  float d = dot(hgrad(i + ivec3(1, 1, 0)), f - vec3(1.0, 1.0, 0.0));
  float e = dot(hgrad(i + ivec3(0, 0, 1)), f - vec3(0.0, 0.0, 1.0));
  float g = dot(hgrad(i + ivec3(1, 0, 1)), f - vec3(1.0, 0.0, 1.0));
  float h = dot(hgrad(i + ivec3(0, 1, 1)), f - vec3(0.0, 1.0, 1.0));
  float k = dot(hgrad(i + ivec3(1, 1, 1)), f - vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, g, u.x), mix(h, k, u.x), u.y), u.z);
}
float cloudFbm(vec3 p, int oct) {
  float s = 0.0, a = 0.5;
  for (int o = 0; o < 5; o++) {
    if (o >= oct) break;
    s += a * gnoise(p);
    p = p * 2.07 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s;
}
// density 0..1 of the cloud layer above unit direction d (planet frame, +Z the pole), with
// the sim cloud fraction 'cover' and wind (east, north; m/s) there
float cloudDensity(vec3 d, float cover, vec2 wind, float t, int oct) {
  vec3 east = normalize(cross(vec3(0.0, 0.0, 1.0), d) + vec3(1e-5, 0.0, 0.0));
  vec3 north = cross(d, east);
  vec3 flow = (east * wind.x + north * wind.y) * 0.004;
  const float P = 40.0;
  float ph0 = fract(t / P), ph1 = fract(t / P + 0.5);
  vec3 p = d * 5.0;
  float n0 = cloudFbm(p - flow * ph0 * P, oct);
  float n1 = cloudFbm(p - flow * ph1 * P + vec3(7.3, 1.1, 4.7), oct);
  float n = mix(n0, n1, abs(1.0 - 2.0 * ph0)) * 1.6 + 0.5;
  // the sim fraction is cloud cover over a day; what reads as cloud from orbit is thinner
  float c = clamp(cover * 1.1 - 0.12, 0.0, 0.95);
  return smoothstep(1.0 - c - 0.06, 1.0 - c + 0.22, n);
}
`;

function terrainVS(flat: boolean): string {
  return /* glsl */ `
${COMMON}
${LATTICE_GLSL}
${TERRAIN_GLSL}
${PALETTE}
${flat ? PROJECTION_GLSL : ''}
${flat ? `
in vec2 lat; // the window grid: 0..1 across the map
uniform vec4 uWin; // map window: x0, y0, width, height (map units)
uniform float uLon0;
uniform float uEps; // angular size of one grid cell (radians)
` : `// one CDLOD node per instance: corners in face (u, v), the face and the level (cdlod.ts)
in vec2 lat;
in vec4 instA;
in vec4 instB;
`}
uniform sampler2D texOvS;
uniform sampler2D texOvC;
uniform float uOv;
out vec4 vOvS;
out vec4 vOvC;
out vec2 vMap;
out float vEdge;
uniform usampler2D texTri;
uniform sampler2D texC;
uniform sampler2D texL;
uniform sampler2D texX;
uniform vec3 uCamLocal;
uniform float uLodK;
uniform float uPatchN;
uniform int uFD; // 1 = normals from the displayed surface, 0 = from the simulation gradient
uniform int uMode;
uniform float uCloudShadow; // 1 where the tier draws cloud shadows (desktop-mid and up)
uniform float uCloudsShown;
uniform vec3 uSunLocal; // the sun's direction in the planet frame
uniform float uCloudR;

out vec3 vDir;
out vec3 vWorldPos;
out float vH;
out vec3 vClim;
out vec3 vNrm;
out float vRough;
out vec2 vIce;
out vec3 vCat;
out float vWet;
out vec4 vShadow; // xyz: point under the cloud that shades this one; w: cloud cover there
out vec2 vShadowWind;
out float vLights;
out vec4 vLife; // dominant producer pigment (sRGB) and plant cover

${flat ? '' : `
int gFace;
vec2 gC0, gC1, gC2;
vec3 nodeDir(vec2 ij) {
  vec2 uv = gC0 + (ij.x * (gC1 - gC0) + ij.y * (gC2 - gC0)) / uPatchN;
  vec3 A = uIcoA[gFace], B = uIcoB[gFace], C = uIcoC[gFace];
  return normalize(A + uv.x * (B - A) + uv.y * (C - A));
}`}

void main() {
${flat ? `
  vec2 mxy = uWin.xy + lat * uWin.zw;
  vec4 pq = projInverse(mxy, uLon0);
  vec3 dir = pq.xyz;
  vMap = mxy;
  vEdge = 1.0 - pq.w;
  float edgeL = 1.0;
  float m = 0.0;
  float eps = uEps;
` : `
  vMap = vec2(0.0);
  vEdge = 0.0;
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
  float eps = edgeL / uPatchN * (1.0 + m);
`}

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
  // city lights (session 6): flags bits 3-7, 0..31
  vLights = (w.x * floor(flags0 / 8.0) + w.y * floor(flags1 / 8.0) + w.z * floor(flags2 / 8.0)) / 31.0;
  vLife = w.x * texelFetch(texL, u0, 0) + w.y * texelFetch(texL, u1, 0) + w.z * texelFetch(texL, u2, 0);

  // categorical value of the heaviest cell
  vec4 cn = w.x >= w.y && w.x >= w.z ? c0 : (w.y >= w.z ? c1 : c2);
  if (uMode == 5) {
    vCat = BIOME_COL[min(int(floor(cn.r * 255.0 + 0.5)), 21)];
  } else {
    vCat = vec3(0.0);
  }
  // fill overlays, composited on the main thread into two premultiplied textures: a smooth one
  // (continuous values, blended between cells) and a crisp one (categories, heaviest cell)
  vOvS = vec4(0.0);
  vOvC = vec4(0.0);
  if (uOv > 0.5) {
    vOvS = w.x * texelFetch(texOvS, u0, 0) + w.y * texelFetch(texOvS, u1, 0) + w.z * texelFetch(texOvS, u2, 0);
    ivec2 uh = w.x >= w.y && w.x >= w.z ? u0 : (w.y >= w.z ? u1 : u2);
    vOvC = texelFetch(texOvC, uh, 0);
  }

  float h = relief(dir, A.x, B.w);
  vec3 p = dir * shownR(h, uExag);
  // shading exaggeration: relief stays readable even at true scale
  float xs = max(uExag, 6.0);
  if (uFD == 1) {
    vec3 t1 = normalize(cross(dir, abs(dir.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
    vec3 t2 = cross(dir, t1);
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
  vShadow = vec4(0.0);
  vShadowWind = vec2(0.0);
  if (uCloudShadow > 0.5 && uCloudsShown > 0.5 && uMode == 0) {
    // the cloud that shades this point sits where the ray toward the sun crosses the cloud layer
    float sh = max(uCloudR - length(p), 0.0);
    vec3 sd = normalize(dir + uSunLocal * sh / max(dot(uSunLocal, dir), 0.2));
    uvec3 cc; vec3 cw;
    locateCells(warpDir(sd), cc, cw);
    vec4 x0 = texelFetch(texX, cellUV(cc.x), 0), x1 = texelFetch(texX, cellUV(cc.y), 0), x2 = texelFetch(texX, cellUV(cc.z), 0);
    vShadow = vec4(sd, cw.x * x0.x + cw.y * x1.x + cw.z * x2.x);
    vShadowWind = cw.x * x0.zw + cw.y * x1.zw + cw.z * x2.zw;
  }
  vDir = dir;
  vH = h;
  vClim = A.yzw;
  vRough = B.w;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
${flat ? `
  gl_Position = vec4(lat * 2.0 - 1.0, 0.0, 1.0);
` : `
  gl_Position = projectionMatrix * viewMatrix * wp;
`}
}
`;
}
export const TERRAIN_VS = terrainVS(false);
export const TERRAIN_FLAT_VS = terrainVS(true);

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
uniform float uNightFill;
void main() {
  vec3 G = normalize(vG);
  float geoDay = smoothstep(-0.12, 0.18, dot(G, uSunDir));
  float wrap = clamp((dot(G, uSunDir) + 0.15) / 1.15, 0.0, 1.0);
  vec3 lit = uPlaceholder * (uSunColor * wrap * geoDay + uSunColor * uNightFill * (1.0 - 0.75 * geoDay) + vec3(0.020, 0.028, 0.045) + uAtmoColor * 0.06 * geoDay);
  vec3 x = lit * 1.35;
  vec3 tm = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  fragColor = vec4(pow(clamp(tm, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

export const TERRAIN_FS = /* glsl */ `
${COMMON}
${PALETTE}
${PROJECTION_GLSL}
in vec4 vOvS;
in vec4 vOvC;
in vec2 vMap;
in float vEdge;
uniform float uFlat; // 1 on the flat map
uniform float uFlatLight; // flat map: fixed north-west light instead of the sun
uniform float uLon0;
uniform float uOv; // 1 when fill overlays are on
uniform int uShaderOv; // bit 0: ice and snow, bit 1: contour lines
uniform float uOvIce;
uniform float uOvContour;
in vec3 vDir;
in vec3 vWorldPos;
in float vH;
in vec3 vClim; // tempMean, precip, tempAmp
in vec3 vNrm;
in float vRough;
in vec2 vIce;
in vec3 vCat;
in float vWet;
in vec4 vShadow;
in vec2 vShadowWind;
in float vLights;
in vec4 vLife;
out vec4 fragColor;
uniform float uPhase; // fraction of the year since the northern spring equinox
uniform float uSeasonAmt; // 1: show that moment of the year; 0: the annual mean
uniform float uCloudShadow;
uniform float uCloudsShown;
uniform float uCityLights;
uniform float uLightsTest; // test hook: light every land point

uniform mat4 modelMatrix;
uniform float uSea;
uniform float uOceans;
uniform float uOceansExist;
uniform float uExag;
uniform float uSurfaceK;
uniform float uSoils; // 1 once land plants have made soils
uniform float uTime;
uniform float uDetail; // detail octaves scale (0..1)
uniform int uMode;
uniform vec3 uSunDir;
uniform float uNightFill;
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

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// a pigment's hue and saturation at the brightness of the colour it replaces
vec3 tintTo(vec3 base, vec3 pigLin) {
  return clamp(pigLin * (luma(base) / max(luma(pigLin), 0.01)), 0.0, 1.0);
}

// Natural land colour (session 4): bare ground (raw basalt and regolith on a world without land
// plants, weathered soil and sand after) under the plant cover the life model computes per cell,
// tinted by the pigment of the dominant producers. Structure (grass vs closed canopy) follows how
// wet the place is; colour and density come from the species that actually live there.
vec3 naturalLand(float T, float P, float amp, float slope, float n, float hAbove, vec4 life) {
  vec3 rock = vec3(0.13, 0.11, 0.095);
  vec3 basalt = vec3(0.06, 0.055, 0.05);
  vec3 regolith = vec3(0.20, 0.15, 0.11);
  vec3 barren = mix(basalt, regolith, clamp(0.45 + 0.35 * n + hAbove / 8000.0, 0.0, 1.0));
  float wet = smoothstep(100.0, 1500.0, P * (1.0 + 0.012 * clamp(15.0 - T, -10.0, 25.0)));
  float warm = smoothstep(-6.0, 26.0, T);
  vec3 dry = mix(vec3(0.24, 0.21, 0.15), vec3(0.55, 0.38, 0.19), warm);
  vec3 bare = mix(barren, dry, uSoils);
  vec3 grass = mix(vec3(0.15, 0.17, 0.08), vec3(0.30, 0.25, 0.07), warm);
  vec3 forest = mix(vec3(0.025, 0.06, 0.035), vec3(0.018, 0.07, 0.015), warm);
  vec3 veg = mix(grass, forest, smoothstep(0.38, 0.75, wet + 0.08 * n));
  // tundra: low, brownish growth in the cold
  veg = mix(vec3(0.17, 0.16, 0.12), veg, smoothstep(-9.0, 1.0, T + 2.0 * n));
  veg = mix(veg, tintTo(veg, srgbToLinear(life.rgb)), 0.8);
  vec3 c = mix(bare, veg, smoothstep(0.03, 0.75, life.a + 0.08 * n));
  // bare rock on steep or very high terrain
  c = mix(c, rock, smoothstep(0.55, 0.9, slope + 0.15 * n) );
  return c;
}

// light for the map modes: fixed relative to the view (globe) or to the map (north-west), so the
// relief reads the same everywhere and the night side is not black
vec3 mapLight(vec3 dir, vec3 V) {
  if (uFlat > 0.5) {
    vec3 east = normalize(cross(vec3(0.0, 0.0, 1.0), dir) + vec3(1e-5, 0.0, 0.0));
    vec3 north = cross(dir, east);
    return normalize(0.78 * dir - 0.45 * east + 0.5 * north);
  }
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  return normalize(V * 0.75 + camUp * 0.55 - camRight * 0.35);
}

void main() {
  if (uFlat > 0.5 && vEdge > 0.001 && projInverse(vMap, uLon0).w < 0.5) discard;
  vec3 dir = normalize(vDir);
  float T = vClim.x;
  float P = vClim.y;
  float amp = vClim.z;
  bool water = uOceans > 0.5 && uOceansExist > 0.5 && vH < uSea;
  float depth = uSea - vH;
  // seasons: tempAmp is half the yearly swing; summer peaks a month after the solstice
  // (phase 0.33 in the north, 0.83 in the south)
  float hemi = clamp(dir.z * 8.0, -1.0, 1.0);
  float th = 6.2831853 * (uPhase - 0.33) + (dir.z < 0.0 ? 3.1415927 : 0.0);
  float Ts = T + amp * abs(hemi) * cos(th) * uSeasonAmt;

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
  // close-up detail (optimisation session): finer octaves that fade in as the camera comes down,
  // so the ground keeps texture below the size of a cell (patchy cover, small hills) instead of
  // one flat colour per cell; each octave fades out before it is fine enough to shimmer, so far
  // views (and phone-low, uDetail 0) skip the loop entirely
  vec4 nf = vec4(0.0);
  if (uDetail > 0.0 && uFlat < 0.5 && uMode == 0) {
    float fp = length(fwidth(dir)); // radians per pixel
    float ff = 1100.0;
    float af = 1.0;
    int octs = 2 + int(4.0 * uDetail);
    for (int o = 0; o < 6; o++) {
      float vis = 1.0 - smoothstep(0.08, 0.3, ff * fp);
      if (o >= octs || vis <= 0.0) break;
      vec4 q = noised(dir * ff);
      nf += vec4(q.x, q.yzw * ff) * af * vis;
      ff *= 2.13;
      af *= 0.55;
    }
  }
  vec3 dgrad = nd.yzw - dir * dot(nd.yzw, dir);
  vec3 fgrad = nf.yzw - dir * dot(nf.yzw, dir);
  float hAbove = vH - uSea;
  float rough = vRough;
  // lakes: a crisp, slightly ragged shore instead of a blur between cells
  float lake = (water || uMode != 0) ? 0.0 : smoothstep(0.32, 0.5, vWet + 0.12 * nd.x);
  // the sea surface is flat: water ignores the seafloor gradient
  vec3 sn = normalize(vNrm);
  vec3 nrm = water ? dir : normalize(mix(sn - (dgrad * (0.0009 + 0.006 * rough) + fgrad * (0.00004 + 0.00025 * rough)) * uFade, dir, lake));
  float cosS = max(dot(sn, dir), 0.05);
  float slope = sqrt(max(0.0, 1.0 - cosS * cosS)) / cosS * 0.5 + rough * 0.35 + (hAbove > 2500.0 ? 0.25 : 0.0);

  vec3 N = normalize(mat3(modelMatrix) * nrm);
  vec3 G = normalize(mat3(modelMatrix) * dir);
  vec3 V = normalize(cameraPosition - vWorldPos);
  // on the flat map with flat lighting there is no day and night: one fixed light from the north-west
  bool flatLit = uFlat > 0.5 && uFlatLight > 0.5;
  float ndl = dot(N, uSunDir);
  float wrap = clamp((ndl + 0.15) / 1.15, 0.0, 1.0);
  float geoDay = smoothstep(-0.12, 0.18, dot(G, uSunDir));
  float ndl2 = clamp((dot(N, uSun2Dir) + 0.15) / 1.15, 0.0, 1.0);
  float geoDay2 = smoothstep(-0.12, 0.18, dot(G, uSun2Dir));
  if (flatLit) {
    N = nrm;
    G = dir;
    wrap = clamp((dot(nrm, mapLight(dir, V)) + 0.15) / 1.15, 0.0, 1.0);
    geoDay = 1.0;
    ndl2 = 0.0;
    geoDay2 = 0.0;
  }
  vec3 light = uSunColor * wrap * geoDay + uSun2Color * ndl2 * geoDay2;
  // cloud shadows (desktop-mid and up)
  if (uCloudShadow > 0.5 && uCloudsShown > 0.5 && uMode == 0 && vShadow.w > 0.0) {
    float cd = cloudDensity(normalize(vShadow.xyz), vShadow.w, vShadowWind, uTime, 3);
    light *= 1.0 - 0.55 * cd;
  }
  vec3 ambient = vec3(0.020, 0.028, 0.045) + uAtmoColor * 0.06 * max(geoDay, geoDay2);
  // Night fill (session 2, after the Chromebook and Pixel review: a black night half could not be
  // read and made no sense for a map of the whole world). The night hemisphere is lit by a soft,
  // sky-like light at uNightFill of the sun, shaded by slope (steep ground facing away from the
  // local vertical is darker), so relief still reads; it fades to a quarter on the day side.
  float dayMax = max(geoDay, geoDay2);
  float nightK = flatLit ? 0.0 : uNightFill * (1.0 - 0.75 * dayMax);
  vec3 fill = uSunColor * nightK * (0.55 + 0.45 * clamp(dot(N, G), 0.0, 1.0));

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
      float seaIceMean = smoothstep(-1.0, -5.0, T) * smoothstep(0.2, 0.6, vIce.x);
      // in season: sea ice grows where the month's water is below about −2 °C
      float seaIceNow = smoothstep(-1.5, -4.5, Ts + 0.8 * n);
      float seaIce = mix(seaIceMean, seaIceNow, uSeasonAmt);
      // shallow, sunlit water takes a faint cast of its dominant marine producer
      if (vLife.a > 0.0) col = mix(col, tintTo(col, srgbToLinear(vLife.rgb)), 0.35 * vLife.a * (1.0 - k));
      col = mix(col, vec3(0.62, 0.68, 0.74), seaIce);
    } else {
      col = naturalLand(T, P, amp, slope, n + 0.6 * nf.x, hAbove, vLife);
      // close up: canopy and open ground in patches, and a little brightness grain
      col *= 1.0 + 0.35 * nf.x * smoothstep(0.03, 0.4, vLife.a);
      if (vLife.a > 0.05) {
        // deciduous forest turns in autumn and stands bare in winter (temperate, wet enough)
        float decid = smoothstep(3.0, 7.0, T) * (1.0 - smoothstep(16.0, 20.0, T)) * smoothstep(500.0, 750.0, P) * uSeasonAmt * smoothstep(0.1, 0.6, vLife.a);
        float autumn = smoothstep(0.25, 0.9, sin(th)) * decid;
        float bare = smoothstep(0.25, 0.85, -cos(th)) * decid;
        col = mix(col, vec3(0.22, 0.10, 0.03), autumn * 0.6);
        col = mix(col, vec3(0.085, 0.07, 0.05), bare * 0.7);
        // grass browns in its cold season too
        col = mix(col, col * vec3(1.25, 1.0, 0.7), smoothstep(0.3, 0.9, -cos(th)) * smoothstep(250.0, 600.0, P) * (1.0 - smoothstep(400.0, 900.0, P)) * uSeasonAmt * abs(hemi));
      }
      // beaches
      if (uOceansExist > 0.5) col = mix(vec3(0.42, 0.36, 0.25), col, smoothstep(5.0, 40.0, hAbove + 15.0 * n));
      // lakes: deep water, frozen in a hard winter
      float lakeIce = mix(smoothstep(-6.0, -10.0, T), smoothstep(-1.0, -4.0, Ts), uSeasonAmt);
      vec3 lakeCol = mix(vec3(0.010, 0.060, 0.085), vec3(0.62, 0.68, 0.74), lakeIce);
      col = mix(col, lakeCol, lake);
      // wetlands: a darker, greener cast where flags mark water but the shore test fails
      col = mix(col, col * vec3(0.55, 0.75, 0.7), clamp(vWet - lake, 0.0, 1.0) * 0.6);
      // permanent snow and ice sheets, and the season's snow
      float snowPerm = max(smoothstep(1.0, -4.0, T + amp + 3.0 * n), smoothstep(0.35, 0.7, vIce.x + 0.1 * n));
      float snowNow = smoothstep(-1.0, -4.0, Ts + 2.5 * n) * uSeasonAmt;
      float snow = max(snowPerm, snowNow * (1.0 - lake));
      col = mix(col, vec3(0.80, 0.84, 0.90), snow);
      // city lights on the night side (session 6 fills the channel)
      // lights are many small points: speckle them with fine noise so a lit region reads as towns
      float lights = max(vLights, uLightsTest * step(0.0, hAbove)) * uCityLights;
      float speck = smoothstep(0.15, 0.55, gnoise(dir * 900.0) + 0.5 * gnoise(dir * 2300.0));
      emissive += vec3(1.0, 0.62, 0.28) * lights * speck * 0.35 * (1.0 - smoothstep(-0.15, 0.1, dot(G, uSunDir)));
      if (uSurfaceK > 450.0) {
        // cooling crust still glows in cracks
        float crack = smoothstep(0.035, 0.0, abs(n)) * smoothstep(450.0, 1300.0, uSurfaceK);
        emissive += blackbody(uSurfaceK + 400.0) * crack * 1.2;
      }
    }
  } else if (uMode == 1) {
    col = srgbToLinear(water ? rampDepth(depth) : rampLand(max(hAbove, 0.0)));
  } else if (uMode == 8) {
    col = srgbToLinear(water ? rampDepth(depth) : vec3(0.60, 0.58, 0.54));
  } else if (uMode == 7) {
    col = srgbToLinear(water ? vec3(0.38, 0.45, 0.54) : vec3(0.66, 0.64, 0.60));
  } else if (uMode == 3) {
    col = srgbToLinear(rampTemp(Ts));
  } else if (uMode == 4) {
    col = srgbToLinear(rampRain(P));
    if (water) col *= 0.55;
  } else {
    col = srgbToLinear(vCat);
    if (water) col *= 0.8;
  }

  // ice and snow, and contour lines: shader overlays (every base but the natural one, which
  // already shows the ice, takes the ice overlay)
  if (uMode != 0 && (uShaderOv & 1) != 0) {
    float seaIceA = mix(smoothstep(-1.0, -5.0, T) * smoothstep(0.2, 0.6, vIce.x), smoothstep(-1.5, -4.5, Ts + 0.8 * n), uSeasonAmt);
    float snowPermA = max(smoothstep(1.0, -4.0, T + amp + 3.0 * n), smoothstep(0.35, 0.7, vIce.x + 0.1 * n));
    float snowNowA = smoothstep(-1.0, -4.0, Ts + 2.5 * n) * uSeasonAmt;
    float iceA = water ? seaIceA : max(snowPermA, snowNowA);
    col = mix(col, srgbToLinear(vec3(0.86, 0.90, 0.96)), clamp(iceA, 0.0, 1.0) * uOvIce);
  }
  if (uOv > 0.5) {
    if (vOvS.a > 0.003) col = mix(col, srgbToLinear(clamp(vOvS.rgb / vOvS.a, 0.0, 1.0)), clamp(vOvS.a, 0.0, 1.0));
    if (vOvC.a > 0.003) col = mix(col, srgbToLinear(clamp(vOvC.rgb / vOvC.a, 0.0, 1.0)), clamp(vOvC.a, 0.0, 1.0));
  }
  if ((uShaderOv & 2) != 0) {
    float hs = vH - uSea;
    float fw = max(fwidth(hs), 1e-3);
    float kStep = 500.0;
    float dMinor = abs(hs / kStep - floor(hs / kStep + 0.5)) * kStep / fw;
    float dMajor = abs(hs / (4.0 * kStep) - floor(hs / (4.0 * kStep) + 0.5)) * 4.0 * kStep / fw;
    float lineMinor = (1.0 - smoothstep(0.5, 1.3, dMinor)) * 0.55;
    float lineMajor = (1.0 - smoothstep(0.8, 1.9, dMajor)) * 0.95;
    float dense = 1.0 - smoothstep(0.12 * kStep, 0.3 * kStep, fw);
    float cl = max(lineMinor, lineMajor) * dense * uFade;
    col = mix(col, srgbToLinear(vec3(0.20, 0.13, 0.08)), cl * uOvContour);
  }

  vec3 lit = col * (light + ambient + fill) + emissive;
  if (uMode != 0) {
    // map modes: light fixed to the view or the map, so the whole disc reads; terrain bases
    // (elevation, relief, depth) get stronger shading than the data ramps
    vec3 Lm = mapLight(dir, V);
    float dn = clamp(dot(flatLit ? nrm : N, Lm), -0.2, 1.0);
    bool terrainBase = uMode == 1 || uMode == 7 || uMode == 8;
    float sh = terrainBase ? 0.16 + 1.18 * dn : 0.40 + 0.62 * dn;
    lit = col * clamp(sh, 0.12, 1.45) + emissive;
  }

  if (uMode == 0 && uFlat < 0.5 && (water || lake > 0.5) && uSurfaceK <= 1300.0) {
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
  if (uFlat < 0.5) lit = mix(lit, uAtmoColor * (0.25 + 0.75 * max(dayMax, nightK)), haze * (uMode == 0 ? 1.0 : 0.3));
  // fade in from the placeholder planet
  if (uFade < 1.0) {
    float geoDayP = smoothstep(-0.12, 0.18, dot(G, uSunDir));
    float wrapP = clamp((dot(G, uSunDir) + 0.15) / 1.15, 0.0, 1.0);
    vec3 ph = uPlaceholder * (uSunColor * wrapP * geoDayP + uSunColor * uNightFill * (1.0 - 0.75 * geoDayP) + vec3(0.020, 0.028, 0.045) + uAtmoColor * 0.06 * geoDayP);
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
uniform vec3 uSunDir;
uniform vec3 uSun2Dir;
uniform vec3 uSun2Color;
uniform float uAtmoR;
void main() {
  vec3 d = mat3(viewMatrix) * normalize(position);
  vec4 clip = projectionMatrix * vec4(d, 1.0);
  clip.z = clip.w * 0.99999;
  gl_Position = clip;
  gl_PointSize = size * uPixelRatio;
  // a daylit sky hides the stars: inside the atmosphere, fade them by the sun's height at the
  // camera (planet centred at the origin, both vectors in world space)
  vec3 up = normalize(cameraPosition);
  float day = smoothstep(-0.2, 0.12, dot(up, uSunDir));
  if (dot(uSun2Color, vec3(1.0)) > 0.0) day = max(day, smoothstep(-0.2, 0.12, dot(up, uSun2Dir)));
  float inAir = 1.0 - smoothstep(0.4, 1.0, (length(cameraPosition) - 1.0) / max(1e-4, uAtmoR - 1.0));
  vColor = color * (1.0 - day * inAir);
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
${PROJECTION_GLSL}
uniform float uFlat;
uniform vec4 uWin;
uniform float uLon0;
uniform float uXmax;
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
  if (uFlat > 0.5) {
    vec2 xy = projForward(x, uLon0);
    vec2 xa = projForward(normalize(texelFetch(texPos, ua, 0).xyz), uLon0), xb = projForward(normalize(texelFetch(texPos, ub, 0).xyz), uLon0);
    bool bad = abs(xa.x - xb.x) > 0.5 * uXmax;
    gl_Position = bad ? vec4(2.0, 2.0, 2.0, 1.0) : vec4((xy - uWin.xy) / uWin.zw * 2.0 - 1.0, -0.5, 1.0);
    vG = vec3(0.0, 0.0, 1.0);
  }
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
uniform float uNightFill;
void main() {
  float s = clamp(log(vFlow / 40.0) / log(200.0), 0.0, 1.0);
  float day = max(0.25, 1.4 * uNightFill) + (1.0 - max(0.25, 1.4 * uNightFill)) * smoothstep(-0.12, 0.2, dot(vG, uSunDir));
  vec3 c = mix(vec3(0.16, 0.36, 0.55), vec3(0.30, 0.58, 0.86), s) * day;
  fragColor = vec4(c, (0.35 + 0.65 * s) * uOpacity * uRiverFade);
}
`;

// The cloud shell (§5): one sphere above the terrain. Cover and wind come per vertex from the
// sim fields (the same exact cell lookup as the terrain); shapes come per pixel.
export const CLOUD_VS = /* glsl */ `
${COMMON}
${LATTICE_GLSL}
${TERRAIN_GLSL}
uniform sampler2D texX;
uniform float uCloudR;
out vec3 vD;
out float vCover;
out vec2 vWind;
out vec3 vWorldPos;
void main() {
  vec3 d = normalize(position);
  uvec3 c; vec3 w;
  locateCells(warpDir(d), c, w);
  vec4 x0 = texelFetch(texX, cellUV(c.x), 0), x1 = texelFetch(texX, cellUV(c.y), 0), x2 = texelFetch(texX, cellUV(c.z), 0);
  vCover = w.x * x0.x + w.y * x1.x + w.z * x2.x;
  vWind = w.x * x0.zw + w.y * x1.zw + w.z * x2.zw;
  vD = d;
  vec4 wp = modelMatrix * vec4(d * uCloudR, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const CLOUD_FS = /* glsl */ `
${COMMON}
in vec3 vD;
in float vCover;
in vec2 vWind;
in vec3 vWorldPos;
out vec4 fragColor;
uniform mat4 modelMatrix;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAtmoColor;
uniform float uTime;
uniform float uFade;
uniform float uCloudR;
uniform float uDetail;
uniform float uNightFill;
void main() {
  vec3 d = normalize(vD);
  if (vCover < 0.08) discard; // no cloud the sim knows of: skip the noise
  float dens = cloudDensity(d, vCover, vWind, uTime, 2 + int(uDetail * 2.0 + 0.5));
  if (dens < 0.01) discard;
  vec3 G = normalize(mat3(modelMatrix) * d);
  float sun = dot(G, uSunDir);
  float day = smoothstep(-0.18, 0.25, sun);
  // thick cloud is brighter on top and a little darker where it is densest (self-shadow)
  vec3 lit = uSunColor * (0.35 + 0.65 * clamp((sun + 0.1) / 1.1, 0.0, 1.0)) * day * (1.0 - 0.25 * dens) + uAtmoColor * 0.05 * (0.1 + 0.9 * day);
  lit += uSunColor * uNightFill * 0.85 * (1.0 - 0.75 * day); // night fill, as on the ground
  // clouds thin out as the camera comes down to them (no wall of fog in a flyover)
  float camR = length(cameraPosition);
  float near = smoothstep(0.004, 0.05, abs(camR - uCloudR)) * smoothstep(0.0, 0.08, length(cameraPosition - vWorldPos));
  float a = dens * 0.88 * uFade * near;
  vec3 x = lit * 1.35;
  vec3 tm = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  fragColor = vec4(pow(clamp(tm, 0.0, 1.0), vec3(1.0 / 2.2)), a);
}
`;

// ---- overlay lines and glyphs (DESIGN.md §5.5) ----------------------------------------------
// Lines are instanced quads (WebGL has no line width): one instance per segment, two data-space
// end directions, a colour. Each vertex lifts its own end onto the displayed surface (the river
// method: draw where warpDir(x) = y) and takes the other end's screen position from the same
// radius, so the quad is `uWidth` pixels wide and runs with the segment. On the flat map the same
// attributes project through the map window; a segment whose ends fall on opposite sides of the
// seam is dropped.
const LINE_COMMON = /* glsl */ `
${COMMON}
${LATTICE_GLSL}
${TERRAIN_GLSL}
${PROJECTION_GLSL}
uniform float uFlat;
uniform vec4 uWin;
uniform float uLon0;
uniform float uXmax;
uniform float uMapPerRad;
// the point on the displayed surface drawn for data-space direction y
vec3 liftToSurface(vec3 y, float lift) {
  vec3 x = y;
  for (int i = 0; i < 3; i++) x = normalize(x + (y - warpDir(x)));
  return x * (shownR(terrainH(x), uExag) + lift);
}
vec2 flatClip(vec3 dir) {
  vec2 xy = projForward(dir, uLon0);
  return (xy - uWin.xy) / uWin.zw * 2.0 - 1.0;
}
`;

export const LINE_VS = /* glsl */ `
${LINE_COMMON}
in vec2 corner; // x: 0 = this vertex sits at pa, 1 = at pb; y: side -1 / +1
in vec3 pa;
in vec3 pb;
in vec4 pcol;
in vec4 pdash; // dashed layers (trade routes): distance along the route at pa (x) and pb (y), 1000 km
uniform vec2 uViewport; // drawing buffer size, px
uniform float uWidth; // line width, px
uniform float uLift;
out vec4 vColor;
out float vSide;
out vec3 vG;
out float vDash;
void main() {
  vDash = corner.x < 0.5 ? pdash.x : pdash.y;
  vec3 self = corner.x < 0.5 ? pa : pb;
  vec3 oth = corner.x < 0.5 ? pb : pa;
  vec2 s0, s1;
  float w0 = 1.0, depth = 0.0;
  vec4 clip0 = vec4(0.0);
  bool bad = false;
  if (uFlat > 0.5) {
    vec2 a = flatClip(self), b = flatClip(oth);
    // seam: ends on opposite sides of the map
    vec2 xa = projForward(self, uLon0), xb = projForward(oth, uLon0);
    if (abs(xa.x - xb.x) > 0.5 * uXmax) bad = true;
    s0 = a * uViewport * 0.5;
    s1 = b * uViewport * 0.5;
    clip0 = vec4(a, -0.5, 1.0);
    vG = vec3(0.0, 0.0, 1.0);
  } else {
    vec3 P = liftToSurface(self, uLift);
    vec3 Po = normalize(oth) * length(P);
    clip0 = projectionMatrix * viewMatrix * modelMatrix * vec4(P, 1.0);
    vec4 clip1 = projectionMatrix * viewMatrix * modelMatrix * vec4(Po, 1.0);
    if (clip0.w <= 0.0 || clip1.w <= 0.0) bad = true;
    w0 = clip0.w;
    s0 = clip0.xy / max(clip0.w, 1e-6) * uViewport * 0.5;
    s1 = clip1.xy / max(clip1.w, 1e-6) * uViewport * 0.5;
    vG = normalize(mat3(modelMatrix) * normalize(self));
  }
  vec2 toOther = s1 - s0;
  float tl = length(toOther);
  vec2 dirS = tl > 1e-4 ? toOther / tl : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dirS.y, dirS.x);
  float hw = 0.5 * uWidth;
  vec2 s = s0 + nrm * corner.y * hw - dirS * hw;
  vec2 ndc = s * 2.0 / uViewport;
  vColor = pcol;
  vSide = corner.y;
  gl_Position = bad ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(ndc * w0, clip0.z, w0);
}
`;

export const LINE_FS = /* glsl */ `
in vec4 vColor;
in float vSide;
in vec3 vG;
in float vDash;
out vec4 fragColor;
uniform float uOpacity;
uniform float uDimNight; // globe: dim the line on the night side a little
uniform vec3 uSunDir;
uniform float uNightFill;
uniform float uDash; // > 0: moving dashes (goods travelling a trade route), at uDashTime
uniform float uDashTime;
void main() {
  float a = vColor.a * uOpacity * (1.0 - smoothstep(0.55, 1.0, abs(vSide)));
  if (uDash > 0.5) {
    // a dash every 150 km, moving 300 km a second along the route (both ways: half the dashes run back)
    float ph = fract(vDash * 6.6667 - uDashTime * 2.0);
    float back = fract(vDash * 6.6667 * 0.5 + uDashTime * 1.0 + 0.25);
    a *= 0.3 + 0.7 * max(smoothstep(0.55, 0.7, ph) * (1.0 - smoothstep(0.85, 1.0, ph)), 0.6 * smoothstep(0.8, 0.9, back) * (1.0 - smoothstep(0.95, 1.0, back)));
  }
  if (a < 0.01) discard;
  float day = mix(1.0, max(0.45, 1.4 * uNightFill) + (1.0 - max(0.45, 1.4 * uNightFill)) * smoothstep(-0.12, 0.2, dot(vG, uSunDir)), uDimNight);
  fragColor = vec4(vColor.rgb * day, a);
}
`;

export const GLYPH_VS = /* glsl */ `
${LINE_COMMON}
in vec2 shape; // outline vertex in glyph units: x along the tangent, y across
in vec3 gPos;
in vec3 gTan;
in float gSize;
in vec4 gCol;
uniform float uScale; // 1, or larger for the halo
uniform float uLift;
uniform float uGlyphPx; // drawing-buffer px per radian of arc on the ground at the view centre (zoom)
uniform float uMinPx; // a positive-size glyph is never drawn smaller than this (px); 0: true size
out vec4 vColor;
out vec3 vG;
void main() {
  vec3 dir = gPos;
  vec3 t = normalize(gTan - dir * dot(gTan, dir));
  vec3 b = cross(dir, t);
  // a negative size marks a glyph that is scenery, not a marker (forest canopies): true size,
  // fading out when it would be under a couple of pixels; a positive one keeps a readable size
  float fade = 1.0;
  float s0 = gSize;
  if (s0 < 0.0) {
    s0 = -s0;
    // faint scenery (alpha < 0.9: canopies, microbes) has no dark halo: texture, not markers
    fade = uScale > 1.0 && gCol.a < 0.9 ? 0.0 : smoothstep(1.2, 3.5, s0 * uGlyphPx);
  } else if (uMinPx > 0.0) {
    s0 = max(s0, uMinPx / max(uGlyphPx, 1e-3));
  }
  float sz = s0 * uScale;
  bool bad = false;
  if (uFlat > 0.5) {
    vec2 c0 = projForward(dir, uLon0);
    vec2 c1 = projForward(normalize(dir + t * 0.02), uLon0);
    vec2 c2 = projForward(normalize(dir + b * 0.02), uLon0);
    // a glyph beside the seam: its tangent probe may land on the other side of the map; unwrap that
    float rowW = 2.0 * projLonLat(vec2(PRJ_PI, asin(clamp(dir.z, -1.0, 1.0)))).x;
    vec2 d1 = c1 - c0, d2 = c2 - c0;
    if (abs(d1.x) > 0.5 * rowW) d1.x -= sign(d1.x) * rowW;
    if (abs(d2.x) > 0.5 * rowW) d2.x -= sign(d2.x) * rowW;
    vec2 tm = d1 / 0.02;
    vec2 bm = d2 / 0.02;
    vec2 xy = c0 + (tm * shape.x + bm * shape.y) * sz;
    gl_Position = vec4((xy - uWin.xy) / uWin.zw * 2.0 - 1.0, -0.6, 1.0);
    vG = vec3(0.0, 0.0, 1.0);
  } else {
    vec3 P = liftToSurface(dir, uLift);
    float r = length(P);
    vec3 Q = P + (t * shape.x + b * shape.y) * sz * r;
    vec4 wp = modelMatrix * vec4(Q, 1.0);
    gl_Position = projectionMatrix * viewMatrix * wp;
    vG = normalize(mat3(modelMatrix) * dir);
  }
  vColor = vec4(gCol.rgb, gCol.a * fade);
}
`;

export const GLYPH_FS = /* glsl */ `
in vec4 vColor;
in vec3 vG;
out vec4 fragColor;
uniform float uOpacity;
uniform vec3 uHalo; // < 0: the glyph's own colour
void main() {
  vec3 c = uHalo.x >= 0.0 ? uHalo : vColor.rgb;
  fragColor = vec4(c, vColor.a * uOpacity * (uHalo.x >= 0.0 ? 0.6 : 1.0));
}
`;
