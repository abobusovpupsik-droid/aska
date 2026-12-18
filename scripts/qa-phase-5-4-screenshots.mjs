import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

// Phase 5.4 visual QA only. This is a new script so the Phase 5.3 capture
// script and its evidence remain untouched.
const SEED = 1;
const OUT = path.resolve('docs/qa/phase-5-4');
const VIEWPORT = { width: 1440, height: 900 };
const ID = {
  Torch: 32,
  LogCedar: 58,
  Cactus: 79,
  DryGrass: 80,
  DeadBush: 81,
  ResinTorch: 83,
  HayBlock: 84,
  PalmRoof: 85,
  Resin: 323,
  PineNeedle: 324,
  Cone: 325,
  CedarNut: 326,
  BaobabFruit: 327,
  Date: 328,
  PalmFiber: 329,
  YuccaFiber: 330,
  CactusFlesh: 331,
  Hay: 332,
  Stick: 281,
};
const ITEM_NAMES = {
  [ID.Resin]: 'Смола', [ID.PineNeedle]: 'Хвоя', [ID.Cone]: 'Шишка',
  [ID.CedarNut]: 'Кедровый орех', [ID.BaobabFruit]: 'Баобабовый плод',
  [ID.Date]: 'Финик', [ID.PalmFiber]: 'Пальмовое волокно',
  [ID.YuccaFiber]: 'Юкка-волокно', [ID.CactusFlesh]: 'Кактусовая мякоть',
  [ID.Hay]: 'Сено', [ID.Stick]: 'Палка',
};
const RESOURCES = [
  [ID.Resin, 4], [ID.PineNeedle, 4], [ID.Cone, 4], [ID.CedarNut, 4],
  [ID.BaobabFruit, 4], [ID.Date, 4], [ID.PalmFiber, 4], [ID.YuccaFiber, 4],
  [ID.CactusFlesh, 4], [ID.Hay, 4],
];
const SCENE_META = [
  { key: 'inventory', file: '01-inventory-hotbar-new-resources.png', description: 'Инвентарь/хотбар: все 10 новых ресурсов' },
  { key: 'resin-torch', file: '02-resin-torch-light-comparison.png', description: 'Смоляной факел в мире; рядом обычный факел для сравнения (свет 15 против 14)' },
  { key: 'hay-block', file: '03-hay-block-placed.png', description: 'Сноп сена (HayBlock), поставлен в мире' },
  { key: 'palm-roof', file: '04-palm-roof-placed.png', description: 'Пальмовая кровля (PalmRoof), поставлена в мире' },
  { key: 'conifer-drops', file: '05-conifer-side-drops.png', description: 'Фактическое ломание кедрового бревна: Смола, Хвоя, Шишка как pickup entities' },
  { key: 'desert-plant-drops', file: '06-desert-plant-side-drops.png', description: 'Фактическое ломание кактуса, сухой травы и мёртвого куста: мякоть, сено, палки как pickup entities' },
];

mkdirSync(OUT, { recursive: true });
const report = { phase: '5.4', seed: SEED, attempt: 2, viewport: VIEWPORT, scenes: [], browserErrors: [] };
const errors = new Set();
let server;
let browser;
let context;
let page;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function captureScene(meta, pose, options = {}) {
  const { time = 0.5, prepare, verify } = options;
  const before = await page.evaluate(() => {
    const g = window.__game;
    return g ? { chunks: g.world.stats.chunks, queue: g.streamingProgress.queue } : { chunks: 0, queue: null };
  });
  const expected = { x: Math.round(pose.x), z: Math.round(pose.z) };
  console.log(`\n=== ${meta.file} ===`);
  console.log(`camera pose: x=${pose.x}, feet-y=${pose.y}, z=${pose.z}, yaw=${pose.yaw}, pitch=${pose.pitch}; seed=${SEED}`);
  const result = {
    key: meta.key,
    file: meta.file,
    description: meta.description,
    cameraRequested: { ...pose },
    expectedHudXZ: expected,
    hudY: 'record actual HUD value (camera eye height is offset from feet-y)',
    timeOfDay: time,
    before,
    status: 'started',
  };
  try {
    await page.evaluate(({ pose: p, timeOfDay }) => {
      const overlay = document.getElementById('lock-overlay');
      if (overlay) overlay.classList.add('hidden');
      const menu = document.querySelector('.aska-menu');
      if (menu) menu.classList.remove('open');
      window.__askaSetTimeOfDay?.(timeOfDay);
      window.__askaSetCam(p.x, p.y, p.z, p.yaw, p.pitch);
    }, { pose, timeOfDay: time });

    // Same camera/overlay strategy as the 5.3 capture script; ?drain=1 lets
    // the existing streaming worker catch up quickly after each teleport.
    await page.evaluate(() => window.__askaPump(1 / 60, 480, true));
    let waitError = null;
    try {
      await page.waitForFunction(({ expected: p }) => {
        const g = window.__game;
        const el = document.getElementById('pos');
        if (!g || !el) return false;
        const m = (el.textContent ?? '').match(/x\s+([\d.-]+)\s*·\s*y\s+([\d.-]+)\s*·\s*z\s+([\d.-]+)/);
        if (!m) return false;
        const px = Number(m[1]), pz = Number(m[3]);
        const hudOk = Math.abs(px - p.x) <= 0.51 && Math.abs(pz - p.z) <= 0.51;
        const cx = Math.floor(p.x / 32), cz = Math.floor(p.z / 32);
        // The feet-y passed to __askaSetCam is intentionally not compared:
        // PlayerController.teleport adds eye height; the actual y is logged below.
        return hudOk && g.world.hasColumn(cx, cz);
      }, { expected }, { timeout: 30000, polling: 100 });
    } catch (error) {
      waitError = String(error?.message ?? error);
      // Do not discard an actual frame on a slow software renderer. Read and
      // preserve the evidence state, then still take one screenshot attempt.
      result.waitError = waitError;
      console.warn(`Position/chunk wait did not fully settle: ${waitError}`);
    }

    if (prepare) result.prepared = await prepare();
    // A short final pump guarantees current HUD, lighting, edits and the last
    // render are represented in the captured frame; no full-queue wait needed.
    await page.evaluate(() => window.__askaPump(1 / 60, 60, true));
    await wait(150);

    const state = await page.evaluate(() => {
      const g = window.__game;
      const el = document.getElementById('pos');
      const overlay = document.getElementById('lock-overlay');
      const menu = document.querySelector('.aska-menu');
      const text = el?.textContent ?? '';
      const m = text.match(/x\s+([\d.-]+)\s*·\s*y\s+([\d.-]+)\s*·\s*z\s+([\d.-]+)/);
      return {
        hudPos: text,
        hudParsed: m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : null,
        overlayHidden: overlay ? overlay.classList.contains('hidden') : null,
        menuOpen: menu ? menu.classList.contains('open') : false,
        chunks: g?.world.stats.chunks ?? null,
        queue: g?.streamingProgress.queue ?? null,
        centerColumnLoaded: g ? g.world.hasColumn(Math.floor(g.camera.position.x / 32), Math.floor(g.camera.position.z / 32)) : false,
        camera: g ? { x: g.camera.position.x, y: g.camera.position.y, z: g.camera.position.z } : null,
      };
    });
    result.state = state;
    result.positionOk = !!state.hudParsed &&
      Math.abs(state.hudParsed.x - expected.x) <= 0.51 &&
      Math.abs(state.hudParsed.z - expected.z) <= 0.51 &&
      Number.isFinite(state.hudParsed.y);
    result.chunksOk = state.centerColumnLoaded;
    result.menuHidden = state.overlayHidden === true && state.menuOpen === false;
    if (verify) result.verification = await verify();
    result.evidenceOk = (() => {
      const v = result.verification;
      if (!v) return true;
      if (meta.key === 'inventory') return v.inventoryOpen && v.inventoryRootVisible && [323,324,325,326,327,328,329,330,331,332].every((id) => v.resourceIdsFound.includes(id));
      if (meta.key === 'resin-torch') return v.normal === ID.Torch && v.resin === ID.ResinTorch;
      if (meta.key === 'hay-block' || meta.key === 'palm-roof') return v === (meta.key === 'hay-block' ? ID.HayBlock : ID.PalmRoof);
      if (meta.key === 'conifer-drops' || meta.key === 'desert-plant-drops') return v.allPresent === true;
      return true;
    })();

    const filePath = path.join(OUT, meta.file);
    await page.screenshot({ path: filePath, fullPage: false });
    const bytes = readFileSync(filePath);
    result.screenshot = { path: `docs/qa/phase-5-4/${meta.file}`, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    result.status = result.positionOk && result.chunksOk && result.menuHidden && result.evidenceOk ? 'PASS' : 'FAIL';
    if (result.status !== 'PASS') errors.add(`${meta.key}: HUD/chunk/menu/evidence validation failed`);
    console.log(`${result.status}: HUD=${state.hudPos}; chunks=${state.chunks}; queue=${state.queue}; center=${state.centerColumnLoaded}; evidence=${result.evidenceOk}; ${result.screenshot.sha256.slice(0, 16)}`);
  } catch (error) {
    result.status = 'FAIL';
    result.error = String(error?.stack ?? error);
    errors.add(`${meta.key}: ${error?.message ?? error}`);
    console.error(`FAILED: ${error?.message ?? error}`);
  }
  report.scenes.push(result);
  writeFileSync(path.join(OUT, 'capture-phase-5-4.json'), JSON.stringify({ ...report, browserErrors: [...errors] }, null, 2));
  return result;
}

try {
  server = await createServer({ root: '.', server: { port: 0, host: '0.0.0.0', strictPort: false } });
  await server.listen();
  const port = server.httpServer?.address()?.port;
  if (!port) throw new Error('Vite did not expose a TCP port');
  console.log(`Vite QA server: http://localhost:${port}`);

  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  page = await context.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error') errors.add(`console: ${msg.text()}`); });
  page.on('pageerror', (error) => errors.add(`pageerror: ${error.message}`));

  await page.goto(`http://localhost:${port}/index.html?autostart=1&seed=${SEED}&radius=3&drain=1`, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => !!document.querySelector('canvas') && !!window.__game &&
    typeof window.__askaSetCam === 'function' && typeof window.__askaPump === 'function' &&
    typeof window.__askaInventory === 'function', { timeout: 60000 });
  await page.evaluate(() => {
    const overlay = document.getElementById('lock-overlay');
    if (overlay) overlay.classList.add('hidden');
    const menu = document.querySelector('.aska-menu');
    if (menu) menu.classList.remove('open');
    window.__game.world.editWorkerEnabled = false;
  });

  // The helper searches seed 1 for a dry, level, open display patch; all
  // coordinates are derived from the game's actual terrain generator.
  const inventoryPose = await page.evaluate(() => {
    const g = window.__game;
    const x = 24, z = 80;
    const ground = g.terrain.groundHeightAt(x, z);
    return { x, y: ground + 8, z, yaw: 0.22, pitch: -0.12 };
  });
  await captureScene(SCENE_META[0], inventoryPose, {
    time: 0.5,
    prepare: async () => page.evaluate((items) => {
      const screen = window.__askaInventory();
      const added = items.map(([id, count]) => ({ id, count, leftover: screen.addItem(id, count) }));
      screen.open();
      return {
        added,
        hotbar: screen.inventory.hotbar.map((s) => s ? { id: s.id, count: s.count } : null),
        main: screen.inventory.main.slice(0, 3).map((s) => s ? { id: s.id, count: s.count } : null),
        open: screen.isOpen,
      };
    }, RESOURCES),
    verify: async () => page.evaluate(() => {
      const screen = window.__askaInventory();
      return {
        inventoryOpen: screen.isOpen,
        resourceIdsFound: [...screen.inventory.hotbar, ...screen.inventory.main].filter(Boolean).map((s) => s.id),
        inventoryRootVisible: !document.getElementById('inventory-screen')?.classList.contains('hidden'),
      };
    }),
  });
  await page.evaluate(() => { const screen = window.__askaInventory(); if (screen.isOpen) screen.close(); });

  // Helpers use only the existing terrain generator and World edit path.
  const pair = await page.evaluate(() => {
    const g = window.__game;
    const isTreeId = (id) => [5,6,14,15,16,17,18,19,20,21,22,23,24,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73].includes(id);
    const ground = (x,z) => g.terrain.groundHeightAt(x,z);
    const water = (x,z) => g.terrain.waterLevelAt(x,z);
    const treeOverhead = (x,z,gy) => {
      for (let y = gy + 1; y <= gy + 9; y++) if (isTreeId(g.terrain.blockAtWithTrees(x,y,z) & 0x7fff)) return true;
      return false;
    };
    const anchor = { x: 96, z: 96 };
    for (let r = 0; r <= 36; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx),Math.abs(dz)) !== r) continue;
        const cx = anchor.x + dx, z = anchor.z + dz;
        const lx = cx - 4, rx = cx + 4;
        const gl = ground(lx,z), gr = ground(rx,z), gc = ground(cx,z+12);
        if (Math.max(gl,gr,gc) - Math.min(gl,gr,gc) > 2) continue;
        if (water(lx,z) >= gl || water(rx,z) >= gr || water(cx,z+12) >= gc) continue;
        if (treeOverhead(lx,z,gl) || treeOverhead(rx,z,gr)) continue;
        let obstructed = false;
        for (let q = 2; q <= 11; q++) if (treeOverhead(cx,z+q,ground(cx,z+q))) { obstructed = true; break; }
        if (obstructed) continue;
        return { centerX: cx, z, left: { x: lx, z, ground: gl }, right: { x: rx, z, ground: gr }, cameraGround: gc };
      }
    }
    throw new Error('No dry open comparison spot found near seed-1 anchor');
  });
  const torchPose = { x: pair.centerX, y: Math.round((pair.left.ground + pair.right.ground)/2) + 5, z: pair.z + 12, yaw: 0, pitch: -0.25 };
  await captureScene(SCENE_META[1], torchPose, {
    time: 0.02,
    prepare: async () => page.evaluate(({ row, ids }) => {
      const g = window.__game;
      g.world.setBlockWorld(row.left.x, row.left.ground + 1, row.left.z, ids.torch);
      g.world.setBlockWorld(row.right.x, row.right.ground + 1, row.right.z, ids.resin);
      return {
        placed: [
          { x: row.left.x, y: row.left.ground + 1, z: row.left.z, id: ids.torch, name: 'Обычный факел' },
          { x: row.right.x, y: row.right.ground + 1, z: row.right.z, id: ids.resin, name: 'Смоляной факел' },
        ],
        worldIds: [g.world.getBlockWorld(row.left.x,row.left.ground+1,row.left.z)&0x7fff,
          g.world.getBlockWorld(row.right.x,row.right.ground+1,row.right.z)&0x7fff],
      };
    }, { row: pair, ids: { torch: ID.Torch, resin: ID.ResinTorch } }),
    verify: async () => page.evaluate(({ row }) => ({
      normal: window.__game.world.getBlockWorld(row.left.x,row.left.ground+1,row.left.z)&0x7fff,
      resin: window.__game.world.getBlockWorld(row.right.x,row.right.ground+1,row.right.z)&0x7fff,
    }), { row: pair }),
  });

  async function findSingle(anchor, label) {
    return page.evaluate(({ anchor: a, label: kind }) => {
      const g = window.__game;
      const hash2D = (x,z,seed) => {
        let h = seed + Math.imul(x,374761393) + Math.imul(z,668265263);
        h = Math.imul(h ^ (h >>> 13),1274126177);
        h = h ^ (h >>> 16);
        return (h >>> 0) / 4294967296;
      };
      const isTreeId = (id) => [5,6,14,15,16,17,18,19,20,21,22,23,24,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73].includes(id);
      const ground = (x,z) => g.terrain.groundHeightAt(x,z);
      const water = (x,z) => g.terrain.waterLevelAt(x,z);
      const targetId = kind === 'cedar' ? 58 : kind === 'cactus' ? 79 : kind === 'drygrass' ? 80 : 81;
      const cutoff = kind === 'cedar' ? 0.30 : kind === 'cactus' || kind === 'deadbush' ? 0.40 : 0.50;
      for (let r = 0; r <= 40; r++) {
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx),Math.abs(dz)) !== r) continue;
          const x = a.x + dx, z = a.z + dz, gy = ground(x,z), y = gy + 1;
          if (water(x,z) >= gy) continue;
          if (hash2D(x,z,1 ^ y) >= cutoff) continue;
          let obstructed = false;
          for (let h = 1; h <= 9; h++) if (isTreeId(g.terrain.blockAtWithTrees(x,gy+h,z)&0x7fff)) { obstructed = true; break; }
          if (obstructed) continue;
          const camX = x, camZ = z + 9, camGround = ground(camX,camZ);
          if (water(camX,camZ) >= camGround || Math.abs(camGround - gy) > 2) continue;
          let pathBlocked = false;
          for (let q = 2; q <= 8; q++) {
            const pg = ground(x,z+q);
            for (let h = 2; h <= 6; h++) if (isTreeId(g.terrain.blockAtWithTrees(x,pg+h,z+q)&0x7fff)) { pathBlocked=true; break; }
            if (pathBlocked) break;
          }
          if (pathBlocked) continue;
          return { x, y, z, ground: gy, cutoff, roll: hash2D(x,z,1 ^ y), targetId,
            pose: { x, y: gy + 4, z: z + 9, yaw: 0, pitch: -0.30 } };
        }
      }
      throw new Error(`No dry open ${kind} spot found near (${a.x},${a.z})`);
    }, { anchor, label });
  }

  const hay = await findSingle({ x: 160, z: 128 }, 'hay-block');
  await captureScene(SCENE_META[2], hay.pose, {
    time: 0.5,
    prepare: async () => page.evaluate(({ target, blockId }) => {
      const g = window.__game;
      g.world.setBlockWorld(target.x, target.y, target.z, blockId);
      return { block: { x: target.x, y: target.y, z: target.z, id: g.world.getBlockWorld(target.x,target.y,target.z)&0x7fff } };
    }, { target: hay, blockId: ID.HayBlock }),
    verify: async () => page.evaluate(({ target }) => window.__game.world.getBlockWorld(target.x,target.y,target.z)&0x7fff, { target: hay }),
  });

  const roof = await findSingle({ x: 224, z: 160 }, 'palm-roof');
  await captureScene(SCENE_META[3], roof.pose, {
    time: 0.5,
    prepare: async () => page.evaluate(({ target, blockId }) => {
      const g = window.__game;
      g.world.setBlockWorld(target.x, target.y, target.z, blockId);
      return { block: { x: target.x, y: target.y, z: target.z, id: g.world.getBlockWorld(target.x,target.y,target.z)&0x7fff } };
    }, { target: roof, blockId: ID.PalmRoof }),
    verify: async () => page.evaluate(({ target }) => window.__game.world.getBlockWorld(target.x,target.y,target.z)&0x7fff, { target: roof }),
  });

  const cedar = await findSingle({ x: 288, z: 192 }, 'cedar');
  await captureScene(SCENE_META[4], cedar.pose, {
    time: 0.5,
    prepare: async () => page.evaluate(({ target, blockId }) => {
      const g = window.__game;
      g.world.setBlockWorld(target.x,target.y,target.z,blockId);
      const before = g.drops.snapshot().length;
      g.currentHit = { x: target.x, y: target.y, z: target.z, nx: 0, ny: 1, nz: 0 };
      g.breakCarry = 0; g.breakCarryBlock = null; g.breaking = null; g.breakHeld = true;
      g.updateBreaking(10); // the same production breakBlock path as player mining
      g.debugAdvanceDrops(24,1/60);
      return {
        target: { x: target.x, y: target.y, z: target.z, blockId },
        blockAfterBreak: g.world.getBlockWorld(target.x,target.y,target.z)&0x7fff,
        dropsBefore: before,
        drops: g.drops.snapshot(),
      };
    }, { target: cedar, blockId: ID.LogCedar }),
    verify: async () => page.evaluate(() => {
      const drops = window.__game.drops.snapshot();
      const ids = new Set(drops.map((d) => d.id));
      const required = [323,324,325];
      return { required: required.map((id) => ({ id, name: ({323:'Смола',324:'Хвоя',325:'Шишка'})[id], present: ids.has(id) })),
        allPresent: required.every((id) => ids.has(id)), liveDrops: drops.length };
    }),
  });

  const plantRow = await page.evaluate(() => {
    const g = window.__game;
    const hash2D = (x,z,seed) => {
      let h = seed + Math.imul(x,374761393) + Math.imul(z,668265263);
      h = Math.imul(h ^ (h >>> 13),1274126177); h ^= h >>> 16;
      return (h >>> 0) / 4294967296;
    };
    const ground = (x,z) => g.terrain.groundHeightAt(x,z);
    const water = (x,z) => g.terrain.waterLevelAt(x,z);
    const anchors = [{x:356, threshold:.40, type:'cactus', id:79},
      {x:359, threshold:.50, type:'drygrass', id:80}, {x:362, threshold:.40, type:'deadbush', id:81}];
    const base = {x:358,z:256};
    for (let r=0;r<=36;r++) {
      for (let dx=-r;dx<=r;dx++) for (let dz=-r;dz<=r;dz++) {
        if (Math.max(Math.abs(dx),Math.abs(dz))!==r) continue;
        const centerX=base.x+dx, z=base.z+dz;
        const targets=[]; let ok=true;
        for (const a of anchors) {
          let best=null;
          for (let sx=-2;sx<=2&&!best;sx++) for (let sz=-2;sz<=2&&!best;sz++) {
            const x=centerX+(a.x-base.x)+sx, zz=z+sz, gy=ground(x,zz), y=gy+1;
            if (water(x,zz)>=gy || hash2D(x,zz,1^y)>=a.threshold) continue;
            const treeIds=[5,6,14,15,16,17,18,19,20,21,22,23,24,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73];
            let blocked=false; for(let h=1;h<=8;h++) if(treeIds.includes(g.terrain.blockAtWithTrees(x,gy+h,zz)&0x7fff)){blocked=true;break;}
            if(blocked) continue;
            best={x,y,z:zz,ground:gy,roll:hash2D(x,zz,1^y),threshold:a.threshold,type:a.type,id:a.id};
          }
          if (!best) { ok=false; break; }
          targets.push(best);
        }
        if (!ok) continue;
        if (new Set(targets.map(t=>`${t.x},${t.z}`)).size!==3) continue;
        const gs=targets.map(t=>t.ground);
        if (Math.max(...gs)-Math.min(...gs)>2) continue;
        const camX=centerX, camZ=z+12, camGround=ground(camX,camZ);
        if (water(camX,camZ)>=camGround || Math.abs(camGround-Math.round(gs.reduce((a,b)=>a+b,0)/3))>3) continue;
        return {targets, centerX, z, cameraGround:camGround,
          pose:{x:centerX,y:Math.round(gs.reduce((a,b)=>a+b,0)/3)+5,z:z+12,yaw:0,pitch:-0.28}};
      }
    }
    throw new Error('No dry row found for cactus/drygrass/deadbush drop scene');
  });
  await captureScene(SCENE_META[5], plantRow.pose, {
    time: 0.5,
    prepare: async () => page.evaluate(({ targets }) => {
      const g=window.__game;
      const all=[];
      for (const t of targets) {
        g.world.setBlockWorld(t.x,t.y,t.z,t.id);
        g.currentHit={x:t.x,y:t.y,z:t.z,nx:0,ny:1,nz:0};
        g.breakCarry=0; g.breakCarryBlock=null; g.breaking=null; g.breakHeld=true;
        g.updateBreaking(10); // actual mining side-effect logic
        all.push({target:{x:t.x,y:t.y,z:t.z,id:t.id,type:t.type,roll:t.roll,threshold:t.threshold},
          blockAfterBreak:g.world.getBlockWorld(t.x,t.y,t.z)&0x7fff});
      }
      g.debugAdvanceDrops(24,1/60);
      return { broken:all, drops:g.drops.snapshot() };
    }, { targets: plantRow.targets }),
    verify: async () => page.evaluate(() => {
      const ids=new Set(window.__game.drops.snapshot().map((d)=>d.id));
      const required=[331,332,281];
      return { required: required.map((id)=>({id,name:({331:'Кактусовая мякоть',332:'Сено',281:'Палка'})[id],present:ids.has(id)})),
        allPresent:required.every((id)=>ids.has(id)),liveDrops:window.__game.drops.snapshot().length };
    }),
  });

  const files = report.scenes.filter((scene) => scene.screenshot?.path).map((scene) => scene.screenshot.path);
  const hashes = report.scenes.filter((scene) => scene.screenshot?.sha256).map((scene) => scene.screenshot.sha256);
  report.fileHashCheck = { totalCaptured: files.length, uniqueSha256: new Set(hashes).size, duplicates: hashes.length - new Set(hashes).size };
  report.browserErrors = [...errors];
  report.overall = report.scenes.every((scene) => scene.status === 'PASS') && report.fileHashCheck.duplicates === 0 ? 'PASS' : 'PARTIAL/FAIL';
  writeFileSync(path.join(OUT, 'capture-phase-5-4.json'), JSON.stringify(report, null, 2));
  console.log(`\nOverall: ${report.overall}; captured=${files.length}/6; unique hashes=${report.fileHashCheck.uniqueSha256}; browser errors=${errors.size}`);
  console.log(`Report: docs/qa/phase-5-4/capture-phase-5-4.json`);
} catch (error) {
  report.browserErrors = [...errors, `fatal: ${error?.message ?? error}`];
  report.overall = 'PARTIAL/FAIL';
  writeFileSync(path.join(OUT, 'capture-phase-5-4.json'), JSON.stringify(report, null, 2));
  console.error(error?.stack ?? error);
  process.exitCode = 1;
} finally {
  await page?.close().catch(() => {});
  await context?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await server?.close().catch(() => {});
}
