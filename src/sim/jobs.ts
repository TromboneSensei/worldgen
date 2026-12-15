// Pure jobs and executors (DESIGN.md §3.0 "Lag-1 jobs").
// A job is a pure function of its input. The simulation submits a job at tick k
// and consumes the result at tick k+1, so running it inline or on a helper worker
// gives identical results.

import { computeBiomes, computeClimate, type ClimateParams } from './climate.ts';
import { getGrid } from './grid.ts';
import { computeHydrology } from './hydrology.ts';

export interface ClimateHydroInput {
  kind: 'climateHydro';
  f: number; // grid frequency
  elev: Float32Array;
  orogeny: Float32Array;
  seaLevel: number;
  oceansExist: boolean;
  surfaceTempK: number;
  /** Land plant cover per cell from the life system (null before land plants). */
  cover: Float32Array | null;
  /** Any life exists (reefs). */
  lifeExists: boolean;
  radiusKm: number;
  params: ClimateParams;
}

export interface ClimateHydroOutput {
  kind: 'climateHydro';
  tempMean: Float32Array;
  tempAmp: Float32Array;
  precip: Float32Array;
  windE: Float32Array;
  windN: Float32Array;
  cloud: Float32Array;
  ice: Float32Array;
  /** Hargreaves potential evapotranspiration (mm/yr) and growing degree-days above 5 °C (display only). */
  pet: Float32Array;
  gdd5: Float32Array;
  biome: Uint8Array;
  flowTo: Int32Array;
  discharge: Float32Array;
  lake: Float32Array;
}

export type JobInput = ClimateHydroInput;
export type JobOutput = ClimateHydroOutput;

export function runJob(input: JobInput): JobOutput {
  switch (input.kind) {
    case 'climateHydro': {
      const g = getGrid(input.f);
      const cl = computeClimate(g, {
        elev: input.elev,
        seaLevel: input.seaLevel,
        oceansExist: input.oceansExist,
        surfaceTempK: input.surfaceTempK,
        orogeny: input.orogeny,
        cover: input.cover,
        params: input.params,
      });
      const hy = computeHydrology(g, {
        elev: input.elev,
        seaLevel: input.seaLevel,
        oceansExist: input.oceansExist,
        precip: cl.precip,
        pet: cl.pet,
        radiusKm: input.radiusKm,
        cover: input.cover,
      });
      const biome = computeBiomes(g, {
        elev: input.elev,
        seaLevel: input.seaLevel,
        oceansExist: input.oceansExist,
        surfaceTempK: input.surfaceTempK,
        cover: input.cover,
        lifeExists: input.lifeExists,
        orogeny: input.orogeny,
        tempMean: cl.tempMean,
        tempAmp: cl.tempAmp,
        precip: cl.precip,
        pet: cl.pet,
        gdd5: cl.gdd5,
        ice: cl.ice,
        lake: hy.lake,
        discharge: hy.discharge,
        flowTo: hy.flowTo,
        cellKm: g.spacing * input.radiusKm,
      });
      return {
        kind: 'climateHydro',
        tempMean: cl.tempMean,
        tempAmp: cl.tempAmp,
        precip: cl.precip,
        windE: cl.windE,
        windN: cl.windN,
        cloud: cl.cloud,
        ice: cl.ice,
        pet: cl.pet,
        gdd5: cl.gdd5,
        biome,
        flowTo: hy.flowTo,
        discharge: hy.discharge,
        lake: hy.lake,
      };
    }
  }
}

/** ArrayBuffers inside a job input/output, for zero-copy transfer. */
export function transferables(obj: object): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  for (const v of Object.values(obj)) {
    if (ArrayBuffer.isView(v) && v.buffer instanceof ArrayBuffer && !out.includes(v.buffer)) out.push(v.buffer);
  }
  return out;
}

export interface JobExecutor {
  /** Number of helper workers (0 = inline). Results never depend on it. */
  readonly helpers: number;
  submit(input: JobInput): Promise<JobOutput>;
  dispose(): void;
}

/** Runs jobs immediately on the calling thread. */
export class InlineExecutor implements JobExecutor {
  readonly helpers = 0;
  submit(input: JobInput): Promise<JobOutput> {
    return Promise.resolve(runJob(input));
  }
  dispose(): void {}
}

/** Minimal port abstraction shared by Web Workers, MessagePorts and Node worker_threads. */
export interface JobPort {
  postMessage(msg: unknown, transfer?: ArrayBuffer[]): void;
  onMessage(handler: (msg: unknown) => void): void;
  terminate?(): void;
}

interface JobRequestMsg {
  id: number;
  input: JobInput;
}
interface JobResultMsg {
  id: number;
  output?: JobOutput;
  error?: string;
}

/** Round-robin pool of helper ports. Job ids keep replies matched to requests. */
export class PoolExecutor implements JobExecutor {
  readonly helpers: number;
  private nextId = 1;
  private turn = 0;
  private waiting = new Map<number, { resolve: (o: JobOutput) => void; reject: (e: Error) => void }>();

  private ports: JobPort[];

  constructor(ports: JobPort[]) {
    this.ports = ports;
    this.helpers = ports.length;
    for (const p of ports) {
      p.onMessage((raw) => {
        const msg = raw as JobResultMsg;
        const w = this.waiting.get(msg.id);
        if (!w) return;
        this.waiting.delete(msg.id);
        if (msg.error || !msg.output) w.reject(new Error(msg.error ?? 'job failed'));
        else w.resolve(msg.output);
      });
    }
  }

  submit(input: JobInput): Promise<JobOutput> {
    if (this.ports.length === 0) return Promise.resolve(runJob(input));
    const id = this.nextId++;
    const port = this.ports[this.turn++ % this.ports.length];
    return new Promise<JobOutput>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      const msg: JobRequestMsg = { id, input };
      port.postMessage(msg, transferables(input));
    });
  }

  dispose(): void {
    for (const p of this.ports) p.terminate?.();
    this.ports = [];
  }
}

/** Helper-side handler: answers job requests on a port. */
export function serveJobs(port: JobPort): void {
  port.onMessage((raw) => {
    const msg = raw as JobRequestMsg;
    try {
      const output = runJob(msg.input);
      const reply: JobResultMsg = { id: msg.id, output };
      port.postMessage(reply, transferables(output));
    } catch (err) {
      const reply: JobResultMsg = { id: msg.id, error: String(err) };
      port.postMessage(reply);
    }
  });
}
