# QA — Фаза 5.4.6

**Дата обновления QA-статуса:** 2026-12-07 (Arena user-local date)

**Source baseline:** `9be2f3b677d02c0078755ab9cfa6b2aad09bc98b`, version `0.0.0.5-7`; **requested project label:** `0.0.0.6` (current candidate metadata only; release is not authorized).

**План:** утверждён пользователем с правками 2026-12-07; реализация A→G завершена в разрешённом scope.

**Текущий статус:** Phase 5.4.6 code-verifiable QA PASS; контентные таблицы, F/G матрицы и Stage D status перечислены ниже. Пользователь **разрешил commit + push Phase 5.4.6** после свежего полного regression/media audit; команда и сообщение коммита указаны в задаче. Полевые target-GPU, audible-audio и финальный human visual sign-off остаются отдельными post-push gates пользователя и не заявляются как пройденные SwiftShader/headless sandbox. Phase 5.4.7 — только план на согласование после push; код не начинать до «ОК».

**Evidence provenance:** свежие игровые PNG/capture-report были сняты при custom label `0.0.0.5-7`; это capture provenance, не доказательство финального human visual acceptance. Между capture и последним smoke source changes включают Stage D durability-bar theme-token plumbing и smoke-harness scroll robustness; gameplay content/capture fixtures не менялись.

**Version:** оставить custom label `0.0.0.6`, как прямо распорядился пользователь. Оно вручную согласовано в `package.json`, обоих root version fields `package-lock.json`, `index.html`, `src/game/Menu.ts` и этом QA-документе; `npm version` намеренно не используется (этот custom формат не SemVer; предыдущий `0.0.0.5-7` был тем же проектным форматом). `npm run build`/`npm run smoke` проверяют локальную сборку; npm registry publication не входит в push-задачу.

**Часы capture:** baseline JSON сохраняет исходный `capturedAt` `2026-12-18T17:41:12.551Z`; новые raw smoke JSON используют ISO UTC Node host clock. Это метаданные workspace clock, а не Arena user-local дата; user-local QA date выше не выводится из этих timestamps.

**Ограничение среды:** Linux sandbox, Node `v20.20.2`, CPU `Intel(R) Xeon(R) Processor @ 2.60GHz` (2 vCPU); `/dev/dri` отсутствует, `DISPLAY`/`WAYLAND_DISPLAY` не заданы. Поэтому реальный headed Chromium на целевых GTX 1050 laptop и RX 9070 XT здесь недоступен. SwiftShader/headless данные не засчитывать в их FPS gates.


## Stage A — evidence и статус

| Check | Результат | Evidence / примечание |
|---|---|---|
| Исходный commit/version | PASS (baseline recorded) | До Phase 5.4.6 source был `9be2f3b...`, version `0.0.0.5-7`; текущая рабочая копия содержит незакоммиченные Stage A изменения. Release commit не создан. |
| Initial build after Stage A + shadow fix + diagnostic hook | PASS (historical) | `npm run build` passed after applying startup preset shadows, actual target reporting, and velocity-only diagnostics. Bundle 1,453.72 kB (>500 kB advisory). |
| Previous build after Stage C/D UI and hotbar-state fixes | PASS (historical) | `npm run build`: `tsc` and Vite pass; bundle 1,461.26 kB (gzip 505.73 kB), above the existing 500 kB advisory. |
| Previous build after full-ready QA hooks | PASS (prior run) | `npm run build`: `tsc` and Vite pass; bundle 1,548.71 kB (gzip 533.54 kB), above the existing 500 kB advisory. Package version remained `0.0.0.5-7`. |
| Previous build after Stage D theme and QA refresh (before BronzeIngot alloy) | PASS (prior run) | `npm run build`: `tsc` and Vite pass; bundle 1,577.02 kB (gzip 541.68 kB); Vite retains the >500 kB chunk advisory. Package version remained `0.0.0.5-7`. |
| Build after BronzeIngot alloy + QA evidence refresh | PASS (prior run) | `npm run build`: `tsc` and Vite pass; bundle 1,579.34 kB (gzip 542.28 kB); existing >500 kB advisory is non-fatal. Capture/version context at that run: `0.0.0.5-7`. |
| Fresh closeout build before version bump | PASS | `npm run build` after theme-token audit/migration: `tsc` and Vite pass; bundle 1,579.44 kB (gzip 542.30 kB); existing >500 kB advisory remains non-fatal. Pre-bump context: `0.0.0.5-7`. |
| Initial smoke after Stage A + shadow fix + diagnostic hook | PASS (historical) | `npm run smoke`: profiler tests; runtime ready; chunks drained; built-in WORLD/TERRAIN/5.4/5.4.5 PASS; ordinary composer metadata; SSAO query/UI; actual shadow allocation transitions; velocity-only chain; inventory/help; no browser errors. SwiftShader only; never use its timings as target-GPU evidence. Raw: `raw/frame-profiler-smoke-swiftshader-2026-12-18T19-36-41-827Z.json`. |
| Previous smoke after Stage C/D UI, keyboard and hotbar-state coverage | PASS (historical) | `npm run smoke`: profiler and terrain-equivalence tests; built-in suites; runtime/chunk readiness; composer/SSAO/shadow/velocity checks; inventory starts empty; keyboard Space pickup + Enter place; selected inventory-hotbar slot active/ARIA state; help flow; zero browser errors. Headless Chromium + SwiftShader correctness evidence only. Raw: `raw/frame-profiler-smoke-swiftshader-2026-12-19T08-15-35-807Z.json`. |
| Previous full smoke after full-ready QA hooks | PASS (prior run) | `npm run smoke` after final loading hook changes; profiler, terrain equivalence, exact 120 ms boundary, loading-sand, recipe-book, direct-entry, save-code, 5.4.6 suites, renderer/shadow/velocity, keyboard/ARIA, TNT input and recipe autofill; zero browser errors. SwiftShader correctness only. Raw: `raw/frame-profiler-smoke-swiftshader-2026-12-19T19-26-14-867Z.json`. |
| Previous full smoke after Phase 5.4.6 QA refresh (before BronzeIngot alloy) | PASS (prior run) | `npm run smoke`: frame profiler, terrain equivalence, loading progress/sand/flow, Recipe Book, save-code migration, Phase 5.4.6 tests, live runtime/shadows/SSAO/velocity, keyboard/ARIA, TNT, browser recipe flows; zero browser errors. SwiftShader correctness only, no GPU timing claim. Raw: `raw/frame-profiler-smoke-swiftshader-2026-12-20T09-18-39-067Z.json`. |
| Fresh full smoke after BronzeIngot alloy + QA evidence refresh | PASS (prior run) | `npm run smoke`: frame profiler, terrain equivalence, loading progress/sand/flow, 49-entry Recipe Book, save-code migration, 20 appended Phase 5.4.6 expansion recipes, live runtime/shadows/SSAO/velocity, keyboard/ARIA, TNT and browser recipe flows; zero browser errors. Separate `npm run test:phase545` PASS with existing Canvas-unavailable flora skip. SwiftShader correctness only, no GPU timing claim. Raw: `raw/frame-profiler-smoke-swiftshader-2026-12-20T13-41-59-791Z.json`. |
| Fresh closeout full smoke before version bump | PASS | `npm run smoke` after six-source UI-token audit and durability-token migration: all nested frame-profiler, terrain-equivalence, loading-progress/sand/flow, 49-entry Recipe Book, save-code, Phase 5.4.6 and live browser/shadow/SSAO/velocity/TNT/input checks pass; browser errors zero. SwiftShader correctness only. Raw: `raw/frame-profiler-smoke-swiftshader-2026-12-20T14-18-56-650Z.json`. |
| Prior candidate build after version-metadata edit (before detailed content/F/G/D tables) | PASS (prior run) | `npm run build`: `tsc` + Vite, 89 modules; bundle 1,579.44 kB (gzip 542.30 kB). Existing >500 kB advisory remains non-fatal. Candidate metadata label `0.0.0.6`. |
| Prior candidate smoke after version-metadata edit and harness fix | PASS (prior run) | First post-edit run timed out in Playwright's nested-scroll stability wait for the Recipe Book Tea row (not a product assertion failure). `scripts/smoke.mjs` now performs an instant DOM scroll, then explicitly checks visibility, enabled state and center hit target before using the real mouse; the retry passed all nested suites and browser probes with zero browser errors. Headless Chromium + SwiftShader correctness only. Raw: `raw/frame-profiler-smoke-swiftshader-2026-12-20T14-30-26-428Z.json`. |
| Prior post-edit regressions and UI audits (before detailed content/F/G/D tables) | PASS (prior run) | `npm run test:phase545` PASS (known Canvas-unavailable flora skip); UI token/layout audits PASS. |
| Prior media/hash audit and whitespace check (before detailed content/F/G/D tables) | PASS (prior run) | `node scripts/phase546-media-audit.mjs` reported 54 media files (11 Phase 5.4.5, 23 Phase 5.4.6, 20 ignored attempts); `git diff --check` clean. Audit report: `media-audit-after-stage-d-stage-g-review-2026-12-07.json`. |
| Final build after requested tables and manual version sync | PASS | `npm run build`: `tsc` + Vite, 89 modules; bundle 1,579.44 kB (gzip 542.30 kB). Only the known non-fatal >500 kB chunk advisory. Version `0.0.0.6` was manually kept in package/lock/UI metadata. |
| Final smoke after requested content/F/G/D artifacts | PASS | `npm run smoke` completed all nested suites and browser probes; WORLD/TERRAIN/5.4/5.4.5/5.4.6 OVERALL PASS, runtime/chunks ready, Recipe Book/autofill, TNT ignition, keyboard/ARIA and render-chain probes pass, browser errors none. Headless Chromium + SwiftShader correctness evidence only. Raw: `raw/frame-profiler-smoke-swiftshader-2026-12-20T15-31-30-067Z.json` (final rerun after staged whitespace cleanup). |
| Explicit standalone regressions | PASS | Fresh `npm run test:phase546`, `test:phase545`, `test:save-code`, `test:recipe-book`, `test:loading-sand`, and `test:terrain-equivalence` all pass. Phase 5.4.5 retains the known Canvas-unavailable flora skip; its browser coverage remains in smoke. |
| Final UI audits | PASS (isolated rerun) | UI token audit: 131 resolved references / 156 tokens / six sources / no ad-hoc UI color literals. One earlier concurrent run transiently reported Handjet not loaded for one 1280×720 station panel; the immediate isolated `node scripts/audit-ui.mjs` rerun passed all 25 menu screens + 22 station assertions with zero problems. |
| Final media/hash audit | PASS | 54 total (11 Phase 5.4.5, 23 Phase 5.4.6, 20 ignored attempts); the 10 current Stage F/G PNGs have unique hashes matching their report; all 11 Phase 5.4.5 manifest hashes are preserved; zero unclassified files. Report: `media-audit-after-stage-d-stage-g-review-2026-12-07.json`. |
| Final whitespace check | PASS | `git diff --check` after the content, F/G, Stage D and post-push gates documentation edits. |
| Shadow startup + preset-switch test | PASS (actual WebGL targets) | Smoke forces rendering and checks allocated `WebGLRenderTarget.width/height`, active count, configured size, inactive-map cleanup, and `__askaChain()` inventory. Startup Low is 1024² × 1; Ultra→Low→Medium→High→Low→Ultra verifies 4096²×2, 1024²×1, 2048²×2, 2048²×2, 1024²×1, 4096²×2. SwiftShader correctness evidence only; no FPS acceptance. |
| fillChunk baseline | PASS (CPU baseline only; capture metadata restored) | `fillchunk-baseline-0.0.0.5-7.json`; seed 1; 25 chunk coordinates × 3 runs = 75 cold/uncached-warm/cache-hit samples. Original `capturedAt` restored verbatim as `2026-12-18T17:41:12.551Z`; summary below. |
| Seed-1 scene coordinates | TERRAIN PROBE PASS; live visual pending | `scene-coordinates-seed-1.json`; лес, водная граница и cave fixture зафиксированы и проверены по текущему `TerrainGenerator(1)`. Кадры пока не приняты; нуждаются в live visual verification. |
| Target GPU identification / FPS baseline | OPEN — user run required | Нет физического GTX 1050/RX 9070 XT, display server или `/dev/dri`. Не заменять GPU результат SwiftShader цифрами. Пользовательский headed-run обязателен для hardware acceptance; это не блокирует GPU-независимую Stage C–G работу. |
| Target-GPU harness/checklist | READY; hardware runs pending | `scripts/target-gpu-profile.mjs` and [`TARGET-GPU-CHECKLIST.md`](TARGET-GPU-CHECKLIST.md); headed Chromium at 1920×1080/DPR 1, VSync-off flags, 3×60-second seed-1 scene/tier runs, separate Low+SSGI Low and velocity-only diagnostics; JSON goes under `target-gpu/`. Not run on this sandbox because it has no physical target GPU/display. |
| FrameProfiler corrections | PASS for wiring/tests; target profile blocked | Async CPU/GPU-separated queries; nested/disjoint/drop/cleanup handling; stale warm-up queries ignored at window reset; normal and manual composer path timers; target-size/pixel-format estimate marked partial; effective settings, chain, renderer and query support exported. Unit tests and SwiftShader harness pass; this is not target performance evidence. |
| SSAO wiring | PASS for integration wiring | `?ssao=on/off` and live settings now use the same effective decision; an enabled SSAO always has its own `NormalPass`. Smoke checks query override and UI on/off; no browser errors. |
| Initial Low shadow targets | FIXED + TESTED | Startup applies loaded settings before first render; preset changes update both cascade configurations and drop stale targets. Actual WebGL target dimensions/count are now asserted at startup and during tier transitions; `__askaChain()` reports requested/effective values and actual allocated dimensions. |
| Screenshot/video inventory | PASS (count/hash reconciliation updated) | Current workspace scan finds 54 QA media files: 11 accepted Phase 5.4.5 images, 23 Phase 5.4.6 review captures (13 earlier accepted/review captures plus 10 fresh Phase 5.4.6 evidence frames), and 20 older Phase 5.4.6 attempt images confined to ignored attempt directories. `screenshots/` now contains 10 fresh PNGs plus `capture-report.json`; all 10 PNG SHA-256 values match the report and are distinct. All 11 Phase 5.4.5 hashes still match their manifest. Historical allowlist/audit files: `cleanup-media-audit-2026-12-19.json`, `media-audit-after-loading-visual-2026-12-07.json`, `media-audit-after-stage-e-captures-2026-12-07.json`, and `media-audit-after-stage-e-full-ready-2026-12-07.json`; prior deletion/hash manifest: `cleanup-media-manifest-2026-12-18.json`. Fresh capture hashes are recorded in `screenshots/capture-report.json`; the release-wide allowlist audit remains part of final release checks. |

### fillChunk baseline (Node CPU, не GPU)

| Mode | Samples | Mean ms | Median ms | p95 ms | Min–max ms |
|---|---:|---:|---:|---:|---:|
| Cold | 75 | 113.805 | 110.015 | 157.744 | 63.564–212.893 |
| Warm uncached (same generator caches, chunk-result cache evicted) | 75 | 10.596 | 9.403 | 16.740 | 5.848–41.794 |
| Cached hit (separate diagnostic) | 75 | 0.0162 | 0.0142 | 0.0216 | 0.0094–0.0976 |

These are the new 5.4.6 **CPU-generation baseline values** captured on source commit `9be2f3b`; the cache-hit row is not an acceptance substitute. Re-run after later terrain/content changes with `node --import tsx scripts/fillchunk-bench-phase-5-4-6.mjs` and a distinct `FILLCHUNK_OUT=...` path; compare each cold/warm median and p95 to its corresponding saved value, with ≤+30% ceiling.

## Stage C — first code-verifiable optimization

**Attempt 01 — short-circuit cave noise above the carve depth.** `baseBlockAtInColumn()` previously evaluated `Simplex.noise3D()` before checking `wy < h - 3`, so the top four solid layers paid for a cave sample that could not change their block. Reordering the cheap depth guard first is logically equivalent and avoids those calls.

| CPU fillChunk metric | Before (75 samples) | After (75 samples) | Delta |
|---|---:|---:|---:|
| Cold median | 93.546 ms | 83.364 ms | −10.88% |
| Cold p95 | 132.408 ms | 121.573 ms | −8.18% |
| Uncached-warm median | 7.819 ms | 7.217 ms | −7.71% |
| Uncached-warm p95 | 18.105 ms | 11.740 ms | −35.16% |

Seed-1 block output remained byte-identical over the same 25 `cy=0` chunks (aggregate SHA-256 `c3e496ee7391443d5ec4300892fa4d8e57ff45d934dea07b28f603301336bd00`); `npm run test:terrain-equivalence` checks this golden. Raw before/after runs: `fillchunk-before-C-2026-12-18.json`, `fillchunk-after-C-cave-guard-2026-12-18.json`; decision record: `stage-c-optimization-01-cave-guard.json`. CPU sandbox data only; no target-GPU benefit is claimed.

## Stage B hardware gates — not yet run

- GTX 1050 laptop / Low: forest, water, cave each average FPS ≥30 (mean frame ≤33.33 ms).
- RX 9070 XT / High: each scene ≥60 FPS; RX 9070 XT / Ultra: each scene ≥80 FPS.
- Publish mean frame time, p95 and 1% low; no numerical 1% low gate was approved.
- Canonical protocol: headed Chromium, 1920×1080, DPR 1, VSync off; seed-1 poses in `scene-coordinates-seed-1.json`; ≥3 runs × ≥60 s after truthful initial-ready + shader warm-up.

## Stage D — UI theme/accessibility foundation (sandbox audits + agent gallery review PASS; human/device sign-off open)

- Shared tokens and local `@font-face` declarations are in `src/game/uiTheme.ts`; no external font/CDN dependency was introduced. `Menu.ts`, `index.html`, `Game.ts`, and `LoadingSand.ts` consume the shared tokens/palettes; inventory/Recipe Book screen styling lives in `index.html`. The durability meter's dynamic green→yellow→red hue now uses shared hue/saturation/lightness tokens rather than an inline HSL color. `ItemIcons.ts` uses the theme's 20 px logical grid and integer 2× display-size constants.
- Inventory slots expose accessible names and keyboard activation (Space to pick/place, Enter to activate, ContextMenu/Shift+F10 for secondary action); hotbar selection uses `aria-pressed`. The smoke moves a real item and checks both the HUD and inventory-hotbar selection semantics.
- **Fresh static/theme audit PASS:** `node --import tsx scripts/ui-token-audit.mjs` covers six user-facing sources (`index.html`, `Menu.ts`, `LoadingSand.ts`, `Game.ts`, `InventoryScreen.ts`, `RecipeBook.ts`), resolves 131 `var(--ui-*)` references against 156 defined tokens, finds no ad-hoc CSS color literal, and confirms the shared biome/loading palettes. CSS custom-property HSL for the durability meter is token-backed; `ItemIcons.ts` procedural item art and `MenuBackdrop`/world shaders are explicitly out-of-scope content rendering, not unconverted screen chrome. No UI screen/style source remains unconverted.
- **Fresh layout audit PASS:** `node scripts/audit-ui.mjs` covers 25 menu screens over five viewports and 22 station-panel assertions, with Handjet loaded and zero problems.
- **Статус миграции Stage D: завершено, все экраны прошли self-review.** No unconverted screen/style sources remain in the six-source token audit; procedural item art and 3D world/backdrop colors are not UI chrome. Ограничение: gallery/self-review была agent-only в headless Chromium + SwiftShader; локальный human/device visual sign-off и audible-audio confirmation остаются за пользователем после push.
- **Stage D gallery agent review PASS; user/device sign-off remains OPEN:** `stage-d-ui-review-2026-12-07/gallery.html` is a self-contained, offline-viewable gallery of 11 captured menu/help states plus five earlier inventory/HUD captures. All 16 embedded records were opened and checked one-by-one; their hashes match the report, with 14 distinct pixel hashes. Both exact duplicate pairs were visually confirmed and are explained: Ultra settings vs. pause→settings (same visible screen; entry route/preset recorded in the manifest), and full-slot-tooltip vs. inventory-hotbar-row (same pixels; retained as provenance). Main menu, world picker, new-world form, controls, four settings presets, pause, help, inventory focus/tooltip, and HUD fit/read legibly in the captured frames. The review is agent-only on headless Chromium + SwiftShader; it is not target-device or user acceptance. Report now marks both human visual sign-off and target-device visual acceptance OPEN.
- **Limits:** review used headless Chromium + SwiftShader. No physical-GPU, headed-device, audible-audio, or final user visual sign-off is claimed. The source migration audit is complete for all screen/UI styling sources; procedural `ItemIcons` pixels and 3D `MenuBackdrop`/world colors are content artwork, not skipped UI chrome. The remaining user/device acceptance is still open.
- **Additional Recipe Book validation (not a substitute for visual sign-off):** 49 grouped entries after adding BronzeIngot alloying; search/category/ingredient filters; 2×2, 3×3, and furnace autofill; atomic capacity/return checks pass in `test:recipe-book`. Bronze alloy tests cover the 3:1 ratio, ingredient order/cell independence, Workbench-only matching, 4-ingot output, and feed-through to the existing bronze armor autofill.

## Stage E — loading progress and truthful world warmup (sandbox acceptance evidence PASS; device/sign-off gates open)

- The loading screen displays lifecycle states from the frozen initial render-radius target: queued, worker generation, mesh-ready, and applied. Biome fills and state borders have separate legends. Progress is labeled `Оценка подготовки начальной области`; 100% is reserved for the complete initial target plus renderer warm-up. The safe spawn collision footprint is a separate direct-entry gate, not proof of full readiness.
- **Mesh-ready dwell: PASS.** `ChunkManager` starts each target column's 120 ms timer only after its `mesh-ready` snapshot is published to the loading UI. UI publication is capped at 10 Hz; loading sand redraws on lifecycle transitions. If partial timeout arrives with a mesh still visibly ready, `Game.warmupWorld()` holds the loading UI for the remainder before direct entry. `test:loading-progress` rejects missing publication timestamps and tests below/exactly 120 ms.
- **Partial-timeout / direct-entry path: PASS on Low and High.** The full `npm run smoke` verifies Low; `node scripts/loading-flow.test.mjs --tier=high` separately verifies High. Both enter `PLAYING` once the safe footprint is applied (`safePlanned=1`, `safeApplied=1`) while honestly reporting 20% background, `fullReady=false`, `warmupFrames=0`; there is no blocking overlay, the non-modal pointer-lock hint is shown, loading-sand is disposed, and browser errors are empty.
- **Actual mesh-ready Low/High screenshots:** [`stage-e-capture-proof-2026-12-07/low-loading-capture.png`](stage-e-capture-proof-2026-12-07/low-loading-capture.png) and [`high-loading-capture.png`](stage-e-capture-proof-2026-12-07/high-loading-capture.png), with matching JSON reports. Both are real 1280×800/DPR1 runtime states for the 9-column target: 4 pending, 4 generating, 1 mesh-ready, 0 applied, truthful 18%. The canvas and UI counters agree. These shots were made by capture-only mode, which freezes `performance.now()` solely during the expensive screenshot; their dwell durations include that capture hold, so they are visual-state proof, not natural load-time data.
- **Full-target + renderer-warm-up gate: PASS on Low and High in the extended headless runs.** Reports in `stage-e-full-ready-2026-12-07/` and the screenshot-run reports below show `9/9 applied`, `phase=ready`, truthful `100%`, `fullReady=true`, and all **20/20 actual post-ready renderer frames** before direct entry. The document-start observer records all 9 `mesh-ready → applied` transitions; every one meets the 120 ms dwell (minimum observed: 413.4 ms Low and 5,542.1 ms High in the independent no-screenshot runs). `visibleDwellPass=true`, safe region `1/1`, direct `PLAYING` after the run, and zero browser errors for both tiers. Harness-only `--warmup-ms=300000` extends the loading budget for the slow SwiftShader sandbox; the product's default 25 s timeout is unchanged, and these runs are not target-GPU timing claims.
- **Full-ready Low/High screenshots:** [`stage-e-full-ready-captures-2026-12-07/low-full-ready-capture.png`](stage-e-full-ready-captures-2026-12-07/low-full-ready-capture.png) and [`high-full-ready-capture.png`](stage-e-full-ready-captures-2026-12-07/high-full-ready-capture.png), with matching JSON reports and [`capture README`](stage-e-full-ready-captures-2026-12-07/README.md). Both visibly show the real ready screen, 100%, 9/9 applied, zero pending/worker/mesh/error, safe 1/1, biome map, and settled applied-only sand. For these runs the test handshake holds the loading DOM **only after** `warmupWorld()` has returned `ready`; `performance.now()` is not frozen. Screenshot holds were 60.727 s Low and 192.382 s High because full-page SwiftShader capture is slow; those are post-readiness capture overhead, not load or warm-up measurements. The harness releases the UI and then asserts direct `PLAYING` / no blocking overlay.
- **Visual self-review: PASS for the loading evidence.** The queued/worker, mesh-ready, and full-ready Low/High screens have readable truthful counters, progress bar, map, tips, and legends without clipping; browser errors are zero. Final user visual sign-off remains open. Headless Chromium + SwiftShader is correctness/layout evidence only, not headed-device review or target-GPU performance acceptance.
- **Stage E remaining gates:** target-device validation on the GTX 1050 / RX 9070 XT profiles and the user's final visual sign-off. The sandbox full-target/warm-up lifecycle subgate is no longer unverified; Stage E does not replace Stage B hardware acceptance or the broader release gates.
- **Capture-date metadata:** lifecycle and current Phase 5.4.6 evidence JSONs carry Arena-local `captureDateLocal` / `userLocalDate: 2026-12-07`; raw smoke and newly refreshed evidence preserve sandbox-host UTC timestamps (older runs on Dec 18–19, current runs on Dec 20). Do not derive Arena user-local QA date from the sandbox clock.

## Loading-sand follow-up (2026-12-07)

The Canvas2D loading-sand renderer and applied-only settling/disposal assertions pass. The Low/High 1280×800 worker-flow captures in `loading-sand-visual-2026-12-07/` show biome-colored streams at 0/9 applied; they are early-flow, not settled-pile evidence. Mesh-ready images and observer traces are in `stage-e-capture-proof-2026-12-07/`; full-target 9/9 + 20-frame warm-up reports and screenshots are in `stage-e-full-ready-2026-12-07/` and `stage-e-full-ready-captures-2026-12-07/`. `npm run test:loading-sand`, the 120 ms dwell boundary test, build and full smoke pass. These SwiftShader captures close the sandbox lifecycle gate only, not target-GPU acceptance.

## Stage F — 5.4.6 content ledger (baseline `9be2f3b`; target `0.0.0.6`)

**Counting rule:** “new items” below means new non-block item/equipment IDs, while placeable block items are counted once in the block ledger. `TeaLeaf=333`, Resin/PineNeedle, BronzeIngot=312 and the older food ingredients are existing item IDs, not new IDs in this ledger; the newly approved BronzeIngot alloy recipe is counted in the recipe delta.

### Six-zone resource / drop / count / use / confirmation matrix

| Zone | Resource line (source → item) | Drop chance / count | Application | Legacy drops unchanged? |
|---|---|---|---|---|
| Temperate | Strawberry 293 + SeaBuckthorn 294 → their existing berry items | Direct mining drop ×1 each; no side-drop chance | Each berry heals 2 HP | Yes; existing direct drops retained |
| Temperate | MintPatch 112 → MintLeaf 338 (new) | 70%; ×1–2 | GreenTea 334 + 2 MintLeaf → MintTea 343 (heal 4) | Additive 5.4.6 drop; does not replace legacy drops |
| Taiga | Spruce/fir/larch/cedar/conifer-pine → Resin 323 and PineNeedle 324 | Resin 30%; ×1. PineNeedle 80%; ×1–2 | Resin + PineNeedle → PinePitch 341 → SakuraLantern / PrismLamp; Resin also retains ResinTorch loop | **Yes:** Resin 30%, PineNeedle 80%; source/count ranges preserved and seeded-tested |
| Taiga | Cedar/Pine → Cone 325 | 40%; ×1–2 | 1 Cone → 2 CedarNut (heal 2 each) | **Yes:** Cone 40%, Cedar/Pine-only condition and count preserved |
| Taiga | BlueberryBush 111 → Blueberry 337 (new) | 65%; ×1–2 | Heals 2; 2 Blueberry + Date 328 → BlueberryJam 342 (heal 5) | Additive 5.4.6 drop; no legacy drop replaced |
| Desert | AloeVera 113 → AloeGel 339 (new) | 70%; ×1–2 | AloeGel + CactusFlesh 331 + GreenTea 334 → AloeDrink 344 (heal 5) | Additive 5.4.6 drop; no legacy drop replaced |
| Desert | Cactus 79 → CactusFlesh 331; DryGrass 80 → Hay 332 | CactusFlesh 40%; ×1–2. Hay 50%; ×1–2 | CactusFlesh heals 1 and feeds AloeDrink; Hay → HayBlock / PalmMat 106 | **Yes:** CactusFlesh 40%, Hay 50%; both count ranges preserved and seeded-tested |
| Desert | Yucca 74 → YuccaFiber 330; DeadBush 81 → Stick 281 | YuccaFiber 50%; ×1–2. Stick 40%; ×1–2 | YuccaFiber (fiber tag) → Rope; Stick remains an early-tool ingredient | Yes; existing Yucca/DeadBush sources and drops retained |
| Savanna | Baobab log → BaobabFruit 327 | 35%; ×1–2 | Heals 4; BaobabFruit + LogBaobab → BaobabTotem 107; also SaffronStew 345 | **Yes:** BaobabFruit 35% and ×1–2 preserved and seeded-tested |
| Savanna | Palm log → Date 328 and PalmFiber 329 | Date 50%; ×2–5. PalmFiber 60%; ×1–3 | Date heals 2 and feeds BlueberryJam; PalmFiber + Hay → PalmMat 106; 2 Fiber → Rope | **Yes:** Date 50% ×2–5 and PalmFiber 60% ×1–3 preserved and seeded-tested |
| Savanna | SaffronFlower 114 → Saffron 340 (new) | 45%; ×1 | Saffron + BaobabFruit + CookedMeat → SaffronStew 345 (heal 6) | Additive 5.4.6 drop; no legacy drop replaced |
| Asian | TeaBush 89 → block item + TeaLeaf 333 | Deterministic; TeaLeaf ×1–2 | 3 TeaLeaf → GreenTea 334 (heal 3); TeaLeaf also feeds TeaCrate 104 | Yes; established TeaBush/drop/save path retained (Phase 5.4.5 regression) |
| Asian | Sakura leaves 13 → SakuraPetal 335 (side-drop) | 35%; ×1 | SakuraPetal + Planks → SakuraScreen 100; SakuraPetal + Planks + Sand → SakuraFloor 102 | Yes; original leaf-block drop is preserved alongside the additive petal drop |
| Rainbow | RainbowBloom 96 → PrismPollen 336 (side-drop) | 35%; ×1 | 2 Pollen + Planks → PrismDecor 101; 2 Pollen + Sand → PrismTile 103; Pollen + BlueberryJam → PrismCandy 346 (heal 4) | Yes; original RainbowBloom block drop remains alongside the side-drop |

**F legacy-rate gate:** the eight protected rates are unchanged and pass the fresh seeded 2,048-sample census/source assertions (±2.5 percentage points): Resin 30% ×1; PineNeedle 80% ×1–2; Cone 40% ×1–2; BaobabFruit 35% ×1–2; Date 50% ×2–5; PalmFiber 60% ×1–3; CactusFlesh 40% ×1–2; Hay 50% ×1–2. No approved ID, source condition, count range, or prior recipe was removed.

**Legacy-drop preservation (fresh closeout regression):** the pre-existing values remain exactly Resin 30% (×1), PineNeedle 80% (×1–2), Cone 40% (×1–2, Cedar/Pine only), BaobabFruit 35% (×1–2), Date 50% (×2–5), PalmFiber 60% (×1–3), CactusFlesh 40% (×1–2), and Hay 50% (×1–2). Fresh `npm run test:phase546` rechecks all eight with 2,048 deterministic samples/source and ±2.5 percentage-point tolerance; the additive forage/drop tests also pass. `npm run test:save-code` round-trips every new non-block item 334–346, bronze armor 350–353, every block state ID 98–114, inventory state, and a bounded active TNT fuse. The separate live evidence harness measured the eight legacy and six supplemental rates at 2,048 samples each; the table distinguishes this fresh legacy census from the saved supplemental census.

| Drop source → item | Target | Recorded 2,048-sample rate | Provenance |
|---|---:|---:|---|
| Conifer → Resin | 30% | 31.7% | Fresh final `test:phase546` |
| Conifer → PineNeedle | 80% | 80.7% | Fresh final `test:phase546` |
| Cedar/Pine → Cone | 40% | 41.4% | Fresh final `test:phase546` |
| Baobab → BaobabFruit | 35% | 36.4% | Fresh final `test:phase546` |
| Palm → Date | 50% | 52.3% | Fresh final `test:phase546` |
| Palm → PalmFiber | 60% | 61.5% | Fresh final `test:phase546` |
| Cactus → CactusFlesh | 40% | 41.4% | Fresh final `test:phase546` |
| DryGrass → Hay | 50% | 52.3% | Fresh final `test:phase546` |
| Sakura leaves → SakuraPetal | 35% | 36.865% | Saved live evidence harness |
| RainbowBloom → PrismPollen | 35% | 36.865% | Saved live evidence harness |
| BlueberryBush → Blueberry | 65% | 66.797% | Saved live evidence harness |
| MintPatch → MintLeaf | 70% | 71.338% | Saved live evidence harness |
| AloeVera → AloeGel | 70% | 71.338% | Saved live evidence harness |
| SaffronFlower → Saffron | 45% | 47.168% | Saved live evidence harness |

**All 16 generic-log → Planks recipes (legacy coverage retained):** each is shapeless hand crafting, consumes one listed log/bark item, and outputs 4× Planks (ID 7). The fresh `npm run test:phase546` matches, consumes and produces the correct output for all 16; all remain grouped under one legacy Recipe Book entry.

| Recipe key | Input block item (ID; `ruName`) | Output |
|---|---|---|
| `planks_from_log` | 5; Брёвна | 4× Planks 7 |
| `planks_from_bark_maple` | 20; Клён | 4× Planks 7 |
| `planks_from_bark_ash` | 21; Ясень | 4× Planks 7 |
| `planks_from_bark_birch` | 22; Берёза | 4× Planks 7 |
| `planks_from_bark_linden` | 23; Липа | 4× Planks 7 |
| `planks_from_bark_pine` | 24; Сосна | 4× Planks 7 |
| `planks_from_spruce_log` | 56; Бревно ели | 4× Planks 7 |
| `planks_from_cedar_log` | 58; Бревно кедра | 4× Planks 7 |
| `planks_from_fir_log` | 60; Бревно пихты | 4× Planks 7 |
| `planks_from_larch_log` | 62; Бревно лиственницы | 4× Planks 7 |
| `planks_from_baobab_log` | 69; Бревно баобаба | 4× Planks 7 |
| `planks_from_saxaul_log` | 71; Ствол саксаула | 4× Planks 7 |
| `planks_from_palm_log` | 72; Ствол пальмы | 4× Planks 7 |
| `planks_from_magnolia_log` | 87; Бревно магнолии | 4× Planks 7 |
| `planks_from_sequoia_log` | 90; Бревно секвойи | 4× Planks 7 |
| `planks_from_rainbow_log` | 92; Белый ствол Радужного дерева | 4× Planks 7 |

### New items — 17 total (6 materials + 7 food consumables + 4 armor; 0 tools, 0 weapons)

| ID | ruName | Category | `ItemDef.tags` | Resource source | Crafting recipe | Use / stats |
|---:|---|---|---|---|---|---|
| 334 | Зелёный чай | еда / расходник | `food` | Existing TeaBush 89 → TeaLeaf 333 (deterministic ×1–2) | `green_tea` (hand, shapeless): 3× TeaLeaf → 1 | Heals 3 HP; ingredient for `mint_tea` and `aloe_drink` |
| 335 | Лепесток сакуры | материал | none | Sakura leaves 13 side-drop: 35%, ×1 | No crafting recipe; used in `sakura_screen` / `sakura_floor` | Asian decor chain; original leaf-block drop is preserved |
| 336 | Призматическая пыльца | материал | none | RainbowBloom 96 side-drop: 35%, ×1 | No crafting recipe; used in `prism_decor` / `prism_tile` / `prism_candy` | Rainbow decor/floor/food chain; original block drop is preserved |
| 337 | Черника | еда / расходник | `berries`, `food` | BlueberryBush 111 (taiga): 65%, ×1–2 | Used in `blueberry_jam`: 2× Blueberry + 1× Date → 1 | Heals 2 HP; jam heals 5 HP |
| 338 | Лист мяты | материал | none | MintPatch 112 (temperate): 70%, ×1–2 | Used in `mint_tea`: 1× GreenTea + 2× MintLeaf → 1 | Ingredient in healing tea |
| 339 | Гель алоэ | материал | none | AloeVera 113 (desert): 70%, ×1–2 | Used in `aloe_drink`: AloeGel + CactusFlesh + GreenTea → 1 | Ingredient in healing drink |
| 340 | Шафран | материал | none | SaffronFlower 114 (savanna): 45%, ×1 | Used in `saffron_stew`: Saffron + BaobabFruit + CookedMeat → 1 | Ingredient in healing stew |
| 341 | Хвойный вар | материал | none | `pine_pitch`: 1× Resin 323 + 1× PineNeedle 324 | Hand, shapeless: Resin + PineNeedle → 1 | Ingredient for SakuraLantern 109 and PrismLamp 110 |
| 342 | Черничное варенье | еда / расходник | `food` | `blueberry_jam`: 2× Blueberry 337 + 1× Date 328 | Hand, shapeless: same inputs → 1 | Heals 5 HP; ingredient for PrismCandy 346 |
| 343 | Мятный чай | еда / расходник | `food` | `mint_tea`: GreenTea 334 + 2× MintLeaf 338 | Hand, shapeless: same inputs → 1 | Heals 4 HP |
| 344 | Напиток с алоэ | еда / расходник | `food` | `aloe_drink`: AloeGel 339 + CactusFlesh 331 + GreenTea 334 | Hand, shapeless: same inputs → 1 | Heals 5 HP |
| 345 | Шафрановая похлёбка | еда / расходник | `food` | `saffron_stew`: Saffron 340 + BaobabFruit 327 + CookedMeat 318 | Hand, shapeless: same inputs → 1 | Heals 6 HP |
| 346 | Призматическая конфета | еда / расходник | `food` | `prism_candy`: PrismPollen 336 + BlueberryJam 342 | Hand, shapeless: same inputs → 1 | Heals 4 HP |
| 350 | Бронзовый шлем | броня | `bronze_armor` | Existing BronzeIngot 312 (source now supplied by approved alloy 3 Copper : 1 Tin → 4) | `bronze_helmet` (Workbench, shaped `BBB/B·B`): 5× BronzeIngot → 1 | Head; defense 1; durability 105 |
| 351 | Бронзовый нагрудник | броня | `bronze_armor` | Existing BronzeIngot 312 (source now supplied by approved alloy) | `bronze_chestplate` (Workbench, shaped `B·B/BBB/BBB`): 8× BronzeIngot → 1 | Chest; defense 4; durability 150 |
| 352 | Бронзовые поножи | броня | `bronze_armor` | Existing BronzeIngot 312 (source now supplied by approved alloy) | `bronze_leggings` (Workbench, shaped `BBB/B·B/B·B`): 7× BronzeIngot → 1 | Legs; defense 3; durability 135 |
| 353 | Бронзовые ботинки | броня | `bronze_armor` | Existing BronzeIngot 312 (source now supplied by approved alloy) | `bronze_boots` (Workbench, shaped `B·B/B·B`): 4× BronzeIngot → 1 | Feet; defense 1; durability 115 |

**Inventory categories:** 6 materials (335, 336, 338–341), 7 food/consumables (334, 337, 342–346), 4 armor (350–353); no new tools or weapons. Placeable blocks are listed once in the separate block ledger, not double-counted as non-block items.

**BronzeIngot survival source — user decision implemented:** the baseline item ID 312 had no producer; the user approved a shapeless Workbench alloy, and `RECIPES` now contains `bronze_ingot_alloy`: 3× CopperIngot 310 + 1× TinIngot 311 → 4× BronzeIngot 312. Existing Furnace smelts convert CopperOre and TinOre into the required ingots. `npm run test:phase546` checks the source smelts, exact recipe definition, ratio, station, ingredient consumption, four-ingot output, shuffled shapeless placement, rejection of hand crafting/undersupply, and compatibility with the bronze-boots recipe. `npm run test:recipe-book` separately checks searchable materials categorization, 3×3 autofill for two alloy batches, eight-ingot output, and downstream bronze armor autofill. This resolves the survival-source decision; it does not close the broader Stage F acceptance matrix.

### New blocks — 17 total (9 decor + 4 functional + 0 stations + 4 plants)

| ID | ruName | Type | Atlas tile | Recipe | Use / source |
|---:|---|---|---|---|---|
| 98 | Динамит | Функциональный | `tnt` | Workbench shaped `SPS/PPP/SPS` (`S`=Sand 4, `P`=Gunpowder 320) | 3.0 s fuse; spherical radius-5 blast |
| 99 | Коренная порода | Функциональный | `bedrock` | None | Generated at y=0; collision-solid, protected from mining/blast; not an inventory item |
| 100 | Ширма сакуры | Декор | `sakura_screen` | 2× SakuraPetal 335 + Planks 7; shapeless hand | Opaque placeable Asian decor |
| 101 | Призматический декор | Декор | `prism_decor` | 2× PrismPollen 336 + Planks 7; shapeless hand | Opaque placeable Rainbow decor |
| 102 | Паркет сакуры | Декор | `sakura_floor` | 2× SakuraPetal + 2× Planks + Sand; shapeless hand | Floor/decor block |
| 103 | Призматическая плитка | Декор | `prism_tile` | 2× PrismPollen + 2× Sand; shapeless hand | Floor/decor block |
| 104 | Чайный ящик | Декор | `tea_crate` | 2× TeaLeaf 333 + 2× Planks; shapeless hand | Decorative block; not an inventory container |
| 105 | Хвойный ящик | Декор | `pine_crate` | 2× PineNeedle 324 + 2× Planks; shapeless hand | Decorative block; not an inventory container |
| 106 | Циновка из пальмовых листьев | Декор | `palm_mat` | 2× PalmFiber 329 + Hay 332; shapeless hand | Placeable decor/floor mat |
| 107 | Баобабовый тотем | Декор | `baobab_totem` | LogBaobab 69 + BaobabFruit 327; shapeless hand | Placeable savanna decor |
| 108 | Глиняный горшок | Декор | `clay_pot` | 3× Clay 314; shapeless hand | Placeable decor; not a storage station |
| 109 | Фонарь сакуры | Функциональный | `sakura_lantern` | SakuraScreen 100 + PinePitch 341; shapeless hand | Light source, level 14 |
| 110 | Призматический светильник | Функциональный | `prism_lamp` | PrismDecor 101 + PinePitch 341; shapeless hand | Light source, level 15 |
| 111 | Черничный куст | Растение | `plant_blueberry` | None | Naturally generated forage in taiga; 65% Blueberry yield ×1–2; placeable block item |
| 112 | Мятная трава | Растение | `plant_mint` | None | Naturally generated forage in temperate; 70% MintLeaf yield ×1–2; placeable block item |
| 113 | Алоэ | Растение | `plant_aloe` | None | Naturally generated forage in desert; 70% AloeGel yield ×1–2; placeable block item |
| 114 | Шафрановый цветок | Растение | `plant_saffron` | None | Naturally generated forage in savanna; 45% Saffron yield ×1; placeable block item |

### New recipe list and counts

`TeaLeaf=333` and its pre-existing harvest/drop loop are not new here. Recipe counts below are re-derived from current `RECIPES`/`SMELT_RECIPES`, baseline commit `9be2f3b677d02c0078755ab9cfa6b2aad09bc98b`, and `groupRecipeBookEntries()`; they supersede earlier informal “19 recipes” shorthand (that was the appended expansion subset, not the full delta against this baseline).

| Recipe form / station | Old at baseline | New in this delta | Current |
|---|---:|---:|---:|
| Shapeless crafting | 21 | 19 | 40 |
| Shaped crafting | 13 | 5 | 18 |
| Hand station (shaped + shapeless) | 24 | 19 | 43 |
| Workbench station (shaped + shapeless) | 10 | 6 | 16 |
| Smelting | 6 | 0 | 6 |
| **Crafting recipes** | **34** | **24** | **58** |
| **All recipe definitions** | **40** | **24** | **64** |
| Recipe Book grouped entries | 25 legacy groups | 24 new groups | **49 total** |

The new crafting delta is 3 accepted regional hand recipes (`green_tea`, `sakura_screen`, `prism_decor`) + the TNT Workbench recipe + 20 appended expansion recipes, including the approved BronzeIngot alloy. The 16 generic log→4 Planks recipes are legacy and remain one grouped Recipe Book entry. Tests match, consume and produce four Planks for all 16 logs.

**Recipe Book acceptance count:** exactly **49 grouped entries = 24 new Phase 5.4.6 + 25 legacy**; the legacy 25 are **19 crafting groups + 6 smelting groups**. The 16 log-to-plank definitions collapse into one of the 19 legacy craft groups; every underlying recipe is still individually tested.

| Recipe Book cohort | Entries | Grouped output IDs / contents |
|---|---:|---|
| New craft | 24 | `98, 100–110, 312, 334, 341–346, 350–353` (12 block outputs + 8 material/food outputs, including existing BronzeIngot 312 + 4 armor pieces) |
| Legacy craft | 19 | `7` Planks (16 log variants in one entry), `32, 54, 55, 83, 84, 85, 256–264, 281, 315, 326` |
| Legacy smelt | 6 | `282, 310, 311, 313, 318, 319` |
| **Recipe Book total** | **49** | **24 new + 25 old** |

| Key | Station | Ingredients / form | Result |
|---|---|---|---|
| `green_tea` | Hand | Shapeless: 3× TeaLeaf 333 | 1× GreenTea 334 |
| `sakura_screen` | Hand | Shapeless: 2× SakuraPetal 335 + 1× Planks 7 | 1× SakuraScreen 100 |
| `prism_decor` | Hand | Shapeless: 2× PrismPollen 336 + 1× Planks 7 | 1× PrismDecor 101 |
| `tnt` | Workbench | Shaped `SPS/PPP/SPS`; S=Sand 4, P=Gunpowder 320 | 1× TNT 98 |
| `pine_pitch` | Hand | Shapeless: 1× Resin 323 + 1× PineNeedle 324 | 1× PinePitch 341 |
| `blueberry_jam` | Hand | Shapeless: 2× Blueberry 337 + 1× Date 328 | 1× BlueberryJam 342 |
| `mint_tea` | Hand | Shapeless: 1× GreenTea 334 + 2× MintLeaf 338 | 1× MintTea 343 |
| `aloe_drink` | Hand | Shapeless: 1× AloeGel 339 + 1× CactusFlesh 331 + 1× GreenTea 334 | 1× AloeDrink 344 |
| `saffron_stew` | Hand | Shapeless: 1× Saffron 340 + 1× BaobabFruit 327 + 1× CookedMeat 318 | 1× SaffronStew 345 |
| `prism_candy` | Hand | Shapeless: 1× PrismPollen 336 + 1× BlueberryJam 342 | 1× PrismCandy 346 |
| `sakura_floor` | Hand | Shapeless: 2× SakuraPetal 335 + 2× Planks 7 + 1× Sand 4 | 1× SakuraFloor 102 |
| `prism_tile` | Hand | Shapeless: 2× PrismPollen 336 + 2× Sand 4 | 1× PrismTile 103 |
| `tea_crate` | Hand | Shapeless: 2× TeaLeaf 333 + 2× Planks 7 | 1× TeaCrate 104 |
| `pine_crate` | Hand | Shapeless: 2× PineNeedle 324 + 2× Planks 7 | 1× PineCrate 105 |
| `palm_mat` | Hand | Shapeless: 2× PalmFiber 329 + 1× Hay 332 | 1× PalmMat 106 |
| `baobab_totem` | Hand | Shapeless: 1× LogBaobab 69 + 1× BaobabFruit 327 | 1× BaobabTotem 107 |
| `clay_pot` | Hand | Shapeless: 3× Clay 314 | 1× ClayPot 108 |
| `sakura_lantern` | Hand | Shapeless: 1× SakuraScreen 100 + 1× PinePitch 341 | 1× SakuraLantern 109 |
| `prism_lamp` | Hand | Shapeless: 1× PrismDecor 101 + 1× PinePitch 341 | 1× PrismLamp 110 |
| `bronze_helmet` | Workbench | Shaped `BBB/B·B`; B=BronzeIngot 312 | 1× BronzeHelmet 350 |
| `bronze_chestplate` | Workbench | Shaped `B·B/BBB/BBB`; B=BronzeIngot 312 | 1× BronzeChestplate 351 |
| `bronze_leggings` | Workbench | Shaped `BBB/B·B/B·B`; B=BronzeIngot 312 | 1× BronzeLeggings 352 |
| `bronze_boots` | Workbench | Shaped `B·B/B·B`; B=BronzeIngot 312 | 1× BronzeBoots 353 |
| `bronze_ingot_alloy` | Workbench | Shapeless: 3× CopperIngot 310 + 1× TinIngot 311 (CopperOre/TinOre feed the existing Furnace smelts) | 4× BronzeIngot 312 |

### Appended atlas tiles — 34 total; old UVs remain frozen

`TILE_ORDER` grows from 102 baseline tiles to 136 (34 appended). The “core 7” at atlas indices 102–108 are the first Phase 5.4.6 set; the 27-item expansion occupies indices 109–135. The comparison that reported “+27” counted only the expansion subset; it did not conflict with the baseline-commit delta of +34.

| Atlas index | Tile | Linked item/block ID | `ruName` / purpose | Cohort |
|---:|---|---:|---|---|
| 102 | `tnt` | 98 | Динамит | Core 7 |
| 103 | `bedrock` | 99 | Коренная порода | Core 7 |
| 104 | `sakura_screen` | 100 | Ширма сакуры | Core 7 |
| 105 | `prism_decor` | 101 | Призматический декор | Core 7 |
| 106 | `green_tea` | 334 | Зелёный чай | Core 7 |
| 107 | `sakura_petal` | 335 | Лепесток сакуры | Core 7 |
| 108 | `prism_pollen` | 336 | Призматическая пыльца | Core 7 |
| 109 | `sakura_floor` | 102 | Паркет сакуры | Expansion 27 |
| 110 | `prism_tile` | 103 | Призматическая плитка | Expansion 27 |
| 111 | `tea_crate` | 104 | Чайный ящик | Expansion 27 |
| 112 | `pine_crate` | 105 | Хвойный ящик | Expansion 27 |
| 113 | `palm_mat` | 106 | Циновка из пальмовых листьев | Expansion 27 |
| 114 | `baobab_totem` | 107 | Баобабовый тотем | Expansion 27 |
| 115 | `clay_pot` | 108 | Глиняный горшок | Expansion 27 |
| 116 | `sakura_lantern` | 109 | Фонарь сакуры | Expansion 27 |
| 117 | `prism_lamp` | 110 | Призматический светильник | Expansion 27 |
| 118 | `plant_blueberry` | 111 | Черничный куст | Expansion 27 |
| 119 | `plant_mint` | 112 | Мятная трава | Expansion 27 |
| 120 | `plant_aloe` | 113 | Алоэ | Expansion 27 |
| 121 | `plant_saffron` | 114 | Шафрановый цветок | Expansion 27 |
| 122 | `blueberry` | 337 | Черника | Expansion 27 |
| 123 | `mint_leaf` | 338 | Лист мяты | Expansion 27 |
| 124 | `aloe_gel` | 339 | Гель алоэ | Expansion 27 |
| 125 | `saffron` | 340 | Шафран | Expansion 27 |
| 126 | `pine_pitch` | 341 | Хвойный вар | Expansion 27 |
| 127 | `blueberry_jam` | 342 | Черничное варенье | Expansion 27 |
| 128 | `mint_tea` | 343 | Мятный чай | Expansion 27 |
| 129 | `aloe_drink` | 344 | Напиток с алоэ | Expansion 27 |
| 130 | `saffron_stew` | 345 | Шафрановая похлёбка | Expansion 27 |
| 131 | `prism_candy` | 346 | Призматическая конфета | Expansion 27 |
| 132 | `bronze_helmet` | 350 | Бронзовый шлем | Expansion 27 |
| 133 | `bronze_chestplate` | 351 | Бронзовый нагрудник | Expansion 27 |
| 134 | `bronze_leggings` | 352 | Бронзовые поножи | Expansion 27 |
| 135 | `bronze_boots` | 353 | Бронзовые ботинки | Expansion 27 |

**UV regression witness:** `[5.4.6 IDS/ART] append-only blocks and opaque art` asserts 136 unique tiles and a frozen FNV-1a hash `0x4bdf701d` over exact computed UV rectangles for indices 0–108 (the 102 baseline tiles plus the seven core tiles). This hash catches any shift/change in that legacy prefix; appending indices 109–135 leaves it unchanged. The same test checks all 34 painters, append-only block IDs 98–114, Glass ID 86 reservation, Bedrock non-item/blast protection, and lamp light. The fresh Stage F test separately crafts all 16 generic log→4 Planks recipes.

## Phase 5.4.6 live evidence harness — sandbox PASS; user/device acceptance limits remain open

- [`screenshots/capture-report.json`](screenshots/capture-report.json) is the full provenance report for `node scripts/phase546-evidence.mjs` (Arena-local capture date 2026-12-07; capture-time version `0.0.0.5-7`, before the final release bump; source baseline commit `9be2f3b677d02c0078755ab9cfa6b2aad09bc98b`). Initial runtime reached seed 1 / Low with 37 chunks and a drained ready queue. The report contains 10 fresh Playwright PNGs, viewport/camera/player metadata, SHA-256 hashes, Stage F/G test data and limits; all 10 hashes match the PNG bytes and are distinct; browser errors are zero. Host-clock timestamps are preserved separately from the user-local capture date.
- **Capture set:** [`01 inventory/tooltip`](screenshots/01-new-inventory-hotbar-tooltip.png), [`02 live-placed items/plants`](screenshots/02-placed-new-blocks-and-plants.png), [`03 selected GreenTea`](screenshots/03-recipe-book-selected-green-tea.png), [`04 hand 2×2 autofill`](screenshots/04-recipe-book-2x2-green-tea-autofill.png), [`05 selected TNT`](screenshots/05-recipe-book-selected-tnt.png), [`06 exact TNT grid`](screenshots/06-recipe-book-3x3-tnt-autofill.png), [`07 selected furnace recipe`](screenshots/07-recipe-book-selected-furnace.png), [`08 furnace autofill`](screenshots/08-furnace-autofill.png), [`09 TNT water impact`](screenshots/09-tnt-water-surface-blast.png), and [`10 TNT air crater`](screenshots/10-tnt-air-crater-no-drops.png). All 10 are fresh captures from one headless Chromium + SwiftShader session.
- **Screenshot 02 white flat area — normal generated terrain; no recapture required:** the broad warm-white lower-right shelf ray-traces to seed-1 Sand ID 4 at voxel `(16,31,67)`, outside the fixture; the separate cool-white distant plateau ray-traces to mountain Snow ID 75 at `(26,39,84)` (snowline 38). The reproducible pixel→world→block trace is [`screenshot-02-surface-trace-2026-12-07.json`](screenshot-02-surface-trace-2026-12-07.json). Neither is a render artifact or the QA deck; that distinct temporary Planks deck is at `y=32`, `x=24..34`, `z=62..68`, with Dirt footings.
- **Recipe Book:** 49 grouped entries in the current source; hand 2×2 selected GreenTea consumes 3 TeaLeaf for result ID 334; workbench TNT autofill uses exact Sand/Gunpowder cells `[4,320,4,320,320,320,4,320,4]` and result ID 98; furnace autofill places IronOre 31 and Coal 280. The no-op furnace updater used only for the static frame was restored and asserted after capture. The refreshed live harness also selects `craft:workbench:312` and autofills 6 CopperIngots + 2 TinIngots into a 3×3 grid; JSON evidence confirms the 4-BronzeIngot result preview and two-craft availability (no additional screenshot was added).
- **Stage F acceptance:** all six biome rows, explicit old-drop chances/counts, and uses are recorded above; all 8 frozen legacy rates plus 6 supplemental rates passed their seeded 2,048-sample probes. All 16 generic-log→Planks recipes are listed row-by-row and matched/consumed/crafted in `npm run test:phase546`. `npm run test:save-code` round-trips new item IDs 334–346 and 350–353, every block ID 98–114, the full inventory snapshot and bounded active TNT fuse. Recipe Book counts are 24 new / 25 legacy grouped entries, 49 total; BronzeIngot alloy acquisition is user-approved and separately verified.
- **Stage G runtime checks:** the water blast recorded 29 nearby water columns plus a dynamite impact; assertions confirmed identical before/after water columns, Bedrock ID 99, retained Torch, and zero drops. The air fixture at `(12,42)` used a temporary grass/dirt deck in the fresh unsaved QA world; the 3,000 ms fuse removed TNT, retained Torch, protected Bedrock, produced a visible crater (208 air voxels in the measured region), and created zero drops. The harness cleared only natural tree voxels in disposable in-memory camera corridors (1,238 around the showcase, 1,024 around the crater); it did not change terrain-generation or gameplay source. Showcase items were placed through `Game.placeBlock()` and consumed through the live inventory path.
- **Stage G contract/evidence matrix:**

| Requirement | Contract / verification | Result + evidence |
|---|---|---|
| TNT recipe | Workbench-only exact 3×3 `SPS/PPP/SPS`: 5 Gunpowder 320 + 4 Sand 4 → TNT 98; hand crafting and ingredient spoofing are rejected | **PASS** — matcher tests + live Recipe Book autofill screenshots 05–06 |
| Ignition | Right-click placed TNT with Torch 32 or ResinTorch 83; neither is consumed; reject other items and duplicate arming | **PASS** — live Game input harness records Torch `1→1`; both Torch and ResinTorch paths are unit-tested |
| Fuse and persistence | Exactly 3,000 ms; ≤8 armed entries; max 250 ms simulation step; restore only live TNT with bounded remaining time and no synchronous load detonation | **PASS** — fuse tests; SaveCode preserves `2750.75 ms`, rejects expired/orphan/duplicate/negative-y/9-entry fuses |
| Blast geometry | Spherical world-space radius 5; water and protected blocks excluded from edits | **PASS; user confirmed spherical radius 5** — planner tests center/edge/outside, dense bound ≤515 cells and no writes below y=0 |
| Bedrock | ID 99 spans y=0, solid, unmineable, no drop, blast-protected | **PASS** — Phase 5.4.6 terrain/mining test + water capture shows it remains |
| Player damage | `12 × max(0, 1 − distance/5)` via `PlayerController.applyDamage()` with armor mitigation | **PASS** — center=12, halfway=6, radius/outside=0; unarmored center case leaves 8 HP |
| Water | Water does not cancel detonation; 29 existing water columns remain unchanged; impact invokes splash plus analytic ripple/foam | **PASS** — capture 09 records impact and unchanged water; dry capture 10 proves water is not required |
| Bounded visuals | Blast point buffer ≤256; water splash-particle buffer ≤256. Ripple/foam are bounded shader/dynamics responses, not extra particle pools | **PASS** — capacity/expiry and 100-cycle stress; live effects return to zero |
| Destruction drops | No block-item drops; TNT queues only Air edits | **PASS** — water + dry live harness records `dropsSpawned=0`; 100-cycle stress ends with drops/fuses/queues/effects at zero |
| Detonation/audio-denial stress | 100 real `TntFuseManager → Game.detonateTnt()` cycles; deny AudioContext creation for each attempt | **PASS** — `screenshots/capture-report.json` → `stageG.runtimeDetonationStress` and `stageG.blockedAudio`: 100 detonations + 100 handled denials, zero browser errors. This is not audible-audio acceptance. |

- **Screenshot 09 white foreground classification — independently verified:** visual review shows a white snowy ground face immediately below the camera, separate from the earlier temporary showcase deck visible at lower-right. At seed 1, `(26,39,84)` is natural `Snow` (ID 75), with temperate primary biome, mountain overlay weight `0.772962008334526`, and computed snowline elevation 38 (surface y=39). An explicit recomputation of the domain-warp/noise/smoothstep formula matches both `mountainPotentialAt()` and `biomeAt().mountain` exactly (absolute delta 0); the 13×13 surface probe contains 120 Snow and 49 exposed Stone columns. The water-blast fixture stamps no platform at this location. Reproducible probe: `stage-g-snow-surface-validation-2026-12-07.json`; no recapture was needed.
- **TNT stress/audio denial:** 100 real `TntFuseManager` → `Game.detonateTnt()` cycles completed. After the stress batch, geometries/textures/programs remained `55/19/15`, drops/fuses/blast queue/live effect pools were zero, and all 100 denied AudioContext attempts were handled without browser errors; the original AudioContext property was restored. Evidence JSON: [`screenshots/capture-report.json`](screenshots/capture-report.json), fields `stageG.runtimeDetonationStress` (100 detonations) and `stageG.blockedAudio` (100 denied attempts). This demonstrates safe handling of audio denial, not audible playback or an audio-quality sign-off.
- **Visual self-review:** all 10 fresh frames were opened and inspected. Inventory/tooltip, placed blocks/plants, recipe details, hand/workbench grids, furnace input/fuel, water impact and dry crater are visually legible and not clipped; screenshots 02 and 09 white terrain classifications are backed by coordinates/source probes. This is agent review of headless SwiftShader captures only, not target-GPU/device or user visual acceptance. Stage F/G code-verifiable matrices are closed; physical-device performance, human visual sign-off, and audible-audio confirmation remain user/device gates.
- **Fresh complete evidence/media audit PASS:** `media-audit-after-stage-d-stage-g-review-2026-12-07.json` re-hashes every QA media file and cross-checks the capture/gallery reports. It finds 54 media files total: 11 accepted Phase 5.4.5, 23 accepted Phase 5.4.6 (including the new 10), and 20 ignored temporary attempts; zero unclassified files, zero loose Stage D staging screenshots, 11/11 preserved Phase 5.4.5 hashes matched, and root `screenshots/` remains empty. Stage D’s 16 embedded image records verify against the gallery hashes and add no loose media.

## Remains for user (post-push gates)

These are user/device acceptance tasks to run locally after the authorized Phase 5.4.6 push. No SwiftShader/headless result below is substituted for a physical-device or human acceptance result.

- **GTX 1050 laptop / Low:** forest, water, and cave each average **≥30 FPS** (mean frame time ≤33.33 ms).
- **RX 9070 XT / High:** forest, water, and cave each average **≥60 FPS** (mean ≤16.67 ms); **Ultra:** each averages **≥80 FPS** (mean ≤12.50 ms).
- Use [`scripts/target-gpu-profile.mjs`](../../../scripts/target-gpu-profile.mjs) and [`TARGET-GPU-CHECKLIST.md`](TARGET-GPU-CHECKLIST.md): headed Chromium, 1920×1080, DPR 1, VSync off; required repeated 60-second runs and seed-1 forest/water/cave poses. Record raw JSON, mean/p95/1% low, device/driver and effective render chain under `target-gpu/`. 1% low is reported; no extra numeric low-FPS gate is invented.
- **Audible audio:** confirm actual audible playback and quality on the local device. Sandbox stress only proved that 100 denied AudioContext attempts are handled without errors; it is not audio acceptance.
- **Final human visual sign-off:** review current release build on the target device. Agent self-review of 16 gallery records and headless SwiftShader captures is not user/device acceptance.

## 5.4.6 closeout and next step

The post-edit code-verifiable regression/build/smoke and media gates below must all be PASS before commit/push. User authorization for that push is explicit. The target-GPU, audible-audio, and final human visual gates remain OPEN for the user's local post-push run; do not represent them as passed. The release label `0.0.0.6` remains the project's custom version string and was manually synchronized, as requested.

After the Phase 5.4.6 push is confirmed, create `docs/PLAN-5-4-7.md` for the fauna/rare mobs/villages/boss/achievements/architecture-QA scope in the user's request. It is a planning document for approval only: **do not implement Phase 5.4.7 code before the user says “ОК”.**
