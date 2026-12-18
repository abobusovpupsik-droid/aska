import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { MaterialItemId } from '../src/game/items.ts';
import { teaBushHarvestDrops } from '../src/game/teaHarvest.ts';

// Phase 5.4.5 visual evidence. This is deliberately separate from the
// historical Phase 5.3/5.4 capture scripts and writes to a new attempt folder.
const ATTEMPT = process.env.QA_ATTEMPT ?? 'final-2026-12-07';
const SEED = 1;
const RADIUS = 1;
const OUT = path.resolve(process.env.QA_OUTPUT_DIR ?? 'docs/qa/phase-5-4-5/visual-acceptance-final');
const OUT_REL = path.relative(process.cwd(), OUT).split(path.sep).join('/');
const OVERWRITE = process.env.QA_OVERWRITE === '1';
const MERGE_REPORT = process.env.QA_MERGE_REPORT === '1';
const REPORT_FILE = 'capture-phase-5-4-5-final.json';
const VIEWPORT = { width: 960, height: 540 };
const RENDER_TIER = 'medium';
const SSGI = 'off';
const LIGHT_MODE = 'low';
const DAY_TIME = 0.34;

if (existsSync(OUT) && !OVERWRITE) {
  const existingEntries = readdirSync(OUT);
  const allowedFreshStartEvidence = new Set(['00-empty-start-help-overlay.png', '00-empty-start-report.json']);
  const unexpected = existingEntries.filter((entry) => !allowedFreshStartEvidence.has(entry));
  if (unexpected.length > 0) {
    throw new Error(`Refusing to overwrite evidence in ${OUT}; pass QA_OVERWRITE=1 only for an intentional recapture: ${unexpected.join(', ')}`);
  }
}
mkdirSync(OUT, { recursive: true });

const scenes = [
  {
    key: 'river-bank-channel',
    file: '01-river-bank-channel.png',
    description: 'Seed-1 inland temperate river with its current-source 3-block channel and two dry Sand cells on each bank; live voxel and cross-section witnesses are checked from a clear east-bank view.',
    pose: { x: 430, y: 25, z: -1804, yaw: Math.PI / 2, pitch: -0.45 },
    renderRadius: 1,
    minimumChunks: 1,
    warmupTimeoutMs: 180000,
    warmPoints: [
      { x: 430, z: -1804 }, { x: 421, z: -1804 },
      { x: 418, z: -1804 }, { x: 419, z: -1804 },
      { x: 423, z: -1804 }, { x: 424, z: -1804 },
    ],
    blocks: [
      { label: 'river Water core', x: 421, y: 20, z: -1804, id: 12 },
      { label: 'left Sand bank cell 1/2', x: 419, y: 19, z: -1804, id: 4 },
      { label: 'left Sand bank cell 2/2', x: 418, y: 19, z: -1804, id: 4 },
      { label: 'right Sand bank cell 1/2', x: 423, y: 20, z: -1804, id: 4 },
      { label: 'right Sand bank cell 2/2', x: 424, y: 21, z: -1804, id: 4 },
    ],
    biomePoint: { x: 421, z: -1804 },
    expectedClimate: { id: 'temperate', min: 0.75 },
    waterPoint: { x: 421, z: -1804 },
    riverCrossSection: { centerX: 421, centerZ: -1804, axis: 'x', minWidth: 2, maxWidth: 4, bankId: 4 },
  },
  {
    key: 'non-mountain-slope',
    file: '02-non-mountain-slope.png',
    description: 'Seed-1 dry non-mountain grass grade rises 8 blocks across 32 columns with adjacent steps no steeper than 45 degrees.',
    pose: { x: -3850, y: 21, z: -4066, yaw: -Math.PI / 2, pitch: -0.25 },
    fov: 60,
    renderRadius: 1,
    minimumChunks: 1,
    warmupTimeoutMs: 180000,
    warmPoints: [
      { x: -3850, z: -4066 }, { x: -3834, z: -4066 }, { x: -3818, z: -4066 },
    ],
    slopeProfile: {
      from: { x: -3850, z: -4066 }, to: { x: -3818, z: -4066 },
      maxAngle: 45, maxMountain: 0.20,
    },
  },
  {
    key: 'mountain-stone-slope',
    file: '03-mountain-stone-slope.png',
    description: 'Current-source seed-1 high-mountain Stone shoulder; four exposed faces and the mountain overlay are checked in a single live column.',
    pose: { x: -15092, y: 54, z: -13328, yaw: -0.60, pitch: -0.18 },
    renderRadius: 1,
    minimumChunks: 1,
    warmupTimeoutMs: 90000,
    warmPoints: [
      { x: -15092, z: -13328 }, { x: -15085, z: -13344 },
      { x: -15099, z: -13334 }, { x: -15100, z: -13317 }, { x: -15084, z: -13326 },
    ],
    blocks: [
      { label: 'exposed Stone mountain low shoulder', x: -15085, y: 38, z: -13344, id: 3 },
      { label: 'exposed Stone mountain crest', x: -15099, y: 48, z: -13334, id: 3 },
      { label: 'exposed Stone high slope', x: -15100, y: 45, z: -13317, id: 3 },
      { label: 'exposed Stone ridge face', x: -15084, y: 45, z: -13326, id: 3 },
    ],
    biomePoint: { x: -15092, z: -13328 },
    mountainProfile: [
      { x: -15085, z: -13344 }, { x: -15099, z: -13334 },
      { x: -15100, z: -13317 }, { x: -15084, z: -13326 },
    ],
    mountainMin: 0.90,
    mountainMinGround: 34,
  },
  {
    key: 'asian-cutout-flora-tea-bush',
    file: '04-asian-cutout-flora-tea-bush.png',
    description: 'Seed-1 Asian pond-bank view framing a naturally placed TeaBush with a nearby Asian Iris and Fern across the water; live block IDs and Asian weight are checked.',
    pose: { x: -13049, y: 28, z: -9685, yaw: -Math.PI, pitch: -0.69 },
    fov: 50,
    renderRadius: 1,
    minimumChunks: 1,
    warmupTimeoutMs: 90000,
    warmPoints: [
      { x: -13049, z: -9685 }, { x: -13049, z: -9680 },
      { x: -13055, z: -9677 }, { x: -13045, z: -9676 },
    ],
    blocks: [
      { label: 'TeaBush on Asian grass', x: -13049, y: 25, z: -9680, id: 89 },
      { label: 'Asian Iris cutout', x: -13055, y: 24, z: -9677, id: 94 },
      { label: 'Asian Fern cutout', x: -13045, y: 24, z: -9676, id: 95 },
    ],
    verticalPlant: { kind: 'TeaBush', x: -13049, z: -9680, baseY: 25, expectedId: 89, minHeight: 1, maxHeight: 1 },
    biomePoint: { x: -13049, z: -9680 },
    expectedRegion: { id: 'asian', min: 0.90 },
  },
  {
    key: 'asian-magnolia-sakura',
    file: '05-asian-magnolia-sakura.png',
    description: 'Seed-1 Asian grove framing a natural Sakura and nearby Magnolia; both live trunks/leaves and Asian weights are checked from one loaded terrain column.',
    pose: { x: -12771, y: 22, z: -9719, yaw: 2.717, pitch: -0.10 },
    fov: 60,
    renderRadius: 1,
    minimumChunks: 1,
    warmupTimeoutMs: 90000,
    warmPoints: [
      { x: -12771, z: -9719 }, { x: -12780, z: -9699 }, { x: -12776, z: -9708 },
    ],
    trees: [
      { kind: 'sakura', root: { x: -12780, z: -9699 }, baseY: 18, barkId: 20, leafId: 13, leafWitness: { x: -12780, y: 19, z: -9700 } },
      { kind: 'magnolia', root: { x: -12776, z: -9708 }, baseY: 18, barkId: 87, leafId: 88, leafWitness: { x: -12778, y: 20, z: -9709 } },
    ],
    biomePoint: { x: -12780, z: -9699 },
    expectedRegion: { id: 'asian', min: 0.90 },
  },
  {
    key: 'rainbow-tree-ground-flora',
    file: '06-rainbow-white-trunk-ground-flora.png',
    description: 'Seed-1 Rainbow grove with a light neutral LogRainbow trunk, Rainbow foliage, Rainbow Bloom and Prism Grass; all live tree/plant witnesses share one loaded column.',
    pose: { x: -365, y: 26, z: -15917, yaw: -0.708, pitch: -0.02 },
    fov: 52,
    renderRadius: 1,
    minimumChunks: 1,
    warmupTimeoutMs: 90000,
    warmPoints: [
      { x: -365, z: -15917 }, { x: -355, z: -15927 },
      { x: -359, z: -15924 }, { x: -357, z: -15928 },
    ],
    blocks: [
      { label: 'Rainbow Bloom cutout', x: -359, y: 24, z: -15924, id: 96 },
      { label: 'Prism Grass cutout', x: -357, y: 23, z: -15928, id: 97 },
    ],
    tree: { kind: 'rainbow', root: { x: -355, z: -15927 }, baseY: 22, barkId: 92, leafId: 93, leafWitness: { x: -355, y: 24, z: -15928 } },
    biomePoint: { x: -355, z: -15927 },
    expectedRegion: { id: 'rainbow', min: 0.90 },
    rainbowSpectrumTimes: [0, 8],
  },
  {
    key: 'rainbow-water-banks',
    file: '07-rainbow-pond-two-cell-sand-banks.png',
    description: 'Seed-1 Rainbow-weighted natural pond, viewed from its dry east bank; the 13×16 Water body, fully connected shore, two-cell Sand ring and live surface are checked.',
    pose: { x: -334, y: 22, z: -15927, yaw: 1.326, pitch: -0.65 },
    fov: 60,
    renderRadius: 1,
    minimumChunks: 1,
    warmupTimeoutMs: 90000,
    warmPoints: [
      { x: -334, z: -15927 }, { x: -338, z: -15933 },
      { x: -338, z: -15928 }, { x: -336, z: -15928 },
      { x: -335, z: -15928 }, { x: -338, z: -15925 },
      { x: -338, z: -15924 },
    ],
    blocks: [
      { label: 'Rainbow pond Water', x: -338, y: 20, z: -15928, id: 12 },
      { label: 'pond Water edge', x: -337, y: 20, z: -15928, id: 12 },
      { label: 'east Sand bank cell 1/2', x: -336, y: 20, z: -15928, id: 4 },
      { label: 'east Sand bank cell 2/2', x: -335, y: 20, z: -15928, id: 4 },
      { label: 'north Sand bank cell 1/2', x: -338, y: 20, z: -15925, id: 4 },
      { label: 'north Sand bank cell 2/2', x: -338, y: 20, z: -15924, id: 4 },
    ],
    biomePoint: { x: -338, z: -15928 },
    expectedRegion: { id: 'rainbow', min: 0.95 },
    waterPoint: { x: -338, z: -15928 },
    waterBody: { centerX: -338, centerZ: -15928, radius: 16, minWidth: 2, minDepth: 2, minCells: 4, minSandBankWidth: 2 },
  },
  {
    key: 'asian-smooth-transition',
    file: '08-smooth-asian-transition.png',
    description: 'Seed-1 dry, mountain-free Asian regional boundary; the camera faces from low to high regional weight along a smooth current-source cross-section.',
    pose: { x: -11328, y: 19, z: -8820, yaw: -Math.PI / 2, pitch: -0.28 },
    renderRadius: 1,
    minimumChunks: 1,
    warmupTimeoutMs: 120000,
    warmPoints: [
      { x: -11328, z: -8820 }, { x: -11320, z: -8820 }, { x: -11312, z: -8820 },
    ],
    transition: { id: 'asian', from: { x: -11422, z: -8820 }, to: { x: -11294, z: -8820 }, step: 8 },
  },
  {
    key: 'rainbow-smooth-transition',
    file: '09-smooth-rainbow-transition.png',
    description: 'Seed-1 dry, mountain-free Rainbow regional boundary; the camera faces east from low toward high regional weight.',
    pose: { x: -448, y: 23, z: -15986, yaw: -Math.PI / 2, pitch: -0.28 },
    renderRadius: 1,
    minimumChunks: 1,
    warmupTimeoutMs: 120000,
    warmPoints: [
      { x: -448, z: -15986 }, { x: -440, z: -15983 }, { x: -416, z: -15986 },
    ],
    transition: { id: 'rainbow', from: { x: -448, z: -15986 }, to: { x: -360, z: -15986 }, step: 8 },
  },
];

const requestedSceneKeys = (process.env.QA_SCENES ?? '').split(',').map((key) => key.trim()).filter(Boolean);
const selectedSceneKeys = new Set(requestedSceneKeys.length ? requestedSceneKeys : scenes.map((scene) => scene.key));
const unknownSceneKeys = [...selectedSceneKeys].filter((key) => !scenes.some((scene) => scene.key === key));
if (unknownSceneKeys.length) throw new Error(`Unknown QA_SCENES keys: ${unknownSceneKeys.join(', ')}`);
const scenesToCapture = scenes.filter((scene) => selectedSceneKeys.has(scene.key));
const fullSceneSetRequested = scenesToCapture.length === scenes.length;

const report = {
  phase: '5.4.5',
  attempt: ATTEMPT,
  scope: fullSceneSetRequested ? 'full-acceptance' : 'diagnostic-subset-not-acceptance',
  runRequestedScenes: scenesToCapture.map((scene) => scene.key),
  requestedScenes: scenesToCapture.map((scene) => scene.key),
  outputDirectory: OUT_REL,
  seed: SEED,
  renderRadiusChunks: RADIUS,
  viewport: VIEWPORT,
  timeOfDay: DAY_TIME,
  renderTier: RENDER_TIER,
  ssgi: SSGI,
  lightMode: LIGHT_MODE,
  captureMechanism: 'Vite development server from current source + __askaSetCam + normal RAF/worker streaming + live World/terrain/biome/water witnesses + Playwright screenshots; Rainbow spectrum frames hold the production uWindTime/uTime uniforms at 0 and 8 seconds',
  startedAt: new Date().toISOString(),
  scenes: [],
  teaLeafDropWitness: {
    itemId: MaterialItemId.TeaLeaf,
    expectedItemId: 333,
    bundle: teaBushHarvestDrops(-13049, 25, -9680, SEED),
    pass: MaterialItemId.TeaLeaf === 333 && teaBushHarvestDrops(-13049, 25, -9680, SEED).some((drop) => drop.id === 333),
  },
  browserErrors: [],
};
if (MERGE_REPORT) {
  const priorPath = path.join(OUT, REPORT_FILE);
  if (!existsSync(priorPath)) throw new Error(`QA_MERGE_REPORT=1 requires an existing report at ${priorPath}`);
  const previous = JSON.parse(readFileSync(priorPath, 'utf8'));
  if (previous.phase !== '5.4.5' || previous.seed !== SEED || previous.attempt !== ATTEMPT
    || previous.outputDirectory !== OUT_REL) {
    throw new Error(`Refusing to merge an unrelated report: ${priorPath}`);
  }
  const preserved = new Map();
  for (const scene of previous.scenes ?? []) {
    if (scene.status === 'PASS' && !selectedSceneKeys.has(scene.key)) preserved.set(scene.key, scene);
  }
  report.scenes = [...preserved.values()];
  report.startedAt = previous.startedAt ?? report.startedAt;
  report.mergedRuns = [
    ...(previous.mergedRuns ?? []),
    { requestedScenes: previous.runRequestedScenes ?? previous.requestedScenes ?? [], finishedAt: previous.finishedAt ?? null },
  ];
}
const errors = new Set();
let server;
let browser;
let context;
let page;
let previewPort = null;
let currentSeed = SEED;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (n) => Math.round(n);

function writeReport() {
  report.browserErrors = [...errors];
  writeFileSync(path.join(OUT, REPORT_FILE), JSON.stringify(report, null, 2));
}

function comparePngRoi(firstPath, secondPath, roi) {
  const a = PNG.sync.read(readFileSync(firstPath));
  const b = PNG.sync.read(readFileSync(secondPath));
  if (a.width !== b.width || a.height !== b.height) throw new Error('Spectrum frames have different image dimensions');
  const x0 = Math.max(0, roi.x), y0 = Math.max(0, roi.y);
  const x1 = Math.min(a.width, roi.x + roi.width), y1 = Math.min(a.height, roi.y + roi.height);
  let absolute = 0;
  let changed8 = 0;
  let changed16 = 0;
  let pixels = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * a.width + x) * 4;
      const dr = Math.abs(a.data[i] - b.data[i]);
      const dg = Math.abs(a.data[i + 1] - b.data[i + 1]);
      const db = Math.abs(a.data[i + 2] - b.data[i + 2]);
      const mean = (dr + dg + db) / 3;
      absolute += dr + dg + db;
      if (mean >= 8) changed8++;
      if (mean >= 16) changed16++;
      pixels++;
    }
  }
  const channels = pixels * 3;
  return {
    roi: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
    pixels,
    meanAbsRgbNormalized: Number((absolute / Math.max(1, channels * 255)).toFixed(5)),
    changedPixelFractionOver8: Number((changed8 / Math.max(1, pixels)).toFixed(5)),
    changedPixelFractionOver16: Number((changed16 / Math.max(1, pixels)).toFixed(5)),
  };
}

async function captureRainbowSpectrumFrames(scene) {
  await page.evaluate(() => {
    const game = window.__game;
    const flora = game?.flora;
    const wind = game?.wind;
    if (!flora?.material?.uniforms?.uTime || !wind?.uniforms?.uWindTime) {
      throw new Error('Production FloraLayer/WindState spectrum clocks are unavailable');
    }
    window.__qaSpectrumState = {
      flora,
      wind,
      floraUpdate: flora.update,
      windUpdate: wind.update,
    };
    window.__qaSpectrumTime = 0;
    flora.update = function () {
      const state = window.__qaSpectrumState;
      return state.floraUpdate.call(this, window.__qaSpectrumTime);
    };
    wind.update = function (dt) {
      const state = window.__qaSpectrumState;
      const result = state.windUpdate.call(this, dt);
      this.uniforms.uWindTime.value = window.__qaSpectrumTime;
      return result;
    };
  });

  const captures = [];
  try {
    for (const time of scene.rainbowSpectrumTimes) {
      const clocks = await page.evaluate(async (forcedTime) => {
        window.__qaSpectrumTime = forcedTime;
        const game = window.__game;
        game.wind.uniforms.uWindTime.value = forcedTime;
        game.flora.update(forcedTime);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return {
          windTime: game.wind.uniforms.uWindTime.value,
          floraTime: game.flora.material.uniforms.uTime.value,
          elapsed: game.elapsed,
        };
      }, time);
      const file = `05-rainbow-spectrum-time-${time}.png`;
      const outputPath = path.join(OUT, file);
      if (existsSync(outputPath) && !OVERWRITE) throw new Error(`Refusing to overwrite spectrum frame: ${outputPath}`);
      await page.screenshot({ path: outputPath, fullPage: false, timeout: 120000, animations: 'disabled' });
      const bytes = readFileSync(outputPath);
      captures.push({
        time,
        path: path.relative(process.cwd(), outputPath).split(path.sep).join('/'),
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        clocks,
      });
    }
  } finally {
    await page.evaluate(() => {
      const state = window.__qaSpectrumState;
      if (!state) return;
      state.flora.update = state.floraUpdate;
      state.wind.update = state.windUpdate;
      delete window.__qaSpectrumState;
      delete window.__qaSpectrumTime;
    });
  }

  const first = path.join(OUT, path.basename(captures[0].path));
  const second = path.join(OUT, path.basename(captures[1].path));
  return {
    requestedTimes: scene.rainbowSpectrumTimes,
    captures,
    pixelDelta: comparePngRoi(first, second, { x: 250, y: 60, width: 460, height: 390 }),
  };
}

async function ensureSeed(seed, forceReload = false) {
  if (seed === currentSeed && !forceReload) return;
  currentSeed = seed;
  await page.goto(`http://127.0.0.1:${previewPort}/index.html?autostart=1&seed=${seed}&radius=${RADIUS}&tier=${RENDER_TIER}&ssgi=${SSGI}&light=${LIGHT_MODE}`, {
    waitUntil: 'load', timeout: 120000,
  });
  await page.waitForFunction(() => !!window.__game && !!document.querySelector('canvas') &&
    typeof window.__askaSetCam === 'function' && typeof window.__askaSetTimeOfDay === 'function', null, { timeout: 120000 });
  await page.evaluate(() => {
    document.getElementById('lock-overlay')?.classList.add('hidden');
    document.querySelector('.aska-menu')?.classList.remove('open');
  });
}

async function warmScene(expected, points, maxMs = 60000, minimumChunks = 8, requireStreamDrained = false) {
  const started = Date.now();
  let settled = false;
  let waitError = null;
  try {
    await page.waitForFunction(({ expected: target, points: required, minimumChunks: minimum, requireStreamDrained: requireDrained }) => {
      const g = window.__game;
      const pos = document.getElementById('pos')?.textContent ?? '';
      const m = pos.match(/x\s+([\d.-]+)\s*·\s*y\s+([\d.-]+)\s*·\s*z\s+([\d.-]+)/);
      const hud = m ? { x: Number(m[1]), z: Number(m[3]) } : null;
      const centerLoaded = !!g && g.world.hasColumn(Math.floor(g.camera.position.x / 32), Math.floor(g.camera.position.z / 32));
      const targetsLoaded = required.every(({ x, z }) => g && g.world.hasColumn(Math.floor(x / 32), Math.floor(z / 32)));
      const enoughWorld = !!g && g.world.stats.chunks >= minimum;
      const streamDrained = !!g && g.streamingProgress.queue === 0 && (g.chunkManager.completed?.length ?? 0) === 0;
      return !!hud && Math.abs(hud.x - target.x) <= 0.51 && Math.abs(hud.z - target.z) <= 0.51 &&
        centerLoaded && targetsLoaded && enoughWorld && (!requireDrained || streamDrained);
    }, { expected, points, minimumChunks, requireStreamDrained }, { timeout: maxMs, polling: 250 });
    settled = true;
  } catch (error) {
    waitError = String(error?.message ?? error);
  }
  const state = await page.evaluate(({ expected: target, points: required }) => {
    const g = window.__game;
    const pos = document.getElementById('pos')?.textContent ?? '';
    const m = pos.match(/x\s+([\d.-]+)\s*·\s*y\s+([\d.-]+)\s*·\s*z\s+([\d.-]+)/);
    const hud = m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : null;
    const centerLoaded = !!g && g.world.hasColumn(Math.floor(g.camera.position.x / 32), Math.floor(g.camera.position.z / 32));
    const loaded = required.map(({ x, z }) => ({ x, z, loaded: !!g && g.world.hasColumn(Math.floor(x / 32), Math.floor(z / 32)) }));
    const hudOk = !!hud && Math.abs(hud.x - target.x) <= 0.51 && Math.abs(hud.z - target.z) <= 0.51;
    const queue = g?.streamingProgress?.queue ?? null;
    const pending = g?.chunkManager?.pending?.length ?? null;
    const inflight = g?.chunkManager?.inflight?.size ?? null;
    const completed = g?.chunkManager?.completed?.length ?? null;
    const streamDrained = queue === 0 && completed === 0;
    return { hud, hudOk, centerLoaded, loaded, allPointsLoaded: loaded.every((p) => p.loaded), chunks: g?.world?.stats?.chunks ?? null, queue, pending, inflight, completed, streamDrained };
  }, { expected, points });
  return { settled, elapsedMs: Date.now() - started, waitError, minimumChunks, enoughWorld: (state.chunks ?? 0) >= minimumChunks, ...state };
}

async function captureScene(scene) {
  const sceneSeed = scene.seed ?? SEED;
  await ensureSeed(sceneSeed, scene.reloadBefore ?? sceneSeed !== currentSeed);
  const expectedHudXZ = { x: round(scene.pose.x), z: round(scene.pose.z) };
  const targetPoints = scene.warmPoints ?? [];
  const renderRadius = scene.renderRadius ?? RADIUS;
  const minimumChunks = scene.minimumChunks ?? 8;
  const before = await page.evaluate(() => ({
    chunks: window.__game?.world?.stats?.chunks ?? null,
    queue: window.__game?.streamingProgress?.queue ?? null,
  }));
  const result = {
    key: scene.key,
    file: scene.file,
    seed: sceneSeed,
    description: scene.description,
    cameraRequested: { ...scene.pose },
    renderRadiusChunks: renderRadius,
    minimumWorldChunks: minimumChunks,
    expectedHudXZ,
    warmPoints: targetPoints,
    timeOfDay: DAY_TIME,
    before,
    status: 'started',
  };

  console.log(`\n=== ${scene.file} ===`);
  console.log(`camera x=${scene.pose.x}, y=${scene.pose.y}, z=${scene.pose.z}, yaw=${scene.pose.yaw}, pitch=${scene.pose.pitch}; seed=${sceneSeed}`);
  try {
    await page.evaluate(({ pose, timeOfDay, renderRadius: radius, fov }) => {
      const game = window.__game;
      if (window.__qaDefaultFov === undefined) window.__qaDefaultFov = game.camera.fov;
      game.camera.fov = Number.isFinite(fov) ? fov : window.__qaDefaultFov;
      game.camera.updateProjectionMatrix();
      const overlay = document.getElementById('lock-overlay');
      if (overlay) overlay.classList.add('hidden');
      const menu = document.querySelector('.aska-menu');
      if (menu) menu.classList.remove('open');
      window.__askaSetTimeOfDay?.(timeOfDay);
      // Test-only direct setting avoids setRadius()'s origin-relative pending filter;
      // the production update() then performs the normal player-relative streaming.
      window.__game.chunkManager.radius = radius;
      window.__askaSetCam(pose.x, pose.y, pose.z, pose.yaw, pose.pitch);
    }, { pose: scene.pose, timeOfDay: DAY_TIME, renderRadius, fov: scene.fov });

    const maxWarmupMs = scene.warmupTimeoutMs ?? (renderRadius === 1 ? 80000 : 120000);
    result.warmup = await warmScene(expectedHudXZ, targetPoints, maxWarmupMs, minimumChunks, scene.requireStreamDrained ?? false);
    if (!result.warmup.settled) {
      result.warmupWarning = 'HUD or one/more target columns did not settle within the bounded warmup window';
      console.warn(`Warmup incomplete after ${result.warmup.elapsedMs}ms: HUD=${result.warmup.hudOk}; center=${result.warmup.centerLoaded}; points=${result.warmup.allPointsLoaded}; chunks=${result.warmup.chunks}/${minimumChunks}`);
    }

    await page.evaluate(() => {
      for (const id of ['lock-overlay', 'crosshair', 'break-progress', 'fps']) {
        document.getElementById(id)?.classList.add('hidden');
      }
      document.querySelector('.aska-menu')?.classList.remove('open');
    });
    await wait(200);

    const state = await page.evaluate(({ expected, points, scene }) => {
      const g = window.__game;
      const posText = document.getElementById('pos')?.textContent ?? '';
      const m = posText.match(/x\s+([\d.-]+)\s*·\s*y\s+([\d.-]+)\s*·\s*z\s+([\d.-]+)/);
      const overlay = document.getElementById('lock-overlay');
      const menu = document.querySelector('.aska-menu');
      const parsed = m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : null;
      const col = (x, z) => g.world.hasColumn(Math.floor(x / 32), Math.floor(z / 32));
      const blockId = (x, y, z) => g.world.getBlockWorld(x, y, z) & 0x7f;
      const sampleAt = (x, z) => {
        const s = g.terrain.biomeSampleAt(x, z);
        return {
          primary: s.primary,
          climateWeights: s.weights,
          regionalWeights: s.regionalWeights,
          mountain: s.mountain,
          snowline: s.snowline,
          ground: g.terrain.groundHeightAt(x, z),
          water: g.terrain.waterLevelAt(x, z),
        };
      };
      const loadedPoints = points.map((p) => ({ ...p, chunk: [Math.floor(p.x / 32), Math.floor(p.z / 32)], loaded: col(p.x, p.z) }));
      const blockChecks = (scene.blocks ?? []).map((b) => ({
        ...b,
        loaded: col(b.x, b.z),
        worldId: blockId(b.x, b.y, b.z),
        terrainId: g.terrain.blockAtWithTrees(b.x, b.y, b.z) & 0x7f,
      }));
      const treeSpecs = scene.trees ?? (scene.tree ? [scene.tree] : []);
      const treeWitnesses = treeSpecs.map((t) => {
        const trunkId = blockId(t.root.x, t.baseY, t.root.z);
        const leafPoint = t.leafWitness;
        const leafTerrainId = leafPoint ? g.terrain.blockAtWithTrees(leafPoint.x, leafPoint.y, leafPoint.z) & 0x7f : null;
        return {
          kind: t.kind,
          root: t.root,
          baseY: t.baseY,
          barkIdExpected: t.barkId,
          barkIdActual: trunkId,
          leafIdExpected: t.leafId,
          leafWitness: leafPoint ? { ...leafPoint, terrainId: leafTerrainId } : null,
          rootColumnLoaded: col(t.root.x, t.root.z),
          biome: sampleAt(t.root.x, t.root.z),
        };
      });
      let biomeWitness = null;
      if (scene.biomePoint) biomeWitness = { point: scene.biomePoint, ...sampleAt(scene.biomePoint.x, scene.biomePoint.z) };
      let transitionWitness = null;
      if (scene.transition) {
        const { id, from, to, step } = scene.transition;
        const dx = Math.sign(to.x - from.x) * step || 0;
        const dz = Math.sign(to.z - from.z) * step || 0;
        const count = Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z)) / step;
        const samples = [];
        for (let i = 0; i <= count; i++) {
          const x = from.x + dx * i, z = from.z + dz * i;
          const s = sampleAt(x, z);
          samples.push({ x, z, primary: s.primary, climateWeights: s.climateWeights, regionalWeights: s.regionalWeights, weight: s.regionalWeights[id], ground: s.ground, water: s.water, mountain: s.mountain, snowline: s.snowline });
        }
        const weights = samples.map((s) => s.weight);
        const steps = weights.slice(1).map((w, i) => Math.abs(w - weights[i]));
        transitionWitness = {
          id, samples,
          startWeight: weights[0], endWeight: weights.at(-1),
          monotonicIncreasing: weights.slice(1).every((w, i) => w >= weights[i] - 0.015),
          maxAdjacentWeightStep: Math.max(...steps),
          groundRange: [Math.min(...samples.map((s) => s.ground)), Math.max(...samples.map((s) => s.ground))],
          wetSamples: samples.filter((s) => s.water >= s.ground).length,
          maxMountain: Math.max(...samples.map((s) => s.mountain)),
        };
      }
      let mountainWitness = null;
      if (scene.mountainProfile) {
        mountainWitness = {
          samples: scene.mountainProfile.map((p) => ({
            point: p, ...sampleAt(p.x, p.z),
            surfaceBlockId: g.terrain.baseBlockAt(p.x, g.terrain.groundHeightAt(p.x, p.z), p.z) & 0x7f,
          })),
        };
      }
      let waterWitness = null;
      if (scene.waterPoint) {
        const { x, z } = scene.waterPoint;
        waterWitness = {
          point: scene.waterPoint,
          ground: g.terrain.groundHeightAt(x, z),
          waterLevel: g.terrain.waterLevelAt(x, z),
          terrainBlockId: g.terrain.blockAtWithTrees(x, g.terrain.waterLevelAt(x, z), z) & 0x7f,
          liveSurfaceTop: g.water.waterTopAt(x, z),
          regionalWeights: g.terrain.biomeSampleAt(x, z).regionalWeights,
        };
      }
      let waterBodyWitness = null;
      if (scene.waterBody) {
        const { centerX, centerZ, radius, minWidth, minDepth } = scene.waterBody;
        const size = radius * 2 + 1;
        const mask = new Uint8Array(size * size);
        for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
          const wx = centerX - radius + x, wz = centerZ - radius + z;
          if (g.terrain.waterLevelAt(wx, wz) > g.terrain.groundHeightAt(wx, wz)) mask[z * size + x] = 1;
        }
        const centerIndex = radius * size + radius;
        const visited = new Uint8Array(mask.length), queue = [centerIndex], cells = [];
        if (mask[centerIndex]) visited[centerIndex] = 1;
        while (queue.length) {
          const index = queue.pop(), x = index % size, z = Math.floor(index / size);
          cells.push({ x: x - radius, z: z - radius });
          for (const next of [x > 0 ? index - 1 : -1, x + 1 < size ? index + 1 : -1,
            z > 0 ? index - size : -1, z + 1 < size ? index + size : -1]) {
            if (next >= 0 && mask[next] && !visited[next]) { visited[next] = 1; queue.push(next); }
          }
        }
        const bounds = cells.length ? {
          minX: Math.min(...cells.map((p) => p.x)), maxX: Math.max(...cells.map((p) => p.x)),
          minZ: Math.min(...cells.map((p) => p.z)), maxZ: Math.max(...cells.map((p) => p.z)),
        } : null;
        const directions = [{ dx: 1, dz: 0 }, { dx: -1, dz: 0 }, { dx: 0, dz: 1 }, { dx: 0, dz: -1 }];
        const surfaceIdAt = (x, z) => {
          const wx = centerX + x, wz = centerZ + z, ground = g.terrain.groundHeightAt(wx, wz);
          return g.terrain.baseBlockAt(wx, ground, wz) & 0x7f;
        };
        const shoreline = [];
        for (const cell of cells) for (const direction of directions) {
          const firstX = cell.x + direction.dx, firstZ = cell.z + direction.dz;
          const inBounds = Math.abs(firstX) <= radius && Math.abs(firstZ) <= radius;
          const firstIndex = (firstZ + radius) * size + firstX + radius;
          if (inBounds && mask[firstIndex]) continue;
          const secondX = firstX + direction.dx, secondZ = firstZ + direction.dz;
          shoreline.push({
            wetCell: cell,
            direction: { dx: direction.dx, dz: direction.dz },
            firstBank: { x: firstX, z: firstZ, surfaceBlockId: surfaceIdAt(firstX, firstZ) },
            secondBank: { x: secondX, z: secondZ, surfaceBlockId: surfaceIdAt(secondX, secondZ) },
          });
        }
        const firstRingSand = shoreline.filter((edge) => edge.firstBank.surfaceBlockId === 4).length;
        const secondRingSand = shoreline.filter((edge) => edge.secondBank.surfaceBlockId === 4).length;
        waterBodyWitness = {
          centerWet: !!mask[centerIndex], cells: cells.length, bounds,
          width: bounds ? bounds.maxX - bounds.minX + 1 : 0,
          depth: bounds ? bounds.maxZ - bounds.minZ + 1 : 0,
          minWidth, minDepth, minCells: scene.waterBody.minCells,
          shorelineEdges: shoreline.length,
          firstRingSand, secondRingSand,
          firstRingNonSand: shoreline.filter((edge) => edge.firstBank.surfaceBlockId !== 4),
          secondRingNonSand: shoreline.filter((edge) => edge.secondBank.surfaceBlockId !== 4),
          minSandBankWidth: scene.waterBody.minSandBankWidth ?? 2,
        };
      }
      let riverCrossSectionWitness = null;
      if (scene.riverCrossSection) {
        const { centerX, centerZ, axis, minWidth, maxWidth, bankId } = scene.riverCrossSection;
        const isWet = (offset) => {
          const x = centerX + (axis === 'x' ? offset : 0);
          const z = centerZ + (axis === 'z' ? offset : 0);
          return g.terrain.waterLevelAt(x, z) > g.terrain.groundHeightAt(x, z);
        };
        let start = 0, end = 0;
        while (start > -16 && isWet(start - 1)) start--;
        while (end < 16 && isWet(end + 1)) end++;
        const banks = [start - 1, start - 2, end + 1, end + 2].map((offset) => {
          const x = centerX + (axis === 'x' ? offset : 0);
          const z = centerZ + (axis === 'z' ? offset : 0);
          const ground = g.terrain.groundHeightAt(x, z);
          return { offset, x, z, ground, water: g.terrain.waterLevelAt(x, z), surfaceBlockId: g.terrain.baseBlockAt(x, ground, z) & 0x7f };
        });
        riverCrossSectionWitness = { centerX, centerZ, axis, start, end, width: end - start + 1, minWidth, maxWidth, bankId, banks };
      }
      let slopeWitness = null;
      if (scene.slopeProfile) {
        const { from, to, maxAngle, maxMountain } = scene.slopeProfile;
        const dx = Math.sign(to.x - from.x), dz = Math.sign(to.z - from.z);
        const count = Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z));
        const samples = [];
        for (let i = 0; i <= count; i++) {
          const x = from.x + dx * i, z = from.z + dz * i;
          const sample = g.terrain.biomeSampleAt(x, z), ground = g.terrain.groundHeightAt(x, z);
          samples.push({ x, z, ground, mountain: sample.mountain, water: g.terrain.waterLevelAt(x, z) });
        }
        const angles = samples.slice(1).map((sample, i) => Math.atan2(Math.abs(sample.ground - samples[i].ground), 1) * 180 / Math.PI);
        slopeWitness = {
          samples,
          heightRange: [Math.min(...samples.map((sample) => sample.ground)), Math.max(...samples.map((sample) => sample.ground))],
          maxAdjacentDelta: Math.max(0, ...samples.slice(1).map((sample, i) => Math.abs(sample.ground - samples[i].ground))),
          maxAngle: Math.max(0, ...angles),
          maxMountain: Math.max(...samples.map((sample) => sample.mountain)),
          wetSamples: samples.filter((sample) => sample.water >= sample.ground).length,
          allowedMaxAngle: maxAngle,
          allowedMaxMountain: maxMountain,
        };
      }
      let verticalPlantWitness = null;
      if (scene.verticalPlant) {
        const p = scene.verticalPlant;
        let height = 0;
        while (height <= p.maxHeight && blockId(p.x, p.baseY + height, p.z) === p.expectedId) height++;
        verticalPlantWitness = {
          kind: p.kind, point: { x: p.x, z: p.z }, baseY: p.baseY,
          expectedId: p.expectedId, height, blockAbove: blockId(p.x, p.baseY + height, p.z),
        };
      }
      return {
        hudPos: posText,
        hudParsed: parsed,
        overlayExists: !!overlay,
        overlayHidden: overlay ? overlay.classList.contains('hidden') : false,
        menuExists: !!menu,
        menuOpen: menu ? menu.classList.contains('open') : false,
        crosshairHidden: document.getElementById('crosshair')?.classList.contains('hidden') ?? false,
        breakProgressHidden: document.getElementById('break-progress')?.classList.contains('hidden') ?? false,
        fpsHidden: document.getElementById('fps')?.classList.contains('hidden') ?? false,
        petalWitness: g.sakuraPetals ? { visible: g.sakuraPetals.mesh.visible, count: g.sakuraPetals.liveCount, enabled: g.sakuraPetals.enabled } : null,
        camera: { x: g.camera.position.x, y: g.camera.position.y, z: g.camera.position.z, yaw: g.camera.rotation.y, pitch: g.camera.rotation.x, fov: g.camera.fov },
        chunks: g.world.stats.chunks,
        queue: g.streamingProgress.queue,
        pending: g.chunkManager.pending.length,
        inflight: g.chunkManager.inflight.size,
        completed: g.chunkManager.completed.length,
        streamDrained: g.streamingProgress.queue === 0 && g.chunkManager.completed.length === 0,
        weatherWitness: g.weatherState ? {
          time: g.weatherState.time,
          kind: g.weatherState.kind,
          precipitation: g.weatherState.precipitation,
          temperature: g.weatherState.temperature,
          humidity: g.weatherState.humidity,
          cloud: g.weatherState.cloud,
          fog: g.weatherState.fog,
          wind: g.weatherState.wind,
          windStrength: g.weatherState.windStrength,
        } : null,
        centerColumnLoaded: col(g.camera.position.x, g.camera.position.z),
        loadedPoints,
        blockChecks,
        treeWitnesses,
        biomeWitness,
        transitionWitness,
        mountainWitness,
        waterWitness,
        waterBodyWitness,
        riverCrossSectionWitness,
        slopeWitness,
        verticalPlantWitness,
      };
    }, { expected: expectedHudXZ, points: targetPoints, scene });

    result.state = state;
    result.positionOk = !!state.hudParsed &&
      Math.abs(state.hudParsed.x - expectedHudXZ.x) <= 0.51 &&
      Math.abs(state.hudParsed.z - expectedHudXZ.z) <= 0.51 &&
      Number.isFinite(state.hudParsed.y);
    result.chunksOk = state.centerColumnLoaded && state.loadedPoints.every((p) => p.loaded) && state.chunks >= minimumChunks &&
      (!(scene.requireStreamDrained ?? false) || (result.warmup.settled && state.streamDrained));
    result.menuHidden = state.overlayExists && state.overlayHidden && state.menuExists && !state.menuOpen &&
      state.crosshairHidden && state.breakProgressHidden && state.fpsHidden;

    let evidenceOk = true;
    if (scene.blocks) evidenceOk &&= state.blockChecks.every((b) => b.loaded && b.worldId === b.id && b.terrainId === b.id);
    const expectedTrees = scene.trees ?? (scene.tree ? [scene.tree] : []);
    if (expectedTrees.length > 0) {
      evidenceOk &&= state.treeWitnesses?.length === expectedTrees.length &&
        state.treeWitnesses.every((w, i) => w.rootColumnLoaded &&
          w.barkIdActual === expectedTrees[i].barkId &&
          w.biome.regionalWeights[scene.expectedRegion?.id ?? ''] >= (scene.expectedRegion?.min ?? 0) &&
          !!w.leafWitness && w.leafWitness.terrainId === expectedTrees[i].leafId);
      result.treeWitnessResults = state.treeWitnesses;
    }
    if (scene.petalsExpected) {
      evidenceOk &&= !!state.petalWitness?.visible && state.petalWitness.enabled && state.petalWitness.count === 192;
    }
    if (scene.expectedRegion) {
      const w = state.biomeWitness?.regionalWeights?.[scene.expectedRegion.id] ?? -1;
      evidenceOk &&= w >= scene.expectedRegion.min;
      result.expectedRegionResult = { id: scene.expectedRegion.id, min: scene.expectedRegion.min, actual: w };
    }
    if (scene.expectedClimate) {
      const w = state.biomeWitness?.climateWeights?.[scene.expectedClimate.id] ?? -1;
      evidenceOk &&= w >= scene.expectedClimate.min;
      result.expectedClimateResult = { id: scene.expectedClimate.id, min: scene.expectedClimate.min, actual: w };
    }
    if (scene.transition) {
      const t = state.transitionWitness;
      evidenceOk &&= !!t && t.startWeight <= 0.25 && t.endWeight >= 0.75 &&
        t.monotonicIncreasing && t.maxAdjacentWeightStep <= 0.16 &&
        t.groundRange[1] - t.groundRange[0] <= 12 && t.maxMountain < 0.25;
    }
    if (scene.mountainMin !== undefined) {
      const cameraSample = state.biomeWitness;
      const profile = state.mountainWitness?.samples ?? [];
      const climateSumsOk = [cameraSample, ...profile].every((s) => {
        const vals = Object.values(s?.climateWeights ?? {});
        const sum = vals.reduce((a, b) => a + b, 0);
        return Math.abs(sum - 1) < 0.01;
      });
      const minGround = scene.mountainMinGround ?? 34;
      const profileOk = profile.length >= 4 && profile.every((s) => s.mountain >= scene.mountainMin && s.ground >= minGround && ![1, 2].includes(s.surfaceBlockId));
      evidenceOk &&= !!cameraSample && cameraSample.mountain >= scene.mountainMin && profileOk && climateSumsOk;
      result.mountainProfileCheck = {
        minMountain: scene.mountainMin,
        minGround,
        mountainWeights: profile.map((s) => s.mountain),
        groundHeights: profile.map((s) => s.ground),
        allElevated: profileOk,
        surfaceBlockIds: profile.map((s) => s.surfaceBlockId),
        noDirtOrGrass: profile.every((s) => ![1, 2].includes(s.surfaceBlockId)),
      };
    }
    if (scene.waterPoint) {
      const w = state.waterWitness;
      evidenceOk &&= !!w && w.terrainBlockId === 12 && w.waterLevel > w.ground &&
        Number.isFinite(w.liveSurfaceTop) && w.liveSurfaceTop >= w.waterLevel;
    }
    if (scene.waterBody) {
      const body = state.waterBodyWitness;
      evidenceOk &&= !!body && body.centerWet && body.cells >= body.minCells
        && body.width >= body.minWidth && body.depth >= body.minDepth
        && body.shorelineEdges > 0 && body.firstRingSand === body.shorelineEdges
        && body.secondRingSand === body.shorelineEdges;
      result.waterBodyResult = body;
    }
    if (scene.riverCrossSection) {
      const r = state.riverCrossSectionWitness;
      evidenceOk &&= !!r && r.width >= r.minWidth && r.width <= r.maxWidth &&
        r.banks.length === 4 && r.banks.every((bank) => bank.water < bank.ground && bank.surfaceBlockId === r.bankId);
    }
    if (scene.slopeProfile) {
      const slope = state.slopeWitness;
      evidenceOk &&= !!slope && slope.maxAngle <= slope.allowedMaxAngle + 0.01 &&
        slope.maxMountain <= slope.allowedMaxMountain && slope.wetSamples === 0 &&
        slope.heightRange[1] > slope.heightRange[0];
    }
    if (scene.verticalPlant) {
      const p = scene.verticalPlant;
      const w = state.verticalPlantWitness;
      evidenceOk &&= !!w && w.height >= p.minHeight && w.height <= p.maxHeight &&
        w.blockAbove !== p.expectedId;
      result.verticalPlantResult = w ? { ...w, minHeight: p.minHeight, maxHeight: p.maxHeight } : null;
    }
    result.evidenceOk = !!evidenceOk;

    const outputPath = path.join(OUT, scene.file);
    if (existsSync(outputPath) && !OVERWRITE) throw new Error(`Refusing to overwrite existing screenshot: ${outputPath}`);
    await page.screenshot({ path: outputPath, fullPage: false, timeout: 120000, animations: 'disabled' });
    const bytes = await import('node:fs/promises').then(({ readFile }) => readFile(outputPath));
    result.screenshot = {
      path: path.relative(process.cwd(), outputPath).split(path.sep).join('/'),
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    if (scene.rainbowSpectrumTimes) {
      const spectrum = await captureRainbowSpectrumFrames(scene);
      const clocksOk = spectrum.captures.length === 2 && spectrum.captures.every((c, i) =>
        Math.abs(c.clocks.windTime - scene.rainbowSpectrumTimes[i]) < 0.01 &&
        Math.abs(c.clocks.floraTime - scene.rainbowSpectrumTimes[i]) < 0.01);
      const pixelCheck = spectrum.pixelDelta.meanAbsRgbNormalized >= 0.002 &&
        spectrum.pixelDelta.changedPixelFractionOver8 >= 0.01;
      result.rainbowSpectrumEvidence = {
        ...spectrum,
        thresholds: { meanAbsRgbNormalized: 0.002, changedPixelFractionOver8: 0.01 },
        clocksOk,
        pixelCheck,
      };
      result.evidenceOk &&= clocksOk && pixelCheck;
      console.log(`Rainbow spectrum delta: mean=${spectrum.pixelDelta.meanAbsRgbNormalized}; changed=${spectrum.pixelDelta.changedPixelFractionOver8}; clocks=${clocksOk}`);
    }
    result.status = result.positionOk && result.chunksOk && result.menuHidden && result.evidenceOk ? 'PASS' : 'FAIL';
    if (result.status !== 'PASS') errors.add(`${scene.key}: screenshot acceptance checks failed`);
    console.log(`${result.status}: HUD=${state.hudPos}; chunks=${state.chunks}; queue=${state.queue}; warm=${result.chunksOk}; menuHidden=${result.menuHidden}; evidence=${result.evidenceOk}; sha=${result.screenshot.sha256.slice(0, 16)}`);
  } catch (error) {
    result.status = 'FAIL';
    result.error = String(error?.stack ?? error);
    errors.add(`${scene.key}: ${error?.message ?? error}`);
    console.error(`Scene failed: ${error?.message ?? error}`);
  }
  report.scenes.push(result);
  writeReport();
}

try {
  server = await createServer({ root: '.', configFile: 'vite.config.ts', logLevel: 'error', server: { port: 0, host: '127.0.0.1', strictPort: false } });
  await server.listen();
  previewPort = server.httpServer?.address()?.port;
  if (!previewPort) throw new Error('Vite development server did not expose a TCP port');
  console.log(`Vite current-source dev server listening on http://127.0.0.1:${previewPort}`);

  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  page = await context.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error') errors.add(`console: ${msg.text()}`); });
  page.on('pageerror', (error) => errors.add(`pageerror: ${error.message}`));

  await page.goto(`http://127.0.0.1:${previewPort}/index.html?autostart=1&seed=${SEED}&radius=${RADIUS}&tier=${RENDER_TIER}&ssgi=${SSGI}&light=${LIGHT_MODE}`, {
    waitUntil: 'load', timeout: 120000,
  });
  await page.waitForFunction(() => !!window.__game && !!document.querySelector('canvas') &&
    typeof window.__askaSetCam === 'function' && typeof window.__askaSetTimeOfDay === 'function', null, { timeout: 120000 });
  await page.evaluate(() => {
    const overlay = document.getElementById('lock-overlay');
    if (overlay) overlay.classList.add('hidden');
    const menu = document.querySelector('.aska-menu');
    if (menu) menu.classList.remove('open');
    for (const id of ['crosshair', 'break-progress', 'fps']) document.getElementById(id)?.classList.add('hidden');
  });

  for (const scene of scenesToCapture) await captureScene(scene);

  const screenshots = report.scenes.flatMap((s) => [
    ...(s.screenshot?.sha256 ? [s.screenshot] : []),
    ...(s.rainbowSpectrumEvidence?.captures ?? []),
  ]);
  const hashes = screenshots.map((s) => s.sha256);
  const coords = report.scenes.map((s) => `${s.cameraRequested?.x},${s.cameraRequested?.z}`);
  report.fileHashCheck = {
    totalCaptured: screenshots.length,
    uniqueSha256: new Set(hashes).size,
    duplicates: hashes.length - new Set(hashes).size,
  };
  report.cameraCoordinateCheck = {
    totalScenes: coords.length,
    uniqueXZ: new Set(coords).size,
    duplicates: coords.filter((c, i) => coords.indexOf(c) !== i),
  };
  report.finishedAt = new Date().toISOString();
  report.requestedScenes = report.scenes.map((scene) => scene.key);
  const uniqueSceneKeys = new Set(report.scenes.map((scene) => scene.key));
  const allSceneKeysPresent = scenes.every((scene) => report.scenes.some((result) => result.key === scene.key && result.status === 'PASS'));
  const completeAcceptanceSet = report.scenes.length === scenes.length && uniqueSceneKeys.size === scenes.length && allSceneKeysPresent;
  const assertionsPassed = uniqueSceneKeys.size === report.scenes.length &&
    report.scenes.every((scene) => scene.status === 'PASS' && scenes.some((expected) => expected.key === scene.key)) &&
    report.fileHashCheck.duplicates === 0 &&
    report.cameraCoordinateCheck.uniqueXZ === report.cameraCoordinateCheck.totalScenes &&
    report.teaLeafDropWitness.pass && errors.size === 0;
  report.scope = completeAcceptanceSet && assertionsPassed ? 'full-acceptance' : 'diagnostic-subset-not-acceptance';
  report.overall = assertionsPassed
    ? (completeAcceptanceSet ? 'PASS' : 'SUBSET PASS — NOT PHASE ACCEPTANCE')
    : 'PARTIAL/FAIL';
  writeReport();
  console.log(`\nOverall: ${report.overall}; passing scenes=${report.scenes.filter((s) => s.status === 'PASS').length}/${report.scenes.length} recorded; requested this run=${scenesToCapture.length}; captured=${screenshots.length}; unique hashes=${report.fileHashCheck.uniqueSha256}; unique camera XZ=${report.cameraCoordinateCheck.uniqueXZ}; browser errors=${errors.size}`);
  console.log(`Report: ${path.join(OUT, REPORT_FILE)}`);
  if (!assertionsPassed) process.exitCode = 1;
} catch (error) {
  report.browserErrors = [...errors, `fatal: ${error?.message ?? error}`];
  report.finishedAt = new Date().toISOString();
  report.overall = 'PARTIAL/FAIL';
  writeReport();
  console.error(error?.stack ?? error);
  process.exitCode = 1;
} finally {
  await page?.close().catch(() => {});
  await context?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await server?.close().catch(() => {});
}
