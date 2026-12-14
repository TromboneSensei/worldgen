import { render } from 'preact';
import { controller } from './app/controller.ts';
import * as S from './app/store.ts';
import { listWorlds } from './app/storage.ts';
import { App } from './ui/App.tsx';
import './ui/styles.css';

const canvas = document.getElementById('globe') as HTMLCanvasElement;
render(<App />, document.getElementById('app') as HTMLElement);
controller.boot(canvas).catch((err) => {
  console.error(err);
  const el = document.createElement('div');
  el.className = 'fatal';
  el.textContent = `Worldgen could not start: ${String(err?.message ?? err)}`;
  document.body.appendChild(el);
});

// Offline support: only where a service worker is allowed (not file://, not sandboxed frames).
const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
if ('serviceWorker' in navigator && secure && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* the app works without it */
    });
  });
}

// expose for end-to-end tests and debugging
(window as unknown as { worldgen: unknown; worldgenState: unknown }).worldgen = controller;
(window as unknown as { worldgenState: unknown }).worldgenState = S;
(window as unknown as { worldgenStorage: unknown }).worldgenStorage = { listWorlds };
