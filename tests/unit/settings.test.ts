import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/sim/rng.ts';
import {
  PRESETS, SIZES, SLIDER_RANGE, STARTS, applyPreset, defaultSettings, encodeSettings, normalizeCode, parseWorldCode,
  planetParams, seedFromEntropy, seedToWords, worldCode, type WorldSettings,
} from '../../src/sim/settings.ts';

describe('settings and seed codes', () => {
  it('round-trips random settings through the share code', () => {
    const r = new Rng(77);
    for (let i = 0; i < 300; i++) {
      const s: WorldSettings = {
        seed: seedFromEntropy(r.u32(), r.u32()),
        size: SIZES[r.int(SIZES.length)],
        start: STARTS[r.int(STARTS.length)],
        preset: PRESETS[r.int(PRESETS.length)],
        magic: 0, oddness: 0, suns: 1, moons: 0, gravity: 0, tilt: 0, ocean: 0, dayLength: 0, planetSize: 0, harshness: 0,
      };
      for (const [k, [lo, hi]] of Object.entries(SLIDER_RANGE)) (s as unknown as Record<string, number>)[k] = lo + r.int(hi - lo + 1);
      const code = worldCode(s);
      expect(code.length).toBe(20);
      expect(parseWorldCode(code)).toEqual(s);
      expect(parseWorldCode(code.toLowerCase())).toEqual(s);
    }
  });
  it('detects a typo with the checksum', () => {
    const s = defaultSettings('7KQ2MZ4P');
    const code = encodeSettings(s);
    const bad = code.slice(0, 5) + (code[5] === 'A' ? 'B' : 'A') + code.slice(6);
    expect(() => parseWorldCode(`7KQ2MZ4P-${bad}`)).toThrow();
  });
  it('normalizes ambiguous characters and maps seeds to 40 bits', () => {
    expect(normalizeCode('o1il')).toBe('0111');
    const w = seedToWords('ZZZZZZZZ');
    expect(w.lo).toBe(0xffffffff);
    expect(w.hi).toBe(0xff);
  });
  it('realistic preset gives Earth-like parameters', () => {
    const p = planetParams(applyPreset(defaultSettings('00000001'), 'realistic'));
    expect(p.gravity).toBeCloseTo(1, 6);
    expect(p.radiusEarth).toBeCloseTo(1, 6);
    expect(p.dayHours).toBeCloseTo(24, 6);
    expect(p.tiltDeg).toBe(24);
    expect(p.oceanFraction).toBeCloseTo(0.71, 2);
    expect(p.harshness).toBeCloseTo(0.667, 2);
  });
  it('random preset is a pure function of the seed', () => {
    const a = applyPreset(defaultSettings('ABCDEFGH'), 'random');
    const b = applyPreset(defaultSettings('ABCDEFGH'), 'random');
    expect(a).toEqual(b);
  });
});
