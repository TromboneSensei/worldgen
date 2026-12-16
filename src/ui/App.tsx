// The responsive shell (DESIGN.md §6, session 4 review). Desktop: a labelled rail of tools, one
// drawer at a time beside the globe (shift-click pins a second on the right), full-screen
// workspaces for browsing, and a floating inspector card at the clicked place. Phone: a labelled
// nav bar, bottom sheets and full-screen pages. F hides every control; Ctrl-K finds anything.
import { useEffect, useRef, useState } from 'preact/hooks';
import { controller } from '../app/controller.ts';
import { formatElev } from '../app/format.ts';
import { eraOf, maxSpeedIndex, minSpeedIndex } from '../app/clock.ts';
import {
  RAIL_W, cardPlacement, clampDrawer, closePanel, isOpen, openDrawer, pinPanel, saveShellDebounced, toggleDrawer, type PanelId, type Shell, type WorkspaceId,
} from '../app/shell.ts';
import * as S from '../app/store.ts';
import { BIOME_NAMES } from '../sim/climate.ts';
import { SPEED_LABELS, SPEEDS } from '../worker/protocol.ts';
import {
  IconBack, IconClose, IconCopy, IconEye, IconExpand, IconFaster, IconGlobe, IconHelp, IconMore, IconPause, IconPin, IconPlay, IconSearch, IconSlower, IconSpark, IconStep, IconTree,
} from './icons.tsx';
import { PANELS, PanelBody, newRandomWorld, InspectorPanel } from './panels.tsx';
import { PolityLabels, WorldFlash, WorldLabels } from './world.tsx';
import { Workspace } from './workspace.tsx';
import { Palette } from './palette.tsx';
import { BASES, OVERLAY_KEY_ORDER, toggleOverlay, withBase } from '../render/layers.ts';

const TOP_H = { regular: 48, compact: 44 };
const TIME_H = { regular: 52, compact: 48 };
const NAV_H = 60;
const SNAPS = [0.3, 0.6, 0.94];
const CARD = { w: 320, h: 430 };

function setShell(s: Shell): void {
  S.shell.value = s;
  saveShellDebounced(s);
}

/** Shows a panel: desktop in the drawer (or as its workspace), phone as a sheet or page. */
export function openPanel(id: PanelId, snap = 1): void {
  if (S.uiMode.value === 'compact') {
    if (PANELS[id].page) openPage(id);
    else openSheet(id, snap);
    return;
  }
  const ws = PANELS[id].workspace;
  if (ws) return openWorkspace(ws);
  S.workspace.value = null; // a drawer panel is about the world: bring it back
  // a click on the globe shows the inspector as a card by the place, unless it is in a drawer
  if (id === 'inspector' && !isOpen(S.shell.value, 'inspector')) {
    if (!S.inspectCard.value) S.inspectCard.value = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    return;
  }
  setShell(openDrawer(S.shell.value, id));
}

/** Shows a panel in the drawer (the inspector too, not as a card). */
export function openDrawerPanel(id: PanelId): void {
  if (S.uiMode.value === 'compact') return openPanel(id);
  S.workspace.value = null;
  if (id === 'inspector') S.inspectCard.value = null;
  setShell(openDrawer(S.shell.value, id));
}

/** A rail click (shift: pin on the right) or a shortcut key. */
export function togglePanelUi(id: PanelId, pin = false): void {
  if (S.uiMode.value === 'compact') {
    if (S.sheet.value?.panel === id || S.page.value === id) closeOverlays();
    else openPanel(id);
    return;
  }
  const ws = PANELS[id].workspace;
  if (ws) {
    if (S.workspace.value === ws) closeWorkspace();
    else openWorkspace(ws);
    return;
  }
  const wasWs = S.workspace.value !== null;
  S.workspace.value = null;
  if (id === 'inspector') S.inspectCard.value = null;
  if (pin) setShell(pinPanel(S.shell.value, id));
  else if (wasWs) setShell(openDrawer(S.shell.value, id));
  else setShell(toggleDrawer(S.shell.value, id));
}

export function openWorkspace(id: WorkspaceId): void {
  if (S.uiMode.value === 'compact') {
    pushOverlayState();
    S.sheet.value = null;
    S.page.value = null;
  }
  S.workspace.value = id;
}
export function closeWorkspace(): void {
  if (!S.workspace.value) return;
  S.workspace.value = null;
  if (S.uiMode.value === 'compact' && history.state?.wg === 'overlay') history.back();
}

export function toggleChrome(): void {
  S.chromeHidden.value = !S.chromeHidden.value;
  controller.globe?.kick();
}

// ---- history entries so the Android back gesture closes sheets, pages and workspaces
function pushOverlayState(): void {
  if (history.state?.wg !== 'overlay') history.pushState({ wg: 'overlay' }, '', location.href);
}
function openSheet(id: PanelId, snap = 1): void {
  pushOverlayState();
  S.page.value = null;
  S.sheet.value = { panel: id, snap };
}
function openPage(id: PanelId): void {
  pushOverlayState();
  S.sheet.value = null;
  S.page.value = id;
}
export function closeOverlays(): void {
  const had = S.sheet.value || S.page.value || S.helpOpen.value || S.workspace.value;
  S.sheet.value = null;
  S.page.value = null;
  S.helpOpen.value = false;
  S.workspace.value = null;
  if (had && history.state?.wg === 'overlay') history.back();
}

// ------------------------------------------------------------------ App
export function App() {
  const shellRef = useRef<HTMLDivElement>(null);
  useResponsive();
  useKeyboard();
  useGlobeInput();
  useInsets();
  useEffect(() => {
    const onPop = () => {
      S.sheet.value = null;
      S.page.value = null;
      S.helpOpen.value = false;
      S.workspace.value = null;
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const compact = S.uiMode.value === 'compact';
  const sh = S.shell.value;
  const ws = S.workspace.value;
  const hidden = S.chromeHidden.value;
  const vars: Record<string, string> = compact
    ? {}
    : {
        '--rail': `${RAIL_W}px`,
        '--drawer': sh.drawer && !ws ? `${sh.drawerW}px` : '0px',
        '--pin': sh.pinned && !ws ? `${sh.pinW}px` : '0px',
      };
  return (
    <>
      <PolityLabels />
      <WorldLabels />
      <WorldFlash />
      {hidden ? (
        <button class="chrome-back" onClick={toggleChrome} title="Show the controls again (F)" aria-label="Show controls"><IconEye size={16} /> F</button>
      ) : (
        <div ref={shellRef} class={`shell ${compact ? 'compact' : 'regular'}`} style={vars}>
          <TopBar compact={compact} />
          {!compact && <Rail />}
          {!compact && sh.drawer && !ws && <Drawer id={sh.drawer} side="left" key={`d-${sh.drawer}`} shell={shellRef} />}
          {!compact && sh.pinned && !ws && <Drawer id={sh.pinned} side="right" key={`p-${sh.pinned}`} shell={shellRef} />}
          <div class="center"><Compass /></div>
          {ws && <Workspace id={ws} compact={compact} />}
          <TimeBar compact={compact} />
          {compact && <NavBar />}
        </div>
      )}
      {!compact && !hidden && !ws && <InspectorCard />}
      <Tooltip />
      {!hidden && compact && S.sheet.value && <Sheet key={S.sheet.value.panel} />}
      {!hidden && S.page.value && <Page id={S.page.value} />}
      {S.helpOpen.value && <Help />}
      {S.paletteOpen.value && <Palette />}
      <Toasts />
      {S.errorText.value && (
        <div class="error-banner" role="alert">
          <div class="row" style={{ alignItems: 'flex-start' }}>
            <div class="grow">{S.errorText.value}</div>
            <button class="btn small icon" aria-label="Dismiss" onClick={() => (S.errorText.value = null)}><IconClose size={14} /></button>
          </div>
        </div>
      )}
      {!S.frameStats.value && <div class="boot">Measuring this device and forming a planet…</div>}
    </>
  );
}

function useResponsive(): void {
  useEffect(() => {
    const update = () => {
      S.uiMode.value = window.innerWidth >= 760 && window.innerHeight >= 520 ? 'regular' : 'compact';
      if (S.uiMode.value === 'regular') {
        S.sheet.value = null;
        if (S.page.value) S.page.value = null;
      }
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
}

/** Keeps the globe centred in the area the rail and drawers leave free. */
function useInsets(): void {
  const compact = S.uiMode.value === 'compact';
  const sh = S.shell.value;
  const sheet = S.sheet.value;
  const ws = S.workspace.value;
  const hidden = S.chromeHidden.value;
  useEffect(() => {
    const apply = () => {
      const g = controller.globe;
      if (!g) return;
      if (hidden) g.cam.setInsets(0, 0, 0, 0);
      else if (compact) {
        const bars = TIME_H.compact + NAV_H;
        const sheetPx = sheet ? Math.min(SNAPS[sheet.snap], 0.6) * (window.innerHeight - bars) : 0;
        g.cam.setInsets(0, 0, TOP_H.compact, bars + sheetPx);
      } else {
        const left = RAIL_W + (sh.drawer && !ws ? sh.drawerW : 0);
        const right = sh.pinned && !ws ? sh.pinW : 0;
        g.cam.setInsets(left, right, TOP_H.regular, TIME_H.regular);
      }
      g.kick();
    };
    apply();
    const id = setInterval(() => controller.globe && (apply(), clearInterval(id)), 200);
    return () => clearInterval(id);
  }, [compact, sh, sheet?.snap, sheet?.panel, ws, hidden]);
}

// ------------------------------------------------------------------ top bar
function TopBar({ compact }: { compact: boolean }) {
  const info = S.worldInfo.value;
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const code = controller.shareCode();
    const url = `${location.origin}${location.pathname}#${code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      S.toast(`World code: ${code}`);
    }
  };
  return (
    <header class="topbar">
      <div class="brand"><IconGlobe size={20} />{!compact && 'Worldgen'}</div>
      {info && (
        <div class="planet-name">
          <b>{info.name}</b>
        </div>
      )}
      {info && (
        <button class="code-chip" onClick={copy} title="Copy a link to this world" aria-label={`World code ${info.seedCode}. Copy link`}>
          <IconCopy size={13} /> {copied ? 'Link copied' : compact ? info.seedCode.slice(0, 8) : info.seedCode}
        </button>
      )}
      <div class="spacer" />
      <button class="btn ghost search-btn" title="Find anything: panels, maps, layers, species (Ctrl+K)" aria-label="Search" onClick={() => (S.paletteOpen.value = true)}>
        <IconSearch size={16} />{!compact && <><span class="muted">Search</span><kbd>Ctrl K</kbd></>}
      </button>
      {compact && (
        <button class="btn ghost icon" title="Shortcuts and help (?)" aria-label="Help" onClick={() => (S.helpOpen.value = true)}>
          <IconHelp />
        </button>
      )}
      <button class="btn ghost icon" title="Hide all controls (F)" aria-label="Hide controls" onClick={toggleChrome}><IconEye size={18} /></button>
      <button class="btn primary" title="New random world (N)" onClick={() => newRandomWorld()}>
        <IconSpark />
        {!compact && 'New World'}
      </button>
    </header>
  );
}

// ------------------------------------------------------------------ rail (desktop)
const RAIL: PanelId[] = ['world', 'layers', 'life', 'peoples', 'events', 'inspector', 'tech', 'saves', 'detail'];

function Rail() {
  const sh = S.shell.value;
  const ws = S.workspace.value;
  return (
    <nav class="rail" aria-label="Tools">
      {RAIL.map((id) => {
        const P = PANELS[id];
        const on = P.workspace ? ws === P.workspace : !ws && isOpen(sh, id);
        return (
          <button
            class={`rail-btn ${on ? 'on' : ''} ${sh.pinned === id && !ws ? 'pinned' : ''}`}
            aria-pressed={on}
            aria-label={P.title}
            data-rail={id}
            title={`${P.title} (${P.key})${P.workspace ? ' · full screen' : ' · Shift-click: keep it open on the right'}`}
            onClick={(e) => togglePanelUi(id, (e as MouseEvent).shiftKey)}
          >
            <P.icon size={22} />
            <span>{P.short}</span>
          </button>
        );
      })}
      <button class={`rail-btn ${ws === 'tree' ? 'on' : ''}`} aria-pressed={ws === 'tree'} aria-label="Tree of life" data-rail="tree" title="Tree of life: every species that ever lived (Shift+B) · full screen" onClick={() => (ws === 'tree' ? closeWorkspace() : openWorkspace('tree'))}>
        <IconTree size={22} />
        <span>Tree</span>
      </button>
      <span class="grow" />
      <button class="rail-btn" aria-label="Help" title="Shortcuts and help (?)" onClick={() => (S.helpOpen.value = true)}>
        <IconHelp size={20} />
        <span>Help</span>
      </button>
    </nav>
  );
}

// ------------------------------------------------------------------ drawers (desktop)
function Drawer({ id, side, shell }: { id: PanelId; side: 'left' | 'right'; shell: { current: HTMLDivElement | null } }) {
  const P = PANELS[id];
  const sh = S.shell.value;
  const pinned = sh.pinned === id;
  const startResize = (e: PointerEvent) => {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    el.classList.add('active');
    let size = side === 'left' ? sh.drawerW : sh.pinW;
    let raf = 0;
    const move = (ev: PointerEvent) => {
      size = clampDrawer(side === 'left' ? ev.clientX - RAIL_W : window.innerWidth - ev.clientX, window.innerWidth);
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          shell.current?.style.setProperty(side === 'left' ? '--drawer' : '--pin', `${size}px`);
        });
    };
    const up = () => {
      el.classList.remove('active');
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setShell(side === 'left' ? { ...S.shell.value, drawerW: size } : { ...S.shell.value, pinW: size });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const expand = id === 'life' ? 'atlas' : id === 'events' ? 'timeline' : null;
  return (
    <aside class={`drawer ${side}`} data-panel={id} aria-label={P.title}>
      <div class="panel-head">
        <span class="panel-icon"><P.icon size={16} /></span>
        <span class="panel-title">{P.title}</span>
        {expand && (
          <button class="btn ghost icon small" aria-label={`Open ${P.title} full screen`} title="Full screen" onClick={() => openWorkspace(expand)}>
            <IconExpand size={15} />
          </button>
        )}
        <button class={`btn ghost icon small ${pinned ? 'on' : ''}`} aria-pressed={pinned} aria-label={pinned ? `Unpin ${P.title}` : `Pin ${P.title} on the right`} title={pinned ? 'Unpin' : 'Keep it open on the right (Shift-click a tool)'} onClick={() => setShell(pinPanel(S.shell.value, id))}>
          <IconPin size={15} />
        </button>
        <button class="btn ghost icon small" aria-label={`Close ${P.title}`} title="Close" onClick={() => setShell(closePanel(S.shell.value, id))}>
          <IconClose size={15} />
        </button>
      </div>
      <div class="panel-body"><PanelBody id={id} /></div>
      <div class="splitter" role="separator" aria-orientation="vertical" aria-label={`Resize ${P.title}`} onPointerDown={(e) => startResize(e as unknown as PointerEvent)} />
    </aside>
  );
}

/** The inspector as a card by the clicked place, with a dot that stays on the place. */
function InspectorCard() {
  const at = S.inspectCard.value;
  const cell = S.selectedCell.value;
  const dot = useRef<HTMLDivElement>(null);
  const sh = S.shell.value;
  useEffect(() => {
    if (!at || cell < 0) return;
    let raf = 0;
    const step = () => {
      raf = requestAnimationFrame(step);
      const g = controller.globe;
      const el = dot.current;
      if (!g || !el) return;
      const d = g.cellDirection(cell);
      const p = d ? g.screenPoint(d) : null;
      el.style.opacity = p ? '1' : '0';
      if (p) el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [at, cell]);
  if (!at || cell < 0 || isOpen(sh, 'inspector')) return null;
  const area = {
    left: RAIL_W + (sh.drawer ? sh.drawerW : 0),
    right: window.innerWidth - (sh.pinned ? sh.pinW : 0),
    top: TOP_H.regular,
    bottom: window.innerHeight - TIME_H.regular,
  };
  const h = Math.min(CARD.h, area.bottom - area.top - 16);
  const pos = cardPlacement(at.x, at.y, { w: CARD.w, h }, area);
  const close = () => {
    S.inspectCard.value = null;
    S.selectedCell.value = -1;
  };
  return (
    <>
      <div ref={dot} class="inspect-dot" aria-hidden="true" />
      <section class="inspect-card" data-panel="inspector-card" aria-label="Inspector" style={{ transform: `translate(${pos.x}px, ${pos.y}px)`, maxHeight: `${h}px`, width: `${CARD.w}px` }}>
        <div class="panel-head">
          <span class="panel-title">Here</span>
          <button class="btn ghost icon small" aria-label="Keep the inspector in a drawer" title="Keep it open in a drawer" onClick={() => openDrawerPanel('inspector')}><IconPin size={15} /></button>
          <button class="btn ghost icon small" aria-label="Close the inspector" title="Close (Esc)" onClick={close}><IconClose size={15} /></button>
        </div>
        <div class="panel-body"><InspectorPanel /></div>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ time bar
function TimeBar({ compact }: { compact: boolean }) {
  const p = S.progress.value;
  const playing = S.playing.value;
  const era = eraOf(S.frameStats.value?.life, S.frameStats.value?.peoples);
  const cap = maxSpeedIndex(era);
  const floor = minSpeedIndex(era);
  const m = S.moment.value;
  return (
    <footer class="timebar" aria-label="Time controls">
      {p && (
        <>
          <div class="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.fraction * 100)}>
            <i style={{ transform: `scaleX(${p.fraction})` }} />
          </div>
          <div class="busy-label">{p.label} · {Math.round(p.fraction * 100)}%</div>
        </>
      )}
      {m && (
        <button class="moment-chip" data-testid="moment" onClick={() => controller.endMoment(true)} title="The clock slowed down for this. Click to go back to your speed now.">
          Slowed for: <b>{m.label}</b> · resume {SPEED_LABELS[m.resume]}
        </button>
      )}
      <button class="btn icon primary" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={() => controller.togglePlay()}>
        {playing ? <IconPause /> : <IconPlay />}
      </button>
      <button class="btn icon ghost" aria-label="Step one tick" title="Step (.)" onClick={() => controller.step()}>
        <IconStep />
      </button>
      <button class="btn icon ghost" aria-label="Slower" title="Slower (−)" disabled={S.speedIndex.value <= floor} onClick={() => controller.setSpeed(S.speedIndex.value - 1)}>
        <IconSlower />
      </button>
      <span class="speed-label" aria-live="polite" title={era === 'sapient' ? 'Simulation speed · capped while sapient life lives, so a people’s history does not pass in one frame' : era === 'historic' ? 'Simulation speed · history runs a year at a time' : 'Simulation speed'}>
        {SPEED_LABELS[S.speedIndex.value]}
      </span>
      <button class="btn icon ghost" aria-label="Faster" title={S.speedIndex.value >= cap && era !== 'deep' ? (era === 'historic' ? 'History runs at most 1 kyr/s' : 'Capped while sapient life lives') : 'Faster (+)'} disabled={S.speedIndex.value >= Math.min(cap, SPEEDS.length - 1)} onClick={() => controller.setSpeed(S.speedIndex.value + 1)}>
        <IconFaster />
      </button>
      <button class={`btn ghost small auto-slow ${S.autoSlow.value ? 'on' : ''}`} aria-pressed={S.autoSlow.value} title="Slow down by itself for historic moments (a mass extinction, the first animals, the first mind)" onClick={() => (S.autoSlow.value = !S.autoSlow.value)}>
        {compact ? 'Auto' : 'Auto-slow'}
      </button>
      <span class="year" aria-label="Planet age">{S.yearText}</span>
      <span class="era grow">{S.eraText}</span>
      {!compact && <span class="rate" title="Achieved simulation speed">{S.rateText}</span>}
    </footer>
  );
}

// ------------------------------------------------------------------ compact: nav, sheet, page
// the panels gathered under "More" (its sheet and pages)
const MORE_PANELS: string[] = ['detail', 'tech', 'saves'];

function NavBar() {
  const cur = S.sheet.value?.panel ?? S.page.value;
  const items: (PanelId | 'more')[] = ['world', 'layers', 'life', 'peoples', 'events', 'more'];
  // More is on while one of its panels or the tree is open: read from what is shown, so a page
  // closed by the back gesture never leaves it stuck on
  const moreOn = (cur !== null && MORE_PANELS.includes(cur)) || S.workspace.value === 'tree';
  return (
    <nav class="navbar" aria-label="Panels">
      {items.map((id) => {
        const Icon = id === 'more' ? IconMore : PANELS[id].icon;
        const on = id === 'more' ? moreOn : cur === id;
        return (
          <button
            aria-pressed={on}
            onClick={() => {
              if (id === 'more') {
                if (moreOn) closeOverlays();
                else openSheet('detail', 1);
                return;
              }
              togglePanelUi(id);
            }}
          >
            <Icon size={22} />
            {id === 'more' ? 'More' : PANELS[id].short}
          </button>
        );
      })}
    </nav>
  );
}

function Sheet() {
  const sh = S.sheet.value as { panel: PanelId; snap: number };
  const ref = useRef<HTMLDivElement>(null);
  const [dragY, setDragY] = useState<number | null>(null);
  // the sheet rises from above the time bar and nav bar, which stay usable while it is open
  const bars = TIME_H.compact + NAV_H;
  const H = window.innerHeight - bars;
  const restY = (0.94 - SNAPS[sh.snap]) * H;
  const y = dragY ?? restY;
  const onDown = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const sy = e.clientY;
    let last = { y: e.clientY, t: performance.now() };
    let vel = 0;
    let cur = restY;
    const move = (ev: PointerEvent) => {
      cur = Math.max(0, restY + ev.clientY - sy);
      const now = performance.now();
      vel = (ev.clientY - last.y) / Math.max(1, now - last.t);
      last = { y: ev.clientY, t: now };
      setDragY(cur);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setDragY(null);
      const visible = 0.94 - cur / H;
      let snap: number;
      if (Math.abs(vel) > 0.5) snap = vel > 0 ? sh.snap - 1 : sh.snap + 1;
      else {
        snap = 0;
        for (let i = 1; i < SNAPS.length; i++) if (Math.abs(SNAPS[i] - visible) < Math.abs(SNAPS[snap] - visible)) snap = i;
        if (visible < SNAPS[0] * 0.55) snap = -1;
      }
      if (snap < 0) closeOverlays();
      else S.sheet.value = { panel: sh.panel, snap: Math.min(SNAPS.length - 1, snap) };
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const P = PANELS[sh.panel];
  // "More" gathers the rest: device detail, the inspector, tech, saves and the tree of life
  const others: (PanelId | 'tree')[] = sh.panel === 'detail' || sh.panel === 'saves' ? ['detail', 'tech', 'saves', 'tree'] : [];
  return (
    <div class="sheet-wrap" style={{ bottom: `${bars}px` }}>
    <div ref={ref} class={`sheet ${dragY !== null ? 'dragging' : ''}`} style={{ transform: `translateY(${y}px)`, height: `${0.94 * H}px` }} role="dialog" aria-label={P.title}>
      <div class="sheet-handle" onPointerDown={(e) => onDown(e as unknown as PointerEvent)} aria-hidden="true" />
      <div class="sheet-head">
        <span class="grow">{P.title}</span>
        {others.length > 0 && (
          <div class="seg" style={{ fontWeight: 400 }}>
            {others.map((o) => (
              <button
                aria-pressed={o === sh.panel}
                onClick={() => (o === 'tree' ? openWorkspace('tree') : PANELS[o].page ? openPage(o) : (S.sheet.value = { panel: o, snap: sh.snap }))}
              >
                {o === 'tree' ? 'Tree' : PANELS[o].short}
              </button>
            ))}
          </div>
        )}
        <button class="btn ghost icon" aria-label="Close" onClick={() => closeOverlays()}>
          <IconClose />
        </button>
      </div>
      <div class="sheet-body" style={{ height: `${SNAPS[sh.snap] * H - 70}px`, flex: 'none' }}>
        <PanelBody id={sh.panel} />
      </div>
    </div>
    </div>
  );
}

function Page({ id }: { id: PanelId }) {
  const P = PANELS[id];
  return (
    <div class="page" role="dialog" aria-label={P.title}>
      <div class="page-head">
        <button class="btn ghost icon" aria-label="Back" onClick={() => closeOverlays()}>
          <IconBack />
        </button>
        <span>{P.title}</span>
      </div>
      <div class="page-body">
        <PanelBody id={id} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ help, toasts, tooltip
const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'], ['+ / −', 'Faster / slower'], ['.', 'Step one tick'], ['N', 'New random world'],
  ['Ctrl+K', 'Find anything: panels, maps, layers, actions, species'], ['Shift+click a tool', 'Keep a second panel open on the right'],
  ['W', 'World'], ['L', 'Layers'], ['B', 'Life'], ['Shift+B', 'Tree of life'], ['P', 'Peoples'], ['V', 'Events'], ['I', 'Inspector in a drawer'], ['T', 'Tech web'], ['S', 'Saved worlds'], ['D', 'Device detail & performance'],
  ['F', 'Hide all controls: just the world'], ['G', 'Focus the globe (for the arrow keys)'], ['1–9', 'Base map (Natural, Elevation, Relief, Ocean depth, Temperature, Rain, Biomes, Climate zones, Plates)'], ['Shift+1–9', 'Toggle an overlay (rivers, lakes, ice, contours, boundaries, wind, currents, isotherms, clouds)'], ['M', 'Globe / flat map'], ['O', 'Drain the oceans'], ['E / Shift+E', 'More / less height'],
  ['Arrows', 'Move across the globe or map (focused)'], ['PgUp / PgDn', 'Zoom'], ['U / Shift+U', 'North up / north up and level (flat map: reset the view)'], ['?', 'This help'], ['Esc', 'Close'],
];
const MOUSE: [string, string][] = [
  ['Flat map: drag, wheel', 'Pan (the map wraps around) and zoom'],
  ['Drag', 'Grab and turn the globe'], ['Wheel', 'Zoom toward the cursor'], ['Right-drag or Shift+drag', 'Turn and tilt the view'], ['Hover', 'Quick info'],
  ['Click', 'Inspect'], ['Double-click', 'Zoom in there'], ['Compass', 'North up (double-click: also level)'],
];
const TOUCH: [string, string][] = [
  ['Flat map: drag, pinch, double tap', 'Pan, zoom, zoom in'],
  ['One finger', 'Grab and turn the globe (flick to spin)'], ['Pinch', 'Zoom'], ['Two fingers up/down', 'Tilt'], ['Two-finger twist', 'Turn'],
  ['Double tap', 'Zoom in'], ['Two-finger tap', 'Zoom out'], ['Double tap and drag', 'One-handed zoom'], ['Tap', 'Inspect'], ['Long press', 'Full inspector'], ['Compass', 'North up (double tap: also level)'],
];

function Help() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div class="help-backdrop" onClick={(e) => e.target === e.currentTarget && (S.helpOpen.value = false)}>
      <div class="help" role="dialog" aria-modal="true" aria-label="Shortcuts and help" tabIndex={-1} ref={ref}>
        <div class="row">
          <h2 class="grow">Shortcuts and controls</h2>
          <button class="btn ghost icon" aria-label="Close help" onClick={() => (S.helpOpen.value = false)}><IconClose /></button>
        </div>
        <h3>Keyboard</h3>
        <div class="help-grid">{SHORTCUTS.map(([k, v]) => <div><span>{v}</span><kbd>{k}</kbd></div>)}</div>
        <h3>Mouse</h3>
        <div class="help-grid">{MOUSE.map(([k, v]) => <div><span>{v}</span><span class="muted">{k}</span></div>)}</div>
        <h3>Touch</h3>
        <div class="help-grid">{TOUCH.map(([k, v]) => <div><span>{v}</span><span class="muted">{k}</span></div>)}</div>
        <h3>About</h3>
        <p class="muted" style={{ margin: 0 }}>
          Everything on the globe emerges from rules: plates drift and collide, oceans fill, winds carry rain, rivers find the sea. The same world code always
          grows the same world. The tools on the left open one drawer at a time; the edge of a drawer resizes it, and the pin keeps a second one open on the right. Browsing views (the species atlas, the tree of life, the timeline, the tech web, saved worlds) take the whole screen; “Show on world” brings you back to what you picked. The clock slows by itself for historic moments (Auto-slow), and once a mind appears it runs at most 1 Myr/s.
        </p>
      </div>
    </div>
  );
}

function Toasts() {
  return (
    <div class="toasts" aria-live="polite">
      {S.toasts.value.map((t) => <div class="toast" key={t.id}>{t.text}</div>)}
    </div>
  );
}

function Tooltip() {
  const h = S.hover.value;
  const g = controller.globe;
  // the card already speaks for the inspected place
  if (!h || h.cell < 0 || !g?.lastFrame || S.uiMode.value === 'compact' || (S.inspectCard.value && h.cell === S.selectedCell.value)) return null;
  const fr = g.lastFrame;
  const o = h.cell * 4;
  const elev = fr.texA[o];
  const above = elev - (fr.stats.oceansExist ? fr.stats.seaLevel : 0);
  const water = fr.stats.oceansExist && above < 0;
  const biome = BIOME_NAMES[fr.texC[o]] ?? '';
  const x = Math.min(h.x + 16, window.innerWidth - 220);
  const y = Math.min(h.y + 16, window.innerHeight - 90);
  return (
    <div class="tooltip" style={{ transform: `translate(${x}px, ${y}px)` }} role="tooltip">
      <b>{biome}</b>
      <div class="muted">
        {water ? `${formatElev(-above)} deep` : `${formatElev(above)} high`} · {fr.texA[o + 1].toFixed(0)} °C · {Math.round(fr.texA[o + 2])} mm
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ keyboard
function useKeyboard(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ctrl-K (Cmd-K) finds anything, even from a text field
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        S.paletteOpen.value = !S.paletteOpen.value;
        return;
      }
      if (S.paletteOpen.value) return; // the palette's own input handles its keys
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) {
        if (e.key === 'Escape') t.blur();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const g = controller.globe;
      const k = e.key;
      let handled = true;
      if (k === ' ') controller.togglePlay();
      else if (k === '+' || k === '=') controller.setSpeed(S.speedIndex.value + 1);
      else if (k === '-' || k === '_') controller.setSpeed(S.speedIndex.value - 1);
      else if (k === '.') controller.step();
      else if (k === 'n' || k === 'N') newRandomWorld();
      else if (k === 'w' || k === 'W') togglePanelUi('world');
      else if (k === 'l' || k === 'L') togglePanelUi('layers');
      else if (k === 'i' || k === 'I') togglePanelUi('inspector');
      else if (k === 't' || k === 'T') togglePanelUi('tech');
      else if (k === 'd' || k === 'D') togglePanelUi('detail');
      else if (k === 'v' || k === 'V') togglePanelUi('events');
      else if (k === 's' || k === 'S') togglePanelUi('saves');
      else if (k === 'b') togglePanelUi('life');
      else if (k === 'p') togglePanelUi('peoples');
      else if (k === 'B') S.workspace.value === 'tree' ? closeWorkspace() : openWorkspace('tree');
      else if (k === 'f' || k === 'F') toggleChrome();
      else if (k === 'g' || k === 'G') document.getElementById('globe')?.focus();
      else if (k === 'o' || k === 'O') S.oceansShown.value = !S.oceansShown.value;
      else if (k === 'e') S.exaggeration.value = Math.min(50, S.exaggeration.value + (S.exaggeration.value < 10 ? 1 : 5));
      else if (k === 'E') S.exaggeration.value = Math.max(1, S.exaggeration.value - (S.exaggeration.value <= 10 ? 1 : 5));
      else if (k === '?') S.helpOpen.value = !S.helpOpen.value;
      else if (k === 'Escape') {
        if (S.helpOpen.value) S.helpOpen.value = false;
        else if (S.chromeHidden.value) toggleChrome();
        else if (S.workspace.value) closeWorkspace();
        else if (S.inspectCard.value && S.uiMode.value === 'regular') {
          S.inspectCard.value = null;
          S.selectedCell.value = -1;
        } else closeOverlays();
      } else if (/^Digit[1-9]$/.test(e.code) && !(e.shiftKey && e.code === 'Digit0')) {
        // 1–9 choose the base map; Shift+1–9 toggle the overlay at that place in the list
        const n = Number(e.code.slice(5)) - 1;
        if (e.shiftKey) {
          const id = OVERLAY_KEY_ORDER[n];
          if (id) S.layers.value = toggleOverlay(S.layers.value, id);
        } else if (BASES[n]) S.layers.value = withBase(S.layers.value, BASES[n].id);
      } else if (k === 'm' || k === 'M') S.layers.value = { ...S.layers.value, view: S.layers.value.view === 'flat' ? 'globe' : 'flat' };
      else if (g && g.view === 'flat' && (k.startsWith('Arrow') || k === 'PageUp' || k === 'PageDown' || k === 'u' || k === 'U')) {
        const fv = g.flatView;
        const w = g.canvasSize();
        if (k === 'PageUp' || k === 'PageDown') fv.zoomAt(k === 'PageUp' ? 1.4 : 1 / 1.4, w.x / 2, w.y / 2);
        else if (k === 'u' || k === 'U') {
          fv.reset();
          fv.lon0 = 0;
        } else if (document.activeElement === document.getElementById('globe')) {
          const step = 60;
          fv.panBy(k === 'ArrowLeft' ? step : k === 'ArrowRight' ? -step : 0, k === 'ArrowUp' ? step : k === 'ArrowDown' ? -step : 0, w.x / 2, w.y / 2);
        } else handled = false;
      } else if (g && document.activeElement === document.getElementById('globe') && k.startsWith('Arrow')) {
        const a = 0.08;
        if (S.autoSpin.value) S.autoSpin.value = false;
        g.cam.orbitBy(k === 'ArrowLeft' ? -a : k === 'ArrowRight' ? a : 0, k === 'ArrowUp' ? a : k === 'ArrowDown' ? -a : 0);
      } else if (g && (k === 'PageUp' || k === 'PageDown')) g.cam.zoom(k === 'PageUp' ? 0.8 : 1.25);
      else if (g && (k === 'u' || k === 'U')) g.cam.northUp(k === 'U');
      else handled = false;
      if (handled) {
        e.preventDefault();
        controller.globe?.kick();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

// ------------------------------------------------------------------ globe pointer input
// Direct manipulation (DESIGN.md §5.2): one finger or the left mouse button grabs the globe;
// two fingers lock to pinch-zoom, twist or tilt after a small threshold (zoom and twist may
// combine once both are clear). A tap inspects; a drag never does.
const LOCK_PX = 10;
const LOCK_RAD = (5 * Math.PI) / 180;
const TAP_PX = 6;
const DOUBLE_TAP_MS = 320;
/** A hold is judged only after this many animation frames (13–27 on a 30–60 fps device in 450 ms). */
const LONG_PRESS_MIN_FRAMES = 10;

type Pt = { x: number; y: number; sx: number; sy: number; t0: number };
type Two = {
  lock: 'none' | 'zoom' | 'twist' | 'tilt' | 'zoomtwist';
  d0: number; a0: number; mx0: number; my0: number; t0: number;
  dL: number; altL: number; aPrev: number; tiltL: number; myL: number;
  p: import('three').Vector3; r: number; moved: number;
};

function useGlobeInput(): void {
  useEffect(() => {
    const canvas = document.getElementById('globe') as HTMLCanvasElement;
    const pointers = new Map<number, Pt>();
    let mode: 'none' | 'grab' | 'turn' | 'two' | 'dtap' = 'none';
    let grab: { p: import('three').Vector3; r: number } | null = null;
    let two: Two | null = null;
    let hadTwo = false;
    let dtap: { x: number; y: number; alt0: number; moved: boolean; p: import('three').Vector3 | null; r: number } | null = null;
    let lastTap: { t: number; x: number; y: number } | null = null;
    let downAt = 0;
    let lastEventAt = 0;
    // animation frames since the first finger went down: input arrives with frames, so a hold is
    // only judged once enough frames have run to have delivered any movement (a slow device or
    // software GL can take longer than the hold time to deliver the first move)
    let framesSinceDown = 0;
    let countingFrames = false;
    const countFrame = () => {
      if (!countingFrames) return;
      framesSinceDown++;
      requestAnimationFrame(countFrame);
    };
    let twoTap: { t0: number; x: number; y: number } | null = null;
    let moved = 0;
    let longTimer: ReturnType<typeof setTimeout> | null = null;
    let longFired = false;
    let hoverRaf = 0;
    let hoverPos: { x: number; y: number } | null = null;

    const g = () => controller.globe;
    // hover tooltip: picked under the cursor on mouse move, and again on frames where the view
    // moves (easing, fly-to, auto-spin), so it always describes the ground under a still cursor
    const repick = () => {
      if (hoverRaf) return;
      hoverRaf = requestAnimationFrame(() => {
        hoverRaf = 0;
        if (!hoverPos || !g() || pointers.size > 0) return;
        const pk = g().pick(hoverPos.x, hoverPos.y);
        const r = canvas.getBoundingClientRect();
        S.hover.value = pk ? { x: hoverPos.x + r.left, y: hoverPos.y + r.top, cell: pk.cell } : null;
      });
    };
    const onViewMove = () => {
      if (hoverPos && S.hover.value) repick();
    };
    const rel = (e: { clientX: number; clientY: number }) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const firstTouch = () => {
      // the first interaction turns the automatic spin off until the user turns it back on
      if (S.autoSpin.value) S.autoSpin.value = false;
    };
    const inspectAt = (x: number, y: number, full: boolean) => {
      const p = g()?.pick(x, y);
      if (!p) return;
      controller.inspect(p.cell);
      if (S.uiMode.value === 'compact') openPanel('inspector', full ? 2 : 0);
      else {
        // the card goes beside the place clicked (or the drawer shows it, if it is open there)
        S.inspectCard.value = { x, y };
        openPanel('inspector');
      }
    };
    const startGrab = (x: number, y: number) => {
      const gl = g();
      if (!gl) return;
      const r = gl.groundRadiusAt(x, y);
      grab = { p: gl.cam.surfacePoint(x, y, r), r };
    };
    const multi = () => {
      const pts = Array.from(pointers.values());
      const a = rel({ clientX: pts[0].x, clientY: pts[0].y }), b = rel({ clientX: pts[1].x, clientY: pts[1].y });
      return { d: Math.hypot(b.x - a.x, b.y - a.y), a: Math.atan2(b.y - a.y, b.x - a.x), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, pts };
    };
    const startTwo = (t: number) => {
      const gl = g();
      if (!gl) return;
      const m = multi();
      const r = gl.groundRadiusAt(m.mx, m.my);
      two = {
        lock: 'none', d0: m.d, a0: m.a, mx0: m.mx, my0: m.my, t0: t, dL: m.d, altL: gl.cam.alt, aPrev: m.a, tiltL: gl.cam.tilt, myL: m.my,
        p: gl.cam.surfacePoint(m.mx, m.my, r), r, moved: 0,
      };
    };
    // ---- flat map: pan, pinch and wheel zoom, tap to inspect (no momentum, no tilt)
    let flatTapAt = 0;
    let flatLast: { x: number; y: number } | null = null;
    let pinch: { d: number; mx: number; my: number } | null = null;
    const flatDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t0: e.timeStamp });
      S.hover.value = null;
      downAt = e.timeStamp;
      if (pointers.size === 1) {
        moved = 0;
        flatLast = { x: e.clientX, y: e.clientY };
        canvas.classList.add('dragging');
      } else if (pointers.size === 2) {
        const m = multi();
        pinch = { d: m.d, mx: m.mx, my: m.my };
        flatLast = null;
      }
    };
    const flatMove = (e: PointerEvent, gl: NonNullable<ReturnType<typeof g>>) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      p.x = e.clientX;
      p.y = e.clientY;
      moved = Math.max(moved, Math.hypot(e.clientX - p.sx, e.clientY - p.sy));
      if (pointers.size === 1 && flatLast) {
        const { x, y } = rel(e);
        gl.flatView.panBy(e.clientX - flatLast.x, e.clientY - flatLast.y, x, y);
        flatLast = { x: e.clientX, y: e.clientY };
      } else if (pointers.size >= 2 && pinch) {
        const m = multi();
        if (m.d > 4 && pinch.d > 4) gl.flatView.zoomAt(m.d / pinch.d, m.mx, m.my);
        gl.flatView.panBy(m.mx - pinch.mx, m.my - pinch.my, m.mx, m.my);
        pinch = { d: m.d, mx: m.mx, my: m.my };
      }
      gl.flatChanged();
    };
    const flatUp = (e: PointerEvent, gl: NonNullable<ReturnType<typeof g>>) => {
      const p = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      const { x, y } = rel(e);
      if (pointers.size === 0) {
        canvas.classList.remove('dragging');
        const held = e.timeStamp - downAt;
        const cancelled = e.type !== 'pointerup';
        if (p && !cancelled && !pinch && moved < TAP_PX && held < 450 && (e.button === 0 || e.pointerType !== 'mouse')) {
          if (e.pointerType !== 'mouse' && e.timeStamp - flatTapAt < DOUBLE_TAP_MS) {
            gl.flatView.zoomAt(2, x, y);
            flatTapAt = 0;
          } else {
            inspectAt(x, y, false);
            flatTapAt = e.timeStamp;
          }
        } else if (p && !cancelled && !pinch && moved < 8 && held >= 450 && e.pointerType !== 'mouse') inspectAt(x, y, true);
        pinch = null;
        flatLast = null;
      } else if (pointers.size === 1) {
        const rest = pointers.values().next().value as Pt;
        flatLast = { x: rest.x, y: rest.y };
        rest.sx = rest.x;
        rest.sy = rest.y;
        moved = 99; // a pinch that ends on one finger is never a tap
        pinch = pinch ?? { d: 0, mx: 0, my: 0 };
      }
      gl.flatChanged();
    };
    const down = (e: PointerEvent) => {
      const gl = g();
      if (!gl) return;
      if (gl.view === 'flat') return flatDown(e);
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t0: e.timeStamp });
      firstTouch();
      S.hover.value = null;
      const { x, y } = rel(e);
      if (pointers.size === 1) {
        // event timestamps, not processing time: a busy frame must not turn a tap into a hold
        downAt = e.timeStamp;
        lastEventAt = e.timeStamp;
        moved = 0;
        longFired = false;
        hadTwo = false;
        twoTap = null;
        gl.cam.beginGesture();
        gl.cam.sample(e.timeStamp);
        canvas.classList.add('dragging');
        if (e.pointerType === 'mouse' && (e.button === 2 || e.shiftKey)) mode = 'turn';
        else if (e.pointerType !== 'mouse' && lastTap && e.timeStamp - lastTap.t < DOUBLE_TAP_MS && Math.hypot(x - lastTap.x, y - lastTap.y) < 40) {
          // second press of a double tap: a tap zooms in, a vertical drag zooms one-handed
          mode = 'dtap';
          dtap = { x, y, alt0: gl.cam.alt, moved: false, ...(gl.cam.hits(x, y) ? gl.cam.groundPoint(x, y) : { p: null, r: 1 }) };
        } else {
          mode = 'grab';
          startGrab(x, y);
        }
        if (e.pointerType !== 'mouse' && mode === 'grab') {
          framesSinceDown = 0;
          if (!countingFrames) {
            countingFrames = true;
            requestAnimationFrame(countFrame);
          }
          const decide = () => {
            if (moved >= 8 || pointers.size !== 1 || longFired || mode !== 'grab') {
              countingFrames = false;
              return;
            }
            // too few frames to have delivered the finger's moves: look again next frame
            if (framesSinceDown < LONG_PRESS_MIN_FRAMES) {
              requestAnimationFrame(decide);
              return;
            }
            // moves that did arrive carry the finger's own clock: if they say the hold is still
            // young, the events are just late (a busy main thread), not a long press
            const young = lastEventAt > downAt && lastEventAt - downAt < 400;
            if (young) return;
            countingFrames = false;
            longFired = true;
            const p = pointers.values().next().value as Pt;
            const q = rel({ clientX: p.x, clientY: p.y });
            inspectAt(q.x, q.y, true);
          };
          // wait one frame after the timer: the browser dispatches pending input before animation
          // frames, so a finger lifted while the main thread was busy is seen first
          longTimer = setTimeout(() => requestAnimationFrame(decide), 450);
        }
      } else if (pointers.size === 2) {
        mode = 'two';
        hadTwo = true;
        grab = null;
        if (longTimer) clearTimeout(longTimer);
        startTwo(e.timeStamp);
      }
      gl.kick();
    };
    const applyTwo = () => {
      const gl = g();
      if (!gl || !two) return;
      const cam = gl.cam;
      const m = multi();
      let da = m.a - two.a0;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      const dd = m.d - two.d0;
      const dys = m.pts.map((p) => p.y - p.sy);
      const midMove = Math.hypot(m.mx - two.mx0, m.my - two.my0);
      two.moved = Math.max(two.moved, Math.abs(dd), midMove);
      if (two.lock === 'none') {
        if (Math.abs(da) > LOCK_RAD) two.lock = 'twist';
        else if (Math.abs(dd) > LOCK_PX) two.lock = 'zoom';
        else if (dys[0] * dys[1] > 0 && Math.abs(m.my - two.my0) > LOCK_PX && Math.abs(m.my - two.my0) > Math.abs(m.mx - two.mx0)) two.lock = 'tilt';
        else if (midMove > LOCK_PX) two.lock = 'zoom'; // two-finger pan: the midpoint keeps its spot
        if (two.lock !== 'none') {
          two.dL = m.d;
          two.altL = cam.alt;
          two.aPrev = m.a;
          two.tiltL = cam.tilt;
          two.myL = m.my;
          // the anchor stays the ground under the fingers' first midpoint (re-anchoring here
          // would catch a half-delivered pair of finger moves)
        } else return;
      }
      if (two.lock === 'zoom' && Math.abs(Math.atan2(Math.sin(m.a - two.aPrev), Math.cos(m.a - two.aPrev))) > 3 * LOCK_RAD) two.lock = 'zoomtwist';
      if (two.lock === 'twist' && Math.abs(m.d - two.dL) > 3 * LOCK_PX) {
        two.lock = 'zoomtwist';
        two.dL = m.d;
        two.altL = cam.alt;
      }
      const zooming = two.lock === 'zoom' || two.lock === 'zoomtwist';
      const twisting = two.lock === 'twist' || two.lock === 'zoomtwist';
      if (zooming && m.d > 4 && two.dL > 4) cam.setAlt(two.altL * (two.dL / m.d));
      if (twisting) {
        let step = m.a - two.aPrev;
        step = Math.atan2(Math.sin(step), Math.cos(step));
        cam.twistAbout(two.p, step);
        two.aPrev = m.a;
      }
      if (two.lock === 'tilt') {
        cam.setTilt(two.tiltL + (two.myL - m.my) * 0.006); // fingers up: toward the horizon
        // the view target stays put; the midpoint's ground moves as the view tilts
      } else cam.putUnder(two.p, m.mx, m.my, two.r, two.lock === 'zoom');
    };
    const move = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      const gl = g();
      if (!p || !gl) {
        if (e.pointerType === 'mouse' && pointers.size === 0 && gl) {
          hoverPos = rel(e);
          if (gl.onMove !== onViewMove) gl.onMove = onViewMove; // the globe may arrive after this effect
          repick();
        }
        return;
      }
      if (gl.view === 'flat') return flatMove(e, gl);
      const cam = gl.cam;
      lastEventAt = e.timeStamp;
      const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      const list = evs.length ? evs : [e];
      const dxTotal = e.clientX - p.x, dyTotal = e.clientY - p.y;
      for (const ev of list) {
        const { x, y } = rel(ev);
        if (mode === 'grab' && grab) {
          cam.putUnder(grab.p, x, y, grab.r);
          cam.sample(ev.timeStamp);
        }
      }
      p.x = e.clientX;
      p.y = e.clientY;
      moved = Math.max(moved, Math.hypot(e.clientX - p.sx, e.clientY - p.sy));
      if (mode === 'turn') {
        cam.twistAbout(cam.up, dxTotal * 0.006);
        cam.setTilt(cam.tilt - dyTotal * 0.006); // drag up: toward the horizon
      } else if (mode === 'two' && pointers.size >= 2 && two) applyTwo();
      else if (mode === 'dtap' && dtap) {
        const { y } = rel(e);
        if (Math.abs(y - dtap.y) > 8) dtap.moved = true;
        if (dtap.moved) {
          cam.setAlt(dtap.alt0 * Math.exp(-(y - dtap.y) * 0.008)); // drag down: zoom in
          if (dtap.p) cam.putUnder(dtap.p, dtap.x, dtap.y, dtap.r, true);
        }
      }
      gl.kick();
    };
    const up = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      const glf = g();
      if (glf && glf.view === 'flat') return flatUp(e, glf);
      pointers.delete(e.pointerId);
      if (longTimer) clearTimeout(longTimer);
      if (pointers.size === 0) countingFrames = false;
      const gl = g();
      if (!gl) return;
      const cam = gl.cam;
      const { x, y } = rel(e);
      if (pointers.size === 0) {
        canvas.classList.remove('dragging');
        const held = e.timeStamp - downAt;
        const cancelled = e.type !== 'pointerup';
        if (twoTap && !cancelled && moved < LOCK_PX && e.timeStamp - twoTap.t0 < 300) {
          cam.endGesture(e.timeStamp, false);
          cam.zoom(2, { x: twoTap.x, y: twoTap.y }); // two-finger tap zooms out
        } else if (mode === 'dtap' && dtap) {
          cam.endGesture(e.timeStamp, false);
          if (!dtap.moved && !cancelled) cam.zoom(0.5, { x: dtap.x, y: dtap.y });
          lastTap = null;
        } else {
          cam.endGesture(e.timeStamp, mode === 'grab' && !hadTwo && !cancelled);
          const still = p && mode === 'grab' && !hadTwo && !longFired && !cancelled;
          const isTap = still && moved < TAP_PX && held < 450 && (e.button === 0 || e.pointerType !== 'mouse');
          if (isTap) {
            inspectAt(x, y, false);
            lastTap = { t: e.timeStamp, x, y };
          } else if (still && moved < 8 && held >= 450 && e.pointerType !== 'mouse') inspectAt(x, y, true);
          // a hold whose timer has not run yet (a busy frame delayed it) still counts as a long press
        }
        mode = 'none';
        two = null;
        grab = null;
        dtap = null;
        twoTap = null;
      } else if (pointers.size === 1) {
        // back to one finger: grab under it, so nothing jumps
        if (mode === 'two' && two && two.moved < LOCK_PX && e.timeStamp - two.t0 < 300) twoTap = { t0: two.t0, x: two.mx0, y: two.my0 };
        const rest0 = pointers.values().next().value as Pt;
        rest0.sx = rest0.x;
        rest0.sy = rest0.y;
        moved = 0;
        mode = 'grab';
        two = null;
        const rest = pointers.values().next().value as Pt;
        const q = rel({ clientX: rest.x, clientY: rest.y });
        startGrab(q.x, q.y);
      }
      gl.kick();
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const gl = g();
      if (!gl) return;
      firstTouch();
      const delta = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      const f = Math.exp(Math.max(-0.5, Math.min(0.5, delta * 0.0015)));
      if (gl.view === 'flat') {
        const q = rel(e);
        gl.flatView.zoomAt(1 / f, q.x, q.y);
        gl.flatChanged();
        return;
      }
      gl.cam.zoom(f, rel(e));
      gl.kick();
    };
    const dbl = (e: MouseEvent) => {
      const gl = g();
      if (!gl) return;
      if (gl.view === 'flat') {
        const q = rel(e);
        gl.flatView.zoomAt(2, q.x, q.y);
        gl.flatChanged();
        return;
      }
      gl.cam.zoom(0.5, rel(e));
      gl.kick();
    };
    const leave = () => {
      hoverPos = null;
      S.hover.value = null;
    };
    const ctx = (e: Event) => e.preventDefault();
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('dblclick', dbl);
    canvas.addEventListener('contextmenu', ctx);
    return () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('dblclick', dbl);
      canvas.removeEventListener('contextmenu', ctx);
    };
  }, []);
}

// ------------------------------------------------------------------ compass
/** Shows north; a tap turns north up, a double tap also levels the view. */
function Compass() {
  if (S.layers.value.view === 'flat') return null;
  const h = S.viewHeading.value;
  const tilted = S.viewTilt.value > 0.02;
  const lastTap = useRef(0);
  const tap = (e: MouseEvent) => {
    const gl = controller.globe;
    if (!gl) return;
    const dbl = e.timeStamp - lastTap.current < DOUBLE_TAP_MS;
    lastTap.current = e.timeStamp;
    gl.cam.northUp(dbl);
    gl.kick();
  };
  return (
    <button class={`compass${tilted ? ' tilted' : ''}`} aria-label="North up (double-tap: also level the view)" title="North up · double-click: level" onClick={tap}>
      <svg viewBox="-16 -16 32 32" width="30" height="30" style={{ transform: `rotate(${-h}rad)` }} aria-hidden="true">
        <path d="M0 -12 L4.5 0 L-4.5 0 Z" fill="#ff6b5a" />
        <path d="M0 12 L4.5 0 L-4.5 0 Z" fill="currentColor" opacity="0.7" />
        <text x="0" y="-13.5" text-anchor="middle" font-size="7" fill="currentColor" font-weight="700">N</text>
      </svg>
    </button>
  );
}
