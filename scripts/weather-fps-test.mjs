import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const port = await new Promise((resolve,reject) => { const s=net.createServer(); s.once('error',reject); s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));}); });
const base=`http://127.0.0.1:${port}/`;
const vite=spawn(process.execPath,[path.join(process.cwd(),'node_modules/vite/bin/vite.js'),'preview','--host','127.0.0.1','--port',String(port),'--strictPort'],{cwd:process.cwd(),stdio:'ignore',detached:true});
let browser;
const cleanup=async()=>{await browser?.close().catch(()=>{});try{process.kill(-vite.pid,'SIGTERM')}catch{vite.kill('SIGTERM')}};
const stats=(times)=>{const ms=times.filter(Number.isFinite).sort((a,b)=>a-b);const avg=ms.reduce((a,b)=>a+b,0)/Math.max(1,ms.length);const at=q=>ms[Math.min(ms.length-1,Math.floor((ms.length-1)*q))]??0;return{frames:ms.length,avgFrameMs:avg,fps:1000/avg,medianFrameMs:at(.5),p95FrameMs:at(.95),p95Fps:1000/at(.95)}};
try{
  let up=false;for(let i=0;i<100;i++){try{if((await fetch(base)).ok){up=true;break}}catch{}await delay(200)}if(!up)throw Error('preview not ready');
  browser=await chromium.launch({headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:960,height:540}});const errors=[];page.on('pageerror',e=>errors.push(e.stack??String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await page.goto(`${base}?autostart=1&radius=1&tier=low&light=low&ssgi=off`,{waitUntil:'domcontentloaded',timeout:120000});
  await page.waitForFunction(()=>typeof window.__askaPump==='function'&&!!window.__game,{timeout:120000});
  const timeout=240000,start=Date.now();let world;
  while(Date.now()-start<timeout){world=await page.evaluate(()=>({p:window.__game?.streamingProgress,c:window.__game?.world?.stats?.chunks}));if(world?.p?.ready&&world.p.queue===0&&world.c>0)break;await delay(300)}
  if(!world?.p?.ready||world.p.queue!==0)throw Error(`world stream failed to drain: ${JSON.stringify(world)}`);
  await page.evaluate(()=>document.getElementById('lock-overlay')?.classList.add('hidden'));
  const measure=async({value,x,z})=>{await page.evaluate(({v,x,z})=>{const g=window.__game.terrain.groundHeightAt(x,z);window.__askaDebugCam({x,y:g+2,z,yaw:0,pitch:-.48,tod:.4});window.__askaSetPrecipitation(v);},{v:value,x,z});await delay(3000);await page.evaluate(()=>window.__askaFrameTimeReset());await delay(30000);return page.evaluate(()=>({weather:window.__askaWeather?.(),times:window.__askaFrameTimeSnapshot?.().times??[],pool:window.__game?.weatherParticles?.points?.geometry?.drawRange?.count??null,capacity:window.__game?.weatherParticles?.points?.geometry?.getAttribute('position')?.count??null,geometries:window.__game?.renderer?.info?.memory?.geometries??null,textures:window.__game?.renderer?.info?.memory?.textures??null,children:window.__game?.scene?.children?.filter(x=>x.type==='Points').length??null}));};
  // Координаты подбираются под биомы: dry/rain — temperate, snow — taiga (snowline=1.0).
  const dry=await measure({value:0,x:-2632,z:2152});   // temperate, precip=0 → none
  const rain=await measure({value:1,x:-2584,z:2152});  // temperate, precip=1 → rain
  const snow=await measure({value:1,x:-2656,z:2240});  // taiga, snowline=1.0, precip=1 → snow
  const pack=s=>({...stats(s.times),state:s.weather,poolDrawCount:s.pool,poolCapacity:s.capacity,geometries:s.geometries,textures:s.textures,pointsObjects:s.children});
  const result={renderer:'Chromium headless / SwiftShader (software; not physical-GPU benchmark)',viewport:'960x540',radius:1,queueDrained:world,withoutWeather:pack(dry),rain:pack(rain),snow:pack(snow),poolStableAcrossSwitches:dry.capacity===rain.capacity&&rain.capacity===snow.capacity&&dry.children===rain.children&&rain.children===snow.children,errors};
  writeFileSync('docs/qa/phase-5-3/weather-fps.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));if(errors.length||dry.pool!==0||rain.pool!==1400||snow.pool!==1400||rain.weather?.kind!=='rain'||snow.weather?.kind!=='snow'||dry.capacity!==1400||rain.capacity!==1400||snow.capacity!==1400||dry.children!==1||rain.children!==1||snow.children!==1||!result.poolStableAcrossSwitches)process.exitCode=1;
}catch(e){console.error(e.stack??e);process.exitCode=1}finally{await cleanup()}
