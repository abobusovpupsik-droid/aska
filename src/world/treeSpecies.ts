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
import type { BlockIdValue } from './BlockRegistry';
import type { TileName } from './atlasLayout';

export type SpeciesId = 'oak' | 'maple' | 'ash' | 'birch' | 'linden' | 'pine' | 'sakura';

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
    crownBase: 0.55,
    crownR: [2.8, 3.4],
    crownH: 1.05,
    crownProfile: (t) => 1.0 - Math.pow(Math.abs(Math.min(1, (t - 0.35) / 0.65)), 1.7),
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
    crownBase: 0.5,
    crownR: [2.4, 3.0],
    crownH: 1.0,
    crownProfile: (t) => Math.sin(Math.PI * (0.12 + 0.8 * t)) * 0.98,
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
    trunk: [7, 10],
    trunkBase: 1,
    taper: 0.9,
    crownBase: 0.65,
    crownR: [1.9, 2.4],
    crownH: 1.7,
    crownProfile: (t) => Math.sin(Math.PI * (0.15 + 0.85 * t)) * 0.92,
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
    trunk: [5, 8],
    trunkBase: 1,
    taper: 0.95,
    crownBase: 0.6,
    crownR: [1.6, 2.1],
    crownH: 1.35,
    crownProfile: (t) => Math.pow(Math.sin(Math.PI * (0.2 + 0.78 * t)), 0.8) * 0.9,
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
    trunk: [5, 7],
    trunkBase: 2,
    taper: 0.7,
    crownBase: 0.4,
    crownR: [2.5, 3.0],
    crownH: 1.15,
    crownProfile: (t) => Math.pow(1 - Math.pow(1 - t, 2.2), 0.55),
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
    crownBase: 0.75,
    crownR: [1.7, 2.4],
    crownH: 1.2,
    crownProfile: (t) => Math.pow(Math.max(0, (t - 0.1) / 0.9), 0.6),
    // Рваная: у сосны крона — отдельные «зонтики», а не шар.
    density: (t) => 0.74 + 0.24 * sstep(0.2, 0.9, t),
    branches: { count: 4, at: 0.8, len: [1, 2], rise: 0.05 },
    windStiffness: 0.8,
    weights: { taiga: 70, highland: 40 },
  },

  // САКУРА: только азиатский биом (ASIAN_ENABLED = false).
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
    crownProfile: (t) => Math.pow(1 - Math.pow(1 - t, 1.6), 0.5),
    density: () => 0.8,
    branches: { count: 3, at: 0.6, len: [2, 3], rise: 0.1 },
    windStiffness: 0.5,
    weights: {}, // включается только биомом asian
  },
};

export const ALL_SPECIES: SpeciesId[] = ['oak', 'maple', 'ash', 'birch', 'linden', 'pine'];

/** Породы, которые могут расти в биоме (с весами). */
export function speciesForBiome(biome: string): Array<{ id: SpeciesId; w: number }> {
  const out: Array<{ id: SpeciesId; w: number }> = [];
  for (const id of [...ALL_SPECIES, 'sakura' as SpeciesId]) {
    const w = SPECIES[id].weights[biome] ?? 0;
    if (w > 0) out.push({ id, w });
  }
  return out;
}
