# River continuity assessment — diagnostic attempt 1

**Phase/version:** 5.4.5 / `0.0.0.5-6`<br>
**Result:** The sampled inland river water is locally real, but these broader scans do **not** show long, map-scale connected channels. This is an assessment, not a new release gate; no terrain code was changed.

## Method

Reproducible runner: [`scripts/phase545-river-continuity-diagnostic.mjs`](../../../scripts/phase545-river-continuity-diagnostic.mjs). Machine-readable output: [`river-continuity-assessment-attempt-1.json`](river-continuity-assessment-attempt-1.json).

- Seeds 1 and 1337; four 512×512 windows (two centers per seed), plus a 1024×1024 window per seed.
- Integer world columns sampled at production `waterLevelAt()` / `groundHeightAt()`.
- `lakeLevelAt()` is overridden to `-1` so lakes cannot join river components. Columns count as wet only when `waterLevelAt > SEA_LEVEL` and `waterLevelAt > groundHeightAt`; this excludes ocean and dry cells.
- Wet columns are labeled separately with 4-neighbor and 8-neighbor horizontal connectivity. The production river-water factor threshold is `0.62`.

This measures actual generated river-water columns for the sampled windows; it is not a global search over all seeds or the world.

## Results

| Seed/window | Size | Wet cells | Wet fraction | 4-neighbor components | 8-neighbor components | Largest 8-neighbor component (cells; X×Z bbox) |
|---|---:|---:|---:|---:|---:|---|
| 1, center `(-1063,-1292)` | 512² | 3,784 | 1.443% | 465 | 390 | 181; 26×21 |
| 1, center `(384,-1552)` | 512² | 4,053 | 1.546% | 502 | 419 | 241; 14×30 |
| 1337, center `(-1063,-1292)` | 512² | 3,674 | 1.402% | 522 | 435 | 205; 13×19 |
| 1337, center `(384,-1552)` | 512² | 3,860 | 1.472% | 544 | 447 | 176; 18×28 |
| 1, center `(-1063,-1292)` | 1024² | 15,658 | 1.493% | 2,030 | 1,663 | 209; 24×35 |
| 1337, center `(-1063,-1292)` | 1024² | 15,642 | 1.492% | 2,163 | 1,797 | 205; 13×19 |

The broad windows are `x=-1575..-552`, `z=-1804..-781`. The largest components in those windows do not touch the scan boundary; 25 smaller components per seed do. Bounding boxes are axis-aligned extents, not measured flow lengths.

## Interpretation and scope

Across all six windows, the largest 8-connected component is only 176–241 cells and spans at most 35 blocks on an axis, while each 1024² window contains over 1,600 separate 8-connected water components. Even allowing diagonal adjacency, these observations are more consistent with numerous short, disconnected channel fragments than with long through-flowing rivers.

The existing fixed-site river test still proves its own requirements: a 3-cell water cross-section, two dry Sand cells on both banks, and direct-query/`fillChunk` parity at seed 1, `(-1063,-1292)`. It does not prove network continuity. This scan raises a likely continuity gap if the product requirement is that rivers run for long distances or connect to downstream bodies of water. That requirement and a suitable acceptance metric should be decided before changing the generator; none was inferred or implemented here.
