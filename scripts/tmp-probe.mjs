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
await p.evaluate(()=>{
  window.__askaDebugCam?.({x:-61.5,y:18.9,z:110.75,yaw:Math.PI/2,pitch:-0.12,tod:0.62});
  window.__askaRecenterWater?.(-74,108);
  window.__askaPump(1/60,90,false);
});
console.log(JSON.stringify(await p.evaluate(()=>{
  const ws=window.__askaWater; const sim=ws?.sim; if(!sim) return {err:'no sim'};
  const eta=sim.heights(); let mx=0,mn=0,n=0;
  for(let i=0;i<eta.length;i++){ if(Math.abs(eta[i])>0.001)n++; mx=Math.max(mx,eta[i]); mn=Math.min(mn,eta[i]); }
  const g=ws.gradX; let gm=0; for(let i=0;i<g.length;i++) gm=Math.max(gm,Math.abs(g[i]));
  let wet=0; for(const w of ws.wet) if(w>0.5) wet++;
  let mk=0, dmax=0; for(const m of sim.mask) if(m) mk++;
  const dp=sim.depth; for(let i=0;i<dp.length;i++) dmax=Math.max(dmax,dp[i]);
  return {camPos:[ws.mesh.position.x,ws.mesh.position.y,ws.mesh.position.z], visible:ws.mesh.visible, size:sim.size, origin:[sim.originX,sim.originZ], etaNonZero:n, etaMax:mx, etaMin:mn, gradMax:gm, maskCells:mk, depthMax:dmax, simTimeOK:true, wetVerts:wet, wet:ws.wet.length};
}),null,1));
await b.close(); vite.kill('SIGTERM');
