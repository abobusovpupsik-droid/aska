# Phase 5.4.5 corrective-request diagnosis (pre-fix)

**Captured before editing for the reopened request.** Source version was `0.0.0.5-6`; `HEAD`/`origin/main` were `dc8026f`. The existing worktree had unrelated and historical 5.3/5.4/5.4.5 changes; none were reset. This diagnosis is baseline evidence only, not a final acceptance result.

## Requested defects and reproducible baseline findings

1. **TeaBush scale, tile, placement, collision and harvest.** Registry ID 89 is a non-opaque cutout/crossed resource plant; the mesher makes two 1-block-high crossed quads inset by `s=0.16`, hence ~0.68-block width × 1-block height. The existing `tea_bush` painter has only 140/1024 (13.67%) alpha-covered pixels, leaving a visually sparse sprite. Game solid-block callbacks exclude crossed plants, so TeaBush does not collide. Seeded plant placement and the `teaBushHarvestDrops()` helper already exist, but existing tests did not inspect the rendered dimensions/coverage or compare the `fillChunk` voxel to the point-query voxel. The exact mining bundle is block 89 ×1 plus item `TeaLeaf=333` ×1–2; strengthen its test and keep that behavior.

2. **Magnolia and Sakura silhouettes.** Magnolia and Sakura both use the same rounded-profile constructor and nearby scales (`Magnolia` trunk 4–6, crown radius 2.8–3.6; `Sakura` 3–5, 2.6–3.2), making their macro silhouettes insufficiently distinct. Keep the approved append-only ID budget; this diagnosis does not add species or block IDs.

3. **Taiga foliage, bark, Sequoia and snow.** Taiga tint is `[56,117,97]` in 8-bit RGB (`#387561`), rather than requested `#4a746a` (`[74,116,106]`). Pre-fix conifer bark painter average luma (8-bit) is Pine 72.3, Spruce 109.4, Cedar 85.4, Fir 107.3, Larch 160.3, Sequoia 107.0. Sequoia is already taiga-only and rare: 3/500 generated taiga choices (0.6%). But its sampled trunk-height range can start at 18 while Cedar can reach 17, so generated heights are not guaranteed visibly taller. At seed 1, a 64×64 area around the taiga candidate `(-12706,-15880)` had 4,009/4,096 (97.9%) Snow/SnowGrass surface columns; the old surface/snow-leaf cutoff is `snowline > 0.52`, and snowline often clusters near 0.98. Snow cap color is not currently tested against foliage tint.

4. **Rainbow trunk/spectrum/flora.** `LogRainbow=92` is registry-tintable, and Mesher assigns tint mode 3 to both Rainbow logs and leaves. The spectrum is `0.54 + 0.46*cos(...)`, leaving every channel at least 0.08 rather than reaching a clean saturated minimum. No Rainbow-only ground flora is produced. The moving spectrum clock/shader code and Rainbow leaves exist; preserve smooth time animation while removing trunk tint and testing actual block roles and colors.

5. **Rivers, water width and banks.** River constants are half-width 0.055 and water-core threshold 0.62. More importantly, `waterLevelAt()` computes river top as `min(surface, riverLevelNear)`, so it cannot create water above the carved riverbed. A seed-1 inland scan (`x,z ∈ [-8000,8000]`, step 16), with the lake path disabled to separate rivers from lakes, found 55,150 highland river candidates (`riverFactor > 0.62`, raw height ≥ sea level + 1) and **0** river-water columns. The earlier water search was seeing ocean/lake columns, not a flowing river. Shore sand checks only one cardinal neighbor and is applied to savanna, low coast, or low Rainbow terrain rather than as a two-block bank on applicable water.

6. **Non-mountain slopes and mountain side material.** Seed-1 sampled terrain windows had non-mountain adjacent height deltas of 3 blocks in Savanna, Asian, and Desert cells. Mountain windows reached 5–7 blocks between cardinal neighbors; 69° permits at most 2 blocks per horizontal step (`atan(2)=63.4°`, `atan(3)=71.6°`). In a seed-1 64×64 high-mountain window (`x=-15032..-14969`, `z=-13188..-13125`), all 3,629 qualifying top surfaces were already Stone/Snow, but **3,522** Dirt blocks in depths 1–3 were exposed on vertical faces beside lower neighboring columns. The old check only caps the top block and does not limit slope or replace exposed mountain-side soil with Stone.

7. **Regression coverage.** Before edits, `runPhase545Tests()` passed 12 existing invariant groups, but none asserted the TeaBush tile scale, specific generated river water width/banks, complete mountain-side material, neighbor slope limits, regional-only Asian/Rainbow flora, white Rainbow trunks, saturated spectrum, Snow coverage ratio/isolation, or a guaranteed Sequoia height margin. This PASS is historical baseline, not proof of the requested behavior.

8. **Visual evidence.** Attempt 18 is immutable historical evidence and does not contain the newly requested species, corrected river/banks, improved mountain surfaces/slopes, or corrected tint/snow visuals. No current-request screenshot, source fix, version bump, commit, or push had been made at the time this diagnosis was completed. Fresh seed-1 evidence with unique camera coordinates, hidden menu and matching HUD remains required.

## Baseline diagnostic commands/results

- `node --import tsx --input-type=module -e "import('./src/game/phase545Tests.ts').then(m=>process.exit(m.runPhase545Tests()?0:1))"` — historical pre-fix baseline: 12/12 existing checks PASS; known missing classes listed above.
- Seed-1 river scan with lake path overridden to `-1`, `[-8000,8000]²` at step 16 — `riverFactor>0.62`, 55,150 inland candidate columns, zero water columns.
- Seed-1 high-mountain window scan — 3,629 high-mountain columns; zero Grass/Dirt top surfaces, but 3,522 exposed side Dirt blocks within three blocks of the cap.
- Seed-1 high Taiga window `(-12706,-15880)`, 64×64 — 4,009 Snow/SnowGrass surface columns of 4,096 (97.9%).
- Seed-1 Taiga distribution sample — 3 Sequoias of 500 tree choices (0.6%); sampled Sequoia trunk minimum 18 vs conifer maximum 17.
- TeaBush tile — 13.67% alpha coverage; crossed quad width 0.68 block and height 1 block.

All nine requested implementation/evidence items remain open after diagnosis. The following source edits must preserve IDs 87–93, reserved ID 86, TeaLeaf=333, historical artifacts and the +30% performance gates.
