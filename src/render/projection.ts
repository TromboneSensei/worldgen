// Flat map projections (DESIGN.md §5.5): Equal Earth and Mollweide (equal-area), equirectangular
// and Robinson (compromise). Each has an exact forward and inverse here (CPU: picking, tests,
// the map camera) and the same functions in GLSL (the flat terrain mesh inverts map → sphere;
// line, glyph and particle layers go sphere → map). Map units are planet radii; x is east, y is
// north; the central meridian is a camera parameter (longitudes are taken relative to it).
//
// Robinson is defined by a table with linear interpolation (the published table is the standard;
// linear interpolation keeps the inverse exact and identical on CPU and GPU).

export type ProjectionId = 'equalEarth' | 'mollweide' | 'equirect' | 'robinson';
export const PROJECTION_KIND: Record<ProjectionId, number> = { equalEarth: 0, mollweide: 1, equirect: 2, robinson: 3 };

export interface ProjectionInfo {
  id: ProjectionId;
  name: string;
  equalArea: boolean;
  /** Half width of the map at the equator and half height, in map units. */
  xmax: number;
  ymax: number;
  note: string;
}

const PI = Math.PI;
const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796;
const SQ3 = Math.sqrt(3);

// Robinson, every 5° of latitude from 0° to 90°
const R_PLEN = [1.0, 0.9986, 0.9954, 0.99, 0.9822, 0.973, 0.96, 0.9427, 0.9216, 0.8962, 0.8679, 0.835, 0.7986, 0.7597, 0.7186, 0.6732, 0.6213, 0.5722, 0.5322];
const R_PDFE = [0.0, 0.062, 0.124, 0.186, 0.248, 0.31, 0.372, 0.434, 0.4958, 0.5571, 0.6176, 0.6769, 0.7346, 0.7903, 0.8435, 0.8936, 0.9394, 0.9761, 1.0];
const R_XK = 0.8487, R_YK = 1.3523;

function eeY(th: number): number {
  const t2 = th * th, t6 = t2 * t2 * t2;
  return th * (A1 + A2 * t2 + t6 * (A3 + A4 * t2));
}
function eeW(th: number): number {
  const t2 = th * th, t6 = t2 * t2 * t2;
  return 9 * A4 * t6 * t2 + 7 * A3 * t6 + 3 * A2 * t2 + A1;
}

/** Forward: longitude relative to the central meridian (−π..π) and latitude → map (x, y). */
export function project(id: ProjectionId, lon: number, lat: number): [number, number] {
  switch (id) {
    case 'equalEarth': {
      const th = Math.asin((SQ3 / 2) * Math.sin(lat));
      return [(2 * SQ3 * lon * Math.cos(th)) / (3 * eeW(th)), eeY(th)];
    }
    case 'mollweide': {
      const th = mollTheta(lat);
      return [((2 * Math.SQRT2) / PI) * lon * Math.cos(th), Math.SQRT2 * Math.sin(th)];
    }
    case 'equirect':
      return [lon, lat];
    case 'robinson': {
      const a = Math.abs(lat) * (18 / (PI / 2));
      const i = Math.min(17, Math.floor(a)), f = a - i;
      const plen = R_PLEN[i] + f * (R_PLEN[i + 1] - R_PLEN[i]);
      const pdfe = R_PDFE[i] + f * (R_PDFE[i + 1] - R_PDFE[i]);
      return [R_XK * plen * lon, R_YK * pdfe * (lat < 0 ? -1 : 1)];
    }
  }
}

function mollTheta(lat: number): number {
  if (Math.abs(lat) > PI / 2 - 1e-9) return lat > 0 ? PI / 2 : -PI / 2;
  let th = lat;
  const target = PI * Math.sin(lat);
  for (let i = 0; i < 30; i++) {
    const f = 2 * th + Math.sin(2 * th) - target;
    const d = 2 + 2 * Math.cos(2 * th);
    if (Math.abs(d) < 1e-12) break;
    const dt = f / d;
    th -= dt;
    if (Math.abs(dt) < 1e-14) break;
  }
  return th;
}

/** Inverse: map (x, y) → [lon relative to the central meridian, lat], or null outside the outline. */
export function unproject(id: ProjectionId, x: number, y: number): [number, number] | null {
  switch (id) {
    case 'equalEarth': {
      if (Math.abs(y) > eeY(PI / 3) + 1e-12) return null;
      let th = y / 1.3;
      for (let i = 0; i < 12; i++) {
        const t2 = th * th, t6 = t2 * t2 * t2;
        const d = A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2);
        const dt = (eeY(th) - y) / d;
        th -= dt;
        if (Math.abs(dt) < 1e-15) break;
      }
      const lat = Math.asin(Math.max(-1, Math.min(1, (2 * Math.sin(th)) / SQ3)));
      const lon = (3 * x * eeW(th)) / (2 * SQ3 * Math.cos(th));
      return Math.abs(lon) > PI + 1e-9 ? null : [lon, lat];
    }
    case 'mollweide': {
      const s = y / Math.SQRT2;
      if (Math.abs(s) > 1) return null;
      const th = Math.asin(s);
      const lat = Math.asin(Math.max(-1, Math.min(1, (2 * th + Math.sin(2 * th)) / PI)));
      const c = Math.cos(th);
      const lon = c < 1e-12 ? 0 : (PI * x) / (2 * Math.SQRT2 * c);
      return Math.abs(lon) > PI + 1e-9 ? null : [lon, lat];
    }
    case 'equirect':
      return Math.abs(x) > PI + 1e-9 || Math.abs(y) > PI / 2 + 1e-9 ? null : [x, y];
    case 'robinson': {
      const ay = Math.abs(y) / R_YK;
      if (ay > 1 + 1e-12) return null;
      let i = 0;
      while (i < 17 && R_PDFE[i + 1] < ay) i++;
      const f = (ay - R_PDFE[i]) / (R_PDFE[i + 1] - R_PDFE[i]);
      const lat = (i + f) * (PI / 2 / 18) * (y < 0 ? -1 : 1);
      const plen = R_PLEN[i] + f * (R_PLEN[i + 1] - R_PLEN[i]);
      const lon = x / (R_XK * plen);
      return Math.abs(lon) > PI + 1e-9 ? null : [lon, lat];
    }
  }
}

function infoFor(id: ProjectionId, name: string, equalArea: boolean, note: string): ProjectionInfo {
  return { id, name, equalArea, xmax: project(id, PI, 0)[0], ymax: project(id, 0, PI / 2)[1], note };
}

export const PROJECTIONS: Record<ProjectionId, ProjectionInfo> = {
  equalEarth: infoFor('equalEarth', 'Equal Earth', true, 'Equal-area; the default world map'),
  mollweide: infoFor('mollweide', 'Mollweide', true, 'Equal-area oval'),
  equirect: infoFor('equirect', 'Equirectangular', false, 'Latitude and longitude as a grid'),
  robinson: infoFor('robinson', 'Robinson', false, 'A compromise projection, familiar from atlases'),
};
export const PROJECTION_ORDER: ProjectionId[] = ['equalEarth', 'mollweide', 'equirect', 'robinson'];

/** Whole-map half extent at a latitude: the outline's x limit there. */
export function halfWidthAt(id: ProjectionId, lat: number): number {
  return project(id, PI, lat)[0];
}

/** Planet-frame unit vector (z toward the north pole) of a longitude and latitude. */
export function dirOf(lon: number, lat: number): [number, number, number] {
  const c = Math.cos(lat);
  return [c * Math.cos(lon), c * Math.sin(lon), Math.sin(lat)];
}

/** GLSL: `vec2 projForward(vec3 dir, float lon0)` and `vec3 projInverse(vec2 xy, float lon0)` (w = 1 inside the outline). */
export const PROJECTION_GLSL = /* glsl */ `
uniform int uProjKind; // 0 Equal Earth, 1 Mollweide, 2 equirectangular, 3 Robinson
const float PRJ_PI = 3.14159265358979;
const float EE_A1 = 1.340264, EE_A2 = -0.081106, EE_A3 = 0.000893, EE_A4 = 0.003796;
const float R_PLEN[19] = float[19](1.0, 0.9986, 0.9954, 0.99, 0.9822, 0.973, 0.96, 0.9427, 0.9216, 0.8962, 0.8679, 0.835, 0.7986, 0.7597, 0.7186, 0.6732, 0.6213, 0.5722, 0.5322);
const float R_PDFE[19] = float[19](0.0, 0.062, 0.124, 0.186, 0.248, 0.31, 0.372, 0.434, 0.4958, 0.5571, 0.6176, 0.6769, 0.7346, 0.7903, 0.8435, 0.8936, 0.9394, 0.9761, 1.0);

float eeYf(float th) { float t2 = th * th, t6 = t2 * t2 * t2; return th * (EE_A1 + EE_A2 * t2 + t6 * (EE_A3 + EE_A4 * t2)); }
float eeWf(float th) { float t2 = th * th, t6 = t2 * t2 * t2; return 9.0 * EE_A4 * t6 * t2 + 7.0 * EE_A3 * t6 + 3.0 * EE_A2 * t2 + EE_A1; }

vec2 projLonLat(vec2 ll) {
  float lon = ll.x, lat = ll.y;
  if (uProjKind == 0) {
    float th = asin(0.8660254 * sin(lat));
    return vec2(2.0 * 1.7320508 * lon * cos(th) / (3.0 * eeWf(th)), eeYf(th));
  } else if (uProjKind == 1) {
    float th = lat;
    float target = PRJ_PI * sin(lat);
    for (int i = 0; i < 8; i++) {
      float d = 2.0 + 2.0 * cos(2.0 * th);
      if (abs(d) < 1e-5) break;
      th -= (2.0 * th + sin(2.0 * th) - target) / d;
    }
    if (abs(lat) > 1.5707) th = sign(lat) * 1.5707963;
    return vec2(0.9003163 * lon * cos(th) * 1.0, 1.4142136 * sin(th));
  } else if (uProjKind == 2) {
    return vec2(lon, lat);
  }
  float a = abs(lat) * (18.0 / (PRJ_PI * 0.5));
  int i = min(17, int(floor(a)));
  float f = a - float(i);
  float plen = mix(R_PLEN[i], R_PLEN[i + 1], f);
  float pdfe = mix(R_PDFE[i], R_PDFE[i + 1], f);
  return vec2(0.8487 * plen * lon, 1.3523 * pdfe * (lat < 0.0 ? -1.0 : 1.0));
}

vec2 projForward(vec3 dir, float lon0) {
  float lon = atan(dir.y, dir.x) - lon0;
  lon = lon - 6.28318530718 * floor((lon + PRJ_PI) / 6.28318530718);
  return projLonLat(vec2(lon, asin(clamp(dir.z, -1.0, 1.0))));
}

// map (x, y) → direction; w = 1 inside the outline, 0 outside (the direction is then clamped)
vec4 projInverse(vec2 xy, float lon0) {
  float lon = 0.0, lat = 0.0, ok = 1.0;
  float x = xy.x, y = xy.y;
  if (uProjKind == 0) {
    float ymaxE = eeYf(PRJ_PI / 3.0);
    if (abs(y) > ymaxE) { ok = 0.0; y = sign(y) * ymaxE; }
    float th = y / 1.3;
    for (int i = 0; i < 8; i++) {
      float t2 = th * th, t6 = t2 * t2 * t2;
      float d = EE_A1 + 3.0 * EE_A2 * t2 + t6 * (7.0 * EE_A3 + 9.0 * EE_A4 * t2);
      th -= (eeYf(th) - y) / d;
    }
    lat = asin(clamp(2.0 * sin(th) / 1.7320508, -1.0, 1.0));
    lon = 3.0 * x * eeWf(th) / (2.0 * 1.7320508 * max(cos(th), 1e-6));
  } else if (uProjKind == 1) {
    float s = y / 1.4142136;
    if (abs(s) > 1.0) { ok = 0.0; s = sign(s); }
    float th = asin(s);
    lat = asin(clamp((2.0 * th + sin(2.0 * th)) / PRJ_PI, -1.0, 1.0));
    lon = PRJ_PI * x / (2.0 * 1.4142136 * max(cos(th), 1e-6));
  } else if (uProjKind == 2) {
    lon = x; lat = y;
    if (abs(lat) > PRJ_PI * 0.5) { ok = 0.0; lat = sign(lat) * PRJ_PI * 0.5; }
  } else {
    float ay = abs(y) / 1.3523;
    if (ay > 1.0) { ok = 0.0; ay = 1.0; }
    int i = 0;
    for (int k = 0; k < 17; k++) if (R_PDFE[k + 1] < ay) i = k + 1;
    i = min(i, 17);
    float f = (ay - R_PDFE[i]) / (R_PDFE[i + 1] - R_PDFE[i]);
    lat = (float(i) + f) * (PRJ_PI * 0.5 / 18.0) * (y < 0.0 ? -1.0 : 1.0);
    float plen = mix(R_PLEN[i], R_PLEN[i + 1], f);
    lon = x / (0.8487 * plen);
  }
  if (abs(lon) > PRJ_PI) { ok = 0.0; lon = sign(lon) * PRJ_PI; }
  lon += lon0;
  float c = cos(lat);
  return vec4(c * cos(lon), c * sin(lon), sin(lat), ok);
}
`;
