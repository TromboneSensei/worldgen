import { Worker } from 'node:worker_threads';
import { InlineExecutor, PoolExecutor, type JobExecutor } from '../../../src/sim/jobs.ts';

/** 0 = inline; n > 0 = n real worker threads. */
export function makeExecutor(helpers: number): JobExecutor {
  if (helpers === 0) return new InlineExecutor();
  const ports = [];
  for (let i = 0; i < helpers; i++) {
    const w = new Worker(new URL('./jobWorker.ts', import.meta.url));
    ports.push({
      postMessage: (m: unknown, t?: ArrayBuffer[]) => w.postMessage(m, t ?? []),
      onMessage: (h: (m: unknown) => void) => w.on('message', h),
      terminate: () => void w.terminate(),
    });
  }
  return new PoolExecutor(ports);
}
