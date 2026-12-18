# QA — Phase 5.4.5

**Target version:** `0.0.0.5-7`<br>
**Status:** CLOSED — the user accepted the current-source visual review; all nine scenes, required regressions, performance gate, build, and smoke pass. Version `0.0.0.5-7` is pushed to `origin/main`; closure details and retained evidence are below.<br>
**Plan:** [`../../PLAN-5-4-5.md`](../../PLAN-5-4-5.md) · **Research:** [`../../RESEARCH-5-4-5.md`](../../RESEARCH-5-4-5.md)

This report is specific to 5.4.5. Do not move or overwrite historical 5.3/5.4 evidence. New 5.4.5 captures and measurements belong in this directory.

## User visual re-review — REOPENED; diagnosis before source fixes

The previous “17/17 PASS” was not a visual acceptance. This is the historical pre-remediation diagnosis: its reports remain, while attempt-6 PNGs and other obsolete 5.3/5.4/5.4.5 images were removed during the later user-requested cleanup. At the time of this diagnosis, no source code or version metadata had changed; the final version and closure status are recorded at the end of this report.

| # | Diagnostic finding (pre-fix) |
|---:|---|
| 1 | **Desert plants / shoreline.** `baseBlockAt()` and `baseBlockAtInColumn()` place Cactus, DeadBush and DryGrass at `ground+1` based only on Desert weight; this bypasses `resourcePlantAt()`’s low-ground guard and has no beach/shore exclusion. `resourcePlantAt()` also permits some Savanna plants at `ground=SEA_LEVEL+2` and has no general near-water guard. The water-first branch prevents a plant voxel in the same water-filled column: a seed-1 scan of the two pictured desert windows found 0 cactus columns with `waterLevel >= ground+1`, but 15/190 and 65/543 cacti were within one cell of water (25/190 and 126/543 within two cells), while 71/190 and 132/543 were on the low beach (`ground<=16`). So the old frame shows shoreline/beach placement, not a cactus voxel replacing water; the generator still fails the explicit no-beach rule. Yucca is a Savanna-only tree species, and `treeAtColumn()` rejects columns at `h<=SEA_LEVEL+2` and its own wet column, but not a nearby bank. No Phase 5.4.5 test currently asserts Cactus/DryGrass/DeadBush/Yucca placement exclusions. |
| 2 | **Cactus height.** The direct terrain path places exactly one Cactus at `ground+1`. Later, `stampResourcePlants()` asks for `1 + floor(hash*3)` (1–3 blocks, not 2–4) but only writes into air; the earlier direct terrain pass already filled the anchor, so the loop stops immediately. In the same seed-1 scans, all 190/190 and 543/543 cacti were one block tall. This is a duplicate-generation-path conflict; the phase tests have no cactus-height assertion. |
| 3 | **Rainbow tint / GPU root cause.** This is now confirmed with a real WebGL execution of the generated GLSL, not the earlier JS approximation. The CPU adds `REGION_FIELD_SALT=545045` to the shader hash seed; the GLSL hash then evaluates `sin(p.x*127.1 + p.y*311.7 + seed*74.7)`. At salted seeds around `545146..545348`, the large sine phase loses useful coordinate variation on the GPU: a 128×128 WebGL/SwiftShader evaluation across world coordinates `[-16000,16000]²` returned `askaRegionField=139/255≈0.5451` at every pixel and Rainbow weight `0`; a direct shader sample of `askaHashNoise(...,545146.0)` was likewise constant while the unsalted `seed=1` hash varied. At the actual Rainbow tree `(-12616,534)` and water `(-13620,-1824)`, GPU weight is `0`, while CPU weights are `0.7464` and `1.0`. The generated World, Flora and Water shader paths all consume this shared regional field, so their Rainbow branches are effectively disabled even though Mesher writes tint modes Grass=2 / LogRainbow+LeavesRainbow=3 and all three block definitions are tintable. The earlier alpha-mask suspicion was wrong: opaque Rainbow bark pixels have alpha 255 and surviving leaf pixels pass the cutout mask; this is not the root cause. Time is a second independent defect: World hard-codes `askaRainbowSpectrum(...,0.0)`, `FloraLayer.update()` writes `uTime` but Game never calls it, while `WaterSurface.update()` does advance water `uTime`. Therefore World/Flora would still be static after repairing the weight mask; water has live time but no tint while its weight is zero. The attempt-6 `05-rainbow-water.png` also shows no water surface in-frame despite a water runtime witness, so it cannot serve as visual water evidence. |
| 4 | **Transition gates.** CPU profiles are smooth at the seed-1 captured cross-sections: sampling every 1 X block gives Asian max climate-weight step `0.002083`, regional step `0.016341`, and max adjacent ground delta `2` (range `19–27`); Rainbow gives `0.010136`, `0.010596`, and `3` (range `17–23`). The exact generated `biomeTintGlsl()` also shows CPU/GPU climate-noise disagreement: on the Asian line, maximum WebGL-vs-CPU `temp/moisture` differences are `0.2480/0.0480`; on the Rainbow line they are `0.3665/0.4583` (8-bit readback). Regional weights are likewise wrong: Asian GPU spans `0.122..0.996`, max 1-block step `0.0667` with 3 decreases, versus CPU `0.224..0.966`, step `0.01634` and strictly increasing; Rainbow GPU weight is flat `0`, while CPU rises `0.181..0.803`, step `0.01060`. The old capture samples its transition witness every 8 blocks and only reports ground range. Existing unit seams use 1-block CPU samples but two unrelated coordinates; they gate regional step `<=0.10` and height step `<=5`, not monotonicity, every climate-weight step, shader agreement or rendered tint. `heightForBiome()` tests a separate named profile and is not runtime terrain; `TerrainGenerator.baseHeightFloat()` is the runtime blend. Thus prior gates could pass with smooth CPU geometry while actual GPU climate and regional tint are materially different. |
| 5 | **TeaBush visibility / harvest evidence.** TeaBush is not generated as a tree: its registry role is cutout + crossed-plant, and `buildLeavesArrays()` builds the crossed quads from `y` to `y+1` (one block high, within the requested 1–2 range). The attempt-6 scene only proves block ID 89 exists; it has no pixel/visibility assertion and the frame is dominated by nearby tree canopy and understory, so the shrub is not clearly identifiable. The existing tests exercise the 1–2 deterministic count helper and generic pickup path, but do not assert the exact drop bundle produced by the Game mining branch. |
| 6 | **Beach sand.** In both terrain paths, low non-desert, non-Savanna ground (`h <= SEA_LEVEL+2`) falls through to Gravel; Savanna returns Dirt except for a narrow `waterTop>=h && riverFactor>0.1` Sand branch. At the seed-1 Rainbow shoreline around `(-13620,-1824)`, 31 dry-land columns adjacent to water contain 0 Sand and 29 Gravel (the remaining 2 are Grass). The old desert oasis gets Sand from the desert override, so it did not test new-biome beaches. |

These findings are the baseline diagnosis, not the final implementation state. Remediation, stronger tests, the accepted current-source captures, and the `0.0.0.5-7` build are recorded in the continuation and closure sections below.

## Step 0 — decisions, baseline and seeded QA coordinates

### Accepted design decisions / budget

- Current append-only new BlockIds are `87–97`; reserved Glass `86` remains untouched. Base IDs fit the 15-bit BlockState field (`0x7fff`); berry-ready uses `0x8000` only on berry blocks. Voxel storage is `Uint16Array` while lighting remains byte-based.
- `TeaLeaf=333`; breaking a TeaBush keeps its ordinary block-item drop and additionally gives deterministic 1–2 TeaLeaf. TeaBush has no berry-ready state, cooldown, regrowth, or save-state. It is Asian-only, dry, and must not overlap trees. TeaLeaf stacks to 64.
- Sequoia is rare and taiga-only; Sakura reuses `LeavesSakura=13` and `BarkMaple`. Rainbow water uses the existing shader. Sakura petals have their own pool capped at 192.
- The current assigned expansion is eleven append-only BlockIds, 87–97; 86 remains Glass and no ID is reused. ID 333 must be checked against both material and equipment IDs.

### Immutable performance baseline

Reference: seed `1337`, radius `6`, 25 coordinates; the original cold/warm collection and reproduced reference remain in `docs/qa/phase-5-3/`.

| Mode | Baseline median | Baseline p95 | 5.4.5 ceiling median | 5.4.5 ceiling p95 |
|---|---:|---:|---:|---:|
| Cold | 92.138305 ms | 117.300763 ms | 119.780 ms | 152.491 ms |
| Warm | 36.212213 ms | 49.438062 ms | 47.076 ms | 64.269 ms |

Recorded baseline file SHA-256 (no 5.3 benchmark output was written by this phase):

- `fillchunk-bench.json`: `f1f8663aa639a22e1c85a618b1b5203c30eaabdba9d49227d52752adb9720bdd`
- `fillchunk-baseline-reproduced.json`: `aaec9b9edb4656a58aa6c2d026b4cb7204b0c560878abf9d755d7fd9ba382225`

### Seed-1 candidate coordinates

The reproducible search script is [`../../../scripts/qa-phase-5-4-5-coordinates.ts`](../../../scripts/qa-phase-5-4-5-coordinates.ts). Its latest exit-0 output is stored verbatim in [`coordinates-seed-1.json`](coordinates-seed-1.json). Search grid: biome candidates `-12000..12000`, step `64`; weather candidates `-4000..4000`, step `64`; river search bounded to `-1600..1600`. A second reproducible search, [`../../../scripts/qa-phase-5-4-5-feature-coordinates.ts`](../../../scripts/qa-phase-5-4-5-feature-coordinates.ts), stores species/plant/water/dry-boundary viewpoints in [`seed-1-feature-coordinates.json`](seed-1-feature-coordinates.json). These files remain the deterministic search record; the final render-confirmed views and camera positions are recorded in [attempt 6](render-captures-attempt-6/capture-phase-5-4-5-attempt-6.json).

| QA scene | Seed | X | Z | Candidate notes |
|---|---:|---:|---:|---|
| Asian core | 1 | -12000 | -9760 | Asian weight 1; temperate climate weight 1; ground 16; dry |
| Rainbow core | 1 | -12000 | 416 | Rainbow weight 1; taiga climate weight 1; ground 19 |
| Asian transition (dry-land view) | 1 | 3040 | -5216 | Asian weight 0.499946; ground 17; water -1 |
| Rainbow transition (dry-land view) | 1 | -11872 | 1632 | Rainbow weight 0.499978; ground 18; water -1 |
| Mountain overlay (dry view) | 1 | -15000 | -13156 | Mountain weight 1; ground 46; water -1 |
| Old temperate | 1 | -12000 | -10144 | Temperate weight 1; no regional tint |
| Old taiga | 1 | -12000 | -10784 | Taiga weight 1; no regional tint |
| Old desert | 1 | -12000 | -7712 | Desert weight 1; no regional tint |
| Old savanna | 1 | -8672 | -7584 | Savanna weight 0.826363 |
| River/water | 1 | 1448 | -1600 | ground 21, water 22; `blockAtWithTrees` returns Water |
| Rain | 1 | -3680 | -4000 | time 2934; temperate; precipitation 0.288085 |
| Snow | 1 | -4000 | -4000 | time 54; taiga; temperature 0; precipitation 0.748949; mountain weight 1 |

| Generated feature | Seed | X | Z | Candidate validation |
|---|---:|---:|---:|---|
| Sakura | 1 | -12988 | -10220 | Asian weight 0.842831; generated `LeavesSakura=13` / `BarkMaple` |
| Magnolia | 1 | -12968 | -10210 | Asian weight 0.848072; generated IDs 88/87 |
| TeaBush | 1 | -13495 | -10477 | Asian weight 0.641511; ground 26 / water -1; tree-aware block is `TeaBush=89` |
| Wet Asian negative control | 1 | -13442 | -8771 | Asian weight 1; water level equals ground (16); block above ground is Air, not TeaBush |
| Sequoia | 1 | -12916 | -10312 | Primary taiga; placed in `forEachTree`; trunk block 90; regional weights zero |
| Rainbow tree | 1 | -12616 | 534 | Rainbow weight 0.746416; placed in `forEachTree`; trunk block 92, leaf block 93 |
| Rainbow water | 1 | -13620 | -1824 | Rainbow weight 1; ground 15, water 16; Water block 12 |
| Temperate resource plant | 1 | -12900 | -10541 | Generated sea-buckthorn berry, block 44 |
| Taiga berry | 1 | -13102 | -11032 | Generated lingonberry, block 42 |
| Taiga mushroom | 1 | -13101 | -11493 | Generated brown mushroom, block 51 |
| Desert cactus | 1 | -13598 | -8375 | Desert weight 0.826; generated cactus, block 79 |
| Desert dry grass | 1 | -13363 | -8000 | Generated dry grass, block 80 |
| Desert dead bush | 1 | -13597 | -8540 | Generated dead bush, block 81 |
| Savanna dry grass | 1 | -10055 | -7337 | Savanna weight 0.667; generated dry grass, block 80 |
| Reed | 1 | -1553 | -4333 | Generated Reed block 52 in a water-adjacent cell |

Every listed point/time is distinct. Use these only as initial seed-1 viewpoints; if a required species/resource is not visible at the center, document a nearby **unique** coordinate and prove it via capture metadata rather than silently reusing a point.

### Phase 5.4 screenshot prerequisite status

The two allowed 5.4 capture attempts have already been consumed and must not be repeated. Historical evidence remains exclusively under [`../phase-5-4/`](../phase-5-4/): attempt 1 created `0/6` PNGs; attempt 2 created six unique PNGs and passed `5/6` scenes, with ResinTorch light comparison failing because the central column was not ready and the frame was too dark. The 5.4 report remains conditionally accepted, not fully visually confirmed. This phase does not edit those images or initiate a third attempt; the status is carried forward as a prerequisite note.

**Step 0 result:** baseline and seed-1 candidate coordinates are recorded. Attempt-6 render evidence, camera positions and runtime witnesses are retained below as historical data only; the visual review did not accept them.

## Historical visual capture run — attempt 6 rejected

Final evidence is [`render-captures-attempt-6/`](render-captures-attempt-6/) with the full [attempt-6 JSON report](render-captures-attempt-6/capture-phase-5-4-5-attempt-6.json). Attempts 1–5 are retained as historical diagnostics; no prior attempt folder was overwritten.

| Attempt | Captured PNGs | Automated PASS | Outcome |
|---:|---:|---:|---|
| 1 | 2 | 1/5 | Partial warmup; not accepted |
| 2 | 18 | 0/18 | Warmup failures; not accepted |
| 3 | 17 | 0/17 | Runner `minimumChunks` reference error; not accepted |
| 4 | 17 | 14/17 | Target columns missing in scenes 06/16; scene 13 was rejected by an incorrect Rainbow-only water gate |
| 5 | 17 | 16/17 | Scene 09 Maple root column did not load before its 80-second timeout; preserved as partial evidence |
| **6** | **17** | **17/17 automated gates** | **NOT ACCEPTED — visual review found defects; re-opened** |

Attempt 6 attempted to cover the Asian grove/Sakura/Magnolia and TeaBush, taiga Sequoia, Rainbow tree/grass/water, two biome transitions, mountain overlay, temperate Maple, legacy taiga pine, desert, savanna, oasis lake, snowy slope, and three old-biome resource plants. It records the requested seed, camera, HUD, loaded target columns, block/biome witnesses and screenshot SHA-256 for every scene. The 17 hashes and 17 camera XZ pairs are unique; browser errors are zero. These are historical automation facts, not evidence of visual acceptance: the TeaBush is not identifiable, the Rainbow tint is visibly absent, and `05-rainbow-water.png` has no visible water surface. Some scenes waited for their requested columns and streaming queue to drain; this still did not prove their required visual content.

| Transition | Regional weight | Max adjacent step | Ground range | Wet samples | Max mountain |
|---|---:|---:|---:|---:|---:|
| Asian, `x=13480..13544`, `z=-8216` | 0.224466 → 0.966074 | 0.130165 | 21–27 | 0 | 0.237097 |
| Rainbow, `x=-12984..-12920`, `z=8328` | 0.181201 → 0.802748 | 0.084443 | 17–22 | 0 | 0.186885 |

Those are historical CPU-side witnesses at 8-block sample intervals. They do not represent the shader weights; the WebGL diagnostic above finds the Rainbow shader weight flat zero and an Asian shader profile that diverges from the CPU. No phase transition is accepted until the CPU and actual shader cross-sections are retested at 1-block steps with monotonicity and visual tint gates.

A historical generic-water witness is the seed-1 oasis at `(-3155, 3655)`: ground `16`, water level `17`, generated/live block ID `12`, live surface top `18`, Rainbow weight `0`. The attempt-5/6 runtime gate checks water and a live surface without requiring Rainbow weight; its desert-oasis screenshot is [`13-oasis-lake-bank.png`](render-captures-attempt-6/13-oasis-lake-bank.png). It does not test a new-biome beach, which is why the Rainbow shoreline has zero Sand. Attempt 4's Rainbow-only rejection is retained in its report and was not edited.

The separate Phase 5.4 screenshot prerequisite remains conditional as documented above; 5.4.5 does not retroactively change that status or alter its historical images.

## Historical pre-re-review gates — NOT final acceptance

The rows below archive results recorded before the user’s visual re-review. Those checks do not override the REOPENED status, and the newly discovered gaps made the old implementation/test/capture results incomplete. At the time this snapshot was written, source fixes and retesting were still pending; follow-up evidence is recorded in the dated continuation QA note below.

| Gate | Historical result | Re-review status / evidence |
|---|---|---|
| Step 1 — climate regions, transitions, height and weather semantics | Prior CPU-side PASS | Incomplete: GPU regional field diverges; no monotonic shader-weight or 1-block color gate. |
| Step 2 — BlockId, registry, atlas, TeaLeaf IDs/items | Prior PASS | IDs `87–93`, reserved `86`, and `TeaLeaf=333` remain unchanged; re-run regressions after fixes. |
| Step 3 — trees, TeaBush harvest, flora geometry lifetime | Prior PASS | Incomplete: TeaBush frame is not visually identifiable and exact Game mining drop is not asserted. |
| Step 4 — Rainbow water/foliage/grass tint | Prior PASS | **Fails visual re-review:** GPU regional weight is 0; frame shows untinted grass/tree and water screenshot has no water in-frame. |
| Step 5 — old-biome flora and distribution | Prior PASS | Incomplete: no desert-plant beach/wet test and no non-desert waterline Sand test. |
| Step 6 — weather, Sakura pool, captures and integration QA | Prior PASS | Capture attempt 6 is 17/17 automation only; visually rejected, and cannot be overwritten. |
| `runPhase545Tests()` | Prior overall PASS | Tests missed the reproduced defects; test strengthening is pending. |
| `npm run build` | Prior PASS at `0.0.0.5-6` | Pre-fix only; rerun after implementation and version update. |
| `npm run smoke` | Prior PASS at `0.0.0.5-6` | Pre-fix only; rerun after implementation and version update. |
| Performance: seed 1337, radius 6, 25 coordinates, cold/warm | Prior PASS | Historical data below; rerun if terrain hot path changes or the final gate requires it. |
| Capture attempt 6 | 17/17 automated scene gates | **NOT ACCEPTED** as visual evidence; keep immutable. |
| Version (historical pre-close gate) | `0.0.0.5-6` | Held during re-review; release bump to `0.0.0.5-7` after all fixes, tests, captures, build and smoke pass. |

## Historical performance measurement — PASS before re-review only

Runner: [`../../../scripts/fillchunk-bench-phase-5-4-5.mjs`](../../../scripts/fillchunk-bench-phase-5-4-5.mjs). Archived result: [`fillchunk-bench-phase-5-4-5.json`](fillchunk-bench-phase-5-4-5.json), seed 1337, radius 6, 25 fixed coordinates, cold fill followed by an immediate warm refill on each fresh generator.

| Mode | Baseline median / p95 | +30% ceiling median / p95 | Historical median / p95 | Growth vs baseline |
|---|---:|---:|---:|---:|
| Cold | 92.138 / 117.301 ms | 119.780 / 152.491 ms | 59.510 / 121.559 ms | −35.41% / +3.63% |
| Warm, uncached | 36.212 / 49.438 ms | 47.076 / 64.269 ms | 39.040 / 44.273 ms | +7.81% / −10.45% |
| Warm, cache hit (diagnostic only) | — | — | 0.014 / 0.066 ms | Not an acceptance metric |

These pre-review figures passed the old cold/uncached-warm budget. The cache-hit result is diagnostic only. The historical implementation includes a bounded one-entry refill cache in `TerrainGenerator`, capped at one private 32 KiB copy per generator; an old phase test verified mutation-safe deterministic refill. This is retained context, not a current release sign-off.

**Historical status at the end of the initial re-review was OPEN / REOPENED.** The user's later visual acceptance, `0.0.0.5-7` closeout, and push are recorded in the final section below.

## Continuation verification — BlockState migration and empty gameplay start (2026-12-07)

The current acceptance scope supersedes the original seven-bit BlockState assumptions: IDs remain append-only through `97` (Glass `86` untouched), voxel storage is `Uint16Array`, the base ID mask is `0x7fff`, berry-ready is `0x8000`, ASKA2/v2 writes 16-bit states, and ASKA1/v1 legacy saves migrate from byte states. Fresh games have no free wooden tools; hand-gathered wood can be crafted into four planks and then a workbench. H opens/closes Russian controls/progression help. `?shot=stock` remains a separate debug fixture.

| Check | Result |
|---|---|
| `npm run build` | **PASS**; Vite retains the known >500 kB main-chunk advisory. |
| `node --import tsx scripts/block-state-test.mjs` | **315 assertions PASS**, 92 registered BlockIds fit the 15-bit field. |
| `node --import tsx scripts/save-code-migration-test.mjs` | **PASS** for ASKA1 byte-state migration, invalid ready-bit rejection, and ASKA2 Uint16 round-trip. |
| `node --import tsx scripts/ore-test.mjs` | **516 PASS**. |
| `node --import tsx scripts/plants-test.mjs` | **1,631 PASS**; 347 natural plants and 9 water-edge reeds. |
| `runPhase545Tests()` | **OVERALL PASS**, including empty inventory / log→planks→workbench; Canvas-only Flora lifetime is skipped in Node. |
| `node --import tsx scripts/workbench-test.ts` | **24 PASS, 0 FAIL**. |
| `node --import tsx scripts/phase-5-3-test.mjs` | **10 PASS** after updating stale seven-bit and pre-shoreline/world-space-snowline assertions. |
| `npm run smoke` | **PASS**: runtime ready, 30 chunks / queue 0, built-in World/Terrain/5.4/5.4.5 suites PASS, no browser errors; empty inventory and H tutorial behavior PASS. |
| Fresh-start help-panel visual | **PASS** per [`attempt-2 report`](gameplay-start-visual-qa-2026-12-07-attempt-2/report.json); 1280×800, empty inventory, complete Russian tutorial visible, H closes it, zero browser errors. The screenshot was pruned in the requested image cleanup; its SHA-256 record is `6047d0d36d7c1ac9775db7d9ff9a10f526724e7211ed97e963acc1f84ca6b992`. |

The Phase 5.4.5 status remains **OPEN / REOPENED** pending user review/authorization; technical visual evidence and the latest validation results are recorded below. Historical capture attempts were not overwritten or deleted.

## Latest continuation — current-source visual re-review and validation

Fresh evidence is in [`visual-acceptance-current-2026-12-07/`](visual-acceptance-current-2026-12-07/), with the [merged final report](visual-acceptance-current-2026-12-07/capture-phase-5-4-5-final.json). The report records `scope: full-acceptance`, `overall: PASS`, all **9/9 scene keys PASS**, 11 unique image hashes (nine scene captures plus two Rainbow spectrum frames), nine unique camera XZ pairs, zero browser errors, and a passing TeaLeaf drop witness. The final report was assembled transparently across five bounded capture invocations with the runner's tested `QA_MERGE_REPORT=1` path; `mergedRuns` records the four prior invocations and `runRequestedScenes` records the final recapture. The two initial streaming misses for the pond and Asian transition were corrected by moving each camera into the target chunk and recapturing; their final warmup/target-column checks pass. This is a complete nine-scene evidence set, not a single-process invocation.

The visual review covered all nine final PNGs. The TeaBush is now visible as a compact, dark-green crossed shrub with pale tea-bud pixels in the center foreground at `(-13049,25,-9680)`; the nearby Iris/Fern witnesses and live block ID 89 also pass. The current TeaBush camera is `(-13049,28,-9685)`, yaw `-π`, pitch `-0.69`, FOV 50. The Rainbow pond frame now shows the pond surface and surrounding Sand banks; the Asian/Sakura/Magnolia, Rainbow tree/foliage, transition, river, slope, and mountain frames were also reviewed. The Rainbow spectrum clocks are 0 and 8 seconds; mean normalized RGB delta is `0.09374`, with `0.85962` of ROI pixels changing by at least 8 RGB levels.

### Latest regression and release checks

- `node --check scripts/qa-phase-5-4-5-visual-final.mjs` — **PASS** after the final TeaBush, pond, and transition pose/warm-anchor edits.
- `npm run build` — **PASS** at `0.0.0.5-6`; the known Vite main-chunk advisory (>500 kB) remains.
- `node --import tsx scripts/block-state-test.mjs` — **315 PASS**; 92 registered BlockIds fit the 15-bit field.
- `node --import tsx scripts/save-code-migration-test.mjs` — **PASS** for ASKA1 byte-state migration and ASKA2 Uint16 round-trip.
- Ore — **516 PASS**; plants — **1,635 PASS** (348 natural plants and 10 water-edge reeds); workbench — **24 PASS**; Phase 5.3 regression — **10 PASS**.
- `npm run smoke` — **PASS**: runtime ready, 30 chunks / queue 0, built-in World/Terrain/5.4/5.4.5 suites PASS, zero browser errors, empty starting inventory, and H help/crafting progression PASS. This exercises the Canvas-dependent Flora lifetime check in-browser.
- `git diff --check` — **PASS** after the evidence and QA-note updates.
- The previously recorded fresh-start visual remains valid; no fresh-start script or game-source changes were made in this continuation. The Phase 5.4.5 performance benchmark remains the previously passing attempt 20; this continuation changed only capture poses/warm points and QA documentation, not the terrain hot path.

At the time of this continuation the version was `0.0.0.5-6` and phase closure was pending user sign-off. The later accepted closeout is recorded next.

## Closure — accepted and pushed

**Status: CLOSED.** The user accepted the visual re-review (nine scenes, TeaBush readable, TeaLeaf witness PASS). The final evidence set is [`visual-acceptance-current-2026-12-07/`](visual-acceptance-current-2026-12-07/) with [the full report](visual-acceptance-current-2026-12-07/capture-phase-5-4-5-final.json): 9/9 scene keys PASS, 11 unique image hashes, nine unique camera XZ coordinates, zero browser errors, and passing TeaLeaf bundle witness. The accepted TeaBush is at `(-13049,25,-9680)` (ID 89); the final screenshot is [`04-asian-cutout-flora-tea-bush.png`](visual-acceptance-current-2026-12-07/04-asian-cutout-flora-tea-bush.png).

### Final validation at `0.0.0.5-7`

- Version synchronized in `package.json`, `package-lock.json`, HTML HUD, and menu.
- `npm run build` — **PASS**; the known >500 kB Vite chunk advisory remains.
- `npm run smoke` — **PASS**: 30 chunks / queue 0; World, Terrain, 5.4, and 5.4.5 suites PASS; no browser errors; empty inventory and H tutorial/crafting progression PASS.
- Regression totals: BlockState 315; ASKA1→Uint16 / ASKA2 round-trip PASS; ore 516; plants 1,635 (348 natural, 10 water-edge reeds); workbench 24; Phase 5.3 regression 10. Canvas-dependent Flora lifetime ran in browser smoke.
- Performance gate: benchmark attempt 20 remains PASS. Cold median/p95 `91.119/144.200 ms`; uncached-warm `10.817/19.120 ms`; all are under the +30% ceilings (`119.780/152.491 ms` cold; `47.076/64.269 ms` warm). See [benchmark report](fillchunk-bench-river-continuity-attempt-20.json). The closeout did not change the terrain hot path.
- `git diff --check` — **PASS**.

### Image cleanup and release state

The final sweep removed 39 remaining obsolete image/video files from the requested Phase 5.3, 5.4, and 5.4.5 attempt folders; `screenshots/` is empty. The accepted `visual-acceptance-current-2026-12-07/` set is preserved. Historical JSON/Markdown reports remain; the old fresh-start PNG was removed as requested, with its JSON report retained. Phase 5.2 screenshots were left untouched because that archive was outside the named cleanup scope. Temporary capture outputs and the inventory manifest are covered by `.gitignore`; future `docs/qa/phase-5-4-6/` evidence is allowed.

Version `0.0.0.5-7` was committed and pushed to `origin/main`. No 5.4.6 game code has been started; the next deliverables are research and plan documents, followed by user approval before implementation.
