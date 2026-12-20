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
  /**
   * Необязательная по-пиксельная шероховатость (0..1) для атласа roughness.
   * Нужна рудам: вкрапления должны блестеть (низкая шероховатость), а
   * окружающий камень — нет. Если карты нет, атлас считает шероховатость по
   * ROUGHNESS[name] + высоте, как раньше.
   */
  rough?: Float32Array;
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

/**
 * ПЕРЕХОДЫ РАМПЫ (портировано из Texture Forge Pro).
 *
 * Проблема старого подхода: значение шума напрямую шло в `ramp()`, а рампа —
 * это 5 жёстких ступеней. Между ступенями получался «срез», и кора на
 * дистанции читалась как полосатая заливка, а не как материал.
 *
 * В Forge Pro поверх значения кладётся **дизер Байера 4×4** (упорядоченный
 * шум амплитудой ~0.9 ступени) — граница между ступенями разбивается на
 * шахматку в 2 пикселя, и глаз читает её как смешанный тон. Это и есть
 * «pixel-art-градиент»: 5 ступеней выглядят как 8–10.
 */
const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((v) => v / 16));

/** Значение шума → ступень рампы со сдвигом дизера (одна ступень = 1/len). */
function rampDithered(r: Ramp, v: number, x: number, y: number, amount = 0.9): RGB {
  const n = r.length;
  const d = (BAYER4[y & 3][x & 3] - 0.5) * amount;
  const idx = Math.round(Math.max(0, Math.min(1, v)) * (n - 1) + d);
  return r[Math.max(0, Math.min(n - 1, idx))];
}

/**
 * Фрактальный шум (fBm) по сетке T×T: 4 октавы value-noise, каждая следующая
 * вдвое мельче. Считается один раз на тайл в Float32Array — так же, как в
 * Texture Forge Pro (там `fbm()` с октавами поверх упсемпленной сетки).
 *
 * Зачем не старый `makeNoise`: тот даёт ОДИН масштаб. Без мелких октав
 * поверхность выглядит «мыльной», с ними появляется зерно материала.
 */
function fbmGrid(seed: number, octaves: number, persist = 0.5, aspect = 1): Float32Array {
  const out = new Float32Array(T * T);
  let norm = 0;
  let amp = 1;
  let cells = 2;
  for (let o = 0; o < octaves; o++) {
    // aspect > 1 — вытянутость по вертикали (волокна коры тянутся вдоль ствола)
    const n = makeNoise(seed + o * 7919, cells);
    for (let y = 0; y < T; y++) {
      for (let x = 0; x < T; x++) {
        out[y * T + x] += amp * n(x * aspect, y);
      }
    }
    norm += amp;
    amp *= persist;
    cells = Math.min(cells * 2, T);
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

/** Нормализация Float32-сетки в 0..1 (как norm01 из Forge Pro). */
function normGrid(a: Float32Array): Float32Array {
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < mn) mn = a[i];
    if (a[i] > mx) mx = a[i];
  }
  const d = mx - mn + 1e-9;
  const o = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) o[i] = (a[i] - mn) / d;
  return o;
}

/** Перемешать пиксели — ломает периодичность тайла по краям (seam-free волокна). */
function shuffleGrid(a: Float32Array, seed: number): Float32Array {
  const rnd = mulberry32(seed);
  const o = new Float32Array(a.length);
  const idx = Array.from({ length: a.length }, (_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = idx[i];
    idx[i] = idx[j];
    idx[j] = t;
  }
  for (let i = 0; i < a.length; i++) o[i] = a[idx[i]];
  return o;
}

// ---------------------------------------------------------------------------
// ПАЛИТРЫ (тень → свет). Насыщенность держим в «сочной» зоне, без кислотности.
// ---------------------------------------------------------------------------

// Камень: нейтрально-серый с лёгким тёплым уходом в светах. Прежняя рампа
// была заметно синей (B+R на 25–30 пунктов) — каменные склоны читались как
// «синий пластик». 7 ступеней вместо 5: переходы на 32×32 мягче.
const P_STONE: Ramp = [
  [44, 44, 45], [56, 56, 58], [70, 70, 72], [84, 84, 86], [98, 97, 97], [113, 111, 109], [128, 125, 121],
];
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
  // ТРИ СЛОЯ ФОРМЫ (реалистичнее, чем «огранка + трещины»):
  //   big  — крупные пятна породы (неоднородность состава),
  //   fine — средняя зернистость,
  //   strata — горизонтальные прослойки (шум, растянутый по X: x медленно,
  //            y быстро; y*4 сохраняет тороидальность — 4 целых периода).
  const big = normGrid(fbmGrid(0x5101, 3, 0.55));
  const fine = normGrid(fbmGrid(0x7A3C, 4, 0.62));
  const strataN = makeNoise(0x2B4E, 2);
  const grain = mulberry32(0x9A11);

  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const b = big[y * T + x];
      const f = fine[y * T + x];
      const s = strataN(x, y * 4);
      const g = grain() - 0.5; // мелкая крупа: ±0.035 тона
      const t = 0.06 + b * 0.42 + f * 0.28 + (s - 0.5) * 0.24 + g * 0.07;
      ctx.set(x, y, ramp(P_STONE, Math.max(0, Math.min(1, t))), 0.34 + b * 0.20 + f * 0.14 + (s - 0.5) * 0.18);
    }
  }

  // Трещины: 2 ломаные линии — тёмный провал + светлый скол с одной стороны.
  for (let c = 0; c < 2; c++) {
    let x = Math.floor(rnd() * T);
    let y = Math.floor(rnd() * T);
    const len = 7 + Math.floor(rnd() * 8);
    for (let i = 0; i < len; i++) {
      const yy = ((y % T) + T) % T;
      const xx = ((x % T) + T) % T;
      ctx.set(xx, yy, ramp(P_STONE, 0.0), 0.10);
      ctx.set(xx, (yy + 1) % T, ramp(P_STONE, 0.28), 0.22); // светлый скол снизу
      x += rnd() < 0.5 ? (rnd() < 0.5 ? 1 : -1) : 0;
      y += rnd() < 0.72 ? 1 : 0;
    }
  }

  // Крупинки: редкие светлые/тёмные минеральные точки (1 px) — «камень»,
  // а не гладкая заливка. Много не нужно: на дистанции они дают зерно.
  for (let i = 0; i < 26; i++) {
    const x = Math.floor(rnd() * T);
    const y = Math.floor(rnd() * T);
    const light = rnd() < 0.45;
    ctx.set(x, y, ramp(P_STONE, light ? 0.94 : 0.04), light ? 0.64 : 0.28);
  }
  return ctx.out();
}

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

/** ГЛИНА: плотный тёплый грунт с редкими светлыми минеральными штрихами. */
function clay(): TileArt {
  const c = new Ctx(0.45);
  const n = makeNoise(0xC1A7, 6);
  const palette: Ramp = [[112, 68, 54], [137, 86, 67], [160, 108, 83], [181, 132, 104], [201, 157, 128]];
  const rnd = mulberry32(0xC1A7);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const v = n(x, y);
    c.set(x, y, ramp(palette, 0.18 + v * 0.68), 0.36 + v * 0.22);
  }
  for (let i = 0; i < 15; i++) {
    const x = Math.floor(rnd() * T), y = Math.floor(rnd() * T);
    c.set(x, y, palette[i % 3], 0.25);
    if (i % 3 === 0) c.set(x + 1, y, palette[3], 0.5);
  }
  return c.out();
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

  // ТЕЛО КОРЫ — по мотивам Texture Forge Pro:
  //   fBm с вытянутостью по X (волокна идут вдоль ствола) + рамповый дизер.
  // Старый вариант был один масштаб шума + синусовая «гребёнка» grain, из-за
  // чего на дистанции тайл читался как полосатая заливка. Теперь 4 октавы
  // дают и крупные пятна, и зерно, а дизер разбивает границы ступеней.
  const fiber = normGrid(fbmGrid(0x51A1, 4, 0.55, 3.2));
  const blotch = normGrid(fbmGrid(0x77C3, 2, 0.5, 1));
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const i = y * T + x;
      // 0.74 волокна + 0.26 крупные пятна: ствол не однородный по высоте
      const v = fiber[i] * 0.74 + blotch[i] * 0.26;
      ctx.set(x, y, rampDithered(P_LOG, 0.26 + v * 0.62, x, y), 0.55 + v * 0.4);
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
        // провал: самая тёмная ступень, высота почти нулевая — это яма, не линия
        ctx.set(xx, y, rampDithered(P_LOG, 0.03, xx, y, 0.5), 0.06 + w * 0.05);
      }
      // валик: на 2 ступени светлее тела. Дизер по краю не даёт «шва»
      const rx = ((gx + (wide ? 2 : 1)) % T + T) % T;
      ctx.set(rx, y, rampDithered(P_LOG, 0.86, rx, y, 0.7), 0.82);
      // второй валик-«губа» с другой стороны борозды — борозда читается объёмной
      const lx = ((gx - 1) % T + T) % T;
      ctx.set(lx, y, rampDithered(P_LOG, 0.68, lx, y, 0.7), 0.74);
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
  // ИСКАЖЕНИЕ КОЛЕЦ. Ровные концентрические окружности читались как мишень:
  // в настоящем спиле годовые кольца неровные (сердцевина смещена, кольца
  // «плывут»). В Forge Pro это делается fBm-варпом вокруг центра — берём тот
  // же приём: смещение по радиусу от шума ±1.2 px.
  const warp = normGrid(fbmGrid(0x7092, 3, 0.55, 1));
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const i = y * T + x;
      const dx = x - cx;
      const dy = y - cy;
      // эллипс: спил не идеально круглый — ствол овальный
      const d = Math.sqrt(dx * dx * 1.06 + dy * dy * 0.94);
      const w = (warp[i] - 0.5) * 2.4;
      const ring = Math.sin((d + w) * 1.05) * 0.5 + 0.5;
      // дизер: кольца получают мягкую границу, а не «обруч»
      ctx.set(x, y, rampDithered(P_LOGTOP, 0.26 + ring * 0.56, x, y), 0.45 + ring * 0.2);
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
// ТРАВА — ПРИГЛУШЕНА (замечание пользователя: «трава слишком яркая и делает
// всё слишком ярким»). Рампа ×0.78 к прежней: после тинта биома луг остаётся
// сочным, но перестаёт выжигать кадр и «спорить» с цветами и камнем.
const P_LUM_GRASS: Ramp = [
  [50, 54, 46], [66, 70, 60], [84, 88, 76], [102, 106, 92], [120, 126, 108],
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
/**
 * РАМПЫ ЛИСТВЫ ПО ПОРОДАМ — СВЕТЛЕЕ, ЧЕМ БЫЛО.
 * Прежние рампы начинались с [26..34] по каналу — на скриншотах крона уходила
 * в почти чёрную массу, особенно под кронами в тени. Референс: сочная
 * середина зелени + светлые кончики.
 */
/**
 * РАМПЫ ЛИСТВЫ: СВЕТЛОТА, А НЕ ЦВЕТ.
 *
 * Цвет листвы в игре даёт ТИНТ БИОМА (uBiomeTint, isTintable у листвы). Если
 * тайл уже зелёный, цвет умножается на цвет и получается кислотная заливка —
 * именно это было на первых скриншотах. Поэтому рампа почти серая, с очень
 * небольшим тёплым сдвигом в светах, а породы различаются ЯРКОСТЬЮ и
 * контрастом, а не оттенком.
 */
const LEAF_RAMPS: Record<string, Ramp> = {
  // Дуб: плотная середина
  leaves_oak: [[92, 94, 82], [120, 124, 104], [150, 155, 126], [178, 182, 148], [204, 208, 176]],
  // Клён: чуть светлее
  leaves_maple: [[98, 100, 88], [128, 132, 112], [158, 163, 134], [186, 190, 156], [212, 216, 184]],
  // Ясень: светлый, ровный
  leaves_ash: [[104, 106, 92], [136, 140, 118], [166, 171, 140], [194, 198, 164], [220, 223, 192]],
  // Берёза: самый светлый
  leaves_birch: [[112, 112, 96], [146, 148, 124], [176, 180, 148], [204, 207, 172], [230, 232, 200]],
  // Липа: плотная, средняя
  leaves_linden: [[88, 92, 80], [116, 122, 102], [146, 152, 124], [174, 180, 146], [200, 206, 174]],
  // Сосна: темнее и контрастнее (хвоя)
  leaves_pine: [[72, 78, 68], [98, 106, 88], [124, 134, 108], [152, 162, 130], [180, 190, 156]],
  leaves_spruce: [[52, 61, 53], [76, 89, 73], [103, 119, 91], [131, 148, 112], [158, 173, 132]],
  leaves_cedar: [[39, 48, 43], [59, 73, 62], [82, 101, 79], [108, 128, 95], [134, 154, 114]],
  leaves_fir: [[48, 55, 51], [69, 80, 72], [93, 108, 93], [119, 137, 113], [145, 163, 134]],
  leaves_larch: [[87, 91, 61], [113, 123, 77], [141, 154, 96], [170, 181, 119], [198, 205, 145]],
  leaves_baobab: [[76, 90, 56], [101, 120, 69], [129, 146, 84], [158, 172, 106], [187, 197, 136]],
  leaves_magnolia: [[73, 88, 64], [98, 116, 78], [126, 146, 95], [155, 174, 117], [188, 202, 146]],
  leaves_sequoia: [[46, 62, 54], [66, 88, 70], [88, 114, 85], [112, 138, 101], [140, 162, 124]],
  leaves_rainbow: [[72, 79, 77], [99, 107, 103], [129, 137, 132], [160, 168, 162], [194, 201, 193]],
  palm_fronds: [[61, 90, 47], [82, 120, 55], [108, 148, 62], [136, 172, 77], [166, 193, 105]],
};

/**
 * ТЕКСТУРА ЛИСТВЫ — КАК В MINECRAFT.
 *
 * Принцип ровно тот, о котором просил пользователь: тайл это СЕТКА ПИКСЕЛЕЙ,
 * каждый из которых либо зелёный, либо ПРОЗРАЧНЫЙ, и они разбросаны случайно
 * в примерно одинаковой пропорции по всей площади. Никаких нарисованных
 * «листьев-эллипсов» и жилок: в блочной игре на дистанции они всё равно
 * превращаются в грязь, а равномерный паттерн, наоборот, читается как масса
 * листвы и даёт правильный просвет.
 *
 * Почему НЕ 50/50: при половине прозрачных пикселей крона превращается в
 * решето и сквозь дерево видно небо (это уже проверялось в Б-4). Рабочая
 * пропорция — около четверти прозрачных, с лёгкой кластеризацией, чтобы
 * просветы не выглядели как равномерный телевизионный шум.
 *
 * Оттенок пикселя берётся из рампы породы по хешу, поэтому тайл не «плоский»:
 * без этого листва выглядит заливкой одним цветом.
 */
interface LeafPattern {
  /** Доля прозрачных пикселей (0..1) */
  holes: number;
  /** Размер кластера просвета в пикселях (1 — одиночные, 2 — пары) */
  cluster: number;
  /** Разброс оттенка по рампе */
  shadeSpread: number;
}

const LEAF_PATTERN: Record<string, LeafPattern> = {
  leaves_oak: { holes: 0.22, cluster: 2, shadeSpread: 1.0 },
  leaves_maple: { holes: 0.24, cluster: 2, shadeSpread: 1.0 },
  leaves_ash: { holes: 0.26, cluster: 1, shadeSpread: 1.0 },
  leaves_birch: { holes: 0.3, cluster: 1, shadeSpread: 1.0 },
  leaves_linden: { holes: 0.18, cluster: 2, shadeSpread: 0.9 },
  leaves_pine: { holes: 0.2, cluster: 3, shadeSpread: 0.8 },
  leaves_spruce: { holes: 0.16, cluster: 3, shadeSpread: 0.8 },
  leaves_cedar: { holes: 0.12, cluster: 3, shadeSpread: 0.7 },
  leaves_fir: { holes: 0.14, cluster: 3, shadeSpread: 0.8 },
  leaves_larch: { holes: 0.24, cluster: 2, shadeSpread: 0.9 },
  leaves_baobab: { holes: 0.34, cluster: 2, shadeSpread: 1.0 },
  leaves_magnolia: { holes: 0.22, cluster: 2, shadeSpread: 0.95 },
  leaves_sequoia: { holes: 0.13, cluster: 3, shadeSpread: 0.82 },
  leaves_rainbow: { holes: 0.20, cluster: 2, shadeSpread: 0.9 },
  palm_fronds: { holes: 0.2, cluster: 2, shadeSpread: 1.0 },
};

function leavesPattern(tile: string, seed: number): TileArt {
  const R = LEAF_RAMPS[tile] ?? LEAF_RAMPS.leaves_oak;
  const pat = LEAF_PATTERN[tile] ?? LEAF_PATTERN.leaves_oak;
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(seed);

  // 1. Заливка: СВЕТЛОТА по рампе плюс ПЯТНА, а не отдельный градиент.
  // Градиент «сверху светлее» выглядел как диагональные полосы; вместо него —
  // два масштаба пятен: крупные (2–4 px) и мелкая крупа. Так тайл читается
  // массой листвы и после сжатия мипами не превращается в шум.
  const n1 = makeNoise(seed ^ 0x5A, 4);
  const n2 = makeNoise(seed ^ 0xA5, 7);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const v = n1(x, y) * 0.6 + n2(x, y) * 0.4;
      const t = Math.max(0, Math.min(1, 0.18 + v * 0.72 * pat.shadeSpread + (rnd() - 0.5) * 0.18));
      ctx.set(x, y, ramp(R, t), 0.55);
    }
  }

  // 2. ПРОЗРАЧНЫЕ ПИКСЕЛИ — равномерно случайно по всей площади.
  // Кластерность: иногда гасим соседа, чтобы просвет был 1–2 px, а не точка.
  const total = T * T;
  const want = Math.round(total * pat.holes);
  let done = 0;
  let guard = 0;
  while (done < want && guard++ < total * 4) {
    const x = Math.floor(rnd() * T);
    const y = Math.floor(rnd() * T);
    const o = (y * T + x) * 4;
    if (ctx.rgba[o + 3] === 0) continue;
    ctx.rgba[o + 3] = 0;
    ctx.height[y * T + x] = 0.08;
    done++;
    if (pat.cluster > 1 && rnd() < 0.45) {
      const nx = (x + (rnd() < 0.5 ? 1 : -1) + T) % T;
      const ny = (y + (rnd() < 0.5 ? 1 : -1) + T) % T;
      const o2 = (ny * T + nx) * 4;
      if (ctx.rgba[o2 + 3] !== 0) {
        ctx.rgba[o2 + 3] = 0;
        ctx.height[ny * T + nx] = 0.08;
        done++;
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
const P_PINE: Ramp = [[34, 24, 19], [52, 37, 27], [73, 51, 37], [94, 67, 49], [116, 84, 62]];

/** Дуб: глубокие вертикальные борозды, грубая кора. */
function barkOak(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x0A17);
  // fBm, вытянутый по вертикали, + дизер: дуб — глубокая грубая кора
  const fiber = normGrid(fbmGrid(0x1A2B, 4, 0.58, 2.6));
  const blotch = normGrid(fbmGrid(0x1A2C, 2, 0.5, 1));
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const i = y * T + x;
      const v = fiber[i] * 0.72 + blotch[i] * 0.28;
      ctx.set(x, y, rampDithered(P_OAK, 0.28 + v * 0.6, x, y), 0.45 + v * 0.4);
    }
  }
  // борозды: ломаные вертикальные линии, каждая 2px — дуб любит глубокие щели
  for (let i = 0; i < 6; i++) {
    let x = Math.floor(rnd() * T);
    for (let y = 0; y < T; y++) {
      ctx.set(x, y, rampDithered(P_OAK, 0.02, x, y, 0.4), 0.1);
      ctx.set((x + 1) % T, y, rampDithered(P_OAK, 0.12, x, y, 0.4), 0.18);
      if (rnd() > 0.7) x = (x + (rnd() > 0.5 ? 1 : -1) + T) % T;
    }
  }
  // чешуйки: светлые бугорки между бороздами (объём коры)
  for (let i = 0; i < 16; i++) {
    const x = Math.floor(rnd() * T);
    const y = Math.floor(rnd() * T);
    ctx.set(x, y, ramp(P_OAK, 0.94), 0.88);
    if (rnd() < 0.5) ctx.set((x + 1) % T, y, ramp(P_OAK, 0.8), 0.8);
  }
  return ctx.out();
}

/** Клён: гладкая кора, редкие тонкие штрихи — почти «кожа». */
function barkMaple(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x0B28);
  // Клён — гладкая «кожа»: МАЛО контраста, крупные мягкие пятна, почти без зерна
  const soft = normGrid(fbmGrid(0x2B3C, 3, 0.45, 1.6));
  const fine = normGrid(fbmGrid(0x2B3D, 2, 0.5, 1));
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const i = y * T + x;
      const v = soft[i] * 0.82 + fine[i] * 0.18;
      ctx.set(x, y, rampDithered(P_MAPLE, 0.42 + v * 0.44, x, y, 0.7), 0.52 + v * 0.22);
    }
  }
  // редкие тонкие вертикальные штрихи — чечевички коры
  for (let i = 0; i < 14; i++) {
    const x = Math.floor(rnd() * T);
    const y = Math.floor(rnd() * T);
    const len = 2 + Math.floor(rnd() * 4);
    for (let k = 0; k < len; k++) ctx.set(x, (y + k) % T, rampDithered(P_MAPLE, 0.18, x, y, 0.6), 0.38);
  }
  return ctx.out();
}

/** Ясень: ровные продольные волокна, светлая кора. */
function barkAsh(): TileArt {
  const ctx = new Ctx(0.5);
  // Ясень — ровные продольные волокна: сильная вытянутость по X (4.5) и
  // высокая октавность даёт тонкие прямые линии, а не пятна.
  const fiber = normGrid(fbmGrid(0x3C4D, 5, 0.52, 4.5));
  const band = normGrid(fbmGrid(0x3C4E, 2, 0.4, 1));
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const i = y * T + x;
      const v = fiber[i] * 0.8 + band[i] * 0.2;
      ctx.set(x, y, rampDithered(P_ASH, 0.4 + v * 0.5, x, y), 0.55 + v * 0.2);
    }
  }
  // редкие тонкие тёмные волокна
  const rnd = mulberry32(0x3C4F);
  for (let i = 0; i < 8; i++) {
    const x = Math.floor(rnd() * T);
    const y0 = Math.floor(rnd() * T);
    const len = 6 + Math.floor(rnd() * 10);
    for (let k = 0; k < len; k++) {
      const y = (y0 + k) % T;
      ctx.set(x, y, rampDithered(P_ASH, 0.14, x, y, 0.5), 0.3);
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
  // Липа — мелкая сетчатая кора: мелкие октавы (5) и слабая вытянутость (1.8),
  // плюс мягкие горизонтальные перетяжки из fBm, а не из синуса (синус давал
  // регулярные полосы «пилы»).
  const fine = normGrid(fbmGrid(0x5E6F, 5, 0.55, 1.8));
  const bands = normGrid(fbmGrid(0x5E70, 2, 0.45, 0.35));
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const i = y * T + x;
      const v = fine[i] * 0.74 + bands[i] * 0.26;
      ctx.set(x, y, rampDithered(P_LINDEN, 0.34 + v * 0.5, x, y), 0.5 + v * 0.28);
    }
  }
  return ctx.out();
}

/** Сосна: пластины коры с тёмными разломами, тёплая красноватая. */
function barkPine(): TileArt {
  const ctx = new Ctx(0.5);
  const rnd = mulberry32(0x0D4A);
  // Сосна — ПЛАСТИНЫ коры: крупный fBm превращаем в «чешую» через |v-0.5|*2
  // (тот же приём, что plate в старом коде, но с 4 октавами и дизером, поэтому
  // пластины получают объём и не сливаются в кашу).
  const big = normGrid(fbmGrid(0x6F70, 3, 0.55, 1.4));
  const small = normGrid(fbmGrid(0x6F71, 4, 0.5, 3.0));
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const i = y * T + x;
      const plate = Math.abs(big[i] - 0.5) * 2;
      const v = plate * 0.74 + small[i] * 0.26;
      ctx.set(x, y, rampDithered(P_PINE, 0.14 + v * 0.78, x, y), 0.28 + v * 0.66);
    }
  }
  // разломы между пластинами: тёмные, изломанные
  for (let i = 0; i < 7; i++) {
    let x = Math.floor(rnd() * T);
    let y = Math.floor(rnd() * T);
    for (let k = 0; k < 10; k++) {
      ctx.set(x, y, rampDithered(P_PINE, 0.0, x, y, 0.3), 0.06);
      if (rnd() > 0.5) x = (x + 1) % T; else y = (y + 1) % T;
    }
  }
  // смоляные потёки: редкие светлые вертикальные струйки
  for (let i = 0; i < 3; i++) {
    const x = Math.floor(rnd() * T);
    const y0 = Math.floor(rnd() * T);
    for (let k = 0; k < 6 + Math.floor(rnd() * 8); k++) {
      const y = (y0 + k) % T;
      ctx.set(x, y, ramp(P_PINE, 0.98), 0.9);
    }
  }
  return ctx.out();
}


/**
 * Палитры руд: вкрапления — от тёмного ядра к светлому блику.
 * Последняя ступень — БЛИК (её получает одна точка у угла вкрапления):
 * у угля он холодный синеватый, у железа — тёплый почти белый.
 */
const P_COAL: Ramp = [
  [12, 12, 16], [22, 22, 28], [34, 34, 42], [52, 52, 62], [80, 82, 96], [136, 144, 168],
];
const P_IRON: Ramp = [
  [100, 58, 40], [130, 78, 50], [164, 102, 60], [198, 132, 74], [226, 168, 100], [250, 214, 156],
];
const P_COPPER: Ramp = [[72, 40, 32], [116, 58, 35], [174, 86, 42], [208, 120, 58], [238, 164, 92], [255, 218, 148]];
const P_TIN: Ramp = [[70, 76, 78], [106, 116, 118], [144, 156, 157], [184, 194, 192], [220, 226, 218], [250, 250, 236]];
const P_GOLD: Ramp = [[94, 64, 18], [142, 100, 24], [192, 142, 34], [226, 184, 55], [246, 218, 104], [255, 244, 178]];
const P_NITER: Ramp = [[74, 64, 42], [122, 108, 66], [174, 157, 102], [207, 194, 142], [232, 222, 180], [250, 246, 220]];
const P_SULFUR: Ramp = [[86, 68, 18], [144, 112, 22], [198, 160, 34], [230, 198, 58], [248, 224, 104], [255, 246, 170]];
const P_REDSTONE: Ramp = [[54, 14, 18], [104, 20, 23], [164, 28, 28], [205, 42, 34], [238, 78, 52], [255, 150, 96]];
const P_LAPIS: Ramp = [[18, 34, 82], [24, 55, 126], [32, 82, 175], [48, 112, 210], [92, 156, 238], [178, 218, 255]];
const P_DIAMOND: Ramp = [[22, 70, 74], [30, 116, 122], [48, 166, 168], [82, 204, 196], [142, 232, 220], [220, 255, 248]];
const P_EMERALD: Ramp = [[14, 62, 36], [18, 108, 52], [28, 158, 66], [58, 202, 88], [116, 236, 132], [204, 255, 210]];
const P_TORCH: Ramp = [[58, 34, 16], [92, 56, 24], [134, 86, 38], [190, 132, 58]];
const P_FLAME: Ramp = [[214, 96, 24], [246, 158, 44], [255, 214, 108], [255, 246, 196]];

/**
 * РУДА: каменная основа + ПРЯМОУГОЛЬНЫЕ вкрапления по всей поверхности.
 *
 * Прежняя версия рисовала круглые «гнёзда» — на скриншоте руда читалась как
 * «камень в кружочках». Теперь вкрапления ПРЯМОУГОЛЬНЫЕ/квадратные (2–4 px),
 * разбросаны по всей площади сеткой со сдвигом (ровно, но без линейки) и
 * имеют:
 *   • светлую верхне-левую кромку и тёмную нижне-правую — объём,
 *   • ОДИН блик-пиксель у угла (самая светлая ступень палитры),
 *   • низкую шероховатость (rough) → в шейдере мира срабатывает GGX-блик,
 *     вкрапление реально «поблёскивает» на солнце.
 */
interface OreStyle {
  /** Ячеек сетки по стороне тайла (4 → до 16 вкраплений) */
  cells: number;
  /** Доля ячеек с вкраплением */
  density: number;
  /** Базовая шероховатость вкрапления (меньше — сильнее блеск) */
  gloss: number;
}

function oreTile(seed: number, palette: Ramp, style: OreStyle): TileArt {
  const src = stone();
  const ctx = new Ctx(0.5);
  ctx.rgba.set(src.rgba);
  ctx.height.set(src.height);
  // Камень вокруг вкраплений: шероховатость как у ROUGHNESS.stone (0.92 ± 0.06)
  const rough = new Float32Array(T * T);
  for (let i = 0; i < T * T; i++) rough[i] = Math.max(0, Math.min(1, 0.92 + (src.height[i] - 0.5) * 0.12));

  const rnd = mulberry32(seed);
  const cw = T / style.cells;
  for (let gy = 0; gy < style.cells; gy++) {
    for (let gx = 0; gx < style.cells; gx++) {
      if (rnd() > style.density) continue;
      // ШАХМАТНЫЙ СДВИГ СТРОК + разброс: чистая сетка на глаз читалась как
      // «обои в клеточку». Сдвиг половины ячейки в нечётных рядах и ±0.35
      // внутри ячейки убирают линейку, но вкрапления остаются по всей
      // поверхности и не сливаются в кляксы.
      const rowShift = (gy & 1) * 0.5;
      const cx = (gx + 0.5 + rowShift) * cw + (rnd() - 0.5) * cw * 0.7;
      const cy = (gy + 0.5) * cw + (rnd() - 0.5) * cw * 0.55;
      const w = 2 + Math.floor(rnd() * 2 + (rnd() < 0.35 ? 1 : 0)); // 2..4
      const h = 2 + Math.floor(rnd() * 2 + (rnd() < 0.35 ? 1 : 0));
      const tone = 0.46 + rnd() * 0.42;
      const x0 = Math.round(cx - w / 2);
      const y0 = Math.round(cy - h / 2);
      const gloss = style.gloss * (0.8 + rnd() * 0.35);
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
          const x = (((x0 + dx) % T) + T) % T;
          const y = (((y0 + dy) % T) + T) % T;
          const tl = dx <= 0 || dy <= 0;   // верхне-левая кромка — светлая
          const br = dx >= w - 1 || dy >= h - 1;
          let t = tone;
          if (tl && !br) t = Math.min(1, tone + 0.34);
          else if (br && !tl) t = Math.max(0.02, tone - 0.52);
          ctx.set(x, y, ramp(palette, t), 0.70 + (tl ? 0.08 : 0));
          rough[y * T + x] = gloss * (br && !tl ? 1.5 : 1.0);
        }
      }
      // БЛИК: у части вкраплений (~55 %) одна самая светлая точка у
      // верхнего левого угла. Низкая шероховатость → яркий GGX-зайчик на
      // солнце; не у всех — иначе руда выглядит «в блёстках».
      if (rnd() < 0.55) {
        const sx = (((x0 + (w > 2 ? 1 : 0)) % T) + T) % T;
        const sy = (((y0 + (h > 2 ? 1 : 0)) % T) + T) % T;
        ctx.set(sx, sy, ramp(palette, 1.0), 0.84);
        rough[sy * T + sx] = 0.08;
      }
    }
  }
  return { ...ctx.out(), rough };
}

const coalOre = () => oreTile(0xC0A1, P_COAL, { cells: 4, density: 0.8, gloss: 0.24 });
const ironOre = () => oreTile(0x1E0B, P_IRON, { cells: 4, density: 0.74, gloss: 0.32 });
const copperOre = () => oreTile(0xC022, P_COPPER, { cells: 4, density: 0.72, gloss: 0.34 });
const tinOre = () => oreTile(0x71A0, P_TIN, { cells: 4, density: 0.72, gloss: 0.38 });
const goldOre = () => oreTile(0x601D, P_GOLD, { cells: 4, density: 0.68, gloss: 0.3 });
const niterOre = () => oreTile(0x017E, P_NITER, { cells: 4, density: 0.64, gloss: 0.3 });
const sulfurOre = () => oreTile(0x5A1F, P_SULFUR, { cells: 4, density: 0.65, gloss: 0.3 });
const redstoneOre = () => oreTile(0xED57, P_REDSTONE, { cells: 4, density: 0.72, gloss: 0.25 });
const lapisOre = () => oreTile(0x1A915, P_LAPIS, { cells: 4, density: 0.72, gloss: 0.28 });
const diamondOre = () => oreTile(0xD1A0, P_DIAMOND, { cells: 4, density: 0.58, gloss: 0.18 });
const emeraldOre = () => oreTile(0xE6E3, P_EMERALD, { cells: 4, density: 0.58, gloss: 0.2 });

/**
 * ФАКЕЛ (Ф5-1): палка + пламя. Рисуется как блок (поставленный факел),
 * а иконка предмета берётся из того же тайла.
 */
function torch(): TileArt {
  const ctx = new Ctx(0.1);
  const rnd = mulberry32(0x70AC);
  // тёмный фон — как «дырка» в породе, факел читается на любом фоне
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) ctx.set(x, y, [22, 20, 26], 0.05);
  // палка по центру
  for (let y = 12; y < T; y++) {
    for (let x = 14; x <= 17; x++) {
      const t = 0.35 + ((y - 12) / (T - 12)) * 0.4 + (rnd() - 0.5) * 0.1;
      ctx.set(x, y, ramp(P_TORCH, t), 0.55);
    }
  }
  // пламя: ромб с растушевкой наружу
  const cx = 15.5;
  const cy = 8;
  for (let y = 0; y < 16; y++) {
    for (let x = 8; x < 24; x++) {
      const dx = Math.abs(x - cx) / 5.5;
      const dy = Math.abs(y - cy) / 7.5;
      const d = dx * dx + dy * dy;
      if (d > 1) continue;
      const t = Math.min(1, 1 - d + 0.25);
      ctx.set(x, y, ramp(P_FLAME, t), 0.9);
    }
  }
  return ctx.out();
}

function clearPlantCanvas(): Ctx {
  const ctx = new Ctx(0.12);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) ctx.set(x, y, [0, 0, 0], 0.08, 0);
  return ctx;
}

function berryPlant(berry: RGB | null): TileArt {
  const c = clearPlantCanvas();
  const stem: RGB = [47, 93, 42], leaf: RGB = [62, 132, 54], leafLight: RGB = [95, 164, 67];
  c.line(16, 30, 16, 13, stem, 0.42);
  c.line(16, 21, 8, 15, stem, 0.35); c.line(16, 19, 24, 13, stem, 0.35);
  c.line(16, 16, 10, 9, stem, 0.40); c.line(16, 16, 22, 8, stem, 0.40);
  c.rect(5, 12, 11, 17, leaf, 0.55); c.rect(6, 12, 9, 14, leafLight, 0.62);
  c.rect(20, 10, 26, 16, leaf, 0.56); c.rect(22, 10, 24, 12, leafLight, 0.64);
  c.rect(8, 6, 13, 11, leaf, 0.62); c.rect(9, 6, 11, 8, leafLight, 0.69);
  c.rect(19, 5, 24, 10, leaf, 0.66); c.rect(20, 5, 22, 7, leafLight, 0.72);
  if (berry) {
    // Ripe state must read as fruit at gameplay scale, not as isolated specks.
    // Each bunch is a small 3-berry pixel cluster with a dark lower-right edge
    // and a bright top-left glint; empty state remains foliage-only above.
    const blue = berry[2] > berry[0] * 1.35;
    const orange = berry[0] > 220 && berry[1] > 100;
    const shadow: RGB = blue ? [28, 48, 112] : orange ? [132, 67, 18] : [104, 24, 34];
    const glint: RGB = blue ? [169, 205, 255] : orange ? [255, 220, 106] : [255, 176, 172];
    const centers = [[12, 18], [19, 16], [15, 10], [23, 13], [9, 8]] as const;
    const dots = [[0, 0], [2, 1], [1, 3]] as const;
    for (const [cx, cy] of centers) {
      for (const [dx, dy] of dots) c.set(cx + dx + 1, cy + dy + 1, shadow, 0.45);
      for (const [dx, dy] of dots) c.rect(cx + dx, cy + dy, cx + dx + 1, cy + dy + 1, berry, 0.82);
      c.set(cx, cy, glint, 0.90);
    }
  }
  return c.out();
}

function flowerPlant(petal: RGB, center: RGB, style: 'round' | 'daisy' | 'cluster' = 'round'): TileArt {
  const c = clearPlantCanvas();
  const green: RGB = [42, 111, 49], light: RGB = [82, 158, 65];
  c.line(16, 31, 16, 11, green, 0.35); c.line(16, 23, 10, 19, green, 0.40); c.line(16, 26, 22, 22, light, 0.43);
  c.rect(9, 18, 12, 20, light, 0.48); c.rect(20, 21, 23, 23, green, 0.42);
  if (style === 'daisy') {
    for (const [x, y] of [[16, 6], [13, 8], [19, 8], [12, 11], [20, 11], [16, 13], [13, 14], [19, 14]]) c.set(x, y, petal, 0.78);
    c.rect(15, 9, 18, 12, center, 0.86);
  } else if (style === 'cluster') {
    for (const [x, y] of [[13, 9], [16, 6], [19, 9], [12, 12], [16, 12], [20, 12]]) c.set(x, y, petal, 0.76);
    c.rect(15, 8, 17, 10, center, 0.84);
  } else {
    c.rect(14, 5, 18, 8, petal, 0.74); c.rect(11, 8, 14, 11, petal, 0.74);
    c.rect(18, 8, 21, 11, petal, 0.74); c.rect(13, 11, 19, 14, petal, 0.78);
    c.rect(15, 8, 17, 10, center, 0.86);
  }
  return c.out();
}

function asianIrisPlant(): TileArt {
  const c = clearPlantCanvas();
  const stem: RGB = [55, 112, 58], leaf: RGB = [69, 145, 74], leafLight: RGB = [116, 184, 91];
  c.line(15, 31, 15, 11, stem, 0.40);
  c.line(14, 30, 6, 13, leaf, 0.43); c.line(15, 30, 10, 6, leafLight, 0.48);
  c.line(16, 30, 23, 8, leaf, 0.45); c.line(16, 30, 27, 17, leafLight, 0.42);
  c.rect(12, 23, 15, 28, [52, 121, 61], 0.38);
  const iris = (cx: number, cy: number, size: number): void => {
    const dark: RGB = [88, 47, 151], violet: RGB = [147, 76, 207], pink: RGB = [218, 119, 223];
    c.rect(cx - 2, cy - 3, cx + 2, cy - 1, violet, 0.77);
    c.rect(cx - size, cy - 1, cx - 2, cy + 2, dark, 0.72);
    c.rect(cx + 2, cy - 1, cx + size, cy + 2, dark, 0.72);
    c.rect(cx - 3, cy + 2, cx + 3, cy + 4, pink, 0.81);
    c.rect(cx - 1, cy, cx + 1, cy + 3, [247, 211, 123], 0.90);
    c.set(cx - 1, cy + 1, [255, 238, 175], 0.94);
  };
  iris(10, 12, 5); iris(21, 8, 5);
  c.line(15, 20, 10, 15, [80, 144, 67], 0.48);
  c.line(15, 17, 21, 12, [80, 144, 67], 0.46);
  return c.out();
}

function asianFernPlant(): TileArt {
  const c = clearPlantCanvas();
  const stem: RGB = [52, 111, 57], dark: RGB = [51, 125, 65], mid: RGB = [75, 160, 78], light: RGB = [131, 194, 101];
  const fronds = [
    { x: 5, y: 8, bend: -8 }, { x: 9, y: 5, bend: -5 }, { x: 14, y: 4, bend: -2 },
    { x: 19, y: 5, bend: 3 }, { x: 24, y: 9, bend: 7 }, { x: 27, y: 14, bend: 9 },
  ];
  for (const [index, frond] of fronds.entries()) {
    const sx = 15 + Math.round(frond.bend * 0.35);
    c.line(15, 31, sx, frond.y + 7, stem, 0.40);
    c.line(sx, frond.y + 7, frond.x, frond.y, mid, 0.55);
    for (let k = 1; k <= 5; k++) {
      const t = k / 6, x = Math.round(sx + (frond.x - sx) * t), y = Math.round(frond.y + 7 - t * 7);
      const span = Math.max(1, Math.round((1 - t) * 4));
      c.line(x, y, x - span, y - 2, index % 2 ? mid : dark, 0.47);
      c.line(x, y + 1, x + span, y - 1, light, 0.53);
      c.set(x - span, y - 2, light, 0.58); c.set(x + span, y - 1, mid, 0.50);
    }
  }
  c.rect(12, 27, 18, 31, [57, 94, 48], 0.34);
  return c.out();
}

function rainbowBloomPlant(): TileArt {
  const c = clearPlantCanvas();
  c.line(14, 31, 14, 14, [53, 116, 70], 0.42);
  c.line(14, 26, 7, 18, [70, 160, 94], 0.50);
  c.line(14, 23, 21, 17, [63, 144, 109], 0.48);
  c.rect(8, 17, 11, 20, [99, 193, 113], 0.57);
  c.rect(18, 17, 22, 20, [86, 173, 135], 0.55);
  const palettes: ReadonlyArray<RGB> = [[255, 76, 177], [183, 90, 255], [64, 219, 255], [91, 255, 176], [255, 218, 74], [255, 119, 82]];
  const star = (cx: number, cy: number, scale: number): void => {
    for (let p = 0; p < 6; p++) {
      const color = palettes[p];
      const a = p * Math.PI / 3;
      const px = Math.round(cx + Math.cos(a) * scale), py = Math.round(cy + Math.sin(a) * scale);
      c.line(cx, cy, px, py, color, 0.78);
      c.rect(px - 1, py - 1, px + 1, py + 1, color, 0.85);
    }
    c.rect(cx - 2, cy - 2, cx + 2, cy + 2, [255, 248, 184], 0.98);
    c.set(cx, cy, [255, 255, 228], 1.0);
  };
  star(14, 10, 5); star(23, 15, 3);
  c.set(7, 10, [210, 255, 250], 0.95); c.set(26, 6, [255, 212, 246], 0.92);
  return c.out();
}

function prismGrassPlant(): TileArt {
  const c = clearPlantCanvas();
  const colors: ReadonlyArray<RGB> = [[65, 239, 221], [130, 255, 112], [255, 226, 82], [255, 100, 203], [146, 111, 255]];
  const bases = [31, 31, 31, 31, 31, 31, 31];
  const tips = [5, 11, 15, 3, 9, 17, 7];
  for (let i = 0; i < tips.length; i++) {
    const x = 4 + i * 4;
    const color = colors[i % colors.length];
    const midX = x + (i % 2 ? 2 : -1), midY = Math.floor((bases[i] + tips[i]) * 0.56);
    c.line(16, 31, midX, midY, [61, 164, 129], 0.42);
    c.line(midX, midY, x, tips[i], color, 0.78);
    c.line(x + 1, tips[i] + 2, 16, 31, color, 0.72);
    c.rect(midX - 1, midY - 1, midX + 1, midY + 1, color, 0.76);
  }
  c.rect(11, 28, 20, 31, [59, 112, 77], 0.38);
  return c.out();
}

function mushroomPlant(cap: RGB, pale: boolean): TileArt {
  const c = clearPlantCanvas();
  const stem: RGB = pale ? [232, 220, 180] : [222, 211, 175];
  c.rect(13, 17, 19, 29, stem, 0.36); c.rect(12, 25, 20, 29, [184, 166, 128], 0.30);
  c.rect(7, 12, 24, 17, cap, 0.72); c.rect(10, 8, 21, 13, cap, 0.79); c.rect(13, 6, 18, 10, cap, 0.83);
  c.line(8, 16, 23, 16, [72, 47, 34], 0.48);
  if (!pale) {
    c.rect(11, 10, 13, 12, [250, 243, 218], 0.92); c.set(19, 13, [248, 241, 218], 0.90);
  } else {
    c.set(10, 12, [122, 83, 49], 0.55); c.set(21, 11, [122, 83, 49], 0.55); c.set(16, 8, [122, 83, 49], 0.58);
  }
  return c.out();
}

function grassPlant(): TileArt {
  const c = clearPlantCanvas();
  const dark: RGB = [38, 102, 41], green: RGB = [67, 145, 52], light: RGB = [117, 177, 63];
  c.line(16, 31, 13, 8, dark, 0.36); c.line(16, 31, 20, 5, green, 0.43);
  c.line(16, 31, 7, 13, green, 0.38); c.line(16, 31, 26, 12, dark, 0.38);
  c.line(16, 31, 10, 4, light, 0.48); c.line(16, 31, 23, 7, light, 0.48);
  return c.out();
}

function reedPlant(): TileArt {
  const c = clearPlantCanvas();
  const stem: RGB = [54, 118, 49], bright: RGB = [92, 158, 62];
  for (const x of [10, 15, 21]) {
    c.line(x, 31, x, x === 15 ? 3 : 7, stem, 0.45);
    c.line(x, 19, x - 5, 13, bright, 0.50);
    c.line(x, 24, x + 5, 17, bright, 0.48);
    c.rect(x - 1, x === 15 ? 3 : 7, x + 1, x === 15 ? 5 : 9, [158, 132, 67], 0.60);
  }
  return c.out();
}

function workbenchTop(): TileArt {
  const c = new Ctx(0.56);
  const dark: RGB = [91, 52, 31], wood: RGB = [145, 91, 48], light: RGB = [190, 132, 68];
  c.rect(0, 0, 31, 31, wood, 0.55);
  c.rect(1, 1, 30, 4, light, 0.62); c.rect(1, 27, 30, 30, dark, 0.40);
  c.rect(4, 7, 13, 14, [111, 67, 39], 0.48); c.rect(18, 7, 27, 14, [111, 67, 39], 0.48);
  c.rect(4, 18, 13, 25, [111, 67, 39], 0.48); c.rect(18, 18, 27, 25, [111, 67, 39], 0.48);
  c.line(15, 6, 15, 26, dark, 0.42); c.line(3, 16, 28, 16, dark, 0.42);
  c.line(5, 8, 12, 8, light, 0.62); c.line(19, 19, 26, 19, light, 0.62);
  return c.out();
}
function workbenchSide(): TileArt {
  const c = new Ctx(0.5);
  const wood: RGB = [131, 78, 40], dark: RGB = [82, 48, 30], light: RGB = [176, 116, 57];
  c.rect(0, 0, 31, 31, wood, 0.52); c.rect(0, 3, 31, 6, light, 0.60); c.rect(0, 24, 31, 28, dark, 0.42);
  c.rect(4, 7, 7, 23, dark, 0.43); c.rect(24, 7, 27, 23, dark, 0.43);
  c.line(11, 10, 20, 10, light, 0.58); c.line(11, 17, 20, 17, dark, 0.45);
  return c.out();
}
function furnaceTile(): TileArt {
  const c = new Ctx(0.52);
  const stone: RGB = [112, 116, 119], light: RGB = [157, 160, 158], dark: RGB = [70, 74, 78];
  c.rect(0, 0, 31, 31, stone, 0.52);
  c.rect(0, 0, 31, 3, light, 0.62); c.rect(0, 28, 31, 31, dark, 0.40);
  c.rect(3, 6, 28, 23, dark, 0.34); c.rect(6, 8, 25, 21, [25, 25, 27], 0.20);
  c.rect(7, 19, 24, 21, [221, 105, 34], 0.40); c.rect(12, 15, 19, 20, [248, 183, 61], 0.58);
  c.rect(14, 11, 17, 15, [239, 73, 35], 0.55);
  c.line(2, 5, 6, 2, light, 0.68); c.line(25, 2, 29, 5, light, 0.68);
  return c.out();
}

function barkBiome(base: RGB, light: RGB, seed: number, ringed = false): TileArt {
  const c = new Ctx(0.5), rnd = mulberry32(seed), n = fbmGrid(seed, 4, 0.52, 1.8);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const grain = n[y * T + x];
    const rib = Math.sin(x * 1.15 + Math.sin(x * 0.31 + seed) * 1.6) * 0.12;
    const v = Math.max(0, Math.min(1, 0.48 + grain * 0.43 + rib + (ringed ? Math.sin(y * 0.95) * 0.10 : 0)));
    const col: RGB = [0,1,2].map((k) => Math.round(base[k] * (1-v) + light[k] * v)) as unknown as RGB;
    c.set(x, y, col, 0.28 + v * 0.48);
  }
  for (let i = 0; i < 4; i++) {
    const x = Math.floor(rnd() * T), y = Math.floor(rnd() * T);
    c.set(x, y, base, 0.18); c.set(x + 1, y, base, 0.2); c.set(x, y + 1, light, 0.58);
  }
  return c.out();
}

function snowyLeaf(baseTile: string, seed: number, top = false): TileArt {
  const art = leavesPattern(baseTile, seed);
  const rnd = mulberry32(seed ^ 0x5A09);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const i = y * T + x, o = i * 4;
    if (art.rgba[o + 3] < 128) continue;
    const covered = top ? (rnd() < 0.62 || (y < 7 && rnd() < 0.8)) : (y < 8 && rnd() < 0.74);
    if (!covered) continue;
    const shade = 218 + Math.floor(rnd() * 34);
    art.rgba[o] = shade; art.rgba[o + 1] = Math.min(255, shade + 2); art.rgba[o + 2] = Math.min(255, shade + 5);
    art.height[i] = Math.min(1, art.height[i] + 0.2);
  }
  return art;
}

function snowTile(): TileArt {
  const c = new Ctx(0.72), rnd = mulberry32(0x5A0F);
  const rampSnow: Ramp = [[181,197,207],[210,222,229],[238,244,246],[255,255,250]];
  for (let y=0;y<T;y++) for(let x=0;x<T;x++) {
    const v=0.28+rnd()*0.72; c.set(x,y,ramp(rampSnow,v),0.62+rnd()*0.27);
  }
  return c.out();
}
function snowGrassSide(): TileArt {
  const c = new Ctx(0.45), rnd=mulberry32(0x5A0B);
  const dirtRamp: Ramp=[[91,65,43],[120,86,55],[151,111,70],[178,137,91]];
  for(let y=0;y<T;y++) for(let x=0;x<T;x++) {
    if(y<6 || (y<9 && rnd()<0.42)) c.set(x,y,ramp([[207,220,227],[238,244,246],[255,255,250]],rnd()),0.82);
    else if(y<11 && rnd()<0.55) c.set(x,y,[83,119,71],0.67);
    else c.set(x,y,ramp(dirtRamp,0.2+rnd()*0.8),0.32+rnd()*0.28);
  }
  return c.out();
}
function iceTile(): TileArt {
  const c=new Ctx(0.58), rnd=mulberry32(0x1CE);
  for(let y=0;y<T;y++) for(let x=0;x<T;x++) {
    const v=rnd(); c.set(x,y,v<0.18?[170,205,218]:v<0.72?[195,222,232]:[224,239,244],0.58+v*0.24);
  }
  for(let k=0;k<4;k++){const x=Math.floor(rnd()*T),y=Math.floor(rnd()*T);c.line(x,y,x+4,y-3,[235,248,250],0.8);}
  return c.out();
}
function sandstoneTile(): TileArt {
  const c=new Ctx(0.48), rnd=mulberry32(0x5A4D);
  for(let y=0;y<T;y++) for(let x=0;x<T;x++){
    const band=(Math.floor((y+Math.sin(x*.35)*1.5)/5)%2)===0;
    const d=rnd()*24; c.set(x,y,band?[190-d,151-d*.7,96-d*.3]:[220-d,183-d*.6,126-d*.25],band?0.34:0.52);
  }
  for(let k=0;k<7;k++){const x=Math.floor(rnd()*T),y=Math.floor(rnd()*T);c.set(x,y,[133,103,67],0.22);}
  return c.out();
}
function cactusTile(top=false): TileArt {
  const c=new Ctx(0.48), rnd=mulberry32(top?0xCA71:0xCA72);
  for(let y=0;y<T;y++) for(let x=0;x<T;x++){
    if(top){const d=Math.hypot(x-15.5,y-15.5);c.set(x,y,d<13?[82,139,72]:[51,100,55],d<13?0.65:0.35);}
    else {const stripe=(x%8)<2;c.set(x,y,stripe?[53,111,59]:[82,151,76],stripe?0.34:0.63);if(x%7===3&&y%5===2)c.set(x,y,[224,215,166],0.82);}
  }
  return c.out();
}
function cutoutTwig(kind:'dry'|'dead'|'lichen'|'yucca'|'palm'): TileArt {
  const c=new Ctx(0.45), rnd=mulberry32(0x7100+kind.length);
  for(let i=0;i<T*T;i++) c.rgba[i*4+3]=0;
  const color:RGB=kind==='dry'?[148,119,66]:kind==='dead'?[104,76,48]:kind==='lichen'?[129,145,83]:kind==='yucca'?[105,139,67]:[88,137,53];
  if(kind==='lichen'){
    for(let y=5;y<28;y++)for(let x=4;x<29;x++)if(rnd()<0.48)c.set(x,y,rnd()<0.4?[78,105,61]:color,0.42+rnd()*0.25,255);
  } else if(kind==='yucca'){
    for(let arm=0;arm<9;arm++){const tipX=14+Math.round(Math.cos(arm*Math.PI*2/9)*10),tipY=10+Math.round(Math.sin(arm*Math.PI*2/9)*8);c.line(15,30,tipX,tipY,arm%3===0?[135,160,75]:color,0.68);}
    c.rect(12,27,18,31,[92,86,54],0.28);
  } else if(kind==='palm'){
    for(let arm=0;arm<7;arm++){const a=arm*Math.PI*2/7;let px=16,py=5;for(let t=1;t<=14;t++){px=Math.round(16+Math.cos(a)*t);py=Math.round(7+Math.sin(a)*t*.55);c.set(px,py,color,0.66,255);if(t>3&&t%2===0){c.set(px+1,py+1,[132,160,68],0.62,255);c.set(px-1,py+1,[69,111,43],0.5,255);}}}
  } else {
    for(let b=0;b<6;b++){const x=13+Math.floor(rnd()*7),y=28-Math.floor(rnd()*7);const ex=x+Math.floor(rnd()*15-7),ey=y-Math.floor(rnd()*16);c.line(x,y,ex,ey,color,0.56);c.line(ex,ey,ex+Math.floor(rnd()*7-3),ey-4,[177,145,87],0.7);}
  }
  return c.out();
}

/** Dense, crossed alpha-cut TeaBush sprite; kept separate from decorative FloraLayer. */
function teaBushTile(): TileArt {
  const c = new Ctx(0.42), rnd = mulberry32(0x7EA8);
  for (let i = 0; i < T * T; i++) c.rgba[i * 4 + 3] = 0;
  const stem: RGB = [76, 62, 39];
  c.line(15, 31, 15, 17, stem, 0.30);
  c.line(15, 25, 7, 15, stem, 0.34);
  c.line(15, 23, 24, 13, stem, 0.36);
  c.line(14, 27, 23, 21, stem, 0.34);

  // One connected shrub silhouette, not a handful of tiny isolated leaf dots.
  // About half the tile is solid leaf pixels after small cutout gaps; the wider
  // crossed quads in Mesher make it read as a compact 0.5–1-block bush in game.
  const leaf: RGB[] = [[39, 82, 39], [52, 105, 46], [72, 128, 55], [98, 151, 69], [132, 170, 87]];
  for (let y = 5; y < 31; y++) {
    const ny = (y - 18) / 13;
    const radius = 13 * Math.sqrt(Math.max(0, 1 - ny * ny));
    for (let x = 0; x < T; x++) {
      const nx = (x - 15.5) / 1.0;
      const d = Math.abs(nx);
      if (d > radius || (d > radius - 1.2 && rnd() < 0.24)) continue;
      if (rnd() < 0.075) continue; // small holes, never broad gaps
      const shade = Math.max(0, Math.min(4, Math.floor(rnd() * 5 + (y < 13 ? 0.4 : 0))));
      c.set(x, y, leaf[shade], 0.50 + shade * 0.10, 255);
    }
  }
  // Serrated leaf clusters connect the outer edge without breaking the mass.
  const clusters: Array<[number, number]> = [[7, 17], [11, 10], [18, 9], [24, 16], [10, 23], [20, 23]];
  for (const [cx, cy] of clusters) {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (dx * dx + dy * dy > 5 || rnd() < 0.12) continue;
      const shade = Math.floor(rnd() * 5);
      c.set(cx + dx, cy + dy, leaf[shade], 0.52 + shade * 0.09, 255);
    }
  }
  // Pale tea buds make this compact resource shrub identifiable at gameplay scale.
  for (const [x, y] of [[10, 13], [19, 11], [17, 19], [12, 22]] as const) {
    c.set(x, y, [224, 215, 157], 0.72, 255);
    c.set(x + 1, y, [191, 205, 124], 0.63, 255);
  }
  return c.out();
}

/** Small material icon: paired tea leaves and a pale bud on a clear silhouette. */
function teaLeafIcon(): TileArt {
  const c = new Ctx(0.35), rnd = mulberry32(0x7EA9);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    c.set(x, y, (x + y) % 7 < 3 ? [43, 76, 43] : [53, 89, 48], 0.28);
  }
  const putLeaf = (cx: number, cy: number, angle: number, color: RGB): void => {
    for (let t = -7; t <= 7; t++) {
      const half = Math.max(0, Math.round((7 - Math.abs(t)) * 0.45));
      const x = Math.round(cx + Math.cos(angle) * t);
      const y = Math.round(cy + Math.sin(angle) * t);
      for (let w = -half; w <= half; w++) {
        const px = Math.round(x - Math.sin(angle) * w);
        const py = Math.round(y + Math.cos(angle) * w);
        const k = (py * T + px) * 4;
        if (px < 0 || py < 0 || px >= T || py >= T) continue;
        const variation = Math.round((rnd() - 0.5) * 18);
        c.set(px, py, [Math.max(0, color[0] + variation), Math.max(0, color[1] + variation), Math.max(0, color[2] + variation)], 0.54 + (half - Math.abs(w)) * 0.025, 255);
      }
    }
    c.line(Math.round(cx - Math.cos(angle) * 7), Math.round(cy - Math.sin(angle) * 7), Math.round(cx + Math.cos(angle) * 7), Math.round(cy + Math.sin(angle) * 7), [188, 211, 121], 0.72);
  };
  putLeaf(12, 17, -0.62, [65, 132, 58]);
  putLeaf(21, 14, 2.55, [83, 155, 66]);
  c.line(9, 24, 22, 8, [108, 91, 49], 0.32);
  c.set(22, 7, [233, 219, 157], 0.76, 255);
  return c.out();
}

/** Opaque, high-contrast TNT wrap; no blend/cutout material is introduced. */
function tntTile(): TileArt {
  const c = new Ctx(0.52);
  const dark: RGB = [111, 39, 35], red: RGB = [186, 57, 46], light: RGB = [224, 91, 66];
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const band = y < 5 || y >= 27;
    const stripe = Math.floor((x + (y % 4)) / 5) % 2 === 0;
    c.set(x, y, band ? (stripe ? [230, 209, 164] : [205, 183, 140]) : (stripe ? red : dark), band ? 0.58 : 0.46);
  }
  c.rect(2, 6, 4, 25, dark, 0.34); c.rect(27, 6, 29, 25, dark, 0.34);
  c.rect(6, 7, 8, 24, light, 0.64); c.rect(24, 7, 25, 24, [143, 43, 39], 0.32);
  // A compact pale fuse mark reads as explosive material even at 20 px.
  c.line(14, 11, 18, 11, [246, 227, 180], 0.76);
  c.line(18, 11, 18, 14, [246, 227, 180], 0.76);
  c.set(19, 10, [255, 194, 81], 0.86);
  return c.out();
}

/** Near-black, uneven stone; solid art with deliberately restrained highlights. */
function bedrockTile(): TileArt {
  const c = new Ctx(0.35), rnd = mulberry32(0xBED099);
  const palette: RGB[] = [[29, 31, 35], [42, 44, 49], [56, 57, 61], [72, 70, 69]];
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const n = Math.floor(rnd() * palette.length);
    c.set(x, y, palette[n], 0.22 + n * 0.10);
  }
  for (let i = 0; i < 20; i++) {
    const x = Math.floor(rnd() * T), y = Math.floor(rnd() * T);
    c.set(x, y, [93, 89, 85], 0.72);
    if (rnd() < 0.45) c.set(x + 1, y, [23, 25, 29], 0.10);
  }
  return c.out();
}

/** Opaque shoji-style Sakura screen: pale paper lattice, no alpha blending. */
function sakuraScreenTile(): TileArt {
  const c = new Ctx(0.42);
  c.rect(0, 0, 31, 31, [100, 57, 48], 0.32);
  c.rect(3, 3, 28, 28, [231, 207, 177], 0.48);
  c.rect(5, 5, 26, 26, [240, 225, 203], 0.52);
  for (const x of [4, 13, 14, 23, 27]) c.rect(x, 4, x, 27, x === 13 || x === 14 ? [133, 78, 57] : [173, 120, 82], 0.70);
  for (const y of [4, 13, 14, 23, 27]) c.rect(4, y, 27, y, y === 13 || y === 14 ? [133, 78, 57] : [173, 120, 82], 0.70);
  c.rect(6, 6, 11, 11, [250, 232, 215], 0.58);
  c.rect(16, 16, 21, 21, [249, 219, 207], 0.56);
  return c.out();
}

/** Opaque prismatic decor tile with discrete spectral facets. */
function prismDecorTile(): TileArt {
  const c = new Ctx(0.48), rnd = mulberry32(0xD3C0);
  const spectrum: RGB[] = [[92, 55, 174], [54, 93, 190], [52, 154, 165], [86, 166, 99], [211, 177, 66], [202, 94, 85]];
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const facet = Math.max(0, Math.min(spectrum.length - 1, Math.floor((x + Math.floor(y * 0.22)) / 5)));
    const base = spectrum[facet];
    const shade = rnd() < 0.13 ? -22 : rnd() < 0.14 ? 18 : 0;
    c.set(x, y, [base[0] + shade, base[1] + shade, base[2] + shade], 0.34 + facet * 0.055);
  }
  for (let x = 0; x < T; x += 8) c.line(x, 1, Math.min(31, x + 5), 30, [225, 222, 244], 0.76);
  c.rect(2, 2, 29, 2, [244, 226, 207], 0.82);
  return c.out();
}

/** Pixel-art drink icon tile for GreenTea. */
function greenTeaIcon(): TileArt {
  const c = new Ctx(0.28);
  const bg: RGB = [47, 61, 44];
  c.rect(0, 0, 31, 31, bg, 0.22);
  c.rect(7, 23, 20, 25, [79, 51, 39], 0.32);
  c.rect(9, 10, 21, 22, [219, 211, 184], 0.60);
  c.rect(10, 12, 20, 18, [111, 159, 70], 0.74);
  c.rect(10, 11, 20, 12, [176, 200, 108], 0.84);
  c.rect(8, 9, 14, 10, [246, 233, 197], 0.70);
  c.rect(21, 12, 24, 14, [229, 220, 193], 0.62);
  c.rect(23, 14, 24, 19, [229, 220, 193], 0.62);
  c.rect(21, 19, 24, 21, [229, 220, 193], 0.62);
  c.rect(11, 14, 13, 17, [201, 223, 143], 0.90);
  return c.out();
}

/** Pink Sakura petal material icon, distinct from the existing falling-petal pool. */
function sakuraPetalIcon(): TileArt {
  const c = new Ctx(0.30);
  c.rect(0, 0, 31, 31, [74, 48, 61], 0.22);
  const petals: Array<[number, number, RGB]> = [
    [10, 12, [233, 132, 164]], [16, 10, [248, 177, 194]], [21, 15, [221, 112, 151]],
    [16, 20, [247, 172, 191]], [10, 19, [224, 119, 153]],
  ];
  for (const [cx, cy, color] of petals) {
    c.rect(cx - 2, cy - 1, cx + 2, cy + 1, color, 0.66);
    c.set(cx, cy - 2, [255, 206, 216], 0.82);
  }
  c.rect(14, 13, 18, 17, [255, 223, 135], 0.92);
  c.line(8, 25, 23, 7, [129, 82, 88], 0.30);
  return c.out();
}

/** Colorful pollen crystal icon, deliberately pixel-quantized. */
function prismPollenIcon(): TileArt {
  const c = new Ctx(0.26);
  c.rect(0, 0, 31, 31, [45, 42, 78], 0.20);
  c.line(7, 23, 13, 7, [109, 91, 218], 0.62); c.line(8, 23, 16, 8, [168, 154, 255], 0.84);
  c.line(13, 23, 19, 5, [71, 167, 213], 0.72); c.line(14, 23, 23, 11, [108, 222, 204], 0.88);
  c.line(18, 24, 26, 14, [237, 201, 97], 0.82); c.line(9, 18, 25, 18, [202, 103, 188], 0.62);
  for (const [x, y] of [[6, 8], [25, 7], [5, 18], [26, 24], [20, 27]] as const) c.set(x, y, [250, 236, 168], 0.92);
  return c.out();
}

// Phase 5.4.6 content expansion: distinct block faces, resource icons and foods.
function sakuraFloorTile(): TileArt {
  const c = new Ctx(0.50);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const plank = Math.floor(y / 8), seam = y % 8 === 0 || (x + plank * 5) % 16 === 0;
    c.set(x, y, seam ? [102, 58, 49] : ((x + y) % 11 < 2 ? [225, 160, 158] : [190, 119, 105]), seam ? 0.30 : 0.52);
  }
  for (const [x, y] of [[8, 4], [24, 20]] as const) { c.set(x, y, [255, 219, 222], 0.83); c.set(x + 1, y, [245, 190, 201], 0.70); }
  return c.out();
}
function prismTileArt(): TileArt {
  const c = new Ctx(0.44), rnd = mulberry32(0x71A3);
  const colors: RGB[] = [[75, 57, 155], [55, 120, 191], [53, 167, 159], [114, 184, 90], [227, 178, 65], [203, 88, 119]];
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const cell = ((x >> 3) + (y >> 3)) % colors.length, col = colors[cell];
    const shade = rnd() < 0.12 ? 20 : rnd() < 0.12 ? -18 : 0;
    c.set(x, y, [col[0] + shade, col[1] + shade, col[2] + shade], 0.38 + cell * 0.07);
  }
  for (let p = 0; p <= 32; p += 8) { c.line(p, 0, p, 31, [35, 39, 69], 0.22); c.line(0, p, 31, p, [35, 39, 69], 0.22); }
  return c.out();
}
function crateTile(pine = false): TileArt {
  const c = new Ctx(0.42);
  const dark: RGB = pine ? [47, 69, 43] : [91, 56, 39];
  const body: RGB = pine ? [100, 118, 68] : [162, 111, 64];
  const light: RGB = pine ? [173, 183, 112] : [218, 170, 104];
  c.rect(0, 0, 31, 31, dark, 0.22); c.rect(3, 4, 28, 27, body, 0.46);
  for (const y of [5, 12, 19, 26]) c.rect(4, y, 27, y, light, 0.64);
  for (const x of [4, 12, 19, 27]) c.rect(x, 5, x + 1, 26, dark, 0.28);
  c.line(6, 7, 25, 24, light, 0.72); c.line(25, 7, 6, 24, light, 0.72);
  c.rect(13, 13, 18, 18, pine ? [213, 191, 99] : [126, 71, 42], 0.76);
  return c.out();
}
function teaCrateTile(): TileArt { return crateTile(false); }
function pineCrateTile(): TileArt { return crateTile(true); }
function palmMatTile(): TileArt {
  const c = new Ctx(0.35);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const stripe = ((x + (y % 4) * 2) % 7) < 3;
    c.set(x, y, stripe ? [135, 119, 61] : [198, 174, 94], stripe ? 0.34 : 0.55);
  }
  for (let y = 3; y < T; y += 8) c.line(0, y, 31, y + 2, [226, 208, 133], 0.72);
  return c.out();
}
function baobabTotemTile(): TileArt {
  const c = new Ctx(0.40), rnd = mulberry32(0xBA0B);
  c.rect(0, 0, 31, 31, [55, 42, 34], 0.20);
  c.rect(4, 2, 27, 30, [142, 99, 55], 0.48);
  for (let y = 3; y < 30; y++) {
    const notch = Math.floor(y / 5) % 2;
    c.rect(5 + notch, y, 26 - notch, y, rnd() < 0.4 ? [171, 128, 73] : [119, 78, 45], 0.44);
  }
  c.rect(10, 8, 12, 10, [235, 211, 152], 0.72); c.rect(20, 8, 22, 10, [235, 211, 152], 0.72);
  c.rect(13, 17, 19, 18, [68, 44, 35], 0.32); c.rect(11, 22, 21, 23, [205, 154, 90], 0.68);
  return c.out();
}
function clayPotTile(): TileArt {
  const c = new Ctx(0.30);
  c.rect(0, 0, 31, 31, [96, 84, 66], 0.20);
  c.rect(8, 5, 23, 8, [209, 137, 93], 0.50); c.rect(6, 8, 25, 22, [177, 92, 64], 0.55);
  c.rect(8, 22, 23, 27, [146, 68, 53], 0.42); c.rect(6, 7, 25, 9, [237, 177, 122], 0.78);
  c.rect(10, 12, 21, 14, [222, 134, 93], 0.66); c.rect(10, 16, 21, 19, [157, 73, 55], 0.36);
  c.rect(11, 6, 20, 7, [54, 46, 40], 0.18);
  return c.out();
}
function sakuraLanternTile(): TileArt {
  const c = new Ctx(0.27);
  c.rect(0, 0, 31, 31, [55, 42, 58], 0.20); c.rect(6, 2, 25, 29, [116, 61, 54], 0.43);
  c.rect(9, 6, 22, 25, [239, 182, 151], 0.75); c.rect(11, 8, 20, 23, [255, 222, 174], 0.91);
  for (const x of [6, 8, 23, 25]) c.rect(x, 3, x, 28, [94, 46, 44], 0.34);
  c.rect(5, 3, 26, 5, [143, 80, 59], 0.61); c.rect(5, 26, 26, 28, [143, 80, 59], 0.61);
  c.rect(14, 11, 17, 14, [225, 100, 113], 0.83); c.set(16, 12, [255, 238, 177], 1.0);
  return c.out();
}
function prismLampTile(): TileArt {
  const c = new Ctx(0.26), rnd = mulberry32(0xA11E);
  c.rect(0, 0, 31, 31, [40, 39, 76], 0.16);
  const palette: RGB[] = [[104, 68, 190], [54, 133, 203], [68, 197, 179], [146, 213, 109], [255, 218, 95]];
  for (let y = 4; y < 28; y++) for (let x = 5; x < 27; x++) {
    const band = Math.min(4, Math.floor((x + y * 0.42) / 7));
    const col = palette[band]; c.set(x, y, col, 0.55 + band * 0.06);
    if (rnd() < 0.08) c.set(x, y, [255, 245, 192], 0.96);
  }
  c.rect(3, 3, 28, 4, [203, 199, 231], 0.74); c.rect(3, 27, 28, 28, [203, 199, 231], 0.74);
  c.line(4, 5, 10, 27, [43, 45, 81], 0.30); c.line(27, 5, 21, 27, [43, 45, 81], 0.30);
  return c.out();
}
function herbPlantTile(kind: 'blueberry' | 'mint' | 'aloe' | 'saffron'): TileArt {
  const c = clearPlantCanvas();
  const stem: RGB = kind === 'aloe' ? [70, 104, 48] : [49, 112, 53];
  const leaf: RGB = kind === 'aloe' ? [117, 164, 66] : kind === 'mint' ? [59, 149, 74] : [61, 130, 58];
  const highlight: RGB = kind === 'aloe' ? [184, 204, 106] : [139, 198, 96];
  if (kind === 'aloe') {
    for (let i = 0; i < 9; i++) {
      const a = -Math.PI * 0.92 + i * Math.PI * 0.23;
      const ex = Math.round(16 + Math.cos(a) * 12), ey = Math.round(27 + Math.sin(a) * 21);
      c.line(16, 29, ex, ey, leaf, 0.63); c.line(16, 26, Math.round(16 + Math.cos(a) * 8), Math.round(27 + Math.sin(a) * 12), highlight, 0.78);
    }
    c.rect(13, 26, 19, 31, [94, 82, 48], 0.28);
  } else if (kind === 'saffron') {
    for (const x of [8, 14, 20, 25]) {
      c.line(16, 31, x, 11 + (x % 4), stem, 0.40);
      c.rect(x - 2, 6 + (x % 4), x + 2, 11 + (x % 4), [220, 88, 153], 0.72);
      c.set(x, 7 + (x % 4), [250, 187, 86], 0.88);
    }
  } else {
    c.line(16, 31, 16, 13, stem, 0.40);
    for (const [x, y, w] of [[6, 14, 8], [17, 11, 9], [9, 5, 8], [20, 5, 8]] as const) {
      c.rect(x, y, x + w, y + 7, leaf, 0.60); c.rect(x + 2, y + 1, x + w - 2, y + 3, highlight, 0.75);
      c.line(x + 2, y + 4, x + w - 1, y + 4, [45, 106, 49], 0.45);
    }
    if (kind === 'blueberry') {
      for (const [x, y] of [[10, 17], [22, 15], [15, 9], [24, 10], [8, 9]] as const) {
        c.rect(x, y, x + 2, y + 2, [35, 48, 108], 0.45); c.set(x + 1, y, [175, 190, 247], 0.92);
        c.rect(x + 1, y + 1, x + 3, y + 3, [70, 87, 173], 0.80);
      }
    }
  }
  return c.out();
}
function materialIconTile(kind: 'blueberry' | 'mint_leaf' | 'aloe_gel' | 'saffron' | 'pine_pitch'): TileArt {
  const c = new Ctx(0.25);
  const bg: Record<typeof kind, RGB> = {
    blueberry: [44, 48, 82], mint_leaf: [39, 72, 54], aloe_gel: [65, 82, 50], saffron: [82, 49, 55], pine_pitch: [62, 46, 33],
  };
  c.rect(0, 0, 31, 31, bg[kind], 0.18);
  if (kind === 'blueberry') {
    for (const [x, y] of [[8, 9], [17, 7], [12, 17], [21, 16], [7, 21]] as const) {
      c.rect(x, y, x + 6, y + 6, [45, 64, 144], 0.63); c.set(x + 2, y + 1, [190, 206, 255], 0.94); c.set(x + 3, y + 2, [125, 151, 226], 0.80);
    }
  } else if (kind === 'mint_leaf') {
    c.line(7, 24, 24, 7, [105, 80, 50], 0.33);
    for (const [x, y, col] of [[9, 18, [69, 166, 83]], [14, 13, [82, 190, 91]], [18, 9, [56, 151, 74]], [15, 21, [93, 178, 78]]] as const) {
      c.rect(x - 3, y - 2, x + 3, y + 2, col, 0.72); c.line(x - 3, y, x + 3, y, [182, 220, 137], 0.84);
    }
  } else if (kind === 'aloe_gel') {
    c.rect(8, 4, 23, 28, [166, 203, 112], 0.48); c.rect(10, 7, 21, 25, [117, 178, 104], 0.76);
    c.rect(9, 4, 22, 7, [218, 190, 103], 0.82); c.rect(13, 10, 18, 21, [204, 239, 160], 0.82);
  } else if (kind === 'saffron') {
    for (const [x, y] of [[9, 7], [13, 11], [17, 6], [21, 12], [11, 18], [19, 21], [15, 25]] as const) {
      c.line(x, y, x + 3, y + 5, [234, 138, 41], 0.82); c.set(x, y, [255, 219, 91], 0.95);
    }
  } else {
    c.rect(8, 22, 24, 26, [103, 58, 30], 0.32); c.rect(10, 7, 22, 23, [195, 112, 38], 0.74);
    c.rect(12, 9, 19, 20, [239, 173, 55], 0.92); c.set(18, 11, [255, 230, 130], 0.98);
  }
  return c.out();
}
function foodIconTile(kind: 'blueberry_jam' | 'mint_tea' | 'aloe_drink' | 'saffron_stew' | 'prism_candy'): TileArt {
  const c = new Ctx(0.22);
  c.rect(0, 0, 31, 31, [49, 49, 58], 0.18);
  if (kind === 'blueberry_jam') {
    c.rect(8, 8, 23, 27, [142, 81, 65], 0.48); c.rect(10, 6, 21, 9, [219, 194, 117], 0.74);
    c.rect(10, 11, 21, 23, [78, 78, 151], 0.82); c.set(14, 13, [169, 187, 255], 0.96);
    c.rect(8, 5, 23, 6, [225, 211, 158], 0.78);
  } else if (kind === 'mint_tea') {
    c.rect(7, 8, 24, 24, [226, 221, 197], 0.66); c.rect(9, 11, 22, 18, [110, 169, 82], 0.86);
    c.rect(6, 6, 17, 8, [250, 245, 217], 0.80); c.rect(22, 12, 27, 20, [236, 229, 205], 0.64);
    c.line(12, 16, 19, 12, [209, 234, 150], 0.94);
  } else if (kind === 'aloe_drink') {
    c.rect(9, 5, 22, 27, [155, 193, 113], 0.57); c.rect(11, 7, 20, 10, [227, 201, 125], 0.84);
    c.rect(11, 12, 20, 24, [148, 205, 119], 0.88); c.rect(12, 15, 15, 20, [213, 246, 161], 0.96);
  } else if (kind === 'saffron_stew') {
    c.rect(5, 15, 26, 23, [149, 81, 48], 0.46); c.rect(6, 11, 25, 17, [216, 153, 67], 0.76);
    c.rect(8, 12, 23, 15, [246, 199, 85], 0.92); c.set(13, 12, [237, 97, 61], 0.98); c.set(19, 14, [102, 145, 58], 0.86);
    c.rect(4, 23, 27, 25, [80, 53, 39], 0.30);
  } else {
    const colors: RGB[] = [[216, 69, 107], [108, 85, 214], [57, 171, 177], [237, 195, 66]];
    for (let i = 0; i < 4; i++) {
      const x = 5 + i * 6; c.rect(x, 10, x + 5, 21, colors[i], 0.70 + i * 0.04);
      c.line(x, 11, x + 4, 19, [246, 235, 197], 0.92);
    }
    c.rect(4, 7, 27, 9, [250, 235, 205], 0.72); c.rect(4, 22, 27, 24, [100, 71, 93], 0.32);
  }
  return c.out();
}
function bronzeArmorTile(kind: 'helmet' | 'chestplate' | 'leggings' | 'boots'): TileArt {
  const c = new Ctx(0.18);
  c.rect(0, 0, 31, 31, [49, 44, 42], 0.18);
  const dark: RGB = [95, 52, 30], mid: RGB = [175, 101, 48], bright: RGB = [241, 177, 83];
  if (kind === 'helmet') {
    c.rect(8, 5, 23, 8, dark, 0.32); c.rect(6, 8, 25, 18, mid, 0.63); c.rect(8, 7, 23, 10, bright, 0.86);
    c.rect(6, 16, 10, 19, dark, 0.34); c.rect(21, 16, 25, 19, dark, 0.34); c.rect(11, 12, 20, 14, [75, 57, 42], 0.22);
  } else if (kind === 'chestplate') {
    c.rect(10, 5, 21, 8, mid, 0.58); c.rect(6, 8, 25, 23, mid, 0.65); c.rect(8, 9, 11, 20, bright, 0.88);
    c.rect(20, 9, 23, 20, dark, 0.34); c.rect(12, 11, 19, 14, [225, 144, 65], 0.78); c.rect(11, 22, 20, 24, dark, 0.32);
  } else if (kind === 'leggings') {
    c.rect(7, 6, 24, 12, mid, 0.66); c.rect(8, 12, 14, 26, dark, 0.36); c.rect(17, 12, 23, 26, mid, 0.72);
    c.rect(9, 13, 11, 22, bright, 0.88); c.rect(18, 13, 20, 22, bright, 0.82);
  } else {
    c.rect(6, 10, 13, 23, mid, 0.67); c.rect(18, 10, 25, 23, mid, 0.67);
    c.rect(5, 22, 14, 26, dark, 0.32); c.rect(17, 22, 26, 26, dark, 0.32);
    c.rect(8, 12, 10, 20, bright, 0.88); c.rect(20, 12, 22, 20, bright, 0.86);
  }
  return c.out();
}

export const PAINTERS: Record<string, () => TileArt> = {
  stone,
  cobble,
  gravel,
  dirt,
  grass_top: grassTopLum,
  grass_side: grassSideLum,
  sand,
  clay,
  planks,
  log_side: logSide,
  log_top: logTop,
  leaves: () => leavesPattern('leaves_oak', 0x1EA5),
  leaves_oak: () => leavesPattern('leaves_oak', 0x1EA5),
  leaves_maple: () => leavesPattern('leaves_maple', 0x2EA5),
  leaves_ash: () => leavesPattern('leaves_ash', 0x3EA5),
  leaves_birch: () => leavesPattern('leaves_birch', 0x4EA5),
  leaves_linden: () => leavesPattern('leaves_linden', 0x5EA5),
  leaves_pine: () => leavesPattern('leaves_pine', 0x6EA5),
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
  // Ф5-1
  coal_ore: coalOre,
  iron_ore: ironOre,
  copper_ore: copperOre, tin_ore: tinOre, gold_ore: goldOre, niter_ore: niterOre,
  sulfur_ore: sulfurOre, redstone_ore: redstoneOre, lapis_ore: lapisOre,
  diamond_ore: diamondOre, emerald_ore: emeraldOre,
  torch,
  plant_berry_lingonberry: () => berryPlant(null),
  plant_berry_lingonberry_ripe: () => berryPlant([178, 34, 48]),
  plant_berry_strawberry: () => berryPlant(null),
  // The three edible shrubs use deliberately distinct, saturated berry hues.
  plant_berry_strawberry_ripe: () => berryPlant([66, 111, 234]),
  plant_berry_seabuckthorn: () => berryPlant(null),
  plant_berry_seabuckthorn_ripe: () => berryPlant([245, 157, 38]),
  plant_tall_grass: grassPlant,
  plant_flower_poppy: () => flowerPlant([204, 47, 46], [246, 204, 68]),
  plant_flower_dandelion: () => flowerPlant([242, 204, 62], [180, 132, 34]),
  plant_flower_cornflower: () => flowerPlant([53, 105, 206], [255, 218, 79], 'cluster'),
  plant_flower_chamomile: () => flowerPlant([244, 238, 210], [239, 190, 58], 'daisy'),
  plant_mushroom_red: () => mushroomPlant([183, 55, 48], false),
  plant_mushroom_brown: () => mushroomPlant([137, 91, 52], true),
  plant_reed: reedPlant,
  workbench_top: workbenchTop,
  workbench_side: workbenchSide,
  furnace: furnaceTile,
  // Phase 5.3 append-only biome art.
  bark_spruce: () => barkBiome([45,39,32],[112,88,60],0x5A01),
  leaves_spruce: () => leavesPattern('leaves_spruce',0x5A02),
  bark_cedar: () => barkBiome([32,30,27],[88,71,52],0xCE01),
  leaves_cedar: () => leavesPattern('leaves_cedar',0xCE02),
  bark_fir: () => barkBiome([44,42,38],[110,98,78],0xF101),
  leaves_fir: () => leavesPattern('leaves_fir',0xF102),
  bark_larch: () => barkBiome([78,58,36],[150,118,75],0x1A01),
  leaves_larch: () => leavesPattern('leaves_larch',0x1A02),
  leaves_pine_snow: () => snowyLeaf('leaves_pine',0x5F01),
  leaves_pine_snow_top: () => snowyLeaf('leaves_pine',0x5F02,true),
  leaves_spruce_snow: () => snowyLeaf('leaves_spruce',0x5F03),
  leaves_spruce_snow_top: () => snowyLeaf('leaves_spruce',0x5F04,true),
  leaves_cedar_snow: () => snowyLeaf('leaves_cedar',0x5F05),
  leaves_cedar_snow_top: () => snowyLeaf('leaves_cedar',0x5F06,true),
  leaves_fir_snow: () => snowyLeaf('leaves_fir',0x5F07),
  leaves_fir_snow_top: () => snowyLeaf('leaves_fir',0x5F08,true),
  leaves_larch_snow: () => snowyLeaf('leaves_larch',0x5F09),
  leaves_larch_snow_top: () => snowyLeaf('leaves_larch',0x5F0A,true),
  bark_baobab: () => barkBiome([155,127,83],[216,188,129],0xBA01),
  leaves_baobab: () => leavesPattern('leaves_baobab',0xBA02),
  bark_saxaul: () => barkBiome([82,75,55],[154,130,84],0x5A03),
  bark_palm: () => barkBiome([139,101,52],[213,171,98],0x9A01),
  palm_fronds: () => cutoutTwig('palm'),
  yucca: () => cutoutTwig('yucca'),
  snow: snowTile,
  snow_grass_side: snowGrassSide,
  ice: iceTile,
  sandstone: sandstoneTile,
  cactus_top: () => cactusTile(true),
  cactus_side: () => cactusTile(false),
  dry_grass: () => cutoutTwig('dry'),
  dead_bush: () => cutoutTwig('dead'),
  lichen: () => cutoutTwig('lichen'),
  // Phase 5.4.5 append-only regional species/resource art.
  bark_magnolia: () => barkBiome([92, 74, 55], [175, 144, 100], 0x4D01),
  leaves_magnolia: () => leavesPattern('leaves_magnolia', 0x4D02),
  tea_bush: teaBushTile,
  tea_leaf: teaLeafIcon,
  bark_sequoia: () => barkBiome([42, 31, 23], [105, 78, 52], 0x5E01, true),
  leaves_sequoia: () => leavesPattern('leaves_sequoia', 0x5E02),
  bark_rainbow: () => barkBiome([154, 153, 146], [245, 242, 232], 0x7A01),
  leaves_rainbow: () => leavesPattern('leaves_rainbow', 0x7A02),
  plant_asian_iris: asianIrisPlant,
  plant_asian_fern: asianFernPlant,
  plant_rainbow_bloom: rainbowBloomPlant,
  plant_prism_grass: prismGrassPlant,
  // Phase 5.4.6 append-only art, all solid blocks are opaque.
  tnt: tntTile,
  bedrock: bedrockTile,
  sakura_screen: sakuraScreenTile,
  prism_decor: prismDecorTile,
  green_tea: greenTeaIcon,
  sakura_petal: sakuraPetalIcon,
  prism_pollen: prismPollenIcon,
  // Phase 5.4.6 content expansion — distinct block/item art, still append-only.
  sakura_floor: sakuraFloorTile,
  prism_tile: prismTileArt,
  tea_crate: teaCrateTile,
  pine_crate: pineCrateTile,
  palm_mat: palmMatTile,
  baobab_totem: baobabTotemTile,
  clay_pot: clayPotTile,
  sakura_lantern: sakuraLanternTile,
  prism_lamp: prismLampTile,
  plant_blueberry: () => herbPlantTile('blueberry'),
  plant_mint: () => herbPlantTile('mint'),
  plant_aloe: () => herbPlantTile('aloe'),
  plant_saffron: () => herbPlantTile('saffron'),
  blueberry: () => materialIconTile('blueberry'),
  mint_leaf: () => materialIconTile('mint_leaf'),
  aloe_gel: () => materialIconTile('aloe_gel'),
  saffron: () => materialIconTile('saffron'),
  pine_pitch: () => materialIconTile('pine_pitch'),
  blueberry_jam: () => foodIconTile('blueberry_jam'),
  mint_tea: () => foodIconTile('mint_tea'),
  aloe_drink: () => foodIconTile('aloe_drink'),
  saffron_stew: () => foodIconTile('saffron_stew'),
  prism_candy: () => foodIconTile('prism_candy'),
  bronze_helmet: () => bronzeArmorTile('helmet'),
  bronze_chestplate: () => bronzeArmorTile('chestplate'),
  bronze_leggings: () => bronzeArmorTile('leggings'),
  bronze_boots: () => bronzeArmorTile('boots'),
};

/** Сила рельефа для normal-map, по материалу. Трава почти плоская (мягкость), камень рельефный. */
export const NORMAL_STRENGTH: Record<string, number> = {
  coal_ore: 2.2,
  iron_ore: 2.0,
  copper_ore: 2.0, tin_ore: 1.8, gold_ore: 1.9, niter_ore: 1.1, sulfur_ore: 1.5,
  redstone_ore: 2.1, lapis_ore: 1.8, diamond_ore: 2.2, emerald_ore: 2.2,
  torch: 1.2,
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
  bark_magnolia: 1.6, leaves_magnolia: 1.05, tea_bush: 0.8, tea_leaf: 0.6,
  bark_sequoia: 2.3, leaves_sequoia: 1.25,
  bark_rainbow: 1.4, leaves_rainbow: 1.05,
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
  bark_magnolia: { base: 0.76, amp: 0.10 }, leaves_magnolia: { base: 0.76, amp: 0.10 },
  tea_bush: { base: 0.82, amp: 0.08 }, tea_leaf: { base: 0.78, amp: 0.08 },
  bark_sequoia: { base: 0.90, amp: 0.13 }, leaves_sequoia: { base: 0.80, amp: 0.12 },
  bark_rainbow: { base: 0.74, amp: 0.10 }, leaves_rainbow: { base: 0.76, amp: 0.11 },
};
