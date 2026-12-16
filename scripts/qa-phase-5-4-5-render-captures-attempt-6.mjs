import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

// Phase 5.4.5 visual evidence. This is deliberately separate from the
// historical Phase 5.3/5.4 capture scripts and writes to a new attempt folder.
const ATTEMPT = 6;
const SEED = 1;
const RADIUS = 1;
const OUT = path.resolve(`docs/qa/phase-5-4-5/render-captures-attempt-${ATTEMPT}`);
const REPORT_FILE = `capture-phase-5-4-5-attempt-${ATTEMPT}.json`;
const VIEWPORT = { width: 960, height: 540 };
const RENDER_TIER = 'medium';
const SSGI = 'off';
const LIGHT_MODE = 'low';
const DAY_TIME = 0.34;

if (existsSync(OUT) && readdirSync(OUT).length > 0) {
  throw new Error(`Refusing to overwrite existing visual evidence: ${OUT}`);
}
mkdirSync(OUT, { recursive: true });

const scenes = [
  {
    key: 'asian-grove-sakura-magnolia',
    file: '01-asian-grove-sakura-magnolia.png',
    description: 'Asian grove panorama with natural Sakura and Magnolia together; runtime checks confirm Sakura leaves=13 plus Magnolia IDs 87/88.',
    pose: { x: -12976, y: 30, z: -10232, yaw: Math.PI, pitch: -0.12 },
    warmPoints: [{ x: -12988, z: -10220 }, { x: -12968, z: -10210 }],
    tree: { kind: 'sakura', root: { x: -12988, z: -10220 }, baseY: 23, barkId: 20, leafId: 13, leafY: [25, 34] },
    blocks: [
      { label: 'Magnolia trunk', x: -12968, y: 24, z: -10210, id: 87 },
      { label: 'Magnolia leaves', x: -12974, y: 24, z: -10216, id: 88 },
    ],
    biomePoint: { x: -12988, z: -10220 },
    expectedRegion: { id: 'asian', min: 0.70 },
    petalsExpected: true,
  },
  {
    key: 'asian-tea-bush',
    file: '02-asian-tea-bush-89.png',
    description: 'Naturally generated dry Asian TeaBush; runtime block check confirms TeaBush=89.',
    pose: { x: -13495, y: 30, z: -10465, yaw: 0, pitch: -0.15 },
    warmPoints: [{ x: -13495, z: -10477 }],
    blocks: [{ label: 'TeaBush', x: -13495, y: 27, z: -10477, id: 89 }],
    biomePoint: { x: -13495, z: -10477 },
    expectedRegion: { id: 'asian', min: 0.60 },
  },
  {
    key: 'taiga-sequoia',
    file: '03-taiga-sequoia.png',
    description: 'Tall natural Sequoia in taiga; runtime checks confirm LogSequoia=90 and LeavesSequoia=91.',
    pose: { x: -12916, y: 21, z: -10360, yaw: Math.PI, pitch: 0.34 },
    warmPoints: [{ x: -12916, z: -10312 }],
    tree: { kind: 'sequoia', root: { x: -12916, z: -10312 }, baseY: 18, barkId: 90, leafId: 91, leafY: [25, 57] },
    biomePoint: { x: -12916, z: -10312 },
    expectedClimate: { id: 'taiga', min: 0.65 },
  },
  {
    key: 'rainbow-tree-grass',
    file: '04-rainbow-tree-and-grass.png',
    description: 'Rainbow tree and tinted ground; runtime checks confirm LogRainbow=92 and LeavesRainbow=93.',
    pose: { x: -12628, y: 24, z: 546, yaw: -Math.PI / 4, pitch: 0.015 },
    warmPoints: [{ x: -12616, z: 534 }],
    tree: { kind: 'rainbow', root: { x: -12616, z: 534 }, baseY: 18, barkId: 92, leafId: 93, leafY: [21, 31] },
    biomePoint: { x: -12616, z: 534 },
    expectedRegion: { id: 'rainbow', min: 0.70 },
  },
  {
    key: 'rainbow-water',
    file: '05-rainbow-water.png',
    description: 'Natural Rainbow-region water, framed from the dry bank; runtime checks confirm Water=12 and a live water surface.',
    pose: { x: -13632, y: 27, z: -1852, yaw: -0.405, pitch: -0.32 },
    warmPoints: [
      { x: -13620, z: -1824 }, { x: -13632, z: -1852 },
      { x: -13628, z: -1848 }, { x: -13624, z: -1844 },
    ],
    blocks: [{ label: 'natural Rainbow water', x: -13620, y: 16, z: -1824, id: 12 }],
    biomePoint: { x: -13620, z: -1824 },
    expectedRegion: { id: 'rainbow', min: 0.95 },
    waterPoint: { x: -13620, z: -1824 },
  },
  {
    key: 'asian-transition',
    file: '06-smooth-asian-transition.png',
    description: 'Seed-1 Asian regional blend across a flowering meadow, framed along a smooth low-to-high-weight boundary.',
    renderRadius: 1,
    minimumChunks: 20,
    warmupTimeoutMs: 180000,
    requireStreamDrained: true,
    pose: { x: 13534, y: 22, z: -8184, yaw: 0.602, pitch: -0.10 },
    warmPoints: [
      { x: 13480, z: -8216 }, { x: 13512, z: -8216 }, { x: 13544, z: -8216 },
    ],
    biomePoint: { x: 13480, z: -8216 },
    transition: { id: 'asian', from: { x: 13480, z: -8216 }, to: { x: 13544, z: -8216 }, step: 8 },
  },
  {
    key: 'rainbow-transition',
    file: '07-smooth-rainbow-transition.png',
    description: 'Seed-1 Rainbow regional blend across the highland forest, viewed along the low-to-high-weight gradient.',
    renderRadius: 1,
    minimumChunks: 20,
    warmupTimeoutMs: 240000,
    requireStreamDrained: true,
    pose: { x: -12952, y: 22, z: 8312, yaw: -2.034, pitch: -0.10 },
    warmPoints: [
      { x: -12984, z: 8328 }, { x: -12952, z: 8328 }, { x: -12920, z: 8328 },
    ],
    biomePoint: { x: -12952, z: 8312 },
    transition: { id: 'rainbow', from: { x: -12984, z: 8328 }, to: { x: -12920, z: 8328 }, step: 8 },
  },
  {
    key: 'mountain-overlay-regression',
    file: '08-mountain-overlay-regression.png',
    description: 'Mountain overlay regression, using a new seed-1 view patterned after the Phase 5.3 mountain-overlay evidence.',
    renderRadius: 2,
    pose: { x: -15000, y: 40, z: -13192, yaw: 0, pitch: 0.05 },
    warmPoints: [
      { x: -15000, z: -13192 }, { x: -15000, z: -13224 },
      { x: -15000, z: -13256 },
    ],
    biomePoint: { x: -15000, z: -13192 },
    mountainProfile: [
      { x: -15000, z: -13208 }, { x: -15000, z: -13224 },
      { x: -15000, z: -13240 }, { x: -15000, z: -13256 },
    ],
    mountainMin: 0.75,
  },
  {
    key: 'temperate-biome',
    file: '09-temperate-forest-maple.png',
    description: 'Temperate forest with a natural Maple framed from a nearby clear bank; runtime checks confirm the biome and tree blocks.',
    renderRadius: 1,
    minimumChunks: 20,
    warmupTimeoutMs: 180000,
    pose: { x: -11675, y: 19, z: -10239, yaw: 0.6435011, pitch: 0.31 },
    warmPoints: [{ x: -11687, z: -10255 }],
    tree: { kind: 'maple', root: { x: -11687, z: -10255 }, baseY: 19, barkId: 20, leafId: 15, leafY: [20, 31] },
    biomePoint: { x: -11675, z: -10239 },
    expectedClimate: { id: 'temperate', min: 0.90 },
  },
  {
    key: 'old-taiga-pine',
    file: '10-old-taiga-pine.png',
    description: 'Legacy Taiga forest with a naturally generated snowpine; runtime checks confirm taiga climate and IDs 24/64.',
    pose: { x: -11676, y: 26, z: -10280, yaw: -2.12, pitch: -0.12 },
    warmPoints: [{ x: -11663, z: -10272 }],
    tree: { kind: 'pine', root: { x: -11663, z: -10272 }, baseY: 18, barkId: 24, leafId: 64, leafY: [24, 33] },
    biomePoint: { x: -11663, z: -10272 },
    expectedClimate: { id: 'taiga', min: 0.95 },
  },
  {
    key: 'desert-biome',
    file: '11-desert-cactus-and-dunes.png',
    description: 'Desert sand and natural cactus; runtime checks confirm Desert weight and Cactus=79.',
    pose: { x: -13610, y: 24, z: -8385, yaw: -2.266, pitch: -0.36 },
    warmPoints: [{ x: -13598, z: -8375 }],
    blocks: [{ label: 'natural Cactus', x: -13598, y: 17, z: -8375, id: 79 }],
    biomePoint: { x: -13610, z: -8385 },
    expectedClimate: { id: 'desert', min: 0.80 },
  },
  {
    key: 'savanna-biome',
    file: '12-savanna-baobab.png',
    description: 'Savanna with a natural Baobab; runtime checks confirm the climate sample and tree blocks.',
    pose: { x: -10063, y: 23, z: -7353, yaw: -2.57, pitch: 0.12 },
    warmPoints: [{ x: -10045, z: -7325 }],
    tree: { kind: 'baobab', root: { x: -10045, z: -7325 }, baseY: 18, barkId: 69, leafId: 70, leafY: [19, 36] },
    biomePoint: { x: -10063, z: -7353 },
    expectedClimate: { id: 'savanna', min: 0.60 },
  },
  {
    key: 'oasis-lake',
    file: '13-oasis-lake-bank.png',
    description: 'Seed-1 natural desert oasis lake with a clear sandy bank and cacti; generic Water=12 and live-surface checks.',
    renderRadius: 2,
    warmupTimeoutMs: 240000,
    minimumChunks: 40,
    requireStreamDrained: true,
    pose: { x: -3174, y: 21, z: 3654, yaw: -1.62337939, pitch: -0.28 },
    warmPoints: [
      { x: -3174, z: 3654 }, { x: -3155, z: 3655 }, { x: -3152, z: 3680 },
    ],
    blocks: [{ label: 'natural oasis water', x: -3155, y: 17, z: 3655, id: 12 }],
    biomePoint: { x: -3152, z: 3680 },
    waterPoint: { x: -3155, z: 3655 },
  },
  {
    key: 'snowy-mountain-slope',
    file: '14-snowy-mountain-slope.png',
    description: 'Natural high-altitude snow cover and mountain overlay on the seed-1 ridge; surface witnesses are Snow=75.',
    pose: { x: -14936, y: 62, z: -13224, yaw: -Math.PI / 2, pitch: -0.45 },
    warmPoints: [
      { x: -14936, z: -13224 }, { x: -14904, z: -13224 }, { x: -14888, z: -13224 },
    ],
    blocks: [
      { label: 'snow cap', x: -14936, y: 56, z: -13224, id: 75 },
      { label: 'snowy ridge slope', x: -14888, y: 38, z: -13224, id: 75 },
    ],
    biomePoint: { x: -14936, z: -13224 },
    expectedClimate: { id: 'taiga', min: 0.90 },
    mountainProfile: [
      { x: -14936, z: -13224 }, { x: -14920, z: -13224 },
      { x: -14904, z: -13224 }, { x: -14888, z: -13224 },
    ],
    mountainMin: 0.75,
  },
  {
    key: 'temperate-resource-plant',
    file: '15-temperate-sea-buckthorn.png',
    description: 'Naturally generated temperate sea-buckthorn resource plant; runtime check confirms block ID 44.',
    pose: { x: -12900, y: 23, z: -10551, yaw: Math.PI, pitch: -0.38 },
    warmPoints: [{ x: -12900, z: -10541 }],
    blocks: [{ label: 'natural sea-buckthorn', x: -12900, y: 19, z: -10541, id: 44 }],
    biomePoint: { x: -12900, z: -10541 },
    expectedClimate: { id: 'temperate', min: 0.90 },
  },
  {
    key: 'taiga-resource-berry',
    file: '16-taiga-lingonberry.png',
    description: 'Naturally generated Taiga lingonberry resource plant framed close over the snow; runtime check confirms block ID 42.',
    renderRadius: 1,
    minimumChunks: 20,
    warmupTimeoutMs: 180000,
    requireStreamDrained: true,
    pose: { x: -13102, y: 23, z: -11010, yaw: 0, pitch: -0.08 },
    warmPoints: [{ x: -13102, z: -11010 }, { x: -13102, z: -11032 }],
    blocks: [{ label: 'natural lingonberry', x: -13102, y: 23, z: -11032, id: 42 }],
    biomePoint: { x: -13102, z: -11032 },
    expectedClimate: { id: 'taiga', min: 0.80 },
  },
  {
    key: 'taiga-resource-mushroom',
    file: '17-taiga-mushroom.png',
    description: 'Naturally generated brown Taiga mushroom in an open snow-covered forest; runtime check confirms block ID 51.',
    renderRadius: 1,
    minimumChunks: 20,
    warmupTimeoutMs: 180000,
    requireStreamDrained: true,
    pose: { x: -12090, y: 22, z: -9774, yaw: -2.16, pitch: -0.22 },
    warmPoints: [{ x: -12090, z: -9774 }, { x: -12084, z: -9770 }],
    blocks: [{ label: 'natural brown mushroom', x: -12084, y: 22, z: -9770, id: 51 }],
    biomePoint: { x: -12084, z: -9770 },
    expectedClimate: { id: 'taiga', min: 0.95 },
  },
];

const report = {
  phase: '5.4.5',
  attempt: ATTEMPT,
  seed: SEED,
  renderRadiusChunks: RADIUS,
  viewport: VIEWPORT,
  timeOfDay: DAY_TIME,
  renderTier: RENDER_TIER,
  ssgi: SSGI,
  lightMode: LIGHT_MODE,
  captureMechanism: '__askaSetCam + normal RAF/worker streaming (drained for revised scenes) + HUD/column/block/biome/water checks + Playwright screenshot',
  startedAt: new Date().toISOString(),
  scenes: [],
  browserErrors: [],
};
const errors = new Set();
let server;
let browser;
let context;
let page;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (n) => Math.round(n);

function writeReport() {
  report.browserErrors = [...errors];
  writeFileSync(path.join(OUT, REPORT_FILE), JSON.stringify(report, null, 2));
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
  console.log(`camera x=${scene.pose.x}, y=${scene.pose.y}, z=${scene.pose.z}, yaw=${scene.pose.yaw}, pitch=${scene.pose.pitch}; seed=${SEED}`);
  try {
    await page.evaluate(({ pose, timeOfDay, renderRadius: radius }) => {
      const overlay = document.getElementById('lock-overlay');
      if (overlay) overlay.classList.add('hidden');
      const menu = document.querySelector('.aska-menu');
      if (menu) menu.classList.remove('open');
      window.__askaSetTimeOfDay?.(timeOfDay);
      // Test-only direct setting avoids setRadius()'s origin-relative pending filter;
      // the production update() then performs the normal player-relative streaming.
      window.__game.chunkManager.radius = radius;
      window.__askaSetCam(pose.x, pose.y, pose.z, pose.yaw, pose.pitch);
    }, { pose: scene.pose, timeOfDay: DAY_TIME, renderRadius });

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
      let treeWitness = null;
      if (scene.tree) {
        const t = scene.tree;
        const trunkId = blockId(t.root.x, t.baseY, t.root.z);
        let leaf = null;
        for (let y = t.leafY[0]; y <= t.leafY[1] && !leaf; y++) {
          for (let dx = -6; dx <= 6 && !leaf; dx++) {
            for (let dz = -6; dz <= 6 && !leaf; dz++) {
              const x = t.root.x + dx, z = t.root.z + dz;
              if (blockId(x, y, z) === t.leafId) leaf = { x, y, z, worldId: blockId(x, y, z) };
            }
          }
        }
        treeWitness = {
          kind: t.kind,
          root: t.root,
          baseY: t.baseY,
          barkIdExpected: t.barkId,
          barkIdActual: trunkId,
          leafIdExpected: t.leafId,
          leafWitness: leaf,
          rootColumnLoaded: col(t.root.x, t.root.z),
          biome: sampleAt(t.root.x, t.root.z),
        };
      }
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
          samples: scene.mountainProfile.map((p) => ({ point: p, ...sampleAt(p.x, p.z) })),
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
        camera: { x: g.camera.position.x, y: g.camera.position.y, z: g.camera.position.z, yaw: g.camera.rotation.y, pitch: g.camera.rotation.x },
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
        treeWitness,
        biomeWitness,
        transitionWitness,
        mountainWitness,
        waterWitness,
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
    if (scene.tree) {
      evidenceOk &&= !!state.treeWitness && state.treeWitness.rootColumnLoaded &&
        state.treeWitness.barkIdActual === scene.tree.barkId &&
        !!state.treeWitness.leafWitness && state.treeWitness.leafWitness.worldId === scene.tree.leafId;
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
      evidenceOk &&= !!cameraSample && cameraSample.mountain >= scene.mountainMin &&
        profile.length >= 4 && profile.every((s) => s.mountain >= 0.75) && climateSumsOk;
    }
    if (scene.waterPoint) {
      const w = state.waterWitness;
      evidenceOk &&= !!w && w.terrainBlockId === 12 && w.waterLevel > w.ground &&
        Number.isFinite(w.liveSurfaceTop) && w.liveSurfaceTop >= w.waterLevel;
    }
    result.evidenceOk = !!evidenceOk;

    const outputPath = path.join(OUT, scene.file);
    if (existsSync(outputPath)) throw new Error(`Refusing to overwrite existing screenshot: ${outputPath}`);
    await page.screenshot({ path: outputPath, fullPage: false, timeout: 120000, animations: 'disabled' });
    const bytes = await import('node:fs/promises').then(({ readFile }) => readFile(outputPath));
    result.screenshot = {
      path: `docs/qa/phase-5-4-5/render-captures-attempt-${ATTEMPT}/${scene.file}`,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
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
  server = await createServer({ root: '.', server: { port: 0, host: '0.0.0.0', strictPort: false } });
  await server.listen();
  const port = server.httpServer?.address()?.port;
  if (!port) throw new Error('Vite did not expose a TCP port');
  console.log(`Vite QA server listening on http://localhost:${port}`);

  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  page = await context.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error') errors.add(`console: ${msg.text()}`); });
  page.on('pageerror', (error) => errors.add(`pageerror: ${error.message}`));

  await page.goto(`http://localhost:${port}/index.html?autostart=1&seed=${SEED}&radius=${RADIUS}&tier=${RENDER_TIER}&ssgi=${SSGI}&light=${LIGHT_MODE}`, {
    waitUntil: 'load', timeout: 30000,
  });
  await page.waitForFunction(() => !!window.__game && !!document.querySelector('canvas') &&
    typeof window.__askaSetCam === 'function' && typeof window.__askaSetTimeOfDay === 'function', { timeout: 60000 });
  await page.evaluate(() => {
    const overlay = document.getElementById('lock-overlay');
    if (overlay) overlay.classList.add('hidden');
    const menu = document.querySelector('.aska-menu');
    if (menu) menu.classList.remove('open');
    for (const id of ['crosshair', 'break-progress', 'fps']) document.getElementById(id)?.classList.add('hidden');
  });

  for (const scene of scenes) await captureScene(scene);

  const screenshots = report.scenes.filter((s) => s.screenshot?.sha256);
  const hashes = screenshots.map((s) => s.screenshot.sha256);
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
  report.overall = report.scenes.length === scenes.length &&
    report.scenes.every((s) => s.status === 'PASS') &&
    report.fileHashCheck.duplicates === 0 &&
    report.cameraCoordinateCheck.uniqueXZ === report.cameraCoordinateCheck.totalScenes &&
    errors.size === 0 ? 'PASS' : 'PARTIAL/FAIL';
  writeReport();
  console.log(`\nOverall: ${report.overall}; scenes=${report.scenes.filter((s) => s.status === 'PASS').length}/${scenes.length}; captured=${screenshots.length}; unique hashes=${report.fileHashCheck.uniqueSha256}; unique camera XZ=${report.cameraCoordinateCheck.uniqueXZ}; browser errors=${errors.size}`);
  console.log(`Report: ${path.join(OUT, REPORT_FILE)}`);
  if (report.overall !== 'PASS') process.exitCode = 1;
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
