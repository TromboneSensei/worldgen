import { describe, expect, it } from 'vitest';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { FORMAT_MIN, FORMAT_VERSION, deserializeWorld, serializeWorld } from '../../src/sim/serialize.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';

describe('save / load', () => {
  it('round-trips exactly and continues bit-identically', async () => {
    const exec = new InlineExecutor();
    const a = await Simulation.create(defaultSettings('SAVELOAD', 'XS'), exec);
    await a.advanceTo(120e6);
    const fp = a.fingerprint();
    const bytes = serializeWorld(a.world);
    const w2 = deserializeWorld(bytes.slice(0));
    const b = Simulation.fromWorld(w2, exec);
    expect(b.fingerprint()).toBe(fp);
    // re-serializing gives the same bytes
    expect(Buffer.from(serializeWorld(w2)).equals(Buffer.from(bytes))).toBe(true);
    await a.advanceTo(200e6);
    await b.advanceTo(200e6);
    expect(b.fingerprint()).toBe(a.fingerprint());
    await a.settle();
    await b.settle();
    expect(Buffer.from(b.world.f.precip.buffer).equals(Buffer.from(a.world.f.precip.buffer))).toBe(true);
  });
  it('rejects foreign data', () => {
    expect(() => deserializeWorld(new ArrayBuffer(16))).toThrow();
  });
  it('rejects saves from an older format with a clear message', async () => {
    const a = await Simulation.create(defaultSettings('OLDSAVE1', 'T'), new InlineExecutor());
    const bytes = serializeWorld(a.world);
    new DataView(bytes).setUint32(4, FORMAT_MIN - 1, true);
    expect(() => deserializeWorld(bytes)).toThrow(/older version of Worldgen.*new world from the same seed code/);
  });
  it('still loads the previous format (format 3 is format 4 without peoples)', async () => {
    const a = await Simulation.create(defaultSettings('OLDSAVE2', 'T'), new InlineExecutor());
    const bytes = serializeWorld(a.world);
    new DataView(bytes).setUint32(4, FORMAT_VERSION - 1, true);
    expect(FORMAT_MIN).toBe(FORMAT_VERSION - 1);
    expect(deserializeWorld(bytes).peoples).toBeNull();
  });
});

describe('entity references', () => {
  it('round-trip through their text form and reject malformed ones', async () => {
    const { refKey, parseRefKey } = await import('../../src/sim/events.ts');
    for (const r of [{ kind: 'polity', id: 0 }, { kind: 'settlement', id: 35 }, { kind: 'person', id: 1234567 }] as const) {
      expect(parseRefKey(refKey(r))).toEqual(r);
    }
    expect(refKey({ kind: 'polity', id: 100 })).toBe('polity:2s');
    for (const bad of ['polity', 'polity:', 'dragon:1', 'polity:-1', 'Polity:1', 'polity:1:2']) expect(parseRefKey(bad)).toBeNull();
  });
});
