# Worldgen progress

Read this first every session. Then check that the session's model and effort match the table in the spec (copied below), read DESIGN.md for the rules, and continue from **Next**.

| Session | Model / effort | Work |
|---|---|---|
| 1 | Opus xhigh | DESIGN.md + M1 |
| 2 | Opus high | Planet sim and natural-color globe |
| 3 | Sonnet high | Visual modes and flat maps |
| 4 | Opus high | Life |
| 5 | Opus high | Peoples and languages |
| 6 | Opus high | Tech web and tech tree page |
| 7 | Sonnet high | Legends, ruins, encyclopedia, chronicle, alerts, scrubbing, ground zoom |
| 8 | Sonnet high | Milestones, soundtrack, exports, narrator, offline |
| 9 | Opus ultracode | Tuning and hardening |

## Where things stand (end of session 1)

**Milestone 1 (Core): built and tested here. Two of its "done when" items still need checking on real devices (marked ⚠).** It is not claimed done until those are checked.

| M1 "done when" | Status | Evidence |
|---|---|---|
| Running skeleton live: seed → spinning globe at 60 fps on the desktop reference, with time controls | ⚠ Built, deployed by CI on `main` (see Deploy). **60 fps on the reference Chromebook is not measured**: this sandbox only has software WebGL (SwiftShader), which draws the M globe at 7–9 fps while the app's own main-thread time is under 2 ms per frame. | `npm run e2e`, `docs/screenshots/m1/e2e-report.json` |
| Responsive shell on desktop and Android (docking panels, bottom sheets, mouse, keyboard, touch) | ⚠ Passes in Chromium with desktop and Pixel-class phone emulation (real touch events through DevTools: orbit, pinch, two-finger pan and tilt, tap, long press, back). **Not yet tried on a real Pixel 9a.** | e2e checks, screenshots below |
| Fingerprint tests pass across repeated runs and worker setups | ✅ Node: inline vs 1 vs 3 helper workers, T and XS sizes, checkpoints to 300 Myr; long mode (S size, 100 kyr, 1 Myr, 250 Myr, 1 Gyr; 0/1/3 workers). Browser: reload, 0/2/3 helpers, and equal to headless Node. | `tests/unit/determinism.test.ts`, e2e |
| Device auto-scaling with concrete tier numbers | ✅ Probe (CPU kernel in the sim worker, GPU fill test), six tiers with fixed numbers (DESIGN.md §1.2), shown and overridable in the Detail panel, persisted. The two reference constants are **estimates** to calibrate on the real Chromebook: `REFERENCE_KERNEL_MS = 80` (src/worker/bench.ts), `REFERENCE_GPU_MP_PER_MS = 1.5` (src/app/probe.ts). | `tests/unit/tiers.test.ts` |
| Save/load round-trips exactly | ✅ Bytes identical after re-serialising; fingerprints equal; continues identically. Browser: IndexedDB save, load, reload, load again, continue. | `tests/unit/save.test.ts`, e2e |
| The small test planet runs the minimal plates, rivers and climate loop | ✅ T size (162 cells) | `tests/unit/testplanet.test.ts` |
| Decision interface as typed code with a working stub agent | ✅ `src/sim/decisions/` (broker, UtilityAgent, ReplayAgent, player hand-over) | `tests/unit/decisions.test.ts` |
| Tech data model with a starter set | ✅ 93 techs across branches, validated graph | `tests/unit/tech.test.ts` |
| Live on Pages, screenshots saved and linked, full suite passes, kill criteria clean, works on desktop and Android | Pages ✅ (deploy succeeded), screenshots ✅, unit + long + e2e suites ✅, kill criteria ✅ except the two device-speed criteria, which are unmeasured (⚠ above). | |

**To close M1, please:** open the live site on the Chromebook and on the Pixel 9a, press `D` (or More → Detail) and read the fps, frame time and chosen tier, and report them. If the Chromebook is under 60 fps or the phone under 30 fps at the auto tier, session 2 starts by fixing that (see Next, item 1).

## What exists

- `src/sim/`: the simulation, browser-free and deterministic: geodesic grid, xoshiro128** streams, fdlibm-style math, world state, plate-frame tectonics, energy-balance climate, winds and moisture, priority-flood hydrology, scheduler, fingerprint, save format (WGEN + JSON header + typed arrays), events, settings and world codes, decisions, tech web.
- `src/worker/`: sim worker (paced play, fast-forward, frames every ≥ 80 ms as transferable buffers), helper workers (climate and hydrology jobs over MessageChannels), mesh worker, CPU bench.
- `src/render/`: WebGL2 globe on three.js. 4-byte encoded vertices displaced from data textures, natural colour plus 6 data modes, atmosphere, stars, rivers, orbit camera with inertia and auto-tilt.
- `src/app/`: device probe and tiers, controller, IndexedDB storage, layout model, signals store, interfaces for later sessions (narrator, sound, exporter, alerts, snapshots).
- `src/ui/`: Preact shell. Desktop docks (drag to re-dock, resize, collapse, remembered); compact mode with bottom sheets, full pages and the back gesture; help overlay; tooltips; toasts.
- `public/`: manifest, icons. `scripts/sw-plugin.ts` writes the service worker (precache of every built file). The app runs without it (the e2e checks that).
- `.github/workflows/deploy.yml`: typecheck, unit tests, build, deploy `dist/` to Pages on `main`.

## Tests

- `npm test`: 15 files, 74 tests (+1 long test, skipped by default). Last full run: all pass.
- `npm run test:long`: long determinism checkpoints (S size: 100 kyr, 1 Myr, 250 Myr, 1 Gyr; 0, 1 and 3 helper workers). Last run: pass, 61 s.
- `npm run e2e` (needs `npm run build` and Playwright; uses software GL unless `HARDWARE_GL=1`): screenshots at the five sizes, shell and input checks, Event Timing and long tasks, browser determinism, IndexedDB round trip, offline.

## Measurements (this sandbox; 4 cores; software GL)

| | Value |
|---|---|
| Boot to first frame | 1.39–1.72 s (probe 0.27–0.47 s) |
| Fast-forward, size M, 0 → 900 Myr (2 helpers, in the browser) | 27 s |
| Main-thread time in `render()` per frame | 0.9–1.7 ms |
| Frame interval with software GL (not representative) | 108–140 ms (≈ 530 k triangles drawn at M) |
| UI work with globe rendering suspended, desktop | 0 long tasks; slowest input (Event Timing) 72 ms |
| UI work with globe rendering suspended, phone | 0 long tasks; slowest input 40 ms |
| 5 s with rendering off, sim playing | 87 ms of main-thread tasks, no long tasks |
| e2e | 59 / 59 checks pass |

Software GL rasterises on the CPU, so it blocks the main thread through GL back-pressure (5.3 s of task time in 5 s, only 56 ms of it script). Those long tasks are recorded but not judged; the UI's own work is judged with rendering suspended.

## Screenshots (milestone 1)

Desktop: [1920×1080](docs/screenshots/m1/desktop-1920x1080.png) · [1366×768](docs/screenshots/m1/desktop-1366x768.png) · [1280×720](docs/screenshots/m1/desktop-1280x720.png) · [close-up](docs/screenshots/m1/desktop-1366x768-closeup.png) · [elevation](docs/screenshots/m1/desktop-1366x768-elevation.png) · [plates](docs/screenshots/m1/desktop-1366x768-plates.png) · [temperature](docs/screenshots/m1/desktop-1366x768-temperature.png) · [precipitation](docs/screenshots/m1/desktop-1366x768-precipitation.png) · [biomes](docs/screenshots/m1/desktop-1366x768-biomes.png) · [inspector](docs/screenshots/m1/desktop-1366x768-inspect.png) · [re-docked panel](docs/screenshots/m1/desktop-1366x768-redocked.png) · [help](docs/screenshots/m1/desktop-1366x768-help.png)

Phone: [412×915](docs/screenshots/m1/phone-412x915.png) · [sheet](docs/screenshots/m1/phone-412x915-sheet.png) · [inspector (tap)](docs/screenshots/m1/phone-412x915-inspect.png) · [inspector (long press)](docs/screenshots/m1/phone-412x915-inspect-full.png) · [tech web page](docs/screenshots/m1/phone-412x915-tech-page.png) · [915×412](docs/screenshots/m1/phone-915x412.png) · [landscape sheet](docs/screenshots/m1/phone-915x412-sheet.png)

Full results: [e2e-report.json](docs/screenshots/m1/e2e-report.json)

## Known issues and honest notes

- **Device speed is unmeasured** (see above). There is no dynamic resolution yet: if a device misses its frame target, only the tier override helps.
- **Interior deserts.** Big continents are green only near coasts; moisture does not reach far enough inland, and land recycling is weak. Climate tuning is session-2 work.
- **Vegetation is an interim rule**: land is barren until oceans have existed for a fixed time, then coloured from temperature and rain (`INTERIM_VEGETATION_DELAY`, src/sim/simulation.ts). Session 4 replaces it with real producers.
- **Relief**: land hypsometry at 1.2 Gyr (test seed, M) is 11 % below 200 m, 48 % at 0.2–1 km, 33 % at 1–3 km, 7 % at 3–5 km, 1 % above 5 km. Earth has more lowland (≈ 25 % below 200 m).
- **Coastlines follow simulation cells** (hexagonal steps). Detail relief is applied to normals only; displaced detail comes with the zoom LOD in session 2.
- **Sutures** (merging collided plates) are designed but not implemented; collision drag stops grinding meanwhile.
- The **"first people" start** fast-forwards the whole geologic history: about a minute at M in this sandbox.
- Long single-cell volcanic islands look like small pyramids at 10× exaggeration.
- The phone tier on this sandbox's software GL chose phone-low (XS world); real phones will score differently.

## Deploy

GitHub Actions (`.github/workflows/deploy.yml`) deploys `main` to <https://trombonesensei.github.io/worldgen/>. Session 1's deploy (run 49250555043): typecheck, unit tests and build passed on GitHub's runner, and the `github-pages` deployment reported success at that URL. The sandbox cannot reach github.io, so the live page itself was checked only through the workflow result.

Branches: work happens on `claude/charming-allen-xi6i2k` and is pushed to `main` at the end of a session. The first push to the empty repository made `claude/charming-allen-xi6i2k` the default branch; the sandbox cannot change repository settings, so set the default back to `main` in Settings → General if you want it.

## Next

**Next session: 2. Opus, high effort. Paste: "Read PROGRESS.md and continue."**

1. If the devices report misses: add dynamic resolution (lower DPR in steps when the frame interval stays over target for ~1.5 s, raise it back with headroom) and recalibrate the two reference constants from the reported numbers.
2. Planet sim (DESIGN.md §3.1–3.3, the items marked "session 2"): sutures, mass-conserving erosion along `flowTo` to river mouths (deltas), endorheic basins, sea level with ice volume, ice ages, impacts and the disaster table (§3.5), and climate tuning for wetter interiors (moisture recycling over land).
3. Natural-colour globe (DESIGN.md §5): CDLOD zoom detail with displaced detail relief, clouds with shadows, seasons and sea ice, city-light hooks, better coastlines (sub-cell coast from the elevation field), lake rendering.
4. Re-run the full unit suite, `npm run test:long` and `npm run e2e` at the end; save screenshots to `docs/screenshots/m2/`.
