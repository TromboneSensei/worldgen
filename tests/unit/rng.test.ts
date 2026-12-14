import { describe, expect, it } from 'vitest';
import { Rng, fbm3, hash32, streamKey, valueNoise3 } from '../../src/sim/rng.ts';

describe('xoshiro128**', () => {
  it('matches the reference sequence for state [1,2,3,4]', () => {
    const r = new Rng(0);
    r.setState([1, 2, 3, 4]);
    expect([r.u32(), r.u32(), r.u32()]).toEqual([11520, 0, 5927040]);
  });
  it('is reproducible and state round-trips', () => {
    const a = Rng.stream({ lo: 123, hi: 4 }, 'x');
    const b = Rng.stream({ lo: 123, hi: 4 }, 'x');
    for (let i = 0; i < 1000; i++) expect(a.u32()).toBe(b.u32());
    const s = a.getState();
    const c = new Rng(0);
    c.setState(s);
    for (let i = 0; i < 100; i++) expect(c.u32()).toBe(a.u32());
  });
  it('separates streams by name and seed', () => {
    expect(streamKey({ lo: 1, hi: 0 }, 'a')).not.toBe(streamKey({ lo: 1, hi: 0 }, 'b'));
    expect(streamKey({ lo: 1, hi: 0 }, 'a')).not.toBe(streamKey({ lo: 1, hi: 1 }, 'a'));
  });
  it('produces sane uniform and normal statistics', () => {
    const r = new Rng(42);
    let s = 0, s2 = 0, n = 0, n2 = 0;
    for (let i = 0; i < 20000; i++) {
      const u = r.float();
      expect(u >= 0 && u < 1).toBe(true);
      s += u;
      s2 += u * u;
      const z = r.normal();
      n += z;
      n2 += z * z;
    }
    expect(Math.abs(s / 20000 - 0.5)).toBeLessThan(0.01);
    expect(Math.abs(n / 20000)).toBeLessThan(0.03);
    expect(Math.abs(n2 / 20000 - 1)).toBeLessThan(0.05);
  });
});

describe('counter hash and noise', () => {
  it('hash32 is a pure function with good spread', () => {
    expect(hash32(1, 2, 3, 4)).toBe(hash32(1, 2, 3, 4));
    const seen = new Set<number>();
    // 5000 draws into 4096 buckets: an ideal hash fills 4096*(1-e^(-5000/4096)) = 2888 of them
    for (let i = 0; i < 5000; i++) seen.add(hash32(7, i) >>> 20);
    expect(seen.size).toBeGreaterThan(2820);
    expect(seen.size).toBeLessThan(2960);
  });
  it('value noise is bounded and continuous', () => {
    for (let i = 0; i < 200; i++) {
      const x = i * 0.137;
      const v = valueNoise3(x, 0.3, 0.9, 5);
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
      expect(Math.abs(valueNoise3(x + 1e-6, 0.3, 0.9, 5) - v)).toBeLessThan(1e-4);
    }
    expect(Math.abs(fbm3(0.1, 0.2, 0.3, 9, 4))).toBeLessThanOrEqual(1);
  });
});
