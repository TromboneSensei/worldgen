import { describe, expect, it } from 'vitest';
import { getGrid } from '../../src/sim/grid.ts';
import { solveCurrents } from '../../src/sim/currents.ts';

const DEG = Math.PI / 180;
/** Winds of a three-cell circulation: trades below 30°, westerlies 30–60°, polar easterlies above. */
function winds(g: ReturnType<typeof getGrid>) {
  const e = new Float32Array(g.N), n = new Float32Array(g.N);
  for (let c = 0; c < g.N; c++) {
    const lat = Math.abs(g.lat[c]) / DEG;
    // −sin-like: easterly at 15°, westerly at 45°, easterly at 75°
    e[c] = lat < 30 ? -6 * Math.sin((lat / 30) * Math.PI) : lat < 60 ? 8 * Math.sin(((lat - 30) / 30) * Math.PI) : -4 * Math.sin(((lat - 60) / 30) * Math.PI);
  }
  return { e, n };
}

describe('ocean currents (wind-driven gyres)', () => {
  const g = getGrid(32);
  // one basin 90° wide between two coast strips (|lon| < 6° and 94° < lon < 106°), the rest sea
  const sea = new Uint8Array(g.N);
  for (let c = 0; c < g.N; c++) {
    const lon = g.lon[c] / DEG;
    sea[c] = (Math.abs(lon) < 6 || (lon > 94 && lon < 106)) ? 0 : 1;
  }
  const { e, n } = winds(g);
  const f = solveCurrents(g, sea, e, n);

  it('converges and is deterministic', () => {
    expect(f.iterations).toBeLessThan(700);
    const f2 = solveCurrents(g, sea, e, n);
    expect(Array.from(f2.u.slice(0, 500))).toEqual(Array.from(f.u.slice(0, 500)));
    expect(Number.isFinite(f.max)).toBe(true);
    expect(f.max).toBeGreaterThan(0.2);
    expect(f.max).toBeLessThanOrEqual(2.5 + 1e-6);
  });
  it('there is no current on land and none through a coast', () => {
    for (let c = 0; c < g.N; c++) if (!sea[c]) expect(f.u[c] === 0 && f.v[c] === 0).toBe(true);
  });
  it('the subtropical gyre turns clockwise in the north and anticlockwise in the south, with a western boundary current', () => {
    // basin between 6° and 94° of longitude: west coast at 6°, east coast at 94°
    const stat = (latLo: number, latHi: number, lonLo: number, lonHi: number, pick: (c: number) => number) => {
      let sum = 0, cnt = 0, peak = 0;
      for (let c = 0; c < g.N; c++) {
        const lat = g.lat[c] / DEG, lon = g.lon[c] / DEG;
        if (lat < latLo || lat > latHi || lon < lonLo || lon > lonHi || !sea[c]) continue;
        const x = pick(c);
        sum += x;
        cnt++;
        if (Math.abs(x) > Math.abs(peak)) peak = x;
      }
      return { mean: sum / cnt, peak };
    };
    const v = (c: number) => f.v[c];
    const westN = stat(18, 42, 6, 18, v), eastN = stat(18, 42, 82, 94, v);
    expect(westN.peak).toBeGreaterThan(0); // northward on the western side
    expect(eastN.mean).toBeLessThan(0); // southward on the eastern side
    expect(Math.abs(westN.peak)).toBeGreaterThan(1.8 * Math.abs(eastN.peak)); // western intensification
    const westS = stat(-42, -18, 6, 18, v), eastS = stat(-42, -18, 82, 94, v);
    expect(westS.peak).toBeLessThan(0); // mirrored in the south
    expect(eastS.mean).toBeGreaterThan(0);
    expect(Math.abs(westS.peak)).toBeGreaterThan(1.8 * Math.abs(eastS.peak));
  });
  it('the trade-wind current runs west and the westerly drift east, on the flanks of each gyre', () => {
    const band = (latLo: number, latHi: number) => {
      let sum = 0, cnt = 0;
      for (let c = 0; c < g.N; c++) {
        const lat = Math.abs(g.lat[c]) / DEG, lon = g.lon[c] / DEG;
        if (lat >= latLo && lat <= latHi && lon > 30 && lon < 70 && sea[c]) {
          sum += f.u[c];
          cnt++;
        }
      }
      return sum / cnt;
    };
    expect(band(10, 22)).toBeLessThan(0);
    expect(band(36, 48)).toBeGreaterThan(0);
  });
  it('warm start reaches the same field in far fewer iterations', () => {
    const w = solveCurrents(g, sea, e, n, f.psi);
    expect(w.iterations).toBeLessThan(f.iterations * 0.3 + 5);
    let d = 0;
    for (let c = 0; c < g.N; c++) d = Math.max(d, Math.abs(w.u[c] - f.u[c]), Math.abs(w.v[c] - f.v[c]));
    expect(d).toBeLessThan(0.05 * f.max);
  });
});
