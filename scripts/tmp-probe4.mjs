import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
const srv=net.createServer(); await new Promise(r=>srv.listen(0,'127.0.0.1',r));
const PORT=srv.address().port; await new Promise(r=>srv.close(r));
const BASE=`http://127.0.0.1:${PORT}/`;
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',String(PORT),'--strictPort'],{stdio:'ignore',detached:true});
for(let i=0;i<80;i++){try{const r=await fetch(BASE);if(r.ok)break;}catch{}await delay(300);}
const b=await chromium.launch({headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage({viewport:{width:320,height:180}});
await p.goto(`${BASE}/?cinematic=1&radius=1&record=1&drain&warmup=0&pbr=2&ssgi=low&waterdebug=0`,{waitUntil:'domcontentloaded',timeout:240000});
for(let i=0;i<600;i++){if(await p.evaluate(()=>typeof window.__askaPump==='function'))break;await delay(200);}
await p.evaluate(()=>{window.__askaDebugCam?.({x:-61.5,y:18.9,z:110.75,yaw:Math.PI/2,pitch:-0.12,tod:0.62});window.__askaPump(1/60,10,false);});
console.log('A before impulse/origin', JSON.stringify(await p.evaluate(()=>[window.__askaWater.sim.originX,window.__askaWater.sim.originZ])));
await p.evaluate(()=>window.__askaSplashAt(-74,108,0.1));
console.log('B after impulse', JSON.stringify(await p.evaluate(()=>{const s=window.__askaWater.sim; return {origin:[s.originX,s.originZ], acc:s.acc, stepN: s._dbgSteps??null, etaMax: Math.max(...Array.from(s.heights()).map(Math.abs))};})));
await p.evaluate(()=>{window.__askaPump(1/60,60,false);});
console.log('C after pump', JSON.stringify(await p.evaluate(()=>{const s=window.__askaWater.sim; return {origin:[s.originX,s.originZ], etaMax: Math.max(...Array.from(s.heights()).map(Math.abs))};})));
await b.close(); vite.kill('SIGTERM');
