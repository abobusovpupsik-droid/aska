import { PNG } from 'pngjs';
import { PAINTERS } from '../src/world/tileArt.ts';
import { ORE_DEFINITIONS } from '../src/world/oreDefinitions.ts';
import { writeFileSync, mkdirSync } from 'node:fs';

const names = ['coal_ore', 'copper_ore', 'tin_ore', 'iron_ore', 'gold_ore', 'niter_ore', 'sulfur_ore', 'redstone_ore', 'lapis_ore', 'diamond_ore', 'emerald_ore'];
const scale = 5, tile = 32, card = tile * scale, gap = 18, cols = 4, rows = Math.ceil(names.length / cols);
const margin = 24, header = 28;
const width = margin * 2 + cols * card + (cols - 1) * gap;
const height = header + margin + rows * card + (rows - 1) * gap + margin;
const out = new PNG({ width, height });
for (let i = 0; i < out.data.length; i += 4) {
  out.data[i] = 22; out.data[i + 1] = 29; out.data[i + 2] = 39; out.data[i + 3] = 255;
}
for (let i = 0; i < names.length; i++) {
  const x0 = margin + (i % cols) * (card + gap);
  const y0 = header + margin + Math.floor(i / cols) * (card + gap);
  // Raised graphite card with a one-pixel brass keyline.
  for (let y = -3; y < card + 3; y++) for (let x = -3; x < card + 3; x++) {
    const edge = x < 0 || y < 0 || x >= card || y >= card;
    const p = ((y0 + y) * width + x0 + x) * 4;
    if (x0 + x < 0 || x0 + x >= width || y0 + y < 0 || y0 + y >= height) continue;
    out.data[p] = edge ? 155 : 44; out.data[p + 1] = edge ? 117 : 51; out.data[p + 2] = edge ? 66 : 62; out.data[p + 3] = 255;
  }
  const art = PAINTERS[names[i]]();
  for (let y = 0; y < tile; y++) for (let x = 0; x < tile; x++) {
    const si = (y * tile + x) * 4;
    for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) {
      const px = x0 + x * scale + sx, py = y0 + y * scale + sy;
      const di = (py * width + px) * 4;
      out.data[di] = art.rgba[si]; out.data[di + 1] = art.rgba[si + 1]; out.data[di + 2] = art.rgba[si + 2]; out.data[di + 3] = 255;
    }
  }
}
const path = 'docs/qa/phase-5-2/02-ore-texture-atlas.png';
mkdirSync('docs/qa/phase-5-2', { recursive: true });
writeFileSync(path, PNG.sync.write(out));
console.log(`saved ${path} (${names.length} ores, ${ORE_DEFINITIONS.length} definitions, ${width}x${height})`);
