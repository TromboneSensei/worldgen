// The tree of life (session 4 review): every species that ever lived, time across, one row per
// species in clade order. Branches are coloured by kingdom; mass extinctions are bands; an
// extinct line ends in a mark for what ended it. Drawn on a canvas the size of the view, so a
// tree of thousands of species scrolls smoothly. On a phone, time runs down the screen.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { controller } from '../app/controller.ts';
import { formatYear } from '../app/format.ts';
import * as S from '../app/store.ts';
import { layoutTree, timeTicks, type TreeLayout } from '../app/treelayout.ts';
import { END } from '../sim/life/species.ts';
import type { TreeData } from '../worker/protocol.ts';
import { IconKingdom } from './icons.tsx';

export const KINGDOM_COLOR = ['#5fd3c8', '#7ccf6a', '#c9a3f0', '#ffb05c'];
export const KINGDOM_LABEL = ['Microbes', 'Plants', 'Fungi', 'Animals'];
const END_MARK: Record<number, { c: string; label: string; shape: 'circle' | 'diamond' | 'square' | 'star' | 'triangle' | 'bar' | 'cross' }> = {
  [END.climate]: { c: '#7fb2ff', label: 'Climate', shape: 'circle' },
  [END.energy]: { c: '#e8d36a', label: 'Starved', shape: 'diamond' },
  [END.habitat]: { c: '#c49a6c', label: 'Habitat lost', shape: 'square' },
  [END.impact]: { c: '#ff9a4a', label: 'Impact', shape: 'star' },
  [END.volcanism]: { c: '#ff5a4a', label: 'Volcanism', shape: 'triangle' },
  [END.decline]: { c: '#9aa4b2', label: 'Decline', shape: 'bar' },
  [END.worldDeath]: { c: '#ffffff', label: 'World died', shape: 'cross' },
};

const PAD = { head: 26, start: 12, end: 150 };

function mark(g: CanvasRenderingContext2D, shape: string, x: number, y: number, r: number): void {
  g.beginPath();
  switch (shape) {
    case 'circle': g.arc(x, y, r, 0, Math.PI * 2); g.stroke(); return;
    case 'diamond': g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); g.fill(); return;
    case 'square': g.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6); g.fill(); return;
    case 'triangle': g.moveTo(x, y - r); g.lineTo(x + r, y + r * 0.8); g.lineTo(x - r, y + r * 0.8); g.closePath(); g.fill(); return;
    case 'star':
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 4;
        g.moveTo(x - Math.cos(a) * r * 1.2, y - Math.sin(a) * r * 1.2);
        g.lineTo(x + Math.cos(a) * r * 1.2, y + Math.sin(a) * r * 1.2);
      }
      g.stroke();
      return;
    case 'cross': g.moveTo(x - r, y - r); g.lineTo(x + r, y + r); g.moveTo(x + r, y - r); g.lineTo(x - r, y + r); g.stroke(); return;
    default: g.moveTo(x, y - r); g.lineTo(x, y + r); g.stroke();
  }
}

/** The canvas view of the tree, with its toolbar and legend. */
export function TreeView({ vertical }: { vertical: boolean }) {
  const t = S.tree.value;
  const [livingOnly, setLivingOnly] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [rowPx, setRowPx] = useState(0); // 0: fit
  useEffect(() => {
    controller.requestTree();
    const id = setInterval(() => controller.requestTree(), 4000);
    return () => clearInterval(id);
  }, []);
  const lay = useMemo(() => (t ? layoutTree(t, { collapsed, livingOnly }) : null), [t, collapsed, livingOnly]);
  const toggle = (s: number) => {
    const c = new Set(collapsed);
    if (c.has(s)) c.delete(s);
    else c.add(s);
    setCollapsed(c);
  };
  if (!t || t.n <= 1) return <div class="hint" data-testid="no-tree">No life yet: the tree starts with the first species.</div>;
  const massYears = S.events.value.filter((e) => e.type === 'mass_extinction').map((e) => e.year);
  return (
    <div class="tree-view">
      <div class="tree-tools row wrap">
        <label class="check"><input type="checkbox" checked={livingOnly} onChange={() => setLivingOnly(!livingOnly)} /> Living lineages only</label>
        <button class="btn small" onClick={() => setRowPx(Math.max(2, (rowPx || 4) / 1.5))} aria-label="Thinner rows">−</button>
        <button class="btn small" onClick={() => setRowPx(Math.min(28, (rowPx || 4) * 1.5))} aria-label="Taller rows">+</button>
        <button class="btn small" onClick={() => setRowPx(0)}>Fit</button>
        {collapsed.size > 0 && <button class="btn small" onClick={() => setCollapsed(new Set())}>Unfold all ({collapsed.size})</button>}
        <span class="grow" />
        <span class="hint">{lay?.rows.toLocaleString('en-US')} shown · click: record · double-click: fold a clade</span>
      </div>
      {lay && <TreeCanvas t={t} lay={lay} vertical={vertical} rowPx={rowPx} massYears={massYears} collapsed={collapsed} onToggle={toggle} />}
      <div class="tree-legend row wrap" aria-label="Legend">
        {KINGDOM_LABEL.map((k, i) => <span class="legend-row"><span style={{ color: KINGDOM_COLOR[i], display: 'flex' }}><IconKingdom k={i} size={14} /></span>{k}</span>)}
        <span class="legend-row"><span class="swatch" style={{ background: 'rgba(255,90,90,0.35)' }} />Mass extinction</span>
        <span class="legend-row"><span style={{ color: '#ffd34d' }}>✦</span>Sapient</span>
        {Object.values(END_MARK).map((m) => <span class="legend-row"><EndSwatch m={m} />{m.label}</span>)}
      </div>
    </div>
  );
}

function EndSwatch({ m }: { m: { c: string; shape: string } }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, 12, 12);
    g.strokeStyle = g.fillStyle = m.c;
    g.lineWidth = 1.5;
    mark(g, m.shape, 6, 6, 4);
  }, []);
  return <canvas ref={ref} width={12} height={12} aria-hidden="true" />;
}

interface CanvasProps {
  t: TreeData;
  lay: TreeLayout;
  vertical: boolean;
  rowPx: number;
  massYears: number[];
  collapsed: Set<number>;
  onToggle: (s: number) => void;
}

function TreeCanvas({ t, lay, vertical, rowPx, massYears, collapsed, onToggle }: CanvasProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 600, h: 400 });
  const [hover, setHover] = useState<{ s: number; x: number; y: number } | null>(null);
  const sel = S.selectedSpecies.value;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // along: the axis rows run along (y on desktop, x on a phone); across: the time axis
  const along = vertical ? size.w : size.h;
  const across = vertical ? size.h : size.w;
  const rowH = rowPx > 0 ? rowPx : Math.max(2, Math.min(18, (along - PAD.head) / Math.max(1, lay.rows)));
  const total = lay.rows * rowH + PAD.head + 8;
  const timeLen = Math.max(60, across - PAD.start - (vertical ? 40 : PAD.end));
  const X = (year: number) => PAD.start + (year / Math.max(1, t.year)) * timeLen;
  const draw = () => {
    const c = canvas.current, el = scroller.current;
    if (!c || !el) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = size.w, H = size.h;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      c.style.width = `${W}px`;
      c.style.height = `${H}px`;
    }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    // draw in (time, row) space; a phone swaps the axes
    if (vertical) g.setTransform(0, dpr, dpr, 0, 0, 0);
    const scroll = vertical ? el.scrollLeft : el.scrollTop;
    const view = along;
    const Y = (r: number) => PAD.head + r * rowH + rowH / 2 - scroll;
    // mass extinctions: bands down the whole tree
    g.fillStyle = 'rgba(255,90,90,0.22)';
    for (const y of massYears) {
      const x = X(y);
      g.fillRect(x - 2, PAD.head - 4, 4, view);
    }
    // the time axis
    g.fillStyle = 'rgba(7,10,16,0.92)';
    g.fillRect(0, 0, across, PAD.head - 4);
    g.strokeStyle = 'rgba(152,163,182,0.25)';
    g.fillStyle = '#98a3b6';
    g.font = '11px system-ui, sans-serif';
    g.lineWidth = 1;
    for (const y of timeTicks(t.year, Math.max(2, Math.floor(timeLen / 110)))) {
      const x = X(y);
      g.beginPath();
      g.moveTo(x, PAD.head - 8);
      g.lineTo(x, view);
      g.stroke();
      if (!vertical) g.fillText(formatYear(y), x + 3, 13);
    }
    if (vertical) {
      // labels upright on a phone: undo the swap for the text
      g.save();
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const y of timeTicks(t.year, Math.max(2, Math.floor(timeLen / 110)))) g.fillText(formatYear(y), 4, X(y) - 3);
      g.restore();
    }
    const first = Math.max(0, Math.floor((scroll - PAD.head) / rowH) - 1);
    const last = Math.min(lay.rows - 1, Math.ceil((scroll + view) / rowH) + 1);
    // connectors (a child's line starts at its birth on its parent's row): any that cross the view
    g.lineWidth = 1;
    for (let r = 0; r < lay.rows; r++) {
      const s = lay.order[r];
      const p = t.parent[s];
      const pr = p > 0 ? lay.row[p] : -1;
      if (pr < 0) continue;
      if (Math.max(r, pr) < first || Math.min(r, pr) > last) continue;
      g.strokeStyle = KINGDOM_COLOR[t.kingdom[s]] + (t.died[s] >= 0 ? '55' : 'aa');
      const x = X(t.born[s]);
      g.beginPath();
      g.moveTo(x, Y(pr));
      g.lineTo(x, Y(r));
      g.stroke();
    }
    // the lines, end marks, wedges and names of the rows in view
    const nameOk = rowH >= 11;
    g.font = `${Math.min(13, Math.max(10, rowH - 3))}px system-ui, sans-serif`;
    for (let r = first; r <= last; r++) {
      const s = lay.order[r];
      const y = Y(r);
      const dead = t.died[s] >= 0;
      const x0 = X(t.born[s]), x1 = X(dead ? t.died[s] : t.year);
      if (s === sel) {
        g.fillStyle = 'rgba(92,182,255,0.18)';
        g.fillRect(0, y - rowH / 2, across, rowH);
      }
      const col = t.sapient[s] ? '#ffd34d' : KINGDOM_COLOR[t.kingdom[s]];
      g.strokeStyle = col + (dead ? '88' : 'ff');
      g.lineWidth = Math.max(1, Math.min(rowH * 0.7, 1 + (t.peak[s] - 6) / 4, 4)) * (t.sapient[s] ? 1.6 : 1);
      g.beginPath();
      g.moveTo(x0, y);
      g.lineTo(Math.max(x1, x0 + 1), y);
      g.stroke();
      g.lineWidth = 1.4;
      if (dead && rowH >= 3) {
        const m = END_MARK[t.end[s]];
        if (m) {
          g.strokeStyle = g.fillStyle = m.c;
          mark(g, m.shape, x1, y, Math.min(4, Math.max(1.5, rowH * 0.35)));
        }
      }
      // a folded clade: a wedge as long as the clade lived, with its size
      if (collapsed.has(s) && lay.desc[s] > 0) {
        g.fillStyle = KINGDOM_COLOR[t.kingdom[s]] + '55';
        g.beginPath();
        g.moveTo(x0, y);
        g.lineTo(x1 + 18, y - rowH * 0.45);
        g.lineTo(x1 + 18, y + rowH * 0.45);
        g.closePath();
        g.fill();
      }
      if (t.sapient[s]) {
        g.fillStyle = '#ffd34d';
        g.fillText('✦', x1 + 3, y + 4);
      }
      if (!vertical && (nameOk || s === sel)) {
        g.fillStyle = dead ? '#6b7689' : '#e8ecf3';
        const label = collapsed.has(s) && lay.desc[s] > 0 ? `${t.names[s]} (+${lay.desc[s]})` : t.names[s];
        g.fillText(label + (dead ? ' †' : ''), x1 + (collapsed.has(s) ? 22 : t.sapient[s] ? 14 : 5), y + 4);
      }
    }
  };
  useEffect(draw);
  const at = (e: MouseEvent): number => {
    const el = scroller.current!;
    const b = el.getBoundingClientRect();
    const a = vertical ? e.clientX - b.left + el.scrollLeft : e.clientY - b.top + el.scrollTop;
    const r = Math.floor((a - PAD.head) / rowH);
    return r >= 0 && r < lay.rows ? lay.order[r] : -1;
  };
  return (
    <div class="tree-box">
      <canvas ref={canvas} class="tree-canvas" />
      <div
        ref={scroller}
        class={`tree-scroll ${vertical ? 'vertical' : ''}`}
        data-testid="tree-canvas"
        onScroll={() => requestAnimationFrame(draw)}
        onClick={(e) => {
          const s = at(e as unknown as MouseEvent);
          if (s > 0) controller.selectSpecies(s, false);
        }}
        onDblClick={(e) => {
          const s = at(e as unknown as MouseEvent);
          if (s > 0 && lay.desc[s] > 0) onToggle(s);
        }}
        onMouseMove={(e) => {
          const s = at(e as unknown as MouseEvent);
          setHover(s > 0 ? { s, x: (e as MouseEvent).clientX, y: (e as MouseEvent).clientY } : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        <div style={vertical ? { width: `${total}px`, height: '1px' } : { height: `${total}px`, width: '1px' }} />
      </div>
      {hover && (
        <div class="tooltip" style={{ transform: `translate(${Math.min(hover.x + 14, window.innerWidth - 260)}px, ${hover.y + 14}px)` }}>
          <b style={{ fontStyle: 'italic' }}>{t.names[hover.s]}{t.died[hover.s] >= 0 ? ' †' : ''}</b>
          <div class="muted">
            {KINGDOM_LABEL[t.kingdom[hover.s]]} · {formatYear(t.born[hover.s])}–{t.died[hover.s] >= 0 ? formatYear(t.died[hover.s]) : 'now'}
            {lay.desc[hover.s] > 0 ? ` · ${lay.desc[hover.s]} descendants` : ''}
          </div>
        </div>
      )}
    </div>
  );
}

/** Totals for the stats pane: species ever, living, and how the extinct ones ended. */
export function treeStats(t: TreeData): { ever: number; living: number; byEnd: [string, number][]; byKingdom: number[] } {
  let living = 0;
  const ends = new Map<number, number>();
  const byKingdom = [0, 0, 0, 0];
  for (let s = 1; s < t.n; s++) {
    byKingdom[t.kingdom[s]]++;
    if (t.died[s] < 0) living++;
    else ends.set(t.end[s], (ends.get(t.end[s]) ?? 0) + 1);
  }
  const byEnd = [...ends.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [END_MARK[k]?.label ?? 'Other', v] as [string, number]);
  return { ever: t.n - 1, living, byEnd, byKingdom };
}
