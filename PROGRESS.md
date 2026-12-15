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

## Where things stand (end of session 3)

**Session 3 (M3, visual modes and flat maps) is built and tested; the one thing it cannot show from this sandbox is the device frame times with layers on** (see the table below). Session 2's state (M1 and M2) is unchanged and is kept below for reference, including the open Chromebook dips.

### M3 "done when", item by item

| Done-when item | State | Evidence |
|---|---|---|
| Every physical mode | ✅ | Natural, elevation, relief, ocean depth, plates (tint, boundaries by type, motion arrows with speed), volcanoes, earthquake hazard, rivers, lakes, ice and snow, contours, crust: each is in the registry with a legend, drawn and checked by e2e (`tests/e2e/layers.mjs`: every base and every overlay changes the picture, shows a legend row and has a slider). Shots: [natural](docs/screenshots/m3/desktop-base-natural.png) · [elevation](docs/screenshots/m3/desktop-base-elevation.png) · [relief](docs/screenshots/m3/desktop-base-relief.png) · [depth](docs/screenshots/m3/desktop-base-depth.png) · [plates](docs/screenshots/m3/desktop-base-plates.png) · [tectonics preset](docs/screenshots/m3/desktop-preset-tectonics.png) · [seismic](docs/screenshots/m3/desktop-overlay-seismic.png) · [volcanoes](docs/screenshots/m3/desktop-overlay-volcanoes.png) · [contours](docs/screenshots/m3/desktop-overlay-contours.png) · [ice](docs/screenshots/m3/desktop-overlay-ice.png) · [rivers close up](docs/screenshots/m3/desktop-rivers-close.png) |
| Every climate mode | ✅ | Temperature (and the season cycle), rain on a log ramp, climate zones, biomes, cloud cover, isotherms, animated wind, animated ocean currents. Shots: [temperature](docs/screenshots/m3/desktop-base-temperature.png) · [rain](docs/screenshots/m3/desktop-base-precipitation.png) · [zones](docs/screenshots/m3/desktop-base-zones.png) · [biomes](docs/screenshots/m3/desktop-base-biome.png) · [clouds](docs/screenshots/m3/desktop-overlay-clouds.png) · [isotherms](docs/screenshots/m3/desktop-overlay-isotherms.png) · [wind](docs/screenshots/m3/desktop-overlay-wind.png) · [currents](docs/screenshots/m3/desktop-overlay-currents.png) |
| Legends | ✅ | Every base and overlay has one (ramps drawn from the shader's own tables, swatches, glyphs, plate list); the e2e checks a legend block for each. [Layers panel](docs/screenshots/m3/desktop-opacity-50.png) · [phone sheet](docs/screenshots/m3/phone-layers-sheet.png) |
| Overlays and opacity sliders | ✅ | A base plus any number of overlays (tier caps: phone-low 1 fill/1 line/1 glyph/1 flow, up to desktop 4/4/3/2; layers over the cap are listed, not silently dropped). Opacity 0 % is pixel-identical to off; the slider changes the picture and the saved value ([50 %](docs/screenshots/m3/desktop-opacity-50.png)). |
| Click and tap inspection | ✅ | The inspector opens with "This layer" rows for the base and each overlay ([inspector](docs/screenshots/m3/desktop-inspector-layers.png)); tap on the phone and on the flat map opens the inspector sheet (e2e). |
| Animated winds and currents | ✅ | Particle trails on globe and flat map; e2e checks the picture changes while the world is paused. Currents come from a new barotropic stream-function solver (`sim/currents.ts`, 5 tests). |
| Flat projections and presets | ✅ | Equal Earth (equal-area, default), Mollweide (equal-area), equirectangular and Robinson, with pan that wraps, zoom to 80×, pick and inspect; six built-in presets and user presets that save and delete. [Equal Earth](docs/screenshots/m3/desktop-flat-equalEarth.png) · [Mollweide](docs/screenshots/m3/desktop-flat-mollweide.png) · [equirectangular](docs/screenshots/m3/desktop-flat-equirect.png) · [Robinson](docs/screenshots/m3/desktop-flat-robinson.png) · [with overlays](docs/screenshots/m3/desktop-flat-overlays-robinson.png) · [climate](docs/screenshots/m3/desktop-flat-climate-mollweide.png) · [phone](docs/screenshots/m3/phone-flat-equalearth.png) |
| Later milestones plug in | ✅ | One registry (`render/layers.ts`): a new fill is a colorizer in `worker/layerdata.ts` plus a `LayerDef`; a new base is one shader function. A unit test checks every registered layer has a legend, an inspector row and a known kind. |
| Keyboard shortcuts and help overlay | ✅ | 1–9 bases, Shift+1–9 overlays, M globe/flat, arrows/PgUp/PgDn/U on the flat map; all in the help overlay ([help](docs/screenshots/m3/desktop-help.png)); e2e checks the keys and the listing. |

**What the device review still has to say.** Frame times with layers on are measured here only on software GL (not representative). The cost of the new work is bounded by tier: fills cost one extra texture pair, lines and glyphs are small instanced meshes, flows are 700–3,200 CPU-advected particles. **Please run the live app on the Pixel 9a and the Chromebook with the Tectonics and Weather presets and tell me the fps**; that closes the M3 frame-budget item the way session 2's did.

**Kill criteria (M3).** No simulation code changed except two display-only outputs (PET and GDD5 on `world.shown`, not fingerprinted or saved) and the new current solver, which is outside the world. `npm test` fingerprints and the long determinism run are unchanged by it. No `Math.random`, `Date.now` or clock reads were added to the simulation. Frame-budget and UI-thread checks in the e2e suite pass with layers on.

## Session 2 state (M1 and M2)

**Session 2 finished: Parts A, B and C are built.** Every M2 "done when" item is met and tested (table below) except one detail of the frame budget: **the Pixel 9a runs at ~60 fps (16.7 ms, dips to 58–59 fps) against its 33 ms budget, and the Chromebook runs a little under 60 fps with dips to 53 fps** (the readout is a ~10-frame average, so ~18.9 ms for a short stretch, about 13 % over its 16.7 ms budget). M1 and M2 are therefore done on the phone tier and within a few ms on the Chromebook; see "To close M1 and M2" for what would close the gap. Deployed to `main` (the live site) from `claude/charming-allen-xi6i2k`.

**Device review fixes (after the first device run):** touch panning no longer goes one-sided or stalls after zooming in or while the world generates (the camera rig is held rigid during a gesture; DESIGN §5.2); the night side is lit in natural colour; only historic events pop up as alerts (one per 30 s at most).

**How the research report is used** is set in DESIGN.md §11.1: Earth bands judge the Earth preset only, and constants change only for a stated physical reason. The farming gate is a **food-surplus gate**: farming, herding or fishing with a steady food income lets a settlement begin (validator and unit test). **Long-term architecture is locked in DESIGN.md §2.6.** No history layer (life, peoples, languages, claims, encyclopedia) is started; they stay in their sessions.

### M2 "done when", item by item

| Done-when item | State | Evidence |
|---|---|---|
| From molten, most seeds form **and** break up a supercontinent within ~1 Gyr | ✅ 11 of 12 seeds | `node scripts/worldstats.ts S 1200 50 <seed>` over 12 seeds: 11 assemble and break up before ~1,050 Myr; ECHO0005 peaks at 74 % (threshold 75 %). Time assembled averages 27 % (band 15–30 %). |
| Rivers always reach the sea or a basin | ✅ | Every land cell's `flowTo` path ends at the sea or a closed-basin floor: `continents.test.ts` (2 seeds × 3 ages), all 11 stress worlds to 1 Gyr, and **what the globe draws** at odd and even ticks without settling (`display.test.ts`). Until late this session the drawn state did not hold this (see Known issues: fixed). |
| Rain shadows and climate zones visibly right | ✅ | Rain-shadow and zonal unit tests (`climate.test.ts`); [temperature](docs/screenshots/m2/m2-mode-temperature.png) and [rain](docs/screenshots/m2/m2-mode-rain.png) modes show the latitude bands, the equatorial wet belt and the subtropical dry belt. |
| Biomes match climate | ✅ | Four-axis biomes (GDD5, P/PET with Hargreaves PET, coldest month, seasonality); "biomes match climate" unit test; stress worlds check sea classes only at sea, no forest under −15 °C or 200 mm, no hot desert under 5 °C. [Biomes mode](docs/screenshots/m2/m2-mode-biomes.png). |
| Raised relief with working height exaggeration | ✅ | CDLOD displaced terrain (Part A); render/pick agreement test over 5 stress worlds at ×1, ×10, ×50 and drained (`pick.test.ts`, 10,000 rays across the five worlds for each setting). |
| Natural colour, seasons, clouds, atmosphere, lighting | ✅ | [June](docs/screenshots/m2/m2-season-jun.png) · [September](docs/screenshots/m2/m2-season-sep.png) · [December](docs/screenshots/m2/m2-season-dec.png) · [clouds](docs/screenshots/m2/m2-natural-clouds.png) · [cloud shadows](docs/screenshots/m2/m2-cloud-shadows-low-sun.png) · [ice age](docs/screenshots/m2/m2-ice-age.png) |
| Zooms down to a tilted flyover | ✅ | New e2e checks: ~40 km above sunlit upland, tilt 1.48 rad, once the camera has stopped; the camera stays above the displayed ground, rays through the top of the frame miss the planet (sky) and rays through the bottom hit shaded ground ([flyover](docs/screenshots/m2/desktop-1366x768-flyover.png)). The tilt cap near the ground went from 77° to 87° to make this possible (Known issues). |
| Within the frame budget on both device tiers | ✅ Pixel 9a · ⚠ Chromebook dips | **Measured on the devices (end of session 2):** Pixel 9a ~60 fps, 16.7 ms (dips 58–59 fps) against 33 ms; Chromebook a little under 60 fps, lowest 53 fps (~18.9 ms over ~10 frames) against 16.7 ms. Tier not yet reported. In this sandbox: software GL only. Dynamic resolution and tiers exist; clouds are cheaper on phones (coarser shell, no cloud shadows). |
| The stress-test worlds all work | ✅ | 11 extremes at size T to 1 Gyr (`stress.test.ts`), with the M2 invariants added; a harsh dry Pangaea added. |

### Session 2, Part B (M2), what was built

| Item | State |
|---|---|
| 1 Plate sutures | ✅ Plates weld along locked continent-continent boundaries; mantle downwelling steers continents together and moves 90° at each breakup; rift heat from oceanic area plus continental insulation. |
| 2 Erosion, deltas, basins, lakes | ✅ Stream-power erosion, sediment routed to mouths, deltas, shelves and closed-basin lakes; water-balance lakes; rivers always reach the sea or a basin (tested). |
| 3 Climate tuning and biomes | ✅ Moisture recycling with Budyko ET; Hargreaves PET; four-axis biomes with wetland and Mediterranean classes (DESIGN §3.2, §3.4). |
| 4 Sea level from ice volume; ice ages | ✅ Carbon cycle (volcanic outgassing against silicate weathering), CO₂ forcing 5.35·ln(C/280), orbital forcing, land-ice volume taken from the sea. Over 600–2,000 Myr: 1–5 glaciations per world, 3–38 % of the time, median CO₂ 490–790 ppm; 5–56 m of sea held as ice (DESIGN §3.3). |
| 5 Disasters | ✅ Impacts with craters, supereruptions with calderas, flood basalts, earthquakes, tsunamis, droughts: in the sim (seeded per tick), on the globe (markers), in the event log and the World panel's counts (DESIGN §3.5). The quake rate was corrected this session to Earth's catalogue (a = 8.1). |
| 6 Globe | ✅ Cloud shell drifting with the wind, cloud shadows on desktop-mid and up, animated seasons (snow line, autumn colour, sea and lake ice, sun declination), crisp glinting lakes, the city-light channel (empty until settlements), stars hidden by a daylit sky (DESIGN §5). |
| 7 M2 done-when checks | ✅ except the device frame budget (table above). |

**Part C** (the M3 visual-mode plan) is written: DESIGN §5.5 covers the layer menu (a base plus overlays, opacity, legends, tap-to-inspect), how each layer is drawn, how later milestones register layers, flat projections sharing the globe's patches and textures, and the rework each current mode needs. Nothing of M3 is built.

### Earth-target diagnostics (12 seeds, size S, 300–1,200 Myr)

Full table with bands in DESIGN.md §3.1a. Reproduce with `node scripts/worldstats.ts S 1200 50 <seed>`. The bands judge the Earth preset only, and nothing was tuned toward them this session (DESIGN §11.1); that is session 9's 100-world batch.

| | Target | Measured: per-checkpoint range (range of per-seed averages) |
|---|---|---|
| Land fraction | 26–32 % | 17–36 % (26–29 %) ✅ |
| Land below 200 m | 22–30 % | 26–53 % (35–41 %) ⚠ high |
| Land below 1 km | 65–75 % | 61–85 % (73–79 %) ⚠ slightly high |
| Median / mean land height | 380–500 / 750–900 m | 304–383 / 646–775 m (averages) ⚠ low |
| Land above 3 km | 1–3 % | 1–8 % (3.1–4.3 %) ⚠ slightly high |
| Endorheic land | 15–22 % | 2–21 % (6.9–12 %) ⚠ low |
| Lakes | 1–3 % of land | 0.5–2.6 % (1.2–1.6 %) ✅ |
| Rain recycled from land | 35–45 % | 14–51 % (33–36 %), at the band's edge |
| Inland ÷ coastal rain | ≥ 0.45 | 0.04–1.33 (0.18–0.67, mean 0.40) ⚠ just under |
| Supercontinent (crust body ≥ 75 %) | 1–3 per Gyr, 15–30 % of time | 11 of 12 form and break up within ~1 Gyr; 0–52 % of the time, average 27 % ✅ |
| Biome land shares (3 seeds × 2 ages, plants on) | — | desert 18.6 %, savanna 16.5 %, tropical forest 13.5 %, temperate forest 9.4 %, tundra 8.8 %, grassland 7.2 %, boreal 6.1 %, ice 4.2 %, alpine 4.0 %, wetland 3.8 %, Mediterranean 3.5 %, temperate rainforest 3.2 % |
| Disasters, Earth preset | Earth: ~130 M6+ quakes/yr; ≥ 1 km impact per ~500 kyr; LIPs every 20–30 Myr | ~96 M6+ quakes/yr; ~4 ≥ 1 km impacts per 2.5 Myr; a logged ≥ 4 km impact and a flood basalt about every 10 Myr each |
| Plates | Earth: 7 major | 5–8 |

### To close M1 and M2

Device numbers so far (the user, end of session 2): **Pixel 9a ~60 fps (16.7 ms), dips to 58–59 fps; Chromebook a little under 60 fps, lowest seen 53 fps.** The phone is well inside its 33 ms budget. The Chromebook's dips are ~2 ms over its 16.7 ms budget for short stretches. Still wanted, to recalibrate `REFERENCE_KERNEL_MS = 80` and `REFERENCE_GPU_MP_PER_MS = 1.5` (estimates) and to find the dips' cause: the **tier** each device chose (Detail panel, `D` or More → Detail) and whether the Chromebook's dips come while the sim is playing (frame uploads) or also when paused. If the dips happen only while generating, the cheap fix is to spread frame uploads across frames; if paused too, the desktop-low tier's cloud octaves or `lodPx` come down a step.

## What exists

- `src/sim/`: the simulation, browser-free and deterministic: geodesic grid, xoshiro128** streams, fdlibm-style math, world state, plate-frame tectonics with sutures, energy-balance climate with seasons, PET and four-axis biomes, winds, moisture and recycling, stream-power erosion and sediment routing, priority-flood hydrology with water-balance lakes, carbon cycle and ice ages (`carbon.ts`), disasters (`disasters.ts`), scheduler, fingerprint, save format (WGEN + JSON header + typed arrays), events, settings and world codes, decisions, tech web.
- `src/worker/`: sim worker (paced play, fast-forward, frames every ≥ 80 ms as transferable buffers), helper workers (climate and hydrology jobs over MessageChannels), mesh worker, CPU bench.
- `src/render/`: WebGL2 globe on three.js: CDLOD terrain patches (`cdlod.ts`) with an exact GPU cell lookup (`lattice.ts`), domain-warped displaced relief and its JS mirror for picking (`terrain.ts`), occluder and placeholder planet, dynamic resolution (`dynres.ts`), natural colour with seasons plus 6 data modes, cloud shell and cloud shadows, atmosphere, stars, rivers, crisp lakes, disaster markers, the city-light channel, grab-the-globe camera.
- Session 3: `src/render/layers.ts` (registry: bases, overlays, caps, presets, persistence), `palette.ts` (one source of colour), `projection.ts` and `flatmap.ts` (four projections; the flat view's pan, zoom and pick), `overlays.ts` (fill composite, line and glyph meshes, wind and current particle trails), `src/worker/layerdata.ts` (fills, boundaries, isotherms, arrows, volcanoes, hazard, currents), `src/sim/currents.ts` (ocean-current solver), `src/app/layerinfo.ts` ("this layer" rows), `src/ui/layers.tsx` (panel and legends).
- `src/sim/landstats.ts`, `scripts/worldstats.ts`, `scripts/mapdump.ts`, `scripts/map2png.py`: Earth-target diagnostics and maps (session 2).
- `src/app/`: device probe and tiers, controller, IndexedDB storage, layout model, signals store, interfaces for later sessions (narrator, sound, exporter, alerts, snapshots).
- `src/ui/`: Preact shell. Desktop docks (drag to re-dock, resize, collapse, remembered); compact mode with bottom sheets, full pages and the back gesture; help overlay; tooltips; toasts.
- `public/`: manifest, icons. `scripts/sw-plugin.ts` writes the service worker (precache of every built file). The app runs without it (the e2e checks that).
- `.github/workflows/deploy.yml`: typecheck, unit tests, build, deploy `dist/` to Pages on `main`.

## Tests

- **Session 3:** `npm test` is now 30 files, 190 tests (+1 skipped): new `layers` (registry, caps, presets, persistence), `palette` (colours distinct, ramps, GLSL text, zones, plate colouring), `layerdata` (on a generated world: dual edges, boundary segments, isotherm crossings, hazard, arrows, volcanoes, currents, transfer), `flatmap` (fit, pick/screen round trip, wrap, zoom, clamp, projections), `layerinfo`, `projection` (16) and `currents` (5). Full `npm run e2e` with `MILESTONE=m3`: **163 pass, 0 fail** (software GL). New e2e file `tests/e2e/layers.mjs` (67 checks; also runs standalone: `node tests/e2e/layers.mjs`): every base and overlay, opacity, presets, inspector, keys, help, flat projections, GPU/CPU pick agreement, seam smear, animated flows, phone touch and tier caps. `npm run test:long` was not re-run: no simulation code changed beyond display-only PET/GDD5.
- `npm test`: 23 files, 126 tests (+1 long test, skipped by default). Last run (after the device-review fixes): all pass. New after the device review: `alerts.test.ts` (3). New this session: carbon cycle (8), disasters (7), render/pick agreement (4: 10,000 rays across five stress worlds for each of ×1, ×10, ×50 and drained), stress worlds to 1 Gyr with M2 invariants (11), drawn-state coherence (`display.test.ts`), rivers reach the sea or a basin, PET/GDD5 and biomes-match-climate.
- `npm run test:long`: long determinism checkpoints (S size: 100 kyr, 1 Myr, 250 Myr, 1 Gyr; 0, 1 and 3 helper workers). Last run (end of session 2, after the last simulation change): 5 pass, 84 s.
- `npm run e2e` (needs `npm run build` and Playwright; software GL unless `HARDWARE_GL=1`; `MILESTONE=m2` writes to `docs/screenshots/m2/`). Last run (after the device-review fixes, the deployed build): 95 pass, 0 fail, including two new grab checks low and tilted over the highest land (0.00 px in all four directions). New: three tilted-flyover checks (geometric). The compass check now waits for the camera ease to settle (it runs on frame time, and software-GL frames with clouds take ~0.5 s).
- `node scripts/worldstats.ts [size] [maxMyr] [stepMyr] [seeds…]`: the Earth-target diagnostics above, now with supercontinent breakups. `node scripts/mapdump.ts` + `python3 scripts/map2png.py`: elevation maps for eyeballing.

## Measurements (this sandbox; 4 cores; software GL)

| | Value |
|---|---|
| Boot to first frame | 1.39–1.72 s (probe 0.27–0.47 s) |
| Fast-forward, size M, 0 → 900 Myr (2 helpers, in the browser) | 46–57 s this session (27 s in session 1, before sutures, erosion routing, carbon and disasters) |
| "First people" start (0 → 4 Gyr, TESTWRLD, in the browser) | S 87 s, M 177 s (measured before the M2 systems; not re-measured) |
| Main-thread time in `render()` per frame | 0.5–0.9 ms |
| Frame interval with software GL (not representative) | 65–210 ms depending on tier and load |
| Cloud shell cost (triangles) | phone-low +9 k, phone-mid/high and desktop-low +21 k, desktop-mid/high +48 k (shell detail 20/32/48); cloud shadows on desktop-mid and up only |
| UI work with globe rendering suspended, desktop | 0 long tasks; slowest input (Event Timing) 64–104 ms over runs, almost all of it paint delay in software raster (handlers 0–3 ms); the same probe on the Part A build gives the same spread |
| UI work with globe rendering suspended, phone | 0 long tasks; slowest input 40 ms |

Software GL rasterises on the CPU, so it blocks the main thread through GL back-pressure. Those long tasks are recorded but not judged; the UI's own work is judged with rendering suspended.

## Screenshots

**Milestone 3** (`docs/screenshots/m3/`): every base map and overlay, the presets, the flat projections, the inspector, help, opacity and the phone sheet and flat map are linked in the M3 table above; [e2e-report.json](docs/screenshots/m3/e2e-report.json).

**Milestone 2** (`docs/screenshots/m2/`): [clouds](docs/screenshots/m2/m2-natural-clouds.png) · seasons [June](docs/screenshots/m2/m2-season-jun.png), [September](docs/screenshots/m2/m2-season-sep.png), [December](docs/screenshots/m2/m2-season-dec.png) · [ice age](docs/screenshots/m2/m2-ice-age.png) · [cloud shadows, low sun](docs/screenshots/m2/m2-cloud-shadows-low-sun.png) · [planet readout (CO₂, ice, disaster counts)](docs/screenshots/m2/m2-planet-now.png) · [disasters in the event log](docs/screenshots/m2/m2-events-disasters.png) · modes: [temperature](docs/screenshots/m2/m2-mode-temperature.png), [rain](docs/screenshots/m2/m2-mode-rain.png), [biomes](docs/screenshots/m2/m2-mode-biomes.png) · [tilted flyover](docs/screenshots/m2/desktop-1366x768-flyover.png) · [close-up](docs/screenshots/m2/desktop-1366x768-closeup.png) · [phone](docs/screenshots/m2/m2-phone-natural.png) · e2e set: [1366×768](docs/screenshots/m2/desktop-1366x768.png), [1920×1080](docs/screenshots/m2/desktop-1920x1080.png), [phone 412×915](docs/screenshots/m2/phone-412x915.png), [phone landscape](docs/screenshots/m2/phone-915x412.png) · Part A before/after: [desktop](docs/screenshots/m2/after-desktop-globe.png), [phone](docs/screenshots/m2/after-phone-globe.png) · [e2e-report.json](docs/screenshots/m2/e2e-report.json)

**Milestone 1** (`docs/screenshots/m1/`, session 1): [1366×768](docs/screenshots/m1/desktop-1366x768.png) · [close-up](docs/screenshots/m1/desktop-1366x768-closeup.png) · [phone](docs/screenshots/m1/phone-412x915.png) · [e2e-report.json](docs/screenshots/m1/e2e-report.json)

## Known issues and honest notes

- **M3 not yet measured on the devices** (frame time with layers on; see "Where things stand"). A headless phone probes as a desktop tier, so the phone tiers' caps are tested by override in the e2e, not by a real probe.
- **M3 simplifications (DESIGN §5.5 part 6):** flat map is a separate mesh with a dissolve, not a morph; no crisp per-fragment categorical borders (smooth fills plus boundary lines); climate zones are annual-only Köppen; no drag-to-reorder of overlays; rain has no seasonal option; disaster markers hide on the flat map.
- **Currents are a display model** (stream function from wind-stress curl); it gives gyres and western boundary currents but no thermohaline circulation, and it does not feed back into climate.
- **Flat map on a portrait phone** fits the map to the width, so it leaves black bands above and below ([shot](docs/screenshots/m3/phone-flat-equalearth.png)); zoom fills it.
- **Fixed in session 3:** glyphs next to the flat-map seam smeared across the whole map when the central meridian was moved (now unwrapped, e2e-checked); with two presets holding the same layers the panel could not offer Delete for the user's own.
- **Chromebook frame-time dips** to ~53 fps (see "To close M1 and M2"); the Pixel 9a is well inside its budget.
- **Fixed after the device review: one-sided touch panning.** On a Pixel 9a, after zooming in or while the world generated, a drag went one-sided. Reproduced here: at a low tilted view over relief the grabbed point drifted up to 320 px off the finger, and a drag toward the horizon moved 3.5 km where 14 km were due. Cause: the grab sphere was already the displayed ground, but `place()` re-fitted the camera to the terrain (target height and the lift over the ground under the camera) after each step, so the rig's rotation was not rigid. Both heights are now frozen for a gesture and ease back after release, and `putUnder` iterates; the probe reads 0.0 px in all four directions at three altitudes. Two e2e grab checks fly low over the highest land. Remaining: with the sim playing and the camera at ~38 km tilted 80°, fast uplift under the camera can lift it mid-drag (a safety floor), and the finger then slips up to ~90 px; the drag still moves freely.
- **Fixed after the device review: the black night side.** Natural colour now lights the night side with a soft fill (0.42 of the sun), so the whole world can be read. City lights (session 6) will need a toggle or a darker night.
- **Fixed after the device review: too many alerts.** Every tier-A disaster was toasted, and a fast deep-time run logs about one notable disaster per kind per tick. Only historic events alert now (`src/app/alerts.ts`, unit-tested); all still go to the event log.
- **Hypsometry** (12 seeds): too much land below 200 m (35–41 % vs 22–30 %), median and mean a little low, above 3 km slightly high, endorheic land low (7–12 % vs 15–22 %). Session 9, on the 100-world batch.
- **Dry interiors**: generated worlds average 0.40 of the coast's rain 1,500–2,500 km inland (band ≥ 0.45; the flat test continent gets 0.62–0.72). Monsoons and meridional eddy flux are not modelled.
- **Supercontinent cycle is churny**: 11 of 12 seeds form and break up within ~1 Gyr and the average time assembled is in band, but many assemblies last only one 50 Myr checkpoint, and any change anywhere reshuffles each seed's history. Session 9: tune `MANTLE_STEER`, `SUTURE_CONTACT` and the rift heat on the batch.
- **Quake rate fixed this session**: DESIGN's session 1 law `10^(4.5 − M)` gave 4,000 times fewer quakes than Earth; now `10^(8.1 − M)` (~130 M6+ a year). Quakes were only counted at geologic ticks, so world state and fingerprints did not change.
- **Flood basalts warm without adding CO₂** (a transient forcing): adding their CO₂ pushed the median above 1,000 ppm and ended every ice age. Revisit with a slower carbon reservoir in session 9.
- **Phone-low look**: no displaced normals and blocky shelf edges at coarse cell sizes ([phone shot](docs/screenshots/m2/m2-phone-natural.png)); judge it on the real Pixel.
- **Test methods changed** (tests/unit/continents.test.ts, session 2): lowland and < 1 km judged as means over three checkpoints with per-checkpoint floors; "several land masses" at one of three checkpoints; assembly judged at size S over many seeds. The recycled-share sanity cap in `climate.test.ts` went from 0.6 to 0.7 because its test continent runs pole to pole (generated worlds read 33–36 %).
- **A cell below sea level is sea** even when no strait reaches the ocean. Such inland seas silt up over time; low dry lakes like the Caspian are not modelled.
- **Vegetation is still the interim rule** (barren until 500 Myr after the oceans). Session 4 (life) replaces it.
- The **"first people" start** fast-forwards 4 Gyr: 87 s at S and 177 s at M before the M2 systems; likely slower now. Options: a coarser geologic tick before oceans, or climate every 3–4 ticks once stable. Measure on the devices first.
- **Fixed late in session 2: the drawn state was incoherent between climate steps.** Climate and hydrology are a lag-1 job every second tick, but frames drew the current elevation under them: 35–50 % of land cells' drawn river paths ended mid-slope, 10–15 % of land showed a sea biome, and the inspector could say "Reef" at 2 km depth. The earlier tests passed only because they checked settled, climate-tick states. Frames and the inspector now draw the terrain the applied climate was computed from (`world.shown`, display only; DESIGN §3.0), 2.5–5 Myr behind the clock in deep time. A loaded world draws its current fields until the next climate result.
- **Fixed late in session 2: a flyover over high land could not show the sky.** With exaggeration the camera sits 40–60 km above the sea-level sphere, where the horizon dips ~7°; the 77° tilt cap and 38° field of view kept the horizon just out of frame. The cap near the ground is now 87°. The first flyover check judged colour and passed on cloud and ocean texture; it now casts rays.
- **Fixed late in session 2: the hover tooltip went stale** after a fly-to or during auto-spin (a flyover over a mountain said "Deep ocean"). It now re-picks under a still cursor whenever the view moves.
- **City lights** are a hook only: `cityLights()` returns 0 until settlements exist (session 5/6).

## Deploy

GitHub Actions (`.github/workflows/deploy.yml`) deploys `main` to <https://trombonesensei.github.io/worldgen/>. Session 1's deploy (run 49250555043): typecheck, unit tests and build passed on GitHub's runner, and the `github-pages` deployment reported success at that URL. The sandbox cannot reach github.io, so the live page itself was checked only through the workflow result.

Branches: work happens on `claude/charming-allen-xi6i2k` and is pushed to `main` at the end of a session. The first push to the empty repository made `claude/charming-allen-xi6i2k` the default branch; the sandbox cannot change repository settings, so set the default back to `main` in Settings → General if you want it.

## Next

**Next session: 4, Opus, high effort — life (DESIGN §3.6).** Keep it a separate session: it is new simulation with determinism risk. Before starting, send the device numbers still wanted: Pixel 9a and Chromebook fps with the Tectonics and Weather presets, and the Chromebook dips from session 2. Paste: "Read PROGRESS.md and continue."

New layers from session 4 on (species ranges, and later peoples, borders, cities) plug into `render/layers.ts` plus a colorizer in `worker/layerdata.ts` (DESIGN §5.5).
