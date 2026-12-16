// The app shell model (DESIGN.md §6, session 4 review): a labelled rail of tools, one drawer at
// a time beside the globe (a second can be pinned on the other side), full-screen workspaces for
// browsing that does not need the world, and a floating inspector. Pure functions plus storage.

export type PanelId = 'world' | 'layers' | 'inspector' | 'life' | 'peoples' | 'detail' | 'tech' | 'saves' | 'events';
export const PANEL_IDS: PanelId[] = ['world', 'layers', 'inspector', 'life', 'peoples', 'detail', 'tech', 'saves', 'events'];

/** Full-screen views: the world is not what you are looking at. */
export type WorkspaceId = 'atlas' | 'tree' | 'timeline' | 'tech' | 'saves';
export const WORKSPACE_IDS: WorkspaceId[] = ['atlas', 'tree', 'timeline', 'tech', 'saves'];

/** Panels that live in a drawer beside the globe (the others open as workspaces). */
export const DRAWER_PANELS: PanelId[] = ['world', 'layers', 'life', 'peoples', 'events', 'detail', 'inspector'];

export interface Shell {
  v: 2;
  /** The drawer beside the rail (left), or none. */
  drawer: PanelId | null;
  /** A second panel pinned on the right (shift-click), or none. */
  pinned: PanelId | null;
  drawerW: number;
  pinW: number;
}

export const SHELL_KEY = 'worldgen.shell.v2';
export const MIN_DRAWER = 280;
export const MAX_DRAWER_FRACTION = 0.42;
/** The rail's width on desktop (px). */
export const RAIL_W = 68;

export function defaultShell(): Shell {
  // a first visit opens the World drawer: that is where a world is made
  return { v: 2, drawer: 'world', pinned: null, drawerW: 340, pinW: 340 };
}

export function isDrawerPanel(id: PanelId): boolean {
  return DRAWER_PANELS.includes(id);
}

/** Shows a panel in the drawer (a pinned panel stays where it is). */
export function openDrawer(s: Shell, id: PanelId): Shell {
  if (!isDrawerPanel(id) || s.pinned === id) return s;
  return { ...s, drawer: id };
}

/** A rail click: opens the panel in the drawer, or closes it (or unpins it) if it is showing. */
export function toggleDrawer(s: Shell, id: PanelId): Shell {
  if (!isDrawerPanel(id)) return s;
  if (s.drawer === id) return { ...s, drawer: null };
  if (s.pinned === id) return { ...s, pinned: null };
  return { ...s, drawer: id };
}

/** A shift-click: pins the panel on the right, so two panels can be open at once. */
export function pinPanel(s: Shell, id: PanelId): Shell {
  if (!isDrawerPanel(id)) return s;
  if (s.pinned === id) return { ...s, pinned: null };
  return { ...s, pinned: id, drawer: s.drawer === id ? null : s.drawer };
}

export function closePanel(s: Shell, id: PanelId): Shell {
  return { ...s, drawer: s.drawer === id ? null : s.drawer, pinned: s.pinned === id ? null : s.pinned };
}

export function isOpen(s: Shell, id: PanelId): boolean {
  return s.drawer === id || s.pinned === id;
}

export function clampDrawer(w: number, viewport: number): number {
  return Math.round(Math.max(MIN_DRAWER, Math.min(w, Math.max(MIN_DRAWER, viewport * MAX_DRAWER_FRACTION))));
}

/** Accepts only a well-formed stored shell; anything else is the default. */
export function validateShell(raw: unknown): Shell {
  const d = defaultShell();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<Shell>;
  if (r.v !== 2) return d;
  const panel = (x: unknown): PanelId | null => (typeof x === 'string' && DRAWER_PANELS.includes(x as PanelId) ? (x as PanelId) : null);
  const width = (x: unknown, dflt: number) => (typeof x === 'number' && isFinite(x) ? Math.max(MIN_DRAWER, Math.min(1600, Math.round(x))) : dflt);
  const drawer = panel(r.drawer);
  let pinned = panel(r.pinned);
  if (pinned === drawer) pinned = null;
  return { v: 2, drawer, pinned, drawerW: width(r.drawerW, d.drawerW), pinW: width(r.pinW, d.pinW) };
}

export function loadShell(store: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): Shell {
  try {
    const s = store?.getItem(SHELL_KEY);
    return s ? validateShell(JSON.parse(s)) : defaultShell();
  } catch {
    return defaultShell();
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
export function saveShellDebounced(s: Shell): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(SHELL_KEY, JSON.stringify(s));
    } catch {
      /* storage may be unavailable (private mode, artifact sandbox) */
    }
  }, 300);
}

/**
 * Where the floating inspector card goes for a click at (x, y): beside the point, on the side with
 * more room, kept inside the free area (between the drawers, below the top bar, above the time bar).
 */
export function cardPlacement(
  x: number, y: number, card: { w: number; h: number }, area: { left: number; top: number; right: number; bottom: number },
): { x: number; y: number } {
  const gap = 18;
  const roomRight = area.right - x, roomLeft = x - area.left;
  let cx = roomRight >= card.w + gap || roomRight >= roomLeft ? x + gap : x - gap - card.w;
  let cy = y - card.h * 0.3;
  cx = Math.max(area.left + 8, Math.min(cx, area.right - card.w - 8));
  cy = Math.max(area.top + 8, Math.min(cy, area.bottom - card.h - 8));
  return { x: Math.round(cx), y: Math.round(cy) };
}
