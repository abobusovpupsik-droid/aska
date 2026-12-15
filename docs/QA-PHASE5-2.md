# QA report — Phase 5.2.2: crafting, Workbench, Furnace

**Result: PASS.** Verification covers the implementation requested for this substep. No changes were made to FSR 3.1 or the deferred JavaScript chunk/code-splitting tech debt.

## Unit and integration checks

| Check | Result |
|---|---:|
| `npx tsx scripts/crafting-test.ts` | **35 PASS, 0 FAIL** |
| `npx tsx scripts/workbench-test.ts` | **24 PASS, 0 FAIL** |
| `npx tsx scripts/furnace-test.ts` | **28 PASS, 0 FAIL** |
| `node scripts/items-test.mjs` | **PASS** — pickup/drop physics, overflow, mining/tool regressions |
| `npx tsx scripts/block-state-test.mjs` | **184 PASS**; 51 registered BlockIds ≤ `0x7f` |

## Browser QA (`SKIP_CAPTURE=1 node scripts/qa-crafting-phase.mjs`)

**PASS; browser/page errors: 0.** Assertions verified:

- Placed Workbench block ID **54**; opened the **3×3 / 9-slot** crafting station.
- Crafted a wooden pickaxe (`preview: 256`); correct ingredients remained after one craft; cursor/grid contents returned on close without loss or duplication.
- Shift-craft consumed all available log inputs and asserted the maximum batch: **12 planks**, zero logs left in grid, no remaining preview.
- Placed/opened Furnace block ID **55**. After starting smelting with input item **31**, state was progress **0.4**, burn time **6**, progress bar **40%**.
- Progress **0.4** and input **31** persisted after closing/reopening the UI and after chunk eviction/reload.
- Smelting completed as output item **282 × 1**; output pickup and closing the station returned exactly one ingot.
- Stress: **500** open/close cycles, **1,000** station opens; renderer geometry count **17 → 17**.

## Regression and release checks

| Check | Result |
|---|---|
| Updated `node scripts/esc-test.mjs` | **8/8 PASS**, including Esc closing Workbench without entering pause; browser logs one expected `NotAllowedError` for programmatic pointer lock without a user gesture |
| `node scripts/audit-ui.mjs` | **25 menu checks + 22 station-panel assertions; 0 issues** |
| `npx tsc --noEmit` | **PASS** |
| `npm run build` | **PASS**; retains known >500 kB chunk warning, intentionally out of scope |
| `npm run smoke` | **PASS**, zero fatal WebGL/page errors |
| FSR 3.1 | Not changed; historical **4 PASS / 6 FAIL** remains historical and is not reinterpreted |

## Screenshot evidence

All five requested PNGs were opened/read successfully and verified as valid **1280 × 720** PNG images:

1. [`12-crafting-2x2-inventory.png`](./qa/phase-5-2/12-crafting-2x2-inventory.png)
2. [`13-workbench-3x3-pickaxe-preview.png`](./qa/phase-5-2/13-workbench-3x3-pickaxe-preview.png)
3. [`14-placed-workbench-world.png`](./qa/phase-5-2/14-placed-workbench-world.png)
4. [`15-furnace-smelting-progress.png`](./qa/phase-5-2/15-furnace-smelting-progress.png)
5. [`16-furnace-output.png`](./qa/phase-5-2/16-furnace-output.png)

The screenshot index and earlier phase evidence are documented in [`qa/phase-5-2/README.md`](./qa/phase-5-2/README.md).
