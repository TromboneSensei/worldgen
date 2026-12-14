// Node worker_threads helper that serves simulation jobs (multi-worker determinism tests).
import { parentPort } from 'node:worker_threads';
import { serveJobs } from '../../../src/sim/jobs.ts';

const port = parentPort;
if (!port) throw new Error('must run as a worker');
serveJobs({
  postMessage: (m, t) => port.postMessage(m, t ?? []),
  onMessage: (h) => port.on('message', h),
});
