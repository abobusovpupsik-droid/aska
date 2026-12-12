import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
const log = (...a) => console.log(new Date().toISOString().slice(11,19), ...a);
const srv = net.createServer(); await new Promise(r=>srv.listen(0,'127.0.0.1',r));
const PORT = srv.address().port; await new Promise(r=>srv.close(r));
const BASE = `http://127.0.0.1:${PORT}/`;
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',String(PORT),'--strictPort'], {stdio:'ignore',detached:true});
for (let i=0;i<80;i++){ try{ const r=await fetch(BASE); if(r.ok) break; }catch{} await delay(300); }
const browser = await chromium.launch({headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page = await browser.newPage({viewport:{width:960,height:540}});
page.on('pageerror', e=>log('[err]', String(e).slice(0,200)));
await page.goto(`${BASE}/?radius=2&record=1&drain&warmup=0&pbr=2&ssgi=medium`,{waitUntil:'domcontentloaded',timeout:180000});
for(let i=0;i<400;i++){ if(await page.evaluate(()=>typeof window.__askaPump==='function')) break; await delay(200); }
for(let i=0;i<3000;i++){ const ok=await page.evaluate(()=>{ window.__askaPump(1/30,1,false); const t=document.getElementById('stats')?.textContent??''; return /Чанков:\s*[1-9]/.test(t)&&/в очереди:\s*0/.test(t); }); if(ok) break; await delay(200); }
log('ready');
const cam = [-61.5, 18.9, 110.75, Math.PI/2, -0.12];
for (const [name, tod] of [['dusk',0.60],['night',0.95]]) {
  const d = await page.evaluate(([tod,cam])=>{
    window.__askaDebugCam?.({x:cam[0],y:cam[1],z:cam[2],yaw:cam[3],pitch:cam[4],tod});
    window.__askaPump?.(1/60,10,true);
    return document.querySelector('canvas')?.toDataURL('image/jpeg',0.93)??'';
  },[tod,cam]);
  if(!d){log('fail',name);continue;}
  writeFileSync(`screenshots/check/v-${name}.jpg`, Buffer.from(d.split(',')[1],'base64'));
  log('shot',name);
}
await browser.close(); vite.kill('SIGTERM');
