// Full-screen workspaces (session 4 review): for browsing that does not need the world in view —
// the species atlas, the tree of life, the timeline of events, the tech web and saved worlds.
// Each has "Show on world", which closes it and turns the globe to what was picked.
import type { FunctionComponent } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { controller } from '../app/controller.ts';
import { formatYear, titleCase } from '../app/format.ts';
import type { WorkspaceId } from '../app/shell.ts';
import * as S from '../app/store.ts';
import { MAJOR_EVENTS, type WorldEvent } from '../sim/events.ts';
import { closeWorkspace, openDrawerPanel } from './App.tsx';
import { isMoment } from '../app/clock.ts';
import { IconClose, IconExpand, IconGlobe, IconHelix, IconSave, IconScroll, IconTech, IconTree } from './icons.tsx';
import { SpeciesBrowser, SpeciesCard } from './life.tsx';
import { EventsPanel, SavesPanel, TechPanel, flyToCell } from './panels.tsx';
import { KINGDOM_COLOR, KINGDOM_LABEL, TreeView, treeStats } from './tree.tsx';

export const WORKSPACES: Record<WorkspaceId, { title: string; icon: FunctionComponent<{ size?: number }>; body: FunctionComponent }> = {
  atlas: { title: 'Species atlas', icon: IconHelix, body: Atlas },
  tree: { title: 'Tree of life', icon: IconTree, body: TreeWorkspace },
  timeline: { title: 'Timeline', icon: IconScroll, body: Timeline },
  tech: { title: 'Tech web', icon: IconTech, body: TechPanel },
  saves: { title: 'Saved worlds', icon: IconSave, body: SavesPanel },
};
const ORDER: WorkspaceId[] = ['atlas', 'tree', 'timeline', 'tech', 'saves'];

/** Closes the workspace and shows the selected species on the globe. */
export function showSelectedOnWorld(): void {
  const id = S.selectedSpecies.value;
  closeWorkspace();
  if (id > 0) {
    openDrawerPanel('life');
    const d = S.speciesDetail.value;
    if (d && d.id === id && d.focusCell >= 0) flyToCell(d.focusCell, 2.2);
    else controller.selectSpecies(id, true);
  }
}

export function Workspace({ id, compact }: { id: WorkspaceId; compact: boolean }) {
  const W = WORKSPACES[id];
  const Body = W.body;
  return (
    <div class={`workspace ${compact ? 'compact' : ''}`} role="dialog" aria-label={W.title} data-workspace={id}>
      <div class="ws-head">
        <nav class="ws-tabs" aria-label="Workspaces">
          {ORDER.map((k) => {
            const T = WORKSPACES[k];
            return (
              <button class={k === id ? 'on' : ''} aria-pressed={k === id} onClick={() => (S.workspace.value = k)} title={T.title}>
                <T.icon size={16} />
                {!compact && <span>{T.title}</span>}
              </button>
            );
          })}
        </nav>
        <span class="grow" />
        {(id === 'atlas' || id === 'tree') && (
          <button class="btn small" onClick={showSelectedOnWorld} disabled={S.selectedSpecies.value <= 0} title="Close this and show the selected species on the globe">
            <IconGlobe size={14} /> Show on world
          </button>
        )}
        <button class="btn ghost icon" aria-label="Close" title="Back to the world (Esc)" onClick={() => closeWorkspace()}><IconClose /></button>
      </div>
      <div class={`ws-body ws-${id}`}>
        <Body />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- species atlas
function Atlas() {
  const sel = S.selectedSpecies.value;
  useEffect(() => {
    controller.requestSpecies();
    const t = setInterval(() => controller.requestSpecies(), 2000);
    return () => clearInterval(t);
  }, []);
  const life = S.frameStats.value?.life;
  if (!life) return <div class="hint">No life yet.</div>;
  return (
    <div class="atlas">
      <section class="atlas-list">
        <KingdomStrip counts={life.kingdoms} />
        <SpeciesBrowser />
      </section>
      <section class="atlas-record">
        {sel > 0 ? <SpeciesCard d={S.speciesDetail.value} onBack={() => controller.selectSpecies(-1)} /> : <div class="hint">Pick a species to read its record: where it lives, where it came from, what became of its kin.</div>}
      </section>
    </div>
  );
}

function KingdomStrip({ counts }: { counts: number[] }) {
  return (
    <div class="kingdom-strip" aria-label="Living species by kingdom">
      {counts.map((n, k) => (
        <div class="kingdom-chip" style={{ color: KINGDOM_COLOR[k] }} title={KINGDOM_LABEL[k]}>
          <b>{n.toLocaleString('en-US')}</b>
          <span>{KINGDOM_LABEL[k]}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- tree of life
function TreeWorkspace() {
  const t = S.tree.value;
  const sel = S.selectedSpecies.value;
  const compact = S.uiMode.value === 'compact';
  const st = useMemo(() => (t ? treeStats(t) : null), [t]);
  const mass = S.events.value.filter((e) => e.type === 'mass_extinction').length;
  return (
    <div class={`tree-ws ${compact ? 'compact' : ''}`}>
      <section class="tree-main"><TreeView vertical={compact} /></section>
      {!compact && (
        <aside class="tree-side">
          {st && (
            <>
              <div class="section-title" style={{ marginTop: 0 }}>All life so far</div>
              <dl class="kv">
                <dt>Species ever</dt><dd>{st.ever.toLocaleString('en-US')}</dd>
                <dt>Living</dt><dd>{st.living.toLocaleString('en-US')}</dd>
                <dt>Mass extinctions</dt><dd>{mass}</dd>
                {st.byKingdom.map((n, k) => <><dt style={{ color: KINGDOM_COLOR[k] }}>{KINGDOM_LABEL[k]}</dt><dd>{n.toLocaleString('en-US')} ever</dd></>)}
              </dl>
              <div class="section-title">How they ended</div>
              <dl class="kv">{st.byEnd.map(([k, v]) => <><dt>{k}</dt><dd>{v.toLocaleString('en-US')}</dd></>)}</dl>
            </>
          )}
          {sel > 0 && <SpeciesCard d={S.speciesDetail.value} onBack={() => controller.selectSpecies(-1)} />}
        </aside>
      )}
      {compact && sel > 0 && (
        <div class="tree-pick">
          <i>{S.speciesDetail.value?.name ?? '…'}</i>
          <button class="btn small" onClick={() => { closeWorkspace(); openDrawerPanel('life'); }}><IconExpand size={14} /> Record</button>
          <button class="btn small" onClick={showSelectedOnWorld}><IconGlobe size={14} /> On world</button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- timeline
type Kind = 'life' | 'planet' | 'disaster';
const DISASTERS = new Set<WorldEvent['type']>(['impact', 'supervolcano', 'eruption', 'earthquake', 'tsunami', 'drought']);
function kindOf(e: WorldEvent): Kind {
  if (DISASTERS.has(e.type)) return 'disaster';
  if (/life|animal|flight|sapience|extinction|radiation|people|farming|city|polity/.test(e.type)) return 'life';
  return 'planet';
}
const KIND_COLOR: Record<Kind, string> = { life: '#7ccf6a', planet: '#5cb6ff', disaster: '#ff8a4a' };
const KIND_LABEL: Record<Kind, string> = { life: 'Life', planet: 'Planet', disaster: 'Disasters' };

function Timeline() {
  const ev = S.events.value;
  const [kinds, setKinds] = useState<Set<Kind>>(new Set(['life', 'planet', 'disaster']));
  const [majorOnly, setMajorOnly] = useState(false);
  const year = Math.max(1, S.simYear.value);
  const shown = useMemo(() => ev.filter((e) => kinds.has(kindOf(e)) && (!majorOnly || MAJOR_EVENTS.has(e.type) || e.tier === 'A')), [ev, kinds, majorOnly]);
  // the milestones: what the clock slows down for (clock.ts)
  const major = useMemo(() => shown.filter(isMoment).slice(-80), [shown]);
  // the newest moments are the ones wanted first: open (and stay) at the row's newest end
  const majorRow = useRef<HTMLDivElement>(null);
  const lastSeq = major.length ? major[major.length - 1].seq : -1;
  useEffect(() => {
    const el = majorRow.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [lastSeq]);
  const toggle = (k: Kind) => {
    const n = new Set(kinds);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    setKinds(n);
  };
  const go = (e: WorldEvent) => {
    const sp = e.actors.find((a) => a.kind === 'species');
    if (sp) {
      controller.selectSpecies(sp.id, true);
      closeWorkspace();
      openDrawerPanel('life');
    } else if (e.places.length) {
      closeWorkspace();
      flyToCell(e.places[0].cell);
    }
  };
  return (
    <div class="timeline">
      <div class="row wrap" style={{ marginBottom: '8px' }}>
        {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
          <button class={`btn small ${kinds.has(k) ? 'on' : ''}`} aria-pressed={kinds.has(k)} onClick={() => toggle(k)}>
            <span class="swatch" style={{ background: KIND_COLOR[k] }} /> {KIND_LABEL[k]}
          </button>
        ))}
        <label class="check"><input type="checkbox" checked={majorOnly} onChange={() => setMajorOnly(!majorOnly)} /> Historic only</label>
        <span class="grow" />
        <span class="hint">{shown.length.toLocaleString('en-US')} events</span>
      </div>
      <svg class="timeline-strip" viewBox="0 0 1000 64" preserveAspectRatio="none" role="img" aria-label="Events through time">
        <line x1="0" y1="40" x2="1000" y2="40" stroke="#33415a" />
        {shown.map((e) => {
          const x = (e.year / year) * 1000;
          const k = kindOf(e);
          return <line x1={x} x2={x} y1={k === 'life' ? 14 : k === 'planet' ? 24 : 32} y2="40" stroke={KIND_COLOR[k]} stroke-opacity="0.6" vector-effect="non-scaling-stroke" />;
        })}
      </svg>
      <div class="timeline-axis"><span>Formation</span><span>{formatYear(year / 2)}</span><span>{formatYear(year)}</span></div>
      <div class="timeline-major" ref={majorRow}>
        {major.map((e) => (
          <button class="timeline-card" style={{ borderColor: KIND_COLOR[kindOf(e)] }} onClick={() => go(e)}>
            <span class="mono muted">{formatYear(e.year)}</span>
            <b>{titleCase(e.type)}</b>
            {typeof e.data.name === 'string' && <i>{e.data.name}</i>}
            {e.type === 'impact' && typeof e.data.diameterKm === 'number' && <i>{e.data.diameterKm.toFixed(0)} km body</i>}
          </button>
        ))}
      </div>
      <div class="section-title">Every event</div>
      <div style={{ flex: 1, minHeight: '200px', display: 'flex', flexDirection: 'column' }}>
        <EventsPanel />
      </div>
    </div>
  );
}
