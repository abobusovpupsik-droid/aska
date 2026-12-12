/** Скриншот леса из живой игры: ждём дренаж чанков, потом кадр. */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
const log=(...a)=>console.log(new Date().toISOString().slice(11,19),...a);
const radius = process.argv[2] ?? '2';
const out = process.argv[3] ?? 'screenshots/check/forest.jpg';
mkdirSync('screenshots/check',{recursive:true});
const srv=net.createServer(); await new Promise(r=>srv.listen(0,'127.0.0.1',r));
const PORT=srv.address().port; await new Promise(r=>srv.close(r));
const BASE=`http://127.0.0.1:${PORT}/`;
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',String(PORT),'--strictPort'],{stdio:'ignore',detached:true});
for(let i=0;i<80;i++){try{const r=await fetch(BASE);if(r.ok)break;}catch{}await delay(300);}
const browser=await chromium.launch({headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:960,height:540}});
page.on('pageerror',e=>log('[err]',String(e).slice(0,240)));
await page.goto(`${BASE}/?cinematic=1&radius=${radius}&record=1&drain&warmup=0&pbr=2&ssgi=low`,{waitUntil:'domcontentloaded',timeout:240000});
for(let i=0;i<600;i++){if(await page.evaluate(()=>typeof window.__askaPump==='function'))break;await delay(200);}
log('pump');
let drained=false;
for(let i=0;i<4000;i++){
  const r=await page.evaluate(()=>{window.__askaPump(1/30,1,false);const t=document.getElementById('stats')?.textContent??'';return {ok:/Чанков:\s*[1-9]/.test(t)&&/в очереди:\s*0/.test(t),t};});
  if(r.ok){log('drained', r.t.slice(0,80));drained=true;break;}
  if(i%100===0) log(r.t.slice(0,70));
  await delay(250);
}
if(!drained) log('drain timeout');
const t=Number(process.argv[4] ?? 2);
const d=await page.evaluate(([t])=>{window.__askaSeek?.(t);window.__askaPump?.(1/60,8,true);return document.querySelector('canvas')?.toDataURL('image/jpeg',0.93)??'';},[t]);
if(d){writeFileSync(out,Buffer.from(d.split(',')[1],'base64'));log('saved',out);}
await browser.close(); vite.kill('SIGTERM');
