/**
 * Сборка атласов из художественных тайлов (Б-3.4).
 *
 * Отдаёт три атласа одного размера и одной раскладки:
 *   1) albedo   — цвет (sRGB)
 *   2) normal   — нормали в tangent-space, из художественной карты высот (линейное пространство!)
 *   3) rough    — roughness в G-канале, задел под AO в R (линейное пространство)
 *
 * Работает и в браузере (CanvasTexture), и в Node (scripts/gen-atlas-preview.mjs) —
 * поэтому здесь нет ни DOM, ни THREE: только пиксели.
 */
import { TILE, GAP, ATLAS_SIZE, TILE_ORDER, type TileName } from './atlasLayout';
import { PAINTERS, NORMAL_STRENGTH, ROUGHNESS, type TileArt } from './tileArt';

export interface AtlasPixels {
  albedo: Uint8ClampedArray; // RGBA, sRGB
  normal: Uint8ClampedArray; // RGBA, линейные
  rough: Uint8ClampedArray;  // RGBA: R=AO(1.0), G=roughness
}

interface Layout {
  ox: number;
  oy: number;
}

/** Прямоугольник тайла в атласе (без инсета — тут сырые пиксели). */
export function tileOffsets(): Map<TileName, Layout> {
  const cols = Math.floor(ATLAS_SIZE / (TILE + GAP));
  const m = new Map<TileName, Layout>();
  TILE_ORDER.forEach((name, i) => {
    m.set(name, { ox: (i % cols) * (TILE + GAP), oy: Math.floor(i / cols) * (TILE + GAP) });
  });
  return m;
}

/** Высота с тороидальным сэмплом — чтобы нормали на краях тайла не ломались (бесшовность). */
function sampleH(h: Float32Array, x: number, y: number): number {
  const xx = ((x % TILE) + TILE) % TILE;
  const yy = ((y % TILE) + TILE) % TILE;
  return h[yy * TILE + xx];
}

/**
 * Нормали из карты высот по Собелю.
 * Центральные разности (Собель 3×3) дают более гладкий рельеф, чем «правый минус левый»,
 * и меньше алиасят на 32×32.
 */
function normalFromHeight(h: Float32Array, strength: number, out: Uint8ClampedArray, ox: number, oy: number): void {
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const tl = sampleH(h, x - 1, y - 1), tc = sampleH(h, x, y - 1), tr = sampleH(h, x + 1, y - 1);
      const ml = sampleH(h, x - 1, y), mr = sampleH(h, x + 1, y);
      const bl = sampleH(h, x - 1, y + 1), bc = sampleH(h, x, y + 1), br = sampleH(h, x + 1, y + 1);
      const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const gy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
      // В тайл-пространстве +V вниз; normal-map three ожидает +Y вверх по текстуре,
      // поэтому вертикальный градиент берём с обратным знаком.
      let nx = -gx * strength * 0.25;
      let ny = gy * strength * 0.25;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const o = ((oy + y) * ATLAS_SIZE + (ox + x)) * 4;
      out[o] = Math.round((nx * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[o + 3] = 255;
    }
  }
}

/** Копия тайла в атлас + edge-replicate в зазор (защита от bleeding при фильтрации). */
function blit(dst: Uint8ClampedArray, src: Uint8ClampedArray, ox: number, oy: number, replicate: boolean): void {
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const s = (y * TILE + x) * 4;
      const d = ((oy + y) * ATLAS_SIZE + (ox + x)) * 4;
      dst[d] = src[s];
      dst[d + 1] = src[s + 1];
      dst[d + 2] = src[s + 2];
      dst[d + 3] = src[s + 3];
    }
  }
  if (!replicate) return;
  // кромки в зазор: верх/низ/лево/право
  for (let x = 0; x < TILE; x++) {
    for (let g = 1; g < GAP; g++) {
      const top = (x * 4);
      const dt = ((oy - g) * ATLAS_SIZE + (ox + x)) * 4;
      const db = ((oy + TILE - 1 + g) * ATLAS_SIZE + (ox + x)) * 4;
      if (oy - g >= 0) { dst[dt] = src[top]; dst[dt + 1] = src[top + 1]; dst[dt + 2] = src[top + 2]; dst[dt + 3] = 255; }
      const bot = ((TILE - 1) * TILE + x) * 4;
      if (oy + TILE - 1 + g < ATLAS_SIZE) { dst[db] = src[bot]; dst[db + 1] = src[bot + 1]; dst[db + 2] = src[bot + 2]; dst[db + 3] = 255; }
    }
  }
  for (let y = 0; y < TILE; y++) {
    for (let g = 1; g < GAP; g++) {
      const l = (y * TILE) * 4;
      const dl = ((oy + y) * ATLAS_SIZE + (ox - g)) * 4;
      if (ox - g >= 0) { dst[dl] = src[l]; dst[dl + 1] = src[l + 1]; dst[dl + 2] = src[l + 2]; dst[dl + 3] = 255; }
      const r = (y * TILE + TILE - 1) * 4;
      const dr = ((oy + y) * ATLAS_SIZE + (ox + TILE - 1 + g)) * 4;
      if (ox + TILE - 1 + g < ATLAS_SIZE) { dst[dr] = src[r]; dst[dr + 1] = src[r + 1]; dst[dr + 2] = src[r + 2]; dst[dr + 3] = 255; }
    }
  }
}

/**
 * Залить все «пустые» пиксели атласа цветом ближайшего занятого (BFS-расширение).
 *
 * Зачем: мипы усредняют соседние пиксели. Если рядом с тайлом лежит фон
 * (маджента-маркер), то на дальних мип-уровнях он подмешивается в блоки —
 * на склонах появляются розовые пиксели. Расширяем содержимое тайлов на всю
 * площадь атласа, чтобы мипам было нечего «подмешивать», кроме самих тайлов.
 */
function fillEmpty(dst: Uint8ClampedArray, used: Uint8Array): void {
  const total = ATLAS_SIZE * ATLAS_SIZE;
  const filled = new Uint8Array(total);
  const queue: number[] = [];
  for (let i = 0; i < total; i++) {
    if (used[i]) { filled[i] = 1; queue.push(i); }
  }
  // многоисточниковый BFS: каждый пустой пиксель получает цвет ближайшего занятого
  let head = 0;
  while (head < queue.length) {
    const i = queue[head++];
    const x = i % ATLAS_SIZE, y = (i / ATLAS_SIZE) | 0;
    const o = i * 4;
    const nb = [x > 0 ? i - 1 : -1, x < ATLAS_SIZE - 1 ? i + 1 : -1, y > 0 ? i - ATLAS_SIZE : -1, y < ATLAS_SIZE - 1 ? i + ATLAS_SIZE : -1];
    for (const j of nb) {
      if (j < 0 || filled[j]) continue;
      const jo = j * 4;
      dst[jo] = dst[o]; dst[jo + 1] = dst[o + 1]; dst[jo + 2] = dst[o + 2]; dst[jo + 3] = 255;
      filled[j] = 1;
      queue.push(j);
    }
  }
}

/** Собрать все три атласа. Кэширует арты, чтобы не рисовать дважды. */
export function buildAtlases(): AtlasPixels {
  const albedo = new Uint8ClampedArray(ATLAS_SIZE * ATLAS_SIZE * 4);
  const normal = new Uint8ClampedArray(ATLAS_SIZE * ATLAS_SIZE * 4);
  const rough = new Uint8ClampedArray(ATLAS_SIZE * ATLAS_SIZE * 4);

  // Фон: нормали — плоские (0.5, 0.5, 1), roughness — 1.0
  for (let i = 0; i < ATLAS_SIZE * ATLAS_SIZE; i++) {
    const o = i * 4;
    normal[o] = 128; normal[o + 1] = 128; normal[o + 2] = 255; normal[o + 3] = 255;
    rough[o] = 255; rough[o + 1] = 255; rough[o + 2] = 255; rough[o + 3] = 255;
    albedo[o] = 255; albedo[o + 1] = 0; albedo[o + 2] = 255; albedo[o + 3] = 255; // маджента = «тайла нет»
  }

  const offs = tileOffsets();
  const arts = new Map<TileName, TileArt>();
  // Маска «этот пиксель атласа принадлежит тайлу (вместе с edge-replicate в зазор)»
  const used = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE);

  for (const name of TILE_ORDER) {
    const paint = PAINTERS[name];
    if (!paint) throw new Error(`Нет художника для тайла: ${name}`);
    if (!offs.has(name)) throw new Error(`Нет раскладки для тайла: ${name}`);
    const art = paint();
    if (art.rgba.length !== TILE * TILE * 4) throw new Error(`Тайл ${name}: неверная длина RGBA`);
    if (art.height.length !== TILE * TILE) throw new Error(`Тайл ${name}: неверная длина height`);
    arts.set(name, art);

    const { ox, oy } = offs.get(name)!;
    blit(albedo, art.rgba, ox, oy, true);
    normalFromHeight(art.height, NORMAL_STRENGTH[name] ?? 1.0, normal, ox, oy);
    // edge-replicate нормалей в зазор — иначе на краях тайла будет плоская рамка
    const nrmTile = new Uint8ClampedArray(TILE * TILE * 4);
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const s = ((oy + y) * ATLAS_SIZE + (ox + x)) * 4;
      const d = (y * TILE + x) * 4;
      nrmTile[d] = normal[s]; nrmTile[d + 1] = normal[s + 1]; nrmTile[d + 2] = normal[s + 2]; nrmTile[d + 3] = 255;
    }
    blit(normal, nrmTile, ox, oy, true);

    // roughness: по-пиксельная карта (руды — вкрапления блестят), иначе base ± amp*height
    const rc = ROUGHNESS[name] ?? { base: 1.0, amp: 0.0 };
    const rTile = new Uint8ClampedArray(TILE * TILE * 4);
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const h = art.height[y * TILE + x];
        const r = Math.max(
          0,
          Math.min(1, art.rough ? art.rough[y * TILE + x] : rc.base + (h - 0.5) * 2 * rc.amp),
        );
        const o = (y * TILE + x) * 4;
        rTile[o] = 255;                       // R — AO (задел, пока без окклюзии)
        rTile[o + 1] = Math.round(r * 255);   // G — roughness (three читает .g)
        rTile[o + 2] = 0;
        rTile[o + 3] = 255;
      }
    }
    blit(rough, rTile, ox, oy, true);
  }

  // Отмечаем ТОЛЬКО реально записанные пиксели: сам тайл и его edge-replicate.
  //
  // Ловушка, стоившая полдня отладки: раньше здесь красился весь квадрат
  // [ox-GAP, ox+TILE+GAP), включая УГЛЫ. Но blit пишет только «плюс» —
  // верх/низ по ширине тайла и лево/право по его высоте, — углы остаются
  // маджентой-маркером. fillEmpty видит их как «занятые» и разносит мадженту
  // по всему пустому фону атласа: вертикальные полосы во всю высоту, которые
  // визуально попадают в область тайлов. Отсюда и «звёздочки» на газоне.
  for (const name of TILE_ORDER) {
    const { ox, oy } = offs.get(name)!;
    const mark = (x: number, y: number): void => {
      if (x < 0 || y < 0 || x >= ATLAS_SIZE || y >= ATLAS_SIZE) return;
      used[y * ATLAS_SIZE + x] = 1;
    };
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) mark(ox + x, oy + y);
    for (let g = 1; g < GAP; g++) {
      for (let x = 0; x < TILE; x++) { mark(ox + x, oy - g); mark(ox + x, oy + TILE - 1 + g); }
      for (let y = 0; y < TILE; y++) { mark(ox - g, oy + y); mark(ox + TILE - 1 + g, oy + y); }
    }
  }
  // Убираем пустой фон: мипы не должны подмешивать «ничего» в тайлы
  fillEmpty(albedo, used);
  fillEmpty(normal, used);
  fillEmpty(rough, used);

  return { albedo, normal, rough };
}

