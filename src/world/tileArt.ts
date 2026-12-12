/**
 * ХУДОЖЕСТВЕННЫЕ ТАЙЛЫ (Б-3.4): пиксель-арт 32×32 с картами высот.
 *
 * Принцип — не «шум на весь тайл», а три слоя, как рисует художник:
 *   1) КЛАСТЕРЫ — разметка формы (полигоны камня, булыжники, доски, кольца);
 *   2) РАМПА    — цвет берётся из ЯВНОЙ палитры (4–6 ступеней), без интерполяции;
 *   3) ДЕТАЛИ   — ручные штрихи: трещины, борозды, травинки, блики кромок.
 *
 * Каждый тайл возвращает не только RGBA, но и КАРТУ ВЫСОТ (0..1) по тем же маскам.
 * Из неё потом строятся normal/roughness (см. TextureAtlas) — поэтому нормали
 * описывают настоящую форму (трещина = провал, валик = выступ), а не яркость.
 *
 * Всё детерминировано (mulberry32 на свой seed у тайла) и бесшовно по краям:
 * случайные фичи считаются с тороидальной метрикой.
 */
import { mulberry32 } from './noise';

const T = 32;

export interface TileArt {
  /** RGBA, длина T*T*4 */
  rgba: Uint8ClampedArray;
  /** Высота по пикселям 0..1, длина T*T */
  height: Float32Array;
}

type RGB = readonly [number, number, number];

/** Палитра: от тени к свету. Индекс 0 — самая тёмная ступень. */
type Ramp = ReadonlyArray<RGB>;

/** Взять цвет из рампы по t ∈ [0,1] (квантование, без смешивания — это и есть «ступени»). */
function ramp(r: Ramp, t: number): RGB {
  const i = Math.max(0, Math.min(r.length - 1, Math.round(t * (r.length - 1))));
  return r[i];
}

/** Класс-холст: цвет + высота + альфа в одном проходе. */
class Ctx {
  readonly rgba = new Uint8ClampedArray(T * T * 4);
  readonly height = new Float32Array(T * T);

  constructor(baseHeight = 0.5) {
    this.rgba.fill(255);
    for (let i = 0; i < T * T; i++) this.height[i] = baseHeight;
  }

  set(x: number, y: number, c: RGB, h?: number, a = 255): void {
    if (x < 0 || y < 0 || x >= T || y >= T) return;
    const o = (y * T + x) * 4;
    this.rgba[o] = c[0];
    this.rgba[o + 1] = c[1];
    this.rgba[o + 2] = c[2];
    this.rgba[o + 3] = a;
    if (h !== undefined) this.height[y * T + x] = h;
  }

  setH(x: number, y: number, h: number): void {
    if (x < 0 || y < 0 || x >= T || y >= T) return;
    this.height[y * T + x] = h;
  }

  addH(x: number, y: number, dh: number): void {
    if (x < 0 || y < 0 || x >= T || y >= T) return;
    const i = y * T + x;
    this.height[i] = Math.max(0, Math.min(1, this.height[i] + dh));
  }

  rect(x0: number, y0: number, x1: number, y1: number, c: RGB, h?: number): void {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, c, h);
  }

  /** Отрезок Брезенхема толщиной 1 px. */
  line(x0: number, y0: number, x1: number, y1: number, c: RGB, h?: number): void {
    let dx = Math.abs(x1 - x0);
    let dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.set(x0, y0, c, h);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  out(): TileArt {
    return { rgba: this.rgba, height: this.height };
  }
}

/** Квадрат тороидального расстояния (бесшовность по краям тайла). */
function dist2T(x0: number, y0: number, x1: number, y1: number): number {
  let dx = Math.abs(x0 - x1);
  let dy = Math.abs(y0 - y1);
  if (dx > T / 2) dx = T - dx;
  if (dy > T / 2) dy = T - dy;
  return dx * dx + dy * dy;
}

/** Сглаженный value-noise 2D с тороидальной сеткой — для формы, не для «крапа». */
function makeNoise(seed: number, cells: number): (x: number, y: number) => number {
  const rnd = mulberry32(seed);
  const g: number[] = [];
  for (let i = 0; i < cells * cells; i++) g.push(rnd());
  const at = (i: number, j: number): number => g[((j % cells) + cells) % cells * cells + (((i % cells) + cells) % cells)];
  const sm = (t: number): number => t * t * (3 - 2 * t);
  return (x: number, y: number): number => {
    const fx = (x / T) * cells;
    const fy = (y / T) * cells;
    const i0 = Math.floor(fx);
    const j0 = Math.floor(fy);
    const tx = sm(fx - i0);
    const ty = sm(fy - j0);
    const a = at(i0, j0), b = at(i0 + 1, j0), c = at(i0, j0 + 1), d = at(i0 + 1, j0 + 1);
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

// ---------------------------------------------------------------------------
// ПАЛИТРЫ (тень → свет). Насыщенность держим в «сочной» зоне, без кислотности.
// ---------------------------------------------------------------------------

const P_STONE: Ramp = [[44, 48, 57], [57, 62, 73], [72, 79, 92], [89, 98, 113], [110, 121, 139]];
const P_COBBLE: Ramp = [[42, 45, 51], [57, 61, 68], [74, 79, 88], [93, 99, 110], [114, 121, 134]];
const P_GRAVEL: Ramp = [[54, 52, 49], [73, 70, 66], [93, 89, 83], [114, 109, 101], [136, 130, 120]];
const P_DIRT: Ramp = [[56, 36, 24], [75, 50, 34], [96, 67, 46], [117, 85, 60], [137, 103, 76]];
const P_GRASS: Ramp = [[38, 72, 32], [53, 95, 40], [70, 120, 48], [89, 146, 60], [113, 173, 78]];
const P_SAND: Ramp = [[186, 162, 106], [205, 183, 129], [220, 200, 152], [231, 215, 174], [241, 230, 199]];
const P_PLANK: Ramp = [[92, 65, 38], [116, 83, 50], [139, 102, 64], [159, 120, 79], [178, 141, 97]];
const P_LOG: Ramp = [[60, 41, 26], [80, 55, 34], [100, 71, 44], [120, 87, 56], [139, 104, 70]];
const P_LOGTOP: Ramp = [[106, 77, 48], [128, 95, 60], [146, 111, 72], [162, 127, 86], [177, 143, 102]];
const P_LEAVES: Ramp = [[28, 59, 26], [43, 83, 34], [61, 109, 44], [80, 135, 56], [102, 161, 72]];
/** Сакура: розовая листва — тёплая, не кислотная */
const P_SAKURA: Ramp = [[132, 78, 92], [168, 104, 118], [201, 136, 148], [226, 168, 176], [245, 205, 210]];
const P_BRICK: Ramp = [[134, 56, 42], [156, 70, 52], [174, 86, 64], [190, 104, 80], [205, 124, 98]];
const P_MORTAR: Ramp = [[132, 126, 114], [146, 140, 127], [158, 152, 138]];
const P_GLOW: Ramp = [[68, 52, 36], [102, 76, 46], [141, 102, 60], [188, 144, 82], [238, 198, 118], [255, 236, 172]];
const P_WATER: Ramp = [[22, 62, 86], [30, 80, 106], [40, 98, 124], [52, 118, 144], [68, 140, 164]];

// ---------------------------------------------------------------------------
// ТАЙЛЫ
// ---------------------------------------------------------------------------

/** КАМЕНЬ: 6 угловатых граней (Voronoi) + трещины. Читаемая фактура, свет сверху-слева. */
function stone(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x5101);
  const seeds = Array.from({ length: 6 }, () => ({ x: rnd() * T, y: rnd() * T, tone: rnd() }));
  // высота грани и её «наклон» (свет сверху-слева)
  const facetH = seeds.map((s) => 0.52 + (s.tone - 0.5) * 0.16);

  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      let best = 0;
      let bestD = Infinity;
      let second = Infinity;
      for (let i = 0; i < seeds.length; i++) {
        const d = dist2T(x, y, seeds[i].x, seeds[i].y);
        if (d < bestD) { second = bestD; bestD = d; best = i; }
        else if (d < second) second = d;
      }
      // кромка между гранями — тонкая светлая линия
      const edge = Math.sqrt(second) - Math.sqrt(bestD) < 1.2;
      const dirLight = (1 - y / T) * 0.55 + (1 - x / T) * 0.45; // сверху-слева светлее
      let t = 0.18 + seeds[best].tone * 0.30 + dirLight * 0.52;
      if (edge) { t = Math.min(1, t + 0.22); ctx.setH(x, y, facetH[best] + 0.10); }
      else ctx.setH(x, y, facetH[best]);
      ctx.set(x, y, ramp(P_STONE, t));
    }
  }

  // Трещины: 3 ломаные линии, провал в высоте
  for (let c = 0; c < 3; c++) {
    let x = Math.floor(rnd() * T);
    let y = Math.floor(rnd() * T);
    const len = 6 + Math.floor(rnd() * 7);
    for (let i = 0; i < len; i++) {
      ctx.set(x, y, ramp(P_STONE, 0.0), 0.12);
      if (i > 0 && rnd() < 0.4) ctx.set(x, y + 1, ramp(P_STONE, 0.08), 0.18);
      x += rnd() < 0.5 ? (rnd() < 0.5 ? 1 : -1) : 0;
      y += rnd() < 0.72 ? 1 : 0;
      if (y >= T) break;
    }
  }
  return ctx.out();
}

/** БУЛЫЖНИК: 7 угловатых камней с тёмным швом и светлой верхней гранью. */
function cobble(): TileArt {
  const ctx = new Ctx(0.2);
  const rnd = mulberry32(0x0C0B);
  const seeds = Array.from({ length: 7 }, () => ({
    x: rnd() * T, y: rnd() * T, tone: rnd(), r: 4.2 + rnd() * 2.2,
  }));
  // у каждого камня своя «огранка»: 3-4 вершины по углу
  const facets = seeds.map(() => Array.from({ length: 4 }, () => 0.72 + Math.random() * 0.4));

  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      let best = 0;
      let bestD = Infinity;
      let second = Infinity;
      let bestAng = 0;
      for (let i = 0; i < seeds.length; i++) {
        const s0 = seeds[i];
        const raw = Math.sqrt(dist2T(x, y, s0.x, s0.y));
        // угловатость: радиус зависит от угла (4 лепестка)
        const ang = Math.atan2(y - s0.y, x - s0.x);
        const lobe = 0.86 + 0.18 * Math.cos(ang * 4 + i * 1.7);
        const d = raw / (s0.r * lobe);
        if (d < bestD) { second = bestD; bestD = d; best = i; bestAng = ang; }
        else if (d < second) second = d;
      }
      const s0 = seeds[best];
      if (second - bestD < 0.14 || bestD > 0.96) {
        ctx.set(x, y, ramp(P_COBBLE, 0.0), 0.04);
        continue;
      }
      // грань по углу + верхняя подсветка
      const fi = Math.floor((((bestAng + Math.PI) / (Math.PI * 2)) * 4 + 0.5)) % 4;
      const facetTone = facets[best][fi];
      const dome = 1 - Math.min(1, bestD);
      const topLight = 1 - Math.max(0, Math.min(1, bestD * 0.7 + (y - s0.y) / (T * 0.5)));
      const t = 0.22 + s0.tone * 0.2 + dome * 0.34 + facetTone * 0.16 + topLight * 0.18;
      ctx.set(x, y, ramp(P_COBBLE, Math.min(1, t)), 0.28 + dome * 0.5 + facetTone * 0.1);
    }
  }
  return ctx.out();
}

/** ГРАВИЙ: плотная россыпь окатышей, у каждого светлая верхушка и тень снизу.
 *  Первая версия уходила в тёмную кашу — камни не читались силуэтом. */
function gravel(): TileArt {
  const ctx = new Ctx(0.35);
  const rnd = mulberry32(0x6A7E);
  // подложка — средний тон, не тёмный
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) ctx.set(x, y, ramp(P_GRAVEL, 0.3), 0.28);

  // окатыши от крупных к мелким: сначала большие, мелкие ложатся поверх
  const sizes = [3.0, 2.4, 2.4, 1.9, 1.9, 1.9, 1.5, 1.5, 1.5, 1.5, 1.2, 1.2, 1.2, 1.2, 1.2];
  for (const baseR of sizes) {
    const cx = rnd() * T, cy = rnd() * T;
    const r = baseR * (0.85 + rnd() * 0.3);
    const tone = 0.3 + rnd() * 0.45;
    for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
      for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
        const d = Math.sqrt(dx * dx + dy * dy) / r;
        if (d > 1) continue;
        const x = ((Math.round(cx) + dx) % T + T) % T;
        const y = ((Math.round(cy) + dy) % T + T) % T;
        // верхняя левая часть камня освещена, нижняя правая — в тени
        const lit = 1 - Math.max(0, Math.min(1, (dx / r + dy / r) * 0.5 + 0.5));
        const t = tone * 0.45 + lit * 0.5 + (1 - d) * 0.12;
        ctx.set(x, y, ramp(P_GRAVEL, Math.min(1, t)), 0.42 + (1 - d) * 0.42);
      }
    }
    // тень под камнем — узкая, только снизу
    for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
      const dd = Math.abs(dx) / r;
      if (dd > 0.95) continue;
      const x = ((Math.round(cx) + dx) % T + T) % T;
      const y = ((Math.round(cy) + Math.ceil(r)) % T + T) % T;
      ctx.set(x, y, ramp(P_GRAVEL, 0.04), 0.2);
    }
  }
  return ctx.out();
}

/** ЗЕМЛЯ: рыхлая, с комками и вкраплениями. Без «колец»: важна не форма кома,
 *  а общее ощущение рыхлости. Контраст низкий — иначе на дистанции рябит. */
function dirtCtx(): Ctx {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x0D17);
  const n1 = makeNoise(0x1177, 5);
  const n2 = makeNoise(0x2277, 9);
  const n3 = makeNoise(0x3377, 14);

  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      // три октавы: крупные пятна + средние комки + мелкая крупа
      const v = n1(x, y) * 0.55 + n2(x, y) * 0.3 + n3(x, y) * 0.15;
      // квантование в 3 ступени — читаемая «рыхлость», но без кругов
      const t = 0.3 + Math.round(v * 3) / 3 * 0.34;
      ctx.set(x, y, ramp(P_DIRT, t), 0.42 + (v - 0.5) * 0.22);
    }
  }
  // тёмные щели-трещинки: короткие штрихи, 1 px, — читаются как рыхлость
  for (let i = 0; i < 14; i++) {
    const x = Math.floor(rnd() * T), y = Math.floor(rnd() * T);
    const len = 2 + Math.floor(rnd() * 3);
    const horiz = rnd() < 0.5;
    for (let k = 0; k < len; k++) {
      const xx = horiz ? (x + k) % T : x;
      const yy = horiz ? y : (y + k) % T;
      ctx.set(xx, yy, ramp(P_DIRT, 0.0), 0.24);
    }
  }
  // камешки: светлый блик + тень снизу, мелкие (1–2 px)
  for (let i = 0; i < 7; i++) {
    const x = Math.floor(rnd() * T), y = Math.floor(rnd() * T);
    ctx.set(x, y, ramp(P_GRAVEL, 0.68), 0.8);
    if (rnd() < 0.5) ctx.set(x, (y + 1) % T, ramp(P_DIRT, 0.06), 0.26);
  }
  return ctx;
}

/** ЗЕМЛЯ (готовый тайл) */
function dirt(): TileArt {
  return dirtCtx().out();
}

/** ТРАВА СВЕРХУ: кластеры травы разных тонов + отдельные травинки.
 *  Равномерный шум читался как плоский пластик, поэтому здесь именно КЛАСТЕРЫ:
 *  пятна склонов травы, между ними — более тёмные «провалы» дернины. */
function grassTop(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x6A55);
  const n1 = makeNoise(0x2233, 4);
  const n2 = makeNoise(0x4455, 7);

  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n1(x, y) * 0.7 + n2(x, y) * 0.3;
      // Мягкий диапазон вместо трёх жёстких ступеней: ступени на дистанции
      // читались как тёмные «галочки» на газоне. Трава — приоритет мягкости.
      const t = 0.40 + v * 0.34 + (x / T) * 0.04;
      ctx.set(x, y, ramp(P_GRASS, t), 0.5 + (v - 0.5) * 0.08);
    }
  }

  // Кластеры травинок: несколько пучков по 3–6 отдельных стежков
  for (let c = 0; c < 7; c++) {
    const cx = Math.floor(rnd() * T);
    const cy = Math.floor(rnd() * T);
    const nBlades = 3 + Math.floor(rnd() * 4);
    for (let i = 0; i < nBlades; i++) {
      const x = (cx + Math.floor(rnd() * 7) - 3 + T) % T;
      const y0 = (cy + Math.floor(rnd() * 7) - 3 + T) % T;
      const len = 2 + Math.floor(rnd() * 2);
      for (let k = 0; k < len; k++) {
        const yy = (y0 - k + T) % T;
        // только СВЕТЛЫЕ кончики: тёмные основания читались как крап
        if (k !== len - 1) continue;
        ctx.set(x, yy, ramp(P_GRASS, 0.92), 0.52);
      }
    }
  }
  return ctx.out();
}

/** ТРАВА СБОКУ: земля + свисающая рваная бахрома. */
function grassSide(): TileArt {
  const ctx = dirtCtx();
  const rnd = mulberry32(0x5D33);
  // бахрома: своя глубина на колонку
  const depth: number[] = [];
  for (let x = 0; x < T; x++) depth.push(5 + Math.floor(rnd() * 5));
  // сглаживаем, чтобы кромка была «рваной, но связной»
  for (let pass = 0; pass < 2; pass++) {
    for (let x = 0; x < T; x++) {
      const a = depth[(x - 1 + T) % T], b = depth[x], c = depth[(x + 1) % T];
      depth[x] = Math.round((a + b * 2 + c) / 4);
    }
  }
  for (let x = 0; x < T; x++) {
    const d = depth[x];
    for (let y = 0; y < d; y++) {
      const t = y === d - 1 ? 0.2 : 0.55 + (1 - y / d) * 0.35;
      ctx.set(x, y, ramp(P_GRASS, t), 0.58 - y * 0.012);
    }
    // тёмная кромка под бахромой
    ctx.set(x, d, ramp(P_GRASS, 0.06), 0.46);
    ctx.setH(x, d + 1, 0.4);
  }
  // пара травинок, свисающих ниже кромки
  for (let i = 0; i < 8; i++) {
    const x = Math.floor(rnd() * T);
    const d = depth[x];
    ctx.set(x, d + 1, ramp(P_GRASS, 0.3), 0.5);
  }
  return ctx.out();
}

/** ПЕСОК: мягкие дюны + редкая нерегулярная рябь.
 *  Регулярная синусоидальная рябь читалась как «рубчик на ткани» — убрал. */
function sand(): TileArt {
  const ctx = new Ctx(0.5);
  const n1 = makeNoise(0x5A4D, 4);
  const n2 = makeNoise(0x5A4F, 8);
  const rnd = mulberry32(0x5A4E);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n1(x, y) * 0.75 + n2(x, y) * 0.25;
      // очень мягкие ступени: песок почти гладкий
      const t = 0.42 + Math.round(v * 3) / 3 * 0.26;
      ctx.set(x, y, ramp(P_SAND, t), 0.5 + (v - 0.5) * 0.08);
    }
  }
  // Рябь: 3 короткие дуги, разной длины и наклона (не полосы через весь тайл)
  for (let i = 0; i < 3; i++) {
    const x0 = Math.floor(rnd() * T), y0 = Math.floor(rnd() * T);
    const len = 7 + Math.floor(rnd() * 9);
    const dir = rnd() < 0.5 ? 1 : -1;
    let x = x0, y = y0;
    for (let k = 0; k < len; k++) {
      ctx.set(((x % T) + T) % T, ((y % T) + T) % T, ramp(P_SAND, 0.16), 0.44);
      ctx.set(((x % T) + T) % T, (((y - 1) % T) + T) % T, ramp(P_SAND, 0.86), 0.55);
      x += 1;
      y += (k % 3 === 0) ? dir : 0;
    }
  }
  // редчайшие тёмные вкрапления (ракушки/минералы)
  for (let i = 0; i < 3; i++) ctx.set(Math.floor(rnd() * T), Math.floor(rnd() * T), ramp(P_SAND, 0.0), 0.42);
  return ctx.out();
}

/** ДОСКИ: 4 доски, швы, волокна, сучок. */
function planks(): TileArt {
  const ctx = new Ctx(0.6);
  const rnd = mulberry32(0x9A11);
  const boards = 4;
  const bh = T / boards; // 8
  const tone = Array.from({ length: boards }, () => 0.35 + rnd() * 0.3);

  for (let b = 0; b < boards; b++) {
    const y0 = b * bh;
    for (let y = y0; y < y0 + bh - 1; y++) {
      for (let x = 0; x < T; x++) {
        // волокно: медленная волна по x + лёгкий наклон
        const grain = Math.sin((x / T) * Math.PI * 2 * 1.5 + b * 1.7 + y * 0.15);
        const t = tone[b] + grain * 0.12;
        ctx.set(x, y, ramp(P_PLANK, t), 0.6 + grain * 0.04);
      }
    }
    // шов между досками
    for (let x = 0; x < T; x++) ctx.set(x, y0 + bh - 1, ramp(P_PLANK, 0.0), 0.12);
    // светлая верхняя кромка доски
    for (let x = 0; x < T; x++) ctx.set(x, y0, ramp(P_PLANK, Math.min(1, tone[b] + 0.4)), 0.7);
    // волосяные трещинки вдоль волокна
    for (let i = 0; i < 3; i++) {
      const yy = y0 + 1 + Math.floor(rnd() * (bh - 3));
      const x0 = Math.floor(rnd() * T);
      const len = 5 + Math.floor(rnd() * 8);
      for (let k = 0; k < len; k++) ctx.set((x0 + k) % T, yy, ramp(P_PLANK, 0.1), 0.44);
    }
  }
  // сучок
  const kx = Math.floor(rnd() * T), ky = Math.floor(rnd() * (T - 4)) + 2;
  ctx.set(kx, ky, ramp(P_PLANK, 0.0), 0.35);
  ctx.set(kx + 1, ky, ramp(P_PLANK, 0.05), 0.38);
  ctx.set(kx, ky + 1, ramp(P_PLANK, 0.08), 0.4);
  return ctx.out();
}

/** КОРА: нерегулярные борозды + горизонтальные трещины.
 *  Первая версия давала «штрих-код»: борозды шли строго вертикально с равным шагом.
 *  Теперь у каждой борозды своя ширина, разрывы и наклон, а поперечные трещины
 *  разбивают вертикальный ритм. */
function logSide(): TileArt {
  const ctx = new Ctx(0.6);
  const rnd = mulberry32(0x1061);

  // тело коры: вертикальные волокна, но с плавным изменением тона по x и y
  const nW = makeNoise(0x51A1, 5);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = nW(x, y);
      const grain = Math.sin(x * 1.9 + v * 3.0) * 0.12;
      ctx.set(x, y, ramp(P_LOG, 0.46 + v * 0.22 + grain), 0.66 + grain * 0.3);
    }
  }

  // Борозды: 4 штуки, у каждой свой наклон, ширина и разрывы
  const nGrooves = 4;
  for (let g = 0; g < nGrooves; g++) {
    const baseX = (g + 0.35 + rnd() * 0.4) * (T / nGrooves);
    const drift = (rnd() - 0.5) * 2.4;      // наклон по высоте
    const wob = rnd() * 6.28;
    const gaps: Array<[number, number]> = [];  // разрывы [от, до] по y
    const nGaps = 1 + Math.floor(rnd() * 2);
    for (let i = 0; i < nGaps; i++) {
      const gs = Math.floor(rnd() * (T - 6));
      gaps.push([gs, gs + 3 + Math.floor(rnd() * 5)]);
    }
    const inGap = (y: number): boolean => gaps.some(([a0, b0]) => y >= a0 && y < b0);

    for (let y = 0; y < T; y++) {
      if (inGap(y)) continue;
      const off = Math.sin((y / T) * Math.PI * 2 + wob) * 0.8 + ((y / T) - 0.5) * drift;
      let gx = Math.round(baseX + off);
      // ширина борозды плавает 1–2 px
      const wide = Math.sin((y / T) * Math.PI * 2 * 2.2 + wob) > 0.2;
      for (let w = 0; w < (wide ? 2 : 1); w++) {
        const xx = ((gx + w) % T + T) % T;
        // провал, светлеет к низу — не «чёрная линия», а углубление
        ctx.set(xx, y, ramp(P_LOG, w === 0 ? 0.02 : 0.1), 0.08 + w * 0.06);
      }
      // валик: МЯГКИЙ, только на 1 ступень светлее тела (было +3 ступени = полосы)
      const rx = ((gx + (wide ? 2 : 1)) % T + T) % T;
      ctx.set(rx, y, ramp(P_LOG, 0.72), 0.76);
    }
  }

  // Горизонтальные трещины коры — разбивают вертикальный ритм
  for (let i = 0; i < 9; i++) {
    const x = Math.floor(rnd() * T);
    const y = Math.floor(rnd() * T);
    const len = 3 + Math.floor(rnd() * 6);
    const slope = rnd() < 0.4 ? 1 : 0;
    for (let k = 0; k < len; k++) {
      const xx = (x + k) % T;
      const yy = (y + (slope && k > len / 2 ? 1 : 0)) % T;
      ctx.set(xx, yy, ramp(P_LOG, 0.06), 0.14);
    }
  }
  // чешуйки: редкие светлые пятнышки
  for (let i = 0; i < 12; i++) {
    ctx.set(Math.floor(rnd() * T), Math.floor(rnd() * T), ramp(P_LOG, 0.84), 0.74);
  }
  return ctx.out();
}

/** СПИЛ: годовые кольца от центра. */
function logTop(): TileArt {
  const ctx = new Ctx(0.55);
  const cx = T / 2 - 0.5, cy = T / 2 - 0.5;
  const rnd = mulberry32(0x7091);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
      const ring = Math.sin(d * 1.05) * 0.5 + 0.5;
      const t = 0.28 + ring * 0.5;
      ctx.set(x, y, ramp(P_LOGTOP, t), 0.5 + ring * 0.12);
    }
  }
  // сердцевина
  ctx.set(Math.round(cx), Math.round(cy), ramp(P_LOGTOP, 0.05), 0.35);
  // радиальные трещины
  for (let i = 0; i < 3; i++) {
    const a = rnd() * Math.PI * 2;
    for (let r = 3; r < 14; r++) {
      const x = Math.round(cx + Math.cos(a) * r);
      const y = Math.round(cy + Math.sin(a) * r);
      if (x < 0 || y < 0 || x >= T || y >= T) break;
      ctx.set(x, y, ramp(P_LOGTOP, 0.0), 0.4);
    }
  }
  // кора по краю
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const d = Math.max(Math.abs(x - cx), Math.abs(y - cy));
      if (d > 14) ctx.set(x, y, ramp(P_LOG, 0.35), 0.55);
    }
  }
  return ctx.out();
}

/** ЛИСТВА: масса листьев, просветы-«дыры» тёмные, светлые кончики. */
function leaves(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x1EA5);
  const n = makeNoise(0x33AA, 6);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n(x, y);
      const t = 0.2 + Math.round(v * 4) / 4 * 0.72;
      ctx.set(x, y, ramp(P_LEAVES, t), 0.5 + (v - 0.5) * 0.3);
    }
  }
  // просветы: тёмные углубления (не прозрачность — иначе тени без дыр)
  for (let i = 0; i < 8; i++) {
    const px = Math.floor(rnd() * T), py = Math.floor(rnd() * T);
    const r = 1 + Math.floor(rnd() * 2);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        ctx.set((px + dx + T) % T, (py + dy + T) % T, ramp(P_LEAVES, 0.0), 0.16);
      }
    }
    // светлый ободок листвы вокруг просвета
    for (let dy = -r - 1; dy <= r + 1; dy++) {
      for (let dx = -r - 1; dx <= r + 1; dx++) {
        const dd = dx * dx + dy * dy;
        if (dd > (r + 1) * (r + 1) || dd <= r * r) continue;
        ctx.set((px + dx + T) % T, (py + dy + T) % T, ramp(P_LEAVES, 0.95), 0.62);
      }
    }
  }
  return ctx.out();
}

/** ЛИСТВА САКУРЫ: та же структура, что у листвы, но розовая палитра. */
function leavesSakura(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x5A4B);
  const n = makeNoise(0x33BB, 6);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n(x, y);
      const t = 0.2 + Math.round(v * 4) / 4 * 0.72;
      ctx.set(x, y, ramp(P_SAKURA, t), 0.5 + (v - 0.5) * 0.3);
    }
  }
  // просветы с рваным краем — как у обычной листвы, но светлее ободок
  for (let i = 0; i < 8; i++) {
    const px = Math.floor(rnd() * T), py = Math.floor(rnd() * T);
    const r = 1 + Math.floor(rnd() * 2);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        ctx.set((px + dx + T) % T, (py + dy + T) % T, ramp(P_SAKURA, 0.0), 0.16);
      }
    }
    for (let dy = -r - 1; dy <= r + 1; dy++) {
      for (let dx = -r - 1; dx <= r + 1; dx++) {
        const dd = dx * dx + dy * dy;
        if (dd > (r + 1) * (r + 1) || dd <= r * r) continue;
        ctx.set((px + dx + T) % T, (py + dy + T) % T, ramp(P_SAKURA, 0.98), 0.62);
      }
    }
  }
  return ctx.out();
}

/** КИРПИЧ: 2×4 кладка со сдвигом, выгоревшие кирпичи, неровный шов. */
function brick(): TileArt {
  const ctx = new Ctx(0.6);
  const rnd = mulberry32(0xB21C);
  const rowH = 8;
  const brickW = 16;

  for (let y = 0; y < T; y++) {
    const row = Math.floor(y / rowH);
    const inRowY = y % rowH;
    const offset = row % 2 === 0 ? 0 : brickW / 2;
    for (let x = 0; x < T; x++) {
      const bx = Math.floor(((x + offset) % T) / brickW);
      const inRowX = ((x + offset) % T) % brickW;
      const isMortar = inRowY === rowH - 1 || inRowX === 0;
      if (isMortar) {
        const jitter = ((x * 7 + y * 13) % 3) - 1;
        ctx.set(x, y, ramp(P_MORTAR, 0.4 + jitter * 0.15), 0.15);
      } else {
        // у каждого кирпича свой тон (выгорание)
        const tone = 0.35 + ((bx * 37 + row * 91) % 100) / 100 * 0.35;
        // фаска: верх светлее, низ темнее
        const bevel = inRowY === 0 ? 0.32 : inRowY === rowH - 2 ? -0.22 : 0;
        ctx.set(x, y, ramp(P_BRICK, tone + bevel), 0.68 + bevel * 0.4);
      }
    }
  }
  // трещина по одному кирпичу
  const cx = Math.floor(rnd() * T), cy = Math.floor(rnd() * (T - 8));
  for (let k = 0; k < 6; k++) ctx.set((cx + k) % T, cy + Math.floor(k / 2), ramp(P_BRICK, 0.0), 0.3);
  return ctx.out();
}

/** СВЕТЯЩИЙСЯ КАМЕНЬ: тёмная порода + светящиеся прожилки кристалла по трещинам. */
function glowrock(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x6106);
  // основа — тёмная порода
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = Math.sin(x * 0.7 + y * 0.35) * 0.5 + 0.5;
      ctx.set(x, y, ramp(P_GLOW, 0.12 + v * 0.16), 0.5 + v * 0.1);
    }
  }
  // 3 светящиеся жилы: ломаные линии, ядро — максимум яркости
  for (let i = 0; i < 3; i++) {
    let x = Math.floor(rnd() * T);
    let y = Math.floor(rnd() * T);
    const len = 12 + Math.floor(rnd() * 12);
    for (let k = 0; k < len; k++) {
      const t = k / len;
      // ядро жилы ярче всего в середине
      const bright = 0.55 + Math.sin(t * Math.PI) * 0.45;
      ctx.set(x, y, ramp(P_GLOW, Math.min(1, 0.55 + bright * 0.45)), 0.55 + bright * 0.35);
      // ореол
      ctx.set((x + 1) % T, y, ramp(P_GLOW, 0.65 + bright * 0.2), 0.6);
      ctx.set(x, (y + 1) % T, ramp(P_GLOW, 0.5 + bright * 0.2), 0.55);
      x += rnd() < 0.55 ? (rnd() < 0.5 ? 1 : -1) : 0;
      y += rnd() < 0.65 ? 1 : 0;
      if (y >= T) break;
    }
  }
  // тёмные сколы поверх — чтобы жилы не были «нарисованными сверху»
  for (let i = 0; i < 14; i++) {
    const x = Math.floor(rnd() * T), y = Math.floor(rnd() * T);
    ctx.set(x, y, ramp(P_GLOW, 0.06), 0.25);
  }
  return ctx.out();
}

/** ВОДА (воксельный тайл): почти всегда скрыт WaterSurface, поэтому простой и в тон. */
function water(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0xAA77);
  const n = makeNoise(0x77AA, 4);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n(x, y);
      ctx.set(x, y, ramp(P_WATER, 0.3 + Math.round(v * 3) / 3 * 0.4), 0.5);
    }
  }
  for (let i = 0; i < 7; i++) {
    const y = Math.floor(rnd() * T);
    const x0 = Math.floor(rnd() * (T - 6));
    const len = 3 + Math.floor(rnd() * 4);
    for (let x = x0; x < x0 + len; x++) ctx.set(x, y, ramp(P_WATER, 0.95), 0.56);
  }
  return ctx.out();
}


// ---------------------------------------------------------------------------
// Б-4: GRAYSCALE-ТРАВА И ЛИСТВА
//
// Зачем grayscale: цвет травы и листвы теперь даёт БИОМ (тинт в шейдере).
// Один рукописный тайл = изумрудный луг / олива / песок / снег. Поэтому
// рисунок хранит только СВЕТЛОТУ и рельеф, а не цвет.
//
// Приём тот же, что в цветных тайлах: кластеры → рампа → ручные штрихи.
// Рампа серая с лёгким тёплым сдвигом в светах (5 %), чтобы тинт не выглядел
// красителем поверх серого.
// ---------------------------------------------------------------------------

/** Серая рампа «сочная зелень»: 0.26..0.78 — тинт умножается, не выжигая. */
const P_LUM_GRASS: Ramp = [
  [66, 68, 62], [88, 91, 82], [110, 114, 102], [132, 137, 122], [156, 162, 144],
];
const P_LUM_LEAF: Ramp = [
  [58, 60, 54], [78, 81, 72], [100, 104, 92], [124, 129, 114], [150, 156, 138],
];

/** ТРАВА СВЕРХУ (grayscale): та же рукописная структура, без цвета. */
function grassTopLum(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x6A55);
  const n1 = makeNoise(0x2233, 4);
  const n2 = makeNoise(0x4455, 7);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n1(x, y) * 0.7 + n2(x, y) * 0.3;
      // ДИАПАЗОН ШИРЕ (было 0.40 + 0.34): при узком диапазоне трава после
      // тинта биома сливалась в одно пятно — «текстура пропала».
      const t = 0.26 + v * 0.52 + (x / T) * 0.05;
      ctx.set(x, y, ramp(P_LUM_GRASS, t), 0.5 + (v - 0.5) * 0.12);
    }
  }
  // ПУЧКИ ТРАВЫ: каждая травинка — короткий вертикальный штрих с тёмным
  // основанием и светлым кончиком. Именно это читается как трава, а не как
  // размытое пятно, и остаётся после сжатия мипами.
  for (let c = 0; c < 46; c++) {
    const bx = Math.floor(rnd() * T);
    const by = Math.floor(rnd() * T);
    const len = 2 + Math.floor(rnd() * 4);
    const lean = rnd() < 0.5 ? -1 : 1;
    for (let i = 0; i < len; i++) {
      const x = (bx + (i > len * 0.6 ? lean : 0) + T) % T;
      const y = (by - i + T) % T;
      const u = i / Math.max(1, len - 1);
      // основание тёмное, кончик светлый — объём
      ctx.set(x, y, ramp(P_LUM_GRASS, 0.2 + u * 0.72), 0.6);
    }
  }
  // Пучки-акценты поверх: несколько светлых кончиков, чтобы тайл «искрил»
  for (let c = 0; c < 9; c++) {
    const cx = Math.floor(rnd() * T);
    const cy = Math.floor(rnd() * T);
    const nBlades = 2 + Math.floor(rnd() * 4);
    for (let i = 0; i < nBlades; i++) {
      const x = (cx + Math.floor(rnd() * 7) - 3 + T) % T;
      const y0 = (cy + Math.floor(rnd() * 7) - 3 + T) % T;
      const len = 2 + Math.floor(rnd() * 2);
      const yy = (y0 - (len - 1) + T) % T;
      ctx.set(x, yy, ramp(P_LUM_GRASS, 0.98), 0.55);
    }
  }
  return ctx.out();
}

/** ТРАВА СБОКУ (grayscale): земля остаётся цветной, зелёная бахрома — серая. */
function grassSideLum(): TileArt {
  const ctx = dirtCtx();
  const rnd = mulberry32(0x5D33);
  // МАСКА ТИНТА в альфа-канале: у непрозрачных блоков альфа не используется
  // для прозрачности, поэтому она свободна. Тинт красит только те пиксели,
  // где альфа = 255. Без этого биомный цвет залил бы и землю под травой.
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) ctx.rgba[(y * T + x) * 4 + 3] = 0;
  }
  const n = makeNoise(0x3C21, 5);
  for (let x = 0; x < T; x++) {
    const depth = 4 + Math.floor(n(x, 0) * 6);
    for (let y = 0; y <= depth; y++) {
      const t = 0.55 + (1 - y / Math.max(1, depth)) * 0.32 - rnd() * 0.12;
      ctx.set(x, y, ramp(P_LUM_GRASS, t), 0.55);
    }
    // рваный свисающий зубец
    if (rnd() > 0.55) ctx.set(x, depth + 1, ramp(P_LUM_GRASS, 0.5), 0.5);
  }
  return ctx.out();
}

/**
 * ЛИСТВА CUTOUT (grayscale). Ключевые требования:
 *  - АЛЬФА, а не тёмный пиксель: дырки обязаны быть прозрачными, иначе
 *    крона не просвечивает и мы возвращаемся к кубу.
 *  - Дырки КРУПНЫЕ (2×2 и больше): мелкая дыра в 1 px на дистанции кипит.
 *  - Непрозрачно 75–85 %: крона читается массой, дырки — крапины, не решето.
 */
/**
 * Л И С Т В А   П О   П О Р О Д А М (Б-4.1)
 *
 * ЧТО БЫЛО НЕ ТАК. Все шесть пород получали один и тот же серый шум с четырьмя
 * чёрными дырками — в игре любые две кроны выглядели одинаково, а сами тайлы
 * читались как «шум с точками», то есть как отсутствие текстуры.
 *
 * КАК СТАЛО. У каждой породы свой РИСУНОК ЛИСТА (форма, жилкование, край,
 * как лежат листья в тайле) и своя РАМПА (не только светлее/темнее, но и
 * холоднее/теплее). Альфа-маска — тоже своя: у берёзы сквозь лист видно небо,
 * у липы лист лежит внахлёст почти без просветов.
 *
 * Рисуем не шумом, а листьями: каждый лист — это эллипс/ромб из рампы, с
 * тёмной жилкой и светлым бликом. Именно так тайл остаётся читаемым после
 * сжатия мипами: у него есть крупные формы, а не песок.
 */

/** Рампы листвы: [тень, полутень, тело, свет, блик] */
const LEAF_RAMPS: Record<string, Ramp> = {
  // Дуб: тёплая плотная зелень, лист широкий
  leaves_oak: [[34, 52, 24], [58, 82, 34], [86, 116, 44], [118, 150, 62], [156, 184, 96]],
  // Клён: чуть холоднее и светлее, лист-лопасть
  leaves_maple: [[38, 56, 26], [64, 88, 40], [94, 124, 52], [128, 160, 74], [168, 196, 110]],
  // Ясень: светло-зелёный, лист узкий, много света между листьями
  leaves_ash: [[44, 60, 30], [72, 96, 46], [104, 134, 60], [140, 172, 84], [180, 206, 124]],
  // Берёза: самая светлая и жёлтая, лист мелкий
  leaves_birch: [[52, 66, 30], [84, 104, 48], [120, 146, 62], [158, 182, 88], [198, 216, 126]],
  // Липа: тёмная насыщенная, лист крупный, сердцевидный
  leaves_linden: [[28, 46, 22], [50, 74, 30], [76, 106, 40], [106, 138, 56], [144, 172, 88]],
  // Сосна: хвоя — сизовато-зелёная, тонкая
  leaves_pine: [[26, 44, 30], [44, 68, 44], [62, 90, 56], [84, 116, 72], [112, 142, 96]],
};

interface LeafOpts {
  /** Размер листа: [min, max] в пикселях */
  size: [number, number];
  /** Сколько листьев кладём в тайл */
  count: number;
  /** Вытянутость по Y (1 — круглый, 1.6 — узкий) */
  elongate: number;
  /** Вероятность просвета на краю листа (рваный край) */
  edgeHoles: number;
  /** Наклон листа: разброс угла (рад) */
  angleSpread: number;
  /** Доля площади, оставленной прозрачной (сквозь крону видно небо) */
  openness: number;
}

const LEAF_OPTS: Record<string, LeafOpts> = {
  leaves_oak: { size: [5.0, 7.5], count: 20, elongate: 1.15, edgeHoles: 0.22, angleSpread: 1.2, openness: 0.1 },
  leaves_maple: { size: [5.0, 7.0], count: 21, elongate: 1.05, edgeHoles: 0.2, angleSpread: 1.4, openness: 0.12 },
  leaves_ash: { size: [3.4, 5.0], count: 30, elongate: 1.7, edgeHoles: 0.18, angleSpread: 1.1, openness: 0.18 },
  leaves_birch: { size: [3.0, 4.6], count: 30, elongate: 1.1, edgeHoles: 0.3, angleSpread: 1.5, openness: 0.24 },
  leaves_linden: { size: [5.6, 8.0], count: 18, elongate: 1.1, edgeHoles: 0.14, angleSpread: 1.0, openness: 0.07 },
  leaves_pine: { size: [2.0, 3.2], count: 46, elongate: 2.4, edgeHoles: 0.1, angleSpread: 1.6, openness: 0.2 },
};

/**
 * Один тайл листвы породы. Порядок: сначала заливка «глубины» кроны
 * (тёмные листья за передними), потом передние листья с бликом и жилкой,
 * потом рваный край и просветы.
 */
function leavesSpecies(tile: string, seed: number): TileArt {
  const opts = LEAF_OPTS[tile] ?? LEAF_OPTS.leaves_oak;
  const R = LEAF_RAMPS[tile] ?? LEAF_RAMPS.leaves_oak;
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(seed);

  // 1. ГЛУБИНА: тёмная подложка из рампы — «внутренность» кроны.
  // Без неё просветы выглядят дырами в мир, а не тенью между листьями.
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      ctx.set(x, y, R[0], 0.45);
      ctx.rgba[(y * T + x) * 4 + 3] = 255;
    }
  }

  /** Рисует один лист: эллипс с жилкой и бликом, повёрнутый на angle */
  const drawLeaf = (cx: number, cy: number, len: number, wid: number, angle: number, tone: number): void => {
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const ri = Math.ceil(Math.max(len, wid)) + 1;
    for (let dy = -ri; dy <= ri; dy++) {
      for (let dx = -ri; dx <= ri; dx++) {
        // координаты в системе листа
        const lx = (dx * ca + dy * sa) / (wid * 0.5);
        const ly = (-dx * sa + dy * ca) / (len * 0.5);
        const d = lx * lx + ly * ly;
        if (d > 1) continue;
        // Рваный край: на границе листа выбиваем пиксели — «зубчатый» контур
        if (d > 0.72 && rnd() < opts.edgeHoles) continue;
        // Тон: тело листа + светлее к «кончику»
        let t = tone;
        if (ly < -0.45) t = Math.min(1, t + 0.22); // верх листа ловит свет
        if (d > 0.85) t = Math.max(0, t - 0.12); // край темнее
        const x = (cx + dx + T) % T;
        const y = (cy + dy + T) % T;
        // Жилка — тёмная линия по центру листа (это и есть «фактура»)
        if (Math.abs(lx) < 0.12 && Math.abs(ly) < 0.82) {
          ctx.set(x, y, R[0], 0.5);
        } else {
          ctx.set(x, y, R[1 + Math.min(3, Math.floor(t * 4))], 0.55);
        }
        ctx.rgba[(y * T + x) * 4 + 3] = 255;
      }
    }
  };

  // 2. ЗАДНИЕ ЛИСТЬЯ: тёмные, крупные — глубина кроны
  const backCount = Math.round(opts.count * 0.45);
  for (let i = 0; i < backCount; i++) {
    const cx = Math.floor(rnd() * T);
    const cy = Math.floor(rnd() * T);
    const len = opts.size[0] + rnd() * (opts.size[1] - opts.size[0]);
    const wid = len / opts.elongate;
    drawLeaf(cx, cy, len * 1.15, wid * 1.15, rnd() * opts.angleSpread * 2 - opts.angleSpread, 0.15);
  }

  // 3. ПЕРЕДНИЕ ЛИСТЬЯ: светлее, с бликом — они и читаются в игре
  const frontCount = opts.count - backCount;
  for (let i = 0; i < frontCount; i++) {
    const cx = Math.floor(rnd() * T);
    const cy = Math.floor(rnd() * T);
    const len = opts.size[0] + rnd() * (opts.size[1] - opts.size[0]);
    const wid = len / opts.elongate;
    drawLeaf(cx, cy, len, wid, rnd() * opts.angleSpread * 2 - opts.angleSpread, 0.55 + rnd() * 0.4);
    // Блик на кончике переднего листа — «мокрый» сатин, как на референсе
    if (rnd() < 0.5) {
      const x = (cx + Math.floor(rnd() * 3) - 1 + T) % T;
      const y = (cy + Math.floor(rnd() * 3) - 1 + T) % T;
      ctx.set(x, y, R[4], 0.7);
      ctx.rgba[(y * T + x) * 4 + 3] = 255;
    }
  }

  // 4. ПРОСВЕТЫ: прозрачные окна между листьями. Именно они дают «сквозную»
  // крону берёзы. Дырки НЕ чёрные пиксели, а альфа = 0 (иначе крона — решето
  // из тёмных точек, что и было раньше).
  const holes = Math.round(T * T * opts.openness / 14);
  for (let i = 0; i < holes; i++) {
    const x = Math.floor(rnd() * T);
    const y = Math.floor(rnd() * T);
    const r = 0.9 + rnd() * 1.5;
    const ri = Math.ceil(r);
    for (let dy = -ri; dy <= ri; dy++) {
      for (let dx = -ri; dx <= ri; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const xx = (x + dx + T) % T;
        const yy = (y + dy + T) % T;
        ctx.rgba[(yy * T + xx) * 4 + 3] = 0;
        ctx.height[yy * T + xx] = 0.08;
      }
    }
  }
  return ctx.out();
}

function leavesLum(seed: number): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(seed);
  const n = makeNoise(seed ^ 0x77, 7);

  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n(x, y);
      const t = 0.18 + Math.round(v * 4) / 4 * 0.74;
      ctx.set(x, y, ramp(P_LUM_LEAF, t), 0.5 + (v - 0.5) * 0.12);
    }
  }

  // Дырки: 4 круглых просвета радиусом 1.2..1.8 px → ~10 % площади.
  // Тёмного ободка НЕТ: ободок вокруг дырки на дистанции читается как
  // грязное пятно. Вместо него — светлый край листа (лист ловит свет).
  // Мало дырок и НЕ по сетке: при 7 дырках в тайле повтор по блокам
  // складывался в шахматный узор из тёмных квадратов — на дистанции крона
  // читалась как сетка, а не как листва.
  for (let i = 0; i < 4; i++) {
    const px = (Math.floor(rnd() * T) + Math.floor(rnd() * 5)) % T;
    const py = (Math.floor(rnd() * T) + Math.floor(rnd() * 5)) % T;
    const r = 1.2 + rnd() * 0.6;
    const ri = Math.ceil(r);
    for (let dy = -ri; dy <= ri; dy++) {
      for (let dx = -ri; dx <= ri; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const x = (px + dx + T) % T;
        const y = (py + dy + T) % T;
        const o = (y * T + x) * 4;
        ctx.rgba[o + 3] = 0; // прозрачно
        ctx.height[y * T + x] = 0.05; // нормали: край дырки — провал
      }
    }
    // светлый ободок по внешнему контуру дырки
    for (let dy = -ri - 1; dy <= ri + 1; dy++) {
      for (let dx = -ri - 1; dx <= ri + 1; dx++) {
        const dd = dx * dx + dy * dy;
        if (dd > (r + 1) * (r + 1) || dd <= r * r) continue;
        const x = (px + dx + T) % T;
        const y = (py + dy + T) % T;
        ctx.set(x, y, ramp(P_LUM_LEAF, 0.98), 0.68);
      }
    }
  }

  // Ручные «листики»: короткие светлые штрихи по диагонали — фактура массы.
  for (let i = 0; i < 26; i++) {
    const x = Math.floor(rnd() * T);
    const y = Math.floor(rnd() * T);
    const t = 0.72 + rnd() * 0.26;
    ctx.set(x, y, ramp(P_LUM_LEAF, t), 0.62);
    if (rnd() > 0.45) ctx.set((x + 1) % T, y, ramp(P_LUM_LEAF, t * 0.9), 0.58);
    if (rnd() > 0.6) ctx.set(x, (y + 1) % T, ramp(P_LUM_LEAF, t * 0.8), 0.56);
  }
  return ctx.out();
}

// ---------------------------------------------------------------------------
// Б-4: КОРА ПО ПОРОДАМ
// ---------------------------------------------------------------------------

const P_OAK: Ramp = [[46, 33, 22], [64, 47, 32], [85, 64, 44], [107, 83, 58], [128, 102, 74]];
const P_MAPLE: Ramp = [[52, 44, 36], [72, 62, 51], [93, 82, 68], [115, 103, 86], [137, 124, 105]];
const P_ASH: Ramp = [[58, 56, 50], [79, 77, 69], [101, 99, 89], [124, 121, 110], [147, 144, 132]];
const P_LINDEN: Ramp = [[44, 38, 30], [62, 54, 44], [82, 73, 60], [103, 92, 77], [124, 112, 95]];
const P_PINE: Ramp = [[56, 34, 24], [78, 50, 34], [100, 68, 46], [122, 87, 60], [144, 107, 76]];

/** Дуб: глубокие вертикальные борозды, грубая кора. */
function barkOak(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x0A17);
  const n = makeNoise(0x1A2B, 4);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n(x, y) * 0.6 + n(x * 2.2, y * 0.4) * 0.4;
      ctx.set(x, y, ramp(P_OAK, 0.35 + v * 0.5), 0.45 + v * 0.3);
    }
  }
  // борозды: ломаные вертикальные линии
  for (let i = 0; i < 6; i++) {
    let x = Math.floor(rnd() * T);
    for (let y = 0; y < T; y++) {
      ctx.set(x, y, ramp(P_OAK, 0.02), 0.12);
      if (rnd() > 0.7) x = (x + (rnd() > 0.5 ? 1 : -1) + T) % T;
    }
  }
  return ctx.out();
}

/** Клён: гладкая кора, редкие тонкие штрихи — почти «кожа». */
function barkMaple(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x0B28);
  const n = makeNoise(0x2B3C, 3);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n(x, y * 0.5) * 0.7 + 0.15;
      ctx.set(x, y, ramp(P_MAPLE, v), 0.5 + v * 0.1);
    }
  }
  for (let i = 0; i < 14; i++) {
    const x = Math.floor(rnd() * T);
    const y = Math.floor(rnd() * T);
    const len = 2 + Math.floor(rnd() * 4);
    for (let k = 0; k < len; k++) ctx.set(x, (y + k) % T, ramp(P_MAPLE, 0.15), 0.35);
  }
  return ctx.out();
}

/** Ясень: ровные продольные волокна, светлая кора. */
function barkAsh(): TileArt {
  const ctx = new Ctx(0.5);
  const n = makeNoise(0x3C4D, 6);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      // волокно: значение зависит в основном от X (вертикальные полосы)
      const v = n(x * 3.1, y * 0.25) * 0.6 + 0.2;
      ctx.set(x, y, ramp(P_ASH, v), 0.5 + v * 0.15);
    }
  }
  return ctx.out();
}

/**
 * Берёза: БЕЛАЯ кора с чёрными чёлками. Самый узнаваемый силуэт в лесу —
 * на него и делаем ставку: белый ствол читается с любой дистанции.
 */
function barkBirch(): TileArt {
  // База: светлая, почти белая, с холодком
  const P_BIRCH: Ramp = [[176, 178, 172], [200, 202, 196], [218, 220, 214], [232, 234, 229], [243, 245, 240]];
  const ctx = new Ctx(0.55);
  const rnd = mulberry32(0x0C39);
  const n = makeNoise(0x4D5E, 5);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n(x, y) * 0.5 + 0.35;
      ctx.set(x, y, ramp(P_BIRCH, v), 0.55 + v * 0.1);
    }
  }
  // Чёлки: короткие горизонтальные чёрные штрихи с рваным краем.
  const P_DARK: Ramp = [[26, 24, 22], [40, 38, 35], [54, 51, 47]];
  for (let i = 0; i < 16; i++) {
    const x = Math.floor(rnd() * T);
    const y = Math.floor(rnd() * T);
    const len = 2 + Math.floor(rnd() * 5);
    for (let k = 0; k < len; k++) {
      const xx = (x + k) % T;
      ctx.set(xx, y, ramp(P_DARK, rnd() * 0.6), 0.4);
      if (rnd() > 0.6) ctx.set(xx, (y + 1) % T, ramp(P_DARK, rnd() * 0.5), 0.42);
    }
  }
  // вертикальная «тень» — ствол не плоский
  for (let y = 0; y < T; y++) {
    const x = Math.floor(T * 0.68 + Math.sin(y * 0.3) * 1.5);
    ctx.set(x, y, ramp(P_BIRCH, 0.25), 0.4);
  }
  return ctx.out();
}

/** Липа: мелкая сетчатая кора, мягкие тона. */
function barkLinden(): TileArt {
  const ctx = new Ctx(0.5);
  const n = makeNoise(0x5E6F, 5);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n(x, y) * 0.45 + 0.25;
      // редкие горизонтальные перетяжки
      const band = Math.sin(y * 1.1) > 0.86 ? -0.2 : 0;
      ctx.set(x, y, ramp(P_LINDEN, v + band), 0.5 + v * 0.2);
    }
  }
  return ctx.out();
}

/** Сосна: пластины коры с тёмными разломами, тёплая красноватая. */
function barkPine(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x0D4A);
  const n = makeNoise(0x6F70, 4);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      // крупные пластины: value-noise с резким контрастом
      const v = n(x, y * 0.6);
      const plate = Math.abs(v - 0.5) * 2;
      ctx.set(x, y, ramp(P_PINE, 0.15 + plate * 0.8), 0.3 + plate * 0.6);
    }
  }
  // разломы между пластинами
  for (let i = 0; i < 7; i++) {
    let x = Math.floor(rnd() * T);
    let y = Math.floor(rnd() * T);
    for (let k = 0; k < 8; k++) {
      ctx.set(x, y, ramp(P_PINE, 0.0), 0.1);
      if (rnd() > 0.5) x = (x + 1) % T; else y = (y + 1) % T;
    }
  }
  return ctx.out();
}

export const PAINTERS: Record<string, () => TileArt> = {
  stone,
  cobble,
  gravel,
  dirt,
  grass_top: grassTopLum,
  grass_side: grassSideLum,
  sand,
  planks,
  log_side: logSide,
  log_top: logTop,
  leaves: () => leavesSpecies('leaves_oak', 0x1EA5),
  leaves_oak: () => leavesSpecies('leaves_oak', 0x1EA5),
  leaves_maple: () => leavesSpecies('leaves_maple', 0x2EA5),
  leaves_ash: () => leavesSpecies('leaves_ash', 0x3EA5),
  leaves_birch: () => leavesSpecies('leaves_birch', 0x4EA5),
  leaves_linden: () => leavesSpecies('leaves_linden', 0x5EA5),
  leaves_pine: () => leavesSpecies('leaves_pine', 0x6EA5),
  bark_oak: barkOak,
  bark_maple: barkMaple,
  bark_ash: barkAsh,
  bark_birch: barkBirch,
  bark_linden: barkLinden,
  bark_pine: barkPine,
  brick,
  glowrock,
  water,
  leaves_sakura: leavesSakura,
};

/** Сила рельефа для normal-map, по материалу. Трава почти плоская (мягкость), камень рельефный. */
export const NORMAL_STRENGTH: Record<string, number> = {
  stone: 2.1,
  cobble: 2.4,
  gravel: 1.7,
  dirt: 0.9,
  grass_top: 0.35,
  grass_side: 0.65,
  sand: 0.5,
  planks: 1.0,
  log_side: 2.2,
  log_top: 1.1,
  leaves: 1.3,
  leaves_oak: 1.1,
  leaves_maple: 1.1,
  leaves_ash: 1.1,
  leaves_birch: 0.9,
  leaves_linden: 1.2,
  leaves_pine: 1.35,
  bark_oak: 2.4,
  bark_maple: 1.2,
  bark_ash: 1.5,
  bark_birch: 1.0,
  bark_linden: 1.3,
  bark_pine: 2.6,
  brick: 1.3,
  glowrock: 1.6,
  water: 0.2,
  leaves_sakura: 1.3,
};

/** Базовая шероховатость по материалу + модуляция от высоты. */
export const ROUGHNESS: Record<string, { base: number; amp: number }> = {
  stone: { base: 0.92, amp: 0.06 },
  cobble: { base: 0.90, amp: 0.08 },
  gravel: { base: 1.0, amp: 0.05 },
  dirt: { base: 1.0, amp: 0.04 },
  grass_top: { base: 0.85, amp: 0.08 },
  grass_side: { base: 0.88, amp: 0.06 },
  sand: { base: 0.95, amp: 0.05 },
  planks: { base: 0.70, amp: 0.10 },
  log_side: { base: 0.80, amp: 0.10 },
  log_top: { base: 0.78, amp: 0.08 },
  leaves: { base: 0.75, amp: 0.10 },
  leaves_oak: { base: 0.78, amp: 0.10 },
  leaves_maple: { base: 0.76, amp: 0.10 },
  leaves_ash: { base: 0.74, amp: 0.10 },
  leaves_birch: { base: 0.80, amp: 0.08 },
  leaves_linden: { base: 0.77, amp: 0.09 },
  leaves_pine: { base: 0.82, amp: 0.12 },
  bark_oak: { base: 0.88, amp: 0.12 },
  bark_maple: { base: 0.70, amp: 0.08 },
  bark_ash: { base: 0.76, amp: 0.08 },
  bark_birch: { base: 0.66, amp: 0.06 },
  bark_linden: { base: 0.80, amp: 0.09 },
  bark_pine: { base: 0.90, amp: 0.14 },
  brick: { base: 0.88, amp: 0.06 },
  glowrock: { base: 0.35, amp: 0.08 },
  water: { base: 0.06, amp: 0.0 },
  leaves_sakura: { base: 0.75, amp: 0.10 },
};
