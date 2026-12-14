// Panel contents and the panel registry (DESIGN.md §6).
import type { ComponentChildren, FunctionComponent } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { controller } from '../app/controller.ts';
import { formatElev, formatYear, titleCase } from '../app/format.ts';
import type { DockId, PanelId } from '../app/layout.ts';
import * as S from '../app/store.ts';
import { deleteWorld, listWorlds, type WorldRecord } from '../app/storage.ts';
import { TIERS, TIER_ORDER, type TierId } from '../app/tiers.ts';
import type { ModeName } from '../render/shaders.ts';
import {
  SIZES, SIZE_LABEL, SLIDER_RANGE, STARTS, applyPreset, clampSettings, isValidSeed, normalizeCode, parseWorldCode, planetParams, worldCode,
  type Preset, type Sliders, type StartMode, type WorldSize,
} from '../sim/settings.ts';
import { BRANCHES, ERAS, TECHS } from '../sim/tech/techs.ts';
import { validateTechWeb } from '../sim/tech/techLogic.ts';
import {
  IconCopy, IconDice, IconDownload, IconGauge, IconGlobe, IconInfo, IconLayers, IconList, IconSave, IconSpark, IconTarget, IconTech, IconTrash, IconUpload,
} from './icons.tsx';
import type { WorldEvent } from '../sim/events.ts';
import { VirtualList } from './VirtualList.tsx';

export interface PanelDef {
  id: PanelId;
  title: string;
  key: string;
  home: DockId;
  icon: FunctionComponent<{ size?: number }>;
  component: FunctionComponent;
  /** Opens as a full-screen page in compact mode instead of a sheet. */
  page?: boolean;
}

// ---------------------------------------------------------------- World
const SLIDER_LABEL: Record<keyof Sliders, string> = {
  magic: 'Magic', oddness: 'Oddness', suns: 'Suns', moons: 'Moons', gravity: 'Gravity', tilt: 'Axial tilt', ocean: 'Ocean',
  dayLength: 'Day length', planetSize: 'Planet size', harshness: 'Harshness',
};
const SLIDER_ORDER: (keyof Sliders)[] = ['ocean', 'planetSize', 'gravity', 'tilt', 'dayLength', 'suns', 'moons', 'harshness', 'magic', 'oddness'];

function sliderValueText(k: keyof Sliders, s: Sliders): string {
  const p = planetParams(s);
  switch (k) {
    case 'ocean': return `${Math.round(p.oceanFraction * 100)}%`;
    case 'planetSize': return `${p.radiusEarth.toFixed(2)} R⊕`;
    case 'gravity': return `${p.gravity.toFixed(2)} g`;
    case 'tilt': return `${p.tiltDeg}°`;
    case 'dayLength': return p.dayHours >= 100 ? `${Math.round(p.dayHours)} h` : `${p.dayHours.toFixed(1)} h`;
    case 'harshness': return `${Math.round(p.harshness * 100)}%`;
    case 'magic': case 'oddness': return `${Math.round((s[k] / 15) * 100)}%`;
    default: return String(s[k]);
  }
}

function WorldPanel() {
  const d = S.draft.value;
  const [codeText, setCodeText] = useState('');
  const [codeErr, setCodeErr] = useState('');
  const info = S.worldInfo.value;
  const set = (patch: Partial<typeof d>) => (S.draft.value = clampSettings({ ...S.draft.value, ...patch, preset: 'preset' in patch ? (patch.preset as Preset) : 'custom' }));
  const code = worldCode(d);
  return (
    <div>
      <div class="field">
        <label for="seed-in">Seed</label>
        <div class="row">
          <input
            id="seed-in"
            class={`input grow ${isValidSeed(normalizeCode(d.seed)) ? '' : 'bad'}`}
            value={d.seed}
            maxLength={8}
            spellcheck={false}
            autocomplete="off"
            onInput={(e) => (S.draft.value = { ...S.draft.value, seed: normalizeCode((e.target as HTMLInputElement).value).slice(0, 8) })}
          />
          <button class="btn icon" title="Random seed" aria-label="Random seed" onClick={() => (S.draft.value = { ...S.draft.value, seed: S.randomSeed() })}>
            <IconDice />
          </button>
        </div>
      </div>
      <div class="field">
        <span class="label">Start</span>
        <div class="seg" role="group" aria-label="Start">
          {STARTS.map((st: StartMode) => (
            <button aria-pressed={d.start === st} onClick={() => (S.draft.value = { ...S.draft.value, start: st })}>
              {st === 'molten' ? 'Molten' : st === 'life' ? 'First life' : 'First people'}
            </button>
          ))}
        </div>
        {d.start !== 'molten' && <span class="hint">Fast-forwards the planet through its early history first.</span>}
      </div>
      <div class="field">
        <span class="label">Preset</span>
        <div class="seg" role="group" aria-label="Preset">
          {(['realistic', 'fantasy', 'alien', 'random'] as Preset[]).map((p) => (
            <button aria-pressed={d.preset === p} onClick={() => (S.draft.value = applyPreset(S.draft.value, p))}>
              {titleCase(p)}
            </button>
          ))}
        </div>
      </div>
      <div class="section-title">Planet</div>
      {SLIDER_ORDER.map((k) => (
        <div class="slider">
          <label for={`sl-${k}`}>{SLIDER_LABEL[k]}</label>
          <input
            id={`sl-${k}`}
            type="range"
            min={SLIDER_RANGE[k][0]}
            max={SLIDER_RANGE[k][1]}
            step={1}
            value={d[k]}
            onInput={(e) => set({ [k]: Number((e.target as HTMLInputElement).value) } as Partial<Sliders>)}
          />
          <output for={`sl-${k}`}>{sliderValueText(k, d)}</output>
        </div>
      ))}
      <div class="field" style={{ marginTop: '8px' }}>
        <label for="size-sel">Simulation detail</label>
        <select id="size-sel" class="input" value={d.size} onChange={(e) => (S.draft.value = { ...S.draft.value, size: (e.target as HTMLSelectElement).value as WorldSize })}>
          {SIZES.map((z) => (
            <option value={z}>
              {SIZE_LABEL[z]}
              {S.tier.value?.worldSize === z ? ' (recommended)' : ''}
            </option>
          ))}
        </select>
      </div>
      <div class="row" style={{ marginTop: '6px' }}>
        <button class="btn primary grow" onClick={() => controller.newWorld(clampSettings({ ...S.draft.value, seed: isValidSeed(S.draft.value.seed) ? S.draft.value.seed : S.randomSeed() }))}>
          <IconSpark /> Create world
        </button>
        <button class="btn" title="New random world (N)" onClick={() => newRandomWorld()}>
          <IconDice /> Random
        </button>
      </div>
      <div class="hint" style={{ marginTop: '6px' }}>
        World code: <span class="mono">{code}</span>
      </div>
      <div class="section-title">Open a world code</div>
      <div class="row">
        <input
          class={`input grow ${codeErr ? 'bad' : ''}`}
          placeholder="XXXXXXXX-AXXXXXXXXXX"
          value={codeText}
          aria-label="World code"
          spellcheck={false}
          onInput={(e) => {
            setCodeText((e.target as HTMLInputElement).value);
            setCodeErr('');
          }}
        />
        <button
          class="btn"
          onClick={() => {
            try {
              const s = parseWorldCode(codeText);
              S.draft.value = s;
              controller.newWorld(s);
              setCodeErr('');
            } catch (err) {
              setCodeErr((err as Error).message);
            }
          }}
        >
          Open
        </button>
      </div>
      {codeErr && <div class="err">{codeErr}</div>}
      <PlanetNow />
      {info && (
        <>
          <div class="section-title">Current world</div>
          <dl class="kv">
            <dt>Name</dt><dd>{info.name}</dd>
            <dt>Cells</dt><dd>{info.N.toLocaleString('en-US')}</dd>
            <dt>Radius</dt><dd>{Math.round(info.radiusKm).toLocaleString('en-US')} km</dd>
            <dt>Gravity</dt><dd>{info.gravity.toFixed(2)} g</dd>
            <dt>Day</dt><dd>{info.dayHours.toFixed(1)} h</dd>
            <dt>Tilt</dt><dd>{info.tiltDeg}°</dd>
          </dl>
        </>
      )}
    </div>
  );
}

export function newRandomWorld(): void {
  const s = clampSettings({ ...S.draft.value, seed: S.randomSeed() });
  const withPreset = s.preset === 'random' ? applyPreset(s, 'random') : s;
  S.draft.value = withPreset;
  controller.newWorld(withPreset);
}

// ---------------------------------------------------------------- Layers
export const MODES: { id: ModeName; label: string; key: string; swatch: string }[] = [
  { id: 'natural', label: 'Natural', key: '1', swatch: 'linear-gradient(135deg,#2c5d2a,#1b3a6b)' },
  { id: 'elevation', label: 'Elevation', key: '2', swatch: 'linear-gradient(135deg,#0d2a5c,#5aa0d8,#3f8a44,#d8c98a,#fff)' },
  { id: 'plates', label: 'Plates', key: '3', swatch: 'linear-gradient(135deg,#d77,#7d7,#77d)' },
  { id: 'temperature', label: 'Temperature', key: '4', swatch: 'linear-gradient(135deg,#4038a8,#f0f0b0,#c02020)' },
  { id: 'precipitation', label: 'Rain', key: '5', swatch: 'linear-gradient(135deg,#b38c4d,#58b36a,#2650c0)' },
  { id: 'biome', label: 'Biomes', key: '6', swatch: 'linear-gradient(135deg,#e6c880,#3b8a33,#0d5a1a)' },
  { id: 'crust', label: 'Crust', key: '7', swatch: 'linear-gradient(135deg,#c79e66,#33528c)' },
];

const LEGENDS: Partial<Record<ModeName, { bar: string; lo: string; hi: string }>> = {
  elevation: { bar: 'linear-gradient(90deg,#08194f,#549ed6 45%,#33803f 50%,#d9cc73 65%,#8c5c38 82%,#f7f7f7)', lo: '−6 km', hi: '+5 km' },
  temperature: { bar: 'linear-gradient(90deg,#4033a6,#3399e6 30%,#f2f2b3 60%,#f28c26 80%,#bf1a1a)', lo: '−40 °C', hi: '+35 °C' },
  precipitation: { bar: 'linear-gradient(90deg,#b38c4d,#d9d98c 45%,#4db366 75%,#264dbf)', lo: '0 mm/yr', hi: '4000 mm/yr' },
};

function LayersPanel() {
  const m = S.mode.value;
  const lg = LEGENDS[m];
  return (
    <div>
      <div class="modes" role="group" aria-label="Map mode">
        {MODES.map((x) => (
          <button class={`btn small ${m === x.id ? 'on' : ''}`} aria-pressed={m === x.id} onClick={() => (S.mode.value = x.id)} title={`${x.label} (${x.key})`}>
            <span class="swatch" style={{ background: x.swatch }} />
            {x.label}
          </button>
        ))}
      </div>
      {lg && (
        <div class="legend" aria-label="Legend">
          <div class="bar" style={{ background: lg.bar }} />
          <div class="ends"><span>{lg.lo}</span><span>{lg.hi}</span></div>
        </div>
      )}
      {m === 'plates' && <div class="hint" style={{ marginTop: '8px' }}>Each colour is one tectonic plate. {S.frameStats.value?.plates ?? 0} plates are active.</div>}
      {m === 'crust' && <div class="hint" style={{ marginTop: '8px' }}>Tan: continental crust. Blue: oceanic crust.</div>}
      <div class="section-title">Terrain</div>
      <div class="slider">
        <label for="exag">Height ×</label>
        <input id="exag" type="range" min={1} max={50} step={1} value={S.exaggeration.value} onInput={(e) => (S.exaggeration.value = Number((e.target as HTMLInputElement).value))} />
        <output for="exag">{S.exaggeration.value}×</output>
      </div>
      <label class="check"><input type="checkbox" checked={!S.oceansShown.value} onChange={(e) => (S.oceansShown.value = !(e.target as HTMLInputElement).checked)} /> Drain the oceans <kbd>O</kbd></label>
      <label class="check"><input type="checkbox" checked={S.riversShown.value} onChange={(e) => (S.riversShown.value = (e.target as HTMLInputElement).checked)} /> Rivers</label>
      <label class="check"><input type="checkbox" checked={S.cloudsShown.value} onChange={(e) => (S.cloudsShown.value = (e.target as HTMLInputElement).checked)} /> Clouds</label>
      <label class="check"><input type="checkbox" checked={S.seasonCycle.value} onChange={(e) => (S.seasonCycle.value = (e.target as HTMLInputElement).checked)} /> Animate seasons (a typical year)</label>
      <div class="hint" aria-live="polite">Season shown: {S.seasonLabel.value}{S.seasonCycle.value ? '' : S.seasonLabel.value === 'Annual mean' ? ' (time runs too fast for seasons)' : ''}</div>
      <label class="check"><input type="checkbox" checked={S.autoSpin.value} disabled={S.reducedMotion.value} onChange={(e) => (S.autoSpin.value = (e.target as HTMLInputElement).checked)} /> Auto-spin{S.reducedMotion.value ? ' (off: reduced motion)' : ''}</label>
    </div>
  );
}

// ---------------------------------------------------------------- Inspector
function InspectorPanel() {
  const c = S.cellInfo.value;
  if (!c) return <div class="hint">Click or tap the globe to inspect a place.</div>;
  // before oceans exist the sea level is a sentinel far below: heights are relative to the datum
  const noSea = c.seaLevel < -1e8;
  const above = c.elev - (noSea ? 0 : c.seaLevel);
  const water = !noSea && above < 0;
  return (
    <div>
      <div class="row" style={{ justifyContent: 'space-between', marginBottom: '6px' }}>
        <div>
          <div class="big-stat">{c.biome}</div>
          <div class="muted mono">{fmtLat(c.latDeg)} {fmtLon(c.lonDeg)}</div>
        </div>
        <button class="btn small" onClick={() => flyToCell(c.cell)} title="Fly to this place">
          <IconTarget size={14} /> Fly to
        </button>
      </div>
      <dl class="kv">
        <dt>{water ? 'Depth' : 'Altitude'}</dt><dd>{formatElev(Math.abs(above))}</dd>
        <dt>Mean temperature</dt><dd>{c.tempMeanC.toFixed(1)} °C</dd>
        <dt>Seasonal swing</dt><dd>± {c.tempAmpC.toFixed(1)} °C</dd>
        <dt>Precipitation</dt><dd>{Math.round(c.precipMm).toLocaleString('en-US')} mm/yr</dd>
        {!water && <><dt>River flow</dt><dd>{c.discharge >= 1 ? `${Math.round(c.discharge).toLocaleString('en-US')} m³/s` : '—'}</dd></>}
        {c.lakeDepth > 0.5 && <><dt>Lake depth</dt><dd>{formatElev(c.lakeDepth)}</dd></>}
        <dt>Wind</dt><dd>{windText(c.windE, c.windN)}</dd>
        {c.ice > 0.05 && <><dt>Ice cover</dt><dd>{Math.round(c.ice * 100)}%</dd></>}
        <dt>Plate</dt><dd>#{c.plate}</dd>
        <dt>Crust</dt><dd>{c.crust}, {c.thicknessKm.toFixed(0)} km</dd>
        <dt>Crust age</dt><dd>{c.crustAgeMyr.toFixed(0)} Myr</dd>
        <dt>Setting</dt><dd>{c.boundary}</dd>
        {(S.worldInfo.value?.magic ?? 0) > 0 && <><dt>Mana</dt><dd>{(c.mana * 100).toFixed(0)}%</dd></>}
      </dl>
      <div class="hint" style={{ marginTop: '8px' }}>Cell #{c.cell}. Values update as time runs.</div>
    </div>
  );
}

export function flyToCell(cell: number): void {
  const g = controller.globe;
  const d = g.cellDirection(cell);
  if (!d) return;
  g.holdSpin(20000);
  g.cam.flyTo(g.toWorld(d), Math.min(g.cam.view(true).alt, 0.6));
}

function fmtLat(d: number): string {
  return `${Math.abs(d).toFixed(1)}°${d >= 0 ? 'N' : 'S'}`;
}
function fmtLon(d: number): string {
  return `${Math.abs(d).toFixed(1)}°${d >= 0 ? 'E' : 'W'}`;
}
function windText(e: number, n: number): string {
  const sp = Math.hypot(e, n);
  if (sp < 0.3) return 'calm';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  // direction the wind blows FROM
  const ang = (Math.atan2(-e, -n) * 180) / Math.PI;
  const i = Math.round(((ang + 360) % 360) / 45) % 8;
  return `${dirs[i]} ${sp.toFixed(1)} m/s`;
}

function fmtCount(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e4 ? `${Math.round(n / 1e3)} k` : n.toLocaleString('en-US');
}
function formatSpan(y: number): string {
  return y >= 1e6 ? `${y / 1e6} Myr` : y >= 1e3 ? `${y / 1e3} kyr` : `${y} yr`;
}

/** The planet's state now: climate, sea and ice (the readout ice ages and greenhouse spells show in). */
function PlanetNow() {
  const f = S.frameStats.value;
  if (!f) return null;
  return (
    <>
      <div class="section-title">Planet now</div>
      <dl class="kv" aria-label="Planet now">
        <dt>Era</dt><dd>{titleCase(f.era)}</dd>
        <dt>Mean temperature</dt><dd>{f.meanTempC.toFixed(1)} °C</dd>
        {f.oceansExist && <><dt>Sea level</dt><dd>{Math.round(f.seaLevel).toLocaleString('en-US')} m</dd></>}
        <dt>Land</dt><dd>{(f.landFraction * 100).toFixed(0)} % of the surface</dd>
        {f.oceansExist && <><dt>CO₂</dt><dd>{Math.round(f.co2).toLocaleString('en-US')} ppm</dd></>}
        {f.oceansExist && <><dt>Land ice</dt><dd>{(f.landIce * 100).toFixed(1)} %{f.glaciated ? ' · ice age' : ''}</dd></>}
        {f.tally && <><dt>Last {formatSpan(f.tickYears)}</dt><dd>{fmtCount(f.tally.quakes)} quakes ≥ M6 · {fmtCount(f.tally.eruptions)} eruptions ≥ VEI 4 · {fmtCount(f.tally.impacts)} impacts ≥ 1 km</dd></>}
      </dl>
    </>
  );
}

// ---------------------------------------------------------------- Detail and performance
function DetailPanel() {
  const p = S.probe.value;
  const t = S.tier.value;
  const g = S.globeStats.value;
  const f = S.frameStats.value;
  const o = S.overrides.value;
  const info = S.worldInfo.value;
  if (!p || !t) return <div class="hint">Measuring this device…</div>;
  const frameBudget = 1000 / t.targetFps;
  return (
    <div>
      <div class="section-title" style={{ marginTop: 0 }}>Live</div>
      <dl class="kv">
        <dt>Frame time</dt><dd style={{ color: g && g.frameMs > frameBudget * 1.05 ? 'var(--warm)' : undefined }}>{g ? `${g.frameMs.toFixed(1)} ms (${g.fps.toFixed(0)} fps)` : '—'}</dd>
        <dt>Worst frame (2 s)</dt><dd>{g ? `${g.worstFrameMs.toFixed(1)} ms` : '—'}</dd>
        <dt>Render call (CPU)</dt><dd>{g ? `${g.renderMs.toFixed(2)} ms` : '—'}</dd>
        <dt>Draw calls · triangles</dt><dd>{g ? `${g.drawCalls} · ${(g.triangles / 1e6).toFixed(2)} M` : '—'}</dd>
        <dt>Sim tick</dt><dd>{f ? `${f.tickMs.toFixed(0)} ms` : '—'}</dd>
        <dt>Sim helpers</dt><dd>{S.simHelpers.value}</dd>
        <dt>Startup</dt><dd>{S.bootMs.value.firstFrame ? `${(S.bootMs.value.firstFrame / 1000).toFixed(2)} s to globe` : '—'}</dd>
      </dl>
      <div class="section-title">Device</div>
      <dl class="kv">
        <dt>Family</dt><dd>{p.family}</dd>
        <dt>CPU score</dt><dd>{p.cpuScore.toFixed(2)} ({p.cpuMs.toFixed(0)} ms kernel)</dd>
        <dt>GPU score</dt><dd>{p.gpuScore.toFixed(2)} ({p.gpuRaw.toFixed(2)} MP/ms)</dd>
        <dt>Cores · memory</dt><dd>{p.cores} · {p.memGB} GB</dd>
        <dt>Pixels</dt><dd>{(p.pixels / 1e6).toFixed(2)} M</dd>
      </dl>
      <div class="section-title">Chosen detail</div>
      <dl class="kv">
        <dt>Tier</dt><dd>{TIERS[t.id].label}{o.tier ? ' (override)' : ''}</dd>
        <dt>Auto tier</dt><dd>{TIERS[t.auto as TierId].label}</dd>
        <dt>World size</dt><dd>{SIZE_LABEL[t.worldSize]}</dd>
        <dt>Terrain detail</dt><dd>{t.lodPx} px triangles{g ? ` · ${g.patches} patches` : ''}{t.surfaceNormals ? '' : ' · simple normals'}</dd>
        <dt>Pixel ratio</dt><dd>{g ? `${g.pixelRatio.toFixed(2)} (max ${t.maxDpr}, dynamic)` : t.maxDpr}</dd>
        <dt>Target</dt><dd>{t.targetFps} fps</dd>
      </dl>
      <div class="section-title">Overrides</div>
      <div class="field">
        <label for="ov-tier">Tier</label>
        <select id="ov-tier" class="input" value={o.tier ?? ''} onChange={(e) => controller.setOverrides({ ...o, tier: ((e.target as HTMLSelectElement).value || undefined) as TierId | undefined })}>
          <option value="">Automatic ({TIERS[t.auto as TierId].label})</option>
          {TIER_ORDER.map((id) => <option value={id}>{TIERS[id].label}</option>)}
        </select>
      </div>
      <div class="field">
        <label for="ov-size">Default world size</label>
        <select id="ov-size" class="input" value={o.worldSize ?? ''} onChange={(e) => controller.setOverrides({ ...o, worldSize: ((e.target as HTMLSelectElement).value || undefined) as WorldSize | undefined })}>
          <option value="">From tier</option>
          {SIZES.map((z) => <option value={z}>{SIZE_LABEL[z]}</option>)}
        </select>
      </div>
      <div class="field">
        <label for="ov-dpr">Max pixel ratio</label>
        <select id="ov-dpr" class="input" value={o.maxDpr ?? ''} onChange={(e) => controller.setOverrides({ ...o, maxDpr: (e.target as HTMLSelectElement).value ? Number((e.target as HTMLSelectElement).value) : undefined })}>
          <option value="">From tier</option>
          {[0.75, 1, 1.25, 1.5, 2, 3].map((v) => <option value={v}>{v}</option>)}
        </select>
      </div>
      <div class="field">
        <label for="ov-helpers">Simulation helper workers</label>
        <select id="ov-helpers" class="input" value={o.helpers ?? ''} onChange={(e) => controller.setOverrides({ ...o, helpers: (e.target as HTMLSelectElement).value ? Number((e.target as HTMLSelectElement).value) : undefined })}>
          <option value="">From tier</option>
          {[0, 1, 2, 3, 4, 6].map((v) => <option value={v}>{v}</option>)}
        </select>
      </div>
      <div class="hint">Overrides are remembered. Helper count never changes results, only speed.</div>
    </div>
  );
}

// ---------------------------------------------------------------- Tech web (data model view)
function TechPanel() {
  const [q, setQ] = useState('');
  const [branch, setBranch] = useState('');
  const issues = useMemo(() => validateTechWeb(), []);
  const items = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const eraIndex = new Map(ERAS.map((e, i) => [e.id, i]));
    return TECHS.filter((t) => (!branch || t.branch === branch) && (!ql || t.name.toLowerCase().includes(ql) || t.id.includes(ql)))
      .slice()
      .sort((a, b) => (eraIndex.get(a.era) ?? 0) - (eraIndex.get(b.era) ?? 0) || a.name.localeCompare(b.name));
  }, [q, branch]);
  const color = new Map(BRANCHES.map((b) => [b.id, b.color]));
  const eraName = new Map(ERAS.map((e) => [e.id, e.name]));
  const byId = new Map(TECHS.map((t) => [t.id, t.name]));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: '360px' }}>
      <div class="hint" style={{ marginBottom: '8px' }}>
        {TECHS.length} technologies in {BRANCHES.length} branches. Validation: {issues.length === 0 ? 'every rule passes' : `${issues.length} problems`}. Discovery starts with peoples (session 6).
      </div>
      <div class="row" style={{ marginBottom: '8px' }}>
        <input class="input grow" placeholder="Search technologies" aria-label="Search technologies" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        <select class="input" style={{ width: '42%' }} aria-label="Branch" value={branch} onChange={(e) => setBranch((e.target as HTMLSelectElement).value)}>
          <option value="">All branches</option>
          {BRANCHES.map((b) => <option value={b.id}>{b.name}</option>)}
        </select>
      </div>
      <VirtualList
        items={items}
        rowHeight={52}
        height="calc(100% - 64px)"
        label="Technologies"
        keyOf={(t) => t.id}
        render={(t) => (
          <div style={{ minWidth: 0, flex: 1 }} title={t.description}>
            <div class="row" style={{ gap: '6px' }}>
              <span class="swatch" style={{ background: color.get(t.branch) }} />
              <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</b>
              <span class="tag">{eraName.get(t.era)}</span>
              {t.paradigmEntry && <span class="tag" style={{ color: 'var(--warm)' }}>{t.paradigmEntry}</span>}
            </div>
            <div class="muted" style={{ fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {t.requires.knowledge.length ? `needs ${t.requires.knowledge.map((k) => byId.get(k) ?? k).join(', ')}` : 'no prerequisites'}
              {t.requires.society?.minSettlement ? ` · ${t.requires.society.minSettlement}` : ''}
              {t.requires.society?.minPolity ? ` · ${t.requires.society.minPolity}` : ''}
              {t.requires.resources?.length ? ` · ${t.requires.resources.map((r) => r.id.replace(/_/g, ' ')).join(', ')}` : ''}
            </div>
          </div>
        )}
      />
    </div>
  );
}

// ---------------------------------------------------------------- Saved worlds
function SavesPanel() {
  const [list, setList] = useState<WorldRecord[] | null>(null);
  const [err, setErr] = useState('');
  const refresh = () => listWorlds().then(setList).catch((e) => setErr(String(e.message ?? e)));
  useEffect(() => {
    refresh();
  }, []);
  return (
    <div>
      <div class="row wrap" style={{ marginBottom: '10px' }}>
        <button class="btn primary" onClick={async () => { await controller.save(); refresh(); }}>
          <IconSave /> Save now
        </button>
        <button class="btn" onClick={() => exportFile()} title="Download the world as a file">
          <IconDownload /> Export
        </button>
        <label class="btn" title="Open a .wgen file">
          <IconUpload /> Import
          <input type="file" accept=".wgen,application/octet-stream" style={{ display: 'none' }} onChange={(e) => importFile(e.target as HTMLInputElement)} />
        </label>
      </div>
      {err && <div class="err">Saving is unavailable here: {err}</div>}
      {list && list.length === 0 && <div class="hint">No saved worlds yet.</div>}
      {list && list.length > 0 && (
        <div style={{ display: 'grid', gap: '6px' }}>
          {list.map((r) => (
            <div class="row" style={{ padding: '6px 8px', border: '1px solid var(--line)', borderRadius: '8px' }}>
              <div class="grow">
                <b>{r.name}</b> <span class="muted">· {formatYear(r.year)}</span>
                <div class="hint mono">{r.seedCode} · {(r.bytes / 1024).toFixed(0)} KB · {new Date(r.updatedAt).toLocaleString()}</div>
              </div>
              <button class="btn small" onClick={() => controller.loadSaved(r)}>Load</button>
              <button class="btn small icon" aria-label={`Delete ${r.name}`} title="Delete" onClick={async () => { await deleteWorld(r.id); refresh(); }}>
                <IconTrash size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div class="hint" style={{ marginTop: '10px' }}>Saves stay in this browser (IndexedDB). A loaded world continues exactly as it would have.</div>
    </div>
  );
}

async function exportFile(): Promise<void> {
  const m = await controller.exportBytes();
  const blob = new Blob([m.bytes], { type: 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${m.name.toLowerCase()}-${Math.round(m.year / 1e6)}myr.wgen`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function importFile(input: HTMLInputElement): Promise<void> {
  const f = input.files?.[0];
  if (!f) return;
  try {
    controller.loadBytes(await f.arrayBuffer());
  } catch (err) {
    S.toast(`Could not open that file: ${(err as Error).message}`);
  }
  input.value = '';
}

/** A few words of an event's size, for the log row. */
function eventDetail(e: WorldEvent): string {
  const d = e.data;
  switch (e.type) {
    case 'impact': return ` · ${d.diameterKm} km body, ${d.craterKm} km crater${d.ocean ? ', at sea' : ''}`;
    case 'supervolcano': return d.floodBasalt ? ` · flood basalt, VEI ${d.vei}` : ` · VEI ${d.vei}`;
    case 'eruption': return ` · VEI ${d.vei}`;
    case 'earthquake': return ` · M${d.magnitude}`;
    case 'tsunami': return d.cause ? ` · from the ${d.cause}` : '';
    case 'glaciation_began': return ` · ${Math.round(Number(d.iceShare) * 100)} % of land iced, CO₂ ${d.co2} ppm`;
    case 'glaciation_ended': return ` · CO₂ ${d.co2} ppm`;
    default: return '';
  }
}

// ---------------------------------------------------------------- Events
function EventsPanel() {
  const ev = S.events.value;
  return (
    <div style={{ height: '100%', minHeight: '160px', display: 'flex', flexDirection: 'column' }}>
      {ev.length === 0 ? (
        <div class="hint">Nothing has happened yet.</div>
      ) : (
        <VirtualList
          items={ev}
          rowHeight={30}
          height="100%"
          stickToEnd
          label="World events"
          keyOf={(e) => e.seq}
          render={(e) => (
            <>
              <span class="muted mono" style={{ minWidth: '74px', fontSize: '12px' }}>{formatYear(e.year)}</span>
              {e.places.length > 0 ? (
                <button class="linkish" onClick={() => flyToCell(e.places[0].cell)} title="Fly to where it happened">
                  {titleCase(e.type)}{eventDetail(e)}
                </button>
              ) : (
                <span>{titleCase(e.type)}{eventDetail(e)}</span>
              )}
            </>
          )}
        />
      )}
    </div>
  );
}

export const PANELS: Record<PanelId, PanelDef> = {
  world: { id: 'world', title: 'World', key: 'W', home: 'left', icon: IconGlobe, component: WorldPanel },
  layers: { id: 'layers', title: 'Layers', key: 'L', home: 'left', icon: IconLayers, component: LayersPanel },
  inspector: { id: 'inspector', title: 'Inspector', key: 'I', home: 'right', icon: IconInfo, component: InspectorPanel },
  detail: { id: 'detail', title: 'Detail & performance', key: 'D', home: 'right', icon: IconGauge, component: DetailPanel },
  tech: { id: 'tech', title: 'Tech web', key: 'T', home: 'right', icon: IconTech, component: TechPanel, page: true },
  saves: { id: 'saves', title: 'Saved worlds', key: 'S', home: 'right', icon: IconSave, component: SavesPanel, page: true },
  events: { id: 'events', title: 'Events', key: 'V', home: 'right', icon: IconList, component: EventsPanel },
};

export function PanelBody({ id }: { id: PanelId }): ComponentChildren {
  const C = PANELS[id].component;
  return <C />;
}

export { IconCopy };
