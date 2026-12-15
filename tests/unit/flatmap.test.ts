import { describe, expect, it } from 'vitest';
import { FlatMapView, MAX_ZOOM, wrapLon } from '../../src/render/flatmap.ts';
import { PROJECTION_ORDER, PROJECTIONS, project, unproject } from '../../src/render/projection.ts';

const view = (id = PROJECTION_ORDER[0], w = 900, h = 500): FlatMapView => {
  const v = new FlatMapView();
  v.setSize(w, h);
  v.setProjection(id);
  return v;
};
const D = Math.PI / 180;

describe('flat map view', () => {
  it('fits the whole map at zoom 1, centred, for every projection', () => {
    for (const id of PROJECTION_ORDER) {
      const v = view(id);
      const [x0, y0, w, h] = v.window();
      const info = PROJECTIONS[id];
      expect(x0 + w / 2).toBeCloseTo(0, 9);
      expect(w).toBeGreaterThanOrEqual(2 * info.xmax - 1e-9);
      expect(h).toBeGreaterThanOrEqual(2 * info.ymax - 1e-9);
      // the equator's mid-point is the middle of the canvas
      const p = v.toScreen(0, 0)!;
      expect(p[0]).toBeCloseTo(450, 3);
      expect(p[1]).toBeCloseTo(250, 3);
    }
  });
  it('pick and toScreen are inverse', () => {
    for (const id of PROJECTION_ORDER) {
      const v = view(id);
      v.zoomAt(3, 300, 200);
      v.panBy(40, -25, 450, 250);
      for (const [lon, lat] of [[10, 20], [-120, 45], [75, -30], [170, 5], [-5, -50]]) {
        const s = v.toScreen(lon * D, lat * D);
        if (!s) continue;
        const q = v.pick(s[0], s[1])!;
        expect(q).not.toBeNull();
        expect(wrapLon(q.lon - lon * D)).toBeCloseTo(0, 5);
        expect(q.lat).toBeCloseTo(lat * D, 5);
      }
    }
  });
  it('picks nothing outside the outline of a rounded projection, everything on the rectangle one', () => {
    const v = view('mollweide');
    expect(v.pick(2, 2)).toBeNull();
    expect(v.pick(450, 250)).not.toBeNull();
    const r = view('equirect', 1000, 500);
    expect(r.pick(2, 2)).not.toBeNull();
  });
  it('panning sideways turns the central meridian and wraps without a seam', () => {
    const v = view();
    const before = v.pick(450, 250)!;
    v.panBy(-100, 0, 450, 250);
    const after = v.pick(450, 250)!;
    expect(after.lon).toBeGreaterThan(before.lon);
    for (let i = 0; i < 400; i++) v.panBy(-60, 0, 450, 250);
    expect(Math.abs(v.lon0)).toBeLessThanOrEqual(Math.PI + 1e-9);
    // the same ground stays under the cursor while the world turns: dragging by the width of the equator once round returns
    const v2 = view('equirect', 1000, 500);
    const start = v2.pick(500, 250)!.lon;
    v2.panBy(-1000, 0, 500, 250); // one full width at zoom 1 is 360°
    expect(Math.abs(wrapLon(v2.pick(500, 250)!.lon - start))).toBeLessThan(1e-6);
  });
  it('a drag moves the ground with the finger (the point grabbed stays under it)', () => {
    const v = view('equirect', 1000, 500);
    v.zoomAt(4, 500, 250);
    const grab = v.pick(400, 250)!;
    v.panBy(120, 0, 400, 250);
    const moved = v.pick(520, 250)!;
    expect(wrapLon(moved.lon - grab.lon)).toBeCloseTo(0, 4);
  });
  it('zooming about a pixel keeps the ground under that pixel', () => {
    for (const id of PROJECTION_ORDER) {
      const v = view(id);
      for (const [px, py, f] of [[300, 180, 2], [600, 300, 1.7], [450, 250, 3]] as const) {
        const b = v.pick(px, py);
        if (!b) continue;
        v.zoomAt(f, px, py);
        const a = v.pick(px, py)!;
        expect(a).not.toBeNull();
        // the clamp may nudge it at the map edge, so allow a pixel's worth
        expect(Math.abs(wrapLon(a.lon - b.lon))).toBeLessThan(0.02 / v.zoom + 1e-3);
        expect(Math.abs(a.lat - b.lat)).toBeLessThan(0.02 / v.zoom + 1e-3);
      }
    }
  });
  it('zoom and vertical pan are clamped; reset returns to the fitted view', () => {
    const v = view();
    v.zoomAt(1e6, 450, 250);
    expect(v.zoom).toBe(MAX_ZOOM);
    v.zoomAt(1e-9, 450, 250);
    expect(v.zoom).toBe(1);
    v.zoomAt(8, 450, 250);
    for (let i = 0; i < 100; i++) v.panBy(0, 500, 450, 250);
    const [, y0, , h] = v.window();
    expect(y0 + h).toBeLessThanOrEqual(PROJECTIONS[v.projection].ymax + 1e-9);
    for (let i = 0; i < 200; i++) v.panBy(0, -500, 450, 250);
    expect(v.window()[1]).toBeGreaterThanOrEqual(-PROJECTIONS[v.projection].ymax - 1e-9);
    v.reset();
    expect(v.zoom).toBe(1);
    expect(v.cy).toBe(0);
  });
  it('switching projection keeps the centre latitude; centerOn lands the place mid-screen', () => {
    const v = view('equalEarth');
    v.zoomAt(5, 450, 250);
    v.centerOn(30 * D, 50 * D);
    expect(v.centerLat()).toBeCloseTo(50 * D, 5);
    v.setProjection('mollweide');
    expect(v.centerLat()).toBeCloseTo(50 * D, 5);
    const s = v.toScreen(30 * D, 50 * D)!;
    expect(s[0]).toBeCloseTo(450, 2);
    expect(s[1]).toBeCloseTo(250, 2);
  });
  it('the projections round-trip', () => {
    for (const id of PROJECTION_ORDER) for (const lon of [-170, -60, 0, 33, 160]) for (const lat of [-80, -40, 0, 25, 70]) {
      const [x, y] = project(id, lon * D, lat * D);
      const q = unproject(id, x, y)!;
      expect(q[0]).toBeCloseTo(lon * D, 4);
      expect(q[1]).toBeCloseTo(lat * D, 4);
    }
  });
});
