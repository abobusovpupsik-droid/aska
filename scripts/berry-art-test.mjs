import assert from 'node:assert/strict';
import { PAINTERS } from '../src/world/tileArt.ts';

const samples = [
  ['lingonberry', 'plant_berry_lingonberry', 'plant_berry_lingonberry_ripe', (r,g,b) => r > 145 && g < 90 && b < 110],
  ['strawberry', 'plant_berry_strawberry', 'plant_berry_strawberry_ripe', (r,g,b) => b > 150 && b > r * 1.35],
  ['sea-buckthorn', 'plant_berry_seabuckthorn', 'plant_berry_seabuckthorn_ripe', (r,g,b) => r > 220 && g > 100 && b < 100],
];
let checks = 0;
for (const [name, emptyName, ripeName, isBerry] of samples) {
  const empty = PAINTERS[emptyName]().rgba;
  const ripe = PAINTERS[ripeName]().rgba;
  const count = (rgba, predicate) => {
    let n = 0;
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 3] > 0 && predicate(rgba[i], rgba[i+1], rgba[i+2])) n++;
    return n;
  };
  const ripePixels = count(ripe, isBerry);
  assert.equal(count(empty, isBerry), 0, `${name}: empty tile must be foliage-only`); checks++;
  assert.ok(ripePixels >= 40, `${name}: berry clusters too subtle (${ripePixels} saturated pixels)`); checks++;
  console.log(`${name}: empty berry pixels=0, ripe berry pixels=${ripePixels}`);
}
console.log(`berry art: ${checks} PASS`);
