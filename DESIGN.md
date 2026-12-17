# Worldgen: Design

This is the reference document for the whole project. It is written before any code. Every later session reads it. If code and this document disagree, one of them is wrong: fix the one that is wrong and record why in the change log at the end.

Conventions used below:

- *N* is the number of grid cells, *c* a cell index, *p* a plate index, *t* the world time in years since the planet formed, *dt* a tick length.
- "Deterministic" means bit-identical results across runs, browsers, worker counts and devices for the same seed and settings.
- Constants marked `(tune)` are starting values that session 9 tunes. The structure of the rule does not change when a constant is tuned.

---

## 1. Tech stack decisions (made once)

| Concern | Decision | Why |
|---|---|---|
| Language | TypeScript 5.9, `strict`, `erasableSyntaxOnly`, explicit `.ts` import extensions | Erasable-only syntax (no enums, namespaces or parameter properties) lets Node 22+ run the simulation sources directly. Worker-thread determinism tests and the session-9 headless batch then run with no build step, from exactly the code the browser runs. |
| Rendering | **Three.js r187 with our own GLSL ES 3.00 `ShaderMaterial`s** for terrain, ocean, atmosphere, clouds, stars and overlays | Every pixel of the globe comes from our shaders. Three supplies the plumbing we would otherwise rewrite: context-loss handling, buffer and texture management, integer vertex attributes, render targets (exports, picking), instancing (satellites, cities), wide lines (rivers, routes), async shader compilation (`compileAsync`, so the first frame never blocks) and per-chunk frustum culling. We use about 10 draw calls a frame, so Three's overhead is negligible on integrated graphics. Raw WebGL2 would save about 120 KB gzipped and cost weeks. |
| WebGPU | Not in v1. Optional later via a second renderer behind the same `GlobeRenderer` interface, falling back to WebGL2. | WebGL2 is the baseline and reaches the visual target. |
| UI framework | **Preact 10 + @preact/signals** | 10 KB. Signals bind high-frequency values (year, speed, stats) straight to DOM text nodes without re-rendering components, which is what keeps panels from stuttering at 10 sim updates a second. JSX keeps panel code readable for every future session. |
| Styling | Hand-written CSS with custom properties (design tokens), no CSS framework, no web fonts (system UI stack), inline SVG icons | Offline-first, no layout shift from font loading, nothing to download. |
| Build | **Vite 8**, `base: './'` (relative asset URLs) | The same build works at `/worldgen/` on GitHub Pages, at any other path, and inside a Claude artifact. |
| Workers | Module workers created with `new Worker(new URL('…', import.meta.url), { type: 'module' })`. Helper workers are created by the main thread and handed to the sim worker as `MessagePort`s (no nested workers). | Works in every Chromium, including Android. No SharedArrayBuffer (GitHub Pages cannot send COOP/COEP), so all data moves as transferable `ArrayBuffer`s. |
| Tests | Vitest 5 (unit and simulation, in Node). Playwright 1.63 library scripts (end-to-end, screenshots, frame time, input latency) against the built app in Chromium. | |
| Deploy | GitHub Actions on push to `main`: `npm ci → npm test → npm run build → actions/upload-pages-artifact → actions/deploy-pages` | |
| Offline | Hand-written service worker (`sw.js`) whose precache list is generated at build time by a small Vite plugin, plus a web manifest. Registered only on http(s) origins that allow it. Nothing depends on it. | The app must work as a plain page and as a Claude artifact. |

### 1.1 The geodesic grid (exact construction)

**Type.** Icosahedral geodesic grid, Class I, frequency *f*. Cells are the vertices of a subdivided icosahedron: N = 10·f² + 2 cells. 12 cells are pentagons and the rest are hexagons. There are 20·f² triangles and 30·f² edges. No stretching at the poles.

**Construction (deterministic, using only `+ − × ÷ √`):**

1. The 12 icosahedron corners are the normalized cyclic permutations of (0, ±1, ±φ), with φ = (1+√5)/2, in a fixed order. The 20 faces are listed counter-clockwise (CCW) as seen from outside.
2. *f* is factored as 3^b · 2^a. Apply b trisection steps, then a bisection steps. One step with factor *k* splits every spherical triangle (A,B,C) into k² triangles using the planar lattice points (A·(k−i−j) + B·i + C·j)/k, each **normalized** onto the unit sphere. Points on a shared edge are created once, from the edge's lower vertex index toward the higher one, through a `Map` keyed by `lo·N_max + hi`, so both triangles that share the edge get bit-identical points.
3. Because every new point lies on the parent's edge arcs or inside it, the child triangles tile each parent spherical triangle exactly. Recursive normalization keeps cell areas far more uniform than a one-shot lattice; the measured max/min cell area ratio is recorded in PROGRESS.md.
4. **Spatial reorder:** each cell is given a cube-map bucket (dominant axis, then a 64×64 bucket within that face) and cells are stable-sorted by (bucket, construction index). Neighbouring cells then sit close together in memory.
5. **Adjacency:** CSR arrays `nbrStart[N+1]`, `nbr[]`. Each ring is in CCW order, built by walking the triangle fan around the vertex (exact; no angles are computed).
6. **Per-cell derived data:** position as float64 (simulation) and float32 (rendering); latitude `asin(z)` and longitude `atan2(y,x)` via `dmath`; local east/north unit vectors; area (one third of each incident spherical triangle, from `tan(E/2) = |a·(b×c)| / (1 + a·b + b·c + c·a)`); chord-based neighbour distances.
7. **Point location** `locate(x) → nearest cell`: start from a cube-map bucket hint (or a caller-supplied hint, which is usually the previous answer), then greedy-walk to whichever neighbour has a larger dot product with *x* until none does. On a near-Delaunay geodesic mesh this returns the true nearest vertex. `locateTriangle(x)` then tests the 5–6 triangles around that cell with edge-plane signs and returns the triangle plus its planar (gnomonic) barycentric coordinates, which are continuous across shared edges.

**Resolution ladder.** World size is part of the world settings, and so part of the seed code. A world shared from a desktop to a phone keeps its size, so the same code always makes the same world.

| Size | f | Cells (N) | Mean cell spacing (Earth radius) | Use |
|---|---|---|---|---|
| T (test planet) | 4 | 162 | 1,770 km | Unit tests. Runs the real loop. |
| XS | 32 | 10,242 | 223 km | phone-low |
| S | 48 | 23,042 | 149 km | phone-mid |
| M | 64 | 40,962 | 111 km | phone-high and desktop-low (the Chromebook reference) |
| L | 96 | 92,162 | 74 km | desktop-mid |
| XL | 128 | 163,842 | 56 km | desktop-high |

**Region grids** for coarser systems use the same construction: life regions at f_L = f/4 (for M: f_L = 16, 2,562 regions), and climate latitude bands at 180 bands. A cell maps to its region with `locate`.

**Render mesh.** Every simulation triangle is subdivided into a k×k planar lattice (k = render refinement). Each render vertex stores `simTri` (uint32) and `bary` (vec2). The vertex shader fetches the triangle's three cell ids from a `usampler2D` and the cells' fields from float data textures, so a new simulation state is a texture upload and never a mesh rebuild. Vertices on simulation-triangle edges are duplicated, but they are computed with the canonical edge orientation, so they are bit-identical and the mesh has no cracks.

### 1.2 Device tiers (concrete numbers)

The probe runs at startup. Everything heavy runs off the main thread, and it finishes in under 400 ms.

| Measurement | How |
|---|---|
| `cores` | `navigator.hardwareConcurrency` (default 4) |
| `memGB` | `navigator.deviceMemory` (Chrome reports at most 8; default 4) |
| `cpuScore` | The sim worker times a fixed kernel (2 M xoshiro draws plus 200 k `dmath.sin`, then a grid build at f=32) and reports kernel-iterations per ms. Reference: Chromebook (i3-1115G4) ≈ 1.0; Pixel 9a ≈ 1.1; desktop i7 ≈ 2.5. |
| `gpuScore` | Draw a fixed fragment-heavy shader (6-octave value noise, lighting) into a 1024×1024 framebuffer 8 times. Time it with `EXT_disjoint_timer_query_webgl2` when present, otherwise with wall time around a synchronous `readPixels`. Report megapixels per ms. Reference: Intel UHD (Chromebook) ≈ 1.0; Mali-G715 MC7 ≈ 0.9; GTX 1060-class ≈ 6. |
| `family` | `phone` if `(pointer: coarse)` matches and `min(screen.width, screen.height) ≤ 600` CSS px, otherwise `desktop` |
| `pixels` | `innerWidth × innerHeight × devicePixelRatio²` |

**Score** S = 0.5·gpuScore + 0.3·cpuScore + 0.1·(cores/8) + 0.1·(memGB/8).

| Tier | Chosen when | World size | Terrain LOD (px per triangle edge) | Terrain normals | Max DPR | Sim helpers | Clouds / atmosphere |
|---|---|---|---|---|---|---|---|
| phone-low | phone, S < 0.6 | XS (10,242) | 7 | sim gradient | 1.5 | 1 | 2D cloud shell, 4-sample atmosphere |
| phone-mid | phone, 0.6 ≤ S < 1.2 | S (23,042) | 6 | displayed surface | 2.0 | 2 | full |
| phone-high | phone, S ≥ 1.2 | M (40,962) | 5 | displayed surface | 2.0 | 2 | full |
| desktop-low (reference Chromebook) | desktop, S < 1.6 | M (40,962) | 5 | displayed surface | 1.25 | 2 | full |
| desktop-mid | desktop, 1.6 ≤ S < 3.5 | L (92,162) | 4 | displayed surface | 1.5 | 3 | full + cloud shadows |
| desktop-high | desktop, S ≥ 3.5 | XL (163,842) | 3 | displayed surface | 2.0 | min(cores−2, 6) | full + cloud shadows |

The Detail panel shows the measurements, the chosen tier and every derived value (and the live patch count and pixel ratio). Each value can be overridden, and overrides persist. The terrain is a CDLOD quadtree (§5.1): its triangle count follows the screen, not the world size — about 300–1,500 patches of 256 triangles (0.1–0.4 M triangles) whatever the zoom. **Dynamic resolution** (§5.4) then lowers the pixel ratio in steps if frames stay over the tier's target.

### 1.3 Random numbers (named algorithms)

- **Sequential streams: xoshiro128\*\*** (Blackman and Vigna 2018), with 128 bits of state as four uint32s, using `Math.imul` and `>>>`. One stream per system and purpose (`tectonics`, `climate.noise`, `life.speciation`, `history.war`, …).
- **Stream seeding: SplitMix32.** The stream key is `fmix32` chained over (seedLo, seedHi, FNV-1a-32(streamName), subIndex). SplitMix32 expands that key into the four state words; an all-zero state is replaced by a fixed constant.
- **Order-independent per-item randomness: counter hash** `hash32(k0,k1,k2,k3)`, which is the MurmurHash3 x86-32 block mixing over 4 words followed by `fmix32`. Anything computed per cell or per entity that could run in parallel takes its randomness from `hash32(streamKey, itemId, tick, salt)` and never from a sequential stream. The result therefore cannot depend on iteration order or on how work is split between workers.
- Floats: `u32 × 2⁻³²` in [0,1). 53-bit floats combine two draws when needed. Normal deviates use Box–Muller built on `dmath.log`, `dmath.sin` and `dmath.cos`.
- The **world seed** is 40 bits, written as 8 Crockford base-32 characters.

### 1.4 Deterministic math

ECMAScript guarantees correctly rounded `+ − × ÷` and `Math.sqrt`, and exact `Math.floor/ceil/round/trunc/abs/min/max/sign/imul/fround/clz32`. Everything else (`Math.sin`, `exp`, `pow`, `atan2`, `hypot`, the `**` operator, …) is implementation-approximated, so **it is banned in `src/sim/**`**. A unit test scans the sources to enforce this. The scan also bans `Math.random`, `Date`, `performance.now` and `crypto`.

`src/sim/dmath.ts` provides `sin, cos, tan, atan, atan2, asin, acos, exp, log, log2, pow, sinh, cosh, tanh, cbrt, hypot` built only from the guaranteed operations: Cody–Waite argument reduction, then Taylor or atanh series with fixed term counts, and exponent assembly through `DataView` bit manipulation (which is exact). Accuracy is within 2·10⁻¹⁵ relative on normal inputs. The results need not equal `Math.*`; they need to be identical everywhere.

Simulation state is stored in `Float32Array`, `Float64Array` or integer typed arrays. Float32 stores round ties-to-even, which is deterministic. Reductions over cells use **fixed blocks** of 4,096 cells: partial sums are computed per block, then added in block order. A reduction is therefore independent of how cells are split across workers.

### 1.5 IndexedDB schema

Database `worldgen`, version 1.

| Store | keyPath | Indexes | Record |
|---|---|---|---|
| `worlds` | `id` (string UUID made from the seed code and a counter) | `updatedAt` | `{ id, name, seedCode, settings, createdAt, updatedAt, year, era, fingerprint, thumbnail?: Blob, formatVersion }` |
| `snapshots` | `[worldId, year]` | `worldId` | `{ worldId, year, formatVersion, bytes: ArrayBuffer, fingerprint }` |
| `events` | `[worldId, seq]` | `worldId` | event-log chunks of 1,024 events (session 7) |
| `milestones` | `id` | `worldId`, `kind` | cross-world milestones (session 8) |
| `prefs` | `key` | | `{ key, value }` for presets, overrides and alert subscriptions |

The dock layout is also mirrored to `localStorage` (`worldgen.layout.v1`), so it can be read synchronously at boot before IndexedDB opens. That way the first paint never jumps.

**Binary snapshot format** (`formatVersion = 2` since session 2, little-endian, `src/sim/serialize.ts`): the magic `WGEN`, a u32 format version, a u32 header length, then a UTF-8 JSON header `{ meta, arrays: [{ name, type, offset, length }] }`, padded to 8 bytes, then the raw typed-array data. `meta` holds settings, year, tick counters, flags, RNG states as integer arrays, the event log and the small entity tables. Every typed array (cell fields, particles, plates, frame maps) is one entry. JSON numbers round-trip doubles exactly, so the whole format is lossless. When `CompressionStream` exists, the platform layer gzips the file for storage. Loading re-submits the pending lag-1 job from the loaded state, so a loaded world continues bit-identically (tested).

---

## 2. Data structures

### 2.1 Layout principle

All per-cell state is **structure-of-arrays**: one typed array per field, owned by the `World` object in the sim worker. Each array is backed by its own `ArrayBuffer`, so any field can be copied and transferred to the main thread or a helper without serializing. Entities live in **tables** with stable integer ids. Ids are never reused within a world, and id 0 means none. Entities link to each other only by id. Strings (names) are never stored as final text. A name is a reference to a *lexeme* (a `NameRef`: language id plus morphemes, §2.6), and the display form is derived for a given year (see 3.8). The history model (ids, edges, events, claims) is fixed in §2.6.

### 2.2 Grid (static, from f)

`N, f, pos64 (3N), pos32 (3N), lat (N), lon (N), east (3N), north (3N), area (N, steradians), nbrStart (N+1), nbr (≈6N), tri (3T), triNbr…, cellTriStart/cellTri (incident triangles), bucket (6·64·64)`.

### 2.3 Per-cell fields (simulation state)

| System | Field | Type | Unit or meaning |
|---|---|---|---|
| Planet | `elev` | f32 | m above datum (sea level is the scalar `seaLevel`) |
| | `plate` | u8 | plate id that owns the cell's visible crust |
| | `crustType` | u8 | 0 oceanic, 1 continental |
| | `crustAge` | f32 | Myr since the crust formed |
| | `thick` | f32 | crust thickness, km |
| | `orogeny` | f32 | 0..1 recent mountain building (roughness, earthquakes) |
| | `volcanism` | f32 | 0..1 volcanic activity |
| | `boundary` | u8 | 0 none, 1 divergent, 2 convergent, 3 transform, 4 collision |
| | `mana` | f32 | magic field (0 when magic = 0) |
| Climate | `tempMean` | f32 | °C, annual mean at the surface |
| | `tempAmp` | f32 | °C, half the seasonal swing |
| | `precip` | f32 | mm/yr |
| | `windE, windN` | f32 | prevailing near-surface wind (m/s, east/north) |
| | `currentE, currentN` | f32 | ocean surface current (ocean cells) |
| | `cloud` | f32 | 0..1 mean cloud fraction |
| | `ice` | f32 | 0..1 permanent ice cover |
| | `biome` | u8 | biome id (3.4) |
| Hydrology | `flowTo` | i32 | receiver cell, or −1 for ocean or a terminal lake |
| | `discharge` | f32 | m³/s |
| | `lake` | f32 | lake water depth, m (0 if none) |
| | `basin` | i32 | drainage basin id |
| Life (S4) | `npp` | f32 | gC/m²/yr (as built: per life region, §3.6a) |
| | `plantCover` | f32 | 0..1, owned by the life system (`LifeState.plantCover`, with an RGB producer `pigment`); 0 on a lifeless world (§3.6a) |
| | `richness` | u16 | species count of the cell's region (as built: worked out from the region entries for display, §3.6a) |
| Peoples (S5) | `pop` | f32 | persons/km² |
| | `owner` | u16 | polity id |
| | `culture, religion, language` | u16 | ids |
| | `settlement` | i32 | settlement id or −1 |
| | `infra` | u16 | bit flags: road, rail, canal, farm, mine, irrigation, port, wall, … |

Plates (tectonics state, see 3.1): `plateQuat (4·P f64), plateAxis (3·P f64), plateOmega (P f64, rad/Myr), plateAlive (P u8), plateHeat (P f64), plateBorn (P f64)`; particles: `pPlate (i16), pFrame (i32), pThick, pAge, pOrogeny, pVolc (f32), pType (u8)` with a LIFO free list; `frameMap (Int32, P_cap × N)`, which maps a plate's frame cell to a particle or −1.

### 2.4 Entities and links

```
Species    { id, nameLex, parent, born, extinct?, clade, kingdom, realm, trophic, traits{…}, pigment, regionsPop (sparse) }
Culture    { id, species, language, religion, parent?, values[8], subsistence, born }
Language   { id, parent?, born, phonology, morphology, lexiconSeed, soundChanges[{year, rule}] }
Religion   { id, founder?(Person), born, parent?, doctrine{…}, holySites[] }
Polity     { id, nameLex, level, culture, capital(Settlement), ruler(Person), born, ended?, gov, techBits(Uint32Array), techLog[], relations{polityId → {opinion, treaty, war?}}, treasury, army, stability }
Settlement { id, cell, names[{year, lex}], founded, abandoned?, polity, pop, sizeClass, eras[], walls?, districts[] }
Person     { id, nameLex, born, died?, polity?, culture, roles[], parents[2], spouse?, children[], deeds[eventSeq…] }
Artifact   { id, nameLex, made, maker(Person), kind, holders[{year, person|polity|ruin}], lost? }
Ruin       { id, settlement, cell, abandoned, builders(Culture), discoveries[{year, polity, givenName, attributedTo, myth}] }
Tech       static (Section 7); per polity: techBits and techLog[{tech, year, method, source?}]
War        { id, nameLex, sides[[polity…],[polity…]], start, end?, battles[], outcome }
Battle     { id, war, year, cell, nameLex, attacker, defender, strengths, losses, victor }
Event      { seq, year, type, actors[], places[], objects[], data{} }    ← append-only log, the backbone
```

All entity tables are append-only within a world, with end dates instead of deletion, so links never break. Every major event has the ids of the people, places and things involved; encyclopedia pages, the chronicle, follow alerts and the soundtrack all read from the event log.

### 2.6 History model: locked decisions (Dec 2026)

These are fixed now, before any life or peoples code, so sessions 4–8 build on one model instead of inventing parallel ones. Sessions implement them when their systems need them; nothing here is built in session 2 beyond the type helpers noted.

1. **Identity.** Every entity is `EntityRef {kind, id}` with `id` a per-kind integer serial, allocated in simulation order and **never reused** (end dates instead of deletion; id 0 means none). Its text form, used in save files, URLs, search and `{id}` tokens in generated text, is `kind:base36(id)`, e.g. `polity:2s` (`refKey`/`parseRefKey` in `src/sim/events.ts`). Every entity has `born`, optional `ended` and a `NameRef` (item 5).
2. **Relationships are time-bounded edges** `{from, to, type, start, end?, eventId}` and nothing else: ancestry, membership, ownership, location, naming (`namedBy`), vassalage, war. The entity tables in §2.4 keep only identity and intrinsic fields; fields there such as `parent`, `polity`, `holders[]` and `names[]` are views over edges. One edge table, append-only, sorted by (start, from, type) so iteration is deterministic.
3. **The event log is the source of truth for history.** `WorldEvent` (§8) is append-only and typed, and gains `causes: seq[]` (the events that led to it; the chronicle's "Weakened by the famine of 412, …" comes from these) and a tier:
   - **A** always kept: polity changes, wars, migrations, tech acquisitions and losses, disasters, supercontinents, first-of-kind events;
   - **B** kept but cullable: individual deeds, artifacts;
   - **C** aggregated into per-decade statistics, never stored singly.
   Scrubbing uses keyframes plus deterministic replay (`SnapshotStore`, §8): a keyframe every 50 years on desktop and every 100 on the phone in the historic era. Derived fields are recomputed after loading a keyframe, never stored.
4. **True vs believed history.** Truth is the event log. Belief is the log plus **claims**: `Claim {id, holder (people), about (event or entity), assertion, kind: 'as-told' | 'misattributed' | 'mythic', createdBy (event)}`. The UI offers "true" and "as told by …" views of any page and of the chronicle. Ruin discovery (§3.11) is the first producer of claims.
5. **Names are etymons, not strings.** `NameRef {language, morphemes[], coinedAt, coinedBy (event)}`. The surface form at year y applies the language's ordered sound-change rules dated ≤ y along its ancestry (§3.8), memoized on (NameRef, rule cursor) in an LRU. A rename is a new `namedBy` edge, so every place keeps its name history. Conquerors keep an old name (repaired to their phonotactics), translate it (via the morphemes' meanings) or replace it, chosen by xenophilia, language distance and time.
6. **The food-surplus gate is an invariant, not a tunable** (the user's kill criterion, restated in session 2: "a settlement before any reliable food surplus"; it was "a city before farming"). No settlement of any size exists without a food-surplus tech: `cultivation` (farming), `animal_husbandry` (herding) or `fishing`. Each needs its base in reach: domesticable plants, a domesticable animal, or a coast (§3.7). The tech-graph validator allows a `settlement` effect only on those three and requires one of them under every tech that needs a settlement or chiefdom. The session 9 batch fails any world that violates it.
7. **Decision contract** (§4): observe → legal actions → submit → validate → apply, the same for AI agents and human players, with human choices recorded as events so replays are exact.
8. **Tech nodes** have knowledge (with OR-groups), society and resource requirements (§7), and every acquisition is recorded with its method (§3.9).
9. **Memory discipline.** Hot state (typed arrays, struct-of-arrays tables) holds only live entities. Dead individuals are culled unless a tier-A event, an artifact or a claim references them (the Dwarf Fortress pattern). Territory history is stored as run-length diffs per keyframe. Budgets are soft and enforced by culling, not by hard caps on languages or peoples.
10. **Overlay/query boundary.** The UI never reverse-engineers state. Ranges, territories, influence and heatmaps come from a simulation `overlay(entity, kind, year)` query that returns per-cell values for the colorizers (§5 layer system).

### 2.5 State fingerprint

`fingerprint = hash64(…)` is two independent MurmurHash3-style 32-bit lanes with different seeds, printed as 16 hex digits. It is fed, in this fixed order:

1. tick counters and `t`
2. for each live plate: id, quaternion, Euler axis and ω as float64 bits
3. `plate` (u8 per cell), `elev` (f32 bits), `seaLevel` (f64 bits)
4. every population count: species region populations sorted by (species, region), and `pop` per cell (f32 bits)
5. per polity, sorted by id: id, level, capital, ruler, territory size, treasury and army (f64 bits)
6. per polity: the tech bitset words

---

## 3. Simulation rules

### 3.0 Time, eras and the scheduler

`t` is a float64 count of years; ticks always land on integer years. Systems tick on fixed intervals that depend on the era. The era is a pure function of world state, so the tick sequence is identical no matter how fast the UI plays.

| Era (entered when) | Tectonics dt | Climate | Hydrology | Life | Peoples | Disasters |
|---|---|---|---|---|---|---|
| Formation (t = 0, surface molten) | 2.5 Myr | every 2nd tick (`CLIMATE_EVERY`) | with climate (once oceans exist) | none | none | impacts |
| Geologic (crust solid, `Ts < 1300 K`) | 2.5 Myr | every 2nd tick (`CLIMATE_EVERY`) | with climate | none | none | impacts, supervolcanoes |
| Biologic (first life) | 1 Myr (as built: still 2.5 Myr, §3.6a) | every 10 kyr (ice-age cycles) and after each tectonic tick (as built: every 2nd tick) | with climate | 10 kyr (as built: every tectonic tick, inline, §3.6a) | none | all, yearly rate × dt |
| Historic (first people) | 1 Myr | base every 100 yr plus a yearly anomaly | with climate base | 100 yr | 1 yr (10 yr for band-only worlds) | yearly |

The **scheduler** keeps a `nextTick` per system and processes the earliest due tick. Ties go in a fixed system order: disasters, tectonics, erosion, climate, hydrology, life, peoples, legends. The driver (outside `src/sim`) is asked to "advance to year T" and processes whole ticks up to T. Wall-clock time only decides *when the driver yields*; it never changes what a tick computes.

**Lag-1 jobs.** Expensive, pure, self-contained computations (climate plus hydrology for a geologic tick, life-region updates, overlay colorization) are submitted as *jobs* at tick *k*. Their results are consumed at tick *k+1*. In single-worker mode the job runs inline at submission; in multi-worker mode it runs on a helper while the coordinator computes the next tectonic tick. The dataflow graph is identical in both modes, so the results are identical. This is how parallelism works without SharedArrayBuffer. In formation and geologic time the climate-and-hydrology job is submitted every `CLIMATE_EVERY = 2` tectonic ticks (5 Myr), and on the tick the oceans appear; the schedule is keyed to the tick count, so it is deterministic. In between, erosion and sediment routing use the last result.

**What the globe draws (session 2).** Tectonics, erosion and sea level move every tick, but the applied climate and hydrology describe the terrain of the tick their job was submitted on, one or two ticks (2.5–5 Myr) earlier. Drawing the current elevation under them put rivers ending mid-slope (35–50 % of land cells' paths) and sea biomes on 10–15 % of land. So the simulation keeps a copy of each job's input elevation and sea level, and on applying the result sets `world.shown` to it. Frames (`frame.ts`) and the inspector draw the terrain, coast, sea level, rivers, lakes and biomes from that snapshot, so everything on screen describes one moment, 2.5–5 Myr behind the clock in deep time and a year behind in historic time. `shown` is display-only: never saved and never fingerprinted. A loaded world starts with none (its current fields) until the next climate result. `tests/unit/display.test.ts` checks a frame's coast, biomes and rivers at odd and even ticks without settling, and fails if frames draw the current elevation.

### 3.1 Planet formation and tectonics

**Pipeline (adopted Dec 2026, see §11).** The physical world is built by processes, not decorated afterwards: *warped tectonic shape → tectonic uplift and isostasy → erosion that also deposits (sediment moves downhill along the river network) → hydrology → climate with moisture recycled over land*, and every stage is judged against Earth-calibrated diagnostics (§3.1a, §10), not by eye alone. Relief that only a renderer adds (§5.1) never changes the land/sea or the sim's numbers.

#### 3.1a Earth-preset targets (judged by `scripts/worldstats.ts`, the unit tests and the session 9 batch)

Measured with `node scripts/worldstats.ts S 1500 50 <seed>`. The hypsometry rows come from three seeds (TESTWRLD, ALPHA001, BRAVO002) after stream-power erosion, at 300, 600, 900 and 1,200 Myr unless noted. The climate and supercontinent rows come from six seeds (adding CHARLIE3, DELTA004, ECHO0005) after the climate tuning. The climate tuning moved hypsometry a little: six-seed averages over 300–1,500 Myr are land 28 %, below 200 m 36 %, below 1 km 74 %, median 380 m, mean 762 m, above 3 km 4.3 %, endorheic 7 %, lakes 1.8 %. **These bands judge the Earth preset only** (§11.1): other planets report the same numbers but are never tuned toward them. The relaxation-law values that stream power replaced are in brackets.

| Diagnostic | Target band (Earth preset) | Measured (Dec 2026, size S) |
|---|---|---|
| Land fraction | 26–32 % at ocean 71 % | 20–34 % (average 28–30 %) [28–36 %] |
| Land below 200 m | 22–30 % (interpolated: 17 % of land is below 100 m) | 21–43 %, average 33–35 % ⚠ slightly high [7–35 %] |
| Land below 1 km | 65–75 % | 60–81 %, average 69–75 % ✅ [81–89 %] |
| Median land elevation | 380–500 m (ETOPO1 ≈ 420 m, Kossinna ≈ 466 m) | 266–766 m, average 378–460 m ✅ [289–413 m] |
| Mean land elevation | 750–900 m | 622–1,037 m, average 749–891 m ✅ [515–686 m] |
| Land above 3 km | 1–3 % | 3–8 %, average 4–6 % ⚠ high (above 5 km: 0–2 %) [2–4 %] |
| Endorheic land | 15–22 % (MERIT: 18.8 %) | 4–17 %, average 8–9 % ⚠ low (outlets now incise and drain basins; drier interiors, §3.2, should raise it) [10–23 %] |
| Lake area | 1–3 % of land, long-tailed sizes | 0.8–2.4 % ✅ (size distribution not measured) [2.0–4.9 %] |
| Continental share of precipitation from land ET | 35–45 % (van der Ent: 40 %) | 35–36 % average from 600 Myr (six seeds: 25–41 %) ✅ (bare soil before land plants: 11–14 %) |
| Mean land precipitation | ≈ 800 mm/yr | 704 average from 600 Myr (508–865) (slightly low) |
| Precipitation 1,500–2,500 km inland ÷ coast (35–60° latitude) | ≥ 0.45 | flat test continent 0.62–0.72 ✅ (unit test); generated worlds 0.04–0.51, average 0.2 ⚠ (few cells qualify; most lie behind collision belts) |
| Farthest point from the sea | ≈ 2,500 km (Eurasia; Africa 1,800, N. America 1,650) | 1,000–1,900 km before stream power (was 835–990 km before sediment routing); not re-measured |
| Supercontinent (largest continental-crust body ≥ 75 % of continental crust) | 1–3 assemblies per Gyr, 15–30 % of time assembled; median cycle 300–700 Myr | **End of session 2, twelve seeds** (TESTWRLD, ALPHA001 … KILO0011, 50 Myr checkpoints to 1.2 Gyr): 11 of 12 form **and** break up a supercontinent within ~1 Gyr (GOLF0007 assembles at 150 Myr and breaks up at 500; ECHO0005 peaks at 74 %, just under the threshold). 0–5 assemblies per seed, typically 2–3; assembled 0–52 % of checkpoints from 200 Myr, average 27 %. Many assemblies last a single 50 Myr checkpoint (rift/weld churn). Earlier, six seeds: 5 of 6, average 17 %. Very sensitive to small changes anywhere. Plates 5–8 (Earth: 7 major). |
| Craton elongation (PCA axis ratio) | median 1.8–3 | aspect 1.6–3.2 by construction; to measure after drift |
| Plate speeds | slab-attached oceanic 4–10 cm/yr, continent-heavy 1–4 cm/yr | ω 0.02–1.6 °/Myr ≈ 0.2–18 cm/yr at R⊕; to measure the distribution |

**Re-measured at the end of session 2** (twelve seeds, size S, 300–1,200 Myr, with biomes, the carbon cycle, ice-volume sea level and disasters on; per-checkpoint range, then the range of the per-seed averages): land 17–36 % (26–29 %) ✅; below 200 m 26–53 % (35–41 %) ⚠ high; below 1 km 61–85 % (73–79 %) ⚠ slightly high; median 174–659 m (304–383 m) ⚠ low; mean 467–980 m (646–775 m) ⚠ low; above 3 km 1–8 % (3.1–4.3 %) ⚠ slightly high; endorheic 2–21 % (6.9–12 %) ⚠ low; lakes 0.5–2.6 % (1.2–1.6 %) ✅; recycled share 14–51 % (33–36 %) at the band's edge; land precipitation 483–944 mm (676–749 mm); inland ÷ coast 0.04–1.33 (0.18–0.67, mean 0.40) ⚠ just under 0.45. Not tuned toward the bands in this session (§11.1); that is session 9's batch work.

The bands are wide on purpose: single worlds vary, and several are interpolations (the "below 200 m" bin is not printed in any source). The numbers that produce them are engineering starting points for session 9, not literature constants.

**Planet parameters** come from the settings: radius R = R⊕ · size, surface gravity g (in g⊕), axial tilt ε, day length D (hours), suns {Lᵢ}, moon count, ocean fraction o, magic μ, harshness h.

**Surface temperature during formation:** `Ts(t) = Teq + (1800 − Teq) · exp(−t / 30 Myr)` (K), where `Teq` is the radiative equilibrium from the suns. The surface is a magma ocean while Ts > 1300 K (shown as glowing lava). Oceans condense once Ts < 400 K; until then sea level is −∞ and there is no hydrology.

**Initial plates.** P₀ = round(9 + 5·size + 4·u) plates, with u from the `tectonics` stream. Seeds are drawn uniformly over cells. Plates grow from the seeds by randomized multi-source flood fill: a priority queue keyed by `distance + 0.6·noise(cell)`, ties broken by cell index. Each plate gets an Euler axis (uniform on the sphere) and ω ~ U(0.25°, 1.1°) per Myr (tune). Initial crust is oceanic everywhere: thick 7 km, age U(0, 60) Myr. In addition, C = round(3 + 3u) **cratons**, together half of the continental target area (Archean-style early nuclei), are continental. Each craton i has a weight 0.6 + 0.8u (its share of the area), a centre and a long-axis direction uniform on the sphere, and an aspect ratio 1.6–3.2. Its shape is an ellipse in a domain-warped metric: cell positions are warped by `0.22·fbm(pos·2.2)` (4 octaves, `craton.warp` stream) and the potential is `1 − ρ/R + 0.42·fbm(pos·7)` (5 octaves, `craton.rough`), with ρ the ellipse radius in gnomonic tangent coordinates (u·aspect^−½, v·aspect^½) and R = √(share/π). Cells are taken from the highest potential down (ties by index) until the craton has its area, so shapes are irregular — peninsulas, bays, offshore islands — and the area is exact. Thickness is `30 + 4.5·m + 4.5·inland·noise` km with `inland` the normalized potential (0 at the margin) and `m = min(inland/0.35, 1)`: thin shelves and coastal plains at the margins, thicker interiors. The continental target is `clamp((1 − o)·1.4, 0, 0.95)·4π` sr (Earth has 29 % land but about 41 % continental crust: shelves and slopes are flooded continent).

**Plate frames (no numerical diffusion).** Each plate's crust is stored as particles at fixed *frame cells* in that plate's own rotating frame. `frameMap[p][s] = particle | −1`. The plate's orientation is a float64 unit quaternion Q_p. A particle at frame cell s is at world position `Q_p · pos[s]`. Plates rotate; particles never get resampled. This avoids the blurring that per-step interpolation causes.

**Tectonic tick (dt):**

1. *Rotate:* `Q_p ← quat(axis_p, ω_p·dt) ⊗ Q_p`, then renormalize (dmath sin/cos).
2. *Forward splat:* for each plate in id order and each frame cell s in index order with a particle k: `x = Q_p·pos[s]`, `c = locate(x, hint)`, and record a claim (c, p, k, d = x·pos[c]).
3. *Resolve each cell c:*
   - **No claims:** list the plates among neighbouring cells' winners, sorted by how many neighbours each owns (descending, ties to the lower id). For each, try the backward lookup `s = locate(Q_p⁻¹·pos[c])`. If `frameMap[p][s] ≥ 0`, that particle fills the cell (a discretization hole). Otherwise:
     - *in-plate heal:* if the top plate owns at least 4 of the neighbours, the hole is inside that plate (a rasterization gap, not a rift). Create a particle in its frame whose type is the majority type of those neighbours and whose thickness, age and orogeny are their averages (volcanism 0).
     - *divergent gap:* otherwise create a new oceanic particle (thick 7, age 0, volcanism 0.3) in the top plate at frame cell s, and mark the cell `boundary = divergent`.
   - **Claims from one plate:** the claim with the largest d wins. Duplicates are hidden, not destroyed.
   - **Claims from several plates (convergence):** take each plate's best particle. Rank them by buoyancy: continental beats oceanic, and then thicker continental or younger oceanic wins. The top particle keeps the cell. Each loser:
     - *oceanic loser → subduction:* the particle is destroyed (its frame map entry is cleared and it goes on the free list). The winner gets an **arc**: `volc += 0.5`. If the winner is continental: `thick = min(thick + 0.25 km · dt_Myr, 70)` (Andean arcs; 1.2 before session 2 made continents far too high), `orogeny = max(orogeny, 0.6)`. If the winner is oceanic (island arc): `thick += 0.9 km · dt_Myr`. When thickness reaches 18 km and the global continental area is below its target A_c*, the type becomes continental (crust growth).
     - *continental loser → collision:* the loser's crust **stacks onto the winner** (volume-conserving: `winner.thick += loser.thick`, up to a momentary 110 km), `orogeny = 1`, and the loser particle is removed (crustal shortening). Step 6b lets the stack collapse sideways into a plateau no thicker than 70 km (MAX_CONT_THICK, as under Tibet). Before session 2 half the loser's volume was destroyed, which thinned and flooded old continental interiors after every collision. The pair (p_w, p_l) adds the cell's area to `collisionArea[p_w][p_l]`.
     - `boundary = convergent` (or `collision`).
4. *Hotspots:* H = round(3 + 4u) fixed world-frame points (the mantle frame). The particle currently over a hotspot gets `thick += 1.5 km · dt_Myr` (capped at 30 km oceanic, 45 km continental) and `volc = 1`. This builds island chains as plates slide over them.
5. *Aging and decay:* `age += dt`; `orogeny ← orogeny · exp(−dt / 60 Myr)`; `volc ← volc · exp(−dt / 5 Myr)`.
6. *Kinematics* (ω in °/Myr): `ω ← ω·(1 − 0.02·dt·contFrac) + 0.25·dt·subFrac + 0.02·dt·(0.6 − ω)`, then **collision drag** `ω ← ω·exp(−1.2·dt·collFrac)`, clamped to [0.02°, 1.6°]. `contFrac` is the plate's continental fraction, `subFrac` the fraction of its boundary where its oceanic crust is consumed (slab pull), and `collFrac = min(1, collisionCells / (3.5·√plateCells))`, so continents that have collided lock up instead of grinding each other away. The axis random-walks by `0.05·dt` radians, using a hash keyed by (plate, tick). **Mantle downwelling (built, session 2):** the state holds a unit vector `sink`, drawn from the seed hash. Each tick, a plate that carries continent adds `MANTLE_STEER·dt·contFrac·(c × sink)/|c × sink|` to its axis before renormalizing, with `MANTLE_STEER = 0.2` (0.15 until stream power; erosion reshuffled the assemblies, and at 0.15 ALPHA001 never reached 75 %) and c the plate's continental centroid. So continents drift toward the downwelling and gather into a supercontinent. Without this, axes only random-walk, and continents met by chance: 0–1 assemblies in 1.5 Gyr.
6b. *Crustal spreading:* continental thickness diffuses between continental neighbours (Jacobi, from a snapshot, so order-independent and volume-conserving). The flow is **nonlinear**: only thick, hot crust flows fast (orogenic collapse), with factor `a·S(t_max) + a_low`, where `a = min(0.6, κ·dt/ℓ²)/6` with κ = 1500 km²/Myr, `a_low` the same with κ = 300 (slow creep and sediment redistribution), ℓ the cell spacing, t_max the thicker of the pair and S the smoothstep from 38 to 50 km. So cratons at normal thickness keep their roots instead of draining into thin accreted margins. Thickness is then clamped to [5, 110] km, and any continental crust still above 70 km gives its excess at once to continental neighbours below 70 km, in proportion to their room (what finds no room waits for the next tick). Continental crust thicker than 35 km also sheds `a·0.5·(thick − 35)` onto oceanic neighbours of the same plate (passive margins build out). This is orogenic collapse plus sediment spreading, and it keeps continents coherent instead of spiky.
7. *Suture* (built, session 2). A plate pair welds after `SUTURE_TICKS = 3` consecutive ticks (7.5 Myr) in which three conditions hold:
   - they are still colliding (some continental crust overridden this tick);
   - half the count of continental cells with a continental neighbour across their boundary is at least `SUTURE_CONTACT = 0.35` of the smaller plate's rim (3.5·√cells);
   - both plates are at least `SUTURE_MIN_AGE = 50 Myr` old, so a fresh rift does not re-weld.

   The counters are `sutureRun` (Pcap², saved). At most one weld per tick happens, and the plate with fewer cells joins the other. Each of its particles moves to the frame cell of the kept plate under its current position. Where two particles meet, continental crust stacks onto the thicker (volume-conserving, capped at 110 km) and oceanic crust is consumed. The kept plate keeps its motion and takes the cell-weighted mean of the two heats. Records the event `suture`. *First attempt, rejected:* the plan's "collision area > 0.35 of the smaller plate" measured per-tick overlap, which collision drag keeps tiny (median 3 % of the rim), so plates almost never welded. `sutureAge` (reopening old sutures) is not built; rifts cut where the heat is.
8. *Rift* (the rift line is roughened by `0.16·fbm(pos·3.5)`, 5 octaves, keyed by tick, so new margins are ragged). **Heat (session 2):** `heat_p += dt·(oceanArea_p/A − 0.07 + 0.6·(contArea_p/A − 0.05))`, with `heat ≥ 0`. Large oceanic plates break up, which keeps the plate count up. Heat trapped under continents breaks them up too: an assembled supercontinent goes after about 150 Myr. Welding continents onto a plate therefore does not make it rift sooner (the session 1 form, `(area − 0.07)·(1 + 1.5·contShare)`, did, and shredded every assembly). The plate splits when `heat > 25·(1 − 0.4h)·min(1, (plates/target)²)` and it holds at least 8 % of the sphere, with `target = clamp(round(9 + 5·R/R⊕), 6, 30)`. The (plates/target)² factor stops welding from leaving a planet with one to three plates. At most one rift per tick, lowest plate id first. The split is the great circle through the plate's centroid, or, for a plate carrying at least half of all continental crust, through its continental centroid, so a supercontinent splits through itself. The normal comes from the plate's random stream. One half becomes a new plate id with the same Q_p and frame cells, the halves get diverging axes, and `heat` resets. Records the event `rift` with `supercontinent: 1` when the plate carried a connected continental body of at least 60 % of all continental crust. Such a breakup also turns the downwelling into an upwelling: `sink` moves 90° along a seeded direction (orthoversion), so the next supercontinent assembles elsewhere.

   This insulation, rifting and suturing is what produces a supercontinent cycle with a period of roughly 300–700 Myr.
9. *Rasterize to fields:* plate, crustType, thick, age, orogeny and volcanism per cell from the winning particle. Elevation then comes from isostasy:
   - oceanic: `e = −2600 − 330·√min(age, 180) + 120·max(0, thick − 7)` m (Airy freeboard of basalt, ≈0.12 km per km)
   - continental: `e = 300 + 150·(thick − 35)` m
   - then `e = e_sea_relative / g` for positive relief (lower gravity, higher mountains), clamped to `[−11000, 9000/g]`.

**Erosion (every tectonic tick, once oceans exist; stream power since session 2).** A priority flood from the sea over the current crust surface gives every land cell a receiver and an outlets-first order. Q, the rain-weighted drainage area (each cell's area × (0.1 + min(P, 3000)/1000 mm)), is summed from the headwaters down. Each continental cell is then lowered implicitly toward its receiver's new surface and toward its graded level `ℓ_c = L + 40 m + 0.16 m/km · d_c` (d_c the distance to the *open* sea; see "graded to the open sea" below): `h' = max(ℓ_c, (h + F·h_r' + F_h·ℓ_c) / (1 + F + F_h))`. Here `F = 0.15·K·dt·√Q / (g·dx)` is **stream power** (E = K·√Q·S of rock, m = 0.5, n = 1, `SP_K = 0.25`/Myr), and 0.15 is the isostatic share of removed rock that shows as surface lowering, so old orogens persist as uplands while their roots rebound. `F_h = (0.3 + P/1500)·(r/2000 m)²·dt / 45 Myr`, r = h − ℓ_c, is **sub-grid relief**: valleys finer than the grid cut high ground, so broad plateaus whose cell-to-cell slopes are gentle still wear down, while low uplands barely feel it. Cells inside depressions (receiver higher) get no stream power, but their outlets do, so lakes drain as their sills wear down. The removed thickness, Δh·g/150 km, goes to the sediment routing below. *Why the graded floor:* stream power alone grinds land to sea level, so land area swung between 9 % and 31 % with small sea-level changes. *Why the relief term:* without it 12–16 % of land stood above 3 km. A quartic form (r/2500)⁴ was tried and rejected: it removed everything above 3 km and left 84–94 % of land below 1 km. *Why stream power replaced the session 1 relaxation* (`thick → b` with `τ_e = 18 Myr/(0.3 + P/1500)·(1 + (450/(r + 100))²)·1500/(r + 1500)`): that relaxation erodes by height, not slope, so it bunched 81–89 % of land below 1 km. Accretion (arc growth turning oceanic crust continental) only takes crust that stands within 1.5 km of sea level, so deep sediment-filled basins stay ocean floor.

**Built and still planned (Part B item 2).** Detachment-limited stream power is built (above), with the sediment routing below kept unchanged. Transport-limited deposition on land (`Kt·Q·S` capacity, alluvial plains) is not built: the routing already silts up lakes, closed basins and shelves. Add it in session 9 only if the land-below-200 m band needs it; it is at the top of the band now, so it does not. The per-tick order is uplift → isostasy → one erosion step → sediment routing. Hydrology runs every 2 ticks (lag-1). Erosion builds its own drainage tree from the current crust, so it never uses the stale tree. A monotone shaping curve on non-orogenic land is still allowed only as a last ±5-point correction, never as the main lowland source.

**Built (session 2): sediment follows the rivers.** Erosion is **mass-conserving** and local. Each cell's eroded volume (thickness × area) walks down `flowTo` (from the last climate job, lag-1) to its *mouth*: the first cell under the sea, or the end of a closed basin. There it fills the sea ring by ring, breadth-first, for up to `DELTA_RINGS = 8` rings:
- a sea closed off on continental crust is filled to `INLAND_FILL_DEPTH_M = 20` m below sea level, so inland seas silt up into lowland plains;
- flooded continent open to the ocean is filled to a shelf at `SHELF_DEPTH_M = 130` m (Earth's shelf break);
- oceanic crust is filled to `SLOPE_DEPTH_M = 200` m.

A mouth on the open sea keeps only `DELTA_KEEP = 0.25` of its load. The rest goes down the slope to the deep ocean and is spread over the oceanic margins of the continents, as in session 1 (thickness capped at 40 km), where most of it is later subducted. That deep-sea share is the sink that holds continental volume, and so freeboard and land fraction, in balance: without it, land rose to 35–39 %. A particle that shows in two cells takes fill only through its first cell, so the volume placed equals the volume routed (unit-tested to float32 precision). Mouths are processed in cell order, so the result depends only on the state.

**Built (session 2): graded to the open sea.** The erosion base level rises `GRADE_M_PER_KM` per km of distance to the *open* sea: sea water connected to oceanic crust. A closed sea on a continent is not a base level for the land around it. Before this change it was, and it caused a feedback that shattered continents: a flooded interior lowered the base of the land around it, which then flooded too. By 900 Myr the test seeds were archipelagos whose deepest interior was under 1,000 km from the sea.

Measured (session 1, test seed, size M): land hypsometry at 1.2 Gyr 11 % below 200 m, 48 % at 0.2–1 km, 33 % at 1–3 km, 7 % at 3–5 km, 1 % above 5 km (Earth: about 25/40/26/8/1). Session 2 (`scripts/worldstats.ts`, three seeds at size S, 150 Myr–1.2 Gyr): land 21–30 %; cumulative land below 200 m ~20–40 % (dipping to 4–14 % at checkpoints just after a sea-level fall), below 500 m 50–64 %, below 1 km 70–80 %, below 2 km 86–92 %, above 5 km 1–2 %; 2–8 land masses over 1 % of the land, the largest ≤ 56 %.

**Sea level.** The water inventory is set when the oceans condense: `W = o · 3.7 km · A_sphere / g` (from session 2, minus the ice volume). The sea level L solves `Σ_c area_c · max(0, L − e_c) = W` exactly: cells are sorted by elevation (ties by index) and the piecewise-linear volume function is solved in one pass. The continental area target is `A_c* = clamp((1 − o)·1.4, 0, 0.95)·A`; arc and margin conversion stop above it.

**Ice ages.** Two time scales, built in session 2 (`carbon.ts`).

*Glaciations (Geologic time and later): the carbon cycle.* CO₂ (`World.co2`, saved) is set by the balance of volcanic outgassing against silicate weathering, after Walker et al. (1981) and Berner's GEOCARB:
- Outgassing D = Σ area·volcanism (arcs, ridges, hotspots).
- Weathering W = K·Σ_land area·(P/1000)·e^{0.09(T − 15)}·(1 + 2·orogeny)·(1 − ice)·(CO₂/280)^0.3, times 0.4 before land plants.
- Each climate step moves CO₂ by (D/W)^0.7 in ratio, clamped 60–20,000 ppm. The carbon cycle's own time scale (~0.5 Myr) is shorter than a step, so CO₂ tracks the balance.
- The EBM's CO₂ forcing is 5.35·ln(C/280) W/m² (Myhre 1998), about 2.5 °C per doubling with the ice-albedo feedback. The first build's 20·log2 gave about 10 °C and had never mattered while CO₂ was fixed.
- So mountain belts in the wet tropics, continents drifting over the poles, land plants and quiet rifting each draw CO₂ down until ice sheets grow, and busy rifting brings it back.
- K = 0.018 is a calibration of an unknown scale: it puts the median CO₂ after land plants near the Phanerozoic proxy median (measured below).
- Measured over 600–2,000 Myr (TESTWRLD, ALPHA001, BRAVO002, CHARLIE3, DELTA004, with the disasters of §3.5 on): one to five glaciations per world, lasting 20–205 Myr, glaciated 3–38 % of the time (Earth's Phanerozoic is about 30 %), median CO₂ 490–790 ppm. Before land plants, CO₂ runs at 2,000–9,000 ppm.
- A glaciation starts in the event log when ice covers 5 % of the land (an Antarctica-sized sheet on an Earth) and ends below 2.5 %. The 3 %/1 % first tried labelled 80–97 % of all time an ice age, because high mountains and polar land keep some ice even at 900 ppm.

*Glacial cycles (from the Biologic era): orbital forcing.* `m(t) = a₁·sin(2πt/100 kyr) + a₂·sin(2πt/41 kyr) + a₃·sin(2πt/23 kyr)` with `a = (0.018, 0.012·(moons = 0 ? 3 : 1), 0.008)` multiplies insolation in the energy balance model, and the ice-albedo feedback turns it into glacial cycles.
- A term whose period is shorter than four climate steps is left out (its mean is zero). In Geologic time, with climate solves 5 Myr apart, every term is filtered: sampling a 41 kyr cycle every 5 Myr turns it into a false slow wobble.
- The cycles switch on by themselves once the climate steps are ≤ 5.75 kyr apart (session 4's finer steps). The phase is reduced before the sine, so it stays exact at billions of years.

**Ice and sea level.** Land ice holds water out of the sea: `W_sea = W − Σ_land area·ice·1,800 m·(0.4 + 0.6·share of iced neighbours)`. That is about 2 km of ice inside a sheet and half that for a lone cap.
- This gives about 25 m of sea-level fall per 1 % of the sphere glaciated, Earth's own ratio: Antarctica, at 2.7 % of the sphere, holds 58 m.
- The first plan's 70 m per 1 % was about three times Earth's.
- Measured: 5–56 m of sea held as ice during glaciations.
- Sea ice does not count.

**Mana (magic).** `mana_c = μ · clamp(ridge(noise3(pos·4)) + 0.6·volc_c + 0.3·orogeny_c, 0, 1)`, where `ridge(n) = (1 − |n|)⁸` makes ley lines and `noise3` is a deterministic value noise made with `hash32`. It is static per tectonic tick.

### 3.2 Climate

Inputs: per-cell latitude φ, elevation, ocean or land, ice, the suns, tilt ε, day length D, orbital forcing, and the global aerosol and impact forcing from disasters.

**Insolation.** For declination δ (k = 0..11 months, `δ = ε·sin(2πk/12)`), daily-mean insolation is `Q(φ,δ) = (S/π)·(h₀ sinφ sinδ + cosφ cosδ sin h₀)` with `cos h₀ = clamp(−tanφ·tanδ, −1, 1)`, where `S = 1361 W/m² · ΣLᵢ`. The annual mean and seasonal amplitude are computed for 180 latitude bands and linearly interpolated per cell. Two suns sum their luminosity; a distant companion adds a second annual cycle used only for rendering.

**Planetary scaling (session 9 tuning candidate).** The equator-to-pole contrast rises with rotation rate, gravity and radius and falls with atmospheric mass (Kaspi & Showman 2015). Above 54° obliquity the poles receive more annual sunlight than the equator. A heuristic diffusivity fit, `D = D⊕·(Ω/Ω⊕)^−0.6·(g/g⊕)^−0.3·(R/R⊕)^−0.5·(p/p⊕)^0.7` clamped to 0.2–5× Earth, replaces the current `(24/D_h)^0.5/R` form only if the stress worlds (§10) show they look too alike. The exponents are fits to published trends, not published values.

**Energy balance model** (North 1975) on the 180 bands, relaxed to steady state by 700 SOR sweeps (ω = 1.8, fixed band order):
`0 = Q(φ)·(1−α(T)) − (A + B·T) + D·∂/∂x((1−x²)∂T/∂x)` with x = sin φ, A = 203.3 W/m², B = 2.09 W/m²/°C, and `D = 0.55 · (24/D_h)^0.5 / R` (R in Earth radii; faster spin and a bigger planet mean less heat transport). Albedo: α = 0.62 where T < −10 °C, otherwise the ice-free `α = 0.31 + 0.08·P₂(x)` (`P₂ = 1.5x² − 0.5`, brighter at high latitude from low sun and cloud), with a smooth step 4 °C wide. Measured: Earth settings give a global mean of 16.3 °C, equator 28.7 °C and pole −8.5 °C; luminosity 0.85 freezes into a snowball. Greenhouse: `A − 20·log₂(CO₂/280)`. CO₂ evolves from 280 ppm, raised by volcanism and lowered by plant cover (session 4).

**Per cell:**
- `tempMean = T_band(φ) − Γ·max(0, e − L)/1000 + continentality + currentAnomaly`, where Γ = 6.5 °C/km · g.
- `tempAmp = amp_band(φ) · (land ? 1 : 0.35) · (0.6 + 0.4·clamp(distToCoast / 1500 km, 0, 1))`.
- `currentAnomaly`: ocean cells between 15° and 50° latitude next to the *western* edge of an ocean basin (land 1–3 cells to the west, the east coast of a continent) get `+4·sin(π(|φ|−15)/35)` °C; cells next to the *eastern* edge get `−4·…` °C. Land cells receive the anomaly of the upwind ocean cell through moisture advection, weighted 0.5.

**Winds.** The number of circulation cells per hemisphere is `n = clamp(round(3·(24/D_h)^0.5), 1, 7)`, so Earth gets the classic three cells and slow rotators get one big Hadley cell. Cell j covers latitude bands of width 90/n degrees; the ITCZ shifts by 0.4·δ with the season. Within a band, the zonal wind is easterly in bands 0, 2, 4, … and westerly in bands 1, 3, …, with speed `8·sin(π·frac)` m/s, where frac is the position inside the band; the meridional part is ±0.3 of that, toward the band's convergence. Ascending band edges (the equator, the 60° analogues) are rainy and descending edges (the 30° analogues, the poles) are dry: `P_lat(φ) = 0.55 + 0.65·cos²(π·frac)` for ascending edges and `0.35 + …` for descending edges.

**Moisture and precipitation** (directional advection on the grid; as built after the session 2 climate tuning):
- Evaporation: ocean `E = clamp((T + 8)/28, 0.15, 1.4)` (in moisture units), so cold seas still give about a third of what warm ones do, as on Earth (≈ 0.3–0.4), instead of `(T + 2)/28`, which starved the high latitudes. Land adds its Budyko ET through recycling (below).
- Transport weights: for each neighbour n of c, the wind-aligned share `max(0, ŵ_c·d̂(c→n))` (where the wind is over 0.5 m/s) plus an eddy share `0.12/deg`, normalized over c's neighbours.
- Rain-out per cell: `r_c = clamp(0.03 + 0.12·A_c + 0.2·clamp(s_c/12, 0, 1), 0.005, 0.92)`, with A_c the ascending-air factor and s_c the climb toward downwind neighbours in m per km. 3 % per ~150 km cell matches a column that holds ~25 mm for 8–9 days and travels thousands of km. *Why the orographic coefficient is 0.2, not 0.55:* lifting air 1.8 km condenses about half its vapour (scale height ~2.5 km), but orographic clouds drop only 20–50 % of what condenses (precipitation efficiency). At 0.55 every interior behind a collision belt was stripped dry; rain shadows still pass their tests at 0.2. Because rain is a fraction of the column (≤ 0.92), a cell can never rain more than the moisture it holds, so the budget closes.
- Steady state `q_c = src_c + Σ_n q_n·(1 − r_n)·w(n→c)`, solved with `TRANSPORT_SWEEPS = 10` **Gauss–Seidel sweeps** with cells in downwind order (by longitude from `datan2`, eastward where the wind blows east, westward where it blows west; ties by index), so one sweep carries moisture across a continent. *Why:* the old 0.35·f Jacobi iterations (17 at S) cut every moisture path at 17 cells, and at these rain-out rates Jacobi needs 100+ iterations to converge. Ten sweeps match the converged result to within ~1 % of land rain at the same cost as before (~80 ms per solve at S).
- `precip_c = r_c·q_c`, scaled so the global area-weighted mean equals `1000 · clamp(o/0.7, 0.2, 1.3)` mm/yr (a drier world rains less). The rain shadow emerges because moisture is used up on the windward side.

**Moisture recycling over land (session 2; the main fix for dry continental interiors).** Without it, rain over a continent is only ocean moisture being used up, so interiors dry out after a few cells. On Earth about 40 % of land precipitation comes from land evaporation, and 57 % of land evaporation falls again on land (van der Ent et al. 2010). Each land cell returns part of the rain that fell on it to the column above it, which carries it on downwind. **Built (session 2):** `ET_c = P_c·B(PET_c/P_c)` with the Budyko curve `B(φ) = √(φ·tanh(1/φ)·(1 − e^−φ))`, so wet cells return about PET and dry cells nearly all their rain; before land plants exist the result is multiplied by `BARE_SOIL_ET = 0.35`. PET is the Hargreaves-style PET of §3.4 (built in session 2; the linear stand-in `clamp(50·(T + 3), 0, 1900)` it replaced under-evaporated warm land by about a quarter). With it the measured recycled share is 43 % on the frozen test worlds (35 % with the stand-in). The precipitation solve runs `RECYCLE_PASSES = 5` outer passes: each turns the previous pass's land rain into a land moisture source and re-runs the transport above. Global precipitation stays at its target, so recycling moves rain from the oceans onto land rather than adding water. With `diagnostics` set, a second transport of the land source alone measures the recycled share (moisture is linear in its sources). *Why Budyko and not the first plan's `r·min(P, PET)·veg` with r ≈ 0.62:* that form plateaued at a 21–23 % recycled share however many passes ran, because it under-evaporates dry land. The Budyko form gives 33–36 % with the same transport, and it is the standard catchment-scale law. Targets (§3.1a): the land-ET share of continental precipitation 35–45 %; precipitation 2,000 km inland at least 0.45 of the coastal value in the mid-latitude westerlies; a Eurasia-sized interior gets at least 250 mm/yr outside rain shadows.

**Rain shadows** come from depletion on the windward side (above). Planned refinements (session 9, if the transects need them): foehn drying in the lee (PET × (1 + 0.1 per km of barrier height), decaying over about 300 km); scaling checks so that a range under 1 km keeps the lee at ≥ 70 % of the windward rain and one of 4 km or more cuts it to ≤ 25 %.

**Clouds:** `cloud = clamp(0.15 + 0.5·r·q/q̄ + 0.25·P_lat − 0.2·subsidence, 0, 1)`.

**Ice:** land `ice = smoothstep(−8, −14, tempMean)`; ocean `seaIce = smoothstep(−1, −4, tempMean − tempAmp)` (the renderer animates it seasonally from tempMean ± tempAmp).

**Yearly anomaly (Historic):** a precipitation multiplier per life region, `a_r(y) = 1 + 0.25·z`, where z is an AR(1) process `z_y = 0.6·z_{y−1} + 0.8·N(0,1)` with spatial correlation from averaging over neighbouring regions. A drought is a region with z < −1.5 for 2 or more years.

### 3.3 Hydrology

1. **Priority-flood** (Barnes et al. 2014, the ε variant). Seeds are all ocean cells (e < L). If there are none, the seed is the lowest cell, which becomes a terminal basin. Cells are popped in ascending `(filledElevation, cellIndex)` order from a binary heap. Each neighbour gets `filled = max(e, filled_parent + 0.01 m)` and `flowTo = parent`. Every land cell therefore drains along a non-ascending path to the ocean or to a basin. Ties are broken by index.
2. **Depressions:** connected land cells with `filled_c − e_c > 0.5 m`. The ε fill drains each toward one outlet, the cell whose receiver lies outside it.
3. **Water-balance lakes and closed basins (built, session 2).** Depression cells take all the rain that falls on them, and evaporate as open water at `LAKE_EVAP·PET` (1.2 × the §3.2 PET). When the upstream-first accumulation reaches an outlet, the full lake's evaporation is taken from what arrived. A surplus spills on downstream, and the whole depression is lake (`lake = filled − e`). A deficit closes the basin, and three things follow. Only its lowest cells are wet: in order of ground height, until their evaporation uses the inflow, with the surface at the highest wet cell's ground. Every cell of the depression drains to the floor (its lowest cell), whose `flowTo = −1`. And no discharge is drawn across the bed, so rivers end where the basin begins. The budget is returned and tested: inflow = to the sea + evaporated. Simplification: a cell below sea level is sea even when no strait connects it to the ocean (a Caspian- or Dead-Sea-like low lake is not modelled); such inland seas silt up instead (§3.1).
4. **Flow accumulation:** visit cells in reverse priority-flood order (highest first) and `acc[c] += runoff_c` with land `runoff = max(0, P − ET)·area`, where ET is the Budyko ET of §3.2 (so runoff and moisture recycling agree), then `acc[flowTo[c]] += acc[c]`. `discharge = acc / 31.5e6` m³/s.
5. **Rivers:** cells with discharge > 40 m³/s. Discharge is physical (m³/s), so the same rivers appear at every resolution; finer grids just trace them with more segments. Strahler order is computed from the tree. A delta is where a river with Q > 500 m³/s enters an ocean cell shallower than 200 m.

**Guarantee (tested):** following `flowTo` from any land cell reaches an ocean cell or a terminal basin in at most N steps. It never cycles.

**Targets and status.** Endorheic land 15–22 % on the Earth preset (MERIT-Plus: 7,738 basins, 18.8 % of land), under 5 % on wet worlds, 30–50 % on harsh dry ones; lakes 1–3 % of land with a long-tailed size distribution. The water-balance lakes of step 3 make endorheism climate-driven. Measured (Dec 2026, size S, 3 seeds, 300–1,200 Myr, after sutures): endorheic land 10–23 % (mostly in band), lakes 2.0–4.9 % of land (slightly high). Lake identities with `firstSeen`/`lastSeen` (so history can name "the dried sea of X") come with the feature registry in session 7. River **sinuosity** (meanders), braided reaches and drawn distributaries are visual only, stored per reach and drawn by the renderer (session 3); the flow tree stays the simulation truth. On near-ties (receiver slopes within 5 %) the priority flood already resolves by the total order (elevation, then cell id).

### 3.4 Biomes

From `T = tempMean`, `A = tempAmp`, `P = precip` and elevation, checked in this order:

| Biome id | Condition |
|---|---|
| 0 deep ocean | ocean, depth > 2,000 m |
| 1 ocean | ocean, 200–2,000 m |
| 2 shelf/shallows | ocean, < 200 m |
| 3 reef | shallows, T > 20 °C (once life exists) |
| 4 sea ice | ocean, T − A < −2 |
| 5 lake | lake > 0.5 m |
| 6 ice sheet | ice > 0.5 |
| 7 tundra | T < −2 |
| 8 boreal forest (taiga) | −2 ≤ T < 5, P ≥ 300 |
| 9 cold desert | T < 12, P < 250 |
| 10 temperate grassland | 5 ≤ T < 18, 250 ≤ P < 600 |
| 11 temperate forest | 5 ≤ T < 18, 600 ≤ P < 1800 |
| 12 temperate rainforest | 5 ≤ T < 18, P ≥ 1800 |
| 13 mediterranean shrubland | 12 ≤ T < 20, 300 ≤ P < 900, cold-current coast |
| 14 hot desert | T ≥ 18, P < 250 |
| 15 savanna | T ≥ 18, 250 ≤ P < 1200 |
| 16 tropical seasonal forest | T ≥ 18, 1200 ≤ P < 2000 |
| 17 tropical rainforest | T ≥ 20, P ≥ 2000 |
| 18 alpine | above the local treeline (T < 0 from the lapse rate and orogeny > 0.3) |
| 19 wetland | discharge > 200 m³/s, drop to the next cell < 0.02 %, P > 500, AI ≥ 0.5 (0.2 % marked 24 % of land wetland at size S, whose cells are ~100 km; 0.02 % gives 4–6 %, Earth ≈ 6 %) |
| 20 barren | no land plants yet (Formation, Geologic and early Biologic) |
| 21 lava | Ts > 1300 K |

**The classification in use (adopted Dec 2026; built in session 2, Part B item 3; the table above is the old Whittaker rule, kept for the water, ice, barren, lava and wetland rows, which still apply first).** A Whittaker (T, P) lookup breaks on extreme tilt, very long days and two suns, where a mean temperature hides the seasons. Land biomes are instead classified on four axes computed from the climate already available (monthly temperature from `tempMean ± tempAmp` on the 12 insolation months, the sign set by hemisphere):
- **GDD5**: growing degree-days above 5 °C;
- **AI = P/PET**: aridity index, PET from a temperature-based formula (Hargreaves-style, scaled by day length);
- **Tmin**: the coldest month's mean;
- **S**: seasonality (the annual range relative to the mean).

| Biome | GDD5 | AI | Tmin (°C) | Other |
|---|---|---|---|---|
| Ice sheet | < 50 | — | — | snow balance > 0 |
| Tundra | 50–600 | > 0.2 | — | |
| Boreal forest | 600–1,500 | > 0.5 | < −10 | |
| Temperate forest (broadleaf) | 1,500–4,000 | > 0.75 | −15 to 5 | |
| Temperate rainforest | 1,000–4,000 | > 1.5 | > −5 | |
| Temperate grassland / steppe | > 800 | 0.2–0.6 | < 0 | high S |
| Mediterranean shrubland | > 2,000 | 0.3–0.8 | > 0 | winter-wet |
| Tropical rainforest | > 5,500 | > 1.3 | > 18 | low S |
| Tropical seasonal forest | > 5,500 | 0.7–1.3 | > 15 | high S |
| Savanna | > 4,000 | 0.3–0.8 | > 10 | |
| Hot / cold desert | > 4,000 / < 4,000 | < 0.2 | — | |
| Wetland (overlay) | — | — | — | flat, high flow accumulation |
| Alpine | lapse-reduced | — | — | 6.5 K/km scaled by g |

The biome ids above stay the same (saves and colours keep working); only the rule that picks them changes, and the ocean, ice, lake, barren and lava rules stay first.

**As built (`computeBiomes`, `monthlyClimate`).**
- Monthly temperature is `T + A·s_m`, with `s_m ∈ [−1, 1]` following the band's own 12-month insolation curve rather than a sine, so a 90° tilt gets its lopsided seasons. Tmin = T − A.
- PET (Hargreaves–Samani) is `0.0023·Ra·(T_m + 17.8)·√DTR` mm/day per month, with Ra the top-of-atmosphere insolation as evaporation-equivalent mm/day. Frozen months (T_m ≤ 0) add nothing. DTR = 12 °C·√(day/24 h), clamped 6–40 °C. The same PET drives the climate's Budyko recycling and the lakes' evaporation (`LAKE_EVAP·PET`).
- Order: GDD5 < 600 gives alpine on orogens, cold desert if AI < 0.2, else tundra. Then wetland, then desert (AI < 0.2, hot above 4,000 GDD5). Then tropical (GDD5 > 5,500 and Tmin > 15): rainforest at AI ≥ 1.0 with Tmin > 18, seasonal forest at AI ≥ 0.7, else savanna. Then savanna (GDD5 > 4,000, Tmin > 10, AI < 0.7). Then Mediterranean (GDD5 > 2,000, Tmin > 0, AI 0.3–0.8, 28–45° latitude, within two cells of the sea: the winter-wet proxy, since the climate has no monthly rain). Then boreal or steppe where winters are hard (Tmin < −10 or GDD5 < 1,000 below 1,500 GDD5; Tmin < −15 above), split at AI 0.5. Then temperate rainforest (AI ≥ 1.15, Tmin > −5). Last, temperate forest (AI ≥ 0.6) or grassland.
- *Why the humid limits are lower than the table's (1.0 and 1.15, not 1.3 and 1.5):* the table assumes a Penman-type PET. Hargreaves reads 20–40 % high in humid climates, whose real diurnal range is small. With the table's values, no rainforest formed at all.
- Measured land shares (TESTWRLD, ALPHA001 and BRAVO002 at 600 and 1,200 Myr, plants forced on): hot and cold desert 18.6 %, savanna 16.5 %, tropical forests 13.5 %, temperate forest 9.4 %, tundra 8.8 %, temperate grassland 7.2 %, boreal 6.1 %, ice 4.2 %, alpine 4.0 %, wetland 3.8 %, Mediterranean 3.5 %, temperate rainforest 3.2 %. Köppen–Geiger is a derived display layer (session 3), never a simulation input.

### 3.5 Disasters

Rates are per year, multiplied by the harshness factor `H = 10^(2·(h − 0.65))`, which is 1.0 at the default h = 0.65 and 0.025 to 5 across the slider. Each event is drawn from the `disaster` stream (sequential, consumed in a fixed order once per disaster tick).

| Disaster | Rate | Effect |
|---|---|---|
| Eruption | `Σ_c volc_c · 2·10⁻⁴` | VEI from P(VEI ≥ v) ∝ 10^(−v/1.2); local destruction (radius 0.5·VEI cells): pop × 0.3, plantCover × 0.2; ash forcing −0.1·10^(VEI−6) °C for 2 yr |
| Supervolcano (VEI 8) | 1/50 kyr | −4 °C globally decaying over 15 yr; crop failure; a caldera lake |
| Earthquake | on orogeny/boundary cells, Gutenberg–Richter b = 1, M ≥ 6: `10^(8.1 − M)` per yr (Earth: ~130 M6+, ~13 M7+, ~1 M8+ a year; session 1 had 4.5, 4,000× too few, corrected in session 2) | settlement damage; a tsunami if offshore and M ≥ 8.3 |
| Tsunami | from quakes or impacts | coastal cells within `0.6·(M−8) + 1` cells (or the impact radius) lose 40 % of their population |
| Impact | N(>D km) = 1.5·10⁻⁶·D⁻² per yr | crater of 12·D km (elevation becomes a bowl), global winter −0.6·D °C (capped at −25) decaying with τ = 8 yr; D ≥ 5 km triggers mass mortality through climate; D ≥ 60 km can sterilize the surface at brutal harshness |
| Drought | from the yearly anomaly (3.2) | farm carrying capacity × (0.5 + 0.5·(1 + z/3)) |
| Plague (S5) | per settlement pair on trade routes, ∝ connectivity | 10–50 % mortality, 5 yr spread |

**World death:** if the mean surface temperature leaves [−60, +90] °C for 5,000 years, or every producer species is extinct, the world is dead. The event `world_death` is recorded and the scheduler keeps running geology only. "Leaves": the rule starts once the mean has first been inside the range; a young world condenses its oceans above 90 °C.

**As built (session 2, `disasters.ts`).**

*Notable sizes.* A tick can be 2.5 Myr long, when the per-year rates give ~300 million M6+ quakes and ~130,000 VEI 4+ eruptions a tick. So each kind is split at a notable size, where `NOTABLE_PER_TICK = 0.25` events are expected per tick, never below the kind's floor:
- Events at or above it are drawn one by one: placed, given their effects, logged and marked on the globe.
- Events below it are counted (tier C), and the World panel's "Planet now" shows the last tick's counts.
- Measured at Geologic ticks: a logged impact is a ≥ 4 km body, about one per 10 Myr (Earth's crater record agrees). A logged eruption is a flood basalt, VEI ≳ 10.8, about one per 10 Myr; Earth's large igneous provinces come every 20–30 Myr. Quakes, small eruptions and droughts are only counted: a quake can never be rare in a 2.5 Myr tick, because Gutenberg–Richter is capped at M 9.6 by fault length.
- At yearly ticks the same code logs quakes from about M 8.7 (the notable size at a quarter per year, floor M 7), VEI 4+ eruptions and droughts one by one.
- Each tick draws from its own sub-stream `streamKey(seed, 'disaster', tick)`, consumed in a fixed order (impacts, eruptions, quakes, droughts). No generator state needs saving.

*Rates.* Impacts and quakes scale with surface area. Eruptions scale with the world's volcanism, relative to an Earth's (`outgassing / 0.015`). Quakes scale with the share of the surface on plate boundaries and mountain belts, relative to 12 %. Everything is multiplied by H.

*Effects.*
- Craters and calderas lower the crust's thickness in a bowl, by the isostasy (150 m per km of continental crust, 120 m per km of thickened ocean crust), so they last until erosion and sediment fill them:
  - an impact: 12·D km across and min(3 km, 1 km + 100 m·D) deep, half depth at sea, ocean craters only from 10 km bodies;
  - a supereruption caldera: 15·(VEI − 7) km in radius and 800 m deep.
- Short forcings (°C, each decaying with its τ) go into the energy balance model as `aerosolC`: impacts −0.6·D (cap −25) with τ = 8 yr; supereruptions −4 °C over ~15 yr; eruptions −min(4, 0.1·10^(VEI−6)) for ~2 yr.
- A flood basalt (VEI ≥ 10.5, ~3·10⁵ km³) is a warming of 2.5 °C per doubling of a CO₂ factor 1 + 0.5·(VEI − 10), decaying with τ = 0.5 Myr. It is a transient on top of the carbon balance; a permanent CO₂ step pushed five test worlds' median CO₂ from ~600 to ~1,000 ppm and ended every ice age.
- Tsunamis come from every impact at sea and from offshore quakes of M ≥ 8.3, and carry `causes` pointing to their source event.
- Population, plant and crop effects join with the life and people layers (sessions 4–5).

*Shown.* Logged disasters glow on the globe as rings that grow and fade at their cell (24 at most; a loaded history marks only its last 10 Myr). They are listed in the Events panel with their size, and a row flies the camera to the place. Only historic events pop up as alerts (`src/app/alerts.ts`, display only): world firsts and world death always; impacts of a 10 km body or more, flood basalts that warm the world 2.5 °C or more, single supereruptions, supercontinents forming or breaking and glaciations beginning or ending at most one per 30 s of wall time. Everything else goes to the Events panel only. Session 2 first toasted every tier-A disaster; since a notable size is set per tick (about one per kind per 2.5 Myr tick), a world playing deep time put flood basalts across the screen several times a second.

### 3.6 Life (session 4)

**Regions.** Life runs on the region grid (f_L = f/4). Region climate is the area-weighted mean of its cells. Each region also has its realm fractions (marine, freshwater, land) and adjacency (shared cells).

**Origin.** The first life appears in the first life tick where oceans exist and some marine region has 0 < T < 80 °C, with probability `1 − exp(−dt/200 Myr)` per tick. It is a marine producer, the microbial mat clade, in that region. The "First life" start fast-forwards until this happens.

**Species traits:** kingdom (producer, consumer, decomposer), realm (marine, freshwater, land, air), trophic level τ ∈ {1, 2, 2.5, 3, 3.5}, log body mass m, T_opt and T_tol, logP_opt and logP_tol, dispersal d, reproduction r ∝ M^−0.25, intelligence I, sociality, manipulator flag, domesticability (plants: crop quality; animals: docility × herd × herbivory × size), magic affinity, pigment (an RGB used for vegetation colour), body plan (oddness).

**Fitness** of species s in region r: `f = exp(−½((T_r − T_opt)/T_tol)²) · exp(−½((logP_r − logP_opt)/logP_tol)²) · realmMatch · (1 + magicAffinity·mana_r)`. **Lethal:** if `|T_r − T_opt| > 2.5·T_tol·(1 + magicAffinity·mana_r)`, the population there is set to 0 at once. This enforces the kill criterion.

**Energy flow** per region: `E₁ = NPP_r · area_r`. NPP uses the Miami model: `NPP = min(3000/(1 + exp(1.315 − 0.119T)), 3000·(1 − exp(−0.000664P)))`. Marine NPP is 0.25 × that, plus upwelling and shelf bonuses. Level k receives `E_k = 0.1 · (energy consumed at level k−1)`; omnivores draw 50/50 from levels 1 and 2. Inside a level, species share energy by `w_s = f_s^γ · [N_s > 0]` with γ = 3 (competitive exclusion), so `E_s = E_k·w_s/Σw`. The equilibrium population is `N*_s = E_s / (c·M_s^0.75)` (Kleiber). The update is `N ← N + (N* − N)·(1 − exp(−dt/τ_s))`, with τ_s = 50·M^0.25 years. Populations are therefore bounded by energy and can neither explode nor flatline without cause. Below the minimum viable population (`50·M^−0.25`) the population is set to 0 (local extinction).

**Dispersal:** a species present in r with N > 0.2·N* colonizes neighbour r′ when `f_{s,r′} > 0.2`, the realm is passable (land species cross water only if the gap is ≤ d cells, or always if they fly), and `hash < 1 − exp(−d·dt/1 Myr)`.

**Speciation (allopatric):** each life tick, the occupied regions of each species are labelled into connected components through passable adjacency. A component's label is its minimum region id. A component that stays separated from the main one (the one with the most population) for over 1.5 Myr becomes a daughter species. Its traits are the parent's, pulled 30 % toward the component's mean climate optimum, plus Gaussian drift: σ = 0.1·(1 + 2·oddness). The parent keeps the main component. The tree of life records (parent, child, year, cause), where the cause links to the tectonic event that split the range, if any.

**Ecological speciation:** at rate `0.02/Myr · unusedEnergyFraction_k,r`. This produces adaptive radiation after mass extinctions.

**Adaptation:** `T_opt += 0.05·(T̄_occupied − T_opt)·dt/100 kyr`, and the same for P. If the climate shifts faster than this, populations collapse.

**Transitions:** land plants come from a marine producer in a coastal region once O₂ > 0.1 PAL, with probability `1 − exp(−dt/150 Myr)`. Animals need O₂ > 0.2. `O₂` rises with cumulative producer biomass. Body size is capped by O₂ and gravity: `M_max = 10^(4 + 2·O₂)/g²` kg.

**Intelligence:** for social omnivores and carnivores with manipulators and M ≥ 10 kg, I drifts upward by `0.002·dt/100 kyr·(1 + sociality)`. When I ≥ 0.8, the species becomes a **people**: event `first_people`. Under the "First people" start, if fast-forward reaches 2× the typical time without a people, the most eligible lineage gets a stronger selection coefficient. This rule is documented in the UI.

**Alien and fantasy logic:** oddness widens trait variance and allows non-carbon biochemistry, which shifts T_opt by ±60 °C. Pigment colours vary (purple or black vegetation). Magic species need mana as an energy supplement (`E_s += mana·magicAffinity·0.3·E_s`), so they cluster along ley lines.

**Names:** before any people exist, species get binomials from the world's *scholar language* (a fixed generated language used by the encyclopedia narrator). Afterwards, each people that meets a species gives it a common name in its own language.

#### 3.6a As built (session 4) — clarifications and deviations

The rules above are the contract. This is how session 4 built them, and every place where the code differs, with the reason. Code: `src/sim/life/` (`regions.ts`, `species.ts`, `state.ts`, `ecology.ts`, `evolution.ts`, `names.ts`, `life.ts`).

**Schedule.** Life runs inline at the end of every 2.5 Myr tectonic tick (after disasters, tectonics and the applied climate), not in 10 kyr steps on a Biologic-era clock. The deep-time scheduler (§3.0) never switched to 1 Myr ticks when life appears, and 10 kyr steps over 4 Gyr would be 400 000 ticks. Every rate is written per year or per Myr and integrated exactly over the tick (`1 − exp(−k·dt)`), so the tick length is a parameter rather than a hidden constant. Life is not a lag-1 job: one tick costs ~10–15 ms at XS (see Performance below), and running it inline keeps one deterministic dataflow.

**Region grid and habitats.** f_L = f/4, with region climate per habitat (marine, freshwater, land). The air realm uses land climate. NPP and richness are per region (life state), not per-cell `f32`/`u16` fields as §2.3 lists; the per-cell views are worked out for display. `plantCover` (0..1) and a producer **pigment** (RGB) are per cell and owned by life (`LifeState.plantCover`, `pigment`). Cover is `1 − Π(1 − fit_s)` over the region's four biggest land producers, using each cell's own climate. Pigment is their fitness-weighted colour. The interim climate-potential vegetation (`vegetated`) is gone: climate albedo, ET, weathering and carbon now read life's cover, and a lifeless world has none.

**Traits.** Kingdom is a *grade*: microbe, plant, fungus, animal. Trophic role is a separate trait: producer, decomposer, herbivore, omnivore, carnivore, apex (τ 1, 1.5, 2, 2.5, 3, 3.5). Together these cover §3.6's producer/consumer/decomposer split. Each species also has realm, log body mass, T_opt/T_tol, logP_opt/logP_tol, dispersal, reproduction (from mass), intelligence, sociality, manipulator, domesticability, magic affinity, HSV pigment, body plan and biochemistry. Marine and freshwater species ignore precipitation.

**Fitness and lethal rule** are exactly as written above (`fitness`, `isLethal`, LETHAL_Z = 2.5). Lethality is checked twice. The first check is at the start of the tick, after the climate changes. The second is a sweep at the end of the tick, because adaptation pulls T_opt toward the mean of the range, and the extreme edges of a wide range can then cross 2.5 tolerances. Without the second sweep the kill criterion "no species in a climate it can't survive" failed in the unit test.

**Energy.** Five pools per (region, habitat): sunlight, detritus, plants, meat, top meat. Sunlight is Miami NPP × area. Marine NPP is 0.25 × Miami plus a shelf and upwelling term (`marineNutrient`). Freshwater NPP is 0.5 × Miami × the river share. Detritus is 20 % of what producers capture. Each level up passes on 10 % of what is consumed below it, and omnivores draw half from plants and half from meat. Shares inside a pool are fit^γ with γ = 3. The equilibrium is N* = E/(c·M^0.75), with c per grade [1000, 300, 1000, 5000]. The lagged update uses τ = 50·M^0.25 yr, and the MVP is 50·M^−0.25. All of this matches §3.6.

**Dispersal.** A species spreads from where it lives into habitat where its fitness is above 0.2, in up to six hops per tick. The chance per hop is `1 − exp(−d·dt/hops)`. To reach a region it may cross non-habitat regions:
- land species: up to ⌊d⌋ ≤ 3 regions, each crossing four times less likely (GAP_P = 0.25);
- fliers: four regions, at 0.6 each;
- freshwater species: one land region, at 0.1 (river capture);
- marine species: never cross land.

There is one hash draw per (species, target, hop), so iteration order cannot matter.

**Allopatric speciation.** The occupied regions of each species are labelled into components with union–find. *Gene flow* also joins regions within two rings, because a one-region gap is not a barrier. For **fliers**, gene flow reaches up to FLIGHT_GAP = 4 regions over any surface, using a BFS dilation from every source. Without this, the coarse grid shattered flier ranges into dozens of "species" every tick: one test world went from 4 to 100+ air species in 50 Myr. A component holding at least 1 % of the population, isolated for ISO_YEARS = 1.5 Myr, becomes a daughter (one per species per tick). The cause is chosen in this order:
- a rift or suture event inside the range (linked by event seq);
- "populations carried apart on separate plates";
- a geographic barrier.

The daughter's traits are pulled 30 % toward the component's climate, plus drift with σ = 0.1·(1 + 2·oddness).

**Ecological speciation and the diversity brake.** The base rate is ECO_RATE = 0.02/Myr times the unused-energy fraction of the same pool or the pool above. On top of it, a background split rate SPLIT_RATE = 0.012/Myr (niche partitioning) keeps saturated habitats turning over. Both are multiplied by a **per-guild brake** 1/(1 + x²). The guild is (habitat × trophic pool × microbe-or-not). x is the guild's species count over its share of a soft limit 10·R^0.4. That gives ~133 species for XS and ~230 for M, split by HAB_SHARE and GUILD_SHARE. §3.6 has no diversity limit. Without one, early runs either exploded to thousands of species or drained to a handful, because the rates are exponential. After a mass extinction a **boost** multiplies speciation, but only in guilds below their limit. Without that restriction, crowded guilds overshot and crashed again in cycles.

**Background extinction.** BG_EXTINCTION = 0.005/Myr × crowding × (1 + 3/range size): small ranges and crowded guilds die more. This is the counterweight that lets diversity settle at a balance. It is not in §3.6, which had only climate and energy extinctions. Every death records a cause: climate, energy, habitat lost, impact, volcanism, decline or world death.

**Disasters.** The notable impacts and supervolcanoes of the tick (§3.5) empty the regions they hit. They also kill a global share. For an impact that share is `1 − exp(−(D/12 km)⁴)`: about 0.4 for 10 km, 0.03 for 5 km, 0.9 for 15 km. Flood basalts kill by their warming. Each species is weighted by its vulnerability, which rises with grade (microbes 0.05, animals 0.9), body size and a narrow range. When ≥ 35 % of species (and at least 8) are lost within three ticks (7.5 Myr), and standing diversity falls by a quarter, `mass_extinction` is logged (at most one per 25 Myr), with `causes` linking the disaster events. A 2.5 Myr tick is far longer than an impact winter, so these direct kills stand in for the short climate forcing. Mass extinctions therefore come only from disasters. On EARTH002 there are several per Gyr, more often than on Earth (5 in 540 Myr is about 9 per Gyr, comparable). This follows the disaster rates of §3.5 and is not tuned here.

**Adaptation** is `T_opt += 0.05·(T̄ − T_opt)·dt/100 kyr`, integrated exactly (k ≈ 0.71 per 2.5 Myr tick). T̄ is the unweighted mean over occupied regions. This is as written, and it is why the end-of-tick lethal sweep is needed.

**Transitions** (`TRANSITIONS`) are once-per-world firsts, each with a gate and a mean waiting time τ:
- seaweed (O₂ ≥ 0.05);
- multicellular animals (O₂ ≥ 0.2);
- land plants from a coastal marine producer (O₂ ≥ 0.1);
- land decomposers;
- land animals;
- freshwater colonists;
- flight.

They follow the 1 − exp(−dt/τ) rule. **Deviation:** if a transition's product has died out completely (e.g. every land plant lost in an extinction), the transition reopens at its *first-time* τ instead of the slow repeat τ, because the niche is empty. Without this, one test world kept bare continents for 1.6 Gyr after its first land plants died.

**O₂** is a sink model. Cumulative producer production (relative to PROD_REF = 150 gC/m²/yr over the whole planet) first fills a crustal sink of 900 PAL·Myr-equivalents. After that, O₂ = 1.25·(1 − exp(−x/2500)). The result is a Great-Oxidation-like delay of a few hundred Myr to ~1 Gyr after life, then a rise to ~1 PAL. Body size is capped by `M_max = 10^(4 + 2·O₂)/g²` as written.

**Cope's rule.** Animal and plant daughters drift slightly upward in mass: +0.15 in log M per speciation, on top of the random drift, clamped to the O₂ cap.

**Pigment.** A producer daughter's hue is pulled 30 % (PIGMENT_PULL) toward its lineage's photosynthetic hue each speciation. The photosynthetic hue is the first producer's hue, shifted −60° on land. Without the pull, random drift over hundreds of speciations walked land vegetation to red-brown on a Realistic world. Alien and odd worlds still get their own photosynthetic hue from the first producer, and drift still varies it.

**Life can begin again (session 4 review).** A one-species world can be wiped out by the early bombardment: before this fix, 3 of 8 XS seeds lost every species within a few hundred Myr and stayed lifeless forever, because origin ran only while no life had ever existed. Now, whenever no species is alive and the world is not dead, the origin rule runs again, at the same rate and in the same window. The new root species has no parent, and its event is `life_returned`. The founding population also fills the neighbouring shallows within 2 T_tol of its optimum, not just one region. Each notable disaster's global kill share is scaled by DISASTER_SCALE = 0.75, and background extinction is 0.0035/Myr (was 0.005). Measured on 12 XS seeds to 2.5 Gyr: every one has life, animals and land life (2 needed a second start). Mass extinctions went from ~8 to 4 per 4 Gyr on EARTH002, and 2–4 per 4 Gyr on others. Turnover stays high: 3,259 species ever against 141 alive on EARTH002 at 4 Gyr. `tests/unit/lifesweep.test.ts` (long suite) checks the sweep.

**Biochemistry.** On odd worlds (oddness ≥ 0.5) life may start in an ammonia (−60..20 °C) or sulfur–silicon (60..140 °C) window instead of 0..80 °C. Its species keep those optima.

**Intelligence.** I drifts as written. I ≥ 0.8 marks a species **sapient** and logs `sapience`, linked to the species. Peoples are session 5, so `first_people` is not emitted, and the "First people" start is not changed yet.

**Names.** Genus + epithet come from a scholar phonology that is a pure function of the seed. The epithet describes the species' most distinctive trait (concept list in `names.ts`). Names are unique per world: up to 16 deterministic retries with a rehashed nonce. Common names from peoples are session 5.

**Determinism.** Life uses only dmath and hash draws keyed by (stream, species, region, tick). Entries are kept sorted by (species, region) at every step that reads them. The fingerprint (§2.5) covers species count, alive count, O₂, the trait columns and the entry list. The inline and 2-worker runs agree bit for bit at 150, 300 and 500 Myr (`tests/unit/life.test.ts`).

**Performance.** The life tick measures ~10–15 ms at XS on the CI container, against a 5 ms budget (§9). A full XS tick goes from ~32 ms to ~45–50 ms once life is rich. This is still far below the UI-blocking limit, because the sim runs in a worker, but it is over the line in §9. The likely fixes are to reuse the scratch arrays (allopatric and disperse allocate per tick) and to skip unchanged species in dispersal. Recorded in PROGRESS.md.

#### 3.6b Life on the map (session 4 review)

The user asked to *see* life on the planet: population hubs for plants and animals when zoomed in, forests, and intelligent life clear at every zoom, with migration and extinction visible. All of it is display-only, built in the worker from the life state (`src/worker/lifeview.ts`) and drawn through the layer system (§5.5), with no special shaders.

- **Population hubs** (`lifeMarks` overlay, on by default). For each region and group (sapient, animals, plants, fungi, microbes) the species with the most biomass per km² gets one to six dots, more where it is denser, at hashed cells of its own habitat (land or sea), coloured by kingdom and the species' pigment. Sapient and animal hubs are *markers*: they keep a minimum pixel size, so they read from orbit. Plant, fungus and microbe hubs are *scenery*: true size on the planet, fading out below ~1–3.5 px on screen, so orbit view is not confetti and a close look shows them. The glyph shader takes the rule from the sign of the size (`GLYPH_VS`: negative = scenery).
- **Forests.** In cells with plant cover ≥ 0.45 whose biggest land plant (by biomass) is woody, small dark canopy clumps are scattered: 2–6 per cell and larger as the plant grows from 1 kg to tree size. The inspector names the cover: scrub woodland, forest or tall forest.
- **Sapient beacons** (`render/beacons.ts`). Every living sapient species, and the selected species, gets a ring and core at the heart of its range (the densest region plus dense regions within ~25°), sized in pixels (9 px sapient, 6 px followed) so it is visible at every zoom, with an HTML label that selects the species. A trail of its range-heart positions shows migration; it breaks on a jump of more than 0.35 rad, which is a range split, not a walk.
- **Cues.** When a followed or sapient species dies out, a red marker pulses where it last lived for 12 s (sapient) or 7 s (others), and a sapient loss or a mass extinction briefly flashes the screen edge.
- **Cost.** The overlay is rebuilt at most every 330 ms. The beacon watch runs on each fresh frame. Measured in this sandbox on rich saves (`scripts/viewbench.ts`) after the optimisation session:
  - **2.5 Gyr, XS** (~7,900 glyphs): overlay ~1.9 ms (was ~4.2 ms); beacon watch ~0.55 ms (was ~1.85 ms).
  - **2 Gyr, S** (~21,600 glyphs): overlay ~7.3 ms (was ~11.9 ms); beacon watch ~1.9 ms (was ~9.2 ms). The same glyph and beacon paths are where settlements, borders and industrial glow will go (session 5 onward).

### 3.7 Peoples (session 5)

**Population** per cell: `pop` in persons/km². Carrying capacity `K_c = max(K_forage, K_pastoral, K_farm)`:
- `K_forage = 0.04·(NPP/1000)^1.2·(1 + 0.5·coast + 0.5·river)·faunaFactor`
- `K_pastoral = 0.8·grass_c` if Pastoralism is known and a domesticable animal is in the territory
- `K_farm = 30·fertility_c·Π(techFarmMult)` if Cultivation is known and a domesticable plant is in the territory; `fertility = clamp(NPP/1200, 0, 1.2)·(1 + river + 0.5·volcanicSoil)·slopePenalty`

**Food potential (built ahead of session 5, in the optimisation session; `src/sim/peoples/food.ts`).** The K terms above, worked out per land cell from the climate and the life actually there. It is pure: it reads the world and writes nothing, so it is neither saved nor fingerprinted, and the tick does not call it until session 5. It is shown as the "Food for people" layer, with inspector rows. The formula choices this pins down:
- **NPP** is the Miami production in g dry matter per m² per year (`miami(T, P)`, §3.6). Foraging uses the production of the plants that are there (potential × plant cover). Farming fertility uses the potential (fields are cleared and sown). A world without land plants feeds no one.
- **faunaFactor** = min(1, 0.4 + 0.2 × game species in the region): gathering alone gives 0.4. Game is a land or air animal of 100 g or more that is not an apex predator.
- **grass** = plant cover × openness. Openness is 1 for grassland, savanna, tundra, Mediterranean shrubland, alpine, deserts and wetland, and 0.25 for forests (clearings).
- **fertility**: volcanic soil where `volcanism` ≥ 0.2. The slope penalty is clamp(1 − slope/0.15, 0.1, 1), with slope the steepest drop to a neighbour over the cell spacing.
- **K_fish** ("fishing ×3 on the coast") = 3 × K_forage of the water's own production: the region's sea NPP per m² on a coast, or its freshwater NPP on a river or lakeshore. The cell needs a catch living in that water in reach.
- **In reach** ("within about 300 km") means the cell's own life region, plus each neighbouring region whose centre is within 300 km. Farming needs ≥ 2 crop species there; herding needs 1 herd animal; fishing needs 1 catch.
- **Species roles** come from traits, one definition shared by the sim and the species card. A crop is a land plant with domesticability ≥ 0.45 and 10 g–300 kg. A herd animal is a land herbivore or omnivore with domesticability ≥ 0.5, sociality ≥ 0.45 and 3 kg–2 t. A catch is a sea or freshwater animal of 30 g–300 kg that is not an apex predator.

**The gate as code.** `surplusAllowsSettlement(fp, cell, known)` is the food-surplus gate (§2.6 item 6): a known surplus tech whose base is in reach. `carryingCapacity` is K_c over the usable routes. `buildFoundSettlement` (`src/sim/peoples/settle.ts`) offers the broker only cells that pass the gate, plus "not yet", and is never asked of a people without a surplus. `assertSettlementAllowed` is the engine's re-check when a choice is applied. A broker answer naming any other cell is rejected as `illegal_decision` (§4). Session 5 wires these into the tick. It adds the `pop` field (§2.3; save format v4; fingerprint item 4 already names `pop` per cell) and the settlement events with their producers, rather than as unused vocabulary now.

Growth: `pop' = pop + r·pop·(1 − pop/K)·dt`, clamped to ≥ 0. r = 0.0008 for foragers, 0.003 for farmers and 0.006 classical. After Industrialization, r = 0.012 falls to 0.002 with Medicine and urbanization (the demographic transition). Migration is a conservative Jacobi flux `F = 0.02·(pop_c/K_c − pop_n/K_n)·pop_c/deg` when positive and passable. Sea crossings need Rafts (≤ 1 cell), Sailing (≤ 3) or Navigation (any).

**Settlements require a food surplus** (the food-surplus gate, §2.6 item 6; decided by the user in session 2, following the outside review in §11.1). A settlement can begin from any reliable food income: **farming** (`cultivation`: intensified foraging first, a sedentary band using a rich, reliable food base, and **at least two domesticable plant species within about 300 km**), **herding** (`animal_husbandry`: a domesticable animal in the territory) or **fishing** (`fishing`: a coast in the territory). This is a hard check in `foundSettlement`: a polity without one of the three is never offered the option, and the engine rejects it anyway. How big a settlement grows is not capped by its route. It follows from the surplus: carrying capacity (cultivation ×20, fishing ×3 on the coast, husbandry ×1.5 and pastoralism ×3 in dry land), storage, logistics and social organization. So farming towns usually outgrow fishing and herding villages without a rule saying so, and a rich fishing coast can grow a town. Mixed farming (`K_pastoral` plus `K_farm`) needs both a plant and an animal. Earth-like worlds typically get several independent farming origins; that is a batch expectation, not a target (§11.1). A world with no domesticable plants can still settle by herding or fishing, and a world with none of the three stays a hunter-gatherer world, which is valid, not a failure. A settlement is founded at a cell where the population living on the surplus is ≥ 100 urban-equivalent and no settlement is within 2 cells; the best attractiveness (river, coast, fertility, defensibility) wins. Urban population `U = u(tech)·Σ_catchment pop·area·attract`, with u = 0.05 (first surplus tech), 0.12 (classical), 0.2 (medieval), 0.5 (industrial) and 0.8 (modern). Size classes: village ≥ 100, town ≥ 2,000, city ≥ 10,000, metropolis ≥ 1,000,000. A settlement under 50 people for 30 years is abandoned and becomes a **Ruin**.

**Polity levels:** band (≤ 150; splits at 150 into a new band whose culture drifts) → tribe (connected culture population > 500) → chiefdom (> 5,000, Cultivation, surplus) → kingdom (> 50,000, a town ≥ 5,000, Writing or Law Code) → nation (Printing and > 1 M) → empire (≥ 3 cultures, or conquered 2 or more kingdoms). Every transition is an event.

**Economy:** `Y = Σ pop·area·productivity(tech)`, `surplus = Y − subsistence`, `tax = govRate·surplus`, `treasury += tax − upkeep`, `army = militarism·0.01·pop·techMilMult`.

**Decisions** (through the decision interface, Section 4): migrate, adopt subsistence, found a settlement, choose research, choose a branch, declare war, make peace, ally, trade agreement, vassalize, suppress rebellion, move the capital, build infrastructure.

**War:** battles happen at contested border cells. Strength `S = soldiers·techMil·morale·supply`. The margin is `(S_a² − S_d²·terrainDef²)/(S_a² + S_d²·terrainDef²)` (Lanchester square law) plus `N(0, 0.15)`. The loser loses 20–50 % and the winner 5–20 %. The victor occupies the province (cells within 1 ring of the battle). War exhaustion builds and peace is offered when exhaustion > 0.6. Each battle is named after the nearest named feature in the defender's language.

**Stability:** `s' = s + dt·(0.02·(legitimacy − 0.5) + 0.01·institutions − 0.05·famine − 0.03·warExhaustion − 0.02·diversity − 0.04·disasterShock)`. Below 0.15, there is a rebellion, and the provinces most culturally distant from the capital secede. Below 0.05 for 5 years, the polity **collapses**: it splits into successors along culture lines, cities shrink, and tech loss is checked (3.9).

**Trade:** routes are least-cost paths (A*, deterministic tie-break) between settlements. Land cost depends on slope and biome; sea requires sailing techs. Route value is `pop_a·pop_b/dist²·complementarity`. Trade carries techs, religion and disease.

**Religion:** a culture with piety > 0.6 has a prophet event with probability 10⁻³/yr per city. That founds a religion whose doctrine values derive from the culture plus noise. Religions spread over trade routes and conquest, and split into schisms after 300+ years of separation.

#### 3.7a As built (session 5) — clarifications and deviations

Code: `src/sim/peoples/` (context, food, settle, peoples, settlements, states, exchange, resources, names, state), `src/sim/lang/`, views in `src/worker/peopleview.ts` and `peoplesinfo.ts`, UI in `src/ui/peoples.tsx`. Save format 4 (`pop`, `owner`, `culture`, `settlement`, `religion` per cell; everything else as JSON). All of it is fingerprinted (§2.5 item 4).

- **Time.** The historic era starts with the first people. Peoples tick yearly, every 10 years while no settlement exists yet. The clock runs 1 yr/s to 1 kyr/s in the historic era (`app/clock.ts`); the first people sets 50 yr/s.
- **The 'First people' start raises a mind (deviation).** Minds are rare (§3.6), so from 2.5 Gyr the start raises the most intelligent eligible species (social land omnivore or carnivore with hands) to sapience, and from 4.5 Gyr any land animal. A `sapience` event marks it with `uplift: 1`. Other starts wait for minds to evolve.
- **Population is per cell, not per band.** Bands and tribes are polities over a few cells. A pre-state people buds off a daughter (its culture drifting) once it holds more than 4 cells, every 25 years, rather than splitting at 150 persons: at ~50,000 km² a cell, a 150-person band is far below one cell's people.
- **Farming yields (deviation).** First farmers reach `FARM_START` = 25 % of §3.7's K_farm; the agricultural techs' carrying multipliers raise it from there. With the full K_farm at once, the first farming village became a city in a century.
- **Research (deviation).** §3.9's research points are scaled by `RESEARCH_SCALE` = 0.1: with the formula as written a world went from first farming to spaceflight in a few thousand years. In session 5, techs come only from invention; diffusion, conquest, loss and rediscovery are session 6. The tech gate (`assertAvailable`) is the only way in.
- **Cities need farming.** Herding and fishing found villages and towns (the food-surplus gate, §2.6 item 6); a city needs cultivation. On the test world (EARTH001) the first settlement comes 250 years after the first farming and the first city 2,000 years after it.
- **Settlement catchment.** Urban population is u(era) × the people within the settlement's catchment (its cell and neighbours, by an attractiveness table: river, coast, fertility, defensibility, capital, and trade routes, +0.15 each up to three).
- **States.** War and expansion go through the broker (`declareWar`, `makePeace`, expansion targets). Added: an **overreach** cost (land beyond a level's administrative reach costs stability, −0.01 per unit beyond, and makes distant wars costlier); a 30-year **truce** after a war and for a newborn state against its parent; at most one **rebellion** per 50 years, restoring 0.3 stability; **assimilation**, a subject-culture cell next to the state culture adopting it with 4 % a decade. Without these, states either never fell or fell every few decades.
- **Plant cover smoothing.** Life's plant cover is smoothed between ticks when ticks are short (historic years), so cover and the carrying capacity it feeds do not jump yearly. The carbon cycle steps once per tectonic tick, not per climate solve.

**Trade (session 5).** Routes are searched by a deterministic Dijkstra (ties by cell) over land costs (ice ×5, highland +0.8 to +2, desert and rainforest +0.8, wetland +0.6, forest +0.3, river ×0.6) and sea cells allowed by the sailing techs (coast 0.5 per step with sailing, open sea 0.4 with navigation, sea ice blocked). Deviations, for speed: a search stops after reaching 16 towns; each settlement re-searches once every 25 years (1/25 of the towns a year), keeps up to 3 partners with value `pop_a·pop_b·complementarity/(d/100 km)²/10⁶ ≥ 0.05` (complementarity 1 + 0.5 for different biomes + 0.5 for different cultures), and paths are built only for routes kept. A route between two states needs both to agree (`tradeAgreement` decision). Routes end when an end is abandoned, loses its state, or the two go to war. Income `0.01·√(pop_a·pop_b)·(1 + era)` a year to each treasury. On the map: animated dashes, brighter for richer routes, blue at sea.

**Religion (session 5).** A prophet appears in a city of a state with probability 10⁻³ a year at piety ≥ 0.6, and on a ramp from 0.1× to 0.25× of that for piety 0.45–0.6 (deviation: with a hard line, one world in seven saw a faith in 7,000 years). Not while the state's own faith is younger than 500 years. Doctrine values are the culture's (or the parent faith's) ± 0.15. Spread: a state's faith converts a neighbouring or town cell with 6 % per 5 years; otherwise neighbour majorities convert with 15 % × their share (×1.5 for folk-belief cells, ×0.25 into a cell holding its state's faith); trade-route ends take the partner's faith at 3 % unless they hold their state's. A prophet's hearth is protected for 100 years. States adopt a faith with ≥ 25 % of their people (`adoptFaith` decision, every 10 years). A faith split into components, one holding ≥ 15 % of its followers for 300 years, has a schism. Most new faiths die (run r10: 150 founded, 6 living after 9,000 years), so a founding is a minor event and adoption by a kingdom is the historic one.

**Plague (session 5).** One plague at a time. An outbreak can start in a city (size ≥ 2) with trade routes, at 5·10⁻⁶ × (1 + routes) a year (deviation: 2·10⁻⁵ gave one a century). It travels the routes from places already struck (60 % a year) for 5 years. A cell struck loses 10–50 % of its people, same-state neighbours half that; the state loses 0.05 stability. Named after the origin city ("the X death").

**Civilization map modes (§5 layer system).** Fills: states, cultures, languages, faiths, population density. Lines: borders, trade routes (animated), war fronts. Glyphs: settlements by size (capitals gold, ruins grey), battles of the last 50 years. Shader: city lights (pre-industrial firelight, ×4 after industrialization, industrial countryside). Labels: state names (chiefdom and up, sized by level, overlap-culled, clickable). Roads and rails and the tech-level map are session 6 (they need infrastructure and the tech page); ruins as discoverable places are session 7 (until then an abandoned settlement shows as a grey dot and keeps its record).

### 3.8 Languages and names (session 5)

**Phonology:** consonant inventory 12–30 and vowels 3–9, drawn by typological frequency; syllable templates from {CV, CVC, CCV, CVV, V, CVCC}; a stress rule; phonotactic bans.

**Morphology:** head order, plural and genitive affixes, and derivation suffixes for place, person, people and land. Compounds are modifier+head or head+modifier.

**Lexicon:** about 200 core concepts (water, river, mountain, sea, sun, moon, red, white, big, old, god, king, town, war, …). Each gets a root of 1–3 syllables, from `hash32(languageSeed, conceptId)`. Names are compositional: a river is named by [colour | size | person | god] + RIVER; a town by [feature | founder] + TOWN.

**Sound change:** a language draws a new change every 80–250 years from a catalogue of about 40 realistic rules: lenition (p > f, t > θ, k > x > h), intervocalic voicing, palatalization (k > tʃ before front vowels), final-consonant loss, cluster simplification, vowel chain shifts, unstressed-vowel reduction, umlaut, nasal assimilation, rare metathesis. The **display form of a name at year y** is the proto-form passed through every rule of its language (and its ancestors) dated ≤ y. The same river therefore has different names in different eras, and related languages share recognizable cognates.

**Names** are `NameRef` etymons (§2.6 item 5), never stored strings. The rule draw for a language uses the random stream keyed by `(worldSeed, languageId, epochIndex)`, so adding a language never changes another's history. Rules that would undo a recent rule (within 500 years) are not drawn, and a light guard skips a rule if it would make more than about 15 % of the core roots homophonous or shrink a word below 2 segments. The catalogue stays at about 40 rules in session 5; a larger parameterized library (the research report suggests about 150 templates) is a later refinement, judged by whether names drift coherently: the session 5 test is that at least 70 % of names change by an edit distance of 2 or more over 2,000 years while staying pronounceable.

**Splits:** a culture group cut off for over 400 years, or split politically, forks its language (the child copies the rule history). Family trees come from parent links.

**Romanization:** every phoneme maps to one Latin spelling (ʃ→sh, θ→th, x→kh, ŋ→ng, …), with an optional diacritics mode.

#### 3.8a As built (session 5) — clarifications and deviations

- **Inventory** 12–24 consonants (the phoneme table caps it below 30) and 3–9 vowels; t, k, m, n and i, a, u are always present.
- **Roots without homophones.** A family's core lexicon is drawn concept by concept, redrawing (longer after three tries) any root spelled like an earlier one, so a proto-language starts with none.
- **Phonotactic repair.** After every sound change a word is tidied: no doubled sound, no piled-up glides (yy, ww, iy, uw), at most two consonants or two vowels together, and a syllable repeated three times is said twice (haplology). Proto-roots obey the same rules.
- **The catalogue is 55 rules, not 40.** The first 44 are mostly losses and mergers, and on a world whose first people lived 12,000 years before farming, a language wore down to short open syllables and stopped changing (0.7 changes in 1,165 years). Eleven rules that make or restore contrasts were added: fortition, x > k, paragoge, vowel breaking, monophthongization, glide insertion, uvular backing, ə > a, æ > a, h > k, prenasalized stops.
- **The draw.** Every 80–250 years the language draws among the rules that pass the guards (weighted), rather than trying a few random ones: a rule may not undo one dated within 500 years, must change at least 5 % of the core words, may not shorten a word below two sounds, and may not push core homophones (counted by spelling, since readers see letters) past 15 % of the core words. If none pass, nothing changes that epoch.
- **Lexical renewal** (addition). When sound changes have made 10 % of the core words homophones, each clashing word but the first becomes a compound with a qualifier root ("eye" → "eye-ball"), as Chinese did after its mergers. New names are coined from the renewed words. Older place names keep the old roots: names fossilize. Renewals are inherited like rules (`Language.renew`).
- **Language splits.** A culture cut off for 400 years forks its language, as §3.8 says. A political split (a rebellion or a collapse) forks it at once only if the language it splits from is at least 400 years old; otherwise the 400-year clock starts. Forking at every split made chains of languages that lived 60–200 years each.
- **Names follow their speakers.** When a culture's language splits off, the names of its places, polities and the people itself pass to the daughter language. The daughter's history is the parent's to that year, so no name changes form at the split, and the names go on drifting with the people who say them. A place taken by speakers of another family keeps the name in the old language (a borrowed name).
- **Measured.** 24 fresh families over 2,000 years: ≥ 70 % of 100 compound names change by edit distance ≥ 2, all stay pronounceable, and core homophones stay ≤ 15 % (`tests/unit/language.test.ts`). On the test world after 20,000 years of history, the 60 living languages average 6.5 changes of their own in a mean age of 1,165 years.

### 3.9 Tech web dynamics (session 6)

- **Available** for polity A means: every knowledge requirement is known (all of `knowledge`, and at least one of each `knowledgeAny` group), every society requirement is met, every resource requirement is met (inside the territory, or via a trade partner when access is `trade`), and the world's magic is at least `minMagic`. The engine computes the available set; nothing else may grant a tech.
- **Research:** `progress += RP·dt` with `RP = 0.001·pop^0.6·(1 + urban)·(1 + 0.5·institutions)·(0.5 + curiosity)`. The agent picks the target (`chooseTech`) from the available set. A tech is invented when progress ≥ cost × paradigmFactor (×3 for branches outside the chosen paradigm).
- **Diffusion:** for each contact (trade route, border, vassal), A learns T from B with `p = 1 − exp(−0.02·contact·diffusibility_T·dt)` if T is available to A. Method: `traded`.
- **Conquest:** taking a city of B gives each T known by B and available to A with probability 0.5. Method: `conquered`.
- **Loss:** for each known T whose society or resource requirement has failed for 25 or more years, `p_loss = fragility_T·0.02·dt`. Loss is recorded with its year, and dependents of the lost tech get ×3 fragility. **Rediscovery** costs 40 % of cost if the polity holds ruins or artifacts of a culture that knew T. Method: `rediscovered`.
- **Branch points:** at a tech flagged `branchPoint`, the agent gets a `chooseBranch` decision over the paradigms it qualifies for. Arcane needs magic ≥ 0.15 and mana in the territory; biotech needs a domesticated-species count of at least 6. The chosen paradigm is stored and multiplies the costs of the other paradigms by 3.
- **Acquisition record:** every gain or loss appends `{tech, holder, year, method: initial|invented|traded|conquered|gifted|rediscovered|lost, source?, event}` to the holder's `techLog` and a tier-A event; the tech page, the chronicle and rediscovery read from it.
- **Session 6 audit of the tech graph:** every node should have at least one society or resource requirement, and at least 20 % of nodes an OR-path (`knowledgeAny`, e.g. bronze from copper and tin *or* arsenical copper), so the graph is a web, not a ladder. Resource fit makes paths depend on geography (an iron-poor people goes bronze → maritime). This is an audit of the existing 93 nodes, not a rewrite.
- **Invariant (kill criterion):** every acquisition calls `assertAvailable(polity, tech)`, so all five methods (invented, traded, conquered, rediscovered, initial) pass through one gate. A test runs batches and counts violations, which must be 0.

### 3.10 Legends (session 7)

- **Persons:** every polity of level chiefdom or above has a ruler. Succession follows the government type (hereditary: eldest surviving child, else a sibling, else a coup; elective: the highest-prestige noble). Notable persons are created by events: a *hero* (a war leader with ≥ 2 battle wins), an *inventor* (a tech invention in a city), a *prophet* (religion founding), a *traitor* (a rebellion leader or defector), an *explorer* (first contact or a new sea route). Lifespan: birth year plus a Gompertz mortality draw (`μ(a) = 0.0002·e^(0.085a)`), or earlier death from battle, assassination or plague.
- **Family lines:** parents, spouse and children are tracked for rulers and notables; dynasties are named after their founder.
- **Artifacts:** created at a dynasty's founding (a crown), a hero's third victory (a weapon), a prophet's death (a relic) or an invention (a device). Holders change through inheritance, looting at conquest, or loss when a city is abandoned (the artifact goes to the ruin). An artifact can be rediscovered with its ruin.
- Every event links actors, places and objects; every entity page lists its events.

### 3.11 Ruins (session 7)

On abandonment, a Ruin is created with the true builders, name, era and events. When a polity first owns the ruin's cell, it discovers the ruin:
- It **names** the ruin. If its language is related to the builders' language (shared ancestor within 2,000 years) or it has records (it knows Writing and has traded with the builders' descendants), it uses a sound-changed form of the old name. Otherwise it uses a descriptive name in its own language ("Old Stones", "Giants' Hill").
- It **attributes** the builders: correct with `p = 0.2 + 0.5·records + 0.3·related`; otherwise to (a) a mythic people (giants, gods, the first ones), (b) the most prestigious culture it knows, or (c) its own ancestors, weighted by its culture's values (piety favours a, tradition favours c).
- It forms a **myth** from templates: the ruin as a god's dwelling, a punished city, a lost golden age. The myth is linked to its religion.

A ruin page shows the truth and every belief about it, with dates.

### 3.12 Determinism rules (summary)

1. No clock, `Math.random` or engine-dependent math in `src/sim/**` (test-enforced).
2. Iterate cells, plates and entities in ascending id. `Map`/`Set` iteration (insertion order) is allowed only when insertion order is itself deterministic.
3. Parallelizable randomness comes from `hash32`, never from a sequential stream.
4. Reductions use fixed 4,096-cell blocks.
5. Jobs are pure functions of their inputs, consumed at fixed ticks (lag-1).
6. Every decision flows through the broker and is logged, so a replay agent reproduces it.

---

## 4. The decision interface

Code: `src/sim/decisions/types.ts`, `broker.ts`, `utilityAgent.ts`, `replayAgent.ts`.

- The engine never decides for an actor. At each decision point it builds a `DecisionRequest`: the actor, the kind, and the **complete list of legal options**, each with an id, a label, an engine payload and numeric `features` (expected gain, cost, risk, …), plus a `context` of numbers describing the actor.
- The `DecisionBroker` sends the request to the `Agent` assigned to that actor (by default the `UtilityAgent`). `assign(actor, agent)` swaps controllers at any time; "rule a civilization" (later) is just assigning a `PlayerAgent`.
- The agent returns an option id, synchronously or as a Promise. A pending Promise (a human player) pauses the simulation at that decision point; AI agents are synchronous.
- The broker **validates** the response: an option id that is not in the request is rejected, the default option is used, and an `illegal_decision` diagnostic is logged. Every resolved decision is appended to the decision log `(seq, year, actor, kind, optionId)`, so a `ReplayAgent` can reproduce a run exactly.
- Agents get randomness only through the `DecisionRng` passed in, which is keyed by `hash32(worldSeed, 'decision', seq)`. That keeps them deterministic and independent of evaluation order.
- **The contract, named** (locked Dec 2026, §2.6 item 7). The broker already implements it; the names are how later sessions should talk about it:

  | Phase | Current code | Rule |
  |---|---|---|
  | observe | `DecisionRequest.context` (numbers about the actor) | Only what the actor could know: filtered by its knowledge (fog of war, believed history from session 7). Agents never get raw world state. |
  | legal actions | `DecisionRequest.options` | The engine enumerates every legal option with typed parameters. |
  | submit | the agent returns an option id | Plain serializable data. |
  | validate | the broker rejects unknown ids (`illegal_decision`) | Pure; re-checked when applied. |
  | apply | the engine applies the chosen option | Effects happen only through events; simultaneous choices are applied in ascending actor id. |

  A human player is an actor whose choices come from the UI through the same functions, recorded in the decision log (and as events), so a replay is exact. The action families grow per session: research focus and branches (6); found settlement, migrate, war and peace, trade, policy and government (5); wonders, artifacts and religious reform (7).
- The `UtilityAgent` scores `U(o) = Σ_k weight_k(context)·feature_k(o) + τ·Gumbel(rng)` and takes the argmax. The weights come from the actor's culture values (militarism weights `gain_territory` and `risk`, curiosity weights `research_speed`, and so on); τ is the temperature (0.15).

---

## 5. Rendering plan

**Scene:** stars (a static point cloud), sun discs, the planet (terrain plus ocean in one pass), the cloud shell, the atmosphere shell, overlays (river lines, routes, borders, markers), and later instanced satellites and cities. Planet radius is 1 in render units.

**§5.1 Terrain: CDLOD with displaced relief (session 2).** The terrain is not a mesh of the simulation grid. It is a continuous level-of-detail quadtree (`cdlod.ts`) over the icosahedron's 20 planar faces, and every vertex computes its height from the simulation fields with one height function (`terrain.ts`), the same in GLSL and JS.
- *Nodes.* A node is a triangle in its face's (u, v) coordinates; it splits into four (the corners' midpoints; the centre child is (m₁₂, m₀₂, m₀₁), same winding). Each frame the CPU walks the tree: a node is culled if its spherical cap is entirely beyond the horizon (camera angle minus cap radius > horizon angle plus the highest terrain's horizon) or outside the frustum (bounding sphere of the cap, lifted by the terrain margin); it splits while `minDist(camera, cap) < K·edge(level+1)` with `edge(l) = 1.1071 rad / 2^l`, up to level 11 (vertex spacing ≈ 220 m on an Earth-size world). K comes from the pixel error: `K = (H/2) / (tan(fov/2) · lodPx · dpr · n)`, at least 4.5, so a patch triangle edge spans about `lodPx` pixels (tier table, §1.2). Leaves are written into two `vec4` instance attributes (corners; face, level) and the whole terrain is **one instanced draw** of a fixed patch: an n = 16 triangular lattice (153 vertices, 256 triangles), at most 6,000 nodes. A view that would need more (low and tilted toward the horizon) lowers K, never below 4.5, until it fits, and K creeps back up while the count has headroom (`selectFitted`); the geomorph uses the K the nodes were chosen with. Stopping at the cap instead left whole faces missing (fixed in the optimisation session). *Close-up detail:* natural colour adds up to six finer noise octaves (≈36 km down to ≈1 km) to cover and normals, each faded in by its screen footprint and out before it aliases; tiers with `detail` 0 skip them.
- *Geomorphing, no cracks.* Over the last quarter of a node's distance range, `m = clamp((dist − 0.75·D)/(0.25·D), 0, 1)` with `D = K·edge(level)` and dist from the camera to the vertex's unmorphed position, each odd lattice vertex slides onto one of its two even neighbours (the one further along the fixed direction (0.5773, 0.6123, 0.5401), so both nodes sharing an edge choose the same one). Fully morphed, a node is exactly its parent's resolution, so a node meets a coarser neighbour vertex-for-vertex; with K ≥ 4.5 neighbours never differ by more than one level. `tests/unit/cdlod.test.ts` checks, for several altitudes, that every boundary vertex of every node coincides with a boundary vertex of another node.
- *Exact cell lookup* (`lattice.ts`). The grid is the icosahedron subdivided recursively (steps of 3, then 2) with each new point normalized. In the gnomonic projection onto a triangle's own plane every subdivision step is exactly planar, so a direction is located by descending the steps (planar barycentrics in the current triangle, pick the sub-triangle, continue with its normalized corners) and the final lattice coordinates index a table of cell ids (`texLat`, R32UI, built in the mesh worker by replaying the subdivision). The weights are the planar barycentrics in the simulation triangle's own chord plane. It runs per vertex on the GPU and in JS for picking; `tests/unit/lattice.test.ts` checks it at f = 4…128.
- *Height function.* (1) **Domain warp:** `w(d) = normalize(d + A·P(Σₒ 0.5ᵒ·∇noise(d·F·2.03ᵒ)))`, P the tangent projection, 5 octaves, F = 0.6/s and A = 0.3·s for cell spacing s = 1.1071/f: the linear interpolation of the fields bends into fractal coastlines, ridges and valleys instead of the grid's straight triangle edges. (2) **Fields** are interpolated at w(d) (exact lookup above; double-buffered textures blended by `uBlend`). (3) **Relief:** land `h' = L + (h − L)·(1 + (0.25 + 0.5·rough)·ridged(d))`, with `ridged = clamp(Σₒ 0.5^(o+1)·(0.7 − 4|noise(d·1.6/s·2.07ᵒ)|), −1, 1)` (5 octaves): sharp crests, flat-floored valleys, strongest in rough (orogenic, volcanic, high) terrain. Sea floor `h' = L + (h − L)·(1 + 0.15·n)`, one smooth octave (shelves stay smooth). The factor is always positive, so **the sign of h' − L — land or sea — is exactly the interpolated simulation field's**. (4) Displayed radius `1 + fade·X·(max(h', oceansShown ? L : −∞) − L)/R_m` (X the exaggeration, fade 0→1 at startup).
- *Normals* (tiers with "displayed surface"): finite differences of the displayed surface in the vertex shader, two extra height samples one lattice step away (step = node spacing·(1 + m), so it matches across a level change), with the shading exaggeration max(X, 6). phone-low uses the interpolated simulation gradient instead (one height sample per vertex). The fragment shader adds analytic detail-noise to the normal as before.
- *Categorical modes* (plates, biomes, crust) take the heaviest of the three cells at the warped sample. *Rivers* are drawn where the terrain shows their cells: a river point y is placed at x with w(x) = y (three fixed-point steps `x ← normalize(x + y − w(x))`) and lifted onto the displayed surface.
- *Picking and the camera use the same function in JS* (`TerrainSampler`, a bit-for-bit port of the noise; `tests/unit/terrain.test.ts` checks the derivatives, the land/sea invariant and picking). A pick marches the ray from the bounding sphere (steps of half the height above ground, then 30 bisections), then reports, among the three cells blended there, the heaviest one whose land/sea matches what is drawn — so tapping a drawn coast never inspects the wrong side. `groundRadiusAt` (grabbing) and the camera's ground (`cam.ground`, the target and the minimum height) use the same sampler.

**§5.1b Occluder and placeholder (session 2).** An opaque sphere sits just under the lowest displayed surface (radius `1 + fade·X·lowest/R_m − 0.004`, lowest = 0 with water shown, else 1.15·(min elevation − L); the 0.004 covers a fully morphed level-0 patch's chord sag). Before the first world data it is the whole planet: a solid placeholder lit by the sun, so stars never show through the planet at startup. When data arrives the terrain fades in over 600 ms (colour from the placeholder's, relief from flat). A new world (or a new grid size) goes back to the placeholder and fades in again rather than cross-fading two worlds. The e2e suite renders stars in magenta (a test hook) and checks every frame from startup and across a world change for magenta pixels inside the planet's disc.

**Data textures** (width 1024, height ⌈N/1024⌉):
- `texTri` (RGBA32UI): triangle → cell ids
- `texPos` (RGBA32F): cell unit position
- `texLat` (R32UI): lattice point (face, u, v) → cell id, 20·(f+1)(f+2)/2 entries (§5.1)
- `texA` (RGBA32F): elev, tempMean, precip, tempAmp
- `texB` (RGBA32F): gradient (tangent 3D, m/m, least-squares over neighbours), roughness
- `texC` (RGBA8): biome, ice·255, plate, flags (bit 0 continental, bit 1 lake, bit 2 river)
- `texX` (RGBA32F): cloud, mana, wind u, wind v
- `texOverlay` (RGBA8, session 3): per-cell overlay colour from the active layer

`texA` and `texB` are double-buffered: a new frame goes into the back pair and `uBlend` cross-fades over 0.25 s, so a sim tick never pops.

A new sim frame is a `texSubImage2D` of changed textures (about 1.3 MB at size M), under 1 ms.

**Vertex shader:** see §5.1. X is the **height exaggeration** (1× to 50×, default 10×) and R_m the planet radius in metres.

**Fragment shader (natural colour):**
- Land colour is a continuous Whittaker blend from (T, P), not discrete biome ids: desert sand → savanna gold → grass green → forest green → rainforest deep green; tundra grey-olive; rock on steep slopes (slope > 0.35); snow where `T_season − Γ·height < −2` (the snow line moves with the season and is softened by noise); beaches within 15 m of sea level and below 1 % slope. Alien or fantasy worlds tint vegetation with the dominant producer pigment (session 4). Barren worlds use basalt and regolith colours. A molten surface is emissive blackbody lava with crust cracks from noise.
- **Seasons:** `phase = fract(year)`; `T_season = tempMean + tempAmp·cos(2π(phase − peak(φ)))` with the peak in midsummer for each hemisphere. This drives the snow line, deciduous colour (orange/brown in autumn where `11 ≤ T ≤ 18`, `P ≥ 600`) and sea ice extent. At more than 2 years per second, the shader uses the annual mean (with a smooth fade) instead of flickering.
- **Water:** where `depth = L − h > 0`: colour = mix(turquoise (0.11, 0.55, 0.60), deep (0.01, 0.06, 0.20), 1 − exp(−depth/900 m)); Fresnel via Schlick; **sun glint** from Blinn–Phong (exponent 220) on a normal perturbed by two scrolling noise octaves. "Drain the oceans" sets `oceansShown = false` (smooth 0.6 s blend): the displacement uses true elevation and the seafloor is coloured by depth.
- **Lighting:** sun direction from the subsolar point (latitude `ε·sin(2π·phase)`). Lambert with soft wrap (0.15) plus a sky-blue hemispheric ambient (0.08), plus a cheap ambient-occlusion term from curvature (`1 − 0.35·clamp(−∇²h)`). The **night side** is lit by a night fill (`uNightFill` = 0.42 of the sun, 0.25 of that on the day side): a soft sky-like light shaded by slope, so the whole world can be read in natural colour (session 2, after the device review: a black half-globe made no sense on a map of the world). Clouds and rivers get the same fill. City lights (session 6) from `texC.lights` still add on the night side, but against the fill they will need their own toggle or a darker night when settlements exist. The terminator is smooth. Two suns give two light directions, each with its own colour.
- **Aerial perspective:** from orbit, haze grows toward the limb (`0.75·(1 − n·v)³`); near the ground (camera altitude below 0.25, blending out by 0.9) it grows with the view-ray length (`0.75·(1 − exp(−ℓ/1.4))`), since a low tilted view is grazing everywhere and the limb rule would wash it out.

**Atmosphere:** a shell at r = 1 + 0.035·(atmo scale), rendered on back faces. It uses an analytic single-scattering approximation (no ray march): the optical depth is the chord length through the shell from the ray–sphere intersection, `colour = rayleigh(β = (5.8, 13.5, 33.1)·10⁻⁶ scaled)·phaseR(cosθ)·(1 − exp(−τ)) + mie·phaseHG(g=0.76)`, plus a sunset tint near the terminator. Cost is constant per pixel.

**Clouds (session 2):** a shell at r = 1.006 + X-scaled offset. Density = `cloud` field (interpolated with the same barycentric scheme on a coarser mesh) × fbm(pos·6 + windTime) thresholded; clouds drift with the wind field. Desktop-mid and up sample the cloud density at the sun-offset position for **cloud shadows** on the terrain.

**As built (session 2).**

*Clouds.*
- An icosphere (detail 48, ~46k triangles) sits at r = 1 + max(0.006, exaggeration·4 km/R), so the highest exaggerated ranges stand above it.
- Each vertex finds its three cells with the terrain's exact lookup and takes their cloud fraction and wind (`texX`).
- Each pixel computes `cloudDensity`: gradient-noise fbm (2–4 octaves by tier) at 5× the direction, thresholded so the covered share follows `1.1·cloud − 0.12`. The sim value is daily mean cover; what reads as cloud from orbit is thinner.
- The noise drifts with the wind through a two-phase flow map (40 s period, 0.004 per m/s), so shapes travel without shearing apart.
- Pixels where the sim has no cloud (< 0.08) are skipped.
- Lit by the sun with a little self-shadowing; on the night side by the same night fill as the ground. Clouds thin out as the camera nears their height, so a flyover never hits a wall of fog.
- Natural colour only, with a Layers toggle.
- *Cloud shadows* (tiers with `cloudShadows`): each terrain vertex also looks up the cell where its ray toward the sun crosses the cloud layer. The pixel evaluates the same density there and dims direct light by up to 55 %. From orbit with the sun high the shadow mostly hides under its own cloud; at low sun it shows.

*Seasons.*
- `uPhase` is the fraction of the year since the northern spring equinox, from the display clock.
- `uSeasonAmt` fades from 1 to 0 between 2 and 4 simulated years per second, easing over ~⅓ s. Deep time (≥ 100 kyr/s) therefore shows the annual mean while playing and the clock's moment when paused.
- A Layers toggle, "Animate seasons", cycles a typical year every 12 s at any speed. A readout names the season shown ("Northern winter · Jan" or "Annual mean").
- The month's temperature is `T + A·cos(2π(phase − 0.33))`, flipped in the south. The peak is a month after the solstice.
- It drives:
  - the snow line: snow where the month is below about −2 °C, on top of the permanent snow and ice;
  - deciduous colour: autumn rust and bare winter brown where the mean is 3–20 °C and P ≥ 500 mm;
  - grass browning in the cold season;
  - sea ice: the month's water below about −2 °C;
  - frozen lakes.
- The subsolar latitude moves to tilt·sin(2π·phase). In the annual-mean view the sun keeps its old 16° north, a presentation choice, since the mean is no moment in time.

*Lakes.* Lakes have a crisp, slightly ragged shore: a noise-perturbed threshold of the interpolated lake flag replaces the old blur between cells. They have a flat water normal, the sea's sun glint and sky reflection, deep blue-black water, and ice in a hard winter. Cells flagged wet that fail the shore test get a darker, greener wetland cast.

*City-light hook (session 6).* `texC` flags bits 3–7 carry a cell's night light, 0–31, from `cityLights()` in `frame.ts`. It returns 0 until settlements exist. The terrain shader turns the channel into warm, noise-speckled points on the night side. `globe.setLightsTest(true)` lights all land, for checks.

**Camera (§5.2, rebuilt in session 2): "grab the globe".** The view is a rigid frame held as a quaternion `q` (up = q·Z is the direction of the surface point looked at, fwd = q·Y is screen-up when untilted, right = q·X), plus altitude (planet radii above the ground at the target, 0.003–9) and tilt (from looking straight down, 0 to `maxTilt(alt) = 0.6 + 0.92·smoothstep(1.6, 0.12, alt)`, 87° near the ground since session 2's flyover check: with exaggeration the camera over high land sits 40–60 km above the sea-level sphere, where the horizon dips ~7°, and the old 0.75 (77°) could not bring any sky into a 38° view). There are no pole limits and no automatic tilt; heading is derived from `q` (angle of fwd from north at the target) and "north up" is only an action (compass tap, U key; a double tap on the compass or Shift+U also levels the view).
- *Grabbing.* On pointer-down the ray through the finger meets the ground sphere (radius = displayed ground there) at P. On every move (each coalesced event) the camera rig is rotated about the planet's centre by the minimal rotation taking Q, the point now under the finger, to P. A rigid rotation of the rig maps the whole screen-to-surface function, so P lands exactly under the finger at any altitude, tilt and view offset. No easing while a finger is down. *Keeping it rigid:* the rig rests on two ground heights, the target's and the one under the camera (the camera keeps `max(0.0006, alt/4)` above it). Both are frozen at pointer-down (`beginGesture`) and ease back to the terrain over τ = 0.25 s after release; mid-gesture the camera still never comes within 0.00025 radii of the real ground. `putUnder` repeats the solve (up to 6 passes) until P is under the finger. Before this (found on a Pixel 9a, session 2), a low tilted view re-fitted the camera to 10×-exaggerated bumps as tall as its own height after every step: the point drifted up to 320 px off the finger and a drag toward the horizon barely moved. Wheel and double-tap anchors use the displayed ground too (`groundPoint`).
- *Off the edge.* A ray that misses the globe maps past the limb: in the plane of camera, centre and ray, the limb point is turned further round by `(α − α₀)·c/r` (α the ray's angle from the centre direction, α₀ the limb's, c the camera distance), so a drag that leaves the globe keeps turning it, continuously.
- *Fling.* Each processed event records (event timestamp, q). On release the angular velocity is `log(q_now · q_then⁻¹)/Δt` over the last 80 ms; none if the last move is more than 45 ms before release, none after any two-finger phase, none under reduced motion. It decays with τ = 0.55 s.
- *Two fingers.* Lock after 10 px of distance change (zoom), 5° of twist (twist), or 10 px of same-direction vertical motion (tilt); a 10 px midpoint move alone locks to zoom (two-finger pan). Zoom may add twist after 15° more, twist may add zoom after 30 px more; tilt never combines. Zoom sets altitude = alt₀·d₀/d (1:1, exponential) and keeps the ground under the first midpoint under the current midpoint with the heading preserved (heading is restored by turning about the anchored point's own axis, which leaves that point's screen position exactly unchanged). Twist turns the rig about the axis through the midpoint's ground. Tilt changes only tilt (0.006 rad/px, fingers up = toward the horizon). Going from two fingers to one re-grabs under the remaining finger, so nothing jumps.
- *Taps.* Tap inspects (on release, < 6 px of movement, < 450 ms); a drag never inspects; long press (≥ 450 ms by event timestamps) opens the full inspector. Double tap zooms in ×0.5 anchored at the tap; double-tap-and-drag zooms one-handed (exp(−0.008·dy)); a two-finger tap (< 10 px, < 300 ms) zooms out ×2.
- *Desktop.* Left-drag grabs; the wheel zooms toward the cursor with easing (the point under the cursor is re-anchored every frame of the ease); right-drag or Shift-drag turns (about the target) and tilts; double-click zooms in on the spot; arrows move across the globe, PgUp/PgDn zoom, U north up.
- *Animated moves* (fly-to, search, keyboard, wheel, double tap, compass) ease: slerp of `q`, log-space altitude, linear tilt, τ = 0.11 s. Live finger input never eases.
- *Auto-spin* turns off at the first interaction and stays off until switched on again in Settings; it never runs below altitude 1.0 or under a finger.
- The camera target sits on the displayed ground (`ground(dir)` from the globe's terrain sampler), and the camera keeps above the ground under it. Near plane = ½ × (camera height above the highest terrain), far = distance + 3. Until the user zooms, the altitude follows the viewport so the globe spans 88 % of the narrower field of view.

**§5.4 Dynamic resolution (session 2):** the canvas pixel ratio is `min(devicePixelRatio, maxDpr) × step`, step ∈ {1, 0.85, 0.72, 0.6, 0.5} (`dynres.ts`). While the globe renders continuously, the smoothed frame interval is compared with the tier's target (16.7 ms desktop, 33 ms phone): more than 12 % over for 1.5 s steps down; within 4 % for 4 s steps up, but a level that failed is retried only after a back-off (15 s, doubling to 4 min), so it settles instead of oscillating. Idle periods (nothing to render) reset the timers. The Detail panel shows the live ratio.

**Layer system:** a `LayerDef` registry. Each layer has an id, name, group, kind (`base` or `overlay`), legend, and either a **shader mode** (natural, elevation, relief: chosen by a uniform `u_mode`) or a **colorizer** that turns world fields into per-cell RGBA in a worker and uploads it to `texOverlay`. Categorical layers (plates, nations, cultures) are drawn crisp: the fragment shader picks the cell with the largest barycentric weight and draws a border line where that cell's category differs from the neighbouring corner's. Overlays blend over the base with per-layer opacity. Vector overlays (rivers, routes, borders, arrows) are separate line meshes. River lines fade in as the camera descends (none above altitude 2, full below 1), since a river a few km wide cannot be seen from a whole-globe view. Session 3 adds the full set; later sessions register their own layers without touching the core.

**Flat maps (session 3):** built as a separate mesh in map space (§5.5, part 3), not as a vertex-shader branch of the globe's patches.

**§5.5 Visual modes: layers, overlays and flat maps (built in session 3).** The plan written in session 2 is built, with the deviations listed at the end of this section.

*1. The layer model (`src/render/layers.ts`, the one registry).*
- **State.** `LayerState { base, overlays: { id, opacity }[], view: 'globe' | 'flat', projection, flatLight }`. It lives in the `S.layers` signal, is normalised on every change (unknown ids dropped, opacity clamped to 0–1, no duplicates, registry order) and is saved to localStorage (`worldgen.layers.v1`). `S.mode` is now a computed value (the base).
- **Nine base maps**, chosen with keys 1–9: natural, elevation, relief, ocean depth, temperature, rain, biomes, climate zones, plates. Each has a legend.
  - Natural, elevation, relief, depth, temperature, rain and biomes are shader modes (`BaseDef.mode`).
  - Climate zones and plates use the relief shader (mode 7) with *implied overlays* (`BaseDef.implies`): zones imply the zones fill at 85 %; plates imply the plate tint at 80 % and the boundary lines. Implied overlays are always drawn, sit outside the tier caps, show ticked and greyed in the panel, and are not given a slider.
- **Nineteen overlays**, in four kinds, each with a legend, a default opacity and (for the first nine of a fixed order) a Shift+number key (`OVERLAY_KEY_ORDER`: rivers, lakes, ice, contours, boundaries, wind, currents, isotherms, clouds):
  - *shader* (free of the caps): ice and snow (shader bit 1; skipped on the natural map, which draws its own snow) and contour lines (bit 2; 500 m minor and 2,000 m major, `fwidth` width);
  - *fill* (per-cell colour from the worker): crust type, plate tint, biome, climate zone, temperature, rain, cloud cover, lakes, earthquake hazard;
  - *line*: rivers (the existing river mesh, now with its own opacity), plate boundaries (coloured by type), isotherms (0, 10 and 18 °C);
  - *glyph*: plate-motion arrows, volcanoes;
  - *flow*: wind and ocean currents (animated particle trails).
- **Caps.** `layerCaps(tier)` gives fills/lines/glyphs/flows: phone-low 1/1/1/1, phone-mid and phone-high 2/2/2/1, desktop 4/4/3/2. Overlays over a cap are kept in the state but not drawn: within a kind the overlays are taken in registry order and the later ones are dropped; the panel says so on the row (`layerHidden`).
- **Presets.** Six built in (natural, physical, tectonics, climate story, water and ice, weather) and any number of the user's own (`worldgen.presets.v1`; same name replaces). A preset sets the base and overlays only; the view (globe or flat map) stays as the user has it.
- **Legends.** Four forms: *ramp* (a gradient bar drawn from the same table the shader uses, with ticks; log ramps for rain), *swatches* (biomes dim the classes absent from this world; zones list all 15), *glyphs* and *text*. The plates legend lists each plate with its share, speed and colour.
- **Palette (`palette.ts`).** One source for the GLSL ramps and arrays (generated text), the worker colorizers and the legends, so a legend cannot disagree with the picture. A unit test checks that the 22 biome colours, and the zone colours, are distinct. Plate colours come from a six-colour greedy graph colouring that is stable across frames (`colorPlates`: a plate keeps its colour unless an older neighbour has it).

*2. Where each layer's data comes from.*
- **Fills and lines** are built in the sim worker (`worker/layerdata.ts`, `LayerBuilder`) from the world's display fields and sent as transferable buffers with the frame only when requested (`ToSim { type: 'layers' }`; `layerRequest` omits rivers, which ship with every frame). Nothing here feeds back into the world, so none of it is saved or fingerprinted.
  - Fill colours are straight-alpha RGBA8 per cell. The main thread composites the active fills into two premultiplied textures (`texOvS` smooth, `texOvC` crisp); the terrain vertex shader samples them for the three blended cells.
  - Boundary lines are the Voronoi dual edges between neighbouring cells of different plates (`dualOf(grid)`, cached per grid), typed by priority and coloured. Isotherms are marching triangles over the grid at the three levels.
  - Plate arrows sit on a fixed lattice (`getGrid(8)`, ~635 sites) with speed from ω × r; volcanoes are the local maxima of volcanism ≥ 0.45 (at most 400). Earthquake hazard is boundary type plus mountain-building, smoothed over two neighbour rings.
- **Wind** is the frame's `extra` field (already shipped). **Ocean currents** are new (`sim/currents.ts`): a Stommel-type barotropic stream function on the sea cells, driven by the wind-stress curl, with western intensification and the land as the boundary, solved by SOR with nested iteration (ω = 1.2). A cold solve at f = 128 takes ~1.3 s and a warm one (started from the last ψ) ~0.12 s; the worker re-solves at most every 2 s and only when the world's geology changed. It is a display model: it is not part of the world, not saved and not fingerprinted.
- **Display-only PET and GDD5** now come out of the climate job (`ClimateHydroOutput.pet`, `gdd5`) and ride on `world.shown`, so the inspector and the zones fill can use them. Not fingerprinted, not saved.
- **Drawing.** Lines are instanced screen-space-width quads (`LINE_VS`) lifted onto the displayed surface with the same warp inverse as rivers (`x = normalize(x + (y − warpDir(x)))`, three times); glyphs are instanced shapes with a halo (`GLYPH_VS`). Flows are CPU-advected particles with 16-point trails (`overlays.ts`, `Flow`), re-spawned inside the visible cap or the flat window, with speed `rate · sqrt(speed / typical)` so slow currents stay visible. Particle counts come from the tier (`TierConfig.particles`: 700 on phone-low up to 3,200 on desktop-high). Everything is dirty-driven: a paused globe with no flows draws nothing.

*3. Flat projections.*
- **Four projections** (`projection.ts`): Equal Earth (equal-area, the default), Mollweide (equal-area), equirectangular and Robinson. Each has a CPU `project`/`unproject` and a GLSL twin generated from one description (`PROJECTION_GLSL`); a unit test round-trips the CPU pair and e2e checks that the GPU and CPU agree.
- **A separate mesh in map space.** Switching to the flat map hides the globe's terrain and draws a window grid (about `flatLodPx` px per quad, at most 300k vertices) whose vertex shader inverts the projection (`projInverse`, with Newton steps for Equal Earth and Mollweide) to a direction, then runs the same exact cell lookup, domain warp, base colour and overlay lookups as the globe. Because every pixel inverts the projection, there is no seam, no duplicated patches and no antimeridian clipping. Relief is shown by shading, not by displacement.
- **The view (`flatmap.ts`, pure and unit-tested).** Pan turns the central meridian (`lon0`), so the map wraps without an edge; vertical pan is clamped to the outline; zoom is 1–80× about the cursor. Picking is `unproject` and then the same cell lookup the globe uses. Lines, glyphs and rivers have flat branches in their vertex shaders; segments or glyph probes that cross the seam are dropped or unwrapped.
- **Lighting.** "Even light" (default on) lights non-natural flat maps from a fixed north-west sun; with it off, the real sun and the terminator apply.
- **Switching** cross-dissolves through a canvas snapshot veil (380 ms).
- **Input.** Mouse: drag, wheel, double-click zoom, click inspects. Touch: one-finger pan, pinch, double-tap zoom, tap inspects, long-press opens the full inspector. Keys: arrows pan, PgUp/PgDn zoom, U resets, M toggles.

*4. Inspection.* The inspector's first sections are "This layer" (`app/layerinfo.ts`, pure): the base map's rows, then each overlay's, no row repeated, in words (temperature: annual mean, coldest and warmest month, GDD5; rain: rain, potential evaporation, aridity; plates: plate, speed and heading, setting, crust and age; currents: speed and heading; and so on). The full field list stays below ("Everything here").

*5. Budget.* The tier caps above are the budget. Measured on software GL with the desktop-low probe tier, five layers including two flows never block the page's own work; real-device frame times for M3 are not measured yet (see PROGRESS.md).

*6. Deviations from the session-2 plan, and what is not built.*
- **Flat map is a separate mesh with a dissolve, not a morph.** The plan's `uProj` morph and duplicated seam patches were dropped: inverting the projection per pixel is simpler, seam-free and shares the exact cell lookup.
- **Fills are a CPU composite of two textures, not a `sampler2DArray`.** One composite per change keeps the shader at two fetches however many fills are on.
- **Crisp categorical borders were not built.** Plates and zones use smooth fills plus the boundary lines; there is no per-fragment Voronoi border.
- **Climate zones are annual-only simplified Köppen** (the climate has no monthly rain), using the mean, seasonal swing, rain, PET and the biome's Mediterranean/alpine/ice flags.
- **Temperature shows the animated season** through the existing season cycle (a typical year), not a monthly slider; rain has no seasonal option (the climate model has no monthly rain here).
- **Drag-to-reorder overlays was not built;** overlays draw in registry order, and a cap drops the later ones in registry order.
- **Region and political borders** belong to the civilisation milestones; the plate boundaries are the only line layer of borders so far.
- **Disaster markers** stay a separate ring mesh on the globe and are hidden on the flat map.

**Frame budget:** see Section 9.

---

## 6. Interface plan

**Layout (session 4 redesign, replaces the dock model).** A single fixed full-window `<canvas>` sits behind everything. The UI overlay is a CSS grid: `top` across, then `rail · drawer · centre · pin`, then `time` and (compact) `nav`. The globe camera uses `setViewOffset`, so the planet stays centred in the area the rail, drawer and pinned panel leave visible. The globe never resizes when a panel opens; it just re-centres smoothly. The user's verdict on the old model, "heavily clogged with side panels and it isn't clear which buttons are which", drove the change.

**Modes** (one responsive system, re-evaluated on resize and rotation):
- `regular` (width ≥ 760 and height ≥ 520): rail, drawer, pinned panel, workspaces, floating inspector card.
- `compact` (anything smaller): bottom sheets and full-screen workspaces; the time bar is compact above a bottom navigation bar with 56 px targets.

**The shell** (`src/app/shell.ts`, persisted as `worldgen.shell.v2`: `{ v: 2, drawer, pinned, drawerW, pinW }`).
- **Rail.** A 68 px column of labelled icon buttons on the left: World (globe), Layers, Life (double helix), Events (scroll), Inspect, Tech, Saves, Device, then Tree of life and Help. Every button has an icon *and* a word, so no button has to be guessed.
- **One drawer.** Clicking a rail button opens that panel in the single left drawer, replacing whatever was there; clicking it again closes it. At most one left panel at a time is what keeps the world visible. The drawer is resizable (min 280 px, max 42 % of the width).
- **Pin.** Shift-click on a rail button (or the pin in a panel header) keeps that panel open on the right, so two panels can be read side by side, for example Life and Layers. Clicking the rail button of the pinned panel unpins it.
- **Workspaces** are full-screen views for things where the world isn't the point: the **species atlas** (kingdom strip, list and record side by side), the **tree of life**, the **timeline**, the **tech web** and **saved worlds**. They have tabs between each other, a "Show on world" button (atlas and tree: closes the workspace, opens Life and flies to the selected species) and Close. Esc closes them. A drawer panel with a workspace (Life → atlas, Events → timeline) has an expand button in its header.
- **Inspector card.** On desktop, a click on the globe opens a small floating card next to the place (`cardPlacement` keeps it on screen and away from the cursor), with a dot tracking the inspected point as the globe turns. The full inspector is still a drawer panel (I). On phones a tap still opens the inspector sheet.
- **Command palette** (Ctrl/Cmd-K, or the Search button): one search box for panels, workspaces, base maps, overlays, time and view commands, and species by name (two letters or more).
- **Hide controls** (F, or the eye button): everything but the world, its labels and the time bar's moment chip goes; Esc or the corner button brings it back.

**Tree of life** (`src/ui/tree.tsx`, `src/app/treelayout.ts`). The worker sends every species that ever lived (`speciesTree`, a `tree` message with transferable arrays: parent, born, died, kingdom, end cause, sapient flag, log peak population, names). Layout is a DFS preorder with children sorted by birth, one row per species, time on the long axis (vertical on phones). It draws on a canvas, only the visible rows, under a scrolling overlay: mass-extinction bands, a time axis, the parent-to-child connectors, each lineage as a line whose width follows its peak population and whose colour is its kingdom, an end mark by cause, a gold ✦ on sapient species, and names when rows are tall enough. Click selects the species (its record shows beside the tree), double-click folds a clade into a wedge, and "Living lineages only" prunes extinct dead ends. A side pane gives stats: species ever, living, mass extinctions, per kingdom, and how they ended.

**Era-aware clock** (`src/app/clock.ts`). Physics rates stay honest: a Myr of tectonics is a Myr. The user asked not to see civilisations rise and fall in a single frame, so instead of compressing physics the clock adapts to the era:
- before sapience every speed is available; once a sapient species has ever lived the fastest speed is 1 Myr/s (a toast says why);
- "Auto-slow" (on by default) drops to 1 Myr/s for 6 s on a historic moment (first life, life returned, land life, animals, flight, a mass extinction, sapience, a supercontinent forming or breaking, an impact ≥ 10 km, and the people-era firsts), shows a moment chip, then returns to the chosen speed. Any speed change by the person cancels it;
- the globe still morphs between frames (`uBlend`), so tectonics look the same at every speed.
Peoples (session 5) bring shorter ticks and kyr/s speeds below this.

**Input:** Pointer Events throughout.
- Desktop: left-drag orbits (with inertia), the wheel zooms smoothly toward the cursor, right-drag (or Shift+drag) pans and tilts, hovering shows a tooltip (picked at most once per frame), click inspects, double-click flies to the spot.
- Touch: one finger orbits, a pinch zooms, two fingers moving together pan and tilt, a twist rotates the heading, a tap inspects (inspector sheet at peek), a long press (450 ms) opens the inspector at full height. Tap and hold are told apart by event timestamps; the long-press timer waits one animation frame before acting, because the browser dispatches pending input before animation frames, so a finger lifted during a busy frame is never mistaken for a hold.
- **Keyboard:** Space play/pause, `+`/`−` speed up/down, `.` step, `N` new world, `L` layers, `I` inspector, `W` world, `T` tech web, `D` device, `V` events, `B` life, `Shift+B` tree of life, `S` saves, `F` hide controls, `G` focus the globe, `Ctrl/Cmd-K` find anything, arrows orbit (globe focused), PgUp/PgDn zoom, `/` search (session 7), `1`–`9` base modes (session 3), `O` drain the oceans, `E`/`Shift+E` height exaggeration, `?` shortcut help, `Esc` close. Shortcuts are ignored while typing in inputs.

**Smoothness rules:**
- Animate only `transform` and `opacity`.
- DOM writes are batched per frame.
- Signals update text nodes directly.
- Long lists use the `VirtualList` component (fixed row height, overscan 6).
- Expensive work never runs on the main thread: grid, mesh, sim, colorizers and exports all run in workers.
- Shaders compile with `compileAsync`.
- Mesh chunks upload across frames.
- Slow operations show a progress bar.

**Look:** a dark theme.
- Tokens: `--bg #070a10`, `--panel #10151f` at 94 % opacity (no `backdrop-filter`, which is expensive over WebGL on integrated GPUs), `--line #253042`, `--text #e8ecf3`, `--muted #98a3b6`, `--accent #5cb6ff`, `--warm #f4b860`, `--danger #ff6b6b`, `--ok #6be3a4`.
- Type scale 12 / 13 / 15 / 18 / 22 / 30 px.
- 4 px spacing grid, 8 px corner radius.
- Visible `:focus-visible` rings (2 px accent plus 2 px offset).
- `prefers-reduced-motion` disables transitions, inertia and auto-spin.
- Minimum touch target 44 px in compact mode.

**Required views and sizes** (screenshots and checks): 1920×1080, 1366×768, 1280×720, and 412×915 (Pixel portrait) and 915×412 (landscape).

---

## 7. The tech data model

**One file: `src/sim/tech/techs.ts`.** It is the only definition. The simulation, the tech tree page, the encyclopedia and the validation tests all import it. Adding an entry adds the tech everywhere.

```ts
interface TechDef {
  id: string;                    // 'bronze_working'
  name: string;                  // 'Bronze Working'
  branch: BranchId;              // agriculture | crafts | metallurgy | construction | writing | society
                                 // | sailing | military | science | electrical | orbital | arcane | biotech
  era: EraId;                    // stone | ancient | classical | medieval | earlymodern | industrial | modern | future
  cost: number;                  // research points
  requires: {
    knowledge: string[];         // all of
    knowledgeAny?: string[][];   // each group: at least one of
    society?: { minPopulation?: number; minSettlement?: 'village'|'town'|'city'|'metropolis';
                minPolity?: 'band'|'tribe'|'chiefdom'|'kingdom'|'nation'|'empire' };
    resources?: { id: ResourceId; access: 'territory' | 'trade' }[];
    minMagic?: number;           // world magic level 0..1
  };
  paradigm?: 'electrical' | 'arcane' | 'biotech';   // a branch-point family
  branchPoint?: boolean;          // acquiring it triggers chooseBranch
  diffusibility: number;          // 0..1
  fragility: number;              // 0..1
  effects: TechEffect[];          // typed effects the simulation reads
  description: string;
}
```

**Resources:** `domesticable_plant, domesticable_animal, river, coast, timber, stone, copper, tin, iron, coal, oil, saltpeter, sulfur, gold, rare_crystal, mana, uranium`.

**Invariants (enforced by tests):** ids are unique; every reference resolves; the knowledge graph is a DAG; every tech can be reached from the empty set given every resource and maximum magic; `minSettlement ≥ village` or `minPolity ≥ chiefdom` implies `cultivation` is in the knowledge closure; **`spaceflight`'s closure contains `cultivation`, `writing` and a requirement of `minPolity ≥ kingdom`**; every arcane tech has `minMagic > 0`.

`techLogic.ts` provides `closure(id)`, `availableTechs(knownBits, society, resources, magic)`, `missingRequirements(...)` (used by the tech tree page's locked state) and `assertAvailable`.

The starter set (session 1) has about 80 techs across all 13 branches, including the three paradigms (electrical, arcane, biotech), each of which can lead to orbital capability (electrical → rocketry; arcane → skyships; biotech → seed ships).

---

## 8. Interfaces for later pieces

All of these exist as typed interfaces from session 1, so later sessions only add implementations.

```ts
// Event stream: every system appends WorldEvents. The sim worker batches them to the main thread.
interface WorldEvent { seq: number; year: number; type: EventType; actors: EntityRef[]; places: PlaceRef[]; objects: EntityRef[]; data: Record<string, number|string>;
  causes?: number[];   // seqs of the events that led to this one (§2.6 item 3; filled from session 5)
  tier?: 'A' | 'B';    // A always kept, B cullable (C is aggregated, never logged singly); default A
}

// Narrator (session 8): template default, with Claude, Ollama and API-key slots.
interface Narrator { id: string; label: string; available(): Promise<boolean>;
  narrateEvent(e: WorldEvent, ctx: NarrationContext): Promise<string>;
  narrateEra(era: EraSummary, ctx: NarrationContext): Promise<string>; }
// NarratorChain tries the user-chosen narrator, then falls back to TemplateNarrator on null, error or timeout (8 s).

// Soundtrack (session 8)
interface MoodSource { mood(): Mood }         // Mood = { era, tension, life, cultureTimbre, tempo, darkness }
interface SoundEngine { setMood(m: Mood): void; setVolume(v: number): void; enabled: boolean }

// Exports (session 8)
interface Exporter { id: string; label: string; formats: ('png'|'md')[]; run(target: ExportTarget, opts): Promise<Blob> }

// Follow alerts (session 7)
interface FollowSubscription { id: string; entity: EntityRef; filter: EventType[] | 'major' }
interface AlertCenter { subscribe(s): void; unsubscribe(id): void; onEvents(batch: WorldEvent[]): Alert[] }

// Timeline scrubbing (session 7)
interface SnapshotStore { put(year, bytes): Promise<void>; nearestBefore(year): Promise<{year, bytes}> }
// scrubTo(y) = load nearestBefore(y), then replay deterministic ticks to y (decisions come from the decision log).
```

---

## 9. Performance budget

**Frame** (the main thread plus the GPU, per frame):

| Item | Desktop-low (Chromebook, 60 fps) | Phone (Pixel 9a, 30 fps) |
|---|---|---|
| GPU: terrain | ≤ 7 ms | ≤ 15 ms |
| GPU: atmosphere, clouds, stars, overlays | ≤ 3 ms | ≤ 6 ms |
| Main-thread JS (camera, picking, UI updates) | ≤ 3 ms | ≤ 6 ms |
| Texture uploads (amortized) | ≤ 1 ms | ≤ 2 ms |
| Headroom | 2.7 ms | 4.3 ms |
| **Total** | **16.7 ms** | **33 ms** |

**Simulation** (in the sim worker, not blocking the UI):

| Step | XS | M | XL |
|---|---|---|---|
| Tectonic tick | 4 ms | 15 ms | 60 ms |
| Climate and hydrology job | 6 ms | 25 ms | 100 ms |
| Life tick (session 4, regions) | 5 ms | 15 ms | 40 ms |
| History tick, 1 yr (session 5) | 2 ms | 6 ms | 20 ms |
| Sim to main frame message (transfer) | 0.3 ms | 1 ms | 4 ms |

**Startup:** first globe frame in under 1.5 s on desktop-low and under 2.5 s on the phone. Device probe under 400 ms. Grid build for M under 150 ms (worker).

**Long tasks on the main thread:** none over 50 ms after the first frame. This is measured by the end-to-end suite with `PerformanceObserver('longtask')`.

**Input latency:** keyboard and pointer response (the first frame showing the change) under 100 ms, measured end to end with the Event Timing API (`PerformanceObserver('event')`, which covers input delay, handlers and the next paint).

**How the suite judges these** (`tests/e2e/run.mjs`): on hardware GL both are judged while the globe renders. On software GL (SwiftShader, as in CI-like sandboxes) the GPU is the CPU, and GL back-pressure blocks the main thread for hundreds of ms regardless of the app. There the suite records the with-rendering numbers without judging them, and judges the UI's own work with globe rendering suspended (`globe.suspended`). Frame-time targets can only be judged on the reference devices themselves, through the Detail panel's live fps and frame time.

**Gesture timing** uses event timestamps (`PointerEvent.timeStamp`), not processing time, so a slow frame never turns a tap into a hold.

---

## 10. Diagnostics, stress worlds and the tuning harness

**Diagnostics** (`src/sim/landstats.ts` now; a dashboard in the Detail panel and the session 9 batch later), each compared with its §3.1a band:
- hypsometric curve against Earth's, with the 200 m and 1 km marks; median and mean land elevation;
- largest continental component over time, assembly count, inter-assembly interval (mean and spread), fraction of time assembled, continent rank-size slope; plate count and RMS speed; orogen-age histogram; passive vs active margin length; suture count;
- craton elongation (PCA axis ratio) and coast fractal dimension (target 1.15–1.3);
- endorheic land fraction, lake area and lake rank-size; Strahler order counts;
- recycling-ratio map, five fixed precipitation transects (coast to interior), biome areas against Earth's, a Köppen map (display only);
- render/pick agreement (§5.1).

**Stress worlds.** `tests/unit/stress.test.ts` runs eleven extremes at size T to 1 Gyr for invariants: no NaN, no negative quantities, land fractions at the ocean extremes, mana only with magic, and (session 2) every river path ending at the sea or a closed-basin floor, biomes consistent with climate (sea classes only at sea, no forest where the mean is below −15 °C or rain under 200 mm, no hot desert below 5 °C), CO₂ within its bounds and non-negative disaster counts. `tests/unit/pick.test.ts` checks render/pick agreement on five of them. Session 9 extends them to the frozen set below at real sizes, each with its own diagnostic band, plus cross-platform hashes, acyclic hydrology and render/pick agreement:
1. Earth preset with 3 golden seeds; 2. waterworld (97 % ocean); 3. harsh dry Pangaea (15 % ocean); 4. tilt 90° (hot poles); 5. 2 g, 2 R⊕ (super-Earth flatlands); 6. 0.4 g, 0.3 R⊕ (low-gravity spires); 7. 30-day day; 8. binary suns; 9. a stagnant-lid world (no plate cycle, from a hidden regime parameter, session 9); 10. the smallest (phone) and largest cell counts.

**Sameness is a failure.** These classes must look and behave differently, not only differ in numbers; the batch measures distances between their diagnostic signatures and flags worlds that are statistically boring (one blob continent, no rivers) or cluttered.

## 11. Research absorption (Dec 2026)

An external systems-design report ("Worldgen: Complete Systems Design & Tuning Report") was written without access to this repository. It was read against the code and this document in session 2. It is a map, not a mandate: where it agrees with what exists, nothing changes; where it improves the plan, the plan above now says so, with a session; where it over-specifies, it is simplified or deferred here.

**Adopted** (now in this document):
- The physical pipeline and Earth-calibrated targets (§3.1, §3.1a): lowlands from deposition and freeboard, not from a remapping curve.
- Moisture recycling over land (§3.2): built in session 2, with the Budyko curve in place of the report's `r·min(P, PET)·veg`, which under-recycled (§3.2 says why).
- Transport-limited erosion with deposition and isostatic rebound (§3.1), session 2.
- Water-balance endorheic lakes and their targets (§3.3), session 2.
- Biome classification on GDD5, aridity, coldest month and seasonality, with Köppen as a derived layer (§3.4), session 2 climate tuning.
- Supercontinent, hypsometry, hydrology and climate diagnostics, and the frozen stress-world set (§10), built up through session 9.
- The history model (§2.6): `kind:base36` references over per-kind serials, time-bounded edges as the only relationship mechanism, a causal tiered event log as the source of truth with keyframes, claims for believed history, `NameRef` etymons, the food-surplus gate (originally the farming gate) as an invariant, the named decision contract, acquisition records, memory culling and the overlay query boundary.

**Already done before the report was read** (session 1 and the session 2 work in progress):
- Domain-warped, elongated cratons with fractal margins (§3.1). The report's *seed chains* (2–5 seeds along an arc, optional kink) are a possible session 9 refinement if elongation diagnostics fall below band; the warped ellipses already give aspect 1.6–3.2.
- Ragged rifts (noise-roughened); volume-conserving collisions; graded erosion base level; accretion only near sea level.
- One shared surface function for drawing and picking, with the land/sea sign preserved exactly (§5.1, `TerrainSampler` is the report's `surfaceAt`), and drain-the-oceans and exaggeration going through it.
- Priority-flood with a total order (elevation, then cell id) (§3.3).
- 12 monthly insolation slices; tech nodes with knowledge, OR-groups, society and resource requirements; acquisition methods; a decision broker that enumerates legal options and validates choices; a decision log for exact replays; append-only entity tables and an event log; names derived from proto-forms through dated sound changes.

**Simplified:**
- Sound change: about 40 rules with light guards, not a 150-template library with strict homophony caps (§3.8). The idea that matters, ordered rules and `NameRef`s, is kept.
- Claims: three kinds (as-told, misattributed, mythic) instead of a full distortion taxonomy (§2.6).
- Values: the existing 8 culture values; no expansion until a decision needs one.
- Memory: soft budgets with culling, no hard caps on living languages or entities.
- Settlement tiers: the farming gate became a food-surplus gate (farming, herding or fishing) in session 2 by the user's decision (§2.6 item 6, §3.7).

**Deferred to session 9 tuning, as starting points rather than constants:** the report's diffusivity exponents, rift-hazard form `h0·(1+(t/τ)²)`, slab-pull speed law, collision e-fold, random plume rifts, plate count ∝ R^1.5, hidden tectonic regime, foehn and rain-shadow scalings, and the harshness multipliers. The tectonics already have slab pull, continental drag, collision drag and heat-driven rifting; these forms replace them only if the supercontinent diagnostics fall outside band after sutures exist.

**Not adopted:** anything that would rewrite the working decision broker or the tech graph now (93 nodes, 94 with `fishing`, added for the food-surplus gate).

### 11.1 Second review: how the report is used (session 2)

The user added an outside review of the report, which the report agrees with on direction and challenges on rigor. The review was read against the code. What follows is binding on later sessions.

- **Earth bands judge the Earth preset only.** §3.1a and §10 bands are diagnostics for the Earth-like preset, not constraints on every world. An alien world reports the same numbers and is never tuned toward them. A band may be pursued only by changing a process with a physical reason written next to it (the rain-out, evaporation and erosion constants in §3.1–3.2 each carry one). Changes made only to move a number are not allowed, apart from the ±5-point last correction in §3.1. Two knobs have no direct physical calibration and are labelled as tuning: `MANTLE_STEER` and the sub-grid relief time scale. The "below 200 m" band is an interpolation and weighs least.
- **Recycling target.** The 35–45 % band is the global continental share of land precipitation from land ET (van der Ent), which is what `diag.landRecycledShare` measures. It is not a local recycling coefficient, and no local coefficient is used.
- **Evapotranspiration.** Budyko is a steady-state, catchment-scale law with no soil store. A monthly soil-water bucket (storage, ET, runoff tracked separately) is the planned extension, once seasons drive the climate (§3.4, life session). Until then, ET is annual Budyko.
- **Erosion sequencing** is settled as built. Each tick, erosion rebuilds its own drainage tree from the current crust (priority flood). It takes one implicit step on that tree, then sediment routing. Hydrology (lag-1, every second tick) is used only for routing to mouths and for lakes. Sediment is conserved, including what reaches the ocean margins, and unit tests check it. Coupled multi-step erosion and hydrology is not needed at 2.5 Myr ticks.
- **Continents stay inside the plate model.** The report's seed chains may only initialize craton shapes as crust particles. The tectonic engine alone moves, accretes, rifts and welds them. No second land-painting system.
- **Planetary scaling laws** (diffusivity, plate count ∝ R^1.5, relief ∝ 1/g, supercontinent period) are hypotheses with a tunable form. Each gets a sensitivity test in the stress-world set (§10) before it is trusted, and pressure is never folded into a single multiplier when it is added.
- **Acceptance standard** (session 9): a batch of at least 100 worlds across seeds and planetary parameters, none hand-corrected, judged on conservation, determinism and coherence (does each world's geography, climate and later history follow from its own past). The Earth bands apply only to the Earth-preset members.
- **Later sessions, recorded now so they are not built as written:**
  - A people does not appear at a fixed population of 150. The trigger comes from the life model (§3.6).
  - "3–10 farming origins" is an Earth expectation for the batch, not a target the sim aims for. Origins follow from domesticable species.
  - Sound-change rate varies by language, with population and contact, and has no fixed 150–300-year clock.
  - Actors are not resolved in id order every tick. The order is a per-tick deterministic permutation from the world seed, so low ids gain no systematic advantage.
  - The language model stays small and coherent: roots, ordered sound changes, borrowing, dialect splits and death. Grammar and writing systems come only if a later session needs them.
- **Decided by the user (session 2): the food-surplus gate.** The review argued that large permanent settlements need a reliable, concentrated food surplus, and that farming is one route among several. The user agreed: herding or fishing with a steady food income also lets a settlement begin. The gate in §2.6 item 6 and §3.7 now says so, and the tech graph has a `fishing` node, with husbandry able to found villages.

---

## Change log

- Session 5 (peoples and languages): the historic era, peoples per cell, polities band → empire, settlements behind the food-surplus gate, states with war, stability, rebellion and collapse, trade routes, religions and plagues, all through the decision broker (§3.7a). Languages: collision-free roots, phonotactic repair, 55 sound changes drawn among those that pass the guards, lexical renewal, names that follow their speakers (§3.8a). Civilization map modes in the layer system; save format 4.
- Session 2 (finish M2): biomes classified on GDD5, aridity P/PET, the coldest month and the band's own seasonal curve, with Hargreaves PET (also used by recycling and lake evaporation) and a slope limit on wetland (§3.4); a test that every river path ends at the sea or a closed-basin floor. Carbon cycle (outgassing against weathering) driving glaciations, the CO₂ forcing corrected to 5.35·ln, land-ice volume taken from the sea, orbital forcing with an anti-alias filter (§3.3); `World.co2` and `glaciated` join format-2 saves (older saves load at 280 ppm). Disasters (§3.5): impacts with craters, supereruptions with calderas, flood basalts, quakes, tsunamis and droughts at notable sizes, counts below; markers on the globe; world-death rule. `World.forcings`, `dead` and `deathSince` join format-2 saves. Globe: cloud shell drifting with the wind and cloud shadows on capable tiers, animated seasons (snow line, leaves, sea ice, sun declination), crisper glinting lakes, the city-light channel (§5). Stars fade in a daylit sky when the camera is inside the atmosphere. Stress worlds (§10) run to 1 Gyr with the M2 invariants (rivers, biomes, carbon, disasters) and a harsh dry Pangaea; a render/pick agreement test over five stress worlds; a tilted-flyover e2e check. The M3 visual-mode plan (§5.5). Frames draw the terrain the applied climate was computed from (§3.0, `world.shown`), so rivers, lakes, coast and biomes on screen agree between climate steps. The scheduler table now says what the code does: climate every second tick in deep time.
- Session 2 (after the device review): the grab stays rigid over relief (ground heights frozen during a gesture, iterated `putUnder`, §5.2); a night fill lights the night side in natural colour (§5); only historic events pop up as alerts, with a 30 s cooldown (§3.5).
- Session 1: initial design.
- Session 1 (late): tectonics retuned after seeing the first globe. Continental target 1.08 → 1.4, oceanic freeboard 350 → 120 m/km, collision cap 80 → 70 km, in-plate hole healing, crustal spreading (6b), collision drag, erosion toward sea-level base level with sediment deposition on margins. Climate EBM retuned (700 SOR sweeps, ice albedo 0.62, ice-free albedo with a P₂ term, D ∝ √(24/day)/R). Render mesh changed to 4-byte encoded vertices.
- Session 2 (research absorption): §2.6 history model locked; §3.1 pipeline and Earth-preset targets (§3.1a); planned stream-power erosion with deposition; §3.2 moisture recycling and planetary scaling notes; §3.3 hydrology targets; §3.4 four-axis biome classification; §3.7 farming-gate details; §3.8 NameRef and rule-draw determinism; §3.9 acquisition records and the session 6 audit; §4 the decision contract named; §8 `WorldEvent.causes` and `tier`; §10 diagnostics and stress worlds; §11 what was adopted, simplified and deferred, and why.
- Session 2: climate solved every second tectonic tick in deep time (`CLIMATE_EVERY = 2`; the long suite had grown to 124 s); quadratic low-relief erosion slowdown.
- Session 2: the farming gate became a food-surplus gate (farming, herding or fishing) by the user's decision; new `fishing` tech; validator and unit test.
- Session 2: climate tuning: moisture transport solved by downwind-ordered Gauss–Seidel sweeps (the Jacobi transport was truncated at 17 cells); rain-out 0.04 + 0.12·A + 0.55·orographic → 0.03 + 0.12·A + 0.2·orographic; cold-ocean evaporation raised. §11.1 records the second review of the research report.
- Session 2: stream-power erosion (√Q·S on a drainage tree rebuilt every tick) with a graded floor and a sub-grid relief term replaces the relaxation law; `MANTLE_STEER` 0.15 → 0.2. Hypsometry now mostly in band (§3.1a).
- Session 2: plate sutures (§3.1 step 7) on locked continent-continent boundaries; a mantle downwelling that continent-bearing plates are steered toward, moving 90° on a supercontinent breakup (orthoversion); rift heat from oceanic area plus continental insulation, with a plate-count floor; `rift` and `suture` events recorded. Save format 2 gains `sutureRun` and `sink` (older format-2 saves load with zeros).
- Session 2 (physical work after the research absorption): moisture recycling over land with Budyko ET (§3.2); sediment routed down the rivers to deltas, shelves and silting inland seas, with a deep-sea share as the continental-volume sink; erosion graded to the open sea; a 0/0 in hole healing (stage 3d) that gave a few crust particles NaN thickness fixed; diagnostics for exact median and mean height, endorheic share, interior/coast rain, farthest inland point, recycled share and the crust-body supercontinent measure (§3.1a).
- Session 2: camera rebuilt as a quaternion "grab the globe" trackball (§5 Camera). Continents: warped-ellipse cratons, volume-conserving collisions, nonlinear crustal flow, graded erosion base level, ragged rifts, slower arc growth, accretion only near sea level (§3.1). Terrain rebuilt as CDLOD with an exact GPU cell lookup, domain-warped sampling and multiplicative relief (§5.1); occluder and placeholder planet (§5.1b); dynamic resolution (§5.4). Tier render refinement k replaced by a LOD pixel target. Save format 2.
- Session 1 (end): default height exaggeration 18× → 10×; camera altitude fits the viewport; rivers fade in with zoom; water shaded with a flat normal; tap and hold by event timestamps with a one-frame-deferred long press; long press opens the inspector sheet at full height (not a page); sheets rise above the time and nav bars inside a clipping wrapper; hidden panels remember their dock; e2e judging rules for software GL (§9).
- Session 4 (life): §3.6 built in `src/sim/life/`; §3.6a lists every clarification and deviation. These include: a 2.5 Myr inline tick; per-guild diversity brake; background split and extinction; flight gene flow; vacancy-reopened transitions; producer pigment pull; O₂ sink; disaster kill functions; end-of-tick lethal sweep; sapience flagged without peoples. Interim vegetation removed: plant cover and pigment are life's. Save format 3 carries the life state. Life layers (richness, vegetation, food chains, species range and outline), the species browser and record, and natural colour from the producer pigment (§5.5). Alerts: life firsts always alert, mass extinctions share the cooldown.
- Session 4 (review): life can begin again after a total extinction, gentler disasters and background extinction (§3.6a). Life on the map (§3.6b): population hubs, forest canopies, sapient beacons with labels and migration trails, extinction cues. The interface redesigned (§6): labelled icon rail, one drawer plus a pinned panel, full-screen workspaces (species atlas, tree of life, timeline, tech, saves), a floating inspector card, a command palette, hide-controls; the dock model and `layout.ts` are gone. The era-aware clock (§6).
- Session 3 (M3): the layer registry with nine base maps, nineteen overlays, tier caps, presets and legends; worker-built fills, boundary lines, isotherms, plate arrows, volcanoes and earthquake hazard; display-only PET/GDD5; a barotropic ocean-current solver; animated wind and current trails; four flat projections drawn through a per-pixel inverse in a separate map-space mesh with cross-dissolve; flat-map pan, zoom and pick; "this layer" inspector rows; keyboard 1–9, Shift+1–9, M (§5.5).
- Optimisation session (after session 4, before session 5):
  - **Life tick, faster with the same output.** Every result is bit for bit the same, proven by fingerprints from t = 0 and on rich saves. The deterministic exponential takes its power of two from a table (§1.4 unchanged: same algorithm and bits). Allopatric components are found by breadth-first search through shared neighbours (the same partition as the ring-2 union-find). Plant cover, region climate, energy and the sorts do less repeated work.
  - **Life view.** Range centres and glyphs are built faster, with identical output.
  - **Food potential** (§3.7): the K terms, the food-surplus gate and the foundSettlement request builder and re-check, as code ahead of session 5, plus the "Food for people" layer. Nothing in the tick calls it yet.
  - **Terrain** (§5.1): the CDLOD selection fits its node cap by lowering K instead of dropping nodes; close-up detail octaves in natural colour.
