import { biomeAt, climateAt } from '../src/world/biomes';
import { TerrainGenerator, SEA_LEVEL } from '../src/world/TerrainGenerator';
import { weatherAt } from '../src/engine/Weather';
import { BlockId } from '../src/world/BlockRegistry';

const seed = 1;
const best: Record<string, { x: number; z: number; score: number; sample: ReturnType<typeof biomeAt> } | null> = {
  asian: null, rainbow: null, asianTransition: null, rainbowTransition: null,
  mountain: null, temperate: null, taiga: null, desert: null, savanna: null,
};
const put = (key: string, x: number, z: number, score: number, sample: ReturnType<typeof biomeAt>) => {
  if (!best[key] || score > best[key]!.score) best[key] = { x, z, score, sample };
};
for (let x = -12000; x <= 12000; x += 64) {
  for (let z = -12000; z <= 12000; z += 64) {
    const s = biomeAt(x, z, seed, SEA_LEVEL);
    if (s.mountain < 0.25) {
      put('asian', x, z, s.regionalWeights.asian, s);
      put('rainbow', x, z, s.regionalWeights.rainbow, s);
      put('asianTransition', x, z, 0.5 - Math.abs(s.regionalWeights.asian - 0.5), s);
      put('rainbowTransition', x, z, 0.5 - Math.abs(s.regionalWeights.rainbow - 0.5), s);
      for (const id of ['temperate', 'taiga', 'desert', 'savanna'] as const) {
        if (s.regionalWeights.asian + s.regionalWeights.rainbow < 0.05) put(id, x, z, s.weights[id], s);
      }
    }
    put('mountain', x, z, s.mountain, s);
  }
}
const terrain = new TerrainGenerator(seed);
const compact = Object.fromEntries(Object.entries(best).map(([key, v]) => {
  if (!v) return [key, null];
  const h = terrain.groundHeightAt(v.x, v.z);
  const water = terrain.waterLevelAt(v.x, v.z);
  return [key, {
    x: v.x, z: v.z, score: v.score,
    primary: v.sample.primary, region: v.sample.region,
    climateWeights: v.sample.weights, regionalWeights: v.sample.regionalWeights,
    temp: v.sample.temp, moisture: v.sample.moisture, mountain: v.sample.mountain,
    ground: h, waterLevel: water, riverFactor: terrain.riverFactor(v.x, v.z),
  }];
}));

// Find a visible river column with water; keep the search bounded and stop early.
let river: unknown = null;
outer: for (let z = -1600; z <= 1600; z += 8) {
  for (let x = -1600; x <= 1600; x += 8) {
    const rf = terrain.riverFactor(x, z);
    if (rf < 0.62 || terrain.groundHeightAt(x, z) <= SEA_LEVEL + 2) continue;
    const water = terrain.waterLevelAt(x, z);
    if (water > SEA_LEVEL && terrain.blockAtWithTrees(x, water, z) === BlockId.Water) {
      river = { x, z, ground: terrain.groundHeightAt(x, z), water, riverFactor: rf };
      break outer;
    }
  }
}

// Climate-qualified weather fixtures. Test deterministic seeded timeline segments.
let rain: unknown = null, snow: unknown = null;
for (let z = -4000; z <= 4000 && (!rain || !snow); z += 64) {
  for (let x = -4000; x <= 4000 && (!rain || !snow); x += 64) {
    const b = biomeAt(x, z, seed, SEA_LEVEL);
    const climate = climateAt(x, z, seed, 42);
    for (let seg = 0; seg < 100 && (!rain || !snow); seg++) {
      const time = seg * 180 + 54;
      const w = weatherAt(seed, time, {
        temperature: climate.temp, humidity: climate.moisture,
        primary: b.primary, mountain: b.mountain, snowline: b.snowline, height: 42,
      });
      if (!rain && w.kind === 'rain' && b.primary !== 'desert') rain = { x, z, time, primary: b.primary, precip: w.precipitation, mountain: b.mountain };
      if (!snow && w.kind === 'snow') snow = { x, z, time, primary: b.primary, temp: climate.temp, precip: w.precipitation, mountain: b.mountain, snowline: b.snowline };
    }
  }
}
console.log(JSON.stringify({ seed, search: 'grid -12000..12000 step 64; transition max near 0.5; weather grid -4000..4000 step 64', candidates: compact, river, rain, snow }, null, 2));
