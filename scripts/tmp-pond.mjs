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
await p.goto(`${BASE}/?cinematic=1&radius=1`,{waitUntil:'domcontentloaded',timeout:240000});
for(let i=0;i<400;i++){if(await p.evaluate(()=>typeof window.__askaPump==="function"))break;await delay(200);}
for(const [x,z] of [[-74,108],[-64,114],[-80,100],[-56,120]]){
  console.log(x,z,JSON.stringify(await p.evaluate(([x,z])=>window.__askaPond(x,z,18),[x,z])).slice(0,180));
}
await b.close(); vite.kill('SIGTERM');
