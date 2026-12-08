import * as THREE from 'three';
import { mulberry32 } from './noise';

/**
 * Процедурный текстурный атлас 16×16 тайлов.
 * Все текстуры рисуются кодом на Canvas (детерминированно), без внешних файлов.
 *
 * Защита от bleeding:
 * - тайлы в атласе разделены GAP пикселей, заполненных edge-replicate кромки;
 * - UV в мешере дополнительно инсетятся на INSET_UV внутрь тайла;
 * - текстура: NearestFilter, mipmaps выключены.
 */

export {
  TILE,
  GAP,
  ATLAS_SIZE,
  INSET_UV,
  type TileName,
  type TileRect,
  computeTileRects,
  tileUv,
} from './atlasLayout';
import { computeTileRects, ATLAS_SIZE, TILE, GAP, TILE_ORDER, type TileName, type TileRect } from './atlasLayout';

type Painter = (px: (x: number, y: number, r: number, g: number, b: number) => void) => void;

/**
 * Мягкий «мраморный» шум: управление 4×4 опорными точками + бикубическая
 * (smoothstep) интерполяция по тайлу — вместо белого шума, который и есть
 * «шероховатость». Детерминировано по seed.
 */
function noisePainter(base: [number, number, number], spread: number, seed: number): Painter {
  const rand = mulberry32(seed);
  const G = 4;
  const ctrl: number[] = [];
  for (let i = 0; i < G * G; i++) ctrl.push((rand() * 2 - 1) * spread);
  const at = (x: number, y: number): number => {
    const fx = (x / (TILE - 1)) * (G - 1);
    const fy = (y / (TILE - 1)) * (G - 1);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(G - 1, x0 + 1);
    const y1 = Math.min(G - 1, y0 + 1);
    let tx = fx - x0;
    let ty = fy - y0;
    tx = tx * tx * (3 - 2 * tx);
    ty = ty * ty * (3 - 2 * ty);
    const a = ctrl[y0 * G + x0], b = ctrl[y0 * G + x1], c = ctrl[y1 * G + x0], d = ctrl[y1 * G + x1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
  return (px) => {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const n = at(x, y);
        px(
          x,
          y,
          clamp(base[0] + n),
          clamp(base[1] + n),
          clamp(base[2] + n),
        );
      }
    }
  };
}

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

const PAINTERS: Record<TileName, Painter> = {
  // --- Шаг 4: приглушённая «уютная» палитра в духе C418 ---
  grass_top: noisePainter([110, 132, 66], 16, 101),      // оливковая, не неоновая
  dirt: noisePainter([101, 78, 55], 13, 102),            // тёплый коричневый, не красный
  stone: noisePainter([124, 129, 136], 9, 103),         // холоднее и ровнее
  sand: noisePainter([206, 197, 158], 9, 104),
  cobble: (px) => {
    noisePainter([117, 119, 123], 10, 109)(px);
    const cells = [
      [0, 0, 7, 4], [8, 0, 15, 5], [0, 5, 5, 10], [6, 6, 12, 10], [13, 6, 15, 10], [0, 11, 7, 15], [8, 11, 15, 15],
    ];
    for (const [x0, y0, x1, y1] of cells) {
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          if (x === x0 || y === y0 || x === x1 || y === y1) px(x, y, 74, 75, 78);
        }
    }
  },
  gravel: noisePainter([130, 125, 117], 16, 112),
  water: (px) => {
    // Глубокая вода: тёмно-бирюзовая подложка + редкие светлые блики-гребёнки
    noisePainter([36, 78, 112], 11, 121)(px);
    const rand = mulberry32(122);
    for (let i = 0; i < 6; i++) {
      const y = Math.floor(rand() * TILE);
      const x0 = Math.floor(rand() * (TILE - 6));
      const len = 3 + Math.floor(rand() * 4);
      for (let x = x0; x < Math.min(TILE, x0 + len); x++) px(x, y, 128, 178, 205);
    }
  },
  brick: (px) => {
    // Выгоревший кирпич + тёплый известковый шов
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const row = Math.floor(y / 4);
        const offset = row % 2 === 0 ? 0 : 4;
        const inMortarY = y % 4 === 3;
        const inMortarX = (x + offset) % 8 === 7;
        const jitter = ((x * 13 + y * 7) % 5) - 2; // лёгкий дизеринг
        if (inMortarY || inMortarX) {
          px(x, y, 158 + jitter, 152 + jitter, 141 + jitter);
        } else {
          const v = 150 + jitter * 3;
          px(x, y, v, 88 + jitter, 66 + jitter);
        }
      }
    }
  },
  grass_side: (px) => {
    // Земля + оливковая кромочная полоса сверху
    noisePainter([101, 78, 55], 13, 105)(px);
    const rand = mulberry32(106);
    for (let x = 0; x < TILE; x++) {
      const depth = 2 + Math.floor(rand() * 2);
      for (let y = 0; y < depth; y++) {
        const g = 122 + Math.floor(rand() * 32);
        px(x, y, 108, g, 62);
      }
    }
  },
  planks: (px) => {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const row = Math.floor(y / 4);
        const jitter = ((x * 7 + y * 11) % 5) - 2;
        if (y % 4 === 3) {
          px(x, y, 96 + jitter, 72 + jitter, 44 + jitter); // зазор
          continue;
        }
        const v = 154 + ((x * 5 + row * 31) % 4) * 6 + jitter;
        px(x, y, v, 120 + jitter, 74 + jitter);
        if (x === 3 + row * 5 && (row * 4 + y) % 3 === 0) px(x, y, 118, 88, 52); // сучок
      }
    }
  },
  log_side: (px) => {
    for (let x = 0; x < TILE; x++) {
      const stripe = 95 + ((x * 11) % 5) * 7;
      for (let y = 0; y < TILE; y++) {
        px(x, y, stripe, 72, 44);
        if (y % 8 === 7) px(x, y, 74, 54, 32);
      }
    }
  },
  log_top: (px) => {
    const c = TILE / 2 - 0.5;
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const d = Math.max(Math.abs(x - c), Math.abs(y - c));
        const ring = Math.floor(d) % 3;
        if (ring === 0) px(x, y, 172, 140, 92);
        else if (ring === 1) px(x, y, 148, 116, 72);
        else px(x, y, 104, 76, 46);
      }
    }
  },
  leaves: (px) => {
    const rand = mulberry32(111);
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const r = rand();
        if (r < 0.18) px(x, y, 28, 42, 20); // тёмные провалы
        else {
          const g = 84 + Math.floor(rand() * 40);
          px(x, y, 62, g, 44);
        }
      }
    }
  },
  glowrock: (px) => {
    // Светящийся камень: тёплая янтарная подложка + яркие вкрапления
    const rand = mulberry32(213);
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const base = 148 + Math.floor(rand() * 34);
        px(x, y, base, Math.floor(base * 0.66), Math.floor(base * 0.30));
      }
    }
    for (let i = 0; i < 22; i++) {
      const x = Math.floor(rand() * TILE);
      const y = Math.floor(rand() * TILE);
      px(x, y, 255, 216, 110); // яркое ядро
      if (rand() < 0.6 && x + 1 < TILE) px(x + 1, y, 236, 168, 74);
    }
  },
};

/** Рисует тайл в отдельный canvas (для иконок хотбара и превью) */
export function paintTile(name: TileName, size = 48): HTMLCanvasElement {
  const tile = document.createElement('canvas');
  tile.width = TILE;
  tile.height = TILE;
  const tctx = tile.getContext('2d')!;
  const img = tctx.createImageData(TILE, TILE);
  const px = (x: number, y: number, r: number, g: number, b: number) => {
    const o = (y * TILE + x) * 4;
    img.data[o] = r;
    img.data[o + 1] = g;
    img.data[o + 2] = b;
    img.data[o + 3] = 255;
  };
  PAINTERS[name](px);
  tctx.putImageData(img, 0, 0);

  const out = document.createElement('canvas');
  out.width = size;
  out.height = size;
  const octx = out.getContext('2d')!;
  octx.imageSmoothingEnabled = false;
  octx.drawImage(tile, 0, 0, size, size);
  return out;
}

export class TextureAtlas {
  readonly texture: THREE.CanvasTexture;
  private readonly tileRects: Map<TileName, TileRect>;

  constructor() {
    const cols = Math.floor(ATLAS_SIZE / (TILE + GAP));
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS_SIZE;
    canvas.height = ATLAS_SIZE;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ff00ff';
    ctx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);

    TILE_ORDER.forEach((name, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const ox = col * (TILE + GAP);
      const oy = row * (TILE + GAP);

      // Тайл в offscreen-canvas
      const tile = document.createElement('canvas');
      tile.width = TILE;
      tile.height = TILE;
      const tctx = tile.getContext('2d')!;
      const img = tctx.createImageData(TILE, TILE);
      const px = (x: number, y: number, r: number, g: number, b: number) => {
        const o = (y * TILE + x) * 4;
        img.data[o] = r;
        img.data[o + 1] = g;
        img.data[o + 2] = b;
        img.data[o + 3] = 255;
      };
      PAINTERS[name](px);
      tctx.putImageData(img, 0, 0);

      ctx.drawImage(tile, ox, oy);

      // Edge-replicate padding: растягиваем кромку во внешний зазор
      ctx.drawImage(tile, 0, 0, TILE, 1, ox, oy - GAP + 1, TILE, GAP - 1); // сверху
      ctx.drawImage(tile, 0, TILE - 1, TILE, 1, ox, oy + TILE, TILE, GAP - 1); // снизу
      ctx.drawImage(tile, 0, 0, 1, TILE, ox - GAP + 1, oy, GAP - 1, TILE); // слева
      ctx.drawImage(tile, TILE - 1, 0, 1, TILE, ox + TILE, oy, GAP - 1, TILE); // справа
      ctx.fillStyle = '#ff00ff';
      // углы зазора — просто кромка, не критично
      const corner = ctx.getImageData(ox, oy, 1, 1).data;
      ctx.fillStyle = `rgb(${corner[0]},${corner[1]},${corner[2]})`;
      ctx.fillRect(ox - GAP, oy - GAP, GAP, GAP);
      ctx.fillRect(ox + TILE, oy - GAP, GAP, GAP);
      ctx.fillRect(ox - GAP, oy + TILE, GAP, GAP);
      ctx.fillRect(ox + TILE, oy + TILE, GAP, GAP);
    });

    this.tileRects = computeTileRects();
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.flipY = false; // v=0 — верх canvas (мы рисуем v0 как top)
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.needsUpdate = true;
  }

  uv(name: TileName): TileRect {
    const r = this.tileRects.get(name);
    if (!r) throw new Error(`Tile not in atlas: ${name}`);
    return r;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
