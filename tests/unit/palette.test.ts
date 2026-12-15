import { describe, expect, it } from 'vitest';
import { BIOME_NAMES } from '../../src/sim/climate.ts';
import {
  BIOME_COLORS, PLATE_COLORS, RAMP_DEPTH, RAMP_LAND, RAMP_RAIN, RAMP_TEMP, ZONE, ZONE_COLORS, ZONE_NAMES, climateZone, colorPlates, glslRamp, paletteGlsl, sampleRamp,
} from '../../src/render/palette.ts';
import { rampGradient, tickPos } from '../../src/ui/layers.tsx';

const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('palette', () => {
  it('has a distinct colour for each of the 22 biomes and each climate zone', () => {
    expect(BIOME_COLORS.length).toBe(BIOME_NAMES.length);
    expect(ZONE_COLORS.length).toBe(ZONE_NAMES.length);
    for (const set of [BIOME_COLORS, ZONE_COLORS]) {
      for (let i = 0; i < set.length; i++) for (let j = i + 1; j < set.length; j++) expect(dist(set[i], set[j]), `${i} vs ${j}`).toBeGreaterThan(0.05);
    }
  });
  it('ramps hit their stop colours, clamp at the ends, and stay inside 0..1', () => {
    for (const r of [RAMP_LAND, RAMP_DEPTH, RAMP_TEMP, RAMP_RAIN]) {
      for (const s of r.stops) sampleRamp(r, s[0]).forEach((c, i) => expect(c).toBeCloseTo(s[i + 1], 9));
      const lo = r.stops[0][0], hi = r.stops[r.stops.length - 1][0];
      expect(sampleRamp(r, lo - (r.log ? lo / 2 : 100))).toEqual(sampleRamp(r, lo));
      expect(sampleRamp(r, hi * 3)).toEqual([r.stops[r.stops.length - 1][1], r.stops[r.stops.length - 1][2], r.stops[r.stops.length - 1][3]]);
      for (let k = 0; k <= 50; k++) {
        const v = r.log ? Math.exp(Math.log(lo) + ((Math.log(hi) - Math.log(lo)) * k) / 50) : lo + ((hi - lo) * k) / 50;
        for (const ch of sampleRamp(r, v)) {
          expect(ch).toBeGreaterThanOrEqual(0);
          expect(ch).toBeLessThanOrEqual(1);
        }
      }
    }
  });
  it('the shader ramps are generated from the same tables (stop values appear in the GLSL)', () => {
    const g = paletteGlsl();
    for (const r of [RAMP_LAND, RAMP_DEPTH, RAMP_TEMP, RAMP_RAIN]) {
      const src = glslRamp('t', r);
      for (const s of r.stops) expect(src).toContain(`vec3(${s[1].toFixed(5)}, ${s[2].toFixed(5)}, ${s[3].toFixed(5)})`);
    }
    for (const fn of ['rampLand', 'rampDepth', 'rampTemp', 'rampRain']) expect(g).toContain(`vec3 ${fn}(float v)`);
    expect(g).toContain('BIOME_COL[22]');
    expect(g).toContain('ZONE_COL[15]');
    expect(g).toContain('PLATE_COL[6]');
  });
  it('legends: the gradient bar and tick positions follow the ramp', () => {
    expect(rampGradient(RAMP_TEMP)).toMatch(/^linear-gradient\(90deg, rgb\(/);
    expect(tickPos(RAMP_TEMP, -40)).toBe(0);
    expect(tickPos(RAMP_TEMP, 35)).toBe(1);
    expect(tickPos(RAMP_TEMP, 0)).toBeGreaterThan(0.4);
    // the log rain ramp puts a decade in the middle
    expect(tickPos(RAMP_RAIN, 12 * Math.sqrt(4000 / 12))).toBeCloseTo(0.5, 2);
  });
});

describe('climate zones', () => {
  it('classify the textbook cases', () => {
    expect(climateZone(26, 1.5, 2600, 2.0, false, false, false)).toBe(ZONE.rainforest);
    expect(climateZone(24, 5, 900, 0.8, false, false, false)).toBe(ZONE.savanna);
    expect(climateZone(26, 6, 60, 0.1, false, false, false)).toBe(ZONE.hotDesert);
    expect(climateZone(4, 12, 90, 0.1, false, false, false)).toBe(ZONE.coldDesert);
    expect(climateZone(22, 6, 450, 0.35, false, false, false)).toBe(ZONE.hotSteppe);
    expect(climateZone(16, 6, 700, 0.8, true, false, false)).toBe(ZONE.mediterranean);
    expect(climateZone(12, 7, 1100, 1.3, false, false, false)).toBe(ZONE.oceanic);
    expect(climateZone(8, 16, 800, 1.0, false, false, false)).toBe(ZONE.continental);
    expect(climateZone(-8, 20, 400, 1.0, false, false, false)).toBe(ZONE.subarctic);
    expect(climateZone(-3, 8, 200, 1.0, false, false, false)).toBe(ZONE.tundra);
    expect(climateZone(-20, 12, 100, 1.0, false, false, true)).toBe(ZONE.iceCap);
    expect(climateZone(5, 5, 1000, 1.0, false, true, false)).toBe(ZONE.highland);
  });
  it('is total: every combination returns a valid zone', () => {
    for (let T = -40; T <= 35; T += 5) for (let A = 0; A <= 25; A += 5) for (const P of [10, 200, 800, 2500]) for (const ai of [0, 0.1, 0.5, 1.5]) {
      const z = climateZone(T, A, P, ai, false, false, false);
      expect(z).toBeGreaterThanOrEqual(0);
      expect(z).toBeLessThan(ZONE_NAMES.length);
    }
  });
});

describe('plate colouring', () => {
  const ring = (n: number): Map<number, Set<number>> => {
    const m = new Map<number, Set<number>>();
    for (let i = 0; i < n; i++) m.set(i, new Set([(i + 1) % n, (i + n - 1) % n]));
    return m;
  };
  it('never gives neighbours the same colour and uses only the palette', () => {
    for (const n of [3, 5, 8, 12]) {
      const nb = ring(n);
      const c = colorPlates(nb, new Map());
      for (const [id, s] of nb) {
        expect(c.get(id)).toBeLessThan(PLATE_COLORS.length);
        for (const o of s) expect(c.get(o)).not.toBe(c.get(id));
      }
    }
  });
  it('keeps existing colours stable when a plate splits or disappears', () => {
    const nb = ring(6);
    const prev = colorPlates(nb, new Map());
    const before = new Map(prev);
    // plate 6 appears between 5 and 0; plate 3 vanishes
    nb.get(5)!.add(6); nb.get(0)!.add(6); nb.set(6, new Set([5, 0]));
    nb.delete(3); nb.get(2)!.delete(3); nb.get(4)!.delete(3);
    const next = colorPlates(nb, prev);
    for (const id of [0, 1, 2, 4, 5]) expect(next.get(id)).toBe(before.get(id));
    expect(next.has(3)).toBe(false);
    expect(next.get(6)).not.toBe(next.get(5));
    expect(next.get(6)).not.toBe(next.get(0));
  });
});
