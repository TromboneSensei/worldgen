/// <reference lib="webworker" />
// A climate/hydrology job helper. The main thread creates it and hands it one end of a
// MessageChannel; the sim worker holds the other end (no nested workers needed).
import { serveJobs } from '../sim/jobs.ts';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
ctx.onmessage = (e: MessageEvent<{ type: 'port'; port: MessagePort }>) => {
  if (e.data?.type !== 'port') return;
  const port = e.data.port;
  serveJobs({
    postMessage: (msg, transfer) => port.postMessage(msg, transfer ?? []),
    onMessage: (h) => {
      port.onmessage = (ev) => h(ev.data);
      port.start();
    },
  });
};
