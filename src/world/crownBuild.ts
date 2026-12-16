/**
 * СБОРКА КРОНЫ (Б-4.1): крона как СОБРАНИЕ ВЕТВЕЙ, а не оболочка вращения.
 *
 * ЧТО БЫЛО НЕ ТАК. Прежняя крона — «профиль радиуса по высоте»: для каждого
 * уровня Y задавался радиус, и всё, что попадало внутрь круга, становилось
 * листвой. Так получается правильная фигура вращения: снаружи она читается
 * как стопка плоских плит (в кубах — как доски), породы почти неразличимы,
 * а силуэт жёсткий.
 *
 * КАК СТАЛО. Крона растёт из ствола ВЕТВЯМИ:
 *   1. Из верхней части ствола выходят 3–5 скелетных ветвей (со своим
 *      наклоном и изгибом — ломаной по вокселям, не по прямой).
 *   2. На каждой ветви, в узлах, сидят «пучки» листвы: маленькие комки
 *      вокруг узла, каждый со своим радиусом.
 *   3. Каждый комок — не шар, а эллипсоид со смещённым центром; пограничные
 *      воксели выбиваются хешем (просветы «на небо»).
 *   4. Вершина ствола тоже даёт пучок — «шапка» кроны.
 *
 * Результат: объём рваный и асимметричный, внутри видны ветви, силуэт
 * у каждой породы свой (у дуба — широкие горизонтальные ветви, у ясеня —
 * ветви вверх, у берёзы — короткие и редкие, у ивы — повислые).
 *
 * ДЕТЕРМИНИЗМ: всё от (seed дерева, индексов). Один и тот же набор блоков
 * получается на любом порядке обхода, поэтому швов между чанками нет.
 */
import { SPECIES, type SpeciesId, type TreeSpecies } from './treeSpecies';
import { hash2D } from './noise';

/** Узел скелетной ветви: отрезок от родителя, на котором сидят пучки */
export interface Limb {
  /** Позиция узла относительно ствола (в блоках, дробная) */
  x: number;
  y: number;
  z: number;
  /** Толщина ветви (0 — ветвь толщиной в один воксель, рисуется как ствол) */
  thick: number;
  /** Уровень в иерархии: 0 — от ствола, 1 — от ветви, 2 — от ветви ветви */
  level: number;
  /** Насколько этот узел даёт пучок листвы (0 — только кору) */
  clump: number;
  /** Радиус пучка в блоках */
  clumpR: number;
  /** Вес ветра: 0 у ствола, 1 на концах */
  sway: number;
}

/** Воксель коры ветви (мировые координаты относительно ствола) */
export interface LimbVoxel {
  x: number;
  y: number;
  z: number;
}

export interface CrownBuild {
  limbs: Limb[];
  /** Воксели коры ветвей (без ствола — ствол ставится отдельно) */
  barkVoxels: LimbVoxel[];
  /** Есть ли у этой породы ветви вообще */
  hasBranches: boolean;
}

/** Насколько «ветвистость» выражена у породы */
interface Branching {
  /** Скелетных ветвей от ствола */
  primary: number;
  /** Длина первичной ветви (в блоках) */
  len: [number, number];
  /** Подъём первичной ветви: 0 горизонтально, 1 вертикально */
  rise: number;
  /** Вторичных ветвей на первичную (0 — нет) */
  secondary: number;
  /** Длина вторичной ветви */
  len2: [number, number];
  /** Подъём вторичной */
  rise2: number;
  /** Изгиб ветви (провис у ивы, дуга у дуба) */
  droop: number;
  /** Размер пучка у концов ветвей */
  clumpR: [number, number];
  /** Пучок у вершины ствола */
  topClump: number;
}

const BRANCHING: Record<SpeciesId, Branching> = {
  // Дуб: 3–4 мощные ветви почти горизонтально, с дугой вниз на концах — «шатёр».
  oak: { primary: 4, len: [2.4, 3.6], rise: 0.34, secondary: 2, len2: [1.0, 1.8], rise2: 0.2, droop: 0.3, clumpR: [1.5, 2.2], topClump: 2.1 },
  // Клён: 4 ветви, круче вверх, короткие вторичные — почти шар.
  maple: { primary: 4, len: [2.0, 3.0], rise: 0.52, secondary: 2, len2: [0.8, 1.4], rise2: 0.45, droop: 0.08, clumpR: [1.3, 1.9], topClump: 1.8 },
  // Ясень: ветви уходят вверх под большим углом, длинные, крона-метёлка.
  ash: { primary: 5, len: [2.2, 3.2], rise: 0.95, secondary: 2, len2: [0.7, 1.2], rise2: 0.85, droop: 0.0, clumpR: [1.0, 1.5], topClump: 1.5 },
  // Берёза: ветви тонкие, короткие, слегка вверх — редкая сквозистая крона.
  birch: { primary: 3, len: [1.6, 2.4], rise: 0.62, secondary: 1, len2: [0.6, 1.0], rise2: 0.6, droop: 0.12, clumpR: [0.9, 1.4], topClump: 1.3 },
  // Липа: 3 ветви, плавный подъём, очень крупные пучки — плотный «огурец».
  linden: { primary: 3, len: [1.8, 2.6], rise: 0.55, secondary: 2, len2: [0.9, 1.5], rise2: 0.5, droop: 0.05, clumpR: [1.6, 2.3], topClump: 2.2 },
  // Сосна: мутовки горизонтальных веток, пучки-«зонтики» только на концах.
  pine: { primary: 5, len: [2.2, 3.4], rise: 0.12, secondary: 0, len2: [0.6, 1.0], rise2: 0.1, droop: 0.05, clumpR: [1.1, 1.7], topClump: 1.6 },
  // Сакура: широко, плоско, повисло — «облако».
  sakura: { primary: 4, len: [2.2, 3.0], rise: 0.28, secondary: 2, len2: [1.0, 1.6], rise2: 0.15, droop: 0.28, clumpR: [1.2, 1.8], topClump: 1.6 },
  cedar: { primary: 6, len: [2.4, 3.8], rise: 0.3, secondary: 2, len2: [1.0, 2.0], rise2: 0.2, droop: 0.05, clumpR: [1.6, 2.4], topClump: 2.0 },
  spruce: { primary: 5, len: [1.8, 3.0], rise: 0.18, secondary: 1, len2: [0.8, 1.4], rise2: 0.2, droop: 0.02, clumpR: [1.0, 1.6], topClump: 1.4 },
  fir: { primary: 6, len: [1.6, 2.5], rise: 0.12, secondary: 2, len2: [0.7, 1.2], rise2: 0.12, droop: 0, clumpR: [0.8, 1.3], topClump: 1.2 },
  larch: { primary: 4, len: [2.0, 3.2], rise: 0.2, secondary: 1, len2: [0.8, 1.4], rise2: 0.15, droop: 0, clumpR: [1.0, 1.6], topClump: 1.4 },
  magnolia: { primary: 4, len: [2.0, 3.0], rise: 0.4, secondary: 2, len2: [0.8, 1.5], rise2: 0.35, droop: 0.08, clumpR: [1.2, 1.9], topClump: 1.8 },
  sequoia: { primary: 5, len: [2.2, 3.4], rise: 0.28, secondary: 1, len2: [0.8, 1.5], rise2: 0.2, droop: 0.02, clumpR: [1.0, 1.7], topClump: 1.6 },
  rainbow: { primary: 4, len: [2.0, 3.1], rise: 0.45, secondary: 2, len2: [0.9, 1.6], rise2: 0.38, droop: 0.06, clumpR: [1.2, 1.9], topClump: 1.7 },
  baobab: { primary: 4, len: [3.0, 4.8], rise: 0.08, secondary: 2, len2: [1.6, 2.8], rise2: 0.04, droop: 0.15, clumpR: [1.8, 2.8], topClump: 2.4 },
  saxaul: { primary: 3, len: [1.2, 2.0], rise: 0.5, secondary: 1, len2: [0.6, 1.2], rise2: 0.45, droop: 0, clumpR: [0.3, 0.7], topClump: 0.5 },
  yucca: { primary: 3, len: [1.0, 1.8], rise: 0.45, secondary: 0, len2: [0.4, 0.8], rise2: 0.4, droop: 0, clumpR: [0.2, 0.5], topClump: 0.4 },
  palm: { primary: 7, len: [3.0, 5.0], rise: -0.2, secondary: 0, len2: [0.6, 1.0], rise2: 0, droop: 0.25, clumpR: [0.6, 1.0], topClump: 0.5 },
};

export function branchingOf(kind: SpeciesId): Branching {
  return BRANCHING[kind] ?? BRANCHING.oak;
}

/** Параметры дерева, которые нужны сборке кроны (без импорта TreeInstance) */
export interface TreeShape {
  kind: SpeciesId;
  /** Высота ствола в блоках */
  trunkH: number;
  /** Радиус кроны (масштаб уже учтён) */
  crownR: number;
  /** Высота кроны */
  crownH: number;
  /** Сид дерева */
  seed: number;
  /** Наклон ствола на единицу высоты */
  leanX: number;
  leanZ: number;
}

/**
 * Собирает скелет кроны: ветви + пучки листвы.
 * Возвращает только ОПИСАНИЕ; вокселизация — в stampCrown.
 */
export function buildCrown(t: TreeShape): CrownBuild {
  const sp: TreeSpecies = SPECIES[t.kind];
  const b = branchingOf(t.kind);
  const limbs: Limb[] = [];
  const barkVoxels: LimbVoxel[] = [];

  // Ветви отходят там, где у породы начинается крона, но не ниже половины
  // ствола: у сосны крона только в верхней четверти, и это её силуэт.
  const startT = Math.min(0.92, Math.max(0.45, sp.crownBase));
  const startY = t.trunkH * startT;

  // Разброс стартовой высоты ветвей: у сосны мутовки идут этажами.
  const floors = t.kind === 'pine' ? 2 : 1;

  const pushBark = (x: number, y: number, z: number): void => {
    // Кора ветви: округляем до вокселя и не дублируем (ветвь может идти под углом)
    barkVoxels.push({ x: Math.round(x), y: Math.round(y), z: Math.round(z) });
  };

  for (let f = 0; f < floors; f++) {
    const baseY = startY + (f * Math.max(1, t.trunkH - startY)) / Math.max(1, floors);
    const primaries = b.primary - (floors > 1 && f > 0 ? 1 : 0);
    for (let i = 0; i < primaries; i++) {
      const r1 = hash2D(t.seed + i * 7, f * 13 + 1, 0x51A);
      const r2 = hash2D(t.seed + i * 11, f * 17 + 3, 0x77B);
      const r3 = hash2D(t.seed + i * 5, f * 19 + 5, 0x1C3);

      // Азимут: равномерно по кругу + разброс, чтобы крона не была звёздочкой
      const ang = (i / primaries) * Math.PI * 2 + (r1 - 0.5) * 1.1 + t.seed * 0.0007;
      const len = b.len[0] + (b.len[1] - b.len[0]) * r2;
      // Масштаб длины: крона задаёт габарит, ветвь не должна вылезать за него
      const lenK = Math.min(1.35, Math.max(0.6, t.crownR / 2.6));
      const L = len * lenK;

      // Шаг ветви: 3 сегмента, каждый со своим подъёмом → ломаная, не прямая
      const SEG = 3;
      const riseStep = b.rise + (r3 - 0.5) * 0.35;
      let cx = 0;
      let cy = baseY;
      let cz = 0;
      for (let s = 1; s <= SEG; s++) {
        const u = s / SEG;
        // Изгиб: линейный подъём + провис/дуга на конце
        const dy = riseStep * (L / SEG) + b.droop * (u * u) * (b.droop > 0 ? -1 : 0) * (L / SEG);
        cx += Math.cos(ang) * (L / SEG);
        cz += Math.sin(ang) * (L / SEG);
        cy += dy;

        // Кора: каждый воксель по пути (шаг ≤ 1 блока, иначе ветвь рвётся)
        const steps = Math.max(1, Math.ceil(Math.hypot(Math.cos(ang) * (L / SEG), dy, Math.sin(ang) * (L / SEG))));
        for (let k = 1; k <= steps; k++) {
          const kk = k / steps;
          pushBark(
            cx - Math.cos(ang) * (L / SEG) * (1 - kk),
            cy - dy * (1 - kk),
            cz - Math.sin(ang) * (L / SEG) * (1 - kk),
          );
        }

        // Пучок листвы в узле: на конце ветви крупнее
        const clumpR = (b.clumpR[0] + (b.clumpR[1] - b.clumpR[0]) * u) * lenK;
        limbs.push({
          x: cx,
          y: cy,
          z: cz,
          thick: 0,
          level: 0,
          clump: 0.7 + 0.3 * u,
          clumpR,
          sway: 0.45 + 0.55 * u,
        });
      }

      // Вторичные ветви — от конца первичной
      const sec = b.secondary;
      if (sec > 0) {
        for (let j = 0; j < sec; j++) {
          const r4 = hash2D(t.seed + i * 23 + j, 7, 0x3D9);
          const ang2 = ang + (j === 0 ? 1 : -1) * (0.5 + r4 * 0.5);
          const L2 = (b.len2[0] + (b.len2[1] - b.len2[0]) * r4) * lenK;
          const SEG2 = 2;
          let sx = cx;
          let sy = cy;
          let sz = cz;
          for (let s = 1; s <= SEG2; s++) {
            const u = s / SEG2;
            const dy = (b.rise2 + (r4 - 0.5) * 0.3) * (L2 / SEG2);
            const px = sx;
            const py = sy;
            const pz = sz;
            sx += Math.cos(ang2) * (L2 / SEG2);
            sz += Math.sin(ang2) * (L2 / SEG2);
            sy += dy;
            const steps = Math.max(1, Math.ceil(Math.hypot(L2 / SEG2, dy)));
            for (let k = 1; k <= steps; k++) {
              const kk = k / steps;
              pushBark(px + (sx - px) * kk, py + (sy - py) * kk, pz + (sz - pz) * kk);
            }
            const clumpR = b.clumpR[0] * 0.85 * lenK * (0.85 + 0.3 * u);
            limbs.push({ x: sx, y: sy, z: sz, thick: 0, level: 1, clump: 0.8, clumpR, sway: 0.8 + 0.2 * u });
          }
        }
      }
    }
  }

  // Шапка: пучок на вершине ствола + пара пучков чуть ниже по бокам —
  // без них верх кроны получается плоским.
  const topY = t.trunkH + t.crownH * 0.55;
  limbs.push({
    x: t.leanX * t.trunkH,
    y: topY,
    z: t.leanZ * t.trunkH,
    thick: 0,
    level: 0,
    clump: 1,
    clumpR: b.topClump * Math.min(1.25, Math.max(0.7, t.crownR / 2.6)),
    sway: 1,
  });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + t.seed * 0.001;
    const rr = t.crownR * 0.42;
    limbs.push({
      x: Math.cos(a) * rr,
      y: topY - t.crownH * 0.22,
      z: Math.sin(a) * rr,
      thick: 0,
      level: 0,
      clump: 0.9,
      clumpR: b.topClump * 0.72,
      sway: 0.95,
    });
  }

  return { limbs, barkVoxels, hasBranches: true };
}

/**
 * Воксель листвы в пучке? Пучок — эллипсоид, сплющенный/вытянутый по породе,
 * с выбитыми краями. Возвращает 0 (нет) или вес 0..1 (насколько «на краю» —
 * по нему в мешере можно делать просвет).
 */
export function clumpVoxel(
  dx: number,
  dy: number,
  dz: number,
  r: number,
  species: SpeciesId,
  seed: number,
): number {
  // Форма пучка по породе: у дуба приплюснутый, у ясеня вытянутый вверх,
  // у сосны — плоский «зонтик».
  let sy = 1;
  let sxz = 1;
  if (species === 'oak' || species === 'linden') {
    sy = 0.78;
    sxz = 1.06;
  } else if (species === 'ash' || species === 'birch') {
    sy = 1.15;
    sxz = 0.86;
  } else if (species === 'pine') {
    sy = 0.5;
    sxz = 1.15;
  } else if (species === 'sakura') {
    sy = 0.62;
    sxz = 1.12;
  }

  const q = Math.hypot(dx / (r * sxz), dy / (r * sy), dz / (r * sxz));
  if (q > 1) return 0;

  // Рваный край: чем ближе к границе эллипсоида, тем больше шанс просвета.
  // Это и даёт «листву», а не «шар из блоков».
  if (q > 0.62) {
    const h = hash2D(Math.round(dx * 13 + seed * 0.01), Math.round(dz * 17 + dy * 7), 0x9B1);
    const edge = (q - 0.62) / 0.38; // 0..1
    if (h < edge * 0.55) return 0;
  }
  return 1 - q * 0.35;
}
