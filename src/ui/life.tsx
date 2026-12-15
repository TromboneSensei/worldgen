// The Life panel (DESIGN.md §3.6, §6): the species browser (sort and filter every species that
// ever lived) and a species' record: name and meaning, ancestry, traits, population and its
// trend, range, origin and end, children, and what it could be to a future people.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { controller } from '../app/controller.ts';
import { formatYear } from '../app/format.ts';
import { DEFAULT_FILTER, SORT_LABEL, filterSpecies, popShort, popText, type SpeciesFilter, type SpeciesSort } from '../app/species.ts';
import * as S from '../app/store.ts';
import { KINGDOM_NAMES, REALM_NAMES, TROPH_NAMES } from '../sim/life/species.ts';
import type { SpeciesDetail, SpeciesLink, SpeciesRow } from '../worker/protocol.ts';
import { IconBack, IconExpand, IconKingdom, IconTarget, IconTree } from './icons.tsx';
import { VirtualList } from './VirtualList.tsx';
import { flyToCell } from './panels.tsx';
import { openPanel, openWorkspace } from './App.tsx';

const TREND = ['▼', '•', '▲'];
const TREND_TEXT = ['shrinking', 'steady', 'growing'];

/** Selects a species from anywhere (event log, inspector, ancestry links) and shows its record. */
export function showSpecies(id: number): void {
  controller.selectSpecies(id, true);
  openPanel('life');
}

export function SpeciesLinkButton({ s }: { s: SpeciesLink }) {
  return (
    <button class={`linkish species-link ${s.alive ? '' : 'extinct'}`} onClick={() => showSpecies(s.id)} title={s.alive ? 'Show this species' : 'Show this extinct species'}>
      <i>{s.name}</i>{s.alive ? '' : ' †'}
    </button>
  );
}

export function LifePanel() {
  const fs = S.frameStats.value;
  const sel = S.selectedSpecies.value;
  const [view, setView] = useState<'list' | 'detail'>(sel > 0 ? 'detail' : 'list');
  useEffect(() => {
    if (sel > 0) setView('detail');
  }, [sel]);
  // the list refreshes every 2 s while the panel is open
  useEffect(() => {
    controller.requestSpecies();
    const t = setInterval(() => controller.requestSpecies(), 2000);
    return () => clearInterval(t);
  }, []);
  const d = S.speciesDetail.value;
  // fly to a newly selected species' densest region once its record arrives
  useEffect(() => {
    if (d && controller.flyOnDetail) {
      controller.flyOnDetail = false;
      if (d.focusCell >= 0) flyToCell(d.focusCell, 2.2);
    }
  }, [d?.id]);
  const life = fs?.life;
  if (!life) {
    return (
      <div class="hint" data-testid="no-life">
        No life yet. Life can begin once there are oceans: a chemistry has to start, by chance, in warm shallow water — on most worlds within a few hundred million years.
      </div>
    );
  }
  return (
    <div class="life-panel" style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: '360px' }}>
      <div class="row" style={{ marginBottom: '6px' }}>
        <button class="btn small" onClick={() => openWorkspace('atlas')} title="The species atlas: list and record side by side, full screen"><IconExpand size={14} /> Atlas</button>
        <button class="btn small" onClick={() => openWorkspace('tree')} data-testid="open-tree" title="Every species that ever lived, as a family tree"><IconTree size={14} /> Tree of life</button>
      </div>
      <dl class="kv" aria-label="Life now">
        <dt>Living species</dt><dd data-testid="alive">{life.alive.toLocaleString('en-US')} <span class="muted">of {life.ever.toLocaleString('en-US')} ever</span></dd>
        <dt>By kingdom</dt><dd>{life.kingdoms.map((n, k) => `${n} ${KINGDOM_NAMES[k].toLowerCase()}`).join(' · ')}</dd>
        <dt>Oxygen</dt><dd>{Math.round(life.o2 * 100)} % of Earth’s</dd>
      </dl>
      {view === 'detail' && sel > 0 ? (
        <SpeciesCard d={d} onBack={() => setView('list')} />
      ) : (
        <SpeciesBrowser />
      )}
    </div>
  );
}

const filterSignal = { value: { ...DEFAULT_FILTER } as SpeciesFilter };

export function SpeciesBrowser() {
  const rows = S.speciesRows.value;
  const [f, setF] = useState<SpeciesFilter>(filterSignal.value);
  const [more, setMore] = useState(false);
  const set = (p: Partial<SpeciesFilter>): void => {
    const nf = { ...f, ...p };
    filterSignal.value = nf;
    setF(nf);
  };
  const year = S.simYear.value;
  const list = useMemo(() => filterSpecies(rows, f, year), [rows, f]);
  const sel = S.selectedSpecies.value;
  return (
    <>
      <div class="section-title">Species</div>
      <div class="row" style={{ marginBottom: '6px' }}>
        <input class="input grow" type="search" placeholder="Search names" aria-label="Search species" value={f.text} onInput={(e) => set({ text: (e.target as HTMLInputElement).value })} />
        <select class="input" aria-label="Show" value={f.status} onChange={(e) => set({ status: (e.target as HTMLSelectElement).value as SpeciesFilter['status'] })}>
          <option value="living">Living</option>
          <option value="extinct">Extinct</option>
          <option value="all">All</option>
        </select>
      </div>
      <div class="row" style={{ marginBottom: '6px', flexWrap: 'wrap' }}>
        <select class="input grow" aria-label="Kingdom" data-testid="filter-kingdom" value={f.kingdom} onChange={(e) => set({ kingdom: Number((e.target as HTMLSelectElement).value) })}>
          <option value={-1}>All kingdoms</option>
          {KINGDOM_NAMES.map((n, k) => <option value={k}>{n}</option>)}
        </select>
        <select class="input grow" aria-label="Realm" value={f.realm} onChange={(e) => set({ realm: Number((e.target as HTMLSelectElement).value) })}>
          <option value={-1}>All realms</option>
          {REALM_NAMES.map((n, k) => <option value={k}>{n}</option>)}
        </select>
        <select class="input grow" aria-label="Trophic level" value={f.troph} onChange={(e) => set({ troph: Number((e.target as HTMLSelectElement).value) })}>
          <option value={-1}>All diets</option>
          {TROPH_NAMES.map((n, k) => <option value={k}>{n}</option>)}
        </select>
      </div>
      <div class="row" style={{ marginBottom: '6px' }}>
        <label class="muted" for="sp-sort" style={{ fontSize: 'var(--fs-xs)' }}>Sort</label>
        <select id="sp-sort" class="input grow" aria-label="Sort by" data-testid="sort" value={f.sort} onChange={(e) => set({ sort: (e.target as HTMLSelectElement).value as SpeciesSort })}>
          {(Object.keys(SORT_LABEL) as SpeciesSort[]).map((k) => <option value={k}>{SORT_LABEL[k]}</option>)}
        </select>
        <button class="btn small" aria-label={f.desc ? 'Largest first' : 'Smallest first'} title="Reverse the order" onClick={() => set({ desc: !f.desc })}>{f.desc ? '↓' : '↑'}</button>
        <button class="btn small" aria-pressed={more} onClick={() => setMore(!more)}>More</button>
      </div>
      {more && (
        <div class="row" style={{ marginBottom: '6px', flexWrap: 'wrap' }}>
          <select class="input grow" aria-label="Body mass" value={f.mass} onChange={(e) => set({ mass: (e.target as HTMLSelectElement).value as SpeciesFilter['mass'] })}>
            <option value="any">Any size</option>
            <option value="micro">Microscopic (&lt; 1 g)</option>
            <option value="small">Small (1 g – 1 kg)</option>
            <option value="medium">Medium (1 – 100 kg)</option>
            <option value="large">Large (&gt; 100 kg)</option>
          </select>
          <select class="input grow" aria-label="Age" value={f.age} onChange={(e) => set({ age: (e.target as HTMLSelectElement).value as SpeciesFilter['age'] })}>
            <option value="any">Any age</option>
            <option value="young">Young (&lt; 50 Myr)</option>
            <option value="old">Ancient (&gt; 500 Myr)</option>
          </select>
          <select class="input grow" aria-label="Intelligence" value={f.intelligence} onChange={(e) => set({ intelligence: (e.target as HTMLSelectElement).value as SpeciesFilter['intelligence'] })}>
            <option value="any">Any mind</option>
            <option value="clever">Clever and up</option>
            <option value="veryClever">Very clever and up</option>
            <option value="nearSapient">Near-sapient</option>
          </select>
          <select class="input grow" aria-label="Population" value={f.population} onChange={(e) => set({ population: (e.target as HTMLSelectElement).value as SpeciesFilter['population'] })}>
            <option value="any">Any number</option>
            <option value="rare">Rare (&lt; 1 million)</option>
            <option value="common">Common (≥ 1 million)</option>
            <option value="abundant">Abundant (≥ 1 trillion)</option>
          </select>
        </div>
      )}
      <div class="hint" style={{ marginBottom: '4px' }} data-testid="species-count">{list.length.toLocaleString('en-US')} species</div>
      <div style={{ flex: 1, minHeight: '200px', display: 'flex', flexDirection: 'column' }}>
        <VirtualList
          items={list}
          rowHeight={30}
          height="100%"
          label="Species"
          keyOf={(r) => r.id}
          render={(r: SpeciesRow) => (
            <button class={`species-row ${r.id === sel ? 'on' : ''} ${r.died >= 0 ? 'extinct' : ''}`} data-id={r.id} onClick={() => controller.selectSpecies(r.id, true)} title={`${KINGDOM_NAMES[r.kingdom]} · ${REALM_NAMES[r.realm]} · ${TROPH_NAMES[r.troph]}`}>
              <span class={`kicon k${r.kingdom}`} aria-label={KINGDOM_NAMES[r.kingdom]}><IconKingdom k={r.kingdom} size={15} /></span>
              <i class="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}{r.died >= 0 ? ' †' : ''}</i>
              <span class="mono muted" style={{ fontSize: '12px' }}>{rowValue(r, filterSignal.value.sort)}</span>
              {r.died < 0 && <span class={`trend t${r.trend}`} aria-label={TREND_TEXT[r.trend + 1]}>{TREND[r.trend + 1]}</span>}
            </button>
          )}
        />
      </div>
    </>
  );
}

function rowValue(r: SpeciesRow, sort: SpeciesSort): string {
  switch (sort) {
    case 'mass': return massShort(r.logM);
    case 'age': case 'newest': return formatYear(r.born);
    case 'intelligence': return `${Math.round(r.intel * 100)}`;
    case 'range': return `${r.regions}`;
    default: return popShort(r.died >= 0 ? r.popPeak : r.pop);
  }
}

function massShort(logM: number): string {
  const kg = Math.pow(10, logM);
  if (kg >= 1000) return `${(kg / 1000).toPrecision(2)} t`;
  if (kg >= 1) return `${kg.toPrecision(2)} kg`;
  if (kg >= 1e-3) return `${(kg * 1e3).toPrecision(2)} g`;
  if (kg >= 1e-6) return `${(kg * 1e6).toPrecision(2)} mg`;
  return `${(kg * 1e9).toPrecision(2)} µg`;
}

/** Population history as a small line: log10 population per tick. */
function Sparkline({ h }: { h: number[] }) {
  if (h.length < 2) return null;
  const W = 220, H = 40;
  const max = Math.max(...h, 1), min = Math.min(...h.filter((x) => x > 0), max);
  const span = Math.max(4, max - min);
  const pts = h.map((v, i) => `${((i / (h.length - 1)) * W).toFixed(1)},${(v === 0 ? H : H - 3 - ((v - min) / span) * (H - 6)).toFixed(1)}`);
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} class="sparkline" role="img" aria-label="Population over time">
      <polyline points={pts.join(' ')} fill="none" stroke="currentColor" stroke-width="1.6" />
    </svg>
  );
}

export function SpeciesCard({ d, onBack }: { d: SpeciesDetail | null; onBack: () => void }) {
  const head = (
    <div class="row" style={{ margin: '10px 0 4px' }}>
      <button class="btn small" onClick={onBack} data-testid="species-back"><IconBack size={14} /> All species</button>
      <span class="grow" />
      <button class="btn small" onClick={() => controller.selectSpecies(-1)}>Clear</button>
    </div>
  );
  if (!d) return <>{head}<div class="hint">Loading…</div></>;
  const alive = d.died < 0;
  const anc = d.ancestry;
  const shown = anc.length > 4 ? [anc[0], null, ...anc.slice(-3)] : anc;
  const rgb = d.color.map((x) => Math.round(x * 255)).join(',');
  return (
    <div class="species-card" data-testid="species-card" data-id={d.id}>
      {head}
      <div class="row">
        <span class="swatch" style={{ background: `rgb(${rgb})`, width: '16px', height: '16px' }} title="Its colour" />
        <div class="grow">
          <div class="big-stat" style={{ fontStyle: 'italic' }} data-testid="species-name">{d.name}{alive ? '' : ' †'}</div>
          <div class="muted" style={{ fontSize: 'var(--fs-xs)' }}>{d.gloss}</div>
        </div>
      </div>
      <div style={{ margin: '4px 0' }}>
        <span class="tag">{d.kingdomName}</span> <span class="tag">{d.realmName}</span> <span class="tag">{d.trophName}</span>
        {d.sapient && <> <span class="tag" style={{ color: 'var(--warm)' }}>Sapient</span></>}
      </div>
      <div class="section-title">{alive ? 'Population' : 'At its peak'}</div>
      <div class="row">
        <div class="grow">
          <div style={{ fontWeight: 600 }}>{popText(alive ? d.pop : d.popPeak)}</div>
          {alive && <div class={`muted trend t${d.trend}`} style={{ fontSize: 'var(--fs-xs)' }}>{TREND[d.trend + 1]} {TREND_TEXT[d.trend + 1]}</div>}
        </div>
        <span class="muted"><Sparkline h={d.history} /></span>
      </div>
      <div class="hint">The line spans {alive ? 'the last' : 'its last'} {formatYear(d.history.length * d.tickYears)} (log scale).</div>
      {alive && (
        <>
          <div class="section-title">Range</div>
          <div class="row">
            <div class="grow">{d.regions} region{d.regions === 1 ? '' : 's'} · {(d.rangeShare * 100).toFixed(d.rangeShare < 0.01 ? 2 : 1)} % of the surface</div>
            {d.focusCell >= 0 && <button class="btn small" onClick={() => flyToCell(d.focusCell, 2.2)} data-testid="species-fly"><IconTarget size={14} /> Show</button>}
          </div>
          <div class="hint">The map shows its range: brighter where it is denser.</div>
        </>
      )}
      <div class="section-title">History</div>
      <dl class="kv">
        <dt>Appeared</dt><dd>{formatYear(d.born)}: {d.originText}</dd>
        {!alive && <><dt>Extinct</dt><dd>{formatYear(d.died)}: {d.endText}</dd></>}
        {alive && <><dt>Age</dt><dd>{formatYear(S.simYear.value - d.born)}</dd></>}
      </dl>
      <div class="section-title">Ancestry</div>
      <div class="ancestry">
        {shown.length === 0 ? <span class="muted">The first life: it has no ancestor.</span> : shown.map((a) => (a ? <><SpeciesLinkButton s={a} /> › </> : <span class="muted">… › </span>))}
        {shown.length > 0 && <i>{d.name}</i>}
      </div>
      <div class="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: '4px' }}>
        Genus <SpeciesLinkButton s={d.genus} /> · clade <SpeciesLinkButton s={d.clade} />
      </div>
      {d.children.length > 0 && (
        <>
          <div class="section-title">Descendants ({d.children.length})</div>
          <div class="children">
            {d.children.slice(0, 16).map((c) => <div><SpeciesLinkButton s={c} /></div>)}
            {d.children.length > 16 && <div class="muted">and {d.children.length - 16} more</div>}
          </div>
        </>
      )}
      <div class="section-title">Traits</div>
      <dl class="kv">{d.traits.map(([k, v]) => <><dt>{k}</dt><dd>{v}</dd></>)}</dl>
      <div class="section-title">To a future people</div>
      {d.domestic.length ? (
        <ul class="domestic" data-testid="domestic">{d.domestic.map((x) => <li>{x}</li>)}</ul>
      ) : (
        <div class="muted" data-testid="domestic">Nothing obvious: not a crop, herd, catch or companion.</div>
      )}
    </div>
  );
}
