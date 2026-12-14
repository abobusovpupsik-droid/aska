/**
 * Атлас флоры — отдельный маленький атлас, а не часть 512×512 мира.
 *
 * Причина: у флоры свои требования. Тайлы мира рисуются в 32×32 и живут в
 * PBR-пайплайне с normal/roughness-картами. Трава и цветы — плоские спрайты,
 * им нужна альфа (у цветка лепестки не заполняют квад) и своя сетка.
 *
 * Раскладка: 6 тайлов в ряд по 32px + зазор. Альфа-канал — маска формы;
 * у травы непрозрачные только травинки, остальное прозрачно.
 */

import * as THREE from 'three';
import type { FloraKind } from './flora';
import { FLORA_KINDS } from './flora';

export const FLORA_TILE = 32;
export const FLORA_COLS = FLORA_KINDS.length; // 6

/** UV-прямоугольник тайла вида: u0,v0,u1,v1 */
export interface FloraRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export function floraRects(): Map<FloraKind, FloraRect> {
  const m = new Map<FloraKind, FloraRect>();
  FLORA_KINDS.forEach((kind, i) => {
    const u0 = i / FLORA_COLS;
    const u1 = (i + 1) / FLORA_COLS;
    m.set(kind, { u0: u0 + 0.001, v0: 0.001, u1: u1 - 0.001, v1: 0.999 });
  });
  return m;
}

/** Детерминированный ГПСЧ — чтобы текстура была одинаковой при каждом запуске */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type RGBA = [number, number, number, number];

/**
 * Рисование тайлов флоры.
 *
 * Стиль тот же, что у мира: ограниченная палитра, крупные формы, никакого
 * процедурного шума по всей площади. Каждая травинка — вертикальный клин
 * с тёмным основанием и светлым кончиком, поэтому пучок читается volume'ом.
 */
function paintTile(kind: FloraKind, size: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(size * size * 4);
  const put = (x: number, y: number, c: RGBA): void => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const o = (y * size + x) * 4;
    px[o] = c[0];
    px[o + 1] = c[1];
    px[o + 2] = c[2];
    px[o + 3] = c[3];
  };
  const rnd = rng(0x51A7 + kind.length * 977);

  // --- ТРАВА: три вида, различаются числом травинок, высотой и толщиной ---
  if (kind === 'grassLow' || kind === 'grassMid' || kind === 'grassTall') {
    // Низкая — 5 коротких травинок, средняя — 7, высокая — 9 длинных и толстых.
    // Разная плотность нужна, чтобы на лугу читались три «яруса», а не газон
    // одной высоты (было ровно это).
    const cfg =
      kind === 'grassLow'
        ? { blades: 5, hMin: 0.28, hMax: 0.52, wid: 1, lean: 1.9 }
        : kind === 'grassMid'
          ? { blades: 7, hMin: 0.5, hMax: 0.78, wid: 2, lean: 1.6 }
          : { blades: 9, hMin: 0.72, hMax: 0.99, wid: 2, lean: 1.2 };
    const blades = cfg.blades;
    for (let b = 0; b < blades; b++) {
      const bx = 3 + Math.floor(rnd() * (size - 6));
      const h = Math.round(size * (cfg.hMin + rnd() * (cfg.hMax - cfg.hMin)));
      const lean = (rnd() - 0.5) * cfg.lean;
      // Высокая трава чуть темнее у основания (тень в глубине пучка) и
      // светлее на кончиках — так ярус читается на свету.
      // Приглушено вместе с тайлом дёрна: пользователь — «трава слишком
      // яркая и делает всё слишком ярким». Травинки все ещё темнеют к
      // основанию и светлеют к кончику, но кончик больше не выжигает кадр.
      const baseCol: RGBA = kind === 'grassTall' ? [34, 68, 26, 255] : [40, 76, 30, 255];
      const tipCol: RGBA = kind === 'grassTall' ? [104, 148, 68, 255] : [94, 138, 62, 255];
      for (let i = 0; i < h; i++) {
        const t = i / h;
        const x = Math.round(bx + lean * t * t * 4);
        const y = size - 1 - i;
        const c: RGBA = [
          Math.round(baseCol[0] + (tipCol[0] - baseCol[0]) * t),
          Math.round(baseCol[1] + (tipCol[1] - baseCol[1]) * t),
          Math.round(baseCol[2] + (tipCol[2] - baseCol[2]) * t),
          255,
        ];
        put(x, y, c);
        // Толщина: у низкой травы 1–2 px (иначе она «спорит» с высокой),
        // у средней и высокой 2–3 px у основания.
        if (cfg.wid >= 2) {
          put(x + 1, y, c);
          if (t < 0.5) put(x + 2, y, c);
        } else if (t < 0.6) {
          put(x + 1, y, c);
        }
      }
    }
    return px;
  }

  if (kind === 'bush') {
    // Кустик: плотный низ, рваный верх — читается как «пучок листвы»
    const blobs = 9;
    for (let b = 0; b < blobs; b++) {
      const cx = 6 + rnd() * (size - 12);
      const cy = size * 0.35 + rnd() * size * 0.5;
      const r = 3 + rnd() * 3.5;
      const shade = 0.55 + rnd() * 0.45;
      const c: RGBA = [
        Math.round(42 * shade + 20),
        Math.round(96 * shade + 30),
        Math.round(34 * shade + 12),
        255,
      ];
      for (let y = Math.floor(cy - r); y <= cy + r; y++) {
        for (let x = Math.floor(cx - r); x <= cx + r; x++) {
          const d = Math.hypot(x - cx, y - cy);
          if (d > r) continue;
          // рваный край: внешнее кольцо прорежено
          if (d > r - 1.2 && rnd() < 0.45) continue;
          put(x, y, c);
        }
      }
    }
    return px;
  }

  if (kind === 'mushroom') {
    // Гриб: ножка + шляпка с белыми крапинами (мухомор, но приглушённый)
    const stalkX = size / 2;
    for (let y = size * 0.45; y < size; y++) {
      const w = 1.6 - (y - size * 0.45) / size;
      put(Math.round(stalkX - w), Math.round(y), [206, 198, 176, 255]);
      put(Math.round(stalkX + w), Math.round(y), [186, 178, 158, 255]);
    }
    const capY = size * 0.42;
    const capR = size * 0.28;
    for (let y = capY - capR; y <= capY + capR * 0.4; y++) {
      for (let x = stalkX - capR; x <= stalkX + capR; x++) {
        const d = Math.hypot((x - stalkX) / capR, (y - capY) / (capR * 0.8));
        if (d > 1) continue;
        const top = y < capY - capR * 0.25;
        const c: RGBA = top ? [178, 62, 48, 255] : [140, 44, 36, 255];
        put(Math.round(x), Math.round(y), c);
      }
    }
    // крапины
    for (let s = 0; s < 7; s++) {
      const a = rnd() * Math.PI * 2;
      const rr = rnd() * capR * 0.75;
      const x = Math.round(stalkX + Math.cos(a) * rr);
      const y = Math.round(capY - capR * 0.35 + Math.sin(a) * rr * 0.5);
      put(x, y, [232, 226, 210, 255]);
    }
    return px;
  }

  // --- Цветы: стебель + 4-5 лепестков ---
  const petal: Record<string, RGBA> = {
    flowerRed: [198, 62, 58, 255],
    flowerYellow: [232, 196, 62, 255],
    flowerBlue: [86, 116, 214, 255],
  };
  const centre: RGBA = [242, 220, 120, 255];
  const stem: RGBA = [58, 108, 44, 255];
  const stemLight: RGBA = [82, 136, 58, 255];

  const stemX = Math.round(size / 2 + (rnd() - 0.5) * 3);
  const neck = Math.round(size * 0.42);
  for (let y = neck; y < size; y++) {
    put(stemX, y, stem);
    put(stemX + 1, y, stemLight);
  }
  // пара листьев на стебле
  const leafY = Math.round(size * 0.72);
  for (let i = 0; i < 4; i++) {
    put(stemX - 1 - i, leafY + Math.floor(i * 0.4), stem);
    put(stemX + 2 + i, leafY - 1 + Math.floor(i * 0.4), stemLight);
  }

  const cCol = petal[kind] ?? petal.flowerRed;
  const headY = neck - Math.round(size * 0.12);
  const petals = 5;
  for (let p = 0; p < petals; p++) {
    const a = (p / petals) * Math.PI * 2 - Math.PI / 2;
    const pr = size * 0.11;
    const cx = stemX + Math.cos(a) * pr;
    const cy = headY + Math.sin(a) * pr;
    const r = size * 0.1;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if (Math.hypot(x - cx, y - cy) > r) continue;
        const lit: RGBA = [Math.min(255, cCol[0] + 24), Math.min(255, cCol[1] + 22), Math.min(255, cCol[2] + 18), 255];
        put(Math.round(x), Math.round(y), y < cy ? lit : cCol);
      }
    }
  }
  // сердцевина
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
    if (Math.hypot(x, y) <= 2) put(stemX + x, headY + y, centre);
  }
  return px;
}

/** Собрать атлас флоры как текстуру. Альфа — маска формы. */
export function buildFloraTexture(size = FLORA_TILE): THREE.CanvasTexture {
  const W = size * FLORA_COLS;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, W, size);

  FLORA_KINDS.forEach((kind, i) => {
    const data = paintTile(kind, size);
    const tile = document.createElement('canvas');
    tile.width = size;
    tile.height = size;
    tile.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), size, size), 0, 0);
    ctx.drawImage(tile, i * size, 0);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
