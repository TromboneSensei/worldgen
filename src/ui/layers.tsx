// The Layers panel and the legends (DESIGN.md §5.5): one base map, any number of overlays with
// opacity sliders, presets, and the globe / flat-map switch.
import { useState } from 'preact/hooks';
import * as S from '../app/store.ts';
import { controller } from '../app/controller.ts';
import { BIOME_NAMES } from '../sim/climate.ts';
import { PLATE_COLORS, sampleRamp, type Ramp, type RGB } from '../render/palette.ts';
import {
  BASES, OVERLAYS, OVERLAY_BY_ID, BASE_BY_ID, OVERLAY_KEY_ORDER, saveUserPresets, setOpacity, toggleOverlay, withBase, withUserPreset,
  type BaseId, type Legend, type LayerGroup,
} from '../render/layers.ts';
import { PROJECTIONS, PROJECTION_ORDER, type ProjectionId } from '../render/projection.ts';

const css = (c: RGB): string => `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;

/** A CSS gradient and the tick positions (0–1) of a ramp's stops. */
export function rampGradient(r: Ramp): string {
  const pos = (v: number) => (r.log ? Math.log(v) : v);
  const a = pos(r.stops[0][0]), b = pos(r.stops[r.stops.length - 1][0]);
  const stops = r.stops.map((s) => `${css([s[1], s[2], s[3]])} ${(((pos(s[0]) - a) / (b - a)) * 100).toFixed(1)}%`);
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}
export function tickPos(r: Ramp, v: number): number {
  const pos = (x: number) => (r.log ? Math.log(x) : x);
  const a = pos(r.stops[0][0]), b = pos(r.stops[r.stops.length - 1][0]);
  return Math.min(1, Math.max(0, (pos(v) - a) / (b - a)));
}

/** Biome ids present in the frame (the legend dims the rest). */
const presentCache = new WeakMap<object, Set<number>>();
function presentBiomes(): Set<number> | null {
  const fr = controller.globe?.lastFrame;
  if (!fr) return null;
  let s = presentCache.get(fr);
  if (!s) {
    s = new Set<number>();
    const c = fr.texC;
    for (let i = 0; i < c.length; i += 4) s.add(c[i]);
    presentCache.set(fr, s);
  }
  return s;
}

function RampBar({ ramp, ticks, label, format }: { ramp: Ramp; ticks: number[]; label: string; format: (v: number) => string }) {
  return (
    <div class="legend-ramp">
      <div class="bar" style={{ background: rampGradient(ramp) }} role="img" aria-label={`${label}: ${ticks.map(format).join(', ')}`} />
      <div class="ticks" aria-hidden="true">
        {ticks.map((t) => <span style={{ left: `${(tickPos(ramp, t) * 100).toFixed(1)}%` }}>{format(t)}</span>)}
      </div>
      <div class="cap">{label}</div>
    </div>
  );
}

export function LegendView({ legend, id }: { legend: Legend; id: string }) {
  if (legend.type === 'ramp') {
    return (
      <div class="legend-block" data-legend={id}>
        <RampBar ramp={legend.ramp} ticks={legend.ticks} label={legend.label} format={legend.format} />
        {legend.second && <RampBar ramp={legend.second.ramp} ticks={legend.second.ticks} label={legend.second.label} format={legend.second.format} />}
      </div>
    );
  }
  if (legend.type === 'text') return <div class="legend-block hint" data-legend={id}>{legend.text}</div>;
  if (legend.type === 'glyphs') {
    return (
      <div class="legend-block" data-legend={id}>
        {legend.items.map((it) => (
          <div class="legend-row">
            <span class={`glyph glyph-${it.shape}`} style={{ '--c': css(it.color) } as never} aria-hidden="true" />
            <span>{it.name}</span>
          </div>
        ))}
      </div>
    );
  }
  // swatches; the biome list is filled in here (the registry does not import the sim's names)
  const present = id === 'biome' || id === 'biomeFill' ? presentBiomes() : null;
  let items = legend.items;
  if (id === 'biome' || id === 'biomeFill') items = BIOME_NAMES.map((name, i) => ({ name, id: i, color: sampleBiome(i) }));
  const plates = id === 'plates' || id === 'plateTint' ? S.plateInfo.value : null;
  return (
    <div class="legend-block" data-legend={id}>
      {plates && plates.length > 0 ? (
        <div class="plate-list">
          {plates.slice(0, 12).map((p) => (
            <div class="legend-row">
              <span class="swatch" style={{ background: css(PLATE_COLORS[p.colorIndex % PLATE_COLORS.length]) }} aria-hidden="true" />
              <span class="grow">Plate #{p.id} · {p.continental ? 'continental' : 'oceanic'}</span>
              <span class="muted">{(p.areaShare * 100).toFixed(0)} % · {p.speedCmYr.toFixed(1)} cm/yr</span>
            </div>
          ))}
          {plates.length > 12 && <div class="hint">and {plates.length - 12} smaller plates</div>}
        </div>
      ) : (
        <div class="swatch-grid">
          {items.map((it) => (
            <div class={`legend-row${present && it.id !== undefined && !present.has(it.id) ? ' absent' : ''}`}>
              <span class="swatch" style={{ background: css(it.color) }} aria-hidden="true" />
              <span>{it.name}</span>
            </div>
          ))}
        </div>
      )}
      {legend.note && <div class="hint">{legend.note}</div>}
    </div>
  );
}

import { BIOME_COLORS } from '../render/palette.ts';
function sampleBiome(i: number): RGB {
  return BIOME_COLORS[i] ?? [0.5, 0.5, 0.5];
}

const GROUPS: LayerGroup[] = ['Physical', 'Climate', 'Life'];

function baseSwatch(id: BaseId): string {
  switch (id) {
    case 'natural': return 'linear-gradient(135deg,#2c5d2a,#1b3a6b)';
    case 'elevation': return 'linear-gradient(135deg,#0d2a5c,#5aa0d8,#3f8a44,#d8c98a,#fff)';
    case 'relief': return 'linear-gradient(135deg,#d8d4cc,#8a8782)';
    case 'depth': return 'linear-gradient(135deg,#7bc7e6,#2f66b8,#0a1a50)';
    case 'temperature': return 'linear-gradient(135deg,#4038a8,#f0f0b0,#c02020)';
    case 'precipitation': return 'linear-gradient(135deg,#b38c4d,#58b36a,#2650c0)';
    case 'biome': return 'linear-gradient(135deg,#e6c880,#3b8a33,#0d5a1a)';
    case 'zones': return 'linear-gradient(135deg,#eba65e,#4d8a5a,#7d8fb0)';
    case 'plates': return 'linear-gradient(135deg,#d77,#7d7,#77d)';
  }
}

function setLayers(f: (s: S.LayerStateT) => S.LayerStateT): void {
  S.layers.value = f(S.layers.value);
}

/** The preset the user last chose or saved: when two presets hold the same layers, this one is "the" active one. */
let lastPreset = '';
function PresetBar() {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const cur = S.layers.value;
  const all = S.allPresets.value;
  const same = (p: { state: S.LayerStateT }) => JSON.stringify({ b: p.state.base, o: p.state.overlays }) === JSON.stringify({ b: cur.base, o: cur.overlays });
  const active = all.find((p) => p.id === lastPreset && same(p)) ?? all.find((p) => !p.builtin && same(p)) ?? all.find(same);
  const apply = (id: string) => {
    const p = all.find((x) => x.id === id);
    if (!p) return;
    lastPreset = id;
    // a preset sets the layers; the view (globe or flat map) stays as the user has it
    S.layers.value = { ...p.state, view: cur.view, projection: cur.projection, flatLight: cur.flatLight };
  };
  const save = () => {
    const list = withUserPreset(S.userPresets.value, name || 'My view', cur);
    lastPreset = list[list.length - 1].id;
    S.userPresets.value = list;
    saveUserPresets(localStorage, list);
    setSaving(false);
    setName('');
    S.toast('View saved as a preset.');
  };
  const del = () => {
    if (!active || active.builtin) return;
    const list = S.userPresets.value.filter((p) => p.id !== active.id);
    S.userPresets.value = list;
    saveUserPresets(localStorage, list);
  };
  return (
    <div class="preset-bar">
      <div class="row">
        <label class="sr-only" for="preset-select">Preset</label>
        <select id="preset-select" class="input grow" value={active?.id ?? ''} onChange={(e) => apply((e.target as HTMLSelectElement).value)}>
          <option value="" disabled>Custom mix</option>
          <optgroup label="Presets">{all.filter((p) => p.builtin).map((p) => <option value={p.id}>{p.name}</option>)}</optgroup>
          {all.some((p) => !p.builtin) && <optgroup label="Mine">{all.filter((p) => !p.builtin).map((p) => <option value={p.id}>{p.name}</option>)}</optgroup>}
        </select>
        <button class="btn small" onClick={() => setSaving(!saving)} aria-expanded={saving}>Save</button>
        {active && !active.builtin && <button class="btn small" onClick={del} title="Delete this preset">Delete</button>}
      </div>
      {saving && (
        <div class="row" style={{ marginTop: '6px' }}>
          <input class="input grow" placeholder="Name this view" maxLength={40} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.key === 'Enter' && save()} aria-label="Preset name" />
          <button class="btn small primary" onClick={save}>Save view</button>
        </div>
      )}
    </div>
  );
}

function ViewBar() {
  const L = S.layers.value;
  return (
    <>
      <div class="seg" role="group" aria-label="View">
        <button aria-pressed={L.view === 'globe'} onClick={() => setLayers((s) => ({ ...s, view: 'globe' }))}>Globe</button>
        <button aria-pressed={L.view === 'flat'} onClick={() => setLayers((s) => ({ ...s, view: 'flat' }))}>Flat map</button>
      </div>
      {L.view === 'flat' && (
        <div class="flat-opts">
          <div class="row">
            <label class="muted" for="proj-select" style={{ fontSize: 'var(--fs-xs)' }}>Projection</label>
            <select id="proj-select" class="input grow" value={L.projection} onChange={(e) => setLayers((s) => ({ ...s, projection: (e.target as HTMLSelectElement).value as ProjectionId }))}>
              {PROJECTION_ORDER.map((id) => <option value={id}>{PROJECTIONS[id].name}{PROJECTIONS[id].equalArea ? ' (equal-area)' : ''}</option>)}
            </select>
          </div>
          <div class="hint">{PROJECTIONS[L.projection].note}. Drag to pan (it wraps around), wheel or pinch to zoom, <kbd>U</kbd> to reset.</div>
          <label class="check"><input type="checkbox" checked={L.flatLight} onChange={(e) => setLayers((s) => ({ ...s, flatLight: (e.target as HTMLInputElement).checked }))} /> Even light (no day and night)</label>
        </div>
      )}
    </>
  );
}

export function LayersPanel() {
  const L = S.layers.value;
  const base = BASE_BY_ID[L.base];
  const hidden = S.layerHidden.value;
  const on = new Map(L.overlays.map((o) => [o.id, o]));
  return (
    <div class="layers-panel">
      <PresetBar />
      <div class="section-title">View</div>
      <ViewBar />
      <div class="section-title">Base map</div>
      <div class="modes" role="group" aria-label="Base map">
        {BASES.map((x, i) => (
          <button class={`btn small ${L.base === x.id ? 'on' : ''}`} aria-pressed={L.base === x.id} data-base={x.id} onClick={() => setLayers((s) => withBase(s, x.id))} title={`${x.name}: ${x.hint} (${i + 1})`}>
            <span class="swatch" style={{ background: baseSwatch(x.id) }} />
            {x.name}
          </button>
        ))}
      </div>
      {GROUPS.map((g) => (
        <div>
          <div class="section-title">{g} overlays</div>
          {OVERLAYS.filter((o) => o.group === g).map((o) => {
            const st = on.get(o.id);
            const key = OVERLAY_KEY_ORDER.indexOf(o.id);
            const dropped = hidden.includes(o.id);
            const implied = base.implies?.some((im) => im.id === o.id);
            return (
              <div class={`ovrow${st ? ' on' : ''}`} data-overlay={o.id}>
                <label class="check" title={o.hint}>
                  <input type="checkbox" checked={!!st || !!implied} disabled={!!implied} onChange={() => setLayers((s) => toggleOverlay(s, o.id))} aria-label={o.name} />
                  <span class="grow">{o.name}</span>
                  {key >= 0 && key < 9 && <kbd title={`Shift+${key + 1}`}>⇧{key + 1}</kbd>}
                </label>
                {st && !implied && (
                  <input
                    type="range" min={0} max={100} step={1} value={Math.round(st.opacity * 100)} class="ov-opacity" aria-label={`${o.name} opacity`}
                    onInput={(e) => setLayers((s) => setOpacity(s, o.id, Number((e.target as HTMLInputElement).value) / 100))}
                  />
                )}
                {st && <output class="ov-pct">{Math.round(st.opacity * 100)}%</output>}
                {dropped && <div class="hint warn">Not drawn: this device shows fewer {o.kind === 'fill' ? 'tinted' : o.kind} layers at once.</div>}
              </div>
            );
          })}
        </div>
      ))}
      <div class="section-title">Legend</div>
      <div class="legend-title">{base.name}</div>
      <LegendView legend={base.legend} id={base.id} />
      {L.overlays.filter((o) => !base.implies?.some((im) => im.id === o.id) && !hidden.includes(o.id)).map((o) => (
        <div>
          <div class="legend-title">{OVERLAY_BY_ID[o.id].name}</div>
          <LegendView legend={OVERLAY_BY_ID[o.id].legend} id={o.id} />
        </div>
      ))}
      <div class="section-title">Terrain</div>
      <div class="slider">
        <label for="exag">Height ×</label>
        <input id="exag" type="range" min={1} max={50} step={1} value={S.exaggeration.value} onInput={(e) => (S.exaggeration.value = Number((e.target as HTMLInputElement).value))} />
        <output for="exag">{S.exaggeration.value}×</output>
      </div>
      <label class="check"><input type="checkbox" checked={!S.oceansShown.value} onChange={(e) => (S.oceansShown.value = !(e.target as HTMLInputElement).checked)} /> Drain the oceans <kbd>O</kbd></label>
      <label class="check"><input type="checkbox" checked={S.cloudsShown.value} onChange={(e) => (S.cloudsShown.value = (e.target as HTMLInputElement).checked)} /> 3D clouds (natural map)</label>
      <label class="check"><input type="checkbox" checked={S.seasonCycle.value} onChange={(e) => (S.seasonCycle.value = (e.target as HTMLInputElement).checked)} /> Animate seasons (a typical year)</label>
      <div class="hint" aria-live="polite">Season shown: {S.seasonLabel.value}{S.seasonCycle.value ? '' : S.seasonLabel.value === 'Annual mean' ? ' (time runs too fast for seasons)' : ''}</div>
      <label class="check"><input type="checkbox" checked={S.autoSpin.value} disabled={S.reducedMotion.value || L.view === 'flat'} onChange={(e) => (S.autoSpin.value = (e.target as HTMLInputElement).checked)} /> Auto-spin{S.reducedMotion.value ? ' (off: reduced motion)' : ''}</label>
    </div>
  );
}

// keep the unused helper referenced for tree-shaking-safe re-use by tests
export { sampleRamp };
