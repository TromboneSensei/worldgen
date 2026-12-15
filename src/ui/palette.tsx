// The command palette (Ctrl-K, or the search button): type to find any panel, workspace, map,
// layer, action or species, and run it with Enter.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { controller } from '../app/controller.ts';
import * as S from '../app/store.ts';
import { BASES, OVERLAYS, toggleOverlay, withBase } from '../render/layers.ts';
import { PANEL_IDS } from '../app/shell.ts';
import { openPanel, openWorkspace, toggleChrome } from './App.tsx';
import { PANELS, newRandomWorld } from './panels.tsx';
import { WORKSPACES } from './workspace.tsx';
import { showSpecies } from './life.tsx';
import { IconSearch } from './icons.tsx';
import { matchCommands } from '../app/match.ts';

export interface Command {
  id: string;
  label: string;
  group: string;
  hint?: string;
  run: () => void;
}

export function commands(): Command[] {
  const out: Command[] = [];
  for (const id of PANEL_IDS) {
    const P = PANELS[id];
    out.push({ id: `panel:${id}`, label: P.title, group: 'Open', hint: P.key, run: () => openPanel(id) });
  }
  for (const [id, W] of Object.entries(WORKSPACES)) {
    if (id === 'tech' || id === 'saves') continue;
    out.push({ id: `ws:${id}`, label: W.title, group: 'Open', run: () => openWorkspace(id as keyof typeof WORKSPACES) });
  }
  for (const b of BASES) out.push({ id: `base:${b.id}`, label: `${b.name} map`, group: 'Base map', run: () => (S.layers.value = withBase(S.layers.value, b.id)) });
  for (const o of OVERLAYS) {
    const on = S.layers.value.overlays.some((x) => x.id === o.id);
    out.push({ id: `ov:${o.id}`, label: `${on ? 'Hide' : 'Show'} ${o.name.toLowerCase()}`, group: 'Layers', run: () => (S.layers.value = toggleOverlay(S.layers.value, o.id)) });
  }
  out.push(
    { id: 'act:play', label: S.playing.value ? 'Pause' : 'Play', group: 'Time', hint: 'Space', run: () => controller.togglePlay() },
    { id: 'act:faster', label: 'Faster', group: 'Time', hint: '+', run: () => controller.setSpeed(S.speedIndex.value + 1) },
    { id: 'act:slower', label: 'Slower', group: 'Time', hint: '−', run: () => controller.setSpeed(S.speedIndex.value - 1) },
    { id: 'act:autoslow', label: `${S.autoSlow.value ? 'Stop slowing' : 'Slow'} down for historic moments`, group: 'Time', run: () => (S.autoSlow.value = !S.autoSlow.value) },
    { id: 'act:view', label: S.layers.value.view === 'flat' ? 'Globe view' : 'Flat map', group: 'View', hint: 'M', run: () => (S.layers.value = { ...S.layers.value, view: S.layers.value.view === 'flat' ? 'globe' : 'flat' }) },
    { id: 'act:chrome', label: 'Hide all controls (just the world)', group: 'View', hint: 'F', run: () => toggleChrome() },
    { id: 'act:new', label: 'New random world', group: 'World', hint: 'N', run: () => newRandomWorld() },
    { id: 'act:save', label: 'Save this world', group: 'World', run: () => void controller.save() },
    { id: 'act:help', label: 'Shortcuts and help', group: 'Help', hint: '?', run: () => (S.helpOpen.value = true) },
  );
  return out;
}

export function Palette() {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    if (S.frameStats.value?.life) controller.requestSpecies();
  }, []);
  const list = useMemo(() => {
    const base = matchCommands(commands(), q);
    // species by name, once at least two letters are typed
    if (q.trim().length >= 2) {
      const ql = q.trim().toLowerCase();
      const sp = S.speciesRows.value.filter((r) => r.name.toLowerCase().includes(ql)).slice(0, 8);
      for (const r of sp) base.push({ id: `sp:${r.id}`, label: r.name + (r.died >= 0 ? ' †' : ''), group: 'Species', run: () => showSpecies(r.id) });
    }
    return base.slice(0, 40);
  }, [q, S.speciesRows.value]);
  const close = () => (S.paletteOpen.value = false);
  const run = (c: Command | undefined) => {
    if (!c) return;
    close();
    c.run();
  };
  return (
    <div class="help-backdrop" onClick={(e) => e.target === e.currentTarget && close()}>
      <div class="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div class="palette-input row">
          <IconSearch size={18} />
          <input
            ref={input}
            class="grow"
            placeholder="Find a panel, map, layer, action or species…"
            aria-label="Command"
            value={q}
            onInput={(e) => { setQ((e.target as HTMLInputElement).value); setI(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { setI(Math.min(list.length - 1, i + 1)); e.preventDefault(); }
              else if (e.key === 'ArrowUp') { setI(Math.max(0, i - 1)); e.preventDefault(); }
              else if (e.key === 'Enter') run(list[i]);
              else if (e.key === 'Escape') close();
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div class="palette-list" role="listbox">
          {list.map((c, k) => (
            <button class={`palette-item ${k === i ? 'on' : ''}`} role="option" aria-selected={k === i} onMouseEnter={() => setI(k)} onClick={() => run(c)}>
              <span class="muted palette-group">{c.group}</span>
              <span class="grow">{c.label}</span>
              {c.hint && <kbd>{c.hint}</kbd>}
            </button>
          ))}
          {list.length === 0 && <div class="hint" style={{ padding: '10px' }}>Nothing matches.</div>}
        </div>
      </div>
    </div>
  );
}
