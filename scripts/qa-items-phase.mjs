import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { mkdirSync } from 'node:fs';

const outDir = 'docs/qa/phase-5-2';
mkdirSync(outDir, { recursive: true });
const server = net.createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
await new Promise((resolve) => server.close(resolve));
const vite = spawn(process.execPath, [path.join(process.cwd(), 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: 'ignore', detached: true });
let browser;
try {
  const started = Date.now();
  while (Date.now() - started < 60000) {
    try { if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(300000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  await page.goto(`http://127.0.0.1:${port}/?autostart=1&drain&seed=1337&radius=2&fps=0`, { waitUntil: 'load', timeout: 300000 });
  await page.waitForFunction(() => typeof window.__askaGameRef === 'function' && window.__askaGameRef() && typeof window.__askaPump === 'function', undefined, { timeout: 300000 });
  await page.evaluate(() => { window.__askaPump(1/60, 12, false); window.__askaPump(1/60, 3, true); document.getElementById('lock-overlay')?.classList.add('hidden'); });

  const functionality = await page.evaluate(() => {
    const g = window.__askaGameRef();
    const screen = g.inventoryScreen;
    const inv = screen.inventory;
    const clear = () => { inv.hotbar.fill(null); inv.main.fill(null); inv.craft.fill(null); inv.armor.fill(null); inv.setSelected(0); screen.renderAll(); };
    clear();

    // Armor applies once through Player.applyDamage and wears equipped pieces.
    inv.armor[0] = { id:306,count:1,durability:165 };
    inv.armor[1] = { id:307,count:1,durability:240 };
    inv.armor[2] = { id:308,count:1,durability:225 };
    inv.armor[3] = { id:309,count:1,durability:195 };
    g.player.setHealthForTest(20);
    const dealt = g.debugApplyDamage(10);
    const armor = { defense: inv.getArmorDefense(), dealt, health: g.player.health, remaining: inv.armor.map(s=>s?.durability??0) };
    if (armor.defense !== 15 || Math.abs(dealt-4)>1e-8 || armor.health !== 16 || armor.remaining.join(',') !== '164,239,224,194') throw new Error(`armor damage path ${JSON.stringify(armor)}`);

    // Right-click food path, no hunger and no consumption at full HP.
    clear(); g.player.setHealthForTest(10);
    inv.hotbar[0] = { id:295,count:1,durability:0 };
    screen.renderAll();
    const ate = g.eatSelectedFood();
    const food = { ate, health:g.player.health, remaining:inv.hotbar[0]?.count??0 };
    if (!ate || food.health !== 11 || food.remaining !== 0) throw new Error(`food path ${JSON.stringify(food)}`);
    inv.hotbar[0] = { id:318,count:1,durability:0 };
    g.player.setHealthForTest(10); screen.renderAll();
    const cookedAte = g.eatSelectedFood();
    if (!cookedAte || g.player.health !== 16) throw new Error('cooked food healing failed');

    // Melee attacks record the declared damage and spend one durability.
    clear(); inv.hotbar[0] = { id:297,count:1,durability:60 }; screen.renderAll();
    const meleeHandled = g.debugUseSelectedWeapon();
    const melee = { handled:meleeHandled, action:g.lastWeaponAction, durability:inv.hotbar[0]?.durability };
    if (!meleeHandled || melee.action?.kind !== 'melee' || melee.action.damage !== 4 || melee.durability !== 59) throw new Error(`melee action ${JSON.stringify(melee)}`);

    // Musket: one bullet per shot, 2 s reload, shot pellets are not accepted.
    clear(); inv.hotbar[0] = { id:301,count:1,durability:180 }; inv.main[0] = { id:321,count:2,durability:0 }; screen.renderAll();
    g.playedSec = 0; g.rangedUseState = { readyAt:0, shotsFired:0 };
    g.debugUseSelectedWeapon();
    const first = { shots:g.rangedUseState.shotsFired, bullets:inv.countOwned(321), durability:inv.hotbar[0]?.durability, reload:g.rangedUseState.readyAt };
    g.debugUseSelectedWeapon();
    const blocked = { shots:g.rangedUseState.shotsFired, bullets:inv.countOwned(321) };
    g.playedSec = 2.01; g.debugUseSelectedWeapon();
    const second = { shots:g.rangedUseState.shotsFired, bullets:inv.countOwned(321) };
    if (first.shots!==1 || first.bullets!==1 || first.durability!==179 || first.reload!==2 || blocked.shots!==1 || blocked.bullets!==1 || second.shots!==2 || second.bullets!==0) throw new Error(`musket reload/ammo ${JSON.stringify({first,blocked,second})}`);
    clear(); inv.hotbar[0] = { id:301,count:1,durability:180 }; inv.main[0] = { id:322,count:1,durability:0 }; screen.renderAll();
    g.rangedUseState = { readyAt:0, shotsFired:0 }; g.playedSec=0; g.debugUseSelectedWeapon();
    const wrongAmmoAccepted = g.rangedUseState.shotsFired !== 0 || inv.countOwned(322) !== 1;
    if (wrongAmmoAccepted) throw new Error('musket accepted shot pellet instead of bullet');

    // Health HUD responds to damage/heal and exposes its current meter value.
    clear(); g.player.setHealthForTest(20); g.debugApplyDamage(8);
    const hud = { health:g.player.health, value:document.getElementById('health-value')?.textContent, width:document.getElementById('health-fill')?.style.width };
    if (hud.health!==12 || hud.value!=='12/20' || hud.width!=='60%') throw new Error(`health HUD ${JSON.stringify(hud)}`);
    return { armor, food, melee, musket:{first,blocked,second}, hud };
  });
  console.log('item gameplay paths', JSON.stringify(functionality));

  const capture = async (file) => {
    await page.evaluate(() => { document.getElementById('lock-overlay')?.classList.add('hidden'); window.__askaPump(1/60, 2, true); });
    await page.screenshot({ path:`${outDir}/${file}` });
    console.log('saved', `${outDir}/${file}`);
  };
  const clearInventory = () => page.evaluate(() => {
    const g=window.__askaGameRef(), inv=g.inventoryScreen.inventory;
    inv.hotbar.fill(null); inv.main.fill(null); inv.craft.fill(null); inv.armor.fill(null); inv.setSelected(0);
    g.inventoryScreen.renderAll();
  });

  // Screenshot 1: new material/item definitions in the existing inventory UI.
  await clearInventory();
  await page.evaluate(() => {
    const g=window.__askaGameRef(), inv=g.inventoryScreen.inventory;
    const ids=[310,311,312,282,313,7,281,8,4,314,315,316,317,318,292,293,294,295,319,296,320,321,322,32,301,297];
    ids.forEach((id,i)=>{inv.main[i]={id,count:id===321?8:1,durability:0};});
    g.inventoryScreen.renderAll(); g.inventoryScreen.open();
  });
  await capture('08-new-items-inventory.png');

  // Screenshot 2: representative tools in each of the four tiers on the hotbar.
  await page.evaluate(() => window.__askaGameRef().inventoryScreen.close());
  await clearInventory();
  await page.evaluate(() => {
    const g=window.__askaGameRef(), inv=g.inventoryScreen.inventory;
    const entries=[[256,60],[259,132],[265,200],[262,250]];
    entries.forEach(([id,dur],i)=>{inv.hotbar[i]={id,count:1,durability:dur};});
    inv.setSelected(0); g.inventoryScreen.renderAll();
  });
  await capture('09-tool-tiers-hotbar.png');

  // Screenshot 3: the four dedicated equipment slots visibly equipped with iron armor.
  await clearInventory();
  await page.evaluate(() => {
    const g=window.__askaGameRef(), inv=g.inventoryScreen.inventory;
    inv.armor[0]={id:306,count:1,durability:165}; inv.armor[1]={id:307,count:1,durability:240};
    inv.armor[2]={id:308,count:1,durability:225}; inv.armor[3]={id:309,count:1,durability:195};
    g.inventoryScreen.renderAll(); g.inventoryScreen.open();
  });
  await capture('10-iron-armor-equipped.png');

  // Screenshot 4: health HUD in a non-full state to make the bar visible.
  await page.evaluate(() => window.__askaGameRef().inventoryScreen.close());
  await clearInventory();
  await page.evaluate(() => { const g=window.__askaGameRef(); g.player.setHealthForTest(12); });
  await capture('11-health-hud.png');

  if (process.env.SKIP_STRESS !== '1') {
  // 500 existing hand-craft/pickup transactions; no recipes/stations are added in this substep.
  await page.evaluate(() => {
    const g=window.__askaGameRef(), inv=g.inventoryScreen.inventory, ui=g.inventoryScreen;
    inv.hotbar.fill(null); inv.main.fill(null); inv.armor.fill(null); inv.craft.fill(null);
    const renderer=g.renderer ?? g.rendererRef;
    window.__itemsGeomBefore=renderer.info.memory.geometries;
    let crafted=0, picked=0;
    const pickupIds=[321,317,320,316,310];
    for(let i=0;i<500;i++){
      const pickupId=pickupIds[i%pickupIds.length];
      if(inv.addItem(pickupId,1)!==0 || !inv.consumeItem(pickupId,1)) throw new Error(`pickup cycle ${i} failed`);
      picked++;
      inv.craft.fill(null); inv.craft[0]={id:5,count:1,durability:0}; ui.refreshRecipe();
      if(i%25===0) ui.renderAll(); // exercise cached 20× item icons without allocating Three objects
      const recipe=ui.currentRecipe;
      if(!recipe || recipe.key!=='planks_from_log' || recipe.out.id!==7) throw new Error(`recipe mismatch at cycle ${i}`);
      if(inv.addItem(recipe.out.id,recipe.out.count)!==0) throw new Error(`craft output did not fit at cycle ${i}`);
      inv.craft[0]=null;
      if(inv.countOwned(7)!==4) throw new Error(`craft cycle ${i}: expected 4 planks, got ${inv.countOwned(7)}`);
      inv.consumeItem(7,4); crafted++;
    }
    ui.renderAll();
    const cache=window.__askaItemIconCacheIds?.() ?? [];
    window.__itemsStressResult={picked,crafted,geometryBefore:window.__itemsGeomBefore,geometryAfter:renderer.info.memory.geometries,iconIds:cache};
  });
  const stress=await page.evaluate(()=>window.__itemsStressResult);
  if(stress.picked!==500||stress.crafted!==500||stress.geometryBefore!==stress.geometryAfter||!stress.iconIds.includes(5)||!stress.iconIds.includes(7)||!stress.iconIds.includes(321)) throw new Error(`UI/craft memory stress failed: ${JSON.stringify(stress)}`);
  console.log('500 craft/UI cycles', JSON.stringify(stress));
  }
  console.log('browser errors:', errors.length ? errors : 'none');
  if(errors.length) process.exitCode=1;
} finally {
  if(browser) await browser.close();
  vite.kill('SIGTERM');
}
