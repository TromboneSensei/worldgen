// The layer registry (DESIGN.md §5.5): every mode has a legend, presets and persistence behave,
// the tier caps never starve a base's implied overlays, and the registry is the one place later
// milestones add their own layers.
import { describe, expect, it } from 'vitest';
import {
  BASES, BASE_BY_ID, BUILTIN_PRESETS, DEFAULT_LAYERS, OVERLAYS, OVERLAY_BY_ID, OVERLAY_KEY_ORDER, activeLayers, layerCaps, layerRequest, loadLayerState,
  loadUserPresets, normalizeLayers, saveLayerState, saveUserPresets, setOpacity, toggleOverlay, withBase, withUserPreset,
} from '../../src/render/layers.ts';
import { TIER_ORDER } from '../../src/app/tiers.ts';

class MemStore {
  m = new Map<string, string>();
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
}

describe('registry', () => {
  it('has unique ids and a legend for every base and overlay', () => {
    expect(new Set(BASES.map((b) => b.id)).size).toBe(BASES.length);
    expect(new Set(OVERLAYS.map((o) => o.id)).size).toBe(OVERLAYS.length);
    for (const b of BASES) expect(b.legend, b.id).toBeTruthy();
    for (const o of OVERLAYS) {
      expect(o.legend, o.id).toBeTruthy();
      expect(o.defaultOpacity).toBeGreaterThan(0);
      expect(o.defaultOpacity).toBeLessThanOrEqual(1);
    }
  });
  it('covers every physical and climate mode the spec lists', () => {
    const bases = BASES.map((b) => b.id);
    for (const id of ['natural', 'elevation', 'relief', 'depth', 'temperature', 'precipitation', 'biome', 'zones', 'plates']) expect(bases).toContain(id);
    const ov = OVERLAYS.map((o) => o.id);
    for (const id of ['boundaries', 'plateArrows', 'volcanoes', 'seismic', 'rivers', 'lakes', 'ice', 'wind', 'currents', 'clouds', 'isotherms', 'tempFill', 'rainFill', 'zonesFill'])
      expect(ov, id).toContain(id);
  });
  it('base shader modes are distinct unless a base is implied-fill over relief', () => {
    const seen = new Map<number, string[]>();
    for (const b of BASES) seen.set(b.mode, [...(seen.get(b.mode) ?? []), b.id]);
    for (const [mode, ids] of seen) if (ids.length > 1) for (const id of ids) expect(mode === 7 && (id === 'relief' || BASE_BY_ID[id].implies), id).toBeTruthy();
  });
  it('implied overlays exist and shortcut keys point at real overlays', () => {
    for (const b of BASES) for (const im of b.implies ?? []) expect(OVERLAY_BY_ID[im.id], im.id).toBeTruthy();
    for (const id of OVERLAY_KEY_ORDER) expect(OVERLAY_BY_ID[id], id).toBeTruthy();
    expect(OVERLAY_KEY_ORDER.length).toBeLessThanOrEqual(9);
  });
});

describe('state', () => {
  it('normalises junk: unknown ids dropped, opacity clamped, registry order, no duplicates', () => {
    const s = normalizeLayers({ base: 'nope' as never, overlays: [{ id: 'wind', opacity: 4 }, { id: 'x', opacity: 1 }, { id: 'rivers', opacity: -1 }, { id: 'wind', opacity: 0.2 }], view: 'flat', projection: 'junk' as never });
    expect(s.base).toBe('natural');
    expect(s.overlays.map((o) => o.id)).toEqual(['rivers', 'wind']);
    expect(s.overlays[0].opacity).toBe(0);
    expect(s.overlays[1].opacity).toBe(1);
    expect(s.view).toBe('flat');
    expect(s.projection).toBe('equalEarth');
  });
  it('toggles overlays on and off with their default opacity and sets opacity', () => {
    let s = normalizeLayers({ base: 'relief', overlays: [] });
    s = toggleOverlay(s, 'volcanoes');
    expect(s.overlays).toEqual([{ id: 'volcanoes', opacity: OVERLAY_BY_ID.volcanoes.defaultOpacity }]);
    s = setOpacity(s, 'volcanoes', 0.3);
    expect(s.overlays[0].opacity).toBe(0.3);
    s = toggleOverlay(s, 'volcanoes');
    expect(s.overlays).toEqual([]);
    expect(withBase(s, 'zones').base).toBe('zones');
    expect(toggleOverlay(s, 'nonsense')).toBe(s);
  });
});

describe('tier caps', () => {
  const many = normalizeLayers({ base: 'natural', overlays: OVERLAYS.map((o) => ({ id: o.id, opacity: 0.5 })) });
  it('limit fills, lines, glyphs and flows per tier and report what was left out', () => {
    for (const tier of TIER_ORDER) {
      const caps = layerCaps(tier);
      const a = activeLayers(many, caps);
      expect(a.fills.length).toBeLessThanOrEqual(caps.fills);
      expect(a.lines.length).toBeLessThanOrEqual(caps.lines);
      expect(a.glyphs.length).toBeLessThanOrEqual(caps.glyphs);
      expect(a.flows.length).toBeLessThanOrEqual(caps.flows);
      const drawn = a.fills.length + a.lines.length + a.glyphs.length + a.flows.length + a.shaders.length + a.labels.length;
      expect(drawn + a.hidden.length).toBe(OVERLAYS.length);
    }
    const phone = activeLayers(many, layerCaps('phone-low'));
    const desk = activeLayers(many, layerCaps('desktop-high'));
    expect(desk.fills.length).toBeGreaterThan(phone.fills.length);
  });
  it('shader overlays are free, and a base always keeps its implied overlays', () => {
    const s = normalizeLayers({ base: 'plates', overlays: [{ id: 'crust', opacity: 1 }, { id: 'ice', opacity: 1 }, { id: 'contours', opacity: 1 }] });
    const a = activeLayers(s, layerCaps('phone-low'));
    expect(a.shaders.map((x) => x.def.id).sort()).toEqual(['contours', 'ice']);
    expect(a.fills.map((x) => x.def.id)).toContain('plateTint');
    expect(a.lines.map((x) => x.def.id)).toContain('boundaries');
    // the user's own fill still gets the cap (one on a low phone), not squeezed out by the implied one
    expect(a.fills.map((x) => x.def.id)).toContain('crust');
  });
  it('a request lists what the worker must build, never the rivers (they ship with every frame)', () => {
    const s = normalizeLayers({ base: 'zones', overlays: [{ id: 'rivers', opacity: 1 }, { id: 'currents', opacity: 1 }, { id: 'wind', opacity: 1 }, { id: 'volcanoes', opacity: 1 }, { id: 'isotherms', opacity: 1 }] });
    const r = layerRequest(activeLayers(s, layerCaps('desktop-high')));
    expect(r.lines).toEqual(['isotherms']);
    expect(r.flows).toEqual(['currents']);
    expect(r.glyphs).toEqual(['volcanoes']);
    expect(r.fills).toEqual(['zonesFill']);
  });
});

describe('presets and persistence', () => {
  it('every built-in preset is valid and survives normalisation unchanged', () => {
    expect(BUILTIN_PRESETS.length).toBeGreaterThanOrEqual(5);
    for (const p of BUILTIN_PRESETS) {
      expect(normalizeLayers(p.state)).toEqual(p.state);
      expect(p.state.overlays.length, p.id).toBeGreaterThan(0);
    }
  });
  it('saves and restores the layer state and user presets; unreadable data falls back', () => {
    const st = new MemStore();
    const s = normalizeLayers({ base: 'temperature', overlays: [{ id: 'wind', opacity: 0.4 }], view: 'flat', projection: 'mollweide', flatLight: false });
    saveLayerState(st, s);
    expect(loadLayerState(st)).toEqual(s);
    st.setItem('worldgen.layers.v1', '{broken');
    expect(loadLayerState(st)).toEqual(normalizeLayers(DEFAULT_LAYERS));
    expect(loadLayerState(null)).toEqual(normalizeLayers(DEFAULT_LAYERS));
    let list = withUserPreset([], 'My coast', s);
    list = withUserPreset(list, 'my coast', { ...s, base: 'relief' }); // same name: replaced
    list = withUserPreset(list, 'Other', s);
    expect(list.map((p) => p.name)).toEqual(['my coast', 'Other']);
    expect(new Set(list.map((p) => p.id)).size).toBe(2);
    saveUserPresets(st, [...BUILTIN_PRESETS, ...list]);
    const back = loadUserPresets(st);
    expect(back.map((p) => p.name)).toEqual(['my coast', 'Other']);
    expect(back[0].state.base).toBe('relief');
    expect(back.every((p) => !p.builtin)).toBe(true);
  });
});
