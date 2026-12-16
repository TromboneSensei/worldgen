# Optimisation session: what changed, exactly

Commits on top of `7468721` (end of session 4): `f0d0ba4`, `f1e6543`, `a066d17`, `9d7c6f8`, `9b4d3ec`. 29 files, +1,362 / −191 lines. Deployed on `main` (Actions run 49710150396, success). Numbers below were measured in the sandbox (4 cores, software GL). Nothing was measured on a real device.

**The rule for every simulation change: bit-identical output.** Fingerprints (`src/sim/fingerprint.ts`) from fresh runs from t = 0, old code against new code, every 250 Myr, matched for LIFE0001 XS realistic to 3.5 Gyr (3,500 Myr: `88d7a089e8399468`) and MAGIC007 XS fantasy to 3.0 Gyr (`96fad7f6f6519b5e`). Benchmark-save fingerprints match too: XS 2.5 Gyr `4614476743931def`, S 2 Gyr `b5bd5990a7015def`, XS 1.5 Gyr `dce1c062d145431e`. No `Math.random`, no clock reads in `src/sim/**` (the phase probe is a nullable hook; the clock lives in the script that sets it).

## Part A: life tick (XS 2.5 Gyr: 25.9 → 13.3 ms; XS 1.5 Gyr: 18.6–20.2 → 13.8 ms; S 2 Gyr: 59.5 → 40.8 ms)

| File | Change | Why it is the same result |
|---|---|---|
| `src/sim/dmath.ts` | `dexp` takes its power of two from a `Float64Array(2046)` table (`POW2`, k = −1022..1023) instead of calling `scalbn` for each result. | The table holds exactly the values `pow2(k)` returned; subnormal or out-of-range k still uses `scalbn`. |
| `src/sim/life/life.ts` | Exports `lifeProbe: { mark }`, called between phases (regionClimate, ctx+sort, disasters+climateCheck, allocateEnergy, populations, adapt, disperse, sort, allopatric, ecological, transitions+extinction, lethalSweep, totals+events, plantCover). `plantCoverAndPigment` computes each species' mass and RGB lazily once (`mass[s] === 0`) with a per-species `rgbS` lookup, instead of `hsvToRgb` per cell. | Same arithmetic, hoisted out of the per-cell loop. |
| `src/sim/life/evolution.ts` | `allopatric`: new `gapComponents(...)` labels a range's pieces by BFS over occupied neighbours plus a one-time expansion of each empty neighbour (hub stamped by species id), replacing the ring-2 union-find. Air species keep union-find + `flightGeneFlow`. `ecological`: the `visit` closure is inlined and `pSame` uses `POOL_OF`. | Same partition of the range into components, so the same speciation decisions in the same order. Verified by fingerprints. |
| `src/sim/life/ecology.ts` | `fitEnough` uses the constant `LOG_DISPERSE_1 = dlog(1/DISPERSE_F)` when `magic === 0`. `disperse` collects candidates in an `Int32Array` and sorts `subarray(0, nc)`. `allocateEnergy` does three straight passes over the (species, region)-sorted entries instead of building a region index; the share closure is inlined; `kle` is computed only for living species. `updatePopulations` skips dead species. | Each pool still sums its region's entries in entry order, so floating-point sums are identical. |
| `src/sim/life/regions.ts` | `latFactors(g)` cached in a `WeakMap` (absLat and `mix = 1 + 0.5·smoothstep(35, 55, absLat)`). Marine nutrient inlined with a coastal-loop `break`. Land cell computes Miami temperature NPP `ft` once and reuses it for the river and land terms (`fp = 3000·(1 − dexp(−0.000664·P))`, `nL += a·min(ft, fp)`). | Same formula, evaluated once. |
| `src/sim/life/state.ts` | `sortEntries` scans for a sorted prefix; a short unsorted tail (`(n−p)·8 <= n`) is comparator-sorted and merged (prefix first on ties), otherwise two counting passes. Output arrays are double-buffered through a `WeakMap<LifeState, spare>`. `regionIndex` removed (unused). | Stable, same order as before. |
| `scripts/lifebench.ts` (new) | `make <size> <seed> <year> <out.wgs>` builds a saved world; `run <save> <ticks> [repeats]` prints per-phase median ms, the life tick, the whole tick and the fingerprint. | Benchmark harness, not shipped code. |

Target of ≤ 5 ms was **not reached**. The remainder is spread over per-entry and per-cell work with inherent `dexp` calls (the lethal-climate check needs one per entry; every species' optimum adapts each tick). Rejected after measuring: skipping allopatric labelling for unchanged ranges (only 10 of 79 single ranges were unchanged supersets per tick), a per-cell climate cache keyed on array identity (~0.2 ms for a staleness risk), a scratch-buffer pool (no measurable gain, removed).

Per-phase after (XS 2.5 Gyr, ms): regionClimate 1.5, disasters+climateCheck 1.9, energy 1.1, disperse ~2.0, allopatric ~1.9, plantCover ~1.5, ecological ~1.0, sort ~0.6.

## Part A: display path for life (worker, same output element for element)

| File | Change | Result |
|---|---|---|
| `src/worker/lifeview.ts` | `rangeCentre`: one pass finds the densest region, then an insertion-select of the 5 best nearby ones. `lifeMarks`: per-species group, weight and mass cached; hub colours cached in a `Map`; glyphs written into doubling `Float32Array`s through `put(c, j, k, sz, r, g, b, a, spread)`, returned as `.slice(0, m·…)`. | Beacon watch XS 1.85 → 0.55 ms, S 9.2 → 1.9; `lifeMarks` XS 4.2 → 1.9, S 11.9 → 7.3; layer build XS 4.0 → 2.0, S 11.4 → 5.7; `rangeCentre` for all species 59 → 13.5 ms (XS). |
| `scripts/viewbench.ts` (new) | Times `buildFrame`, `LifeWatch` (fresh and same tick), `lifeMarks` and the layer build per tick. | Harness. |

`buildFrame` (3 ms XS, 7 ms S, ~1.3 ms of it the fingerprint) was left alone.

## Part B: graphics

| File | Change |
|---|---|
| `src/render/cdlod.ts` | New `MIN_K = 4.5` export, `kUsed`, a private `kScale`, and `selectFitted(camLocal, bodyToWorld, viewProj, p)`. If a view needs more than `MAX_NODES` (6,000) patches, the split factor `k` is multiplied by 0.8 until the selection fits (never below `MIN_K`); it creeps back up by ×1.05 per frame while the node count is under 70 % of the cap. **Bug fixed:** before, selection stopped at the cap, so whole faces went missing and the grey occluder showed through as hard-edged wedges in low, tilted views (alt 0.02, tilt 1.1: 6,000 patches truncated → 3,926 fitted, nothing missing). |
| `src/render/globe.ts` | `selectLod` calls `selectFitted`; `uLodK` is set from `lod.kUsed` so the geomorph matches the nodes actually chosen; uses `MIN_K`. |
| `src/render/shaders.ts` (`TERRAIN_FS`) | Close-up detail: up to 6 extra `noised` octaves from ~1,100 cycles/radius (×2.13, amplitude ×0.55), each faded in by screen footprint (`fwidth(dir)`) and out before it shimmers; skipped when `uDetail == 0` (phone-low), on the flat map, and in data modes. Feeds `naturalLand` (patchy cover), a brightness grain on vegetated land, and small normal perturbation. |
| `tests/unit/cdlod.test.ts` | New test: a low view toward the horizon truncates with plain `select`, fits with `selectFitted`, holds its factor between frames, and returns to the full factor when the view eases. |

Judged by screenshots plus `render()` time on software GL (`docs/screenshots/opt/terrain-{low,close}-{before,after}.png`): close 20.9 → 17.3 ms, low 10.4 → 9.1 ms (within noise). No device frame rate is claimed. No tier minimum was raised.

## Part C: Session 5 foundation (working code with tests)

| File | What |
|---|---|
| `src/sim/peoples/food.ts` (new, pure, dmath) | `ROUTE = {farm:1, herd:2, fish:4}`, `ROUTE_TECH`, `REACH_KM = 300`, `MIN_CROPS = 2`. Roles: `isCrop` (plant, land, domest ≥ 0.45, logM −2..2.5), `isHerd` (animal, land, herbivore/omnivore, domest ≥ 0.5, social ≥ 0.45, logM 0.5..3.3), `isCatch` (marine/fresh animal, logM −1.5..2.5, not apex), `isGame`. `forageK`, `fertility`, `foodPotential(w)` (per land cell: `forage`, `farm`, `herd`, `fish`, `routes`, `crops`, `herds`, `catches`), `usableRoutes`, `surplusAllowsSettlement`, `carryingCapacity`, `bestPotential`. Farming needs ≥ 2 crop species within 300 km; herding a herdable animal in region; fishing a coast, river or lakeshore with a catchable species. |
| `src/sim/peoples/settle.ts` (new) | `surplusTechs`, `buildFoundSettlement(...)` (a decision whose options are only gate-passing cells, default "Not yet", or `null` if none qualify), `SettlementGateError`, `assertSettlementAllowed`. The gate is unchanged in meaning: farming, herding or fishing (plus the route's tech); foraging alone never founds a settlement. |
| `src/worker/foodview.ts` (new), `frame.ts`, `protocol.ts` | `foodOf(w)` cached per `geoTicks`, `cellFood(w, c)`; `CellInfo.food: CellFood | null`. |
| `src/worker/lifeinfo.ts` | `domesticFlags` now uses the shared `isCrop/isHerd/isCatch`. |
| `src/render/palette.ts`, `layers.ts`, `src/worker/layerdata.ts`, `src/app/layerinfo.ts` | "Food for people" overlay (Life group, log ramp 0.01–60 people/km²) and inspector rows (`foodRows`). |
| `tests/unit/food.test.ts` (new, 11), `layerinfo.test.ts`, `tests/e2e/life.mjs` | Roles, potentials on a living XS world at 400 Myr, the gate, the broker, a food row; the e2e checks the overlay draws and a green cell's inspector shows the food rows. |

Measured: XS 1.5 Gyr has foraging only (no crops yet); XS 2.5 Gyr has 16 crop species with farming possible on 1,789 of 2,600 land cells (median 57 people/km²); S 2 Gyr has farming on 1,236 cells and fishing on 1,014, no herd animals evolved. Cost 18–60 ms in the worker, cached per tick.

**Deliberately not added:** the `pop` field, settlement events and save format v4 (DESIGN §3.7: fingerprint item 4). They arrive in session 5 together with the code that produces them. Entity IDs are per-kind serials (DESIGN §2.6), so no ID ranges are needed. The kill criterion "no city before a food surplus" is enforced by `assertSettlementAllowed`, but nothing in the tick calls it yet.

## Tests after the session
Typecheck clean. `npm test`: 34 files (+1 skipped), 249 pass, 75 s (was ~125 s). `npm run test:long`: 17 pass, 352 s (was 523 s). `MILESTONE=m4 npm run e2e`: 195 pass, 0 fail.

## Correction
`docs/FEATURES.md` says ~35–440 living species at a time and thousands ever (2,500–5,700 by 2.7–4 Gyr). It is not "thousands of species" at once.

## Remaining debt
Life tick ~13 ms at XS (target 5). `buildFrame` and the inline climate solve (~30 ms of the XS whole tick without helper workers) untouched. Food potential is 18–60 ms per call (cached per tick); session 5 would need an incremental version if the peoples tick calls it every step. No device numbers.

---

# Prompt to give Grok

> You are reviewing the `trombonesensei/worldgen` repository (branch `main`, commit `9b4d3ec`). Read `docs/OPTIMISATION_HANDOFF.md` first: it lists every change made in the optimisation session. Then read `PROGRESS.md` (the "Optimisation session" section and "Next"), `DESIGN.md` (§3.6, §3.7, §3.8, §5.1, §9, and the change log), `docs/FEATURES.md`, and the files the handoff names. Read the code, not just the summaries.
>
> **1. Analysis of the progress just made.** Audit these claims against the code and say plainly which hold up and which don't:
> - Every simulation change is bit-identical (`dmath.ts`, `life/{life,evolution,ecology,regions,state}.ts`). Look for any change that could alter floating-point summation order, tie-breaking, iteration order or stream consumption. Check `gapComponents` against the old ring-2 union-find, `sortEntries` stability, and the three-pass `allocateEnergy`. Check no clock, `Math.random` or engine-dependent math entered `src/sim/**`.
> - The life tick went 25.9 → 13.3 ms (XS, 2.5 Gyr), and the 5 ms target was missed. Is the explanation in PROGRESS right? Name the best remaining optimisation and its determinism risk.
> - The CDLOD fix (`selectFitted`) is correct: no cracks from changing `k` between frames, correct geomorph with `kUsed`, no flicker, correct on the flat map and phone tiers.
> - The close-up shader detail is cheap on a real GPU (octave loop, `fwidth`) and does not shimmer. Flag any risk for the Pixel 9a (33 ms) and Chromebook (53 fps floor).
> - Part C (`sim/peoples/food.ts`, `settle.ts`) matches DESIGN §3.7 and the rule that no city appears before a food surplus. Are the thresholds (300 km reach, 2 crops, domestication cut-offs) sensible? Is the code useful to session 5 or speculative?
> - What did I miss or get wrong? Which of your own earlier recommendations did I decline (the `pop` field, event stubs, ID ranges), and was that reasonable?
>
> **2. How to start the next milestone (session 5: peoples and languages, Opus high).** Give a concrete plan, ordered, with a "done when" list for each step and the kill criteria kept in view. Cover:
> - the order of work, and what to build first so determinism stays testable at each step (peoples tick cadence, RNG streams, what goes into the fingerprint, save format v4);
> - how `pop` should be stored and grown (the use of `carryingCapacity`), and how the first settlement is gated and decided through `buildFoundSettlement`;
> - how a sapient species becomes a people (the `sapience` event and `sp.sapient`), migration, splitting and the event log;
> - languages (§3.8): data model, drift, naming species from each people's language, and how to keep it deterministic;
> - UI and layers needed (peoples layer, borders, settlements, city lights, a people's record beside the species record) and how they plug into `render/layers.ts` and `worker/layerdata.ts`;
> - tests to write first, performance budget (tick, display path, frame), and the time speeds the era clock needs;
> - risks, and what to cut if the session runs long.
> End with the exact prompt I should paste to start session 5.
