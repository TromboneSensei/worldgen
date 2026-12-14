import { describe, expect, it } from 'vitest';
import { chooseTier, deviceScore, effectiveConfig, tierConfig, TIERS, type Probe } from '../../src/app/tiers.ts';
import { SIZE_FREQ } from '../../src/sim/settings.ts';
import { cellCount } from '../../src/sim/grid.ts';

const chromebook: Probe = { family: 'desktop', cores: 4, memGB: 8, cpuScore: 1.0, gpuScore: 1.0, pixels: 1366 * 768 };
const pixel9a: Probe = { family: 'phone', cores: 8, memGB: 8, cpuScore: 1.1, gpuScore: 0.9, pixels: 412 * 915 * 6.25 };
const gamingPc: Probe = { family: 'desktop', cores: 16, memGB: 8, cpuScore: 2.5, gpuScore: 6, pixels: 1920 * 1080 };

describe('device tiers', () => {
  it('reference devices land on their documented tiers', () => {
    expect(chooseTier(chromebook)).toBe('desktop-low');
    expect(chooseTier(pixel9a)).toBe('phone-mid');
    expect(chooseTier(gamingPc)).toBe('desktop-high');
    expect(chooseTier({ ...chromebook, gpuScore: 2.5, cpuScore: 1.8 })).toBe('desktop-mid');
    expect(chooseTier({ ...pixel9a, gpuScore: 0.2, cpuScore: 0.4, cores: 4, memGB: 3 })).toBe('phone-low');
  });
  it('score formula matches the design', () => {
    expect(deviceScore(chromebook)).toBeCloseTo(0.5 + 0.3 + 0.05 + 0.1, 10);
  });
  it('tier numbers are concrete and ordered', () => {
    const order = ['phone-low', 'phone-mid', 'phone-high', 'desktop-low', 'desktop-mid', 'desktop-high'] as const;
    const cells = order.map((t) => cellCount(SIZE_FREQ[TIERS[t].worldSize]));
    for (let i = 1; i < cells.length; i++) expect(cells[i]).toBeGreaterThanOrEqual(cells[i - 1]);
    const px = order.map((t) => TIERS[t].lodPx);
    expect(px).toEqual([7, 6, 5, 5, 4, 3]);
    expect(cellCount(SIZE_FREQ[TIERS['desktop-low'].worldSize])).toBe(40962);
  });
  it('helpers never exceed the cores and overrides win', () => {
    expect(tierConfig('desktop-high', 4).helpers).toBe(2);
    expect(tierConfig('phone-mid', 2).helpers).toBe(1);
    const c = effectiveConfig(chromebook, { worldSize: 'XS', maxDpr: 1 });
    expect(c.auto).toBe('desktop-low');
    expect(c.worldSize).toBe('XS');
    expect(c.maxDpr).toBe(1);
    expect(effectiveConfig(chromebook, { tier: 'desktop-high' }).worldSize).toBe('XL');
  });
});
