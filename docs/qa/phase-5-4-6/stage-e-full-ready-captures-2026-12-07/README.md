# Stage E full-ready Low/High captures

These are actual in-app loading screens, not mockups. The test waits for the frozen nine-column initial target to reach full readiness and for the renderer's 20 post-ready frames, then temporarily holds the loading UI **after** readiness so Playwright can capture it. It does not freeze `performance.now()` during the screenshot. After release, the same run asserts direct `PLAYING`, hidden blocking overlay, visible pointer-lock fallback, and zero browser errors.

| Tier | Screenshot | Report | UI state | Min observed `mesh-ready → applied` dwell across 9 columns | Post-ready screenshot hold |
|---|---|---|---|---:|---:|
| Low | [low-full-ready-capture.png](low-full-ready-capture.png) | [low-stage-e.json](low-stage-e.json) | 9/9 applied, 100%, ready, 20/20 frames | 400.4 ms | 60.727 s |
| High | [high-full-ready-capture.png](high-full-ready-capture.png) | [high-stage-e.json](high-stage-e.json) | 9/9 applied, 100%, ready, 20/20 frames | 7,972.9 ms | 192.382 s |

Both runs used seed 1, radius 1, 1280×800, DPR 1, headless Chromium + SwiftShader, and a harness-only 300,000 ms warm-up budget (`--warmup-ms=300000`). The product's normal 25 s timeout remains unchanged. The long screenshot holds are capture overhead after readiness, not loading latency, renderer-warm-up duration, or target-GPU measurements.

Reproduction:

```sh
node scripts/loading-stage-e.test.mjs --tier=low --timeout-ms=300000 --warmup-ms=300000 --require-full-ready=1 --capture-ready=1 --capture-date=2026-12-07 --output-dir=docs/qa/phase-5-4-6/stage-e-full-ready-captures-2026-12-07
node scripts/loading-stage-e.test.mjs --tier=high --timeout-ms=300000 --warmup-ms=300000 --require-full-ready=1 --capture-ready=1 --capture-date=2026-12-07 --output-dir=docs/qa/phase-5-4-6/stage-e-full-ready-captures-2026-12-07
```

The JSON reports include the complete lifecycle/dwell traces, pre- and post-screenshot UI snapshots, final readiness progress, and capture metadata. These close the sandbox lifecycle gate only; target-device GPU acceptance and final user visual sign-off remain open.

SHA-256:

- Low: `99cb5682de56ab6911d0af5863fda4bab5614098bece43c30b9843f290528612`
- High: `da6111ac6bc49847e3c73910ad3a5f5363d8d62fa76e093bf8f932aacc0f1c4e`
