# Phase 5.4.6 — target-GPU profile checklist

**Purpose:** collect real headed-Chromium measurements on the GTX 1050 laptop and RX 9070 XT. This checklist is separate from sandbox/SwiftShader smoke evidence. The script and checklist are ready; the hardware gates remain **OPEN** until the user returns these results and completes visual review.

## 1. Before each device run

- Use the synchronized Phase 5.4.6 release source (`0.0.0.6`) or an explicitly documented candidate build. Target-GPU profiling is a separate user/device acceptance task; keep its raw output under `target-gpu/` and do not rewrite historical release/source metadata to make the profile appear to belong to another build.
- Install project dependencies, connect AC power, select the device's high-performance power mode, close other GPU-heavy programs, keep the browser foregrounded, and do not open DevTools or screen recording during the timed capture.
- Run from the project root with a headed display session. The script builds the current workspace and launches Playwright's headed Chromium (or `CHROMIUM_EXECUTABLE_PATH`) with `--disable-frame-rate-limit` and `--disable-gpu-vsync`; it does not force SwiftShader.
- Confirm the exported renderer string names the expected discrete GPU. If it says SwiftShader, llvmpipe, another software renderer, or an unexpected adapter, mark the output diagnostic-only and rerun after fixing the host/driver selection.
- Use the same Chromium/browser version, display mode, driver, power mode and background-app state for every run on one device. Record any change in the notes below.

## 2. Canonical protocol

| Field | Required value |
|---|---|
| Browser | Headed Chromium, version recorded in each JSON |
| Window / viewport | 1920 × 1080 |
| Device pixel ratio | 1 |
| VSync / frame cap | Off (Chromium flags request both; verify the actual host/driver behavior) |
| Seed | 1 |
| Camera | Static seed-1 forest, water, or cave pose from `scene-coordinates-seed-1.json`; do not orbit or move |
| Cases | Low, Medium, High, Ultra; then separate Low+forced SSGI Low and Low velocity-only diagnostic cases |
| Repeats | 3 runs for every case |
| Timed window | 60 seconds minimum per run |
| Warm-up | After the seed-1 render-distance square is applied and the worker queue drains, 20 additional seconds before capture (script default) |
| Output | One raw JSON per run plus a combined summary, under `docs/qa/phase-5-4-6/target-gpu/` |

The script checks the camera pose, target-column ring, streaming queue, effective tier, actual shadow target dimensions/count, viewport and DPR before warm-up. A case that cannot become ready or whose actual chain does not match its preset is recorded as `BLOCKED`, not as a profile PASS.

## 3. Commands

Run the complete acceptance matrix plus diagnostics on each machine (54 one-minute captures per device, plus warm-up/build overhead):

```bash
npm run profile:target-gpu -- --mode all --runs 3 --seconds 60 --warmup 20 --gpu gtx1050
```

On the RX 9070 XT, use:

```bash
npm run profile:target-gpu -- --mode all --runs 3 --seconds 60 --warmup 20 --gpu rx9070xt
```

The complete matrix is 12 preset groups (4 tiers × 3 scenes) plus six Low diagnostic groups (two diagnostics × 3 scenes), three runs each. Filters are available for partial/recovery runs, but a partial matrix cannot close unrepresented gates:

```bash
npm run profile:target-gpu -- --mode acceptance --tier low --scene forest --runs 3 --seconds 60 --warmup 20 --gpu gtx1050
npm run profile:target-gpu -- --mode diagnostics --scene cave --runs 3 --seconds 60 --warmup 20 --gpu rx9070xt
```

`--seconds` is clamped to at least 60. `--runs` below 3 is useful only for diagnosis and cannot close a gate. Every command writes timestamped files; existing evidence is not overwritten or deleted. The script prints each JSON path and a summary path when it finishes.

## 4. Cases and required outputs

### Acceptance matrix

- `baseline` × `{forest, water, cave}` × `{low, medium, high, ultra}` × 3 runs.
- Actual chain and shadow-target inventory must match the requested preset: Low 1024²/1 cascade; Medium 2048²/2; High 2048²/2; Ultra 4096²/2.
- Report mean frame time, average FPS (`1000 / mean frame time`), median, p95 and 1% low (inverse of the mean of the slowest 1% frame intervals), valid frame count, draw calls, triangles, effective settings, pass chain, renderer string, timer-extension availability and GPU timer valid/dropped counts.
- Draw calls/triangles include periodic per-frame counter samples and a final-frame snapshot. CPU frame intervals remain distinct from asynchronous GPU timer-query pass times.

### Separate Low diagnostics

- `ssgi-low-forced`: Low with `?ssgi=low`; verify SSGI really exists in `__askaChain()`. This is a diagnostic override, not a changed Low preset.
- `velocity-only`: Low with velocity/depth-normal pass forced while SSGI, SSAO and TRAA are explicitly off; verify `velocityOnlyDiagnostic` and the `velocity` pass in the chain. This isolates the extra velocity/depth-normal scene pass from SSGI.
- Compare each diagnostic only with the same scene's three-run Low baseline. Do not present either diagnostic as the shipped Low preset.

### Target hardware thresholds

| Device / tier | Scene gates |
|---|---|
| GTX 1050 laptop / Low | Forest, water and cave each average **≥30 FPS** (mean frame time **≤33.33 ms**) |
| RX 9070 XT / High | Forest, water and cave each average **≥60 FPS** (mean frame time **≤16.67 ms**) |
| RX 9070 XT / Ultra | Forest, water and cave each average **≥80 FPS** (mean frame time **≤12.50 ms**) |

All three runs are required for each hardware/tier/scene case. Publish all individual runs and the aggregate. The user has not approved a numeric 1% low threshold; report it, do not invent a gate. Medium, GTX-1050 non-Low tiers, and RX Low/Medium runs inform cost ordering but do not have separate numeric thresholds here.

## 5. Evidence review before accepting a result

For each summary and its raw run JSON files, check:

- `gpu.detectedTarget` and `gpu.rendererString` identify the intended physical adapter; `gpu.softwareRenderer` is false; `acceptanceEligible` is true only for identified hardware and at least three complete runs.
- Every run reports `[1920,1080]`, DPR 1, seed 1, a ready target ring, drained queue, the correct named scene and a stable camera pose.
- `chain.tier`, `effectiveSettings`, `chain.shadowPreset`, and `chain.shadowTargets` match the case; actual allocated target dimensions/count—not only declarations—are correct.
- `gpu.timerExtension.available` and extension name/counts are recorded. If unavailable, keep GPU-pass timing `unavailable`; do not substitute CPU time.
- No browser errors, context loss, or build failure occurred. Any blocked/incomplete run is repeated and retained as a separate file; do not edit a prior raw result.
- Aggregate averages meet the relevant threshold independently for forest, water and cave on the correct device.

Return the `target-gpu-summary-*.json` and all referenced `profile-*.json` files for review. Device settings / OS / GPU driver observations may be written into the run notes below; do not attach private user data.

## 6. Run notes / user results

| Device | OS / driver | Chromium | Renderer string | Run date/time (local) | Summary path | Gate result |
|---|---|---|---|---|---|---|
| GTX 1050 laptop | Pending | Pending | Pending | Pending | Pending | OPEN |
| RX 9070 XT | Pending | Pending | Pending | Pending | Pending | OPEN |

These runs are still required to close the physical-device performance/visual gates; they are not implied by sandbox evidence and remain a user/device follow-up after the code-only closeout. Under the approved closeout scope, their pending status does not block a push once all code hard gates and release regressions pass. SwiftShader data never count toward either target-GPU threshold.
