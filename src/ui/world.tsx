// Things drawn over the world itself: names of the followed species (sapient life always), and
// the brief flash of a historic loss. The first of the world annotations: settlement names and
// borders (milestone 5 on) join these labels.
import { useEffect, useRef } from 'preact/hooks';
import { controller } from '../app/controller.ts';
import * as S from '../app/store.ts';
import { showSpecies } from './life.tsx';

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
      const list = S.chromeHidden.value ? [] : g.beaconLabels();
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

/** A short darkening of the screen for a mass extinction, red for the loss of a sapient species. */
export function WorldFlash() {
  const f = S.flash.value;
  if (!f || S.reducedMotion.value) return null;
  return <div key={f.at} class={`world-flash ${f.kind}`} aria-hidden="true" onAnimationEnd={() => (S.flash.value = null)} />;
}
