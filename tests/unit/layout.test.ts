import { describe, expect, it } from 'vitest';
import { PANEL_IDS, clampDock, defaultLayout, findPanel, hidePanel, movePanel, setCollapsed, togglePanel, validateLayout } from '../../src/app/layout.ts';

function allIds(l: ReturnType<typeof defaultLayout>): string[] {
  return [...l.docks.left.panels, ...l.docks.right.panels, ...l.docks.bottom.panels].map((p) => p.id).concat(l.hidden).sort();
}

describe('dock layout model', () => {
  it('every panel appears exactly once', () => {
    expect(allIds(defaultLayout())).toEqual([...PANEL_IDS].sort());
  });
  it('moving, hiding and toggling keep panels unique', () => {
    let l = defaultLayout();
    l = movePanel(l, 'world', 'right', 1);
    expect(findPanel(l, 'world')).toEqual({ dock: 'right', index: 1 });
    l = movePanel(l, 'tech', 'bottom', 0);
    expect(l.hidden).not.toContain('tech');
    l = hidePanel(l, 'layers');
    expect(findPanel(l, 'layers')).toBeNull();
    l = togglePanel(l, 'layers', 'left');
    expect(findPanel(l, 'layers')?.dock).toBe('left');
    l = setCollapsed(l, 'layers', true);
    l = togglePanel(l, 'layers', 'left'); // collapsed -> expanded, not hidden
    expect(l.docks.left.panels.find((p) => p.id === 'layers')?.collapsed).toBe(false);
    expect(allIds(l)).toEqual([...PANEL_IDS].sort());
  });
  it('a hidden panel comes back where it was, and that survives storage', () => {
    let l = movePanel(defaultLayout(), 'world', 'right', 1);
    l = hidePanel(l, 'world');
    l = validateLayout(JSON.parse(JSON.stringify(l)));
    l = togglePanel(l, 'world', 'left');
    expect(findPanel(l, 'world')).toEqual({ dock: 'right', index: 1 });
    expect(validateLayout({ ...defaultLayout(), last: { world: { dock: 'nowhere', index: -1 } } }).last).toEqual({});
  });
  it('reordering within a dock lands at the drop index', () => {
    let l = defaultLayout();
    l = movePanel(l, 'world', 'left', 2); // after layers
    expect(l.docks.left.panels.map((p) => p.id)).toEqual(['layers', 'world']);
  });
  it('rejects malformed stored layouts and repairs missing panels', () => {
    expect(validateLayout('nope')).toEqual(defaultLayout());
    expect(validateLayout({ v: 2 })).toEqual(defaultLayout());
    const l = validateLayout({ v: 1, docks: { left: { size: 99999, panels: [{ id: 'world' }, { id: 'world' }, { id: 'bogus' }] }, right: { size: 300, panels: [] }, bottom: { size: 200, panels: [] } }, hidden: [] });
    expect(l.docks.left.panels.map((p) => p.id)).toEqual(['world']);
    expect(l.docks.left.size).toBe(1600);
    expect(allIds(l)).toEqual([...PANEL_IDS].sort());
  });
  it('dock sizes clamp between 260 px and 46% of the viewport', () => {
    expect(clampDock(100, 1920)).toBe(260);
    expect(clampDock(2000, 1920)).toBe(Math.round(1920 * 0.46));
  });
});

describe('panels added later', () => {
  it('a layout saved before the Life panel existed gets it in its default dock', () => {
    const old = { v: 1, docks: { left: { size: 320, panels: [{ id: 'world' }] }, right: { size: 320, panels: [{ id: 'inspector' }] }, bottom: { size: 280, panels: [] } }, hidden: ['detail'] };
    const l = validateLayout(old);
    expect(l.docks.right.panels.map((p) => p.id)).toContain('life');
    const hiddenOnPurpose = validateLayout({ ...old, hidden: ['detail', 'life'] });
    expect(hiddenOnPurpose.hidden).toContain('life');
  });
});
