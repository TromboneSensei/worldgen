// Wires the workers, the globe and the signals together. The only module that talks to
// the simulation worker.
import { effect } from '@preact/signals';
import { Vector3 } from 'three';
import { SIZE_FREQ, parseWorldCode, worldCode, type WorldSettings } from '../sim/settings.ts';
import { FORMAT_VERSION } from '../sim/serialize.ts';
import { Globe } from '../render/globe.ts';
import { activeLayers, layerCaps, layerRequest, saveLayerState, toggleOverlay, type LayerState } from '../render/layers.ts';
import type { ActiveEntry } from '../render/overlays.ts';
import type { FramePayload, FromSim, MeshRequest, MeshResult, PeopleKind, ToSim } from '../worker/protocol.ts';
import { DEFAULT_SPEED_INDEX, SPEED_LABELS, SPEEDS } from '../worker/protocol.ts';
import { HISTORIC_START_INDEX, eraOf, isMoment, maxSpeedIndex, minSpeedIndex, momentIndex, momentLabel, slowFor, type Era } from './clock.ts';
import * as S from './store.ts';
import { effectiveConfig, type Overrides } from './tiers.ts';
import { probeDevice } from './probe.ts';
import { getPref, newWorldId, saveWorld, setPref, loadSnapshot, type WorldRecord } from './storage.ts';
import type { WorldEvent } from '../sim/events.ts';
import { TemplateNarrator } from './interfaces.ts';
import { AlertGate } from './alerts.ts';

/** Globe marker per disaster kind: colour and final ring radius in planet radii. */
const DISASTER_MARK: Partial<Record<WorldEvent['type'], { color: number; size: (e: WorldEvent) => number }>> = {
  impact: { color: 0xffd27a, size: (e) => Math.min(0.12, 0.015 + Number(e.data.craterKm ?? 0) / 6371 * 2) },
  supervolcano: { color: 0xff5a36, size: (e) => (e.data.floodBasalt ? 0.08 : 0.04) },
  eruption: { color: 0xff8a4a, size: () => 0.025 },
  earthquake: { color: 0xffe066, size: (e) => 0.01 * Math.max(1, Number(e.data.magnitude ?? 7) - 6) },
  tsunami: { color: 0x6fd3ff, size: () => 0.06 },
  drought: { color: 0xd9a55b, size: () => 0.05 },
};

const MONTHS = ['Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb'];
/** "Northern summer · Jul" for a year phase measured from the northern spring equinox. */
export function seasonName(phase: number): string {
  const m = Math.floor((((phase % 1) + 1) % 1) * 12);
  const q = ['spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter', 'winter', 'winter'][m];
  return `Northern ${q} · ${MONTHS[m]}`;
}

export class Controller {
  globe!: Globe;
  private sim!: Worker;
  private helpers: Worker[] = [];
  private meshWorker!: Worker;
  private meshCache = new Map<string, Promise<MeshResult>>();
  private meshKey = '';
  private reqId = 1;
  private waiting = new Map<number, (msg: FromSim) => void>();
  private lastFrameAt = 0;
  private statusAt = 0;
  private statusClock = 0;
  private narrator = new TemplateNarrator();
  /** Which new events pop up as alerts (only the historic, with a cooldown; alerts.ts). */
  private alerts = new AlertGate();
  private currentWorldId: string | null = null;
  private currentCreatedAt: number | undefined;
  private t0 = performance.now();
  private firstFrameDone = false;
  private cpuScore = 1;
  private cpuMs = 0;

  async boot(canvas: HTMLCanvasElement): Promise<void> {
    S.reducedMotion.value = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.sim = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module', name: 'sim' });
    this.sim.onmessage = (e: MessageEvent<FromSim>) => this.onSim(e.data);
    this.sim.onerror = (e) => (S.errorText.value = `Simulation worker failed: ${e.message}`);
    this.meshWorker = new Worker(new URL('../worker/mesh.worker.ts', import.meta.url), { type: 'module', name: 'mesh' });

    // CPU benchmark runs in the sim worker while the GPU benchmark runs here.
    const bench = new Promise<{ cpuScore: number; ms: number }>((r) => (this.benchResolve = r));
    this.post({ type: 'bench' });
    const ov = (await getPref<Overrides>('overrides')) ?? {};
    S.overrides.value = ov;
    const b = await bench;
    this.cpuScore = b.cpuScore;
    this.cpuMs = b.ms;
    const p = probeDevice(this.cpuScore);
    S.probe.value = { ...p, cpuMs: this.cpuMs };
    S.bootMs.value = { ...S.bootMs.value, probe: performance.now() - this.t0 };
    const cfg = effectiveConfig(p, ov);
    S.tier.value = cfg;

    this.startHelpers(cfg.helpers);
    this.globe = new Globe(canvas, { maxDpr: cfg.maxDpr, antialias: cfg.maxDpr < 1.6 });
    this.globe.reducedMotion = S.reducedMotion.value;
    this.globe.cam.reducedMotion = S.reducedMotion.value;
    this.globe.setTier(cfg);
    this.globe.onStats = (s) => (S.globeStats.value = s);
    this.globe.onBeforeRender = (dt) => {
      this.tickDisplayYear();
      this.tickSeason(dt);
      if (S.moment.value) this.endMoment(false);
    };
    this.globe.onView = (h, t) => {
      S.viewHeading.value = h;
      S.viewTilt.value = t;
    };
    await this.globe.start();

    effect(() => this.applyLayers(S.layers.value, S.selectedSpecies.value));
    effect(() => this.globe.setExaggeration(S.exaggeration.value));
    effect(() => this.globe.setOceansShown(S.oceansShown.value));
    effect(() => this.globe.setCloudsVisible(S.cloudsShown.value));
    effect(() => {
      this.globe.spinEnabled = S.autoSpin.value;
    });

    // world from the URL (#code) or a fresh one
    const fromHash = this.codeFromHash();
    const settings: WorldSettings = fromHash ?? { ...S.draft.value, size: cfg.worldSize };
    S.draft.value = settings;
    this.newWorld(settings);
  }

  private layerKey = '';
  /** Pushes the layer state to the renderer and asks the worker for the overlays' data. */
  private applyLayers(L: LayerState, species: number): void {
    const act = activeLayers(L, layerCaps(S.tier.value?.id ?? 'desktop-mid'));
    S.layerHidden.value = act.hidden;
    saveLayerState(localStorage, L);
    const g = this.globe;
    g.setMode(act.base.id);
    const rivers = act.lines.find((l) => l.def.id === 'rivers');
    g.setRiversVisible(!!rivers, rivers?.opacity ?? 0.9);
    const entry = (e: { def: { id: string; crisp?: boolean }; opacity: number }): ActiveEntry => ({ id: e.def.id, opacity: e.opacity, crisp: !!e.def.crisp });
    g.setOverlays({
      fills: act.fills.map(entry),
      lines: act.lines.filter((l) => l.def.id !== 'rivers').map(entry),
      glyphs: act.glyphs.map(entry),
      flows: act.flows.map(entry),
      ice: act.shaders.find((l) => l.def.id === 'ice')?.opacity ?? 0,
      contours: act.shaders.find((l) => l.def.id === 'contours')?.opacity ?? 0,
    });
    g.setCityLights(act.shaders.find((l) => l.def.id === 'cityLights')?.opacity ?? 0);
    g.setProjection(L.projection);
    g.setFlatLight(L.flatLight);
    g.setViewMode(L.view);
    const req = { ...layerRequest(act, species), follow: species };
    const key = JSON.stringify(req);
    if (key !== this.layerKey) {
      this.layerKey = key;
      this.post({ type: 'layers', request: req });
    }
  }

  private codeFromHash(): WorldSettings | null {
    const h = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (!h) return null;
    try {
      return parseCode(h);
    } catch {
      S.toast('That world code in the link is not valid; starting a new world instead.');
      return null;
    }
  }

  private startHelpers(n: number): void {
    for (const h of this.helpers) h.terminate();
    this.helpers = [];
    const ports: MessagePort[] = [];
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('../worker/helper.worker.ts', import.meta.url), { type: 'module', name: `helper${i}` });
      const ch = new MessageChannel();
      w.postMessage({ type: 'port', port: ch.port2 }, [ch.port2]);
      ports.push(ch.port1);
      this.helpers.push(w);
    }
    this.post({ type: 'init', helpers: ports }, ports);
  }

  post(msg: ToSim, transfer: Transferable[] = []): void {
    this.sim.postMessage(msg, transfer);
  }

  private mesh(f: number): Promise<MeshResult> {
    const key = `${f}`;
    let p = this.meshCache.get(key);
    if (!p) {
      p = new Promise<MeshResult>((resolve) => {
        const handler = (e: MessageEvent<MeshResult>) => {
          if (e.data.f === f) {
            this.meshWorker.removeEventListener('message', handler);
            resolve(e.data);
          }
        };
        this.meshWorker.addEventListener('message', handler);
        const req: MeshRequest = { type: 'mesh', f };
        this.meshWorker.postMessage(req);
      });
      // keep only the most recent mesh: they are large and transferred
      this.meshCache.clear();
      this.meshCache.set(key, p);
    }
    return p;
  }

  private onSim(msg: FromSim): void {
    switch (msg.type) {
      case 'ready':
        S.simHelpers.value = msg.helpers;
        return;
      case 'bench':
        this.benchResolve?.(msg);
        this.benchResolve = null;
        return;
      case 'progress':
        S.progress.value = msg.fraction >= 1 ? null : { label: msg.label, fraction: msg.fraction };
        return;
      case 'world': {
        S.worldInfo.value = msg.info;
        S.events.value = [];
        S.selectedSpecies.value = -1;
        S.speciesRows.value = [];
        S.speciesDetail.value = null;
        S.tree.value = null;
        S.peoplesIndex.value = null;
        S.selectedEntity.value = null;
        S.entityDetail.value = null;
        S.mapLabels.value = [];
        S.moment.value = null;
        this.lastEra = null;
        this.alerts.reset();
        S.selectedCell.value = -1;
        S.cellInfo.value = null;
        this.globe.setWorld(msg.info);
        const key = `${msg.info.f}`;
        if (key !== this.meshKey) {
          this.meshKey = key;
          const t = performance.now();
          this.mesh(msg.info.f).then((m) => {
            S.meshMs.value = performance.now() - t;
            this.globe.setMesh(m);
            if (this.pendingFrame) {
              this.globe.setFrame(this.pendingFrame, 0);
              this.pendingFrame = null;
            }
          });
        }
        const code = msg.info.seedCode;
        if (location.hash.replace(/^#/, '') !== code) history.replaceState(history.state, '', `#${code}`);
        document.title = `${msg.info.name} · Worldgen`;
        return;
      }
      case 'frame': {
        const now = performance.now();
        const s = msg.frame.stats;
        S.frameStats.value = s;
        S.simYear.value = s.year;
        this.checkEra();
        if (!S.playing.value) S.displayYear.value = s.year;
        const speed = SPEEDS[S.speedIndex.value];
        const interval = this.lastFrameAt > 0 ? now - this.lastFrameAt : 0;
        const blend = S.playing.value && isFinite(speed) ? Math.min(900, Math.max(120, interval)) : 250;
        this.lastFrameAt = now;
        if (msg.frame.layers?.plates) S.plateInfo.value = msg.frame.layers.plates;
        if (this.meshReady()) this.globe.setFrame(msg.frame, blend);
        else this.pendingFrame = msg.frame;
        this.showLife(msg.frame);
        if (!this.firstFrameDone && this.meshReady()) {
          this.firstFrameDone = true;
          requestAnimationFrame(() => requestAnimationFrame(() => (S.bootMs.value = { ...S.bootMs.value, firstFrame: performance.now() - this.t0 })));
        }
        if (S.selectedCell.value >= 0 && now - this.inspectAt > 400) this.inspect(S.selectedCell.value);
        S.mapLabels.value = msg.frame.labels ?? [];
        if (S.selectedEntity.value && now - this.entityAt > 1200) {
          this.entityAt = now;
          this.requestEntity();
        }
        if (S.selectedSpecies.value > 0 && now - this.detailAt > 1200) {
          this.detailAt = now;
          this.requestSpeciesDetail();
        }
        return;
      }
      case 'status':
        // a status sent before the worker saw our latest play/pause would undo it
        if (msg.seq === this.playSeq) S.playing.value = msg.playing;
        S.achievedRate.value = msg.yearsPerSecond;
        this.statusAt = performance.now();
        this.statusClock = msg.clockYear;
        if (!msg.playing) S.displayYear.value = msg.year;
        return;
      case 'events': {
        S.events.value = [...S.events.value, ...msg.events];
        const name = S.worldInfo.value?.name ?? 'the world';
        // disasters glow where they struck; a loaded or fast-forwarded history marks only its last 10 Myr
        const latest = msg.events.length ? msg.events[msg.events.length - 1].year : 0;
        for (const e of msg.events) {
          const mk = DISASTER_MARK[e.type];
          if (mk && e.places.length > 0 && e.year >= latest - 10e6) this.globe.addMarker(e.places[0].cell, mk.color, mk.size(e));
          // a mass extinction darkens the whole screen for a moment
          if (e.type === 'mass_extinction' && e.year >= latest - 10e6) S.flash.value = { kind: 'extinction', at: performance.now() };
        }
        this.noteMoments(msg.events.filter((e) => e.year >= latest - 10e6));
        for (const e of this.alerts.take(msg.events, performance.now())) {
          this.narrator.narrateEvent(e, { worldName: name, nameOf: () => '' }).then((t) => S.toast(t, 6000));
        }
        return;
      }
      case 'species':
        S.speciesRows.value = msg.rows;
        return;
      case 'tree':
        S.tree.value = msg.tree;
        return;
      case 'speciesDetail':
        if (msg.detail && msg.detail.id === S.selectedSpecies.value) S.speciesDetail.value = msg.detail;
        return;
      case 'peoples':
        S.peoplesIndex.value = msg.index;
        return;
      case 'entity': {
        const sel = S.selectedEntity.value;
        if (msg.detail && sel && msg.detail.kind === sel.kind && msg.detail.id === sel.id) {
          S.entityDetail.value = msg.detail;
          if (this.flyOnEntity && msg.detail.focusCell >= 0) {
            this.flyOnEntity = false;
            this.flyTo?.(msg.detail.focusCell);
          }
        }
        return;
      }
      case 'saved':
      case 'cell':
      case 'fingerprint': {
        const r = this.waiting.get(msg.reqId);
        this.waiting.delete(msg.reqId);
        if (msg.type === 'cell') S.cellInfo.value = msg.info;
        r?.(msg);
        return;
      }
      case 'error':
        S.errorText.value = msg.message;
        console.error(msg.message);
        return;
    }
  }

  private pendingFrame: FramePayload | null = null;
  private hadBeacons = false;

  /** Followed species (beacons and migration trails) and where notable species just died. */
  private showLife(f: FramePayload): void {
    const b = f.beacons ?? [];
    if (b.length > 0 || this.hadBeacons) this.globe.setBeacons(b);
    this.hadBeacons = b.length > 0;
    S.beaconCount.value = b.length;
    for (const c of f.cues ?? []) {
      const dir = new Vector3(c.dir[0], c.dir[1], c.dir[2]);
      if (c.kind === 'sapient') this.globe.addMarkerAt(dir, 0xff4a3a, 0.09, 12000);
      else this.globe.addMarkerAt(dir, c.kind === 'animal' ? 0xb48cff : 0x8fa6c8, 0.035, 7000);
    }
    if ((f.cues ?? []).some((c) => c.kind === 'sapient')) S.flash.value = { kind: 'sapientLost', at: performance.now() };
  }
  private benchResolve: ((m: { cpuScore: number; ms: number }) => void) | null = null;
  private meshReady(): boolean {
    return this.globe.meshKey !== '' && this.globe.meshKey === this.meshKey;
  }

  /** Smoothly advances the displayed year between sim status messages. */
  private seasonAmt = 0;
  /**
   * Seasons on the globe (§5): the moment of the year the clock shows, faded to the annual mean
   * above 2 simulated years per second (deep time runs at 100 kyr/s and more); or, with "Animate
   * seasons", a typical year cycling every 12 s.
   */
  private tickSeason(dt: number): void {
    const tilt = S.worldInfo.value?.tiltDeg ?? 23.4;
    let phase: number, target: number;
    if (S.seasonCycle.value) {
      phase = S.reducedMotion.value ? 0.55 : (performance.now() / 12000) % 1;
      target = 1;
      if (!S.reducedMotion.value) this.globe.kick();
    } else {
      const y = S.displayYear.value;
      phase = y - Math.floor(y);
      const rate = S.playing.value ? Math.max(S.achievedRate.value, SPEEDS[S.speedIndex.value] === Infinity ? 1e9 : SPEEDS[S.speedIndex.value]) : 0;
      target = rate <= 2 ? 1 : rate >= 4 ? 0 : 1 - (rate - 2) / 2;
    }
    // ease toward the target so pressing play fades the season out instead of popping
    this.seasonAmt += (target - this.seasonAmt) * Math.min(1, dt * 3);
    if (Math.abs(target - this.seasonAmt) < 0.002) this.seasonAmt = target;
    else this.globe.kick();
    this.globe.setSeason(phase, this.seasonAmt, tilt);
    const label = this.seasonAmt < 0.5 ? 'Annual mean' : seasonName(phase);
    if (label !== S.seasonLabel.value) S.seasonLabel.value = label;
  }

  private tickDisplayYear(): void {
    if (!S.playing.value) return;
    const speed = SPEEDS[S.speedIndex.value];
    const rate = isFinite(speed) ? Math.min(speed, Math.max(S.achievedRate.value, speed * 0.25)) : S.achievedRate.value;
    const est = this.statusClock + (rate * (performance.now() - this.statusAt)) / 1000;
    const shown = Math.max(S.simYear.value, Math.min(est, S.simYear.value + 5e6));
    if (Math.abs(shown - S.displayYear.value) > 1) S.displayYear.value = shown;
  }

  newWorld(settings: WorldSettings): void {
    S.playing.value = false;
    if (S.speedIndex.value < minSpeedIndex('deep')) S.speedIndex.value = DEFAULT_SPEED_INDEX;
    this.currentWorldId = null;
    this.currentCreatedAt = undefined;
    this.post({ type: 'newWorld', settings });
    this.post({ type: 'setSpeed', yearsPerSecond: SPEEDS[S.speedIndex.value] });
    if (!S.reducedMotion.value) this.play();
  }

  private playSeq = 0;
  play(): void {
    this.post({ type: 'play', seq: ++this.playSeq });
    S.playing.value = true;
  }

  pause(): void {
    this.post({ type: 'pause', seq: ++this.playSeq });
    S.playing.value = false;
  }

  togglePlay(): void {
    if (S.playing.value) this.pause();
    else this.play();
  }

  step(): void {
    this.pause();
    this.post({ type: 'step' });
  }

  /** Sets the clock's speed, never past the era's cap (clock.ts). A person's choice ends a moment. */
  setSpeed(i: number, byMoment = false): void {
    const era = this.era();
    S.speedIndex.value = Math.max(minSpeedIndex(era), Math.min(SPEEDS.length - 1, maxSpeedIndex(era), i));
    if (!byMoment && S.moment.value) S.moment.value = null;
    this.post({ type: 'setSpeed', yearsPerSecond: SPEEDS[S.speedIndex.value] });
  }

  /** The clock lingers on a historic moment, then goes back to the speed that was chosen. */
  private noteMoments(events: WorldEvent[]): void {
    if (!S.autoSlow.value || !S.playing.value) return;
    const e = [...events].reverse().find(isMoment);
    if (!e) return;
    const r = slowFor(S.speedIndex.value, S.playing.value, performance.now(), momentLabel(e), S.moment.value, momentIndex(this.era()));
    if (!r) return;
    S.moment.value = r.moment;
    if (r.index !== S.speedIndex.value) this.setSpeed(r.index, true);
  }

  /** Ends a moment: back to the chosen speed (now, or when its time is up). */
  endMoment(now = false): void {
    const m = S.moment.value;
    if (!m || (!now && performance.now() < m.until)) return;
    S.moment.value = null;
    this.setSpeed(m.resume, true);
  }

  /** The clock's era, from the latest frame. */
  era(): Era {
    const st = S.frameStats.value;
    return eraOf(st?.life, st?.peoples);
  }

  private lastEra: Era | null = null;
  /** On the first mind the clock's ladder shortens, and on the first people it counts years; say why once. */
  private checkEra(): void {
    const era = this.era();
    const prev = this.lastEra;
    this.lastEra = era;
    if (prev === null || prev === era) {
      // a world just loaded or made: keep the speed inside the era's ladder without a word
      if (prev === null) {
        let i = S.speedIndex.value;
        if (era === 'historic' && i > maxSpeedIndex(era)) i = HISTORIC_START_INDEX;
        if (era !== 'historic' && i < minSpeedIndex(era)) i = DEFAULT_SPEED_INDEX;
        this.setSpeed(i, true);
      }
      return;
    }
    if (era === 'sapient') {
      const cap = maxSpeedIndex(era);
      if (S.speedIndex.value > cap) this.setSpeed(cap, true);
      if (S.moment.value && S.moment.value.resume > cap) S.moment.value = { ...S.moment.value, resume: cap };
      S.toast(`A mind has appeared. The clock now runs at most ${SPEED_LABELS[cap]}, so a people's history does not flash by in one frame.`, 9000);
    } else if (era === 'historic') {
      this.setSpeed(HISTORIC_START_INDEX, true);
      if (S.moment.value) S.moment.value = { ...S.moment.value, resume: HISTORIC_START_INDEX };
      S.toast(`The first people. History now runs a year at a time: ${SPEED_LABELS[minSpeedIndex(era)]} to ${SPEED_LABELS[maxSpeedIndex(era)]}.`, 9000);
    } else {
      this.setSpeed(S.speedIndex.value, true);
    }
  }

  /** Asks the worker for the species list (arrives in S.speciesRows). */
  requestSpecies(): void {
    this.post({ type: 'species', reqId: this.reqId++ });
  }

  /** Asks for the whole tree of life (arrives in S.tree). */
  requestTree(): void {
    this.post({ type: 'tree', reqId: this.reqId++ });
  }

  /** Asks for the selected species' record (arrives in S.speciesDetail). */
  requestSpeciesDetail(): void {
    if (S.selectedSpecies.value > 0) this.post({ type: 'speciesDetail', reqId: this.reqId++, id: S.selectedSpecies.value });
  }

  /**
   * Selects a species: its range and outline layers come on, its record loads, and with `fly` the
   * view moves to its densest region once the record arrives.
   */
  selectSpecies(id: number, fly = true): void {
    S.selectedSpecies.value = id;
    S.speciesDetail.value = null;
    if (id <= 0) return;
    let L = S.layers.value;
    for (const o of ['speciesRange', 'speciesEdge']) if (!L.overlays.some((x) => x.id === o)) L = toggleOverlay(L, o);
    if (L !== S.layers.value) S.layers.value = L;
    this.flyOnDetail = fly;
    this.requestSpeciesDetail();
  }
  /** Fly to the next species record that arrives (set by selectSpecies). */
  flyOnDetail = false;

  /** Asks for the Peoples browser's lists (arrive in S.peoplesIndex). */
  requestPeoples(): void {
    this.post({ type: 'peoples', reqId: this.reqId++ });
  }
  /** Selects a state, people, language, faith, settlement, war or plague; its record loads, and with `fly` the view goes there. */
  selectEntity(kind: PeopleKind, id: number, fly = true): void {
    const cur = S.selectedEntity.value;
    if (!cur || cur.kind !== kind || cur.id !== id) S.entityDetail.value = null;
    S.selectedEntity.value = { kind, id };
    this.flyOnEntity = fly;
    this.requestEntity();
  }
  requestEntity(): void {
    const sel = S.selectedEntity.value;
    if (sel) this.post({ type: 'entity', reqId: this.reqId++, kind: sel.kind, id: sel.id });
  }
  private flyOnEntity = false;
  private entityAt = 0;
  /** Set by the UI: flies the view to a cell. */
  flyTo: ((cell: number) => void) | null = null;
  private detailAt = 0;

  private inspectAt = 0;
  inspect(cell: number): void {
    this.inspectAt = performance.now();
    S.selectedCell.value = cell;
    this.post({ type: 'inspect', reqId: this.reqId++, cell });
  }

  async fingerprint(): Promise<{ year: number; fingerprint: string }> {
    const reqId = this.reqId++;
    const p = new Promise<FromSim>((r) => this.waiting.set(reqId, r));
    this.post({ type: 'fingerprint', reqId });
    const m = (await p) as Extract<FromSim, { type: 'fingerprint' }>;
    return { year: m.year, fingerprint: m.fingerprint };
  }

  /**
   * Pauses, advances the simulation to `year` (whole ticks, exactly as a headless run would)
   * and returns the fingerprint there. Used by the end-to-end determinism checks.
   */
  async advanceTo(year: number): Promise<{ year: number; fingerprint: string }> {
    this.pause();
    this.post({ type: 'advanceTo', year });
    return this.fingerprint();
  }

  async exportBytes(): Promise<Extract<FromSim, { type: 'saved' }>> {
    const reqId = this.reqId++;
    const p = new Promise<FromSim>((r) => this.waiting.set(reqId, r));
    this.post({ type: 'save', reqId });
    return (await p) as Extract<FromSim, { type: 'saved' }>;
  }

  /** Saves the current world to IndexedDB. */
  async save(): Promise<WorldRecord | null> {
    const info = S.worldInfo.value;
    if (!info) return null;
    const m = await this.exportBytes();
    const id = this.currentWorldId ?? newWorldId(info.seedCode);
    try {
      const rec = await saveWorld(
        { id, name: info.name, seedCode: m.seedCode, settings: info.settings, year: m.year, era: S.frameStats.value?.era ?? '', fingerprint: m.fingerprint, formatVersion: FORMAT_VERSION, createdAt: this.currentCreatedAt },
        m.bytes,
      );
      this.currentWorldId = id;
      this.currentCreatedAt = rec.createdAt;
      S.toast(`Saved ${info.name} at ${(m.year / 1e6).toFixed(0)} Myr.`);
      return rec;
    } catch (err) {
      S.toast(`Could not save: ${(err as Error).message}`);
      return null;
    }
  }

  async loadSaved(rec: WorldRecord): Promise<void> {
    const snap = await loadSnapshot(rec.id);
    if (!snap) {
      S.toast('That save has no snapshot.');
      return;
    }
    this.loadBytes(snap.bytes);
    this.currentWorldId = rec.id;
    this.currentCreatedAt = rec.createdAt;
  }

  loadBytes(bytes: ArrayBuffer): void {
    S.playing.value = false;
    this.post({ type: 'load', bytes }, [bytes]);
  }

  async setOverrides(o: Overrides): Promise<void> {
    S.overrides.value = o;
    await setPref('overrides', o);
    const p = S.probe.value;
    if (!p) return;
    const cfg = effectiveConfig(p, o);
    const prev = S.tier.value;
    S.tier.value = cfg;
    this.globe.setMaxDpr(cfg.maxDpr);
    this.globe.setTier(cfg);
    if (!prev || prev.helpers !== cfg.helpers) this.startHelpers(cfg.helpers);
  }

  shareCode(): string {
    const info = S.worldInfo.value;
    return info ? worldCode(info.settings) : '';
  }

  defaultSize(): string {
    return S.tier.value?.worldSize ?? 'M';
  }

  sizeFreq(): number {
    return SIZE_FREQ[(S.tier.value?.worldSize ?? 'M') as keyof typeof SIZE_FREQ];
  }
}

function parseCode(code: string): WorldSettings {
  return parseWorldCode(code);
}

export const controller = new Controller();
