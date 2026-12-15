// Dock layout model (DESIGN.md §6). Pure functions plus localStorage persistence.

export type DockId = 'left' | 'right' | 'bottom';
export type PanelId = 'world' | 'layers' | 'inspector' | 'life' | 'detail' | 'tech' | 'saves' | 'events';

export const PANEL_IDS: PanelId[] = ['world', 'layers', 'inspector', 'life', 'detail', 'tech', 'saves', 'events'];

export interface PanelSlot {
  id: PanelId;
  collapsed: boolean;
}

export interface DockState {
  size: number; // px (width for side docks, height for the bottom dock)
  panels: PanelSlot[];
}

export interface Layout {
  v: 1;
  docks: Record<DockId, DockState>;
  hidden: PanelId[];
  /** Where each hidden panel was last shown, so showing it again puts it back there. */
  last?: Partial<Record<PanelId, { dock: DockId; index: number }>>;
}

/** Panels added after layout v1 was first saved (session 4: Life). */
const LATER_PANELS: PanelId[] = ['life'];

export const LAYOUT_KEY = 'worldgen.layout.v1';
export const MIN_DOCK = 260;
export const MAX_DOCK_FRACTION = 0.46;

export function defaultLayout(): Layout {
  return {
    v: 1,
    docks: {
      left: { size: 320, panels: [{ id: 'world', collapsed: false }, { id: 'layers', collapsed: false }] },
      right: { size: 320, panels: [{ id: 'inspector', collapsed: false }, { id: 'life', collapsed: true }, { id: 'events', collapsed: true }] },
      bottom: { size: 280, panels: [] },
    },
    hidden: ['detail', 'tech', 'saves'],
  };
}

function clone(l: Layout): Layout {
  return {
    v: 1,
    docks: {
      left: { size: l.docks.left.size, panels: l.docks.left.panels.map((p) => ({ ...p })) },
      right: { size: l.docks.right.size, panels: l.docks.right.panels.map((p) => ({ ...p })) },
      bottom: { size: l.docks.bottom.size, panels: l.docks.bottom.panels.map((p) => ({ ...p })) },
    },
    hidden: [...l.hidden],
    last: { ...(l.last ?? {}) },
  };
}

export function findPanel(l: Layout, id: PanelId): { dock: DockId; index: number } | null {
  for (const d of ['left', 'right', 'bottom'] as DockId[]) {
    const i = l.docks[d].panels.findIndex((p) => p.id === id);
    if (i >= 0) return { dock: d, index: i };
  }
  return null;
}

/** Moves a panel to a dock position (also un-hides it). */
export function movePanel(l: Layout, id: PanelId, dock: DockId, index: number): Layout {
  const out = clone(l);
  const at = findPanel(out, id);
  let slot: PanelSlot = { id, collapsed: false };
  if (at) {
    slot = out.docks[at.dock].panels.splice(at.index, 1)[0];
    if (at.dock === dock && at.index < index) index--;
  }
  out.hidden = out.hidden.filter((h) => h !== id);
  const list = out.docks[dock].panels;
  list.splice(Math.max(0, Math.min(index, list.length)), 0, slot);
  return out;
}

export function hidePanel(l: Layout, id: PanelId): Layout {
  const out = clone(l);
  const at = findPanel(out, id);
  if (at) {
    out.docks[at.dock].panels.splice(at.index, 1);
    out.last = { ...(out.last ?? {}), [id]: { dock: at.dock, index: at.index } };
  }
  if (!out.hidden.includes(id)) out.hidden.push(id);
  return out;
}

/**
 * Shows a hidden panel where it was last shown (else at the top of its home dock), or expands
 * it if collapsed; hides a visible one.
 */
export function togglePanel(l: Layout, id: PanelId, home: DockId): Layout {
  const at = findPanel(l, id);
  if (!at) {
    const last = l.last?.[id];
    return last ? movePanel(l, id, last.dock, last.index) : movePanel(l, id, home, 0);
  }
  const slot = l.docks[at.dock].panels[at.index];
  if (slot.collapsed) return setCollapsed(l, id, false);
  return hidePanel(l, id);
}

export function setCollapsed(l: Layout, id: PanelId, collapsed: boolean): Layout {
  const out = clone(l);
  const at = findPanel(out, id);
  if (at) out.docks[at.dock].panels[at.index].collapsed = collapsed;
  return out;
}

export function resizeDock(l: Layout, dock: DockId, size: number, viewport: number): Layout {
  const out = clone(l);
  out.docks[dock].size = clampDock(size, viewport);
  return out;
}

export function clampDock(size: number, viewport: number): number {
  return Math.round(Math.max(MIN_DOCK, Math.min(size, Math.max(MIN_DOCK, viewport * MAX_DOCK_FRACTION))));
}

/** Accepts only well-formed layouts; anything else falls back to the default. */
export function validateLayout(raw: unknown): Layout {
  const d = defaultLayout();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<Layout>;
  if (r.v !== 1 || !r.docks) return d;
  const seen = new Set<PanelId>();
  const out: Layout = { v: 1, docks: { left: { size: 320, panels: [] }, right: { size: 320, panels: [] }, bottom: { size: 280, panels: [] } }, hidden: [] };
  for (const dock of ['left', 'right', 'bottom'] as DockId[]) {
    const src = (r.docks as Record<string, DockState>)[dock];
    if (!src || !Array.isArray(src.panels)) return d;
    out.docks[dock].size = typeof src.size === 'number' && isFinite(src.size) ? Math.max(MIN_DOCK, Math.min(1600, src.size)) : d.docks[dock].size;
    for (const p of src.panels) {
      if (!p || !PANEL_IDS.includes(p.id) || seen.has(p.id)) continue;
      seen.add(p.id);
      out.docks[dock].panels.push({ id: p.id, collapsed: !!p.collapsed });
    }
  }
  // a panel added after the layout was saved takes its default place (a missing older one is hidden)
  const oldHidden = Array.isArray(r.hidden) ? r.hidden : [];
  for (const id of PANEL_IDS) {
    if (seen.has(id)) continue;
    const home = (['left', 'right', 'bottom'] as DockId[]).find((k) => d.docks[k].panels.some((p) => p.id === id));
    if (LATER_PANELS.includes(id) && !oldHidden.includes(id) && home) {
      const at = d.docks[home].panels.find((p) => p.id === id)!;
      out.docks[home].panels.push({ ...at });
    } else out.hidden.push(id);
  }
  const last = (r as { last?: unknown }).last;
  if (last && typeof last === 'object') {
    out.last = {};
    for (const id of PANEL_IDS) {
      const e = (last as Record<string, { dock?: unknown; index?: unknown }>)[id];
      if (e && (e.dock === 'left' || e.dock === 'right' || e.dock === 'bottom') && Number.isInteger(e.index) && (e.index as number) >= 0) out.last[id] = { dock: e.dock, index: e.index as number };
    }
  }
  return out;
}

export function loadLayout(): Layout {
  try {
    const s = localStorage.getItem(LAYOUT_KEY);
    return s ? validateLayout(JSON.parse(s)) : defaultLayout();
  } catch {
    return defaultLayout();
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
export function saveLayoutDebounced(l: Layout): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(l));
    } catch {
      /* storage may be unavailable (private mode, artifact sandbox) */
    }
  }, 300);
}
