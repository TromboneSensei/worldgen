// The flat-map view state (DESIGN.md §5.5): which part of the projected world is on screen, and the
// pan, zoom and pick maths. Pure (no GL), so it is unit-tested; the Globe draws it with a window
// grid mesh whose vertices invert the projection (TERRAIN_FLAT_VS).
//
// Panning sideways turns the central meridian (`lon0`) instead of sliding a window past a seam, so
// the map wraps without an edge: whatever you drag across the right side comes in on the left.

import { PROJECTIONS, project, unproject, type ProjectionId } from './projection.ts';

const PI = Math.PI;
export const MAX_ZOOM = 80;

export interface PickLonLat {
  lon: number; // radians, −π..π, absolute (central meridian applied)
  lat: number;
}

export class FlatMapView {
  projection: ProjectionId = 'equalEarth';
  /** Central meridian (radians). */
  lon0 = 0;
  /** Map-y of the window centre. */
  cy = 0;
  zoom = 1;
  /** Canvas size in CSS pixels. */
  wPx = 1;
  hPx = 1;

  setSize(w: number, h: number): void {
    this.wPx = Math.max(1, w);
    this.hPx = Math.max(1, h);
    this.clamp();
  }

  setProjection(id: ProjectionId): void {
    if (id === this.projection) return;
    // keep the view's centre latitude: y differs between projections, so recentre by latitude
    const lat = this.centerLat();
    this.projection = id;
    this.cy = project(id, 0, lat)[1];
    this.clamp();
  }

  private get xmax(): number {
    return PROJECTIONS[this.projection].xmax;
  }
  private get ymax(): number {
    return PROJECTIONS[this.projection].ymax;
  }

  /** Map units per CSS pixel at zoom 1: the whole map just fits. */
  get fitScale(): number {
    return Math.max((2 * this.xmax) / this.wPx, (2 * this.ymax) / this.hPx);
  }
  /** Map units per CSS pixel now. */
  get scale(): number {
    return this.fitScale / this.zoom;
  }

  /** The window in map units: x0, y0, width, height. */
  window(): [number, number, number, number] {
    const s = this.scale;
    const w = this.wPx * s, h = this.hPx * s;
    return [-w / 2, this.cy - h / 2, w, h];
  }

  /** Map coordinates of a canvas pixel (y down). */
  screenToMap(px: number, py: number): [number, number] {
    const [x0, y0, w, h] = this.window();
    return [x0 + (px / this.wPx) * w, y0 + (1 - py / this.hPx) * h];
  }

  mapToScreen(x: number, y: number): [number, number] {
    const [x0, y0, w, h] = this.window();
    return [((x - x0) / w) * this.wPx, (1 - (y - y0) / h) * this.hPx];
  }

  /** Longitude/latitude under a canvas pixel, or null outside the map outline. */
  pick(px: number, py: number): PickLonLat | null {
    const [x, y] = this.screenToMap(px, py);
    const q = unproject(this.projection, x, y);
    if (!q) return null;
    return { lon: wrapLon(q[0] + this.lon0), lat: q[1] };
  }

  /** Canvas pixel of a longitude/latitude (null if the point is off the visible window). */
  toScreen(lon: number, lat: number): [number, number] | null {
    const [x, y] = project(this.projection, wrapLon(lon - this.lon0), lat);
    const [sx, sy] = this.mapToScreen(x, y);
    return sx >= -4 && sx <= this.wPx + 4 && sy >= -4 && sy <= this.hPx + 4 ? [sx, sy] : null;
  }

  centerLat(): number {
    const q = unproject(this.projection, 0, this.cy);
    return q ? q[1] : 0;
  }
  centerLon(): number {
    return this.lon0;
  }

  /** Map units per radian of longitude at a latitude (the row's x scale). */
  xScaleAt(lat: number): number {
    const a = project(this.projection, 0, lat)[0];
    const b = project(this.projection, 0.01, lat)[0];
    // near the poles the row shrinks to nothing: do not let a drag spin the world
    return Math.max((b - a) / 0.01, 0.2 * this.xmax / PI);
  }

  /** Drags the map by a pixel delta; (px, py) is where the drag is, which sets the row's x scale. */
  panBy(dx: number, dy: number, px: number, py: number): void {
    const s = this.scale;
    const lat = this.pick(px, py)?.lat ?? this.centerLat();
    this.lon0 = wrapLon(this.lon0 - (dx * s) / this.xScaleAt(lat));
    this.cy += dy * s;
    this.clamp();
  }

  /** Zooms by `factor` about a canvas pixel, keeping the ground under it where it is. */
  zoomAt(factor: number, px: number, py: number): void {
    const before = this.pick(px, py);
    this.zoom = Math.min(MAX_ZOOM, Math.max(1, this.zoom * factor));
    if (before) {
      // choose lon0 and cy so `before` projects to the same pixel again
      const [xt, yt] = this.screenToMap(px, py);
      const xRow = project(this.projection, 0.01, before.lat)[0] - project(this.projection, 0, before.lat)[0];
      const xs = Math.max(xRow / 0.01, 0.2 * this.xmax / PI);
      this.lon0 = wrapLon(before.lon - xt / xs);
      this.cy += project(this.projection, 0, before.lat)[1] - yt;
    }
    this.clamp();
  }

  /** Centres the view on a longitude/latitude. */
  centerOn(lon: number, lat: number): void {
    this.lon0 = wrapLon(lon);
    this.cy = project(this.projection, 0, lat)[1];
    this.clamp();
  }

  reset(): void {
    this.zoom = 1;
    this.cy = 0;
    this.clamp();
  }

  clamp(): void {
    this.zoom = Math.min(MAX_ZOOM, Math.max(1, this.zoom));
    const h = this.hPx * this.scale;
    const lim = Math.max(0, this.ymax - h / 2);
    this.cy = Math.min(lim, Math.max(-lim, this.cy));
    if (h >= 2 * this.ymax) this.cy = 0;
  }
}

export function wrapLon(l: number): number {
  return l - 2 * PI * Math.floor((l + PI) / (2 * PI));
}
