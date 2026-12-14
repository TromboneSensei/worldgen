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

## Where things stand (end of session 2)

**Session 2 is finished: Parts A, B and C are built.** Every M2 "done when" item that this sandbox can check is met and tested (table below). The one it cannot check is the frame budget on the two real devices. **So neither M1 nor M2 is claimed done** until the Chromebook and Pixel 9a numbers come back (see "To close M1 and M2"). Deployed to `main` (the live site) from `claude/charming-allen-xi6i2k`.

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
| Within the frame budget on both device tiers | ❓ **needs the devices** | Software GL only here. Dynamic resolution and tiers exist; clouds are cheaper on phones (coarser shell, no cloud shadows). |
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

Both milestones now wait only on device numbers. **Please open the live site on the reference Chromebook and on the Pixel 9a, let it run (auto-spin on the whole globe), press `D` (or More → Detail) and send:**
1. fps and frame time (ms);
2. the chosen tier (and the auto tier, if they differ);
3. if you can, the same after zooming to a low tilted view (scroll or pinch in, right-drag or two-finger drag up to tilt).

With those, `REFERENCE_KERNEL_MS = 80` and `REFERENCE_GPU_MP_PER_MS = 1.5` (estimates) get recalibrated and the budget is judged at the auto-chosen detail level.

## What exists

- `src/sim/`: the simulation, browser-free and deterministic: geodesic grid, xoshiro128** streams, fdlibm-style math, world state, plate-frame tectonics with sutures, energy-balance climate with seasons, PET and four-axis biomes, winds, moisture and recycling, stream-power erosion and sediment routing, priority-flood hydrology with water-balance lakes, carbon cycle and ice ages (`carbon.ts`), disasters (`disasters.ts`), scheduler, fingerprint, save format (WGEN + JSON header + typed arrays), events, settings and world codes, decisions, tech web.
- `src/worker/`: sim worker (paced play, fast-forward, frames every ≥ 80 ms as transferable buffers), helper workers (climate and hydrology jobs over MessageChannels), mesh worker, CPU bench.
- `src/render/`: WebGL2 globe on three.js: CDLOD terrain patches (`cdlod.ts`) with an exact GPU cell lookup (`lattice.ts`), domain-warped displaced relief and its JS mirror for picking (`terrain.ts`), occluder and placeholder planet, dynamic resolution (`dynres.ts`), natural colour with seasons plus 6 data modes, cloud shell and cloud shadows, atmosphere, stars, rivers, crisp lakes, disaster markers, the city-light channel, grab-the-globe camera.
- `src/sim/landstats.ts`, `scripts/worldstats.ts`, `scripts/mapdump.ts`, `scripts/map2png.py`: Earth-target diagnostics and maps (session 2).
- `src/app/`: device probe and tiers, controller, IndexedDB storage, layout model, signals store, interfaces for later sessions (narrator, sound, exporter, alerts, snapshots).
- `src/ui/`: Preact shell. Desktop docks (drag to re-dock, resize, collapse, remembered); compact mode with bottom sheets, full pages and the back gesture; help overlay; tooltips; toasts.
- `public/`: manifest, icons. `scripts/sw-plugin.ts` writes the service worker (precache of every built file). The app runs without it (the e2e checks that).
- `.github/workflows/deploy.yml`: typecheck, unit tests, build, deploy `dist/` to Pages on `main`.

## Tests

- `npm test`: 22 files, 123 tests (+1 long test, skipped by default). Last run (end of session 2): all pass. New this session: carbon cycle (8), disasters (7), render/pick agreement (4: 10,000 rays across five stress worlds for each of ×1, ×10, ×50 and drained), stress worlds to 1 Gyr with M2 invariants (11), drawn-state coherence (`display.test.ts`), rivers reach the sea or a basin, PET/GDD5 and biomes-match-climate.
- `npm run test:long`: long determinism checkpoints (S size: 100 kyr, 1 Myr, 250 Myr, 1 Gyr; 0, 1 and 3 helper workers). Last run (end of session 2, after the last simulation change): 5 pass, 84 s.
- `npm run e2e` (needs `npm run build` and Playwright; software GL unless `HARDWARE_GL=1`; `MILESTONE=m2` writes to `docs/screenshots/m2/`). Last run (end of session 2, the deployed build): 93 pass, 0 fail. New: three tilted-flyover checks (geometric). The compass check now waits for the camera ease to settle (it runs on frame time, and software-GL frames with clouds take ~0.5 s).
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

**Milestone 2** (`docs/screenshots/m2/`): [clouds](docs/screenshots/m2/m2-natural-clouds.png) · seasons [June](docs/screenshots/m2/m2-season-jun.png), [September](docs/screenshots/m2/m2-season-sep.png), [December](docs/screenshots/m2/m2-season-dec.png) · [ice age](docs/screenshots/m2/m2-ice-age.png) · [cloud shadows, low sun](docs/screenshots/m2/m2-cloud-shadows-low-sun.png) · [planet readout (CO₂, ice, disaster counts)](docs/screenshots/m2/m2-planet-now.png) · [disasters in the event log](docs/screenshots/m2/m2-events-disasters.png) · modes: [temperature](docs/screenshots/m2/m2-mode-temperature.png), [rain](docs/screenshots/m2/m2-mode-rain.png), [biomes](docs/screenshots/m2/m2-mode-biomes.png) · [tilted flyover](docs/screenshots/m2/desktop-1366x768-flyover.png) · [close-up](docs/screenshots/m2/desktop-1366x768-closeup.png) · [phone](docs/screenshots/m2/m2-phone-natural.png) · e2e set: [1366×768](docs/screenshots/m2/desktop-1366x768.png), [1920×1080](docs/screenshots/m2/desktop-1920x1080.png), [phone 412×915](docs/screenshots/m2/phone-412x915.png), [phone landscape](docs/screenshots/m2/phone-915x412.png) · Part A before/after: [desktop](docs/screenshots/m2/after-desktop-globe.png), [phone](docs/screenshots/m2/after-phone-globe.png) · [e2e-report.json](docs/screenshots/m2/e2e-report.json)

**Milestone 1** (`docs/screenshots/m1/`, session 1): [1366×768](docs/screenshots/m1/desktop-1366x768.png) · [close-up](docs/screenshots/m1/desktop-1366x768-closeup.png) · [phone](docs/screenshots/m1/phone-412x915.png) · [e2e-report.json](docs/screenshots/m1/e2e-report.json)

## Known issues and honest notes

- **Device speed is unmeasured** (see "To close M1 and M2"). Dynamic resolution and tiers exist, but nothing has run on the real devices.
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

**If the device numbers show both tiers within budget, M1 and M2 are done and the next session is 3: Sonnet, high effort — visual modes and flat maps (plan in DESIGN §5.5). Paste: "Read PROGRESS.md and continue."**

**If either device misses its budget, the next session is another Opus, high effort, for performance only:** recalibrate `REFERENCE_KERNEL_MS` and `REFERENCE_GPU_MP_PER_MS` from the numbers, then cut cost where the device is slow (cloud octaves and shell, terrain `lodPx`, normals tier, dynamic-resolution floor), re-run the suites and re-deploy before session 3.
