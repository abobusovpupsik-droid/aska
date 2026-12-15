import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { TerrainGenerator } from '../src/world/TerrainGenerator.ts';
import { treeAtColumn } from '../src/world/trees.ts';
import { biomeAt } from '../src/world/biomes.ts';
import { blockIdOf } from '../src/world/BlockState.ts';
import { BlockId } from '../src/world/BlockRegistry.ts';
import { CHUNK_SIZE } from '../src/utils/constants.ts';

const seed = 1337, perSceneTimeout = Number(process.env.QA_SCENE_TIMEOUT_MS) || 180_000;
const SCENES = {
  taiga: { file: '01-taiga-five-conifers-berries.png', x: -2656, z: 2240, tod: .50, precip: 0, region: 1, cameraHeight: 38, cameraFov: 68, yaw: 2.20, pitch: -.55, description: 'Пять пород хвои: сосна, кедр, ель, пихта, лиственница; снег и куст брусники', requiredBiome: 'taiga', kinds: ['pine','cedar','spruce','fir','larch'], plants: ['BerryLingonberry'], snowCover: true },
  desert: { file: '02-desert-species-dunes.png', x: -2635, z: 2045, tod: .50, precip: 0, region: 1, cameraHeight: 40, cameraFov: 58, yaw: 0, pitch: -.47, description: 'Дюны, баобаб, саксаул, финиковая пальма, юкка и сухая трава', requiredBiome: 'desert', kinds: ['baobab','saxaul','palm'], plants: ['Cactus','Yucca','DeadBush','DryGrass'] },
  snowy: { file: '03-snowfall.png', x: -2544, z: 2288, tod: .50, precip: 1, region: 1, cameraHeight: 18, cameraFov: 55, yaw: .7, pitch: -.35, description: 'Снежная поверхность, заснеженные хвойные, сильный снегопад', requiredBiome: 'snowy', snowCaps: true },
  mountain: { file: '04-mountain-overlay.png', x: -2640, z: 2448, tod: .50, precip: 0, region: 1, cameraHeight: 50, yaw: .15, pitch: -.56, description: 'Горный overlay: скалы, обрывы, высотные пояса', mountainMin: .60 },
  forestTaiga: { file: '05-transition-forest-taiga.png', x: -2576, z: 2288, tod: .50, precip: 0, region: 1, cameraHeight: 30, yaw: -Math.PI/2, pitch: -.42, description: 'Плавный лес → тайга, без резкой стены', transition: ['temperate','taiga'] },
  forestDesert: { file: '06-transition-forest-desert.png', x: -2628, z: 1988, tod: .50, precip: 0, region: 1, cameraHeight: 30, yaw: -Math.PI/2, pitch: -.42, description: 'Плавный лес → пустыня, без резкой стены', transition: ['temperate','desert'] },
  river: { file: '07-river.png', x: -760, z: 170, tod: .50, precip: 0, region: 1, cameraHeight: 13, yaw: 0, pitch: -.48, description: 'Естественная река: природные water voxels над руслом', water: 'river' },
  lake: { file: '08-lake.png', x: 668, z: 584, tod: .50, precip: 0, region: 1, cameraHeight: 18, yaw: .6, pitch: -.60, description: 'Естественное озеро: природные water voxels, не река', water: 'lake' },
  caveOre: { file: '09-natural-cave-ore.png', x: 137, z: -120, tod: .50, precip: 0, region: 1, cameraY: 0, yaw: Math.PI/2, pitch: -.72, description: 'Естественная пещера и руда в стене; raycast witness без ручных правок', caveOre: true },
};
const GROUPS = {
  biomes: ['taiga','desert','snowy'],
  ridges: ['mountain','forestTaiga','forestDesert'],
  water: ['river','lake'],
  cave: ['caveOre'],
};
const chosen = process.argv[2] ?? 'biomes';
const sceneNames = GROUPS[chosen] ?? chosen.split(',');
const requested = sceneNames.map(name => SCENES[name]).filter(Boolean);
if (!requested.length) throw Error(`Choose group (${Object.keys(GROUPS).join('|')}) or scenes: ${Object.keys(SCENES).join(',')}`);

const outDir = path.resolve('docs/qa/phase-5-3'); mkdirSync(outDir, { recursive: true });
const terrain = new TerrainGenerator(seed);
function offlineWitness(scene) {
  const ccx = Math.floor(scene.x / CHUNK_SIZE), ccz = Math.floor(scene.z / CHUNK_SIZE);
  const minX = (ccx - scene.region) * CHUNK_SIZE, maxX = (ccx + scene.region + 1) * CHUNK_SIZE - 1;
  const minZ = (ccz - scene.region) * CHUNK_SIZE, maxZ = (ccz + scene.region + 1) * CHUNK_SIZE - 1;
  const species = new Map(), plants = new Map(), snowKinds = new Set();
  const snowLeafIds = new Set([BlockId.LeavesPineSnow,BlockId.LeavesCedarSnow,BlockId.LeavesSpruceSnow,BlockId.LeavesFirSnow,BlockId.LeavesLarchSnow]);
  for (let x = minX; x <= maxX; x++) for (let z = minZ; z <= maxZ; z++) {
    const tree = treeAtColumn(x, z, seed, (a,b)=>terrain.groundHeightAt(a,b), 14, (a,b)=>terrain.waterLevelAt(a,b));
    if (tree && !species.has(tree.kind)) species.set(tree.kind, {x,z,leaves:tree.leaves});
    if(tree&&snowLeafIds.has(tree.leaves))snowKinds.add(tree.kind);
    if (scene.plants || scene.caveOre) {
      const y = terrain.groundHeightAt(x,z) + 1;
      const id = blockIdOf(terrain.blockAtWithTrees(x,y,z));
      for (const plant of scene.plants ?? []) if (id === BlockId[plant] && !plants.has(plant)) plants.set(plant,{x,y,z});
    }
  }
  const h = terrain.groundHeightAt(scene.x,scene.z), biome = biomeAt(scene.x,scene.z,seed,h);
  const result = { biome: biome.primary, weights: biome.weights, mountain: biome.mountain, snowline: biome.snowline, h, species:Object.fromEntries(species), plants:Object.fromEntries(plants) };
  if(scene.requiredBiome && biome.primary!==scene.requiredBiome)throw Error(`${scene.file}: expected ${scene.requiredBiome}, got ${biome.primary}`);
  if(scene.mountainMin!==undefined&&biome.mountain<scene.mountainMin)throw Error(`${scene.file}: mountain overlay ${biome.mountain.toFixed(2)} below ${scene.mountainMin}`);
  if(scene.transition&&scene.transition.some(id=>biome.weights[id]<.15))throw Error(`${scene.file}: transition weights too abrupt ${JSON.stringify(biome.weights)}`);
  if(scene.snowCover&&biome.snowline<.5)throw Error(`${scene.file}: taiga snowline absent`);
  if (scene.kinds) {
    const missing = scene.kinds.filter(kind => !species.has(kind));
    if (missing.length) throw Error(`${scene.file}: natural tree witness missing ${missing.join(', ')}`);
  }
  if (scene.plants) {
    const missing = scene.plants.filter(kind => !plants.has(kind));
    if (missing.length) throw Error(`${scene.file}: natural plant witness missing ${missing.join(', ')}`);
  }
  if (scene.snowCaps) {
    result.snowCappedKinds = [...snowKinds];
    if (!['spruce','fir'].every(kind=>result.snowCappedKinds.includes(kind)) || biome.snowline < .5) throw Error(`${scene.file}: snow-covered spruce/fir witness missing: ${result.snowCappedKinds.join(',')}`);
  }
  if (scene.water) {
    const y = terrain.waterLevelAt(scene.x,scene.z), raw = terrain.blockAt(scene.x,y,scene.z), id = blockIdOf(raw), rf=terrain.riverFactor(scene.x,scene.z);
    result.waterWitness = {x:scene.x,y,z:scene.z,id,riverFactor:rf};
    if (id !== BlockId.Water || (scene.water==='river' && rf < .6) || (scene.water==='lake' && rf > .2)) throw Error(`${scene.file}: natural water witness failed ${JSON.stringify(result.waterWitness)}`);
  }
  if (scene.caveOre) {
    result.caveOreWitness = {cave: terrain.blockAt(137,16,-120),ore: terrain.blockAt(136,16,-120)};
    if (result.caveOreWitness.cave !== BlockId.Air || result.caveOreWitness.ore !== BlockId.RedstoneOre) throw Error(`${scene.file}: terrain witness mismatch ${JSON.stringify(result.caveOreWitness)}`);
  }
  return result;
}

const port = await new Promise((res, rej) => { const s=net.createServer(); s.once('error',rej); s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));}); });
const base=`http://127.0.0.1:${port}/`;
const vite=spawn(process.execPath,[path.join(process.cwd(),'node_modules/vite/bin/vite.js'),'preview','--host','127.0.0.1','--port',String(port),'--strictPort'],{cwd:process.cwd(),stdio:'ignore',detached:true});
let browser;
const cleanup=async()=>{await browser?.close().catch(()=>{});try{process.kill(-vite.pid,'SIGTERM')}catch{vite.kill('SIGTERM')}};
try {
  let up=false; for(let i=0;i<100;i++){try{if((await fetch(base)).ok){up=true;break}}catch{}await delay(200)} if(!up) throw Error('preview did not start');
  browser=await chromium.launch({headless:true,args:['--no-sandbox','--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const perScene=[], allErrors=[];
  for(const scene of requested){
    const page=await browser.newPage({viewport:{width:960,height:540},deviceScaleFactor:1}), errors=[];
    page.on('pageerror',e=>errors.push(e.stack??String(e))); page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    const t0=Date.now(), witness=offlineWitness(scene);
    const initial=`${base}?record=1&radius=6&seed=${seed}&tier=low&light=low&ssgi=off&ssao=off&pbr=0&cam=${scene.x},70,${scene.z},0,-.35`;
    await page.goto(initial,{waitUntil:'domcontentloaded',timeout:120000});
    await page.waitForFunction(()=>typeof window.__askaPump==='function'&&typeof window.__askaDebugCam==='function'&&!!window.__game,{timeout:120000});
    await page.evaluate(({x,z,cameraHeight,cameraFov,yaw,pitch,precip,tod,caveOre})=>{
      const game=window.__game,g=game.terrain.groundHeightAt(x,z);
      if(caveOre) window.__askaSetCam?.(142.5,18,-119.5,Math.PI/2,-.52);
      else window.__askaDebugCam({x,y:g+cameraHeight,z,yaw,pitch,tod});
      if(cameraFov){game.camera.fov=cameraFov;game.camera.updateProjectionMatrix();}
      window.__askaSetTimeOfDay?.(tod);
      window.__askaSetPrecipitation(precip);
      document.getElementById('lock-overlay')?.classList.add('hidden');
      for(const el of document.querySelectorAll('#crosshair,#health-hud,#hud,#hotbar,#break-progress,#lock-overlay'))el.style.display='none';
    },scene);
    const cx=Math.floor(scene.x/CHUNK_SIZE),cz=Math.floor(scene.z/CHUNK_SIZE),r=scene.region;
    let ready=false,state;
    while(Date.now()-t0<perSceneTimeout){
      await page.evaluate(()=>window.__askaPump(1/60,12,false)); await delay(35);
      state=await page.evaluate(({cx,cz,r})=>{
        const g=window.__game;let missing=[];
        for(let x=cx-r;x<=cx+r;x++)for(let z=cz-r;z<=cz+r;z++)if(!g.world.hasColumn(x,z))missing.push(`${x},${z}`);
        return {missing,loaded:g.world.stats?.chunks??0,queue:g.streamingProgress?.queue,ready:g.streamingProgress?.ready};
      },{cx,cz,r});
      if(!state.missing.length){ready=true;break;}
    }
    if(!ready)throw Error(`${scene.file}: local radius ${r} chunk columns not ready after ${Math.round((Date.now()-t0)/1000)}s: ${JSON.stringify(state)}`);
    let runtimeWitness=await page.evaluate(({x,z,water,caveOre,precip})=>{
      const g=window.__game;
      if(water){window.__askaPump(1/60,10,false);window.__askaPump(1/60,1,true);const y=g.terrain.waterLevelAt(x,z);return{waterId:g.terrain.blockAt(x,y,z),waterY:y,riverFactor:g.terrain.riverFactor(x,z),edits:g.world.editLog.size};}
      if(caveOre){window.__askaPump(1/60,8,false);window.__askaPump(1/60,1,true);const hit=g.currentHit;return{cave:g.terrain.blockAt(137,16,-120),ore:g.terrain.blockAt(136,16,-120),hit:hit&&[hit.x,hit.y,hit.z],edits:g.world.editLog.size};}
      const before=precip>0?g.weatherParticles.positions.slice():null;
      window.__askaPump(1/60,10,false);window.__askaPump(1/60,1,true);
      const w=window.__askaWeather?.(),p=g.weatherParticles;let moved=0;if(before)for(let i=0;i<before.length;i+=3)if(before[i]!==p.positions[i]||before[i+1]!==p.positions[i+1]||before[i+2]!==p.positions[i+2])moved++;
      return{biome:g.terrain.blockAt(x,g.terrain.groundHeightAt(x,z),z),weather:w,drawCount:p.points.geometry.drawRange.count,capacity:p.points.geometry.getAttribute('position').count,points:g.scene.children.filter(o=>o.type==='Points').length,movedParticles:moved};
    },scene);
    if(scene.water&&runtimeWitness.waterId!==BlockId.Water)throw Error(`${scene.file}: runtime water changed ${JSON.stringify(runtimeWitness)}`);
    if(scene.caveOre&&(runtimeWitness.ore!==BlockId.RedstoneOre||runtimeWitness.cave!==BlockId.Air||runtimeWitness.hit?.join(',')!=='136,16,-120'||runtimeWitness.edits!==0))throw Error(`${scene.file}: natural raycast witness failed ${JSON.stringify(runtimeWitness)}`);
    if(scene.precip>0&&(runtimeWitness.weather?.kind!=='snow'||runtimeWitness.weather?.precipitation!==1||runtimeWitness.drawCount!==1400||runtimeWitness.capacity!==1400||runtimeWitness.points!==1||runtimeWitness.movedParticles===0))throw Error(`${scene.file}: snowfall runtime witness failed ${JSON.stringify(runtimeWitness)}`);
    await delay(180);
    if(errors.length)throw Error(`${scene.file}: browser errors: ${errors.join('\n')}`);
    const imagePath=path.join(outDir,scene.file); await page.screenshot({path:imagePath,timeout:60000});
    const shot={file:scene.file,description:scene.description,path:imagePath,radius:6,viewport:'960x540',localRegionColumns:`${2*r+1}x${2*r+1}`,streamingQueueAtCapture:state.queue,streamingReadyAtCapture:state.ready,seconds:Math.round((Date.now()-t0)/1000),offlineWitness:witness,runtimeWitness};
    perScene.push(shot); console.log(JSON.stringify(shot));
    allErrors.push(...errors); await page.close();
  }
  const result={group:chosen,seed,radius:6,viewport:'960x540',postprocess:'SSGI off; SSAO off; low tier',scenes:perScene,browserErrors:allErrors};
  const jsonPath=path.join(outDir,`capture-${chosen}.json`);writeFileSync(jsonPath,JSON.stringify(result,null,2));console.log('saved',jsonPath);if(allErrors.length)process.exitCode=1;
  await cleanup();
}catch(e){console.error(e.stack??e);await cleanup();process.exitCode=1;}
