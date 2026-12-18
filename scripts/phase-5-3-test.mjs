import assert from 'node:assert/strict';
import * as THREE from 'three';
import { biomeAt, climateAt, isAboveSnowline } from '../src/world/biomes.ts';
import { TerrainGenerator, SEA_LEVEL } from '../src/world/TerrainGenerator.ts';
import { BlockId, MAX_BLOCK_ID, getBlockDef } from '../src/world/BlockRegistry.ts';
import { PAINTERS } from '../src/world/tileArt.ts';
import { TILE_ORDER } from '../src/world/atlasLayout.ts';
import { weatherAt, WeatherParticles } from '../src/engine/Weather.ts';

let checks = 0;
const check = (name, fn) => { fn(); checks++; console.log(`✓ ${name}`); };

// biomeAt без height — климат на уровне моря
const sample = biomeAt(-123.5, 45.25, 1337, SEA_LEVEL);
check('biomeAt is deterministic and normalized', () => {
  assert.deepEqual(sample, biomeAt(-123.5, 45.25, 1337, SEA_LEVEL));
  assert.ok(Object.values(sample.weights).every((v) => v >= 0 && v <= 1));
  assert.ok(Math.abs(Object.values(sample.weights).reduce((a,b) => a+b, 0) - 1) < 1e-8);
});
check('climateAt deterministic and finite', () => {
  assert.deepEqual(climateAt(1234, -986, 42, 35), climateAt(1234, -986, 42, 35));
  assert.ok(Object.values(climateAt(1234, -986, 42, 35)).every(Number.isFinite));
});

// Проверяем, что все 4 биома встречаются: desert, savanna, taiga, temperate
const kinds = new Set();
for (let z = -2400; z <= 2400; z += 160) for (let x = -2400; x <= 2400; x += 160) kinds.add(biomeAt(x,z,1337,SEA_LEVEL).primary);
check('all four climate biomes occur across the regional sample', () => assert.deepEqual([...kinds].sort(), ['desert','savanna','taiga','temperate']));

const terrain = new TerrainGenerator(1337);
const repeated = new TerrainGenerator(1337);
check('ridged terrain heights deterministic and within world bounds', () => {
  for (const [x,z] of [[-500,-500],[-120,70],[0,0],[550,840],[1000,-300]]) {
    assert.equal(terrain.groundHeightAt(x,z), repeated.groundHeightAt(x,z));
    assert.ok(terrain.groundHeightAt(x,z) >= 2 && terrain.groundHeightAt(x,z) < 112);
  }
});
check('append-only material IDs fit the 15-bit BlockState ID field', () => {
  assert.equal(MAX_BLOCK_ID, 0x7fff);
  assert.ok(Math.max(...Object.values(BlockId)) <= 0x7fff);
  for (let id = 56; id <= 82; id++) assert.ok(getBlockDef(id), `BlockId ${id} registered`);
});

// Поверхность: Desert/Savanna сохраняют свой песок; новые биомы могут иметь
// Sand на сухих берегах. Snow использует текущую world-space snowline.
check('biome surface eligibility: desert/shore Sand and world-space snowline', () => {
  const nearWetColumn = (x, z) => {
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      if (Math.abs(dx) + Math.abs(dz) > 2) continue;
      const nx = x + dx, nz = z + dz;
      if (terrain.waterLevelAt(nx, nz) > terrain.groundHeightAt(nx, nz)) return true;
    }
    return false;
  };
  for (let z = -1800; z <= 1800; z += 72) for (let x = -1800; x <= 1800; x += 72) {
    const h = terrain.groundHeightAt(x,z);
    const block = terrain.baseBlockAt(x,h,z);
    const climate = biomeAt(x,z,1337,SEA_LEVEL);
    if (block === BlockId.Sand || block === BlockId.Sandstone) {
      assert.ok(climate.primary === 'desert' || climate.primary === 'savanna' || nearWetColumn(x,z),
        `Sand at (${x},${z}) must be desert/savanna terrain or a water-edge shore, got ${climate.primary}`);
    }
    if (block === BlockId.Snow || block === BlockId.SnowGrass) {
      assert.notEqual(climate.primary, 'desert', `snow at (${x},${z}) must not override Desert`);
      assert.ok(isAboveSnowline(h, climate.snowline, SEA_LEVEL),
        `snow at (${x},${z}) ground ${h} must be above world-space snowline ${climate.snowline}`);
    }
  }
});

check('every new atlas key has a painter', () => {
  for (const key of TILE_ORDER.slice(TILE_ORDER.indexOf('bark_spruce'))) assert.equal(typeof PAINTERS[key], 'function', key);
});

// Погода: пустыня precip=0, снег только тайга/горы по snowline, дождь в остальных случаях
const dry = weatherAt(1337, 40, { temperature: 0.78, humidity: 0.1, primary: 'desert', mountain: 0, snowline: 0, height: 12 });
const wetWarm = weatherAt(1337, 80, { temperature: 0.7, humidity: 0.98, primary: 'temperate', mountain: 0, snowline: 0, height: 14 });
check('weather is deterministic, serializable and bounded', () => {
  assert.deepEqual(wetWarm, weatherAt(1337,80,{temperature:0.7,humidity:0.98,primary:'temperate',mountain:0,snowline:0,height:14}));
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(wetWarm)));
  for (const w of [dry,wetWarm]) assert.ok(w.precipitation >= 0 && w.precipitation <= 1 && w.fog >= 0 && w.fog <= 1 && w.cloud >= 0 && w.cloud <= 1);
  assert.equal(wetWarm.kind, wetWarm.precipitation <= 0.01 ? 'none' : 'rain');
});

check('weather follows biome rules (snow only taiga/mountain; desert precip=0; savanna rain)', () => {
  // Desert: precip = 0 независимо от влажности
  const desertDry = weatherAt(1337, 40, { temperature: 0.78, humidity: 0.9, primary: 'desert', mountain: 0, snowline: 0, height: 14 });
  assert.equal(desertDry.precipitation, 0, 'desert precip = 0');
  assert.equal(desertDry.kind, 'none', 'desert kind = none');

  // Savanna: дождь при достаточной влажности
  const savannaRain = weatherAt(1337, 90, { temperature: 0.7, humidity: 0.75, primary: 'savanna', mountain: 0, snowline: 0, height: 14 });
  assert.ok(savannaRain.kind === 'rain' || savannaRain.kind === 'none', 'savanna weather is rain or none (deterministic)');

  // Taiga ниже snowline + тёплый: rain (не snow)
  const taigaBelow = weatherAt(1337, 80, { temperature: 0.35, humidity: 0.98, primary: 'taiga', mountain: 0, snowline: 0.8, height: 14 });
  assert.equal(taigaBelow.kind, 'rain', 'taiga below snowline + above-freezing = rain');

  // Taiga выше snowline + холодный: snow
  const taigaAbove = weatherAt(1337, 80, { temperature: 0.28, humidity: 0.98, primary: 'taiga', mountain: 0, snowline: 0.3, height: 35 });
  assert.equal(taigaAbove.kind, 'snow', 'taiga above snowline + cold = snow');

  // Mountain ниже snowline + тёплый: rain
  const mtBelow = weatherAt(1337, 80, { temperature: 0.4, humidity: 0.98, primary: 'temperate', mountain: 0.6, snowline: 0.7, height: 18 });
  assert.equal(mtBelow.kind, 'rain', 'mountain below snowline + above-freezing = rain');

  // Mountain выше snowline + холодный: snow
  const mtAbove = weatherAt(1337, 80, { temperature: 0.1, humidity: 0.98, primary: 'temperate', mountain: 0.6, snowline: 0.3, height: 35 });
  assert.equal(mtAbove.kind, 'snow', 'mountain above snowline + cold = snow');

  // Taiga + тёплый (>=0.34): rain, не snow (даже если выше snowline)
  const warmTaiga = weatherAt(1337, 80, { temperature: 0.4, humidity: 0.98, primary: 'taiga', mountain: 0, snowline: 0.3, height: 20 });
  assert.equal(warmTaiga.kind, 'rain', 'taiga + warm (>=0.34) = rain (не snow)');
});

check('weather particle pool is fixed and intensity-limited', () => {
  const scene = new THREE.Scene();
  const particles = new WeatherParticles(scene, 1337);
  const camera = new THREE.Vector3(1,20,1);
  const state = { ...wetWarm, precipitation: 0.5 };
  particles.update(1/60,camera,state);
  assert.equal(particles.points.geometry.drawRange.count, Math.floor(WeatherParticles.CAPACITY*0.5));
  particles.update(1/60,camera,{...state,precipitation:0});
  assert.equal(particles.points.geometry.drawRange.count,0);
  const attribute = particles.points.geometry.getAttribute('position');
  for (const intensity of [0.2,1,0.45,0]) {
    particles.update(1/60,camera,{...state,precipitation:intensity});
    assert.equal(particles.points.geometry.drawRange.count,Math.floor(WeatherParticles.CAPACITY*intensity));
    assert.equal(particles.points.geometry.getAttribute('position'),attribute);
    assert.equal(scene.children.filter((child) => child.type === 'Points').length,1);
  }
  assert.equal(WeatherParticles.CAPACITY,1400);
  particles.dispose();
});

console.log(`Phase 5.3 tests: ${checks} passed`);
