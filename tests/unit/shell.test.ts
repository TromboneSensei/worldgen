// The app shell (session 4 review): one drawer at a time, a pinned second panel, workspaces,
// the floating inspector's placement, the era-aware clock, the tree-of-life layout and the
// command palette's matching.
import { describe, expect, it } from 'vitest';
import { MOMENT_INDEX, eraOf, isMoment, maxSpeedIndex, slowFor } from '../../src/app/clock.ts';
import { matchCommands } from '../../src/app/match.ts';
import {
  MIN_DRAWER, cardPlacement, clampDrawer, closePanel, defaultShell, isOpen, openDrawer, pinPanel, toggleDrawer, validateShell,
} from '../../src/app/shell.ts';
import { layoutTree, timeTicks } from '../../src/app/treelayout.ts';
import type { WorldEvent } from '../../src/sim/events.ts';
import { SPEEDS } from '../../src/worker/protocol.ts';
import type { TreeData } from '../../src/worker/protocol.ts';

describe('drawers', () => {
  it('opens one drawer at a time; a second click closes it', () => {
    let s = defaultShell();
    expect(s.drawer).toBe('world');
    s = toggleDrawer(s, 'layers');
    expect(s.drawer).toBe('layers');
    s = toggleDrawer(s, 'layers');
    expect(s.drawer).toBeNull();
    // tech and saves are workspaces, never drawers
    expect(toggleDrawer(s, 'tech')).toEqual(s);
  });
  it('pins a second panel on the right; the drawer and the pin never show the same panel', () => {
    let s = toggleDrawer(defaultShell(), 'life');
    s = pinPanel(s, 'layers');
    expect(s.drawer).toBe('life');
    expect(s.pinned).toBe('layers');
    s = pinPanel(s, 'life'); // the open drawer moves to the pin
    expect(s.pinned).toBe('life');
    expect(s.drawer).toBeNull();
    expect(openDrawer(s, 'life')).toEqual(s); // already shown, pinned
    s = toggleDrawer(s, 'life'); // a rail click on a pinned panel unpins it
    expect(isOpen(s, 'life')).toBe(false);
    expect(closePanel(pinPanel(s, 'events'), 'events').pinned).toBeNull();
  });
  it('stores only well-formed shells', () => {
    expect(validateShell('junk')).toEqual(defaultShell());
    expect(validateShell({ v: 1, docks: {} })).toEqual(defaultShell());
    const s = validateShell({ v: 2, drawer: 'layers', pinned: 'layers', drawerW: 50, pinW: 99999 });
    expect(s).toEqual({ v: 2, drawer: 'layers', pinned: null, drawerW: MIN_DRAWER, pinW: 1600 });
    expect(validateShell({ v: 2, drawer: 'tech', pinned: 'bogus' }).drawer).toBeNull();
    expect(validateShell(JSON.parse(JSON.stringify(pinPanel(defaultShell(), 'life'))))).toEqual(pinPanel(defaultShell(), 'life'));
  });
  it('drawer widths clamp between 280 px and 42% of the window', () => {
    expect(clampDrawer(10, 1920)).toBe(280);
    expect(clampDrawer(5000, 1920)).toBe(Math.round(1920 * 0.42));
  });
});

describe('the floating inspector', () => {
  const area = { left: 68, top: 48, right: 1366, bottom: 716 };
  const card = { w: 320, h: 430 };
  it('sits beside the place, on the side with room, inside the free area', () => {
    const r = cardPlacement(400, 300, card, area);
    expect(r.x).toBeGreaterThan(400); // right of the point
    const l = cardPlacement(1300, 300, card, area);
    expect(l.x + card.w).toBeLessThan(1300); // left of the point
    for (const [x, y] of [[70, 50], [1360, 710], [700, 700], [700, 50]]) {
      const p = cardPlacement(x, y, card, area);
      expect(p.x).toBeGreaterThanOrEqual(area.left);
      expect(p.x + card.w).toBeLessThanOrEqual(area.right);
      expect(p.y).toBeGreaterThanOrEqual(area.top);
      expect(p.y + card.h).toBeLessThanOrEqual(area.bottom);
    }
  });
});

const ev = (type: string, data: Record<string, unknown> = {}): WorldEvent => ({ seq: 1, year: 1e9, type, data, actors: [], places: [] }) as unknown as WorldEvent;

describe('the era-aware clock', () => {
  it('runs at any speed in deep time, at most 1 Myr/s once a mind appears', () => {
    expect(maxSpeedIndex('deep')).toBe(SPEEDS.length - 1);
    expect(SPEEDS[maxSpeedIndex('sapient')]).toBe(1e6);
    expect(eraOf(null)).toBe('deep');
    expect(eraOf({ sapient: 0, sapientEver: false })).toBe('deep');
    expect(eraOf({ sapient: 1, sapientEver: true })).toBe('sapient');
    // the era stays once a mind has lived, so its history is still told slowly
    expect(eraOf({ sapient: 0, sapientEver: true })).toBe('sapient');
  });
  it('slows for historic moments only', () => {
    expect(isMoment(ev('mass_extinction'))).toBe(true);
    expect(isMoment(ev('first_animals'))).toBe(true);
    expect(isMoment(ev('sapience', { first: 0 }))).toBe(true);
    expect(isMoment(ev('earthquake'))).toBe(false);
    expect(isMoment(ev('adaptive_radiation'))).toBe(false);
    expect(isMoment(ev('impact', { diameterKm: 2 }))).toBe(false);
    expect(isMoment(ev('impact', { diameterKm: 12 }))).toBe(true);
  });
  it('lingers on a moment, then returns to the chosen speed; a later moment extends it', () => {
    const fast = SPEEDS.length - 2;
    const a = slowFor(fast, true, 1000, 'Mass extinction', null)!;
    expect(a.index).toBe(MOMENT_INDEX);
    expect(a.moment.resume).toBe(fast);
    const b = slowFor(a.index, true, 3000, 'First animals', a.moment)!;
    expect(b.moment.resume).toBe(fast); // still goes back to the person's speed
    expect(b.moment.until).toBeGreaterThan(a.moment.until);
    expect(slowFor(fast, false, 1000, 'x', null)).toBeNull(); // paused: nothing to slow
    expect(slowFor(MOMENT_INDEX - 1, true, 1000, 'x', null)).toBeNull(); // already slow
  });
});

function tree(parents: number[], died: number[] = []): TreeData {
  const n = parents.length + 1;
  const t: TreeData = {
    year: 100, n,
    parent: Int32Array.from([0, ...parents]),
    born: Float64Array.from({ length: n }, (_, i) => i),
    died: Float64Array.from({ length: n }, (_, i) => (died.includes(i) ? 50 : -1)),
    kingdom: new Uint8Array(n), end: new Uint8Array(n), sapient: new Uint8Array(n), peak: new Float32Array(n),
    names: Array.from({ length: n }, (_, i) => `s${i}`),
  };
  return t;
}

describe('the tree of life layout', () => {
  // 1 ─┬─ 2 ─── 4
  //    └─ 3 ─┬─ 5
  //          └─ 6        7 (a second origin)
  const t = tree([0, 1, 1, 2, 3, 3, 0], [2, 4, 5]);
  it('lists every species once, each clade as a block under its founder', () => {
    const L = layoutTree(t, { collapsed: new Set(), livingOnly: false });
    expect(Array.from(L.order)).toEqual([1, 2, 4, 3, 5, 6, 7]);
    expect(L.rows).toBe(7);
    expect(L.desc[1]).toBe(5);
    expect(L.desc[3]).toBe(2);
    expect(L.living[1]).toBe(3); // 1, 3 and 6
  });
  it('folds a clade, and leaves out wholly extinct lineages on request', () => {
    const f = layoutTree(t, { collapsed: new Set([3]), livingOnly: false });
    expect(Array.from(f.order)).toEqual([1, 2, 4, 3, 7]);
    expect(f.row[5]).toBe(-1);
    const live = layoutTree(t, { collapsed: new Set(), livingOnly: true });
    expect(Array.from(live.order)).toEqual([1, 3, 6, 7]);
  });
  it('time ticks are round and cover the span', () => {
    const k = timeTicks(4.6e9, 5);
    expect(k[0]).toBe(0);
    expect(k[k.length - 1]).toBeLessThanOrEqual(4.6e9);
    expect(k[1] % 1e8).toBe(0);
  });
});

describe('the command palette', () => {
  const list = [
    { label: 'Temperature map', group: 'Base map' },
    { label: 'Show isotherms', group: 'Layers' },
    { label: 'Tree of life', group: 'Open' },
    { label: 'Tech web', group: 'Open' },
  ];
  it('finds by any words, best match first', () => {
    expect(matchCommands(list, 'te').map((c) => c.label)[0]).toMatch(/^Te/);
    expect(matchCommands(list, 'tree').map((c) => c.label)).toEqual(['Tree of life']);
    expect(matchCommands(list, 'open tech').map((c) => c.label)).toEqual(['Tech web']);
    expect(matchCommands(list, 'zzz')).toEqual([]);
    expect(matchCommands(list, '  ')).toHaveLength(4);
  });
});
