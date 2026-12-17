// The Peoples panel (DESIGN.md §6, session 5): who lives on the world. A summary, then lists of
// states, settlements, peoples, languages, faiths, wars and plagues to search and sort; any entry
// opens its record (facts, links to related entries, its history), with a button to fly there. A
// language's record has its family tree, its words beside its ancestor's and its kin's, and the
// sound changes that made them.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { controller } from '../app/controller.ts';
import { eventDetail } from '../app/eventtext.ts';
import { formatYear, titleCase } from '../app/format.ts';
import * as S from '../app/store.ts';
import { LEVELS, SIZE } from '../sim/peoples/state.ts';
import type { EntityDetail, EntityLink, PeopleKind, PeoplesIndex } from '../worker/protocol.ts';
import { IconBack, IconTarget } from './icons.tsx';
import { VirtualList } from './VirtualList.tsx';
import { flyToCell } from './panels.tsx';
import { openPanel } from './App.tsx';
import { showSpecies } from './life.tsx';

/** Opens an entity's record from anywhere (event log, inspector, map labels) and flies there. */
export function showEntity(kind: PeopleKind, id: number, fly = true): void {
  controller.flyTo = (c) => flyToCell(c, 1.2);
  controller.selectEntity(kind, id, fly);
  openPanel('peoples');
}

export function EntityLinkButton({ l }: { l: EntityLink }) {
  if (l.kind === 'species') return <button class="linkish" onClick={() => showSpecies(l.id)}><i>{l.name}</i></button>;
  return (
    <button class={`linkish entity-link ${l.alive ? '' : 'gone'}`} onClick={() => showEntity(l.kind as PeopleKind, l.id)} title={`Open the record of ${l.name}`}>
      {l.name}{l.alive ? '' : ' †'}
    </button>
  );
}

const css = (c: [number, number, number] | null): string => (c ? `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})` : 'transparent');
const big = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} billion` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : Math.round(n).toLocaleString('en-US'));
const short = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${Math.round(n)}`);

type Tab = 'polity' | 'settlement' | 'culture' | 'language' | 'religion' | 'war' | 'plague';
const TABS: { id: Tab; label: string }[] = [
  { id: 'polity', label: 'States' }, { id: 'settlement', label: 'Places' }, { id: 'culture', label: 'Peoples' }, { id: 'language', label: 'Languages' },
  { id: 'religion', label: 'Faiths' }, { id: 'war', label: 'Wars' }, { id: 'plague', label: 'Plagues' },
];

/** A uniform list row: name, a muted note, a figure on the right. */
interface Row {
  kind: PeopleKind;
  id: number;
  name: string;
  note: string;
  figure: string;
  alive: boolean;
  color?: string;
  sort: number;
}

function rowsOf(ix: PeoplesIndex, tab: Tab, since: number, showGone: boolean): Row[] {
  const when = (y: number) => `yr ${Math.round(y - since)}`;
  switch (tab) {
    case 'polity':
      return ix.polities.filter((p) => showGone || p.ended < 0).map((p) => ({
        kind: 'polity', id: p.id, name: p.name, note: `${LEVELS[p.level]}${p.atWar ? ' · at war' : ''}${p.ended >= 0 ? ` · fell ${when(p.ended)}` : ''}`,
        figure: p.ended < 0 ? short(p.persons) : '†', alive: p.ended < 0, color: css(p.color), sort: p.ended < 0 ? p.level * 1e12 + p.persons : -p.ended,
      }));
    case 'settlement':
      return ix.settlements.filter((s) => showGone || s.abandoned < 0).map((s) => ({
        kind: 'settlement', id: s.id, name: s.name, note: `${s.abandoned >= 0 ? 'ruin' : SIZE[s.size] ?? 'hamlet'}${s.capital ? ' · capital' : ''}${s.polity ? ` · ${s.polity}` : ''}`,
        figure: s.abandoned < 0 ? short(s.pop) : '†', alive: s.abandoned < 0, sort: s.abandoned < 0 ? s.pop : -s.abandoned,
      }));
    case 'culture':
      return ix.cultures.filter((c) => showGone || c.persons > 0).map((c) => ({
        kind: 'culture', id: c.id, name: c.name, note: `speak ${c.language}`, figure: c.persons > 0 ? short(c.persons) : '†', alive: c.persons > 0, sort: c.persons,
      }));
    case 'language':
      return ix.languages.filter((l) => showGone || l.ended < 0).map((l) => ({
        kind: 'language', id: l.id, name: l.name, note: `${l.parent ? `${l.family} family` : 'proto-language'} · ${l.changes} sound changes`,
        figure: l.ended < 0 ? short(l.speakers) : '†', alive: l.ended < 0, sort: l.ended < 0 ? l.speakers : -l.ended,
      }));
    case 'religion':
      return ix.religions.filter((r) => showGone || r.ended < 0).map((r) => ({
        kind: 'religion', id: r.id, name: r.name, note: `${r.parent ? 'schism' : 'founded'} ${when(r.born)}${r.states ? ` · faith of ${r.states} state${r.states > 1 ? 's' : ''}` : ''}`,
        figure: r.ended < 0 ? short(r.followers) : '†', alive: r.ended < 0, sort: r.ended < 0 ? r.followers : -r.ended,
      }));
    case 'war':
      return ix.wars.filter((w) => showGone || w.end < 0).map((w) => ({
        kind: 'war', id: w.id, name: w.name, note: `${w.attacker} v ${w.defender}${w.end >= 0 ? ` · ${w.outcome}` : ' · still fought'}`,
        figure: `${w.battles} ⚔`, alive: w.end < 0, sort: w.start,
      }));
    case 'plague':
      return ix.plagues.map((p) => ({
        kind: 'plague', id: p.id, name: p.name, note: `${when(p.start)} · from ${p.origin} · ${p.places} places`, figure: short(p.deaths), alive: p.end < 0, sort: p.start,
      }));
  }
}

export function PeoplesPanel() {
  const st = S.frameStats.value?.peoples;
  const sel = S.selectedEntity.value;
  const [view, setView] = useState<'list' | 'detail'>(sel ? 'detail' : 'list');
  useEffect(() => {
    if (sel) setView('detail');
  }, [sel?.kind, sel?.id]);
  useEffect(() => {
    controller.flyTo = (c) => flyToCell(c, 1.2);
    controller.requestPeoples();
    const t = setInterval(() => controller.requestPeoples(), 2000);
    return () => clearInterval(t);
  }, []);
  if (!st) {
    return (
      <div class="hint" data-testid="no-peoples">
        No people yet. Once a species becomes sapient its first people appears: a band of hunters and gatherers. (Start a world with “First people” to begin there.)
      </div>
    );
  }
  return (
    <div class="peoples-panel" style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: '360px' }}>
      <dl class="kv" aria-label="Peoples now">
        <dt>People</dt><dd data-testid="persons">{big(st.persons)}</dd>
        <dt>Polities</dt><dd>{st.levels.map((n, l) => (n ? `${n} ${LEVELS[l]}${n > 1 ? (l === 3 ? 's' : l === 5 ? 's' : 's') : ''}` : '')).filter(Boolean).join(' · ')}</dd>
        <dt>Settlements</dt><dd>{st.sizes.map((n, k) => (n ? `${n} ${SIZE[k]}${n > 1 ? (k === 2 ? 'ies' : 's') : ''}`.replace('cityies', 'cities') : '')).filter(Boolean).join(' · ') || 'none yet'}</dd>
        <dt>Languages · faiths</dt><dd>{st.languages} · {st.religions}</dd>
        <dt>Wars · trade routes</dt><dd>{st.wars} · {st.routes}</dd>
        <dt>Most advanced</dt><dd>{st.eraName}</dd>
      </dl>
      {view === 'detail' && sel ? <EntityCard d={S.entityDetail.value} onBack={() => { setView('list'); S.selectedEntity.value = null; S.entityDetail.value = null; }} /> : <PeoplesBrowser />}
    </div>
  );
}

const tabSignal = { value: 'polity' as Tab, text: '', gone: false };

function PeoplesBrowser() {
  const ix = S.peoplesIndex.value;
  const since = S.frameStats.value?.peoples?.since ?? 0;
  const [tab, setTab] = useState<Tab>(tabSignal.value);
  const [text, setText] = useState(tabSignal.text);
  const [gone, setGone] = useState(tabSignal.gone);
  const rows = useMemo(() => {
    if (!ix) return [];
    const q = text.trim().toLowerCase();
    const r = rowsOf(ix, tab, since, gone).filter((x) => !q || x.name.toLowerCase().includes(q) || x.note.toLowerCase().includes(q));
    return r.sort((a, b) => b.sort - a.sort || a.id - b.id);
  }, [ix, tab, text, gone]);
  return (
    <>
      <div class="tabs" role="tablist" aria-label="Peoples lists" style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', margin: '10px 0 6px' }}>
        {TABS.map((t) => (
          <button role="tab" aria-selected={tab === t.id} class={`btn small ${tab === t.id ? 'primary' : 'ghost'}`} data-testid={`ptab-${t.id}`} onClick={() => { tabSignal.value = t.id; setTab(t.id); }}>
            {t.label}
          </button>
        ))}
      </div>
      <div class="row" style={{ marginBottom: '6px' }}>
        <input class="input grow" type="search" placeholder="Search names" aria-label="Search peoples" value={text} onInput={(e) => { tabSignal.text = (e.target as HTMLInputElement).value; setText(tabSignal.text); }} />
        <label class="row small" style={{ gap: '4px' }} title="Also list the fallen, the abandoned and the dead">
          <input type="checkbox" data-testid="people-past" checked={gone} onChange={(e) => { tabSignal.gone = (e.target as HTMLInputElement).checked; setGone(tabSignal.gone); }} /> Past
        </label>
      </div>
      <div class="hint" style={{ marginBottom: '4px' }}>{rows.length.toLocaleString('en-US')} listed</div>
      <div style={{ flex: '1 1 auto', minHeight: '200px' }}>
        <VirtualList
          items={rows}
          rowHeight={34}
          height="100%"
          label="Peoples list"
          keyOf={(r) => `${r.kind}:${r.id}`}
          render={(r) => (
            <button class={`people-row ${r.alive ? '' : 'gone'}`} data-testid="people-row" onClick={() => controller.selectEntity(r.kind, r.id, true)} title="Open the record and fly there">
              {r.color && <i class="swatch" style={{ background: r.color }} />}
              <span class="grow" style={{ minWidth: 0 }}>
                <b>{r.name}</b> <span class="muted small">{r.note}</span>
              </span>
              <span class="mono small">{r.figure}</span>
            </button>
          )}
        />
      </div>
    </>
  );
}

function EntityCard({ d, onBack }: { d: EntityDetail | null; onBack: () => void }) {
  const since = S.frameStats.value?.peoples?.since ?? 0;
  const [techs, setTechs] = useState(false);
  return (
    <div class="entity-card" data-testid="entity-card" style={{ overflowY: 'auto', flex: '1 1 auto', marginTop: '8px' }}>
      <div class="row">
        <button class="btn small ghost" onClick={onBack}><IconBack size={14} /> All</button>
        <span class="grow" />
        {d && d.focusCell >= 0 && (
          <button class="btn small" data-testid="fly-entity" onClick={() => flyToCell(d.focusCell, 1.2)} title="Fly to it"><IconTarget size={14} /> Fly to</button>
        )}
      </div>
      {!d ? (
        <div class="hint">Loading…</div>
      ) : (
        <>
          <h3 class="entity-name" style={{ margin: '10px 0 2px' }}>
            {d.color && <i class="swatch" style={{ background: css(d.color) }} />} {d.name}{d.alive ? '' : ' †'}
          </h3>
          <div class="muted small">{d.title}{d.gloss ? ` · “${titleCase(d.gloss)}”` : ''}</div>
          <dl class="kv" style={{ marginTop: '8px' }}>
            {d.facts.map(([k, v]) => (
              <>
                <dt>{k}</dt><dd title={v}>{v}</dd>
              </>
            ))}
          </dl>
          {d.links.filter((g) => g.items.length).map((g) => (
            <div class="link-group">
              <div class="section-title">{g.label}</div>
              <div class="links">{g.items.map((l, i) => <>{i > 0 && ', '}<EntityLinkButton l={l} /></>)}</div>
            </div>
          ))}
          {d.language && <LanguageRecord d={d} />}
          {d.techs && d.techs.length > 0 && (
            <>
              <div class="section-title">
                <button class="linkish" onClick={() => setTechs(!techs)}>{techs ? '▾' : '▸'} Techs ({d.techs.length})</button>
              </div>
              {techs && (
                <ol class="tech-log small">
                  {d.techs.map((t) => <li><span class="mono muted">yr {Math.round(t.year)}</span> {t.name} <span class="muted">· {t.method}</span></li>)}
                </ol>
              )}
            </>
          )}
          {d.history.length > 0 && (
            <>
              <div class="section-title">History</div>
              <ul class="history small">
                {d.history.map((e) => (
                  <li>
                    <span class="mono muted">yr {Math.round(e.year - since)}</span>{' '}
                    {e.places.length ? <button class="linkish" onClick={() => flyToCell(e.places[0].cell, 1.2)}>{titleCase(e.type)}</button> : titleCase(e.type)}
                    {eventDetail(e)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

function LanguageRecord({ d }: { d: EntityDetail }) {
  const v = d.language!;
  const since = S.frameStats.value?.peoples?.since ?? 0;
  return (
    <div class="language-record" data-testid="language-record">
      <div class="section-title">Family tree</div>
      <ul class="lang-tree small" data-testid="lang-tree">
        {v.tree.map((n) => (
          <li style={{ paddingLeft: `${n.depth * 14}px` }} class={n.id === d.id ? 'current' : ''}>
            {n.depth > 0 ? '└ ' : ''}
            {n.id === d.id ? <b>{n.name}</b> : <button class={`linkish ${n.ended >= 0 ? 'gone' : ''}`} onClick={() => controller.selectEntity('language', n.id, false)}>{n.name}</button>}
            <span class="muted"> · {n.ended >= 0 ? `yr ${Math.round(n.born - since)}–${Math.round(n.ended - since)} †` : `${short(n.speakers)} speakers`}</span>
          </li>
        ))}
      </ul>
      <div class="section-title">Words</div>
      <div style={{ overflowX: "auto" }}><table class="words small" data-testid="lang-words">
        <thead>
          <tr><th>Meaning</th><th>Now</th><th>Proto</th>{v.words[0]?.kin.map((k) => <th>{k.lang}</th>)}</tr>
        </thead>
        <tbody>
          {v.words.map((w) => (
            <tr>
              <td class="muted">{w.concept}</td>
              <td title={`/${w.ipa}/`}><b>{w.now}</b></td>
              <td class="muted">*{w.proto}</td>
              {w.kin.map((k) => <td>{k.form}</td>)}
            </tr>
          ))}
        </tbody>
      </table></div>
      <div class="section-title">Sounds</div>
      <dl class="kv">
        <dt>Consonants</dt><dd class="mono">{v.consonants}</dd>
        <dt>Vowels</dt><dd class="mono">{v.vowels}</dd>
        <dt>Order</dt><dd>{v.order}</dd>
      </dl>
      {v.changes.length > 0 && (
        <>
          <div class="section-title">Sound changes (latest first)</div>
          <ul class="history small">
            {v.changes.map((c) => <li><span class="mono muted">yr {Math.round(c.year)}</span> {c.text}{c.inherited ? <span class="muted"> · inherited</span> : ''}</li>)}
          </ul>
        </>
      )}
    </div>
  );
}

export { formatYear };
