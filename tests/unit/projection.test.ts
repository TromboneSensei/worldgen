import { describe, expect, it } from 'vitest';
import { PROJECTION_ORDER, PROJECTIONS, dirOf, halfWidthAt, project, unproject } from '../../src/render/projection.ts';

const PI = Math.PI;
describe('flat projections', () => {
  for (const id of PROJECTION_ORDER) {
    it(`${id}: inverse undoes forward over the whole sphere`, () => {
      let worst = 0;
      for (let i = 0; i <= 72; i++) {
        for (let j = 0; j <= 36; j++) {
          const lon = -PI + (2 * PI * i) / 72 * 0.9999, lat = -PI / 2 + (PI * j) / 36 * 0.9999 + 0.00005;
          const [x, y] = project(id, lon, lat);
          const back = unproject(id, x, y);
          expect(back, `${id} ${lon} ${lat}`).not.toBeNull();
          const [l2, p2] = back!;
          worst = Math.max(worst, Math.abs(l2 - lon) * Math.cos(lat), Math.abs(p2 - lat));
        }
      }
      expect(worst).toBeLessThan(1e-6);
    });
    it(`${id}: points outside the outline do not invert`, () => {
      const { xmax, ymax } = PROJECTIONS[id];
      expect(unproject(id, 0, ymax * 1.05)).toBeNull();
      expect(unproject(id, xmax * 1.05, 0)).toBeNull();
      // the outline's corners are empty for the oval projections
      if (id === 'equalEarth' || id === 'mollweide' || id === 'robinson') expect(unproject(id, xmax * 0.98, ymax * 0.98)).toBeNull();
    });
    it(`${id}: extents match the poles and the antimeridian`, () => {
      const { xmax, ymax } = PROJECTIONS[id];
      expect(project(id, PI, 0)[0]).toBeCloseTo(xmax, 12);
      expect(project(id, 0, PI / 2)[1]).toBeCloseTo(ymax, 12);
      expect(halfWidthAt(id, 0)).toBeCloseTo(xmax, 12);
      expect(project(id, 0.3, 0)[1]).toBeCloseTo(0, 12);
    });
  }
  for (const id of ['equalEarth', 'mollweide'] as const) {
    it(`${id} is equal-area: the Jacobian equals cos(lat)`, () => {
      const h = 1e-5;
      for (const lat of [-1.4, -0.9, -0.3, 0.0, 0.4, 1.0, 1.45]) {
        for (const lon of [-2.5, -1, 0.2, 2.2]) {
          const [x1, y1] = project(id, lon + h, lat), [x0, y0] = project(id, lon - h, lat);
          const [x3, y3] = project(id, lon, lat + h), [x2, y2] = project(id, lon, lat - h);
          const J = ((x1 - x0) * (y3 - y2) - (x3 - x2) * (y1 - y0)) / (4 * h * h);
          expect(J).toBeCloseTo(Math.cos(lat), 4);
        }
      }
    });
  }
  it('Equal Earth matches its published corner values (R = 1)', () => {
    expect(project('equalEarth', PI, 0)[0]).toBeCloseTo(2.7066, 3);
    expect(project('equalEarth', 0, PI / 2)[1]).toBeCloseTo(1.3173, 3);
    expect(PROJECTIONS.mollweide.xmax).toBeCloseTo(2 * Math.SQRT2, 9);
    expect(PROJECTIONS.robinson.xmax / PROJECTIONS.robinson.ymax).toBeCloseTo((0.8487 * PI) / 1.3523, 9);
  });
  it('dirOf is a unit vector with z toward the pole', () => {
    const d = dirOf(0.7, 0.4);
    expect(Math.hypot(...d)).toBeCloseTo(1, 12);
    expect(d[2]).toBeCloseTo(Math.sin(0.4), 12);
  });
});
