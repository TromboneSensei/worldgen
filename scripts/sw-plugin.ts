// Vite plugin: emits sw.js with a precache list of every built file (DESIGN.md §1).
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';

const TEMPLATE = `// Generated at build time. Offline cache for Worldgen.
const CACHE = 'worldgen-__VERSION__';
const FILES = __FILES__;
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('worldgen-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // the app shell is cached under './' (the scope root); any navigation falls back to it offline
    e.respondWith(fetch(req).catch(() => caches.match('./', { ignoreVary: true }).then((hit) => hit || Response.error())));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true, ignoreVary: true }).then((hit) => hit || fetch(req)));
});
`;

function listFiles(dir: string, root = dir): string[] {
  let out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out = out.concat(listFiles(p, root));
    else out.push(relative(root, p).split('\\\\').join('/'));
  }
  return out;
}

export function swPrecachePlugin(): Plugin {
  return {
    name: 'worldgen-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      let pub: string[] = [];
      try {
        pub = listFiles('public');
      } catch {
        pub = [];
      }
      const files = ['./', ...[...built, ...pub].filter((f) => f !== 'sw.js').map((f) => './' + f)];
      let h = 2166136261;
      for (const f of files) for (let i = 0; i < f.length; i++) h = Math.imul(h ^ f.charCodeAt(i), 16777619);
      const version = (h >>> 0).toString(36);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: TEMPLATE.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files)) });
    },
  };
}
