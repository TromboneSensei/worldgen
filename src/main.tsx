import { render } from 'preact';
import { controller } from './app/controller.ts';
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
if ('serviceWorker' in navigator && location.protocol === 'https:' && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* the app works without it */
    });
  });
}

// expose for end-to-end tests and debugging
(window as unknown as { worldgen: unknown }).worldgen = controller;
