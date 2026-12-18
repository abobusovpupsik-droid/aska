# Phase 5.4.5 continuation QA — 2026-12-07

**Version remains:** `0.0.0.5-6`<br>
**Phase remains:** OPEN / IN PROGRESS<br>
**Commit/push:** none

## Fresh visual evidence

Evidence is preserved in two new folders; the existing attempt-18 folder was not touched.

- **Attempt 19 — full 10-scene refresh, partial:** [`capture report`](render-captures-attempt-19/capture-phase-5-4-5-attempt-19.json) and [`runner`](../../../scripts/qa-phase-5-4-5-render-captures-attempt-19.mjs). Six of ten named scenes passed. It captured all ten scene PNGs plus both Rainbow spectrum frames (12 unique SHA-256 hashes). Its four failed gates were `rainbow-water`, `desert-drygrass`, `rainbow-beach-sand`, and `elevated-stone-ridge`: three were affected by incomplete target streaming; the beach Sand witness was placed at Y=21 although its actual surface is Y=20; the ridge's old Stone coordinates/heights no longer matched the current terrain source. The report has no console/page error entries; its four `browserErrors` strings are the scene acceptance-gate failures.
- **Attempt 20 — focused re-capture of those four scenes:** [`capture report`](render-captures-attempt-20/capture-phase-5-4-5-attempt-20.json) and [`runner`](../../../scripts/qa-phase-5-4-5-render-captures-attempt-20.mjs). Fresh page loads and current-source witnesses produced **4/4 PASS**, four unique PNG hashes, and zero reported errors. Every target column and live block witness was loaded/verified. The beach check now tests Sand ID 4 at `(-331,20,-15924)`; the ridge uses current Stone ID 3 witnesses at `(-15128,-13328)`, `(-15100,-13318)`, `(-15084,-13326)`, and `(-15109,-13307)` with ground heights 41, 45, 45, and 38.

Together these runs now provide passing capture evidence for all ten named scene keys (six in attempt 19; four re-captured in attempt 20), but **not in one atomic full-suite run**. The four attempt-20 scenes met the per-scene target-loading gates; streaming queues were not drained, and queue counts at capture were 8, 8, 24, and 19 respectively. Attempt 20 deliberately used a one-chunk minimum with explicit center/target-column and live-witness checks rather than treating queue drain as a prerequisite.

The captured images were opened and visually inspected: Rainbow water and shoreline are in frame; DryGrass is visible on Sand; the updated ridge view shows the current exposed Stone shoulder. Attempt 19's Rainbow time-0/time-8 pixel comparison also passed (mean normalized RGB delta `0.04243`, changed-over-8 fraction `0.39106`).

## River continuity follow-up

The reproducible broad-mask diagnostic and outcome are in [`river-continuity-assessment-attempt-1.md`](river-continuity-assessment-attempt-1.md) and [`river-continuity-assessment-attempt-1.json`](river-continuity-assessment-attempt-1.json). Six windows across seeds 1 and 1337 show 1.40–1.55% wet-column coverage but many disconnected components; the largest 8-connected components are 176–241 cells and at most 35 blocks across their bounding boxes. This does not demonstrate long, continuous through-flowing rivers. The fixed-site Phase test remains valid for its narrow-channel/banks/chunk-parity claim, but is not global continuity evidence. No generator change or new release gate was added pending an explicit decision on intended river reach/connectivity.

## Verification and guardrails — earlier visual/river follow-up

The source-clean statement above describes the earlier visual/river continuation only. The historical attempts and QA diagnosis remain unchanged; attempt 19/20 evidence is retained. The focused visual capture ran without browser errors. Keep `0.0.0.5-6`; do not commit or push while Phase 5.4.5 remains open.

## Latest continuation — BlockState and fresh-game acceptance (2026-12-07)

The implementation and current verification now include the 15-bit BlockState / `Uint16Array` voxel migration, ASKA1/v1 byte-state migration to ASKA2/v2 Uint16 save codes, empty fresh-game inventory with no free wooden tools, and the Russian H-key help/progression panel. `?shot=stock` remains a separate debug fixture.

- `npm run build` — **PASS**; known Vite >500 kB advisory remains.
- BlockState — **315 assertions PASS**, 92 registered IDs fit 15 bits. Save migration — **PASS**. Ore — **516 PASS**. Plants — **1,631 PASS** (347 natural plants, 9 water-edge reeds). Workbench — **24 PASS**.
- Full `runPhase545Tests()` — **OVERALL PASS**; includes empty inventory and real recipe path `1 log → 4 planks → workbench`. Node skips only the Canvas-dependent Flora lifetime check; browser smoke exercises it.
- `node --import tsx scripts/phase-5-3-test.mjs` — **10 PASS** after bringing its ID-boundary, shore-Sand and world-space snowline checks in line with current behavior.
- `npm run smoke` — **PASS**: 30 chunks, queue 0, built-in World/Terrain/5.4/5.4.5 suites PASS, zero browser errors, empty inventory and H help behavior PASS.
- Fresh-start help visual — **PASS** per [`attempt-2 report`](gameplay-start-visual-qa-2026-12-07-attempt-2/report.json). Empty hotbar, Russian hand-gather/craft progression, help visibility/toggle and viewport fit were checked; zero browser errors. The PNG was pruned in the later requested cleanup; recorded SHA-256 `6047d0d36d7c1ac9775db7d9ff9a10f526724e7211ed97e963acc1f84ca6b992`.
- The first custom capture-runner attempt stopped before taking a PNG because its Playwright wait options were passed in the argument slot; its report is preserved in `gameplay-start-visual-qa-2026-12-07/`. Attempt 2 fixed the runner and passed. No screenshot cleanup, version bump, commit, push, or phase close occurred.

Phase 5.4.5 remains **OPEN / REOPENED** pending visual/user acceptance and remaining release gates. The plan/QA amendments record the new acceptance criteria.

## Latest continuation — current-source nine-scene visual re-review

Final current-source evidence is in [`visual-acceptance-current-2026-12-07/`](visual-acceptance-current-2026-12-07/) and the [merged report](visual-acceptance-current-2026-12-07/capture-phase-5-4-5-final.json). The final report is `scope: full-acceptance`, `overall: PASS`: **9/9 scenes**, 11/11 unique PNG hashes (nine scene screenshots and two Rainbow spectrum frames), nine unique camera XZ pairs, zero browser errors, and passing TeaLeaf drop witness. It was assembled transparently across five bounded capture invocations using the now-tested `QA_MERGE_REPORT=1` runner path, not a single process invocation; `mergedRuns` records the four prior invocations and `runRequestedScenes` records the final recapture. Initial incomplete warms on the pond and Asian-transition scenes were fixed by moving their camera/warm anchors into the target chunk and recapturing; both now pass all target-column checks.

All nine final screenshots were reviewed. TeaBush is now visually visible as a compact dark-green crossed shrub with pale tea-bud pixels, centered in the foreground at the verified natural block `(-13049,25,-9680)` (ID 89); nearby Iris and Fern witnesses are present and pass. Final camera: `(-13049,28,-9685)`, yaw `-π`, pitch `-0.69`, FOV 50. The Rainbow pond capture shows the water surface and Sand banks. The other reviewed scenes show the river channel/banks, non-mountain slope, exposed snow-capped Stone ridge, Sakura/Magnolia, Rainbow foliage/trunk/ground flora, and both biome transitions. Rainbow spectrum clocks (0/8 s) pass with mean normalized RGB delta `0.09374` and changed-over-8 fraction `0.85962`.

### Current regression checks

- `npm run build` — **PASS** at `0.0.0.5-6` (known Vite >500 kB chunk advisory only).
- BlockState — **315 PASS**, 92 registered IDs fit 15 bits; save migration — **PASS**.
- Ore — **516 PASS**; plants — **1,635 PASS** (348 natural plants, 10 water-edge reeds); workbench — **24 PASS**; Phase 5.3 regression — **10 PASS**.
- `npm run smoke` — **PASS**: runtime ready, 30 chunks / queue 0, built-in World/Terrain/5.4/5.4.5 suites pass, zero browser errors, empty starting inventory, and H help/crafting progression pass. Canvas-dependent Flora lifetime is exercised by browser smoke.
- `git diff --check` — **PASS** after the evidence and QA-note updates.
- No terrain/game-source changes were made in this visual continuation; the prior Phase 5.4.5 performance attempt-20 result remains the applicable benchmark.

This was the state before the user's final visual approval and closeout. See the final closeout record below.

## Final closeout — Phase 5.4.5

- User accepted the nine-scene visual re-review; TeaBush is readable and the TeaLeaf witness passes. Final report: [`visual-acceptance-current-2026-12-07/capture-phase-5-4-5-final.json`](visual-acceptance-current-2026-12-07/capture-phase-5-4-5-final.json). All 9/9 scenes PASS, 11 unique image hashes, nine unique camera XZ pairs, zero browser errors.
- Version `0.0.0.5-7` is synchronized across package metadata and UI. `npm run build` and `npm run smoke` PASS at this version; see the main [QA closeout](README.md).
- Old media from the named Phase 5.3, 5.4, and 5.4.5 attempt folders was removed; accepted visuals remain in `visual-acceptance-current-2026-12-07/`. The Phase 5.2 archive was outside the specified cleanup scope and remains untouched.
- The Phase 5.4.5 performance attempt-20 gate remains PASS; no terrain hot-path changes were made in closeout.

Phase 5.4.5 is **CLOSED** and the closeout commit is pushed to `origin/main`. Phase 5.4.6 game-code changes have not begun; implementation awaits approval of the upcoming research and plan.
