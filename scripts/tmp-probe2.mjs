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
await p.evaluate(()=>{window.__askaDebugCam?.({x:-61.5,y:18.9,z:110.75,yaw:Math.PI/2,pitch:-0.12,tod:0.62});window.__askaRecenterWater?.(-74,108);window.__askaPump(1/60,60,false);});
console.log(JSON.stringify(await p.evaluate(()=>{
  const ws=window.__askaWater; const geo=ws.mesh.geometry;
  const pos=geo.attributes.position.array, wet=ws.wet;
  let mnx=1e9,mxx=-1e9,mny=1e9,mxy=-1e9,mnz=1e9,mxz=-1e9,n=0;
  for(let i=0;i<wet.length;i++){ if(wet[i]>0.5){ const x=pos[i*3],y=pos[i*3+1],z=pos[i*3+2];
    if(y<-100) continue; n++; mnx=Math.min(mnx,x);mxx=Math.max(mxx,x);mny=Math.min(mny,y);mxy=Math.max(mxy,y);mnz=Math.min(mnz,z);mxz=Math.max(mxz,z);} }
  return {mesh:ws.mesh.position.toArray(), n, box:[mnx,mny,mnz,mxx,mxy,mxz], layers: ws.mesh.parent?ws.mesh.parent.type:null};
}),null,1));
await b.close(); vite.kill('SIGTERM');
