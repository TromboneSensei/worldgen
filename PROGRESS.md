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

## Session 5: peoples and languages (DESIGN §3.7, §3.8; §3.7a and §3.8a list every deviation)

**Built, tested and deployed.** When a species becomes sapient, a first people appears and the historic era begins: the clock runs in years (1 yr/s to 1 kyr/s, 50 yr/s by default), peoples tick yearly. Population lives per cell and migrates; bands bud off daughters whose cultures drift; farming, herding and fishing are learned by invention through the tech gate; settlements are founded only where the food-surplus gate allows (§2.6 item 6, checked twice: the option builder and the engine); polities climb band → tribe → chiefdom → kingdom → nation → empire and fall back. States expand, declare war, fight battles named in the defender's language, make peace, rebel, collapse into successors and assimilate subject peoples. Trade routes are found and agreed, faiths are founded, spread, adopted by states and split, plagues travel the routes. Every actor choice (settle, research, expand, war, peace, trade, faith) goes through the decision broker. Every name is a `NameRef` etymon spelled through its language's sound changes at the year asked.

**What you can see and do.** A Peoples panel (rail button, key P; on phones in the nav bar): the world's people at a glance, then lists of states, places, peoples, languages, faiths, wars and plagues with search and "Past". Any entry opens its record (facts, links to every related entry, its history, its techs) and flies the camera there. A language's record shows its family tree, its words beside the proto-forms and its kin's, its sound inventory and its sound changes. State names are written over their lands and open their records; events open the records they are about; the inspector says who lives at a place, their state, people, language, faith and the local word for its landscape. Twelve civilization map modes in the layer system, with four presets (Political, Peoples and tongues, Faith and trade, Night lights): states, cultures, languages, faiths, population density, borders, animated trade routes, war fronts, settlements by size, battles, city lights and state names.

### Spec M5 "done when", item by item

| Item | State |
|---|---|
| Farming comes before cities in 100 % of worlds | **Met.** It is a rule (a city needs cultivation, §3.7a) checked by the invariants on every peoples test; the 7-seed sweep (XS, 20,000 years from the first people): every world that reached a city farmed first (EARTH001 farming +12,330 → city +14,326; EARTH003 +15,380 → +17,638; EARTH004 +15,430 → +17,153). |
| Nations form, fight and fall | **Met on worlds that reach states.** EARTH001 (the unit test world): first state +15,920, then 3,178 wars, 2,043 conquests and 450 collapses by +20,000, with kingdoms and empires. Of the 7 sweep seeds, 2 had states within 20,000 years (EARTH004's first came at +19,900); the others were still bands, tribes or villages (EARTH002 and PEOPLE01 never got crops or herds in reach, which §3.7 says is a valid world). |
| Names come from languages and drift over time | **Met.** `language.test.ts`: over 2,000 years ≥ 70 % of names change by edit distance ≥ 2, all stay pronounceable, homophones ≤ 15 %. `peoples.test.ts`: most settlements over 2,000 years old are spelled differently now than when founded. The fixes this took are in §3.8a. |
| Language family trees work | **Met.** Daughters inherit their parent's history to the split and drift after (unit-tested); trees show in each language's record; a political split forks a language only once it is 400 years old. |
| All civilization modes are in the layer menu | **Met for M5's modes:** political borders in state colours with labels on/off, cultures, religions, languages, population density, settlements by size, animated trade routes, war fronts and battles. Roads and rails and the tech-level map are session 6 (they need infrastructure and the tech page). Ruins are session 7 (discovery and myths); until then an abandoned settlement is a grey dot with its record. |

### The session prompt's "done when"

- **Sapient species produce peoples and legal settlements on Earth-like seeds:** yes. The gate is unit-tested; the invariants check at every 50 years that no settlement stands without a surplus tech, that no tech is known without its knowledge requirements, that no population is negative, and that routes and faiths are consistent.
- **Browse peoples, see a language, click a settlement and fly to it:** yes, checked in the browser (`tests/e2e/peoples.mjs`: a far settlement's record turns the camera 74°).
- **Names are deterministic and evolve:** yes (above). Determinism: inline vs a 2-worker pool, save/load continuation and "peeking" (every panel and layer reading the world) give identical fingerprints after 200–300 years of history (`peoples.test.ts`).
- **Every visual goes through the layer system; the decision interface is the only way actors act:** yes.

### Measured (this sandbox, 4 cores, Node, inline executor)

- XS, EARTH001: first people 35 s from a new world. Then 20,000 years of history in about 30 s (10-year ticks before the first settlement, ~6 ms; yearly ticks after, 1.5–5 ms average, the most 150 ms). The unit test world runs in 66 s.
- M, EARTH001 (sapient by itself at 2.085 Gyr, 140 s to the first people): 10-year ticks ~30 ms, yearly ticks 4–5 ms once settled; every 100 years the slow tick (life on 40,962 cells plus a climate solve, which in the browser runs on helper workers) takes 270–670 ms. This M world was slow to farm (+17,000), so its late game (hundreds of cities) is not measured at M.
- In the browser (software GL): a 22,000-year XS world loads in ~4 s; the e2e plays it at 50 yr/s with no page errors.

### Honest notes (session 5)

- **Event volume.** A world with states logs thousands of wars, conquests and collapses (chiefdoms cycle quickly). All are in the log; only firsts, plagues and state collapses alert, at most one recurring alert per 30 s. The chronicle (session 7) should summarise.
- **Religions are rare.** Prophets need cities in states with pious cultures; on EARTH001 the first faith comes thousands of years after the first state, and most new faiths die out. Tuned twice (§3.7a); judge on the session 9 batch.
- **Plague names repeat** when two outbreaks start in the same city ("the X death" twice).
- **Settlement glyphs** are big at close zoom; reduced once this session.
- **Software-GL frames are slow on a living, peopled world.** In this sandbox's software renderer one frame of the e2e's 22,000-year XS world takes ~600 ms, against ~310 ms for a new world. Almost all of the difference is "Life on the map" (13,109 glyphs, 11,231 of them forest canopy and plant scenery): turning it off brings the frame to 276 ms, while the six peoples layers together cost ~20 ms. Without frames in the way, the UI is fast: Ctrl-K focuses the palette in ~30 ms with rendering suspended, paused or playing at 50 yr/s. The e2e's palette check now waits up to 15 s for focus (it waited 5 s, and failed twice once TESTWRLD reached its first people mid-run), and a new check requires the palette within 250 ms with rendering suspended (23 ms in the final run; with rendering on, the size-M TESTWRLD had just reached its first people and the first press took 13.5 s of software-GL frames). A probe that plays TESTWRLD from 2.33 Gyr through its first people (2.738 Gyr) and on into history with rendering suspended saw no main-thread task over 50 ms. On a GPU 13,000 instanced octagons should be cheap; to be confirmed on the devices.
- **Not measured:** the M late game, and anything on the real devices.

## Optimisation session (after session 4, before session 5)

A speed and foundation session between sessions 4 and 5. No life, climate, tectonics or disaster behaviour changed: every simulation change is bit-identical, checked by fingerprints from fresh runs (below). Peoples, settlements, languages and cultures are still not started.

### Part A: the life tick (all results bit-identical)

Measured in this sandbox with `scripts/lifebench.ts` (`make <size> <seed> <year> <out.wgs>`, then `run <save> <ticks> [repeats]`: per-phase median ms through a `lifeProbe` hook, the sim reads no clock), on saved worlds so before and after run the same ticks.

| World | Living / ever, entries | Life tick before → after | Whole tick (incl. inline climate) |
|---|---|---|---|
| XS LIFE0001 at 1.5 Gyr | | 18.6–20.2 → 13.8 ms (same save, same fingerprint `dce1c062d145431e`) | 55 → 48 ms |
| XS LIFE0001 at 2.5 Gyr | 104 / 1,164, 18,646 | **25.9 → 13.3 ms** | 62 → ~42 ms |
| S LIFE0001 at 2.0 Gyr | 226 / –, 65k | **59.5 → 40.8 ms** | |

What changed, by phase (XS 2.5 Gyr after): region climate 1.5 ms, disasters + climate check 1.9, energy 1.1, dispersal ~2.0, allopatric speciation ~1.9 (S: 12.6 → 5.7), plant cover ~1.5 (S: 8.0 → 4.0), ecological speciation ~1.0, sort ~0.6.
- `dexp` multiplies by an exact power-of-two table instead of calling `scalbn` (same bits).
- Allopatric speciation labels a range's pieces by a BFS over occupied neighbours plus one expansion of each empty neighbour, the same partition as the old ring-2 union-find; air species keep union-find with gene flow.
- Energy allocation walks the sorted entries in three straight passes (each pool still sums its region's entries in the same order), so the region index is gone; dead species are skipped in populations and energy.
- Plant cover and pigment compute each species' mass and colour once, not per cell.
- Region climate caches latitude factors per grid and reuses Miami NPP for river and land.
- The entry sort scans the sorted prefix and merges a short tail (or counting-sorts), into double-buffered arrays.

**Determinism check:** old and new code, fresh runs from t = 0, fingerprint every 250 Myr: identical for LIFE0001 XS realistic to 3.5 Gyr (`88d7a089e8399468` at 3,500 Myr) and MAGIC007 XS fantasy to 3.0 Gyr (`96fad7f6f6519b5e`); bench fingerprints identical too. The golden fingerprints in `determinism.test.ts` and the inline vs worker vs save/load tests still pass.

**Target not reached, said plainly:** the goal was ≤ 5 ms per XS life tick; it is ~13 ms on a rich 2.5 Gyr world here (half of before). What is left is spread over per-entry and per-cell work: the lethal-climate check needs one `dexp` per entry and every species' optimum adapts every tick, so there is no single hotspot. Two ideas were tried and rejected: skipping allopatric labelling for unchanged ranges (only 10 of 79 single ranges were unchanged supersets per tick), and caching per-cell climate on array identity (~0.2 ms for a staleness risk). A scratch-buffer pool gave nothing measurable and was removed. The sim runs in a worker, so this costs fast-forward speed, never frames.

### Part A: the display path for life (same output)

Measured with `scripts/viewbench.ts` per tick; outputs compared element by element.

| | XS before → after | S before → after |
|---|---|---|
| Beacon watch (range hearts, cues) | 1.85 → 0.55 ms | 9.2 → 1.9 ms |
| Life glyphs (`lifeMarks`) | 4.2 → 1.9 ms | 11.9 → 7.3 ms |
| Layer build | 4.0 → 2.0 ms | 11.4 → 5.7 ms |

`rangeCentre` does one pass for the densest region and an insertion-select of the five best near it (all species: 59 → 13.5 ms XS, 106 → 21 ms S). `lifeMarks` caches per-species group, weight, mass and hub colour and writes into growing typed arrays. `buildFrame` (3 ms XS, 7 ms S) was left alone; ~1.3 ms of it is the fingerprint.

### Part B: graphics (judged by screenshots and `render()` time; no device fps claimed)

Before/after shots on a desktop-high, XS world at 2.6 Gyr (orbit, close at 0.04, low and tilted at 0.02).
- **Fixed: holes in the terrain in low, tilted views.** Hard-edged grey wedges were the occluder showing through missing terrain: such a view wants more than the 6,000-patch cap, and the depth-first selection simply stopped, so whole faces went missing (`truncated: true`). `LodSelector.selectFitted` now lowers the split factor until the view fits (the same view: 3,926 patches, none missing), lets it creep back while there is headroom, and the geomorph uses the factor actually chosen. Unit-tested (a view that truncates before fits after, holds its factor between frames, and returns to the full factor). It would show even more on real desktop tiers at a higher pixel ratio. Shots: [before](docs/screenshots/opt/terrain-low-before.png), [after](docs/screenshots/opt/terrain-low-after.png).
- **Close-up ground detail.** Natural colour adds up to six finer noise octaves (wavelengths ~36 km down to ~1 km) that fade in as the camera nears and fade out before they would shimmer: patchy canopy and open ground, a little brightness grain, and small relief in the normals. Far views and phone-low (`detail` 0) skip the loop. Shots at 0.04: [before](docs/screenshots/opt/terrain-close-before.png), [after](docs/screenshots/opt/terrain-close-after.png). `render()`-to-frame time on software GL showed no measurable change (close 20.9 → 17.3 ms, low 10.4 → 9.1 ms, within noise).
- Looked at and left: the white haze at ~760 km over an overcast region is the real cloud deck seen from above; the orbit view (clouds, atmosphere, specular, life dots) already reads well. No minimum tier was raised.

### Part C: foundation for session 5 (real code with tests, nothing inert)

- **Food potential** (`src/sim/peoples/food.ts`, pure, dmath, DESIGN §3.7): per land cell, people per km² that foraging, farming, herding and fishing could feed, and the routes open there. Species roles are shared definitions (`isCrop`, `isHerd`, `isCatch`, `isGame`), also used by the species record's domestic flags. Farming needs at least two crop species within 300 km; herding a herdable animal in the region; fishing a coast or a river or lakeshore with a catchable species.
- **The food-surplus gate as code:** `usableRoutes`, `surplusAllowsSettlement`, `carryingCapacity`, and `assertSettlementAllowed` (throws `SettlementGateError`). The gate needs farming, herding or fishing (the user's rule) plus the route's tech; foraging alone never founds a settlement.
- **The decision broker is ready:** `buildFoundSettlement` (`src/sim/peoples/settle.ts`) builds a `foundSettlement` decision whose options are only gate-passing cells, with "Not yet" as the default, or no decision at all if no cell qualifies.
- **On the map and in the inspector:** a "Food for people" overlay (Life group) and inspector rows (Foraging could feed, Farming, Herding, Fishing, Could found a settlement). The worker caches it once per tick (18–60 ms).
- **Measured:** XS LIFE0001 at 1.5 Gyr has foraging only (no crops yet); at 2.5 Gyr 16 crop species, farming possible on 1,789 of 2,600 land cells (median 57 people/km²); S at 2 Gyr farming on 1,236 cells and fishing on 1,014, no herd animals evolved.
- **Deliberately not added:** a `pop` field, settlement events and ID ranges. They arrive in session 5 with the code that produces them (save format v4, fingerprint item 4; DESIGN §3.7), not as dead vocabulary now. Entity IDs are per-kind serials (DESIGN §2.6), so no ID ranges are needed.
- Tests: `food.test.ts` (11: roles, potentials on a living world, the gate, the broker), a food row test in `layerinfo.test.ts`.

### Suites and timings after this session

- `npm test`: 34 files (+1 skipped), **249 pass**, 13 skipped, 75 s (was ~125 s).
- `npm run test:long`: **17 pass**, 352 s (was 523 s): the long determinism checkpoints (inline vs workers) and the life runs.
- `MILESTONE=m4 npm run e2e`: **195 pass, 0 fail** (software GL), two of them new: the food overlay draws on the globe, and a green land cell's inspector shows the food rows ([shot](docs/screenshots/m4/life-food.png)). `render()` script time 1.3 ms per frame with lines, glyphs and two flows on.
- Typecheck clean. Kill criteria: the forbidden-API scan (`forbidden.test.ts`) passes with the new `sim/peoples/` files; no sim behaviour changed, so the life, climate and tectonics invariants hold as before.

### Remaining performance debt

- The XS life tick is ~13–14 ms on rich worlds here, not the 5 ms §9 asks (see above for why). Next real gain would need fewer `dexp` calls in the lethal-climate check (a per-species, per-region cache invalidated when the optimum or the region climate moves), which needs care to stay bit-identical.
- `buildFrame` (3 ms XS, 7 ms S) and the rest of the XS whole tick (~30 ms of tectonics, climate and hydrology when run inline, without helper workers) are untouched.
- The food potential costs 18–60 ms in the worker when its layer or the inspector asks for it (cached per tick). Session 5 will call it from the sim; if it runs every peoples tick it will need an incremental version.
- No device numbers for any of this: it is all measured in this sandbox (4 cores, software GL).

## Where things stand (end of session 4; see the optimisation session above for what came after)

**Session 4 (life, DESIGN §3.6) is built, tested and deployed.** Life starts in a warm shallow sea, spreads, speciates, crosses to land, takes to the air, and loses most of its species to the big impacts and flood basalts. Plants now own the land's colour and its climate role (albedo, evapotranspiration, weathering). Every species is a first-class record you can browse, filter, open and follow to its range on the globe or the flat map. DESIGN.md §3.6a lists every clarification and deviation, with the reason for each. Peoples, settlements, languages and cultures are not started (session 5).

### Session 4 review (after the user's first look): stages A, B and C

The user's review of session 4 asked for three things before peoples (session 5): life that survives, life you can *see* on the planet, and an interface that isn't "heavily clogged with side panels". All three are built. Session 5 is not started.

**A. Life survives (DESIGN §3.6a, "Life can begin again").**
- If every species dies and the world is not dead, the origin rule runs again; the new root species logs `life_returned`. Founders fill nearby shallows within their tolerance, not one region.
- Extinction is gentler: disaster kill shares × 0.75, background extinction 0.005 → 0.0035 per Myr.
- `tests/unit/lifesweep.test.ts` (long suite): 12 XS seeds to 2.5 Gyr. All 12 have life, animals and land life; 2 needed a second start. Mass extinctions on EARTH002 went from ~8 to 4 per 4 Gyr. The long suite (determinism + sweep) passed, 17 tests, 523 s.

**B. Life on the map (DESIGN §3.6b).**
- **Population hubs** (`lifeMarks` overlay, on by default; old saved layer states get it once). Sapient and animal hubs keep a minimum on-screen size, so they show from orbit. Plant, fungus and microbe hubs are scenery that appears as you zoom in.
- **Forests:** canopy clumps where cover is dense and the top land plant is woody. The inspector names it (scrub woodland, forest, tall forest).
- **Sapient beacons:** a pulsing ring at the heart of every sapient species' range (and the selected species'), the same pixel size at every zoom, with a clickable name label and a migration trail.
- **Extinction cues:** a red pulse where a followed or sapient species died out, and a screen-edge flash for a sapient loss or a mass extinction.
- **Measured:** 6,681 hubs and 1,467 canopies on BBBBBBBB at 1.6 Gyr (build 15 ms, throttled to ≤ 3 builds/s); 6,837 and 1,204 on EARTH002 at 2.5 Gyr (12 ms).
- **Tests:** `tests/unit/lifeview.test.ts` (7); the life e2e checks the overlay mesh, a beacon with its label, and that the label selects the species.

**C. Interface redesign (DESIGN §6).**
- A **labelled icon rail** (World, Layers, Life ⟨double helix⟩, Events, Inspect, Tech, Saves, Device, Tree of life, Help): every button has an icon and a word. Species carry kingdom icons (microbe, plant, mushroom, butterfly).
- **One drawer** on the left at a time, so the world stays visible, plus an optional **pinned** panel on the right (Shift-click) to read two side by side. The globe re-centres in what's left.
- **Full-screen workspaces** where the world isn't the point: the **species atlas** (list and record side by side, a kingdom strip), the **tree of life**, the **timeline** of historic moments, **tech** and **saves**. Atlas and tree have "Show on world".
- **Tree of life:** every species that ever lived on one wide canvas, coloured by kingdom, line width by peak population, end marks by cause, mass-extinction bands, a gold ✦ for sapient species. Click for the record, double-click to fold a clade, "Living lineages only". A stats pane shows species ever, living, mass extinctions, per kingdom and how they ended. Vertical on phones.
- **Floating inspector card** next to the clicked place on desktop (phones keep the sheet).
- **Command palette** (Ctrl/Cmd-K) for panels, maps, layers, time, view and species by name.
- **Hide controls** (F).
- **Phones:** the bottom bar's More sheet adds Tree.
- **Removed:** the drag-and-drop dock model (`app/layout.ts`), replaced by `app/shell.ts` (`worldgen.shell.v2`). Old layouts are not migrated; the shell starts with the World drawer.

**Time: the era-aware clock (the user's question).** The user did not want civilisations to rise and fall in a single frame, and asked whether to compress time. Answer: physics rates stay honest. Shrinking a Myr of tectonics into 100 kyr would make every rate (erosion, carbon, evolution) wrong. Instead the clock adapts to the era:
- once a sapient species has ever lived, the fastest speed is 1 Myr/s;
- "Auto-slow" (on by default) drops to 1 Myr/s for 6 s on a historic moment, shows what happened, then returns to the chosen speed;
- the globe keeps morphing smoothly between frames.

Session 5 adds kyr/s speeds with the peoples' short ticks (100 yr life, 1 yr peoples, DESIGN §3.0), so history plays at a watchable pace there.

**Tests after the review.**
- `npm test`: 33 files and 236 tests pass; 1 file with 13 long tests is skipped by default. New: `lifeview.test.ts` (7: hubs then canopies on the sphere, deterministic and rebuilt only when the world moves on, range centres, following the selected species with a trail and marking notable deaths, sapient species always followed, on by default, added once to older saved settings) and `shell.test.ts` (12: one drawer, pinning, well-formed shells, drawer widths, card placement, the era cap, which events are moments, lingering and resuming, tree layout, folding and living-only, time ticks, palette matching). `layout.test.ts` went with the old dock model.
- Long suite (determinism + the 12-seed life sweep): 17 pass, 523 s, after the last simulation change (stage A).
- `npm run e2e` (`MILESTONE=m4`, software GL): **193 pass, 0 fail**. New checks:
  - the rail: one drawer at a time, Shift-click pins a second panel, the globe re-centres, drawer resize;
  - a workspace takes the screen and Escape returns; F hides the controls; Ctrl-K runs a command;
  - the era clock; the inspector card;
  - the phone's tree of life;
  - life on the map: the hub layer, the followed species' beacon and label, and clicking the label;
  - the tree of life: every species, a click opens the record, "Show on world" returns;
  - the species atlas.
- Four full runs were needed. The fixes:
  - **Real bugs:**
    - the phone's More button could stick after the back gesture;
    - the selected species had a beacon only while its range layer was on (now followed always, `follow` in the layer request).
  - **Test fixes:**
    - the rail check assumed the World drawer was closed;
    - the mouse-grab check ran while the globe was still sliding beside the opening drawer;
    - Playwright's real Shift-click hung on a navigation check, so it is now a dispatched click with Shift;
    - the test world (TESTWRLD) gains a sapient species while the checks run, so the clock check now covers both eras.
  - **Unexplained:** in two of the four runs, Ctrl-K did not open a focused palette within 5 s, even after a second press. It never failed in any standalone replay, with the same flags and the same steps, and it passed first time in the final run. It may be the page stalling under software GL; it is not understood. The check now records the palette's state if it fails again.
  - **Not covered by the final e2e run:** it took the sapient-era branch of the clock check. The moment slow-down (5 → 1 Myr/s and back) is covered by the unit tests and was checked by hand in the browser.

**Screenshots (`docs/screenshots/m4/`).**
- Desktop: [the rail, Layers in the drawer and Life pinned](docs/screenshots/m4/desktop-1366x768-two-drawers.png) · [inspector card](docs/screenshots/m4/desktop-1366x768-inspect.png) · [tree of life](docs/screenshots/m4/life-tree-of-life.png) · [species atlas](docs/screenshots/m4/life-atlas.png) · [life on the map, the followed species](docs/screenshots/m4/life-on-the-map.png) · [a sapient species' beacon](docs/screenshots/m4/ui-sapient-beacon.png) · [timeline](docs/screenshots/m4/ui-timeline.png) · [command palette](docs/screenshots/m4/ui-palette.png) · [controls hidden](docs/screenshots/m4/ui-hidden-controls.png) · [tree of life with a mind](docs/screenshots/m4/ui-tree-with-mind.png).
- Phone: [tree of life](docs/screenshots/m4/phone-412x915-tree.png).

**Honest notes (review stages).
- **Minds are rare and late.** None appeared on BBBBBBBB, EARTH002 or the 12-seed XS sweep by 2.5 Gyr. LIFE0001 reaches sapience at 3.6 Gyr, and TESTWRLD (size M) between 2.5 and 2.75 Gyr (*Gozillequogops voides*). That world gave the [beacon shot](docs/screenshots/m4/ui-sapient-beacon.png) and the e2e's sapient-era clock check: the gold label reads from orbit and the clock holds at 1 Myr/s. Its migration trail over a long run has not been watched (it needs the sim playing for many minutes in the sapient era).
- **The era cap and auto-slow** are unit-tested (`shell.test.ts`), and the e2e drives a moment through `noteMoments`. They have not been watched on a device.
- **The tree canvas** draws only visible rows. Layout of a 3,500-species tree (more than any 4 Gyr world here) takes 3–4 ms in Node; not measured on the Pixel.
- **The inspector card** stays where it opened; its dot follows the place every frame (`screenPoint`) and hides when the place turns to the far side.

### Session 4 "done when", item by item

| Done-when item | State | Evidence |
|---|---|---|
| Every §3.6 item implemented and tested | ✅ | The table below, item by item. Tests: `tests/unit/life.test.ts` (21), `tests/unit/lifeui.test.ts` (11), the life invariants added to the 11 stress worlds, and the life e2e (`tests/e2e/life.mjs`, 16 checks). |
| The interim vegetation is gone | ✅ | `vegetated` and the "barren until 500 Myr after the oceans" rule are removed. Climate albedo, Budyko ET, weathering and carbon read life's `plantCover`, and a lifeless world has none. The globe's natural colour draws bare rock and regolith until land plants exist, then tints land by the producers' **pigment** (`texL`; `render/shaders.ts` `naturalLand`) and the sea by the top marine producer. [Before life](docs/screenshots/m4/life-before.png) · [after](docs/screenshots/m4/life-natural.png). The e2e measures the plant-coloured share of the picture: 0.0 % → 5.2 % over the most vegetated land. |
| You can watch life appear, radiate and go extinct | ✅ | Events (each links its species, and mass extinctions link their causes): `first_life`, `first_land_life`, `first_animals`, `first_land_animals`, `first_flight`, `adaptive_radiation`, `mass_extinction`, `sapience`. The Life panel shows living and ever-lived counts, a count per kingdom and O₂. Each species has a population sparkline. Measured outcomes are below. |
| Clicking a species jumps to its range | ✅ | A row, an event link, an ancestry link or an inspector link opens the species record. Opening one switches on its range heat map and outline and flies to its densest region. The e2e checks that the layers switch on and that 13 % of the picture changes. [Range](docs/screenshots/m4/life-species-range.png) · [list](docs/screenshots/m4/life-species-list.png) |
| Fingerprints are stable | ✅ | Life (species table, occupancy entries, O₂, plant cover) is in the fingerprint (§2.5). Inline and 2 workers agree at 150, 300 and 500 Myr on XS (`life.test.ts`, "LIFEDET1"). The long run (`npm run test:long`: size S, 100 kyr to 1 Gyr, 0, 1 and 3 helper workers) agrees (5 pass, 135 s, after the last simulation change). The session 1–3 golden fingerprints are unchanged: T DETERM01 gets life only at 322 Myr, after its 300 Myr checkpoint. A save and reload mid-run continues to the same state. |
| The live site is updated | ✅ | Pushed to `main`; the GitHub Actions deploy (typecheck, unit tests, build, Pages) succeeded for this commit. See Deploy. |

### DESIGN §3.6, item by item

| Item | Where | Tested by |
|---|---|---|
| Region grid f_L = f/4, climate per habitat | `life/regions.ts` | region grid partition and adjacency; region climate area sums |
| First-life origin (and odd biochemistries) | `life.ts` `tryOrigin` | living XS world: first life is a marine producer in 0–80 °C water, linked event |
| Full trait vector | `life/species.ts` (SoA) | record shows traits in words; trait columns fingerprinted |
| Fitness and the lethal rule | `life/ecology.ts` `fitness`, `isLethal`; start and end of tick | fitness 1 at the optimum, falls off; lethal at 2.5 σ; **no entry anywhere in a lethal climate** (XS to 700 Myr and all 11 stress worlds) |
| NPP: Miami plus marine terms | `regions.ts` `miami`, `marineNutrient` | Miami values; NPP > 0 only where the habitat exists |
| Trophic cascade with γ = 3 | `ecology.ts` `allocateEnergy` | 8:1 share for fitness 2:1; 10 % passes up a level |
| Kleiber populations, lagged update, MVP | `ecology.ts` `updatePopulations` | N* = E/(c·M^0.75); lag τ = 50·M^0.25; below the MVP is zero |
| Dispersal, water crossing, flight | `ecology.ts` `disperse` | ranges grow; marine species never cross land |
| Allopatric speciation (1.5 Myr), with tectonic causes | `evolution.ts` `allopatric` | causes recorded (rifts, plates, barriers); tree consistent |
| Ecological speciation and adaptive radiation | `evolution.ts` `ecological` | radiation events follow mass extinctions |
| Adaptation | `evolution.ts` `adapt` | covered by the lethal-sweep and long-run checks |
| Local, global and mass extinctions with causes | `evolution.ts` `disasterKills`, `climateCheck`, `backgroundExtinction`; `life.ts` | impact kill curve; vulnerability ordering; every dead species has a cause and year; mass extinctions link disaster events |
| Plant cover and richness owned by life | `life.ts` `plantCoverAndPigment`; `worker/lifeinfo.ts` | cover in 0..1 only with land producers; save/load keeps it |
| Tree of life with cause | species `parent`, `born`, `died`, `origin`, `end`, `causeRef` | parent born before child; ancestry chain ends at the first life |
| Deterministic names | `life/names.ts` | names unique per world and identical on a rerun |
| Transitions, O₂ and the body-size cap | `evolution.ts` `TRANSITIONS`, `life.ts` `updateOxygen` | the first animals come only after O₂ ≥ 0.2; masses ≤ the O₂ and gravity cap |
| Intelligence → sapience (flag only) | `evolution.ts` `intelligenceDrift` | event is linked to its species; peoples are session 5 |

### UI built (session 4)

- **Layers** (group "Life", through `render/layers.ts` + `worker/layerdata.ts`; no special-cased shader):
  - species richness (log ramp);
  - vegetation (plant cover in its pigment);
  - food chains (top trophic level per place);
  - selected-species range (a density heat map) and range outline (a line layer).
  - Presets "Life" and "One species". [Richness and food chains](docs/screenshots/m4/life-richness-foodchain.png) · [flat map](docs/screenshots/m4/life-flat.png)
- **Natural colour** uses the producer pigment (land) and the top marine producer (sea). There is bare rock before land plants, and the colour drifts on alien worlds.
- **Species browser** (Life panel, key B):
  - search;
  - status (living, extinct, all);
  - kingdom, realm and diet;
  - "More" filters: body mass, age, intelligence and population;
  - sort by population, body mass, name, genus, age, appearance, intelligence or range, in either direction;
  - a virtual list.
- **Species record:**
  - name and epithet meaning; kingdom, realm and diet;
  - population and trend (or its peak, if extinct), with a sparkline;
  - range (regions, share of the surface, Show);
  - origin and extinction with cause, and the event that caused it where there is one;
  - ancestry (a clickable chain) and descendants;
  - traits in words;
  - "To a future people" (crop, timber, edible fungus, herd animal, ride or pull, fishable, eggs or messages, companion, dangerous).
- **Inspector:**
  - "Life here" (the most numerous species, as links);
  - "This layer" rows for richness ("Species here", "In the whole region"), vegetation ("Plant cover", "Dominant producer"), food chains and the selected species' density. [Inspector](docs/screenshots/m4/life-inspector.png)
- **Alerts:** life's firsts and the first sapient species always alert; mass extinctions share the 30 s cooldown; radiations never alert.

### Measured outcomes (size XS unless noted; `node scripts/lifeprobe.ts <seed or code> <maxMyr>`)

| | LIFE0001 | EARTH002 | E2ECHECK (browser) |
|---|---|---|---|
| First life | 400 Myr | 788 Myr | 103 Myr |
| First land plants · animals · land animals · flight | 1,383 · 1,513 · 1,550 · 1,933 Myr | 1,963 · 1,945 · 2,225 · 2,448 Myr | ~968 Myr (land) |
| Living species (range over time) | 34–204 | 39–135 | 63 at 2.6 Gyr |
| Species ever, at 4 Gyr | 2,510 | 2,896 | 1,581 at 2.6 Gyr |
| O₂ (PAL) | 0.13 at 1.4 Gyr; 1.0 at 3.3 Gyr | 0.24 at 2 Gyr; 1.05 at 4 Gyr | 0.93 at 2.6 Gyr |
| Land plant cover (land mean) | 0.43–0.79 once plants exist | 0.63–0.73 | — |
| CO₂ before → after land plants | ~5,000–17,000 → 600–1,700 ppm | ~7,000–14,000 → 530–2,700 ppm | — |
| Mass extinctions | 7 (1,955–3,915 Myr), each tied to impacts or flood basalts | 8 (2,468–3,248 Myr) | ≥ 1 |
| First sapient species | 3,648 Myr | — by 4 Gyr | — |
| Life tick cost | median 12.4 ms (11.7–20.5) at 2.5 Gyr with 56 living species and 13,667 occupancy entries | | advance 0 → 2.6 Gyr in the browser: 48 s |

Land plants cool the world: weathering on covered land pulls CO₂ down by an order of magnitude. That is the coupling §3.6 asked for, and it now emerges rather than being scheduled.

### Honest shallowness (session 4)

- **An e2e method changed (said plainly):** the M3 check "with lines, glyphs and two flows on, the page never blocks the UI thread over 50 ms by its own work" used to pass if software-GL long tasks stayed under 400 ms. In M3 the worst was already 397 ms. Bisecting in session 4 showed every one of those long tasks is the software rasteriser drawing a frame: none with no flow on, ~300 ms with wind alone, while the script in `render()` takes ~1–1.6 ms. Life's per-vertex pigment fetch made software frames ~30 % slower (worst 560–620 ms). The check now judges the page's own script time per frame (`render()`, < 16 ms; measured 1.6 ms) and reports the rasteriser's long tasks as information. The real-GPU cost of the pigment fetch has to be measured on the devices.
- **Over the life-tick budget** (superseded: see the optimisation session, now ~13 ms on a rich 2.5 Gyr XS world, from 26). It was 12 ms at XS against 5 ms in §9. A first fix, skipping the sort when entries are already in order, took it from ~15 to ~12 ms. The rest is spread evenly across region climate, allopatric labelling, plant cover, dispersal, energy and the lethal checks (profiled), so no single hotspot remains. The sim runs in a worker, so the UI is not blocked and frames are unaffected. Deep-time fast-forward is ~40 % slower once life is rich (≈32 → ≈45 ms per XS tick). Next steps: reuse scratch arrays, cache region climate between climate solves (care is needed: elevation changes every tick), and skip dispersal for species whose range is unchanged. Size M has not been timed with rich life.
- **Coarse space.** Ranges live on regions (642 at XS, ~2,562 at M), so a range's edge is a region edge, and the outline layer shows it. A species' density in a cell is its region's.
- **Few, coarse species.** A world holds ~50–200 living species at a time (a soft limit of 10·R^0.4 per world, shared among guilds). A "species" of microbes is really a broad lineage. Diversity is limited by a per-guild brake, not by the energy budget alone (§3.6a).
- **One tick is 2.5 Myr.** Impact winters and the like are far shorter, so disasters act as direct kill fractions, not through the climate (§3.6a). Short-lived events can't be watched happening inside a tick.
- **Fliers are fragile.** Flight appears on most worlds but often dies out and comes back. Air species are few (0–5).
- **Mass extinctions follow the disaster rates of §3.5.** On EARTH002 there are 8 in 800 Myr, about one per 100 Myr, which is in line with Earth's big five. On some seeds they cluster in a few hundred Myr.
- **Body plans and sapience are labels.** "Sapience" flags a species and logs an event. Nothing else happens until peoples (session 5). Domesticability flags are worked out from traits for display, not stored.
- **Names come only from the scholar language.** Common names from peoples are session 5.
- **The detail panel's history** keeps the last 32 ticks (80 Myr) of each species, not its whole life.
- **No per-species map of where it *could* live**, only where it does.

## Session 3 state (M3)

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
- Session 4: `src/sim/life/` (regions, species table, occupancy state, ecology, evolution, names, the life tick), `src/worker/lifeinfo.ts` (species rows, records, history, density, inspector life), `src/app/species.ts` (filters, sorts, number words), `src/ui/life.tsx` (Life panel: browser and record), life fills in `worker/layerdata.ts`, the pigment texture `texL` and natural colour in `render/shaders.ts`, `scripts/lifeprobe.ts` (a world's life history in text).
- Session 3: `src/render/layers.ts` (registry: bases, overlays, caps, presets, persistence), `palette.ts` (one source of colour), `projection.ts` and `flatmap.ts` (four projections; the flat view's pan, zoom and pick), `overlays.ts` (fill composite, line and glyph meshes, wind and current particle trails), `src/worker/layerdata.ts` (fills, boundaries, isotherms, arrows, volcanoes, hazard, currents), `src/sim/currents.ts` (ocean-current solver), `src/app/layerinfo.ts` ("this layer" rows), `src/ui/layers.tsx` (panel and legends).
- `src/sim/landstats.ts`, `scripts/worldstats.ts`, `scripts/mapdump.ts`, `scripts/map2png.py`: Earth-target diagnostics and maps (session 2).
- `src/app/`: device probe and tiers, controller, IndexedDB storage, the shell model (`shell.ts`: rail, drawer, pin, workspaces), the era-aware clock (`clock.ts`), tree layout (`treelayout.ts`), palette matching (`match.ts`), signals store, interfaces for later sessions (narrator, sound, exporter, alerts, snapshots).
- `src/ui/`: Preact shell. Desktop: labelled icon rail, one resizable drawer plus a pinned panel, full-screen workspaces (`workspace.tsx`: atlas, tree of life in `tree.tsx`, timeline, tech, saves), floating inspector card, command palette (`palette.tsx`), world labels and flashes (`world.tsx`); compact mode with bottom sheets, full pages and the back gesture; help overlay; tooltips; toasts. Life on the map: `worker/lifeview.ts` (hubs, canopies, range hearts, cues) and `render/beacons.ts`.
- `public/`: manifest, icons. `scripts/sw-plugin.ts` writes the service worker (precache of every built file). The app runs without it (the e2e checks that).
- `.github/workflows/deploy.yml`: typecheck, unit tests, build, deploy `dist/` to Pages on `main`.

## Tests

- **Session 5:** `npm test` is 36 files + 1 skipped, **262 pass**, 14 skipped, ~110–130 s. New: `language.test.ts` (5: determinism, change timing, 2,000-year drift and homophones over 24 families, daughters and cognates, names as etymons) and `peoples.test.ts` (7 + 1 long: a world through 20,000 years with invariants at every 50 years, farming before settlements and cities, nations that form, fight and fall, drifting names and language trees, every record readable, save/load continuation, inline vs a 2-worker pool, peeking changes nothing; long: a 6-seed sweep with the invariants). `WORLDGEN_LONG=1 npx vitest run tests/unit/peoples.test.ts`: 8 pass, 772 s. `MILESTONE=m5 npm run e2e`: **220 pass, 0 fail** (software GL). New e2e file `tests/e2e/peoples.mjs` (~25 checks; standalone `node tests/e2e/peoples.mjs`); it builds its world in Node with `tests/e2e/peoplesworld.ts` (cached in `node_modules/.cache`).
- **Optimisation session:** `npm test` is 34 files + 1 skipped, **249 tests pass** (13 skipped), 75 s (was ~125 s before the life speed-ups). New: `food.test.ts` (11), a food row in `layerinfo.test.ts`, a node-budget test in `cdlod.test.ts`. `npm run test:long`: **17 pass**, 352 s (was 523 s). `MILESTONE=m4 npm run e2e`: **195 pass, 0 fail**.
- **Session 4:** `npm test` is 32 files, 222 tests (+1 long, skipped by default), all passing. New: `life.test.ts` (21: region grid, fitness and the lethal rule, Miami NPP, γ = 3 shares, 10 % transfer, Kleiber N*, the lag and the MVP, impact kills and vulnerability, a living XS world to 700 Myr with tree, names, kill criteria, plant cover and save/load, LIFE0001 to 2 Gyr with transitions, the O₂ gate, the body-size cap, mass-extinction causes and radiations, and inline vs 2-worker determinism at 150, 300 and 500 Myr) and `lifeui.test.ts` (11: filters and sorts, number words, registry, colorizers, species record, domestic flags, inspector rows). Life invariants were added to the 11 stress worlds (all 11 have life by 1 Gyr), plus life alerts and the later-added Life panel in the saved layout. `npm run test:long`: 5 pass, 135 s (its timeout raised from 120 s to 900 s, as life makes the three 1 Gyr runs longer). `npm run e2e` with `MILESTONE=m4`: **179 pass, 0 fail** (software GL). New `tests/e2e/life.mjs` (16 checks; also standalone: `node tests/e2e/life.mjs`).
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

**Milestone 5** (`docs/screenshots/m5/`): [political map with state names](docs/screenshots/m5/peoples-political.png) · [city lights at night](docs/screenshots/m5/peoples-night.png) · [Peoples panel](docs/screenshots/m5/peoples-panel.png) · [a state's record](docs/screenshots/m5/peoples-record.png) · [a settlement, flown to](docs/screenshots/m5/peoples-settlement.png) · [a language and its family tree](docs/screenshots/m5/peoples-language.png) · [inspector: who lives here](docs/screenshots/m5/peoples-inspector.png) · the regular desktop and phone set · [e2e-report.json](docs/screenshots/m5/e2e-report.json)

**Milestone 4** (`docs/screenshots/m4/`): [before life](docs/screenshots/m4/life-before.png) · [natural colour with plants](docs/screenshots/m4/life-natural.png) · [species list](docs/screenshots/m4/life-species-list.png) · [a species' range](docs/screenshots/m4/life-species-range.png) · [richness and food chains](docs/screenshots/m4/life-richness-foodchain.png) · [inspector](docs/screenshots/m4/life-inspector.png) · [flat map](docs/screenshots/m4/life-flat.png) · the regular desktop and phone set · [e2e-report.json](docs/screenshots/m4/e2e-report.json)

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
- The **"first people" start** fast-forwards 4 Gyr: 87 s at S and 177 s at M before the M2 systems; likely slower now. Options: a coarser geologic tick before oceans, or climate every 3–4 ticks once stable. Measure on the devices first.
- **Fixed late in session 2: the drawn state was incoherent between climate steps.** Climate and hydrology are a lag-1 job every second tick, but frames drew the current elevation under them: 35–50 % of land cells' drawn river paths ended mid-slope, 10–15 % of land showed a sea biome, and the inspector could say "Reef" at 2 km depth. The earlier tests passed only because they checked settled, climate-tick states. Frames and the inspector now draw the terrain the applied climate was computed from (`world.shown`, display only; DESIGN §3.0), 2.5–5 Myr behind the clock in deep time. A loaded world draws its current fields until the next climate result.
- **Fixed late in session 2: a flyover over high land could not show the sky.** With exaggeration the camera sits 40–60 km above the sea-level sphere, where the horizon dips ~7°; the 77° tilt cap and 38° field of view kept the horizon just out of frame. The cap near the ground is now 87°. The first flyover check judged colour and passed on cloud and ocean texture; it now casts rays.
- **Fixed late in session 2: the hover tooltip went stale** after a fly-to or during auto-spin (a flyover over a mountain said "Deep ocean"). It now re-picks under a still cursor whenever the view moves.
- **City lights** are drawn from settlements since session 5 (`cityLightsOf`, `worker/peopleview.ts`): firelight before industry, four times brighter after it.

## Deploy

GitHub Actions (`.github/workflows/deploy.yml`) deploys `main` to <https://trombonesensei.github.io/worldgen/>. Session 1's deploy (run 49250555043): typecheck, unit tests and build passed on GitHub's runner, and the `github-pages` deployment reported success at that URL. The sandbox cannot reach github.io, so the live page itself was checked only through the workflow result.

Session 4's deploy: commit `6464ab3` on `main`, Actions run 49531122564 (typecheck, unit tests, build, Pages): success.

Session 4 review deploy (stages A, B, C): commit `de34b29` on `main`, Actions run 49671487405 (typecheck, unit tests, build, Pages): success.

Optimisation session deploy: commit `9d7c6f8` on `main`, Actions run 49709831179 (typecheck, unit tests, build, Pages): success.

Session 5 deploy (peoples and languages): commit `0dcc05d` on `main`, Actions run 49976680050 (typecheck, unit tests, build, Pages): success.

Branches: work happens on `claude/charming-allen-xi6i2k` and is pushed to `main` at the end of a session. The first push to the empty repository made `claude/charming-allen-xi6i2k` the default branch; the sandbox cannot change repository settings, so set the default back to `main` in Settings → General if you want it.

## Next

**Next session: 6, Opus, high effort — the tech web and the tech tree page (DESIGN §3.9, §7). Waiting for the user's go.** What session 5 leaves ready for it:
- **Techs in play:** every polity has a tech bitset and an acquisition log (`Polity.tech`, `techLog`); research is invention only, through `assertAvailable` (`sim/peoples/peoples.ts`, `civState`, `RESEARCH_SCALE` = 0.1). Session 6 adds diffusion over trade routes and borders (`P.routes`, `states.ts` `neighbours`), conquest, loss when a society or resource requirement fails for 25 years, rediscovery, branch points and paradigms, the graph audit (OR-paths, society and resource requirements on every node), and re-tunes `RESEARCH_SCALE` with them.
- **Resources:** `sim/peoples/resources.ts` gives each cell its resources; `territoryResources` and `tradeResources` feed `civState` (trade partners come from `P.routes`).
- **UI:** a polity's record lists its techs with year and method; the tech page should open from there. Roads and rails and the tech-level map mode go into the layer system (`render/layers.ts`, `worker/peopleview.ts`), as §5.5 and spec line 145 ask.
- **Open from session 5:** event volume once states exist (summaries belong to session 7's chronicle), religions are rare, the M late game is not measured, plague names can repeat.

Paste: "Read PROGRESS.md and continue."

**Device measurements still wanted** (none of these can be measured in this sandbox):
1. Pixel 9a and Chromebook fps with the Political and Night lights presets on a world with states (load or start "First people" and run ~20,000 years at up to 1 kyr/s).
2. How long the "First people" start takes on each device (35 s at XS and 140 s at M here, in Node).
3. Pixel 9a and Chromebook fps with the M3 presets and the Life presets, on a world past ~2 Gyr; the Chromebook's dips from session 2.

New layers still plug into `render/layers.ts` plus a colorizer in `worker/layerdata.ts` (or `worker/peopleview.ts` for civilization data).
