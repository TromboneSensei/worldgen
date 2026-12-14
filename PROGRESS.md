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

## Where things stand (session 2, in progress)

**Session 2 is under way and nothing from it is on `main` yet.** The live site still runs session 1. Work is on `claude/charming-allen-xi6i2k`. Part A is deployed to `main` only when unit, long and e2e are all green and the after-screenshots are retaken.

**Long-term architecture is locked in DESIGN.md §2.6.** That covers ids, time-bounded edges, the causal event log, claims, `NameRef`, the farming gate, the decision contract, acquisition records and memory discipline. What was taken from the research report, simplified or deferred is in DESIGN.md §11. None of the history layers (life, peoples, languages, claims, encyclopedia) are started. They stay in their sessions.

### Session 2, Part A

| Item | State |
|---|---|
| A1 Grab-the-globe navigation | ✅ committed (`2db9b37`); gesture e2e all pass (grab error ≤ 0.04 px) |
| A2 Stars never show through the planet | ✅ occluder + placeholder planet + fade-in; e2e star probe: 0 leaking frames at startup and on world change (negative control leaks, so the probe works) |
| A3 Rigid, blobby continents; displaced sub-cell detail | Built: warped-ellipse cratons, volume-conserving collisions, CDLOD terrain with an exact GPU cell lookup, `TerrainSampler` shared by drawing and picking, exaggeration and drain-the-oceans through it, save format 2, new goldens. After the research absorption: sediment routed down the rivers and erosion graded to the open sea, so continents stay coherent (farthest point from the sea 1,000–1,900 km, was under 1,000). **Open:** retake the after-screenshots; run the full e2e on the final build; the phone tier looks flat (sim-gradient normals), so check whether phone detail can rise once device numbers exist. |
| A4 | nothing listed |
| A5 Dynamic resolution | ✅ built (`dynres.ts`, unit-tested); not measured on devices |

### Session 2, Part B (M2)

| Item | State |
|---|---|
| 1 Plate sutures | not built; next (supercontinent diagnostics below band on 2 of 3 seeds) |
| 2 Mass-conserving erosion to mouths, deltas, endorheic basins, real lakes | **Partly built:** eroded volume walks `flowTo` to its mouth and fills deltas, shelves, inland seas and closed-basin lakes, with a deep-sea share as the continental-volume sink. Unit-tested to conserve volume. Water-balance lakes and closed basins are built, with a tested budget. **Open:** stream-power detachment (DESIGN §3.1 "Planned") in place of the relaxation; endorheic share is low (10–12 % vs 15–22 %). |
| 3 Climate tuning | **Partly built:** moisture recycling with Budyko ET (recycled share 36–40 %, in band). **Open:** four-axis biomes (GDD5/AI/Tmin/S), Hargreaves PET, rain-shadow checks. |
| 4 Ice-volume sea level, ice ages | not started |
| 5 Disasters (sim, globe, log) | not started |
| 6 Globe: clouds with shadows, seasons, better lakes, city-light hooks | CDLOD done (A3); the rest not started |
| 7 M2 "done when" items (supercontinent ~1 Gyr, stress worlds, tilted flyover, frame budget) | not started |

Part C (DESIGN §5 plan for the M3 visual modes) is not started.

### Earth-target diagnostics (measured, size S, 3 seeds, 300–1,200 Myr)

Full table with bands in DESIGN.md §3.1a; reproduce with `node scripts/worldstats.ts S 1200 300 TESTWRLD ALPHA001 BRAVO002`.

| | Target | Measured |
|---|---|---|
| Land fraction | 26–32 % | 25–35 % |
| Land below 200 m | 22–30 % | 22–34 % (one early checkpoint at 8 %) |
| Median / mean land height | 380–500 / 750–900 m | 369–577 / 763–1,025 m |
| Land above 3 km | 1–3 % | 5–7 % ⚠ |
| Endorheic land | 15–22 % | 4–17 % ⚠ |
| Lakes | 1–3 % of land | 2.1–3.1 % |
| Rain recycled from land | 35–45 % | 36–40 % (after land plants) |
| Farthest point from the sea | ≈ 2,500 km | 1,000–1,900 km |
| Supercontinent (crust body ≥ 75 %) | 1–3 per Gyr, 15–30 % of time | 0–4 in 1.5 Gyr, 0–50 % ⚠ |

### Milestone 1 (unchanged since session 1)

M1 is built and tested here, but two "done when" items still need real devices, so it is not claimed done.
- 60 fps on the reference Chromebook is unmeasured. This sandbox only has software WebGL.
- The Pixel 9a has not been tried.

The two reference constants are estimates waiting for the Chromebook's numbers: `REFERENCE_KERNEL_MS = 80` and `REFERENCE_GPU_MP_PER_MS = 1.5`.

**To close M1, please:** open the live site on the Chromebook and on the Pixel 9a, press `D` (or More → Detail) and report the fps, frame time and chosen tier. Session 1's full M1 table is in git history (`fa24138:PROGRESS.md`).

## What exists

- `src/sim/`: the simulation, browser-free and deterministic: geodesic grid, xoshiro128** streams, fdlibm-style math, world state, plate-frame tectonics, energy-balance climate, winds and moisture, priority-flood hydrology, scheduler, fingerprint, save format (WGEN + JSON header + typed arrays), events, settings and world codes, decisions, tech web.
- `src/worker/`: sim worker (paced play, fast-forward, frames every ≥ 80 ms as transferable buffers), helper workers (climate and hydrology jobs over MessageChannels), mesh worker, CPU bench.
- `src/render/`: WebGL2 globe on three.js: CDLOD terrain patches (`cdlod.ts`) with an exact GPU cell lookup (`lattice.ts`), domain-warped displaced relief and its JS mirror for picking (`terrain.ts`), occluder and placeholder planet, dynamic resolution (`dynres.ts`), natural colour plus 6 data modes, atmosphere, stars, rivers, grab-the-globe camera.
- `src/sim/landstats.ts`, `scripts/worldstats.ts`, `scripts/mapdump.ts`, `scripts/map2png.py`: Earth-target diagnostics and maps (session 2).
- `src/app/`: device probe and tiers, controller, IndexedDB storage, layout model, signals store, interfaces for later sessions (narrator, sound, exporter, alerts, snapshots).
- `src/ui/`: Preact shell. Desktop docks (drag to re-dock, resize, collapse, remembered); compact mode with bottom sheets, full pages and the back gesture; help overlay; tooltips; toasts.
- `public/`: manifest, icons. `scripts/sw-plugin.ts` writes the service worker (precache of every built file). The app runs without it (the e2e checks that).
- `.github/workflows/deploy.yml`: typecheck, unit tests, build, deploy `dist/` to Pages on `main`.

## Tests

- `npm test`: 18 files, 94 tests (+1 long test, skipped by default). Last run (session 2, before this commit): all pass.
- `npm run test:long`: long determinism checkpoints (S size: 100 kyr, 1 Myr, 250 Myr, 1 Gyr; 0, 1 and 3 helper workers). Last run (session 2): pass, 116 s (61 s in session 1; the five recycling passes cost the rest).
- `npm run e2e` (needs `npm run build` and Playwright; software GL unless `HARDWARE_GL=1`). Last full run was before the sea-level datum fix (76 pass, 14 gesture failures, all since fixed); the gesture suite alone now passes completely. A full re-run is due before the Part A deploy.
- `node scripts/worldstats.ts [size] [maxMyr] [stepMyr] [seeds…]`: the Earth-target diagnostics above. `node scripts/mapdump.ts` + `python3 scripts/map2png.py`: elevation maps for eyeballing.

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

- **Device speed is unmeasured** (see M1). Dynamic resolution now exists, but nothing has run on the real devices.
- **Too much land above 3 km** (5–7 % vs 1–3 %): plateaus from collisions stand too long. Stream-power erosion (Part B item 2) is the planned fix.
- **Endorheic share is low** (10–12 % typical vs 15–22 %): the subtropical interiors are not dry or wide enough yet. Recheck after the four-axis climate work and sutures (bigger continents).
- **No supercontinent cycle on most seeds** until sutures exist; plates only multiply (17 → 26 in 1.2 Gyr).
- **A cell below sea level is sea** even when no strait reaches the ocean. Such inland seas silt up over time; low dry lakes like the Caspian are not modelled.
- **Vegetation is still the interim rule** (barren until 500 Myr after the oceans), so recycling is bare-soil (13–14 %) before then.
- **Phone tier looks flat** at phone-low (no displaced normals); judge it on the real Pixel.
- The **"first people" start** fast-forwards the whole geologic history; at M it is slower now (5 climate passes). Measure it in the browser before the deploy.
- Fixed in session 2: a 0/0 in tectonic hole healing gave a few crust particles NaN thickness (present in the WIP commit); a unit test now checks every visible value is finite.

## Deploy

GitHub Actions (`.github/workflows/deploy.yml`) deploys `main` to <https://trombonesensei.github.io/worldgen/>. Session 1's deploy (run 49250555043): typecheck, unit tests and build passed on GitHub's runner, and the `github-pages` deployment reported success at that URL. The sandbox cannot reach github.io, so the live page itself was checked only through the workflow result.

Branches: work happens on `claude/charming-allen-xi6i2k` and is pushed to `main` at the end of a session. The first push to the empty repository made `claude/charming-allen-xi6i2k` the default branch; the sandbox cannot change repository settings, so set the default back to `main` in Settings → General if you want it.

## Next

**Session 2 continues (Opus, high effort). Paste: "Read PROGRESS.md and continue."**

In order:
1. **Sutures** (Part B item 1, DESIGN §3.1 step 7): merge colliding plates; then re-run the 50 Myr supercontinent diagnostic (target 1–3 assemblies per Gyr, 15–30 % of the time).
2. **Finish Part A and deploy it:** full e2e on a fresh build, retake the after-screenshots (`node tests/e2e/shots.mjs after`), measure the "first people" fast-forward, then push to `main`.
3. **Stream-power erosion** (Part B item 2) to bring land above 3 km into band; keep the sediment routing.
4. **Climate tuning** (Part B item 3): Hargreaves PET, four-axis biomes, rain-shadow checks; re-measure endorheic share.
5. Ice-volume sea level and ice ages; disasters; globe clouds, seasons, lakes and city-light hooks; then the M2 "done when" checks (stress worlds, tilted flyover, frame budget).
6. Part C if room: the M3 visual-mode plan in DESIGN §5.
7. End of session: full unit, long and e2e suites, screenshots in `docs/screenshots/m2/`, this file, a handoff asking for device numbers.
