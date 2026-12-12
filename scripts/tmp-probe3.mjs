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
p.on('console',m=>{const t=m.text(); if(t.includes('NaN')||t.includes('GL_INVALID')||t.includes('THREE')) console.log('LOG',t.slice(0,160));});
await p.goto(`${BASE}/?cinematic=1&radius=1&record=1&drain&warmup=0&pbr=2&ssgi=low&waterdebug=15`,{waitUntil:'domcontentloaded',timeout:240000});
for(let i=0;i<600;i++){if(await p.evaluate(()=>typeof window.__askaPump==='function'))break;await delay(200);}
await p.evaluate(()=>{window.__askaDebugCam?.({x:-61.5,y:18.9,z:110.75,yaw:Math.PI/2,pitch:-0.12,tod:0.62});window.__askaRecenterWater?.(-74,108);window.__askaPump(1/60,40,false);});
await p.evaluate(()=>window.__askaImpulsePending=true);
console.log(JSON.stringify(await p.evaluate(()=>{
  window.__askaSplashAt(-74,108,0.2);
  const ws=window.__askaWater; const sim=ws.sim; const eta=sim.heights();
  let mx=0,n=0; for(const e of eta){ if(Math.abs(e)>1e-4)n++; mx=Math.max(mx,Math.abs(e)); }
  const g=ws.gradX; let gm=0; for(const v of g) gm=Math.max(gm,Math.abs(v));
  // вершины вокруг центра пруда
  const pos=ws.mesh.geometry.attributes.position.array, wet=ws.wet;
  const near=[]; for(let i=0;i<wet.length;i++){ if(wet[i]>0.5){ const x=pos[i*3],z=pos[i*3+2]; if(Math.abs(x+74)<3&&Math.abs(z-108)<3) near.push([+x.toFixed(1),+pos[i*3+1].toFixed(2),+z.toFixed(1),+g[i].toFixed(3)]); } }
  // Где вообще вода: габариты и центр масс маски в мировых координатах
  const s2=sim.size, ox=sim.originX, oz=sim.originZ;
  let mnx=1e9,mxx=-1e9,mnz=1e9,mxz=-1e9,cx=0,cz=0,k=0;
  for(let z=0;z<s2;z++)for(let x=0;x<s2;x++){ if(!sim.mask[z*s2+x]) continue;
    const wx=ox+x+0.5, wz=oz+z+0.5; mnx=Math.min(mnx,wx);mxx=Math.max(mxx,wx);mnz=Math.min(mnz,wz);mxz=Math.max(mxz,wz);cx+=wx;cz+=wz;k++; }
  return {etaN:n, etaMax:mx, gradMax:gm, waterCells:k, box:[mnx,mnz,mxx,mxz], center:[cx/k,cz/k]};
}),null,1));
await b.close(); vite.kill('SIGTERM');
