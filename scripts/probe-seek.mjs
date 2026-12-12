import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
const log=(...a)=>console.log(new Date().toISOString().slice(11,19),...a);
mkdirSync('screenshots/check',{recursive:true});
const srv=net.createServer(); await new Promise(r=>srv.listen(0,'127.0.0.1',r));
const PORT=srv.address().port; await new Promise(r=>srv.close(r));
const BASE=`http://127.0.0.1:${PORT}/`;
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',String(PORT),'--strictPort'],{stdio:'ignore',detached:true});
for(let i=0;i<80;i++){try{const r=await fetch(BASE);if(r.ok)break;}catch{}await delay(300);}
const browser=await chromium.launch({headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:960,height:540}});
page.on('pageerror',e=>log('[err]',String(e).slice(0,240)));
await page.goto(`${BASE}/?cinematic=1&radius=1&record=1&drain&warmup=0&pbr=2&ssgi=medium`,{waitUntil:'domcontentloaded',timeout:180000});
for(let i=0;i<400;i++){if(await page.evaluate(()=>typeof window.__askaPump==='function'))break;await delay(200);}
for(let i=0;i<3000;i++){const ok=await page.evaluate(()=>{window.__askaPump(1/30,1,false);const t=document.getElementById('stats')?.textContent??'';return /Чанков:\s*[1-9]/.test(t)&&/в очереди:\s*0/.test(t);});if(ok)break;await delay(200);}
log('ready');
const shots=JSON.parse(process.argv[2]??'[[2,"forest"],[9,"water"]]');
for(const [t,name] of shots){
  const d=await page.evaluate(([t])=>{
    window.__askaSeek?.(t);
    window.__askaPump?.(1/60,6,true);
    return document.querySelector('canvas')?.toDataURL('image/jpeg',0.93)??'';
  },[t]);
  if(!d){log('fail',name);continue;}
  writeFileSync(`screenshots/check/s-${name}.jpg`,Buffer.from(d.split(',')[1],'base64'));
  log('shot',name);
}
await browser.close(); vite.kill('SIGTERM');
