// Fixed-row-height virtualized list (DESIGN.md §6): only visible rows plus 6 overscan exist.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

export function VirtualList<T>(props: {
  items: T[];
  rowHeight: number;
  height: number | string;
  render: (item: T, index: number) => ComponentChildren;
  keyOf?: (item: T, index: number) => string | number;
  stickToEnd?: boolean;
  label?: string;
}) {
  const { items, rowHeight, render } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [viewH, setViewH] = useState(300);
  const atEnd = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (el && props.stickToEnd && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [items.length]);
  const overscan = 6;
  const first = Math.max(0, Math.floor(scroll / rowHeight) - overscan);
  const last = Math.min(items.length, Math.ceil((scroll + viewH) / rowHeight) + overscan);
  const rows = [];
  for (let i = first; i < last; i++) {
    rows.push(
      <div class="vrow" role="listitem" key={props.keyOf ? props.keyOf(items[i], i) : i} style={{ height: `${rowHeight}px`, transform: `translateY(${i * rowHeight}px)` }}>
        {render(items[i], i)}
      </div>,
    );
  }
  return (
    <div
      class="vlist"
      ref={ref}
      role="list"
      aria-label={props.label}
      style={{ height: typeof props.height === 'number' ? `${props.height}px` : props.height }}
      onScroll={(e) => {
        const el = e.currentTarget as HTMLDivElement;
        setScroll(el.scrollTop);
        atEnd.current = el.scrollTop + el.clientHeight >= el.scrollHeight - rowHeight;
      }}
    >
      <div class="vlist-inner" style={{ height: `${items.length * rowHeight}px` }}>
        {rows}
      </div>
    </div>
  );
}
