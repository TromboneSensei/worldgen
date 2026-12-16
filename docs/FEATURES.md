# Worldgen — what has been built (synopsis for reviewers)

*State of the `claude/charming-allen-xi6i2k` branch, December 2026: milestones 1–4 plus the session-4 review (stages A, B, C). Milestone 5 (peoples) is not started.*

Worldgen is a deterministic planet-and-history simulator that runs in the browser. A seed and a few sliders make a planet. The planet forms molten, cools, grows plates and continents, gets oceans, climate, rivers and ice ages, is hit by asteroids and supervolcanoes, grows life that evolves into thousands of species over its history (tens to a few hundred alive at any one time), and may produce a sapient species. All of it is drawn on a 3D globe (or flat map) that you can spin, zoom to a tilted flyover, inspect and layer. The same seed and settings always give the same world, bit for bit, on any machine and any number of worker threads.

- **Live site:** <https://trombonesensei.github.io/worldgen/> (deployed from `main` by GitHub Actions)
- **Design contract:** [`DESIGN.md`](../DESIGN.md) — the rules, with every deviation recorded and reasoned (§3.6a, §11)
- **Status and evidence:** [`PROGRESS.md`](../PROGRESS.md) — "done when" tables item by item, measured numbers, honest gaps
- **Screenshots:** [`docs/screenshots/m1` … `m4`](screenshots/)

Legend: ✅ built and tested · 🔌 interface or hook in place, used by a later milestone · ⏳ planned (milestone 5–9)

---

## 1. Ground rules the code is held to

The order of priority is correctness and determinism, then believable emergence, then beauty and clarity, then breadth, then speed.

These **kill criteria** are enforced by tests (`tests/unit/forbidden.test.ts`, `determinism.test.ts`, `stress.test.ts`, `life.test.ts`, the e2e suite):

- **Determinism**
  - No `Math.random`, `Date.now` or clock reads anywhere in `src/sim/**` (a test scans the source).
  - Engine-dependent maths goes through `dmath` (fdlibm-style `sin`, `exp`, `log`, `pow` … written in JS), so results don't depend on the JS engine.
  - The same seed and settings give the same state fingerprint inline, with 1, 2 or 3 helper workers, and after save and reload.
- **Physical sanity**
  - No negative population.
  - No species in a climate it can't survive, checked at the start *and* end of every tick.
  - No city before a food surplus, and no tech without its requirements. Both are validated in the data model now; they bite when peoples arrive.
- **Performance**
  - Frame time ≤ 16.7 ms on desktop and ≤ 33 ms on a Pixel-9a-class phone.
  - The UI thread is never blocked for more than 50 ms by the app's own work, and input latency stays under 100 ms. The simulation runs in workers.
- **The globe must not look flat:** displaced relief with height exaggeration, and an atmosphere.

---

## 2. Technology and architecture ✅

| Piece | What it is |
|---|---|
| Stack | TypeScript (strict), Vite, Preact + signals, three.js (WebGL2, GLSL 3), Vitest, Playwright |
| Simulation | `src/sim/` — pure, browser-free, deterministic; can run in Node (scripts and tests do) |
| Workers | `sim.worker` (owns the world, paced play and fast-forward, sends frames as transferable buffers at most every 80 ms), `helper.worker` ×N (lag-1 climate and hydrology jobs over MessageChannels), `mesh.worker` (terrain meshes), CPU bench |
| Rendering | `src/render/` — globe, CDLOD terrain, shaders, layer system, flat-map projections, camera, beacons |
| UI | `src/ui/` — Preact shell; `src/app/` — controller, signal store, shell model, clock, storage, tiers, probe |
| Persistence | IndexedDB worlds and snapshots; binary save format (`WGEN` magic + JSON header + typed arrays), now format 3 (with life); older saves load with defaults |
| Offline | Web manifest, icons, and a generated service worker that precaches every built file. The app also runs without it, which the e2e checks. |
| Deploy | `.github/workflows/deploy.yml`: typecheck → unit tests → build → GitHub Pages, on every push to `main` |
| Size | ~21,700 lines of TS/TSX in `src/` (sim ~9,200, render ~5,300, UI ~3,200, workers ~2,250, app ~1,800) |

**Deterministic dataflow.**
- Every random draw is a hash of (stream, entity, place, tick) or comes from a named xoshiro128\*\* stream, so iteration order can't change results.
- Expensive, pure jobs (climate and hydrology) are submitted at tick *k* and applied at tick *k + 1* ("lag-1"). In single-worker mode they run inline; in multi-worker mode they run on helpers. The dataflow graph is identical, so the results are identical, without SharedArrayBuffer.
- The fingerprint hashes the world state: fields, plates, life tables, O₂ and the occupancy entries.

**Device tiers** (`src/app/tiers.ts`, chosen by a startup probe of CPU and GPU, and overridable in the Device panel): phone-low, phone-mid, phone-high, desktop-low, desktop-mid, desktop-high. Each sets:
- the default world size (XS → XL);
- the terrain LOD pixel target, surface normals and maximum pixel ratio;
- the number of helper workers;
- the atmosphere quality and cloud shadows;
- the target fps (30 or 60);
- the particle count for wind and current flows;
- caps on how many overlays can draw at once.

Dynamic resolution (`dynres.ts`) holds the frame budget.

---

## 3. World creation ✅

- **Seed:** 8 Crockford base-32 characters. The whole world (seed, size, start, preset, sliders) packs into a shareable **world code** in the URL hash (e.g. `#TESTWR1D-AC000R8PD2N`). The code chip in the top bar copies a link.
- **World sizes** (geodesic icosahedral grid): T, XS (10,242 cells), S, M (40,962), L, XL. Exact grid construction in DESIGN §1.1.
- **Start points:**
  - **Molten** (from t = 0);
  - **First life** (fast-forwards to when life begins);
  - **First people** (fast-forwards ~4 Gyr; peoples themselves arrive in milestone 5).
- **Presets:** Realistic, Fantasy, Alien, Random (sliders drawn from the seed), Custom.
- **Sliders:** ocean, planet size, gravity, axial tilt, day length, suns (1–3), moons (0–4), harshness, magic, oddness.
  - Oddness can give alien biochemistries: ammonia life (−60…20 °C) or sulfur–silicon life (60…140 °C).
  - Magic is carried for later milestones 🔌.
- **New world** (N), **Random**, **Create world**; save and load in Saved worlds.

---

## 4. Planet simulation ✅

### 4.1 Time and the scheduler
- Years are a float64 count; ticks land on whole years. Deep time ticks every **2.5 Myr**, and climate is solved every second tick.
- Eras: Formation → Geologic (crust solid) → Biologic (first life) → Historic (first people ⏳).
- Systems are scheduled by next-due tick with a fixed tie order: disasters, tectonics, erosion, climate, hydrology, life, peoples ⏳, legends ⏳.
- The driver "advances to year T"; wall-clock time only decides when it yields, never what a tick computes.

### 4.2 Tectonics (`tectonics.ts`, ~1,400 lines)
- **Plates:** plate-frame motion on the sphere; continental cratons (warped ellipses); volume-conserving collisions with crustal flow; oceanic spreading at ridges; subduction arcs; ragged rifts; hole healing.
- **Sutures:** plates weld along locked continent–continent boundaries.
- **Supercontinent cycle:** a mantle downwelling steers continent-bearing plates together, and moves 90° at each breakup (orthoversion). Rift heat comes from oceanic area plus continental insulation, with a plate-count floor.
- **Measured:** 11 of 12 seeds form *and* break up a supercontinent within ~1 Gyr, assembled 27 % of the time on average (Earth band 15–30 %). They have 5–8 major plates.
- **Events:** `rift`, `suture`, `supercontinent_formed`, `supercontinent_broke`, `first_land_emerges`, `crust_solidified`, `oceans_formed`.

### 4.3 Erosion and sediment
- Stream-power erosion (√Q·S) on a drainage tree rebuilt every tick, graded to the open sea, with a sub-grid relief term.
- Sediment is routed down rivers to deltas, shelves and silting inland seas, with a deep-sea share as the continental-volume sink.

### 4.4 Climate (`climate.ts`)
- **Energy balance:** an energy-balance model with seasons (axial tilt, sun declination, day length, multiple suns), ice–albedo feedback, and planetary scaling (gravity, size, rotation).
- **Water:**
  - moisture transport solved by downwind-ordered Gauss–Seidel sweeps;
  - orographic rain and rain shadows;
  - **moisture recycling** over land with Budyko evapotranspiration;
  - Hargreaves PET.
- **Carbon cycle** (`carbon.ts`): volcanic outgassing against silicate weathering, CO₂ forcing 5.35·ln(C/280), orbital forcing, glaciations (1–5 per world over 600–2,000 Myr).
  - Land-ice volume is taken from the sea, so sea level falls in ice ages (5–56 m).
  - Plants on land cool the world by speeding weathering: CO₂ drops about an order of magnitude once land plants spread.
- **Biomes:** a four-axis classification (GDD5, P/PET aridity, coldest month, seasonality) into **22 biomes**. The land biomes include ice sheet, tundra, boreal, temperate forest, temperate rainforest, Mediterranean, savanna, tropical seasonal forest, tropical rainforest, deserts, alpine, wetland, barren rock and lava. The rest are sea classes and lakes.
- **Climate zones:** simplified Köppen.
- **Winds:** surface wind field, animated on the globe.

### 4.5 Hydrology (`hydrology.ts`)
- Priority-flood drainage; every river reaches the sea or a closed-basin floor (tested on generated worlds, stress worlds and what the globe draws).
- Water-balance lakes; endorheic basins; sea ice; lake ice.

### 4.6 Ocean currents (`currents.ts`, display model)
- A barotropic stream-function solver driven by wind-stress curl. It gives gyres and western boundary currents.
- They are animated on the globe and flat map. They don't feed back into climate (stated in PROGRESS).

### 4.7 Disasters (`disasters.ts`)
- **Impacts** with craters (and tsunamis at sea), **supereruptions** with calderas, **flood basalts** (warming), **earthquakes** (Earth-catalogue rate, ~96 M6+ per year), **tsunamis**, **droughts**.
- Each is seeded per tick, placed on the globe as a marker, logged as an event, and counted in the World panel. Only historic ones raise alerts (one per 30 s at most).
- **World death** rule: a world can die (`world_death`).

### 4.8 Display coherence
- Frames and the inspector draw the terrain snapshot the applied climate was computed from (`world.shown`). So rivers, coasts and biomes on screen always describe one moment.
- This is tested at odd and even ticks (`display.test.ts`).

### 4.9 Earth-target diagnostics
- `scripts/worldstats.ts` measures 12 seeds against Earth bands: land fraction, hypsometry, endorheic share, lakes, recycling, inland rain, supercontinent time, biome shares, disaster rates and plates.
- The table is in PROGRESS. Where things are out of band, it says so (lowland too high, endorheic too low, dry interiors). Tuning is session 9's 100-world batch ⏳.

---

## 5. Life simulation ✅ (milestone 4, `src/sim/life/`, ~2,200 lines)

- **Region grid:** life runs on a coarser grid (f/4: 642 regions at XS, ~2,560 at M), with climate per habitat (marine, freshwater, land; air uses land).
- **Origin:**
  - The first life is a marine producer in a warm shallow sea, in a biochemistry window set by oddness.
  - **Life can begin again** (`life_returned`) if a total extinction wipes everything out on a living world.
- **Species table** (structure-of-arrays):
  - **Lineage and history:** parent, birth year, death year and cause, origin and the event that caused it.
  - **Basic traits:** kingdom (microbe, plant, fungus, animal) and realm (marine, freshwater, land, air).
  - **Trophic role:** producer, decomposer, herbivore, omnivore, carnivore or apex.
  - **Ecology:** log body mass; temperature and precipitation optima and tolerances; dispersal; reproduction.
  - **Mind and use:** intelligence, sociality, manipulator, domesticability.
  - **Appearance:** pigment, body plan, biochemistry.
  - **Population:** peak population.
- **Ecology:**
  - Miami NPP plus marine shelf and upwelling terms.
  - Five energy pools per (region, habitat): sunlight, detritus, plants, meat, top meat.
  - 10 % passes up each trophic level, and shares inside a pool go as fitness³.
  - Kleiber equilibrium populations with a lagged update and a minimum viable population.
- **Fitness and the lethal rule:** a Gaussian fit to temperature and precipitation; lethal beyond 2.5 tolerances.
- **Dispersal:** up to six hops a tick, with crossing rules per realm. Fliers cross four regions; marine species never cross land; freshwater species are captured via rivers.
- **Speciation:**
  - **Allopatric:** union–find on the occupied regions, with gene flow; isolated for 1.5 Myr. The cause is recorded: a rift or suture event, plates carrying populations apart, or a geographic barrier.
  - **Ecological and background splits**, with a per-guild diversity brake.
  - **Adaptive radiations** after mass extinctions.
- **Adaptation:** temperature optima drift toward the range mean.
- **Extinction:**
  - **Causes:** climate, energy (starved), habitat lost, impact, volcanism, decline (background), world death.
  - **Disaster kills** follow a curve on impactor size, with vulnerability weighted by kingdom, size and range.
  - **Mass extinctions** are detected (≥ 35 % lost within 7.5 Myr) and linked to their disaster events.
- **Transitions** (once-per-world firsts, gated and timed): seaweed, multicellular animals (O₂ ≥ 0.2), land plants, land decomposers, land animals, freshwater, flight. Each reopens if its product dies out.
- **O₂:** a sink model gives a Great-Oxidation-like delay, then a rise to ~1 PAL. Body size is capped by O₂ and gravity (`M_max = 10^(4+2·O₂)/g²`), and Cope's rule applies.
- **Plants own the land:**
  - Plant cover and pigment are life's.
  - Climate albedo, evapotranspiration, weathering and carbon read them; a lifeless world has bare rock.
  - Natural colour tints land by the producers' pigment, so alien worlds get alien vegetation colours.
- **Intelligence → sapience:** I ≥ 0.8 flags a species sapient and logs `sapience`. Minds are rare and late: TESTWRLD (size M) gets one at ~2.74 Gyr and LIFE0001 at 3.6 Gyr. None of the 12 seeds in the life sweep has one by 2.5 Gyr.
- **Names:** genus + epithet from a seed-derived scholar phonology. The epithet describes the species' most distinctive trait, and names are unique per world.
- **Events:** `first_life`, `life_returned`, `first_land_life`, `first_animals`, `first_land_animals`, `first_flight`, `adaptive_radiation`, `mass_extinction`, `sapience`.
- **Measured, per seed** (more in PROGRESS):
  - ~35–440 living species at a time, 2,500–5,700 ever by 2.7–4 Gyr;
  - 2–4 mass extinctions per 4 Gyr (after the stage-A tuning);
  - all 12 sweep seeds get life, animals and land life.
- **Performance:** the life tick is ~12 ms at XS. That is over its 5 ms budget (stated in PROGRESS), but it runs in the worker.

---

## 6. The globe and rendering ✅

- **Terrain:**
  - CDLOD patches with an exact GPU cell lookup (`lattice.ts`) and domain-warped displaced relief.
  - Height exaggeration from ×1 to ×50 (E / Shift+E).
  - "Drain the oceans" (O).
  - Render and pick agree: 10,000 rays across five stress worlds at ×1, ×10, ×50 and drained.
- **Look:**
  - natural colour with animated seasons (snow line, autumn colour, sea and lake ice, sun declination);
  - a cloud shell drifting with the wind, plus cloud shadows on desktop-mid and up;
  - atmosphere;
  - stars that fade out in a daylit sky;
  - crisp glinting lakes;
  - a soft night-side fill so the whole world reads;
  - a city-light channel 🔌 (empty until settlements).
- **Occluder and placeholder planet:** no stars through the planet, and a smooth fade-in.
- **Camera:**
  - A quaternion "grab the globe" trackball: the grabbed point stays under the finger or cursor (≤ 4 px, measured 0.04 px).
  - Inertia; wheel zoom toward the cursor; right-drag or Shift-drag to pan and tilt.
  - A tilted flyover down to ~40 km, with sky in view. Double-click flies to a spot. North-up (U).
  - **Touch:** one finger orbits, a pinch zooms, two fingers pan and tilt, a twist rotates, a tap inspects, a long press opens the full inspector. Touch events are timestamped so taps survive slow frames.
- **Flat maps:** four projections (Equal Earth, the default; Mollweide; equirectangular; Robinson), drawn per pixel by an inverse projection. They pan with wrap, zoom to 80×, pick and inspect, and cross-dissolve with the globe (M).
- **Dynamic resolution and frame stats:** fps, frame time, worst frame, draw calls and triangles, shown in the Device panel.

---

## 7. Layer system ✅ (milestone 3; `render/layers.ts` + `worker/layerdata.ts`)

One registry draws every visual mode. A new layer is a definition plus a colorizer, with no special-case shaders. A unit test checks that every layer has a legend, an inspector row and a known kind.

- **9 base maps** (keys 1–9): Natural, Elevation, Relief, Ocean depth, Temperature, Rain, Biomes, Climate zones, Plates.
- **Overlays** (any number, with opacity sliders; Shift+1–9 toggles them):
  - **Physical:** rivers, lakes, ice and snow, contour lines, crust type, plate tint, plate boundaries by type, plate-motion arrows, volcanoes, earthquake zones.
  - **Climate:** temperature tint, rain tint, climate-zone tint, biome tint, cloud cover, isotherms (0, 10, 18 °C), **animated wind flow**, **animated ocean currents**.
  - **Life:** species richness, vegetation (in the plants' own colour), food chains (top trophic level), the selected species' range (a density heat map) and range outline, **Life on the map** (§8).
- **Kinds:**
  - fill (texture);
  - line (instanced mesh);
  - glyph (instanced markers);
  - flow (CPU-advected particle trails);
  - shader bit.
- **Tier caps** limit how many of each kind draw at once. Layers over the cap are listed, not silently dropped.
- **Built-in presets:** Natural, Physical map, Tectonics, Climate story, Water and ice, Weather, Life, Species range. User presets can be saved and deleted.
- **Legends** for every base and overlay: ramps drawn from the shader's own tables, swatches, glyphs.
- **"This layer" inspector rows** for the base and each overlay at the clicked place.
- Layer state persists, with a migration that adds new default layers once to older saved settings.

---

## 8. Life on the map ✅ (session-4 review, stage B; `worker/lifeview.ts`, `render/beacons.ts`)

- **Population hubs:**
  - For each region and group, the species with the most biomass per km² gets 1–6 dots, coloured by kingdom and pigment. The groups are sapient, animals, plants, fungi and microbes.
  - Animal and sapient hubs keep a minimum on-screen size, so they show from orbit. Plant, fungus and microbe hubs are scenery that appears as you zoom in.
- **Forests:** canopy clumps where plant cover is dense and the top land plant is woody. The inspector names it scrub woodland, forest or tall forest.
- **Sapient beacons:** every living sapient species, and the selected species, get a pulsing ring at the heart of their range. It stays the same pixel size at every zoom. Each has a clickable gold "✦ name" label and a **migration trail** (broken on range splits).
- **Extinction cues:**
  - A red pulse marks where a followed or sapient species died out.
  - A screen-edge flash marks a sapient loss or a mass extinction.
- **Cost:** rebuilt at most ~3×/s, 12–15 ms in the worker at ~6,700 hubs.
- This is the path that settlements, borders and industrial glow will use ⏳.

---

## 9. Interface ✅ (redesigned in stage C)

### 9.1 Desktop shell
- **Top bar:** world name, world-code chip (copy link), **Search** (Ctrl/Cmd-K), hide controls (eye), New World.
- **Labelled icon rail:** World (globe), Layers, Life (double helix), Events (scroll), Inspect, Tech, Saves, Device, Tree of life, Help. Every button has an icon and a word.
- **One drawer at a time** on the left, so the world stays visible. It is resizable (280 px to 42 % of the width), and a second click closes it.
- **Pinned panel:** Shift-click any rail button, or use a panel's pin, to keep a second panel open on the right.
- The globe **re-centres** in whatever space the drawer and pin leave (camera view offset), and never resizes.
- **Full-screen workspaces** (tabs between them; Esc closes):
  - **Species atlas:** a kingdom strip, then the list and the record side by side.
  - **Tree of life:** see §9.4.
  - **Timeline:** see §9.4.
  - **Tech web** and **Saved worlds**.
  - Atlas and tree have **"Show on world"**: it closes the workspace, opens Life and flies to the species.
- **Floating inspector card** next to the clicked place, with a dot that tracks the place as the globe turns.
- **Command palette** (Ctrl/Cmd-K) finds and runs panels, workspaces, base maps, overlay toggles, time and view commands, and species by name.
- **Hide controls** (F): only the world, its labels and a restore button remain.
- **Hover tooltip:** biome, height or depth, temperature, rain.
- **Toasts and alerts** for historic events only, with a 30 s cooldown. Life's firsts and the first mind always alert.
- **Help overlay** (?): every shortcut.
- **Keyboard:**

  | Keys | Action |
  |---|---|
  | Space | Play or pause |
  | + / − | Faster or slower |
  | . | Step one tick |
  | N | New world |
  | W / L / B / V / I / T / D / S | World, Layers, Life, Events, Inspector, Tech, Device, Saves |
  | Shift+B | Tree of life |
  | F | Hide controls |
  | G | Focus the globe |
  | Arrows, PgUp / PgDn, U | Orbit, zoom and north-up (globe); pan, zoom and reset (flat map) |
  | 1–9 / Shift+1–9 | Base maps / overlay toggles |
  | M | Globe or flat map |
  | O | Drain the oceans |
  | E / Shift+E | Height exaggeration up or down |
  | Ctrl-K | Command palette |
  | ? | Help |
  | Esc | Close, in order: help, hidden controls, workspace, card, overlays |

### 9.2 Phone shell (compact mode, below 760×520)
- A bottom navigation bar (World, Layers, Life, Events, More) with 56 px targets.
- **Bottom sheets** with peek, half and full snap points, drag and velocity snapping. The sheet sits inside a wrapper, so the time and navigation bars stay usable.
- Full-screen pages and workspaces (the tree of life runs vertically, with time down the screen).
- **The Android back gesture** closes sheets, pages and workspaces through history entries.

### 9.3 Panels
- **World:** seed, start, preset, the ten sliders, simulation detail (world size), Create and Random; planet readouts (CO₂, ice, disaster counts).
- **Layers:** base picker, overlays grouped Physical / Climate / Life with opacity sliders, legends, presets (built-in and user), flat-map projection and lighting.
- **Life:**
  - living and ever counts, per kingdom, O₂;
  - "Atlas" and "Tree of life" buttons;
  - **species browser:**
    - search;
    - filters for status, kingdom, realm and diet;
    - more filters for body mass, age, intelligence and population;
    - eight sort keys, in either direction;
    - a virtual list with kingdom icons and trends;
  - **species record:**
    - name with the epithet's meaning; kingdom, realm and diet;
    - population and trend with a sparkline;
    - range ("Show" flies to it);
    - origin and extinction with causes linked to events;
    - a clickable ancestry chain and descendants;
    - traits in words;
    - "To a future people": crop, timber, herd animal, mount, fishable, companion, dangerous and so on.
- **Events:** the full log (virtualized). Species and places in events are links.
- **Inspector:** the place's biome; altitude or depth; mean temperature and seasonal swing; precipitation; river flow; lake depth; wind; ice cover; plate, crust and crust age; setting; mana. Then "Life here" (most numerous species, as links), forest type, and "This layer" rows.
- **Tech web:** all 94 technologies, searchable and filterable by branch, with the validation status shown.
- **Saved worlds:** save, load and delete (IndexedDB).
- **Device:** detected family, cores and memory, CPU and GPU scores, auto tier, overrides (tier, world size, pixel ratio, helper workers), live frame time, worst frame, render-call time, draw calls and triangles, sim tick time, startup time.

### 9.4 Tree of life and timeline
- **Tree of life** (`ui/tree.tsx`, `app/treelayout.ts`):
  - Every species that ever lived, on one wide canvas. Only the visible rows are drawn; a 3,500-species layout takes 3–4 ms.
  - **Lines:** coloured by kingdom, width by peak population.
  - **Marks:** end marks by cause, red mass-extinction bands, a gold ✦ on sapient species, names when rows are tall enough.
  - **Interaction:** zoom, Fit, click for the record, double-click to fold a clade, "Living lineages only", hover tooltip.
  - **Stats pane:** species ever, living, mass extinctions, per kingdom, and how they ended.
- **Timeline:**
  - Filters for life, planet and disasters, plus "Historic only".
  - An event strip across the whole history.
  - Milestone cards for the moments the clock slows for. They open at the newest moment, and impacts show their size.
  - The full event log below.

### 9.5 Time controls and the era-aware clock (`app/clock.ts`)
- **Speeds:** 100 kyr/s, 1 Myr/s, 5, 20, 50 and 100 Myr/s, and Max (fast-forward). Play, pause and step are on the time bar with the year and the era.
- **Physics rates are never compressed:** a Myr of tectonics is a Myr at any speed, and the globe morphs smoothly between frames.
- **Once a sapient species has ever lived, the fastest speed is 1 Myr/s.** The Faster button switches off and a toast explains why, so a people's history doesn't pass inside one frame.
- **Auto-slow** (on by default): a historic moment drops the clock to 1 Myr/s for 6 s with a "moment" chip, then returns to the chosen speed. The moments are:
  - first life, life returned;
  - land life, animals, land animals, flight;
  - mass extinction;
  - sapience;
  - supercontinent formed or broke;
  - impacts of 10 km or more;
  - first people, farming and city.

  Any speed change by the person cancels the slow-down.
- Milestone 5 adds kyr/s and slower steps with the peoples' 1-year tick ⏳.

---

## 10. Interfaces for later milestones 🔌

- **Decision interface** (`sim/decisions/`):
  - typed `DecisionRequest` / `DecisionOption` / `DecisionResponse` for actors (band, tribe, polity, culture, person, species);
  - a `DecisionBroker`;
  - a deterministic `UtilityAgent` with weight functions;
  - a `ReplayAgent` (replays recorded choices);
  - a read-only `WorldView`.

  Every future choice made by a people goes through it, so AI or player agents can be swapped in without touching the simulation. It is unit-tested.
- **Tech web data model** (`sim/tech/`):
  - **94 technologies** in 13 branches: agriculture, crafts, metallurgy, construction, writing, society, sailing, military, science, electrical, orbital, arcane, biotech.
  - 8 eras: Stone Age → future.
  - Requirements, difficulty, fragility (techs can be lost).
  - A validator, which every build passes: no duplicate ids, no unknown requirements, no cycles, arcane techs need magic, and the food-surplus gate. Only farming, herding *or* fishing can found settlements, and every tech that needs settlements or a chiefdom requires one of them.
  - Tech decisions. Discovery starts in session 6 ⏳.
- **Reserved event types:** `first_people`, `first_farming`, `first_city`, `tech_acquired`, `tech_lost`, `war_declared`, `battle`, `peace`, `polity_founded`, `polity_collapsed`. Events carry `causes` links and a `tier` for alerts.
- **App interfaces** (`app/interfaces.ts`): `Narrator` (a template narrator is implemented and used for toasts), `SoundEngine`, `MoodSource`, `Exporter`, `FollowSubscription`, `AlertCenter`, `SnapshotStore`. These are for the chronicle, soundtrack, exports and follow mode ⏳.
- **History model locked** (DESIGN §2.6) and **name references** (§3.8) for languages.

---

## 11. Testing and verification ✅

| Suite | Size | Last result |
|---|---|---|
| `npm test` (Vitest) | 33 files, 236 tests (+13 long, skipped by default) | all pass |
| `npm run test:long` (determinism and the life sweep) | 17 tests: size S to 1 Gyr with 0, 1 and 3 helper workers; 12 seeds to 2.5 Gyr | all pass (523 s) |
| `npm run e2e` (Playwright, software GL) | 193 checks across desktop (1280×720, 1366×768, 1920×1080), phone portrait and landscape, gestures, layers, life | 193 pass, 0 fail (`docs/screenshots/m4/e2e-report.json`) |

The unit suite covers:
- **Foundations:** the geodesic grid; RNG streams; dmath against reference values; forbidden APIs in the sim; settings and world codes; save and load round-trips; fingerprint determinism (inline vs workers).
- **Planet:** continents and supercontinents; climate (rain shadows, zones, recycling); carbon and ice ages; disasters; rivers always reach the sea; biomes match climate; display coherence; 11 stress worlds to 1 Gyr (an extreme-parameter set plus a harsh dry Pangaea).
- **Rendering and layers:** CDLOD and lattice; render/pick agreement; terrain; projections; flat map; the layer registry, layer data and inspector rows; palettes.
- **Life:** 21 life-core tests (Miami NPP, trophic shares, Kleiber, the MVP, the lethal rule, kill curves, transitions, the O₂ gate, body-size cap, names, determinism at 150, 300 and 500 Myr); life UI; life on the map.
- **Shell, tech and alerts:** the shell model and clock; the tech web; decisions; alerts.

The e2e suite covers:
- **Boot:** boot, no stars through the planet, fast-forward, export.
- **Map modes and layers:** every base and overlay (it changes the picture, has a legend and a slider), presets, flat projections, GPU/CPU pick agreement, the animated flows.
- **Input:** keyboard shortcuts and help; mouse and touch gestures (grab error in pixels, pinch, twist, tilt, tap, long press, the Android back gesture).
- **Shell:** the rail, drawers, pin, resize, workspaces, F, Ctrl-K, the era clock, the inspector card, drawers remembered across reload, phone sheets, the phone tree of life.
- **Life:** the life flow (species list, record, range on the globe, beacon and label, tree of life, atlas).
- **Performance:** frame budget and UI-thread time judged separately from software-GL rasterization; no page errors.

**Scripts:**
- `scripts/worldstats.ts`: Earth-target diagnostics.
- `scripts/lifeprobe.ts`: a world's life history as text.
- `scripts/mapdump.ts` + `map2png.py`: elevation maps.

---

## 12. Honest gaps (full list in PROGRESS.md)

- **Device numbers are old:**
  - The Pixel 9a was ~60 fps (budget 33 ms) and the Chromebook dipped to 53 fps (budget 16.7 ms), both measured at the end of milestone 2.
  - Frame times with layers, life and the new UI on real devices have not been measured. The sandbox only has software GL.
- **Life is over its tick budget:** ~12 ms against 5 ms at XS. It doesn't block the UI, but it slows fast-forward by ~40 %.
- **Coarse life:**
  - Ranges live on regions, and a "species" of microbes is a broad lineage.
  - There are ~35–440 living species at a time.
  - One tick is 2.5 Myr, so impact winters act as direct kill fractions.
- **Earth bands not yet tuned:** too much lowland, too little endorheic land, dry interiors. Tuning is session 9.
- **Ocean currents** are a display model with no feedback into climate.
- **Sapience is a flag:** nothing follows it until peoples (milestone 5). A mind's migration trail over a long sapient-era run hasn't been watched yet.
- **Ctrl-K failed** in two of four full e2e runs and in no standalone replay. The cause is not understood; the check now records state if it fails again.

---

## 13. Roadmap ⏳

| Milestone | Model / effort | Work |
|---|---|---|
| 5 (next, waiting for a go) | Opus high | Peoples and languages: bands from the sapient species; food-surplus gate (farming, herding or fishing); settlements, migration, borders; per-people phonologies giving common names; finer clock speeds |
| 6 | Opus high | Tech web dynamics, discovery and loss; tech tree page; city lights |
| 7 | Sonnet high | Legends, ruins, encyclopedia, chronicle, alerts, scrubbing, ground zoom |
| 8 | Sonnet high | Milestones, soundtrack, exports, narrator, offline polish |
| 9 | Opus ultracode | Tuning and hardening on a 100-world batch (Earth bands, performance) |
