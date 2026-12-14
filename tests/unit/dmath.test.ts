import { describe, expect, it } from 'vitest';
import * as d from '../../src/sim/dmath.ts';

function rel(a: number, b: number): number {
  return Math.abs(a - b) / Math.max(1e-300, Math.abs(b), 1e-12);
}

describe('deterministic math', () => {
  it('sin/cos/tan match Math within 1e-14 on simulation ranges', () => {
    for (let i = -2000; i <= 2000; i++) {
      const x = i * 0.0173;
      expect(Math.abs(d.dsin(x) - Math.sin(x))).toBeLessThan(2e-15);
      expect(Math.abs(d.dcos(x) - Math.cos(x))).toBeLessThan(2e-15);
    }
    expect(Math.abs(d.dtan(0.7) - Math.tan(0.7))).toBeLessThan(1e-14);
  });
  it('exp/log/pow are accurate', () => {
    for (let i = -400; i <= 400; i++) {
      const x = i * 0.37;
      expect(rel(d.dexp(x), Math.exp(x))).toBeLessThan(2e-15);
    }
    for (const x of [1e-300, 1e-10, 0.001, 0.5, 1, 1.5, 2, 10, 12345.678, 1e100, 4.9e-324]) {
      expect(Math.abs(d.dlog(x) - Math.log(x))).toBeLessThan(1e-13 * Math.max(1, Math.abs(Math.log(x))));
    }
    expect(d.dpow(2, 10)).toBe(1024);
    expect(rel(d.dpow(3.7, 2.2), Math.pow(3.7, 2.2))).toBeLessThan(1e-14);
    expect(rel(d.dcbrt(27), 3)).toBeLessThan(1e-15);
  });
  it('atan2/asin/acos cover all quadrants', () => {
    for (let i = 0; i < 360; i++) {
      const a = (i * Math.PI) / 180 - Math.PI + 0.001;
      const y = Math.sin(a) * 3, x = Math.cos(a) * 3;
      expect(Math.abs(d.datan2(y, x) - Math.atan2(y, x))).toBeLessThan(1e-14);
    }
    for (let i = -100; i <= 100; i++) {
      const x = i / 100;
      expect(Math.abs(d.dasin(x) - Math.asin(x))).toBeLessThan(1e-14);
      expect(Math.abs(d.dacos(x) - Math.acos(x))).toBeLessThan(1e-14);
    }
    expect(d.datan2(0, -1)).toBeCloseTo(Math.PI, 15);
    expect(d.datan2(1, 0)).toBeCloseTo(Math.PI / 2, 15);
  });
  it('handles special values', () => {
    expect(Number.isNaN(d.dsin(Infinity))).toBe(true);
    expect(d.dexp(1000)).toBe(Infinity);
    expect(d.dexp(-1000)).toBe(0);
    expect(d.dlog(0)).toBe(-Infinity);
    expect(Number.isNaN(d.dlog(-1))).toBe(true);
  });
});
