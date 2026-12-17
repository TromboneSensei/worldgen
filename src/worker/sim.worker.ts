/// <reference lib="webworker" />
// The simulation driver (DESIGN.md §3.0). Owns the Simulation, paces it against the
// wall clock and streams frames to the main thread. Clock reads here only decide WHEN
// ticks run, never what they compute.

import type { WorldEvent } from '../sim/events.ts';
import { InlineExecutor, PoolExecutor, type JobExecutor, type JobPort } from '../sim/jobs.ts';
import { deserializeWorld, serializeWorld } from '../sim/serialize.ts';
import { worldCode, type WorldSettings } from '../sim/settings.ts';
import { START_LIFE_MAX, START_PEOPLE_MAX, START_YEAR, Simulation } from '../sim/simulation.ts';
import { geoDt } from '../sim/world.ts';
import { cpuScore, runCpuKernel } from './bench.ts';
import { buildFrame, cellInfo, frameTransferables } from './frame.ts';
import { LayerBuilder, layerTransferables } from './layerdata.ts';
import { speciesDetail, speciesRows, speciesTree } from './lifeinfo.ts';
import { LifeWatch } from './lifeview.ts';
import { mapLabels } from './peopleview.ts';
import { entityDetail, peoplesIndex } from './peoplesinfo.ts';
import type { FromSim, LayerRequest, ToSim, WorldInfo } from './protocol.ts';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let exec: JobExecutor = new InlineExecutor();
let sim: Simulation | null = null;
let playing = false;
let playSeq = 0;
let speed = 2e7; // years per second
let clockYear = 0;
let lastClock = 0;
let generation = 0; // bumps on newWorld / load, aborting long operations
let sentEvents = 0;
let dirty = false;
let lastFrameAt = -1e9;
let lastStatusAt = -1e9;
let tickMsAvg = 0;
const rateSamples: { wall: number; year: number }[] = [];
const queue: (() => Promise<void>)[] = [];
const layerBuilder = new LayerBuilder();
const lifeWatch = new LifeWatch();
let layerReq: LayerRequest = { fills: [], lines: [], glyphs: [], flows: [] };
let layersForce = true;
const wantsLayers = (r: LayerRequest): boolean => r.fills.length + r.lines.length + r.glyphs.length + r.flows.length > 0;
let wake: (() => void) | null = null;

function post(msg: FromSim, transfer: Transferable[] = []): void {
  ctx.postMessage(msg, transfer);
}

function wakeLoop(): void {
  const w = wake;
  wake = null;
  w?.();
}

function enqueue(job: () => Promise<void>): void {
  queue.push(job);
  wakeLoop();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const id = setTimeout(() => {
      wake = null;
      resolve();
    }, ms);
    wake = () => {
      clearTimeout(id);
      resolve();
    };
  });
}

/** Yields to the event loop without the setTimeout nesting clamp. */
const yieldChannel = new MessageChannel();
const yieldWaiters: (() => void)[] = [];
yieldChannel.port1.onmessage = () => yieldWaiters.shift()?.();
function yieldNow(): Promise<void> {
  return new Promise((r) => {
    yieldWaiters.push(r);
    yieldChannel.port2.postMessage(0);
  });
}

function portAdapter(port: MessagePort): JobPort {
  return {
    postMessage: (msg, transfer) => port.postMessage(msg, transfer ?? []),
    onMessage: (h) => {
      port.onmessage = (e) => h(e.data);
      port.start();
    },
    terminate: () => port.close(),
  };
}

function worldInfo(s: Simulation): WorldInfo {
  const w = s.world;
  return {
    name: w.name,
    seedCode: worldCode(w.settings),
    settings: w.settings,
    f: w.grid.f,
    N: w.grid.N,
    T: w.grid.T,
    radiusKm: w.params.radiusKm,
    gravity: w.params.gravity,
    tiltDeg: w.params.tiltDeg,
    dayHours: w.params.dayHours,
    suns: w.settings.suns,
    moons: w.settings.moons,
    magic: w.settings.magic,
  };
}

function achievedRate(now: number): number {
  if (!sim) return 0;
  rateSamples.push({ wall: now, year: sim.world.t });
  while (rateSamples.length > 2 && now - rateSamples[0].wall > 1500) rateSamples.shift();
  const a = rateSamples[0];
  const dt = (now - a.wall) / 1000;
  return dt > 0.2 ? (sim.world.t - a.year) / dt : 0;
}

function sendFrame(now: number): void {
  if (!sim) return;
  const frame = buildFrame(sim.world, { tickMs: tickMsAvg, yearsPerSecond: achievedRate(now) });
  const transfer = frameTransferables(frame);
  if (sim.world.life) {
    const v = lifeWatch.update(sim.world, layerReq.follow ?? layerReq.species ?? -1);
    frame.beacons = v.beacons;
    frame.cues = v.cues;
  }
  if (sim.world.peoples && layerReq.labels?.includes('polityLabels')) frame.labels = mapLabels(sim.world);
  if (wantsLayers(layerReq)) {
    frame.layers = layerBuilder.build(sim.world, layerReq, now, layersForce);
    layersForce = false;
    transfer.push(...layerTransferables(frame.layers));
  }
  post({ type: 'frame', frame }, transfer);
  dirty = false;
  lastFrameAt = now;
  flushEvents();
}

function flushEvents(): void {
  if (!sim) return;
  const ev = sim.world.events;
  if (ev.length > sentEvents) {
    const batch: WorldEvent[] = ev.slice(sentEvents);
    sentEvents = ev.length;
    post({ type: 'events', events: batch });
  }
}

function sendStatus(now: number, busy = false): void {
  if (!sim) return;
  post({
    type: 'status',
    year: sim.world.t,
    clockYear: playing ? Math.max(clockYear, sim.world.t) : sim.world.t,
    playing,
    yearsPerSecond: achievedRate(now),
    busy,
    seq: playSeq,
  });
  lastStatusAt = now;
}

async function timedTick(s: Simulation): Promise<void> {
  const t0 = performance.now();
  await s.tick();
  const ms = performance.now() - t0;
  tickMsAvg = tickMsAvg === 0 ? ms : tickMsAvg * 0.85 + ms * 0.15;
  dirty = true;
}

/** Runs ticks up to `year` (or until `done`), reporting progress and frames; aborts on a new world. */
async function fastForward(s: Simulation, year: number, label: string, done?: () => boolean): Promise<boolean> {
  const gen = generation;
  const start = s.world.t;
  let lastProgress = 0;
  while (s.nextTickYear() <= year && !(done && done())) {
    await timedTick(s);
    await yieldNow();
    if (gen !== generation) return false;
    const now = performance.now();
    if (now - lastProgress > 120) {
      post({ type: 'progress', label, fraction: (s.world.t - start) / Math.max(1, year - start) });
      lastProgress = now;
    }
    if (now - lastFrameAt > 400) sendFrame(now);
  }
  post({ type: 'progress', label, fraction: 1 });
  return true;
}

async function newWorld(settings: WorldSettings): Promise<void> {
  generation++;
  const gen = generation;
  post({ type: 'progress', label: 'Forming planet', fraction: 0 });
  const s = await Simulation.create(settings, exec);
  if (gen !== generation) return;
  sim = s;
  sentEvents = 0;
  rateSamples.length = 0;
  tickMsAvg = 0;
  post({ type: 'world', info: worldInfo(s) });
  sendFrame(performance.now());
  const target = settings.start === 'life' ? START_LIFE_MAX : settings.start === 'people' ? START_PEOPLE_MAX : START_YEAR[settings.start];
  if (target > 0) {
    const label = settings.start === 'life' ? 'Fast-forwarding to first life' : 'Fast-forwarding to first people';
    // 'First life' runs until the first life appears (DESIGN.md §3.6 "Origin"); 'First people' until
    // the first people do (§3.7: a species is raised to sapience from 2.5 Gyr if none has evolved)
    const done = settings.start === 'life' ? () => s.world.life !== null : settings.start === 'people' ? () => s.world.peoples !== null : undefined;
    const ok = await fastForward(s, target, label, done);
    if (!ok) return;
    sendFrame(performance.now());
  } else {
    post({ type: 'progress', label: 'Forming planet', fraction: 1 });
  }
  clockYear = s.world.t;
  lastClock = performance.now();
  sendStatus(lastClock);
}

async function playStep(s: Simulation): Promise<void> {
  const now = performance.now();
  const dtReal = Math.min(0.1, Math.max(0, (now - lastClock) / 1000));
  lastClock = now;
  if (speed === Infinity) {
    await timedTick(s);
    clockYear = s.world.t;
  } else {
    clockYear += speed * dtReal;
    const dt = geoDt(s.world);
    if (s.nextTickYear() <= clockYear) {
      await timedTick(s);
      // Can't keep up: drop the backlog instead of spiralling.
      if (clockYear > s.world.t + 2 * dt) clockYear = s.world.t + dt;
    } else {
      const waitMs = ((s.nextTickYear() - clockYear) / speed) * 1000;
      await sleep(Math.max(1, Math.min(50, waitMs)));
    }
  }
  const t = performance.now();
  if (dirty && t - lastFrameAt >= 80) sendFrame(t);
  if (t - lastStatusAt >= 100) sendStatus(t);
}

async function handle(msg: ToSim): Promise<void> {
  switch (msg.type) {
    case 'init': {
      exec.dispose();
      exec = msg.helpers.length > 0 ? new PoolExecutor(msg.helpers.map(portAdapter)) : new InlineExecutor();
      post({ type: 'ready', helpers: exec.helpers });
      return;
    }
    case 'bench':
      enqueue(async () => {
        let best = Infinity;
        for (let i = 0; i < 2; i++) {
          const t0 = performance.now();
          runCpuKernel();
          best = Math.min(best, performance.now() - t0);
        }
        post({ type: 'bench', cpuScore: cpuScore(best), ms: best });
      });
      return;
    case 'newWorld':
      generation++; // abort any fast-forward immediately
      queue.length = 0;
      enqueue(() => newWorld(msg.settings));
      return;
    case 'play':
      // may arrive before a queued newWorld finishes; the loop starts once a world exists
      playing = true;
      if (msg.seq !== undefined) playSeq = msg.seq;
      lastClock = performance.now();
      if (sim) {
        clockYear = sim.world.t;
        sendStatus(lastClock);
      }
      wakeLoop();
      return;
    case 'pause':
      playing = false;
      if (msg.seq !== undefined) playSeq = msg.seq;
      enqueue(async () => {
        const now = performance.now();
        if (dirty) sendFrame(now);
        sendStatus(now);
      });
      return;
    case 'setSpeed':
      speed = msg.yearsPerSecond;
      if (sim) clockYear = Math.min(clockYear, sim.nextTickYear());
      wakeLoop();
      return;
    case 'step':
      enqueue(async () => {
        if (!sim) return;
        await timedTick(sim);
        clockYear = sim.world.t;
        const now = performance.now();
        sendFrame(now);
        sendStatus(now);
      });
      return;
    case 'layers':
      // the overlays on screen changed: remember them and send a frame that carries their data
      enqueue(async () => {
        layerReq = msg.request;
        layersForce = true;
        if (sim) sendFrame(performance.now());
      });
      return;
    case 'advanceTo':
      enqueue(async () => {
        if (!sim) return;
        const wasPlaying = playing;
        playing = false;
        await fastForward(sim, msg.year, 'Advancing');
        clockYear = sim.world.t;
        playing = wasPlaying;
        lastClock = performance.now();
        sendFrame(lastClock);
        sendStatus(lastClock);
      });
      return;
    case 'save':
      enqueue(async () => {
        if (!sim) return;
        await sim.settle();
        const bytes = serializeWorld(sim.world);
        post({ type: 'saved', reqId: msg.reqId, bytes, year: sim.world.t, fingerprint: sim.fingerprint(), name: sim.world.name, seedCode: worldCode(sim.world.settings) }, [bytes]);
      });
      return;
    case 'load':
      generation++;
      queue.length = 0;
      enqueue(async () => {
        playing = false;
        const w = deserializeWorld(msg.bytes);
        sim = Simulation.fromWorld(w, exec);
        // a loaded world brings its history: the event log shows it from the start
        sentEvents = 0;
        rateSamples.length = 0;
        clockYear = w.t;
        post({ type: 'world', info: worldInfo(sim) });
        const now = performance.now();
        sendFrame(now);
        sendStatus(now);
      });
      return;
    case 'inspect':
      enqueue(async () => {
        if (!sim || msg.cell < 0 || msg.cell >= sim.world.grid.N) return;
        post({ type: 'cell', reqId: msg.reqId, info: cellInfo(sim.world, msg.cell, layerBuilder, layerReq.species ?? -1) });
      });
      return;
    case 'species':
      enqueue(async () => {
        if (!sim) return;
        post({ type: 'species', reqId: msg.reqId, year: sim.world.t, rows: speciesRows(sim.world) });
      });
      return;
    case 'tree':
      enqueue(async () => {
        if (!sim) return;
        const tree = speciesTree(sim.world);
        post({ type: 'tree', reqId: msg.reqId, tree }, tree ? [tree.parent.buffer, tree.born.buffer, tree.died.buffer, tree.kingdom.buffer, tree.end.buffer, tree.sapient.buffer, tree.peak.buffer] : []);
      });
      return;
    case 'speciesDetail':
      enqueue(async () => {
        if (!sim) return;
        post({ type: 'speciesDetail', reqId: msg.reqId, detail: speciesDetail(sim.world, msg.id) });
      });
      return;
    case 'peoples':
      enqueue(async () => {
        if (!sim) return;
        post({ type: 'peoples', reqId: msg.reqId, index: peoplesIndex(sim.world) });
      });
      return;
    case 'entity':
      enqueue(async () => {
        if (!sim) return;
        post({ type: 'entity', reqId: msg.reqId, detail: entityDetail(sim.world, msg.kind, msg.id) });
      });
      return;
    case 'fingerprint':
      enqueue(async () => {
        if (!sim) return;
        post({ type: 'fingerprint', reqId: msg.reqId, year: sim.world.t, fingerprint: sim.fingerprint() });
      });
      return;
  }
}

ctx.onmessage = (e: MessageEvent<ToSim>) => {
  handle(e.data).catch((err) => post({ type: 'error', message: String(err?.stack ?? err) }));
};

async function loop(): Promise<void> {
  for (;;) {
    try {
      const job = queue.shift();
      if (job) {
        await job();
        continue;
      }
      if (sim && playing) {
        await playStep(sim);
        await yieldNow();
        continue;
      }
      await new Promise<void>((r) => (wake = r));
    } catch (err) {
      playing = false;
      post({ type: 'error', message: String((err as Error)?.stack ?? err) });
    }
  }
}

loop();
