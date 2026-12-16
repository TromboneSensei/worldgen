// Things drawn over the world itself: names of the followed species (sapient life always), and
// the brief flash of a historic loss. The first of the world annotations: settlement names and
// borders (milestone 5 on) join these labels.
import { useEffect, useRef } from 'preact/hooks';
import { controller } from '../app/controller.ts';
import * as S from '../app/store.ts';
import { showSpecies } from './life.tsx';
import { showEntity } from './peoples.tsx';
import * as THREE from 'three';

/** HTML labels pinned to points on the globe, placed every animation frame without re-rendering. */
export function WorldLabels() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const els = new Map<number, HTMLButtonElement>();
    let raf = 0;
    const step = () => {
      raf = requestAnimationFrame(step);
      const g = controller.globe;
      const div = host.current;
      if (!g || !div) return;
      const list = g.beaconLabels();
      const seen = new Set<number>();
      for (const b of list) {
        seen.add(b.id);
        let el = els.get(b.id);
        if (!el) {
          el = document.createElement('button');
          el.className = 'world-label';
          el.addEventListener('click', () => showSpecies(b.id));
          div.appendChild(el);
          els.set(b.id, el);
        }
        const cls = `world-label ${b.sapient ? 'sapient' : 'followed'}`;
        if (el.className !== cls) el.className = cls;
        const text = b.sapient ? `✦ ${b.name}` : b.name;
        if (el.textContent !== text) el.textContent = text;
        el.title = b.sapient ? `${b.name}: a sapient species. Click for its record.` : `${b.name}: the selected species`;
        el.style.transform = `translate(${Math.round(b.x)}px, ${Math.round(b.y)}px)`;
      }
      for (const [id, el] of els) {
        if (seen.has(id)) continue;
        el.remove();
        els.delete(id);
      }
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      for (const el of els.values()) el.remove();
    };
  }, []);
  return <div ref={host} class="world-labels" aria-label="Species on the map" />;
}

const LABEL_PX = [11, 12.5, 14.5, 17];

/** Names of states over their lands (the polityLabels layer), larger for larger states. Labels
 * that would overlap a larger one are hidden: the greater state keeps its name on screen. */
export function PolityLabels() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const els = new Map<number, HTMLButtonElement>();
    const v = new THREE.Vector3();
    let raf = 0;
    const step = () => {
      raf = requestAnimationFrame(step);
      const g = controller.globe;
      const div = host.current;
      if (!g || !div) return;
      const list = [...S.mapLabels.value].sort((a, b) => b.rank - a.rank || a.id - b.id);
      const placed: [number, number, number, number][] = [];
      const seen = new Set<number>();
      for (const l of list) {
        const p = g.screenPoint(v.set(l.dir[0], l.dir[1], l.dir[2]));
        if (!p) continue;
        const px = LABEL_PX[Math.max(0, Math.min(3, l.rank))];
        const w = l.name.length * px * 0.62 + 8;
        const h = px * 1.4;
        const box: [number, number, number, number] = [p.x - w / 2, p.y - h / 2, p.x + w / 2, p.y + h / 2];
        if (placed.some((q) => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) continue;
        placed.push(box);
        seen.add(l.id);
        let el = els.get(l.id);
        if (!el) {
          el = document.createElement('button');
          el.className = 'polity-label';
          const id = l.id;
          el.addEventListener('click', () => showEntity('polity', id));
          div.appendChild(el);
          els.set(l.id, el);
        }
        if (el.textContent !== l.name) {
          el.textContent = l.name;
          el.title = `${l.name}: open its record`;
        }
        const col = `rgb(${Math.round(150 + 105 * l.color[0])},${Math.round(150 + 105 * l.color[1])},${Math.round(150 + 105 * l.color[2])})`;
        el.style.color = col;
        el.style.fontSize = `${px}px`;
        el.style.letterSpacing = l.rank >= 2 ? '0.12em' : '0.04em';
        el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
      }
      for (const [id, el] of els) {
        if (seen.has(id)) continue;
        el.remove();
        els.delete(id);
      }
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      for (const el of els.values()) el.remove();
    };
  }, []);
  return <div ref={host} class="world-labels polity-labels" data-testid="polity-labels" aria-label="States on the map" />;
}

/** A short darkening of the screen for a mass extinction, red for the loss of a sapient species. */
export function WorldFlash() {
  const f = S.flash.value;
  if (!f || S.reducedMotion.value) return null;
  return <div key={f.at} class={`world-flash ${f.kind}`} aria-hidden="true" onAnimationEnd={() => (S.flash.value = null)} />;
}
