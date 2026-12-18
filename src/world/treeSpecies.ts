/**
 * ПОРОДЫ ДЕРЕВЬЕВ (Б-4): шесть видов, у каждого своя форма ствола и кроны.
 *
 * Ключевая мысль: породу узнают не по текстуре коры, а по СИЛУЭТУ —
 * пропорция ствола, высота начала кроны, контур кроны, ветви. Поэтому вид
 * здесь не «switch на 90 строк», а дескриптор данных + три чистые функции:
 *   crownProfile(t) — радиус кроны по нормализованной высоте
 *   density(t)      — плотность листвы (0 = дырка), отсюда «редкая берёза / плотная липа»
 *   trunkRadius(t)  — толщина ствола (0.5 = 1 воксель, 0.75 = 2×2)
 *
 * Формулы — из реальной морфологии:
 *   Дуб   (Quercus)   — широкий шатёр, приплюснутый сверху, крона с 55 %
 *   Клён  (Acer)      — почти шар, симметричный, крона с 50 %
 *   Ясень (Fraxinus)  — вытянутое яйцо/метёлка, крона с 65 %
 *   Берёза (Betula)   — узкая, редкая, слегка плакучая, белая кора
 *   Липа  (Tilia)     — плотный огурец, САМАЯ низкая крона (40 %)
 *   Сосна (Pinus)     — голый ствол, крона только в верхней четверти
 */
import { BlockId, type BlockIdValue } from './BlockRegistry';
import type { TileName } from './atlasLayout';

export type SpeciesId = 'oak' | 'maple' | 'ash' | 'birch' | 'linden' | 'pine' | 'cedar' | 'spruce' | 'fir' | 'larch' | 'magnolia' | 'sequoia' | 'rainbow' | 'baobab' | 'saxaul' | 'palm' | 'yucca' | 'sakura';

export interface Branches {
  /** Сколько ветвей отходит от ствола */
  count: number;
  /** На какой доле высоты ствола они отходят */
  at: number;
  /** Длина ветви в вокселях */
  len: [number, number];
  /** Наклон вверх: 0 — горизонтально, 1 — вертикально */
  rise: number;
}

export interface TreeSpecies {
  id: SpeciesId;
  ruName: string;
  bark: TileName;
  leafTile: TileName;
  /** Блок листвы (свой cutout-тайл на породу) */
  leaves: BlockIdValue;
  /** Диапазон высоты ствола до масштаба */
  trunk: [number, number];
  /** Толщина у корня: 1 = один воксель, 2 = 2×2 */
  trunkBase: 1 | 2;
  /** Степень утоньшения кверху: 1 = не меняется */
  taper: number;
  /** Доля высоты ствола, с которой начинается листва */
  crownBase: number;
  /** Радиус кроны (до масштаба) */
  crownR: [number, number];
  /** Насколько крона вытянута вверх (множитель высоты кроны) */
  crownH: number;
  /** Профиль радиуса: t = 0 низ кроны, 1 верх */
  crownProfile: (t: number) => number;
  /** Плотность: меньше 1 — дырки */
  density: (t: number) => number;
  branches: Branches;
  /** Податливость ветру: 1 — тонкая берёза, 0.3 — тяжёлая липа */
  windStiffness: number;
  /** Вес в каждом биоме (0 — не растёт) */
  weights: Partial<Record<string, number>>;
}

/**
 * Округлый профиль кроны: r(t) = sin(π(a + b·t))^p.
 *
 * Зачем так, а не «радиус постоянный, сверху обрублено»: в вокселях плоский
 * верх и плоский низ читаются как КОРОБКА на палке (именно это было видно на
 * скриншотах). Синус даёт закруглённые макушку и подол, и крона воспринимается
 * как масса листвы, а не как кубический блок.
 *   a — насколько профиль «запаздывает» (низ кроны уже), b — диапазон,
 *   p — острота: меньше p — крона fuller (дуб), больше — уже (ясень).
 */
const roundProfile = (a: number, b: number, p: number) => (t: number): number => {
  const x = Math.max(0, Math.min(1, a + b * t));
  return Math.pow(Math.sin(Math.PI * x), p);
};

/** Плавные ступени: 0 → 1 */
const sstep = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const SPECIES: Record<SpeciesId, TreeSpecies> = {
  // ДУБ: широкий шатёр. Максимум ширины низко (35 %), сверху круто срезано —
  // это и есть узнаваемый дубовый «зонт».
  oak: {
    id: 'oak',
    ruName: 'Дуб',
    bark: 'bark_oak',
    leafTile: 'leaves_oak',
    leaves: 14,
    trunk: [4, 6],
    trunkBase: 2,
    taper: 0.6,
    crownBase: 0.5,
    crownR: [3.1, 3.9],
    // Крона ШИРЕ, чем выше (0.62): в кубах вытянутая крона читается
    // коробкой на палке. Дуб — приплюснутый шатёр.
    crownH: 0.62,
    // Дуб: широкий шатёр — полный профиль, макушка срезана мягко
    crownProfile: roundProfile(0.06, 0.88, 0.55),
    density: () => 0.96,
    branches: { count: 3, at: 0.62, len: [1, 2], rise: 0.2 },
    windStiffness: 0.45,
    weights: { temperate: 28, meadow: 30, highland: 10 },
  },

  // КЛЁН: почти шар, симметричный, крона начинается ниже дуба.
  maple: {
    id: 'maple',
    ruName: 'Клён',
    bark: 'bark_maple',
    leafTile: 'leaves_maple',
    leaves: 15,
    trunk: [4, 6],
    trunkBase: 1,
    taper: 0.85,
    crownBase: 0.45,
    crownR: [2.7, 3.3],
    crownH: 0.72,
    // Клён: почти шар
    crownProfile: roundProfile(0.1, 0.8, 0.62),
    density: () => 0.94,
    branches: { count: 3, at: 0.55, len: [1, 2], rise: 0.5 },
    windStiffness: 0.6,
    weights: { temperate: 18, meadow: 18, highland: 12 },
  },

  // ЯСЕНЬ: высокий, крона — вытянутое яйцо/метёлка, начинается поздно.
  ash: {
    id: 'ash',
    ruName: 'Ясень',
    bark: 'bark_ash',
    leafTile: 'leaves_ash',
    leaves: 16,
    trunk: [6, 9],
    trunkBase: 1,
    taper: 0.9,
    crownBase: 0.6,
    crownR: [2.1, 2.7],
    crownH: 0.95,
    // Ясень: вытянутое яйцо, узкое, с острой макушкой
    crownProfile: roundProfile(0.14, 0.82, 0.9),
    density: () => 0.92,
    branches: { count: 4, at: 0.7, len: [1, 2], rise: 0.8 },
    windStiffness: 0.7,
    weights: { temperate: 16, highland: 40, taiga: 10 },
  },

  // БЕРЁЗА: тонкая, белая кора, крона узкая и РЕДКАЯ — сквозь неё видно небо.
  birch: {
    id: 'birch',
    ruName: 'Берёза',
    bark: 'bark_birch',
    leafTile: 'leaves_birch',
    leaves: 17,
    trunk: [4, 7],
    trunkBase: 1,
    taper: 0.95,
    crownBase: 0.52,
    crownR: [1.9, 2.5],
    crownH: 0.85,
    // Берёза: узкая, чуть плакучая
    crownProfile: roundProfile(0.16, 0.8, 0.85),
    // Редкая листва: до 30 % блоков выбито — главный признак берёзы на просвет.
    density: (t) => 0.80 + 0.18 * sstep(0.0, 0.6, t),
    branches: { count: 3, at: 0.65, len: [1, 2], rise: 0.35 },
    windStiffness: 1.0,
    weights: { temperate: 14, meadow: 30, taiga: 20, highland: 20 },
  },

  // ЛИПА: плотная крона, начинается с 40 % — самая низкая из всех.
  linden: {
    id: 'linden',
    ruName: 'Липа',
    bark: 'bark_linden',
    leafTile: 'leaves_linden',
    leaves: 18,
    trunk: [4, 6],
    trunkBase: 2,
    taper: 0.7,
    crownBase: 0.38,
    crownR: [2.9, 3.5],
    crownH: 0.7,
    // Липа: плотный огурец — шире в середине, низ полный
    crownProfile: roundProfile(0.04, 0.9, 0.5),
    density: () => 0.97,
    branches: { count: 2, at: 0.5, len: [1, 2], rise: 0.6 },
    windStiffness: 0.35,
    weights: { temperate: 18, meadow: 10 },
  },

  // СОСНА: голый прямой ствол, крона только в верхней четверти, рваная.
  pine: {
    id: 'pine',
    ruName: 'Сосна',
    bark: 'bark_pine',
    leafTile: 'leaves_pine',
    leaves: 19,
    trunk: [8, 12],
    trunkBase: 1,
    taper: 0.95,
    crownBase: 0.7,
    crownR: [2.0, 2.7],
    crownH: 0.9,
    // Сосна: КОНУС (широко внизу, кверху сходит). Прежний профиль расширялся
    // кверху и давал плоскую «тарелку» на макушке.
    crownProfile: (t) => Math.pow(Math.max(0, 1 - t * 0.92), 0.75),
    // Рваная: у сосны крона — отдельные «зонтики», а не шар.
    density: (t) => 0.74 + 0.24 * sstep(0.2, 0.9, t),
    branches: { count: 4, at: 0.8, len: [1, 2], rise: 0.05 },
    windStiffness: 0.8,
    weights: { taiga: 48, mountain: 22 },
  },

  cedar: {
    id: 'cedar', ruName: 'Кедр сибирский', bark: 'bark_cedar', leafTile: 'leaves_cedar', leaves: BlockId.LeavesCedar,
    trunk: [10, 14], trunkBase: 2, taper: 0.62, crownBase: 0.28, crownR: [4.0, 5.4], crownH: 0.9,
    crownProfile: roundProfile(0.02, 0.96, 0.55), density: () => 0.88,
    branches: { count: 6, at: 0.5, len: [2,4], rise: 0.2 }, windStiffness: 0.45,
    weights: { taiga: 30 },
  },
  spruce: {
    id: 'spruce', ruName: 'Ель', bark: 'bark_spruce', leafTile: 'leaves_spruce', leaves: BlockId.LeavesSpruce,
    trunk: [6, 9], trunkBase: 1, taper: 0.9, crownBase: 0.03, crownR: [3.0, 3.6], crownH: 1.05,
    crownProfile: (t) => Math.pow(Math.max(0, 1 - t), 0.82), density: () => 0.95,
    branches: { count: 5, at: 0.55, len: [1,3], rise: 0.18 }, windStiffness: 0.72,
    weights: { taiga: 46, mountain: 34 },
  },
  fir: {
    id: 'fir', ruName: 'Пихта', bark: 'bark_fir', leafTile: 'leaves_fir', leaves: BlockId.LeavesFir,
    trunk: [7, 10], trunkBase: 1, taper: 0.94, crownBase: 0.04, crownR: [2.4, 3.0], crownH: 1.08,
    crownProfile: (t) => Math.pow(Math.max(0, 1 - t * 0.96), 0.9), density: () => 0.98,
    branches: { count: 6, at: 0.52, len: [1,2], rise: 0.22 }, windStiffness: 0.62,
    weights: { taiga: 26, mountain: 30 },
  },
  larch: {
    id: 'larch', ruName: 'Лиственница', bark: 'bark_larch', leafTile: 'leaves_larch', leaves: BlockId.LeavesLarch,
    trunk: [8, 12], trunkBase: 1, taper: 0.9, crownBase: 0.24, crownR: [3.0, 4.1], crownH: 0.9,
    crownProfile: roundProfile(0.02, 0.97, 0.7), density: (t) => 0.64 + 0.2 * t,
    branches: { count: 4, at: 0.65, len: [1,3], rise: 0.14 }, windStiffness: 0.82,
    weights: { taiga: 22, mountain: 9 },
  },
  magnolia: {
    id: 'magnolia', ruName: 'Магнолия', bark: 'bark_magnolia', leafTile: 'leaves_magnolia', leaves: BlockId.LeavesMagnolia,
    // Taller, thicker bole and broad low dome distinguish Magnolia from Sakura's small umbrella.
    trunk: [6, 8], trunkBase: 2, taper: 0.66, crownBase: 0.38, crownR: [3.6, 4.1], crownH: 0.62,
    crownProfile: (t) => Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t - 0.46) / 0.62, 3)), 0.55),
    density: () => 0.90,
    branches: { count: 4, at: 0.44, len: [2, 4], rise: 0.12 }, windStiffness: 0.48,
    weights: { asian: 30 },
  },
  sequoia: {
    id: 'sequoia', ruName: 'Секвойя', bark: 'bark_sequoia', leafTile: 'leaves_sequoia', leaves: BlockId.LeavesSequoia,
    trunk: [18, 27], trunkBase: 2, taper: 0.48, crownBase: 0.22, crownR: [3.3, 4.5], crownH: 0.92,
    crownProfile: (t) => Math.pow(Math.max(0, 1 - t * 0.9), 0.72), density: () => 0.90,
    branches: { count: 5, at: 0.55, len: [2, 4], rise: 0.12 }, windStiffness: 0.24,
    weights: { taiga: 2.4 },
  },
  rainbow: {
    id: 'rainbow', ruName: 'Радужное дерево', bark: 'bark_rainbow', leafTile: 'leaves_rainbow', leaves: BlockId.LeavesRainbow,
    trunk: [5, 8], trunkBase: 1, taper: 0.78, crownBase: 0.48, crownR: [2.6, 3.4], crownH: 0.82,
    crownProfile: roundProfile(0.08, 0.84, 0.66), density: () => 0.90,
    branches: { count: 3, at: 0.58, len: [1, 3], rise: 0.24 }, windStiffness: 0.55,
    weights: { rainbow: 25 },
  },
  baobab: {
    id: 'baobab', ruName: 'Баобаб', bark: 'bark_baobab', leafTile: 'leaves_baobab', leaves: BlockId.LeavesBaobab,
    trunk: [8, 11], trunkBase: 2, taper: 0.86, crownBase: 0.72, crownR: [5.0, 6.2], crownH: 0.52,
    crownProfile: (t) => 0.9 - 0.18 * t, density: () => 0.48,
    branches: { count: 4, at: 0.78, len: [2,4], rise: 0.02 }, windStiffness: 0.25,
    weights: { savanna: 34 },
  },
  saxaul: {
    id: 'saxaul', ruName: 'Саксаул', bark: 'bark_saxaul', leafTile: 'leaves_baobab', leaves: BlockId.LeavesBaobab,
    trunk: [3, 5], trunkBase: 1, taper: 1, crownBase: 0.52, crownR: [1.3, 2.0], crownH: 0.55,
    crownProfile: (t) => Math.pow(Math.max(0, 1 - t), 0.65), density: (t) => 0.32 + 0.2 * t,
    branches: { count: 3, at: 0.55, len: [1,2], rise: 0.35 }, windStiffness: 0.1,
    weights: { savanna: 45 },
  },
  palm: {
    id: 'palm', ruName: 'Финиковая пальма', bark: 'bark_palm', leafTile: 'palm_fronds', leaves: BlockId.LeavesPalm,
    trunk: [8, 12], trunkBase: 1, taper: 0.92, crownBase: 0.86, crownR: [4.0, 5.0], crownH: 0.75,
    crownProfile: () => 0.82, density: () => 1,
    branches: { count: 7, at: 0.9, len: [3,5], rise: -0.25 }, windStiffness: 0.9,
    weights: { savanna: 12 },
  },
  yucca: {
    id: 'yucca', ruName: 'Юкка', bark: 'bark_saxaul' as TileName, leafTile: 'leaves_baobab' as TileName, leaves: BlockId.LeavesBaobab,
    trunk: [3, 5], trunkBase: 1, taper: 1, crownBase: 0.45, crownR: [2.0, 3.0], crownH: 0.6,
    crownProfile: (t) => Math.pow(Math.max(0, 1 - t), 0.55), density: () => 0.55,
    branches: { count: 3, at: 0.5, len: [1, 2], rise: 0.3 }, windStiffness: 0.15,
    weights: { savanna: 20 },
  },

  // САКУРА: включается только отдельным азиатским regional weight; использует LeavesSakura=13.
  sakura: {
    id: 'sakura',
    ruName: 'Сакура',
    bark: 'bark_maple',
    leafTile: 'leaves_sakura',
    leaves: 13,
    trunk: [3, 5],
    trunkBase: 1,
    taper: 0.8,
    crownBase: 0.55,
    crownR: [2.6, 3.2],
    crownH: 0.75,
    crownProfile: roundProfile(0.08, 0.84, 0.6),
    density: () => 0.8,
    branches: { count: 3, at: 0.6, len: [2, 3], rise: 0.1 },
    windStiffness: 0.5,
    weights: { asian: 24 },
  },
};

export const ALL_SPECIES: SpeciesId[] = ['oak', 'maple', 'ash', 'birch', 'linden', 'pine', 'cedar', 'spruce', 'fir', 'larch', 'magnolia', 'sequoia', 'rainbow', 'baobab', 'saxaul', 'palm', 'yucca'];

/** Породы, которые могут расти в биоме (с весами). */
export function speciesForBiome(biome: string): Array<{ id: SpeciesId; w: number }> {
  const out: Array<{ id: SpeciesId; w: number }> = [];
  for (const id of [...ALL_SPECIES, 'sakura' as SpeciesId]) {
    const w = SPECIES[id].weights[biome] ?? 0;
    if (w > 0) out.push({ id, w });
  }
  return out;
}
