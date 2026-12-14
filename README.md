# Worldgen

Press **New World** and watch a planet's whole life on a 3D globe: a magma ocean cools, plates drift, continents collide, rain falls, rivers find the sea. Later sessions add life, peoples, languages, cities, empires, a tech web and spaceflight. Everything emerges from rules, and the same world code always gives the same world.

- Live: <https://trombonesensei.github.io/worldgen/>
- Design: [DESIGN.md](DESIGN.md) (every rule, data structure and budget)
- Progress and handoff: [PROGRESS.md](PROGRESS.md)

## Use

| Desktop | |
|---|---|
| Drag | Orbit |
| Wheel | Zoom toward the cursor |
| Right-drag or Shift+drag | Pan the view (turn and tilt) |
| Hover / click / double-click | Quick info / inspect / fly to |
| Space, + / −, . | Play or pause, faster or slower, step |
| 1–7 | Map modes (natural, elevation, plates, temperature, rain, biomes, crust) |
| W L I T D V | Toggle panels |
| ? | All shortcuts |

On a phone: one finger orbits, pinch zooms, two fingers pan sideways and tilt up and down, tap inspects, long-press opens the full inspector.

A world code such as `TESTWR1D-AC000R8PD2N` holds the seed and every setting. Put it after `#` in the address to share a world.

## Develop

```sh
npm ci
npm run dev          # local server
npm test             # unit tests (determinism, save/load, rules, stress worlds)
npm run typecheck
npm run build        # static site in dist/ (works under any base path)
npm run e2e          # browser checks, screenshots to docs/screenshots/m1 (needs Playwright)
npm run test:long    # 100k-year to 1-billion-year determinism checkpoints
```

The simulation (`src/sim`) is plain TypeScript with no browser dependencies. It uses its own random streams and deterministic math, and never reads a clock. The same code runs in Node for tests and in Web Workers in the app.

Deployment: GitHub Actions builds and tests every push to `main` and publishes `dist/` to GitHub Pages.
