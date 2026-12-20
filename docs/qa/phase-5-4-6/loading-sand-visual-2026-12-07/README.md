# Loading-sand visual integration QA

**Scope/provenance:** This early Phase 5.4.6 Stage E visual audit and its 10% worker-flow captures were recorded at package version `0.0.0.5-7`, before release closeout. They document only the limited early capture; later mesh-ready/full-ready lifecycle evidence and current release status are in the parent [Phase 5.4.6 QA README](../README.md). The original report's statement that no release was authorized was true only at that checkpoint and is superseded by the later conditional closeout authorization.

## Implementation reviewed

- `src/game/LoadingSand.ts` renders biome-colored pixel grains in a bounded Canvas2D animation. Active worker and mesh-ready columns get moving streams; worker grains can wait on a temporary staging shelf. Only columns whose live state is `applied` seed or release grains into the permanent lower pile. Pending/failed transitions remove their staged grains.
- The map retains real lifecycle counters, per-column biome/state colors, legends, tips, hotkeys, and the existing truthful progress model. `100%` is still reserved for actual full-target completion plus renderer warm-up; timeout/background entry remains below 100%.
- The canvas owns its animation frame, resize observer, visibility/reduced-motion listeners, and cleanup. No Three.js geometry/material objects or new transparent render pass are used by the sand renderer.

## Automated evidence

| Check | Result | Evidence |
|---|---|---|
| `npm run test:loading-sand` | PASS | Applied-only settling; worker/mesh-ready remain transient; staged grains do not count as permanent sand; applied transition releases grains; bounded pool and disposal assertions pass. |
| `npm run build` | PASS | `tsc` and Vite production build pass. Vite still reports the existing >500 kB main-chunk advisory. |
| `npm run smoke` | PASS | Full chain passes, including loading progress/sand, browser loading-flow/disposal, save-code, phase 5.4.6, terrain equivalence, profiler, and browser smoke. Loading-flow confirms direct `PLAYING`, pointer-lock fallback, safe footprint 1/1, animation disposed, 20% truthful background progress, and zero browser errors. Raw browser smoke: `../raw/frame-profiler-smoke-swiftshader-2026-12-19T17-04-24-086Z.json`. SwiftShader is not GPU acceptance. |
| Low visual capture | PASS for worker-flow/layout only | [`low-loading-sand.png`](low-loading-sand.png), 1280×800, headless Chromium + SwiftShader. Actual in-app snapshot: 10%, 4 generating, 5 pending, 0 mesh-ready, 0 applied; 32 biome-colored flow grains, no settled grains; no browser errors. |
| High visual capture | PASS for worker-flow/layout only | [`high-loading-sand.png`](high-loading-sand.png), 1280×800, headless Chromium + SwiftShader. Same actual state/counters; 32 biome-colored flow grains, no settled grains; no browser errors. |
| Early Stage E lifecycle probe | OPEN at this checkpoint; superseded later | [`low-stage-e.json`](low-stage-e.json) reaches direct `PLAYING` and pointer-lock fallback with truthful 20% background progress, safe footprint 1/1, 1/9 applied and warm-up 0/20. It captured no visible intermediate state and has zero mesh-ready dwell records (`visibleDwellPass: false`). It is not proof of mesh-ready dwell, full-target completion, warm-up, or GPU acceptance; the later lifecycle closure is linked in the parent QA README. |

## Visual self-review and limitations

Both Low and High images were opened and inspected. Their 3×3 map retains readable progress/counters, biome and state legends, hotkeys and tips; the live worker columns render distinct vertically falling desert-gold, stone-gray, water-blue, and snow-white grains. The presentation is legible and no clipping or browser errors were observed. These captures deliberately show the real 10% worker state rather than fabricating later states. They do **not** show a permanent applied pile because the capture snapshot had 0/9 applied.

At the time of this early capture, the headless browser did not expose a useful visible mesh-ready/applied dwell before the safe-footprint transition removed the loading DOM. Do not repeat these early 10% captures as lifecycle evidence. The later fresh mesh-ready and full-ready runs in the parent QA README close the sandbox lifecycle subgate; target-device profiling and final human visual review remain separate user/device gates.
