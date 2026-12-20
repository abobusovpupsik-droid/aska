#!/usr/bin/env node
/**
 * Headed target-GPU acceptance profiler for Phase 5.4.6.
 *
 * Default matrix: seed-1 forest/water/cave × Low/Medium/High/Ultra, three
 * 60-second captures per cell, plus Low+forced-SSGI-Low and Low velocity-only
 * diagnostics. Results are written only under docs/qa/phase-5-4-6/target-gpu/.
 *
 * Usage examples:
 *   node scripts/target-gpu-profile.mjs
 *   node scripts/target-gpu-profile.mjs --tier low --scene forest --runs 3
 *   node scripts/target-gpu-profile.mjs --mode diagnostics --scene water
 *
 * Runs <3 or a renderer not identified as GTX 1050 / RX 9070 XT are diagnostic
 * only and cannot mark a hardware gate PASS. This script intentionally never
 * forces SwiftShader and refuses to count software-renderer data as acceptance.
 */
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QA_ROOT = path.join(ROOT, 'docs', 'qa', 'phase-5-4-6');
const OUTPUT_ROOT = path.join(QA_ROOT, 'target-gpu');
const COORD_PATH = path.join(QA_ROOT, 'scene-coordinates-seed-1.json');
const TIERS = ['low', 'medium', 'high', 'ultra'];
const SCENES = ['forest', 'water', 'cave'];
const PRESET_EXPECTATIONS = {
  low: { shadowMapSize: 1024, shadowCascades: 1 },
  medium: { shadowMapSize: 2048, shadowCascades: 2 },
  high: { shadowMapSize: 2048, shadowCascades: 2 },
  ultra: { shadowMapSize: 4096, shadowCascades: 2 },
};

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i++) {
    const part = argv[i];
    if (!part.startsWith('--')) continue;
    const eq = part.indexOf('=');
    if (eq >= 0) result[part.slice(2, eq)] = part.slice(eq + 1);
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) result[part.slice(2)] = argv[++i];
    else result[part.slice(2)] = 'true';
  }
  return result;
}

const args = parseArgs(process.argv.slice(2));
if (args.help === 'true' || args.help === '1') {
  console.log(`Target GPU profiler — headed Chromium, 1920×1080 / DPR 1 / VSync off\n\nOptions:\n  --mode all|acceptance|diagnostics   default: all\n  --tier all|low|medium|high|ultra    default: all (acceptance matrix)\n  --scene all|forest|water|cave       default: all\n  --runs N                            default: 3; <3 never closes a gate\n  --seconds N                         default/minimum: 60\n  --warmup N                          seconds after target chunks are ready; default: 20\n  --gpu auto|gtx1050|rx9070xt          default: auto; also TARGET_GPU=...\n  --timeout-seconds N                 per-scene ready timeout; default: 600\n\nOutput: docs/qa/phase-5-4-6/target-gpu/`);
  process.exit(0);
}

const mode = String(args.mode ?? 'all').toLowerCase();
if (!['all', 'acceptance', 'diagnostics'].includes(mode)) throw new Error(`Unsupported --mode: ${mode}`);
const tierArg = String(args.tier ?? 'all').toLowerCase();
const sceneArg = String(args.scene ?? 'all').toLowerCase();
const tiers = tierArg === 'all' ? TIERS : tierArg.split(',');
const scenes = sceneArg === 'all' ? SCENES : sceneArg.split(',');
if (tiers.some((tier) => !TIERS.includes(tier))) throw new Error(`Unknown tier filter: ${tierArg}`);
if (scenes.some((scene) => !SCENES.includes(scene))) throw new Error(`Unknown scene filter: ${sceneArg}`);
const runsPerCase = Math.max(1, Math.min(12, Math.floor(Number(args.runs) || 3)));
const captureSeconds = Math.max(60, Math.floor(Number(args.seconds) || 60));
const warmupSeconds = Math.max(10, Math.floor(Number(args.warmup) || 20));
const readyTimeoutMs = Math.max(120_000, Math.floor(Number(args['timeout-seconds']) || 600) * 1000);
const gpuRequest = String(args.gpu ?? process.env.TARGET_GPU ?? 'auto').toLowerCase();
if (!['auto', 'gtx1050', 'rx9070xt'].includes(gpuRequest)) {
  throw new Error('--gpu must be auto, gtx1050, or rx9070xt');
}

const coordinateFile = JSON.parse(readFileSync(COORD_PATH, 'utf8'));
if (coordinateFile.seed !== 1 || !coordinateFile.canonicalCapture) throw new Error('Seed-1 coordinate manifest is missing/invalid');
const sceneConfig = Object.fromEntries(SCENES.map((name) => {
  const raw = coordinateFile.scenes?.[name];
  if (!raw?.camera) throw new Error(`Seed-1 coordinates missing for ${name}`);
  return [name, {
    ...raw,
    time: name === 'cave' ? 0.52 : 0.31,
  }];
}));

function buildCases() {
  const cases = [];
  if (mode !== 'diagnostics') {
    for (const tier of tiers) {
      for (const scene of scenes) cases.push({ kind: 'preset', label: 'baseline', tier, scene });
    }
  }
  if (mode !== 'acceptance') {
    for (const scene of scenes) {
      cases.push({ kind: 'diagnostic', label: 'ssgi-low-forced', tier: 'low', scene });
      cases.push({ kind: 'diagnostic', label: 'velocity-only', tier: 'low', scene });
    }
  }
  if (!cases.length) throw new Error('Selected filters produced no profile cases');
  return cases;
}
const cases = buildCases();

function utcStamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}
function safeSlug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
}
function quantile(sorted, q) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}
function summarizeIntervals(intervals) {
  const valid = intervals.filter((value) => Number.isFinite(value) && value > 0);
  const sorted = [...valid].sort((a, b) => a - b);
  const meanMs = valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
  const medianMs = quantile(sorted, 0.5);
  const p95Ms = quantile(sorted, 0.95);
  const slowestN = sorted.length ? Math.max(1, Math.ceil(sorted.length * 0.01)) : 0;
  const worstOnePercent = slowestN ? sorted.slice(-slowestN) : [];
  const onePercentLowMs = worstOnePercent.length
    ? worstOnePercent.reduce((sum, value) => sum + value, 0) / worstOnePercent.length
    : null;
  return {
    frames: valid.length,
    meanFrameTimeMs: meanMs,
    averageFps: meanMs ? 1000 / meanMs : null,
    medianFrameTimeMs: medianMs,
    p95FrameTimeMs: p95Ms,
    onePercentLowFrameTimeMs: onePercentLowMs,
    onePercentLowFps: onePercentLowMs ? 1000 / onePercentLowMs : null,
    percentileMethod: 'nearest-rank (ceil(q*N)); 1% low = 1000 / mean of slowest ceil(1% of intervals)',
  };
}
function summarizeCounters(rows) {
  const fields = ['drawCalls', 'triangles', 'points', 'lines'];
  const result = { samples: rows.length };
  for (const field of fields) {
    const values = rows.map((row) => row?.[field]).filter((value) => Number.isFinite(value));
    result[field] = values.length ? {
      mean: values.reduce((sum, value) => sum + value, 0) / values.length,
      median: quantile([...values].sort((a, b) => a - b), 0.5),
      min: Math.min(...values),
      max: Math.max(...values),
    } : null;
  }
  result.finalFrame = rows.at(-1) ?? null;
  return result;
}
function rendererText(profile) {
  return String(profile?.renderer?.unmaskedRenderer || profile?.renderer?.renderer || 'unknown');
}
function softwareRenderer(text) {
  return /swiftshader|llvmpipe|software raster|microsoft basic render|mesa offscreen/i.test(text);
}
function identifyTarget(text) {
  if (/gtx\s*1050(?!\s*ti)/i.test(text)) return 'gtx1050';
  if (/gtx\s*1050\s*ti/i.test(text)) return 'gtx1050'; // Ti is still a 1050-family run; disclose full renderer string.
  if (/rx\s*9070\s*xt/i.test(text)) return 'rx9070xt';
  return null;
}
function targetGate(target, tier, metrics) {
  let thresholdFps = null;
  if (target === 'gtx1050' && tier === 'low') thresholdFps = 30;
  if (target === 'rx9070xt' && tier === 'high') thresholdFps = 60;
  if (target === 'rx9070xt' && tier === 'ultra') thresholdFps = 80;
  if (thresholdFps === null) return { thresholdFps: null, result: 'NOT_A_HARDWARE_GATE' };
  if (!Number.isFinite(metrics?.averageFps)) return { thresholdFps, result: 'NO_VALID_FRAME_SAMPLES' };
  return { thresholdFps, result: metrics.averageFps >= thresholdFps ? 'PASS' : 'FAIL' };
}
async function findFreePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}
async function waitForPreview(base, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const response = await fetch(base);
      if (response.ok) return;
    } catch { /* Vite preview is still starting */ }
    await delay(250);
  }
  throw new Error(`Vite preview did not start within ${timeoutMs} ms`);
}

const captureStamp = utcStamp();
const outputDir = path.resolve(String(args.out ?? OUTPUT_ROOT));
if (outputDir !== OUTPUT_ROOT && !outputDir.startsWith(OUTPUT_ROOT + path.sep)) {
  throw new Error(`Output must stay under ${OUTPUT_ROOT}`);
}
mkdirSync(outputDir, { recursive: true });
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
const sourceDirty = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim().length > 0;
const version = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

console.log('[TARGET-GPU] headed Chromium; 1920×1080; DPR 1; VSync disabled by Chromium flags');
console.log(`[TARGET-GPU] matrix: ${cases.length} case groups × ${runsPerCase} runs × ${captureSeconds}s, warm-up ${warmupSeconds}s`);
console.log(`[TARGET-GPU] expected hardware: ${gpuRequest}; output: ${outputDir}`);

let browser = null;
let vite = null;
const runRecords = [];
const caseErrors = [];
const port = await findFreePort();
const base = `http://127.0.0.1:${port}/`;

async function launchPreviewAndBrowser() {
  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npmCommand, ['run', 'build'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  vite = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  vite.stdout?.on('data', (chunk) => process.stdout.write(`[preview] ${chunk}`));
  vite.stderr?.on('data', (chunk) => process.stderr.write(`[preview] ${chunk}`));
  await waitForPreview(base);
  const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch({
    headless: false,
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--disable-frame-rate-limit', '--disable-gpu-vsync'],
  });
}

function profileQuery(profileCase) {
  const scene = sceneConfig[profileCase.scene];
  const c = scene.camera;
  const params = new URLSearchParams({
    autostart: '1',
    seed: '1',
    tier: profileCase.tier,
    fps: '0',
    time: String(scene.time),
    cam: `${c.x},${c.y},${c.z},${c.yawRad},${c.pitchRad}`,
    precip: '0',
  });
  if (profileCase.scene === 'cave') params.set('shot', 'cave');
  if (profileCase.label === 'ssgi-low-forced') params.set('ssgi', 'low');
  if (profileCase.label === 'velocity-only') {
    params.set('ssgi', 'off');
    params.set('ssao', 'off');
    params.set('traa', 'off');
    params.set('velocity', 'only');
  }
  return params;
}

async function waitForSceneReady(page, profileCase) {
  const c = sceneConfig[profileCase.scene].camera;
  await page.waitForFunction(({ x, y, z }) => {
    const game = window.__game;
    if (!game || typeof window.__askaProfile !== 'function') return false;
    const cx = Math.floor(x / 32);
    const cz = Math.floor(z / 32);
    const radius = Math.max(1, Math.floor(game.settings?.renderDistance ?? 1));
    let targetRingReady = true;
    for (let dx = -radius; dx <= radius && targetRingReady; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (!game.world?.hasColumn?.(cx + dx, cz + dz)) { targetRingReady = false; break; }
      }
    }
    const progress = game.streamingProgress;
    const managerDrained = game.chunkManager?.completed?.length === 0;
    const pose = game.camera?.position;
    const cameraNearPose = !!pose && Math.abs(pose.x - x) < 0.2 && Math.abs(pose.y - y) < 0.2 && Math.abs(pose.z - z) < 0.2;
    return targetRingReady && managerDrained && progress?.ready === true && progress.queue === 0 && cameraNearPose;
  }, { x: c.x, y: c.y, z: c.z }, { timeout: readyTimeoutMs });
}

async function captureOne(profileCase, runIndex) {
  const params = profileQuery(profileCase);
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
  });
  const browserErrors = [];
  page.on('pageerror', (error) => browserErrors.push(error.stack ?? String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') browserErrors.push(message.text());
  });
  const startedAt = new Date().toISOString();
  let baseRecord;
  try {
    await page.goto(`${base}?${params}`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
    await page.waitForFunction(() => typeof window.__askaProfile === 'function' && !!window.__game, null, { timeout: 240_000 });
    await waitForSceneReady(page, profileCase);
    const manifest = await page.evaluate(() => ({
      viewport: [window.innerWidth, window.innerHeight],
      devicePixelRatio: window.devicePixelRatio,
      canvas: [window.__game?.renderer?.domElement?.width ?? null, window.__game?.renderer?.domElement?.height ?? null],
      pose: {
        x: window.__game?.camera?.position?.x ?? null,
        y: window.__game?.camera?.position?.y ?? null,
        z: window.__game?.camera?.position?.z ?? null,
        yawRad: window.__game?.camera?.rotation?.y ?? null,
        pitchRad: window.__game?.camera?.rotation?.x ?? null,
      },
      columnCenterLoaded: window.__game?.world?.hasColumn?.(
        Math.floor(window.__game.camera.position.x / 32),
        Math.floor(window.__game.camera.position.z / 32),
      ) ?? false,
      streaming: window.__game?.streamingProgress ?? null,
      chain: window.__askaChain?.() ?? null,
      settings: window.__askaSettings?.() ?? null,
    }));
    if (manifest.viewport[0] !== 1920 || manifest.viewport[1] !== 1080 || manifest.devicePixelRatio !== 1) {
      throw new Error(`Canonical viewport/DPR mismatch: ${JSON.stringify(manifest)}`);
    }
    if (!manifest.columnCenterLoaded || !manifest.streaming?.ready || manifest.streaming.queue !== 0) {
      throw new Error(`Seed-1 target scene did not become ready: ${JSON.stringify(manifest)}`);
    }
    if (manifest.chain?.tier !== profileCase.tier) throw new Error(`Effective tier mismatch: ${manifest.chain?.tier} != ${profileCase.tier}`);
    const shadowExpected = PRESET_EXPECTATIONS[profileCase.tier];
    const shadowTargets = manifest.chain?.shadowTargets ?? [];
    const activeShadowTargets = shadowTargets.filter((target) => target.active);
    if (manifest.chain?.shadowPreset?.effectiveMapSize !== shadowExpected.shadowMapSize
      || manifest.chain?.shadowPreset?.activeCascades !== shadowExpected.shadowCascades
      || activeShadowTargets.length !== shadowExpected.shadowCascades
      || activeShadowTargets.some((target) => target.allocatedSize?.[0] !== shadowExpected.shadowMapSize
        || target.allocatedSize?.[1] !== shadowExpected.shadowMapSize)) {
      throw new Error(`Actual shadow targets do not match ${profileCase.tier} preset: ${JSON.stringify(manifest.chain?.shadowTargets)}`);
    }
    if (profileCase.label === 'ssgi-low-forced' && !manifest.chain.ssgi) {
      throw new Error(`Forced SSGI Low is not in the actual pass chain: ${JSON.stringify(manifest.chain)}`);
    }
    if (profileCase.label === 'velocity-only' && (!manifest.chain.velocityOnlyDiagnostic || !manifest.chain.velocity || manifest.chain.ssgi || manifest.chain.ssao || manifest.chain.traa)) {
      throw new Error(`Velocity-only diagnostic chain mismatch: ${JSON.stringify(manifest.chain)}`);
    }

    console.log(`[TARGET-GPU] warm-up ${profileCase.label}/${profileCase.tier}/${profileCase.scene} #${runIndex + 1}: ${warmupSeconds}s`);
    await delay(warmupSeconds * 1000);
    await page.evaluate(() => window.__askaFrameTimeReset?.());
    const captureStarted = Date.now();
    const captureEnd = captureStarted + captureSeconds * 1000;
    const drawCounterSamples = [];
    while (Date.now() < captureEnd) {
      const remaining = captureEnd - Date.now();
      await delay(Math.max(1, Math.min(1000, remaining)));
      if (Date.now() < captureEnd) {
        const counters = await page.evaluate(() => window.__askaCounters?.() ?? null);
        if (counters) drawCounterSamples.push(counters);
      }
    }
    const captureWallMs = Date.now() - captureStarted;
    const frameWindow = await page.evaluate(() => window.__askaFrameTimeStop?.() ?? { times: [] });
    // Give EXT_disjoint_timer_query a chance to retire the final pending queries.
    await delay(1000);
    const profile = await page.evaluate(() => window.__askaProfile?.(33.333) ?? null);
    const timer = await page.evaluate(() => {
      const profile = window.__askaProfile?.(33.333);
      const gpu = profile?.gpuQuerySupport ?? null;
      return {
        available: gpu?.available ?? null,
        extension: gpu?.extension ?? null,
        pending: gpu?.pending ?? null,
        validSamples: profile?.gpuValidSamples ?? null,
        droppedSamples: profile?.gpuDroppedSamples ?? null,
        passQueries: (profile?.passes ?? []).map((pass) => ({
          name: pass.name,
          validSamples: pass.gpuSamples,
          droppedSamples: pass.gpuDropped,
          cpuCalls: pass.calls,
        })),
      };
    });
    const metrics = summarizeIntervals(frameWindow.times ?? []);
    const counters = summarizeCounters(drawCounterSamples);
    const renderer = rendererText(profile);
    const detectedTarget = identifyTarget(renderer);
    const targetIdentityMatches = gpuRequest === 'auto'
      ? detectedTarget !== null
      : detectedTarget === gpuRequest;
    const hardwareEligible = !!detectedTarget && !softwareRenderer(renderer) && targetIdentityMatches
      && metrics.frames > 0 && captureWallMs >= 59_500 && !browserErrors.length;
    const gate = targetGate(detectedTarget, profileCase.tier, metrics);
    const gateResult = !hardwareEligible
      ? 'DIAGNOSTIC_ONLY'
      : gate.result;
    const caseKey = `${profileCase.label}-${profileCase.tier}-${profileCase.scene}`;
    const filePath = path.join(outputDir, `profile-${safeSlug(caseKey)}-run-${runIndex + 1}-${captureStamp}.json`);
    baseRecord = {
      phase: '5.4.6',
      capturedAt: new Date().toISOString(),
      captureStartedAt: startedAt,
      sourceCommit,
      sourceDirty,
      version,
      captureKind: 'headed Chromium target profile; not accepted until user visual review and required three-run GPU gates pass',
      acceptanceEligible: hardwareEligible && runsPerCase >= 3,
      result: gateResult,
      case: {
        key: caseKey,
        mode: profileCase.label,
        tier: profileCase.tier,
        scene: profileCase.scene,
        run: runIndex + 1,
        expectedPreset: PRESET_EXPECTATIONS[profileCase.tier],
        diagnosticOverrides: profileCase.label === 'ssgi-low-forced'
          ? { ssgi: 'low (forced via URL)', note: 'Non-preset diagnostic; compare against baseline Low.' }
          : profileCase.label === 'velocity-only'
            ? { velocity: 'only', ssgi: 'off', ssao: 'off', traa: 'off', note: 'Non-preset diagnostic; measures velocity/depth-normal scene pass without SSGI/SSAO/TRAA.' }
            : {},
      },
      protocol: {
        seed: 1,
        viewport: [1920, 1080],
        devicePixelRatio: 1,
        headed: true,
        vsync: 'requested off via --disable-gpu-vsync; validate host/driver behavior on target machine',
        chromiumLaunchArgs: ['--no-sandbox', '--disable-frame-rate-limit', '--disable-gpu-vsync'],
        browserVersion: browser.version(),
        userAgent: await page.evaluate(() => navigator.userAgent),
        warmupSeconds: warmupSeconds,
        captureSecondsRequested: captureSeconds,
        captureWallMs,
        query: `?${params.toString()}`,
        coordinateManifest: 'docs/qa/phase-5-4-6/scene-coordinates-seed-1.json',
      },
      sceneManifest: manifest,
      gpu: {
        requested: gpuRequest,
        detectedTarget,
        identityMatchesRequest: targetIdentityMatches,
        softwareRenderer: softwareRenderer(renderer),
        rendererString: renderer,
        rendererDiagnostics: profile?.renderer ?? null,
        timerExtension: timer,
      },
      metrics,
      rendererCounters: counters,
      effectiveSettings: profile?.effectiveSettings ?? profile?.settings ?? null,
      settings: profile?.settings ?? null,
      chain: profile?.chain ?? null,
      raster: profile?.raster ?? null,
      profile,
      browserErrors,
      frameIntervalsMs: frameWindow.times ?? [],
    };
    writeFileSync(filePath, JSON.stringify(baseRecord, null, 2));
    console.log(`[TARGET-GPU] ${gateResult} ${caseKey} #${runIndex + 1}: ${metrics.averageFps?.toFixed(2) ?? 'n/a'} FPS; ${metrics.meanFrameTimeMs?.toFixed(3) ?? 'n/a'} ms mean; renderer=${renderer}`);
    return { ...baseRecord, file: path.relative(ROOT, filePath) };
  } catch (error) {
    const record = {
      phase: '5.4.6',
      capturedAt: new Date().toISOString(),
      sourceCommit,
      sourceDirty,
      version,
      acceptanceEligible: false,
      result: 'BLOCKED',
      case: { key: `${profileCase.label}-${profileCase.tier}-${profileCase.scene}`, ...profileCase, run: runIndex + 1 },
      protocol: { viewport: [1920, 1080], devicePixelRatio: 1, headed: true, warmupSeconds, captureSecondsRequested: captureSeconds },
      error: error?.stack ?? String(error),
      browserErrors,
    };
    const filePath = path.join(outputDir, `profile-${safeSlug(`${profileCase.label}-${profileCase.tier}-${profileCase.scene}`)}-run-${runIndex + 1}-${captureStamp}-blocked.json`);
    writeFileSync(filePath, JSON.stringify(record, null, 2));
    console.error(`[TARGET-GPU] BLOCKED ${profileCase.label}/${profileCase.tier}/${profileCase.scene} #${runIndex + 1}: ${error?.message ?? error}`);
    caseErrors.push({ case: profileCase, run: runIndex + 1, error: error?.message ?? String(error), file: path.relative(ROOT, filePath) });
    return { ...record, file: path.relative(ROOT, filePath) };
  } finally {
    await page.close().catch(() => {});
  }
}

function summarizeCaseRuns(records, profileCase) {
  const successful = records.filter((record) => record.case?.key === `${profileCase.label}-${profileCase.tier}-${profileCase.scene}` && record.metrics);
  const allIntervals = successful.flatMap((record) => record.frameIntervalsMs ?? []);
  const aggregateMetrics = summarizeIntervals(allIntervals);
  const identities = [...new Set(successful.map((record) => record.gpu?.detectedTarget ?? null))];
  const identity = identities.length === 1 ? identities[0] : null;
  const allEligible = successful.length === runsPerCase && successful.every((record) => record.acceptanceEligible);
  const gate = targetGate(identity, profileCase.tier, aggregateMetrics);
  const runCountPass = runsPerCase >= 3 && successful.length >= 3;
  const result = !runCountPass || !allEligible
    ? 'DIAGNOSTIC_ONLY'
    : gate.result;
  return {
    key: `${profileCase.label}-${profileCase.tier}-${profileCase.scene}`,
    mode: profileCase.label,
    tier: profileCase.tier,
    scene: profileCase.scene,
    requestedRuns: runsPerCase,
    completedRuns: successful.length,
    rendererTargets: identities,
    acceptanceEligible: allEligible && runCountPass,
    thresholdFps: gate.thresholdFps,
    result,
    metrics: aggregateMetrics,
    runFiles: records.filter((record) => record.case?.key === `${profileCase.label}-${profileCase.tier}-${profileCase.scene}`).map((record) => record.file),
  };
}

async function cleanup() {
  await browser?.close().catch(() => {});
  if (!vite) return;
  if (process.platform !== 'win32' && vite.pid) {
    try { process.kill(-vite.pid, 'SIGTERM'); } catch { vite.kill('SIGTERM'); }
  } else {
    vite.kill('SIGTERM');
  }
}

try {
  await launchPreviewAndBrowser();
  for (const profileCase of cases) {
    for (let runIndex = 0; runIndex < runsPerCase; runIndex++) {
      const record = await captureOne(profileCase, runIndex);
      runRecords.push(record);
    }
  }
  const caseSummaries = cases.map((profileCase) => summarizeCaseRuns(runRecords, profileCase));
  const hardwareGateSummaries = caseSummaries.filter((summary) => summary.thresholdFps !== null);
  const unresolvedRequiredGates = hardwareGateSummaries.filter((summary) => summary.result !== 'PASS');
  const summary = {
    phase: '5.4.6',
    capturedAt: new Date().toISOString(),
    captureClock: 'Node host UTC; not Arena user-local date',
    sourceCommit,
    sourceDirty,
    version,
    acceptanceStatement: 'Run data are measurements, not final acceptance. Required target devices/scenes/presets, three runs per case, screenshot review, and all phase gates must pass.',
    protocol: {
      browser: 'Playwright-bundled headed Chromium (or CHROMIUM_EXECUTABLE_PATH)',
      viewport: [1920, 1080],
      devicePixelRatio: 1,
      vsync: 'requested off via --disable-gpu-vsync; OS/driver confirmation remains user responsibility',
      seed: 1,
      runsPerCase,
      captureSeconds,
      warmupSeconds,
      userRequestedGpu: gpuRequest,
    },
    selectedCases: cases,
    caseSummaries,
    hardwareGateSummaries,
    caseErrors,
    overallResult: unresolvedRequiredGates.length === 0 && hardwareGateSummaries.length > 0 ? 'ALL_REPRESENTED_GATES_PASS' : 'OPEN_OR_DIAGNOSTIC',
    targetGatesRequire: [
      'GTX 1050 Low: forest/water/cave average FPS >= 30',
      'RX 9070 XT High: forest/water/cave average FPS >= 60',
      'RX 9070 XT Ultra: forest/water/cave average FPS >= 80',
    ],
    cleanupNotice: 'No screenshots/videos or historic evidence are deleted by this script.',
    runs: runRecords.map((record) => ({ file: record.file, result: record.result, case: record.case, metrics: record.metrics ?? null })),
  };
  const summaryPath = path.join(outputDir, `target-gpu-summary-${captureStamp}.json`);
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
  console.log(`[TARGET-GPU] summary: ${path.relative(ROOT, summaryPath)}`);
  console.log(`[TARGET-GPU] hardware gates represented: ${hardwareGateSummaries.length}; unresolved: ${unresolvedRequiredGates.length}`);
  if (caseErrors.length) console.log(`[TARGET-GPU] blocked cases: ${caseErrors.length}`);
  await cleanup();
  // The profiler produces evidence and reports misses; it never silently turns
  // software or incomplete runs into a gate PASS.
  process.exit(unresolvedRequiredGates.length === 0 && !caseErrors.length ? 0 : 1);
} catch (error) {
  console.error('[TARGET-GPU] FATAL:', error?.stack ?? error);
  await cleanup();
  process.exit(1);
}
