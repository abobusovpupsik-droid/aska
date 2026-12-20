/**
 * ИКОНКИ ПРЕДМЕТОВ (Ф5-1).
 *
 * Блоки — тайл из атласа (paintTile), ровно 20×20 «художественных» пикселей,
 * растянутых до 40×40 с `image-rendering: pixelated` (утверждено: масштаб ровно 2×).
 *
 * Инструменты — векторный пиксель-арт 20×20, нарисованный 1×1 прямоугольниками:
 * так иконка остаётся честным пиксель-артом (никакого сглаживания), но кирка
 * не требует отдельного тайла в атласе и красится по тиру (дерево/камень/железо).
 * Выпавший инструмент в мире рисуется тем же рисунком на canvas-текстуре.
 */
import { EquipmentItemId, getItemDef, MaterialItemId } from './items';
import { paintTile } from '../world/TextureAtlas';
import { UI_ICON_GRID, UI_ICON_SIZE } from './uiTheme';

/** Logical pixel-art grid and display scale are shared with the UI tokens. */
export const ICON_PX = UI_ICON_GRID;
/** CSS icon size = 20×20 logical pixels at integer 2× scale. */
export const ICON_SIZE = UI_ICON_SIZE;

type RGB = [number, number, number];

/** Палитры по тиру: рукоять, обух/голова (тень, тело, блик) */
const TIERS: Record<string, { handle: RGB[]; head: RGB[] }> = {
  wood: {
    handle: [[86, 58, 34], [122, 84, 48]],
    head: [[120, 82, 46], [162, 116, 68], [206, 156, 96]],
  },
  stone: {
    handle: [[86, 58, 34], [122, 84, 48]],
    head: [[62, 66, 76], [96, 102, 114], [140, 148, 162]],
  },
  bronze: {
    handle: [[86, 58, 34], [122, 84, 48]],
    head: [[112, 62, 28], [176, 105, 48], [236, 168, 78]],
  },
  iron: {
    handle: [[86, 58, 34], [122, 84, 48]],
    head: [[104, 106, 114], [168, 172, 182], [226, 230, 238]],
  },
};

/**
 * Пиксель-арт инструмента на сетке 20×20.
 * Кирка/топор/лопата — три разные силуэтные маски, узнаваемые в 40 px.
 */
function drawTool(ctx: CanvasRenderingContext2D, tool: string, tier: string): void {
  const pal = TIERS[tier] ?? TIERS.wood;
  const put = (x: number, y: number, c: RGB) => {
    ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
    ctx.fillRect(x, y, 1, 1);
  };

  // Рукоять — диагональ из левого-низа в правый-верх (общая для всех)
  const handleLen = tool === 'shovel' ? 15 : 13;
  for (let i = 0; i < handleLen; i++) {
    const x = 3 + i;
    const y = 16 - i;
    if (x >= ICON_PX || y < 0) continue;
    put(x, y, pal.handle[1]);
    if (y + 1 < ICON_PX) put(x, y + 1, pal.handle[0]);
  }

  const h = pal.head;
  if (tool === 'pickaxe') {
    // Дуга-голова: широкий замах сверху, два «рога»
    for (let x = 6; x <= 18; x++) {
      const y = 5 - Math.round(Math.sin(((x - 6) / 12) * Math.PI) * 3);
      put(x, y, h[1]);
      put(x, y + 1, h[0]);
      if (x % 4 === 0) put(x, y - 1, h[2]);
    }
    // Рога вниз
    for (let y = 3; y <= 6; y++) { put(5, y, h[1]); put(18, y, h[1]); put(6, y, h[0]); }
  } else if (tool === 'axe') {
    // Ле Мьё: массивное лезвие слева от рукояти
    for (let y = 3; y <= 10; y++) {
      const w = 6 - Math.max(0, y - 8);
      for (let x = 9 - w; x <= 12; x++) {
        const edge = x === 9 - w;
        put(x, y, edge ? h[2] : y < 5 ? h[1] : h[0]);
      }
    }
  } else {
    // Лопата: совок вверху справа
    for (let y = 2; y <= 8; y++) {
      for (let x = 11; x <= 17; x++) {
        const corner = (x === 11 || x === 17) && (y === 2 || y === 8);
        if (corner) continue;
        put(x, y, y <= 3 ? h[2] : x >= 15 ? h[1] : h[0]);
      }
    }
  }
}

const iconBaseCache = new Map<number, HTMLCanvasElement>();

function paintEquipmentIcon(ctx: CanvasRenderingContext2D, id: number): void {
  const def = getItemDef(id)!;
  const pixel = (x: number, y: number, c: RGB, w = 1, h = 1) => {
    ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
    ctx.fillRect(x, y, w, h);
  };
  const bronze = id >= EquipmentItemId.BronzeHelmet && id <= EquipmentItemId.BronzeBoots;
  const metal = id >= 306 && !bronze;
  const body: RGB = bronze ? [177, 101, 48] : metal ? [178, 188, 199] : [128, 83, 45];
  const shade: RGB = bronze ? [94, 51, 30] : metal ? [79, 94, 112] : [72, 43, 27];
  const glint: RGB = bronze ? [246, 181, 86] : metal ? [238, 244, 250] : [191, 139, 80];
  if (def.weapon?.ranged) {
    // Кремнёвый мушкет: ствол, приклад, спусковая скоба и кремень.
    for (let x = 4; x <= 17; x++) pixel(x, 8, x > 12 ? body : shade);
    for (let x = 5; x <= 15; x++) pixel(x, 9, x > 12 ? body : glint);
    pixel(4, 7, glint, 10, 1); pixel(3, 8, shade, 2, 3);
    pixel(12, 10, shade, 2, 4); pixel(13, 13, glint, 3, 1);
    pixel(15, 6, [210, 70, 52], 2, 2);
    return;
  }
  if (def.weapon) {
    // Меч: длинное диагональное лезвие и контрастная гарда/рукоять.
    for (let i = 0; i < 12; i++) {
      const x = 4 + i, y = 15 - i;
      pixel(x, y, body); pixel(x, y - 1, glint);
    }
    pixel(8, 10, shade, 5, 2); pixel(10, 9, glint, 2, 4);
    pixel(4, 15, [106, 65, 36], 3, 2);
    pixel(3, 17, [62, 42, 29], 4, 2);
    return;
  }
  if (def.armor) {
    switch (def.armor.slot) {
      case 'head':
        pixel(5, 5, shade, 10, 2); pixel(4, 7, body, 12, 6); pixel(5, 6, glint, 8, 1);
        pixel(4, 12, shade, 3, 2); pixel(13, 12, shade, 3, 2); break;
      case 'chest':
        pixel(6, 4, body, 8, 3); pixel(4, 7, body, 12, 8); pixel(5, 8, glint, 3, 5);
        pixel(6, 15, shade, 8, 2); pixel(2, 8, shade, 3, 5); pixel(15, 8, shade, 3, 5); break;
      case 'legs':
        pixel(5, 4, body, 10, 4); pixel(6, 8, shade, 4, 9); pixel(10, 8, body, 4, 9);
        pixel(6, 8, glint, 2, 5); pixel(10, 8, glint, 2, 5); break;
      case 'feet':
        pixel(4, 8, body, 5, 7); pixel(11, 8, body, 5, 7); pixel(3, 15, shade, 7, 2);
        pixel(10, 15, shade, 7, 2); pixel(5, 9, glint, 2, 4); pixel(12, 9, glint, 2, 4); break;
    }
  }
}

function paintMaterialIcon(ctx: CanvasRenderingContext2D, id: number): boolean {
  const p = (x: number, y: number, w: number, h: number, c: RGB) => {
    ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.fillRect(x, y, w, h);
  };
  const ingots = new Map<number, { dark: RGB; body: RGB; light: RGB }>([
    [MaterialItemId.CopperIngot, { dark: [102, 55, 27], body: [194, 105, 48], light: [255, 185, 94] }],
    [MaterialItemId.TinIngot, { dark: [78, 86, 96], body: [153, 166, 178], light: [225, 235, 243] }],
    [MaterialItemId.BronzeIngot, { dark: [98, 56, 25], body: [177, 111, 48], light: [235, 176, 89] }],
    [MaterialItemId.IronIngot, { dark: [70, 78, 90], body: [155, 166, 178], light: [231, 238, 245] }],
    [MaterialItemId.GoldIngot, { dark: [119, 79, 13], body: [226, 170, 27], light: [255, 232, 101] }],
  ]);
  const ingot = ingots.get(id);
  if (ingot) {
    p(3, 10, 14, 6, ingot.dark); p(4, 8, 12, 6, ingot.body); p(5, 7, 10, 2, ingot.light);
    p(6, 12, 8, 1, ingot.light); p(8, 14, 7, 1, ingot.dark); return true;
  }
  if (id === MaterialItemId.Rope) {
    p(5, 4, 10, 2, [194, 162, 103]); p(4, 6, 2, 8, [194, 162, 103]); p(14, 6, 2, 8, [194, 162, 103]);
    p(6, 13, 9, 2, [194, 162, 103]); p(7, 6, 1, 6, [235, 210, 156]); p(10, 6, 1, 6, [148, 113, 65]);
    p(12, 6, 1, 6, [235, 210, 156]); return true;
  }
  if (id === MaterialItemId.Leather) {
    p(5, 4, 10, 2, [226, 179, 115]); p(4, 6, 12, 9, [135, 82, 47]); p(6, 15, 8, 2, [83, 49, 31]);
    p(7, 7, 5, 1, [190, 132, 76]); p(6, 10, 2, 3, [93, 54, 34]); p(12, 11, 2, 3, [93, 54, 34]); return true;
  }
  if (id === MaterialItemId.RawMeat || id === MaterialItemId.CookedMeat) {
    const cooked = id === MaterialItemId.CookedMeat;
    p(5, 5, 10, 2, cooked ? [244, 172, 89] : [247, 207, 194]);
    p(4, 7, 12, 7, cooked ? [151, 55, 35] : [174, 54, 65]); p(6, 14, 9, 2, cooked ? [91, 38, 28] : [116, 34, 50]);
    p(8, 8, 4, 2, cooked ? [214, 106, 48] : [255, 220, 207]); p(13, 10, 2, 2, cooked ? [238, 157, 70] : [255, 227, 210]); return true;
  }
  if (id === MaterialItemId.Gunpowder) {
    for (const [x,y] of [[6,6],[10,5],[14,7],[5,11],[9,10],[13,12],[7,15],[12,16]]) p(x,y,2,2,[42,48,42]);
    p(8,7,1,1,[126,135,110]); p(11,14,1,1,[129,131,105]); return true;
  }
  if (id === MaterialItemId.Bullet || id === MaterialItemId.Shot) {
    const brass: RGB = [190, 135, 54], steel: RGB = [173, 183, 193];
    if (id === MaterialItemId.Bullet) {
      p(8, 4, 4, 3, [213, 176, 94]); p(7, 7, 6, 8, brass); p(8, 15, 4, 2, [111, 78, 37]);
      p(9, 8, 2, 5, [246, 208, 121]);
    } else {
      for (const [x,y] of [[5,7],[10,5],[14,8],[7,12],[12,13],[9,16]]) { p(x,y,3,3,[83,93,105]); p(x,y,2,1,steel); }
    }
    return true;
  }
  if (id === MaterialItemId.Clay) {
    p(4, 5, 12, 10, [150, 91, 69]); p(5, 4, 10, 2, [193, 130, 101]); p(6, 8, 8, 2, [175, 108, 81]);
    p(5, 15, 10, 2, [96, 57, 49]); return true;
  }
  return false;
}

function baseIcon(id: number): HTMLCanvasElement {
  const cached = iconBaseCache.get(id);
  if (cached) return cached;
  const def = getItemDef(id);
  const art = document.createElement('canvas');
  art.width = ICON_PX; art.height = ICON_PX;
  const ctx = art.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  if (def?.tool) drawTool(ctx, def.tool.class, def.tool.tier);
  else if (def?.weapon || def?.armor) paintEquipmentIcon(ctx, id);
  else if (!paintMaterialIcon(ctx, id)) {
    const tile = paintTile((def?.tile ?? 'dirt') as Parameters<typeof paintTile>[0], ICON_PX);
    ctx.drawImage(tile, 0, 0, ICON_PX, ICON_PX);
  }
  iconBaseCache.set(id, art);
  return art;
}

/** Нарисовать иконку предмета; procedural base sprites are cached by stable item ID. */
export function makeItemIcon(id: number, size = ICON_SIZE): HTMLCanvasElement {
  const base = baseIcon(id);
  const out = document.createElement('canvas');
  out.width = size; out.height = size;
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(base, 0, 0, size, size);
  out.className = 'slot-icon';
  const def = getItemDef(id);
  if (def?.tool) out.dataset.tool = def.tool.class;
  return out;
}

/** Текстура-иконка для 3D-дропа (тот же рисунок, чтобы мир = инвентарь) */
export function makeItemIconCanvas(id: number, size = 32): HTMLCanvasElement {
  return makeItemIcon(id, size);
}

/** Test/debug surface: cached item IDs without exposing mutable canvases. */
export function cachedIconIds(): number[] { return [...iconBaseCache.keys()]; }
