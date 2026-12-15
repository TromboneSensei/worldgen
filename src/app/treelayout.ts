// Tree-of-life layout (session 4 review): one row per species in depth-first order, children by
// birth, so every clade is a contiguous block of rows under its founder. Pure; tested.
import type { TreeData } from '../worker/protocol.ts';

export interface TreeLayout {
  /** Species in row order. */
  order: Int32Array;
  /** Row of each species, or −1 when hidden (inside a collapsed clade or filtered out). */
  row: Int32Array;
  rows: number;
  /** Descendants of each species (all, at any depth), shown or not. */
  desc: Int32Array;
  /** Living species in each clade (the species and its descendants). */
  living: Int32Array;
}

export interface TreeOptions {
  /** Species whose descendants are folded into a wedge. */
  collapsed: ReadonlySet<number>;
  /** Only lineages with a living member (the extinct side branches are left out). */
  livingOnly: boolean;
}

export function layoutTree(t: TreeData, o: TreeOptions): TreeLayout {
  const n = t.n;
  // a child is always younger than its parent and so has a larger id: one backward pass sums clades
  const desc = new Int32Array(n);
  const living = new Int32Array(n);
  for (let s = n - 1; s >= 1; s--) {
    if (t.died[s] < 0) living[s]++;
    const p = t.parent[s];
    if (p > 0 && p < s) {
      desc[p] += 1 + desc[s];
      living[p] += living[s];
    }
  }
  // children lists (by birth, then id)
  const kids: number[][] = Array.from({ length: n }, () => []);
  const roots: number[] = [];
  for (let s = 1; s < n; s++) {
    const p = t.parent[s];
    if (p > 0 && p < s) kids[p].push(s);
    else roots.push(s);
  }
  const byBirth = (a: number, b: number) => t.born[a] - t.born[b] || a - b;
  roots.sort(byBirth);
  for (const k of kids) if (k.length > 1) k.sort(byBirth);
  const row = new Int32Array(n).fill(-1);
  const order: number[] = [];
  const stack: number[] = [];
  for (let i = roots.length - 1; i >= 0; i--) stack.push(roots[i]);
  while (stack.length) {
    const s = stack.pop()!;
    if (o.livingOnly && living[s] === 0) continue;
    row[s] = order.length;
    order.push(s);
    if (o.collapsed.has(s)) continue;
    const k = kids[s];
    for (let i = k.length - 1; i >= 0; i--) stack.push(k[i]);
  }
  return { order: Int32Array.from(order), row, rows: order.length, desc, living };
}

/** Time ticks for an axis from 0 to `year`: round steps, about `count` of them. */
export function timeTicks(year: number, count = 6): number[] {
  if (!(year > 0)) return [0];
  const raw = year / Math.max(1, count);
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= raw) ?? raw;
  const out: number[] = [];
  for (let y = 0; y <= year + 1e-6; y += step) out.push(y);
  return out;
}
