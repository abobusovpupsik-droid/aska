# QA — Phase 5.4.5

**Target version:** `0.0.0.5-6`<br>
**Status:** QA PASS — implementation, code/regression gates, integration smoke, performance gate, final visual captures, `0.0.0.5-6` version bump and post-bump build/smoke pass; push to `origin/main` remains.<br>
**Plan:** [`../../PLAN-5-4-5.md`](../../PLAN-5-4-5.md) · **Research:** [`../../RESEARCH-5-4-5.md`](../../RESEARCH-5-4-5.md)

This report is specific to 5.4.5. Do not move or overwrite historical 5.3/5.4 evidence. New 5.4.5 captures and measurements belong in this directory.

## Step 0 — decisions, baseline and seeded QA coordinates

### Accepted design decisions / budget

- New blocks are append-only `87–93`; reserved Glass `86` remains untouched; all new BlockIds are `<0x80`.
- `TeaLeaf=333`; breaking a TeaBush keeps its ordinary block-item drop and additionally gives deterministic 1–2 TeaLeaf. No cooldown, regrowth, or `0x80` state bit. TeaBush is Asian-only, dry, and must not overlap trees. TeaLeaf stacks to 64.
- Sequoia is rare and taiga-only; Sakura reuses `LeavesSakura=13` and `BarkMaple`. Rainbow water uses the existing shader. Sakura petals have their own pool capped at 192.
- The ID budget is seven new BlockIds, 87–93; no new IDs are assigned beyond this approved range. ID 333 must be checked against both material and equipment IDs.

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

**Step 0 result:** baseline and seed-1 candidate coordinates are recorded. Final seed-1 render evidence, camera positions and runtime witnesses are accepted in attempt 6 below.

## Visual capture acceptance — PASS

Final evidence is [`render-captures-attempt-6/`](render-captures-attempt-6/) with the full [attempt-6 JSON report](render-captures-attempt-6/capture-phase-5-4-5-attempt-6.json). Attempts 1–5 are retained as historical diagnostics; no prior attempt folder was overwritten.

| Attempt | Captured PNGs | Automated PASS | Outcome |
|---:|---:|---:|---|
| 1 | 2 | 1/5 | Partial warmup; not accepted |
| 2 | 18 | 0/18 | Warmup failures; not accepted |
| 3 | 17 | 0/17 | Runner `minimumChunks` reference error; not accepted |
| 4 | 17 | 14/17 | Target columns missing in scenes 06/16; scene 13 was rejected by an incorrect Rainbow-only water gate |
| 5 | 17 | 16/17 | Scene 09 Maple root column did not load before its 80-second timeout; preserved as partial evidence |
| **6** | **17** | **17/17** | **Accepted — PASS** |

Attempt 6 covers the Asian grove/Sakura/Magnolia and TeaBush, taiga Sequoia, Rainbow tree/grass/water, two biome transitions, mountain overlay, temperate Maple, legacy taiga pine, desert, savanna, oasis lake, snowy slope, and three old-biome resource plants. It records the requested seed, camera, HUD, loaded target columns, block/biome witnesses and screenshot SHA-256 for every scene. The 17 hashes and 17 camera XZ pairs are unique; browser errors are zero. The revised transition, oasis-water, lingonberry and mushroom scenes also waited for their requested columns and streaming queue to drain.

| Transition | Regional weight | Max adjacent step | Ground range | Wet samples | Max mountain |
|---|---:|---:|---:|---:|---:|
| Asian, `x=13480..13544`, `z=-8216` | 0.224466 → 0.966074 | 0.130165 | 21–27 | 0 | 0.237097 |
| Rainbow, `x=-12984..-12920`, `z=8328` | 0.181201 → 0.802748 | 0.084443 | 17–22 | 0 | 0.186885 |

Both runtime witnesses are monotonic, remain within the transition-step gate `≤0.16`, and stay below the mountain-overlay cutoff `0.25`.

The accepted generic-water witness is the seed-1 oasis at `(-3155, 3655)`: ground `16`, water level `17`, generated/live block ID `12`, live surface top `18`, Rainbow weight `0`. The attempt-5/6 gate correctly checks water and a live surface without requiring Rainbow weight; the screenshot is [`13-oasis-lake-bank.png`](render-captures-attempt-6/13-oasis-lake-bank.png). Attempt 4's Rainbow-only rejection is retained in its report and was not edited.

The separate Phase 5.4 screenshot prerequisite remains conditional as documented above; 5.4.5 does not retroactively change that status or alter its historical images.

## Implementation / gates

| Gate | Result | Evidence |
|---|---|---|
| Step 1 — climate regions, transitions, height and weather semantics | PASS | `[5.4.5 BIOME]` / `[5.4.5 WEATHER]` plus attempt-6 Asian and Rainbow transition witnesses; both satisfy monotonicity, step and height gates |
| Step 2 — BlockId, registry, atlas, TeaLeaf IDs/items | PASS | `[5.4.5 BLOCKS/ATLAS]` and `[5.4.5 ITEMS]`; first 90 atlas entries unchanged |
| Step 3 — trees, TeaBush harvest, flora geometry lifetime | PASS | `[5.4.5 TREES]`, `[5.4.5 PLANTS]`, browser Flora churn test, and rendered Sakura/Magnolia/TeaBush/Sequoia evidence |
| Step 4 — Rainbow water/foliage/grass tint | PASS | `[5.4.5 TINT]`; attempt-6 Rainbow tree/grass/water scenes; browser reports no shader/runtime errors |
| Step 5 — old-biome flora and distribution | PASS | Generated fixtures plus attempt-6 Maple, desert, savanna, oasis, snow and resource-plant scenes |
| Step 6 — weather, Sakura pool, captures and integration QA | PASS | `[5.4.5 VFX]`; attempt 6 is 17/17, hashes and camera XZ unique, browser errors none |
| Unit/regression tests | PASS | `runPhase545Tests()` overall PASS; Flora geometry lifetime is exercised in browser smoke |
| `npm run build` | PASS at `0.0.0.5-6` | Final post-bump TypeScript and Vite production build; existing large-chunk advisory only |
| `npm run smoke` | PASS at `0.0.0.5-6` | Final post-bump runtime ready; queue 0; 29 chunks; World/Terrain/5.4/5.4.5 tests PASS; browser errors none |
| Performance: seed 1337, radius 6, 25 coordinates, cold/warm | PASS | [`fillchunk-bench-phase-5-4-5.json`](fillchunk-bench-phase-5-4-5.json); accepted uncached warm and cold medians/p95 are under ceilings |
| 5.4.5 screenshot capture | PASS | [`render-captures-attempt-6/`](render-captures-attempt-6/) — 17/17 scenes, all required runtime witnesses passed |
| Version `0.0.0.5-6` | PASS | `package.json`, `package-lock.json`, HUD and menu are updated; final post-bump build and smoke passed |

## Performance gate — PASS

Runner: [`../../../scripts/fillchunk-bench-phase-5-4-5.mjs`](../../../scripts/fillchunk-bench-phase-5-4-5.mjs). Final result: [`fillchunk-bench-phase-5-4-5.json`](fillchunk-bench-phase-5-4-5.json), seed 1337, radius 6, 25 fixed coordinates, cold fill followed by an immediate warm refill on each fresh generator.

| Mode | Baseline median / p95 | +30% ceiling median / p95 | Final median / p95 | Growth vs baseline |
|---|---:|---:|---:|---:|
| Cold | 92.138 / 117.301 ms | 119.780 / 152.491 ms | 59.510 / 121.559 ms | −35.41% / +3.63% |
| Warm, uncached | 36.212 / 49.438 ms | 47.076 / 64.269 ms | 39.040 / 44.273 ms | +7.81% / −10.45% |
| Warm, cache hit (diagnostic only) | — | — | 0.014 / 0.066 ms | Not an acceptance metric |

The acceptance gate uses cold and **uncached warm** fill; the cache-hit result is reported separately and does not substitute for real warm generation. All accepted median and p95 results are below their ceilings. Two pre-cache diagnostic runs missed only the uncached-warm median; the final run includes a bounded one-entry refill cache in `TerrainGenerator`, capped at one private 32 KiB chunk copy per generator. The caller buffer is not retained, and a phase test verifies the refill remains deterministic after callers mutate their output. The first pre-cache diagnostic output is archived at [`fillchunk-bench-phase-5-4-5-run-1.json`](fillchunk-bench-phase-5-4-5-run-1.json); the canonical report above is the final post-change PASS.

All implementation, performance, visual and integration acceptance gates pass. Version `0.0.0.5-6` is applied, and the post-bump build/smoke gates pass.
