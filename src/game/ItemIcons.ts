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
import { getItemDef } from './items';
import { paintTile } from '../world/TextureAtlas';

/** Логический размер иконки в «пиксель-арт» единицах */
export const ICON_PX = 20;
/** Итоговый размер в CSS-пикселях — ровно 2× */
export const ICON_SIZE = 40;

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

/** Нарисовать иконку предмета в canvas нужного размера */
export function makeItemIcon(id: number, size = ICON_SIZE): HTMLCanvasElement {
  const def = getItemDef(id);
  const tool = def?.tool;
  if (tool) {
    const art = document.createElement('canvas');
    art.width = ICON_PX;
    art.height = ICON_PX;
    const actx = art.getContext('2d')!;
    actx.imageSmoothingEnabled = false;
    drawTool(actx, tool.tool, tool.tier);
    // растягиваем 1:1 без сглаживания
    const out = document.createElement('canvas');
    out.width = size;
    out.height = size;
    const octx = out.getContext('2d')!;
    octx.imageSmoothingEnabled = false;
    octx.drawImage(art, 0, 0, size, size);
    out.className = 'slot-icon';
    out.dataset.tool = tool.tool;
    return out;
  }
  // Блок / материал — тайл атласа, скачанный до 20×20 и растянутый ровно 2×
  const icon = paintTile((def?.tile ?? 'dirt') as Parameters<typeof paintTile>[0], ICON_PX);
  const out = document.createElement('canvas');
  out.width = size;
  out.height = size;
  const octx = out.getContext('2d')!;
  octx.imageSmoothingEnabled = false;
  octx.drawImage(icon, 0, 0, size, size);
  out.className = 'slot-icon';
  return out;
}

/** Текстура-иконка для 3D-дропа (тот же рисунок, чтобы мир = инвентарь) */
export function makeItemIconCanvas(id: number, size = 32): HTMLCanvasElement {
  return makeItemIcon(id, size);
}
