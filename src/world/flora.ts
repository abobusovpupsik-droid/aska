/**
 * Флора — подлесок: трава, цветы, кусты, грибы.
 *
 * Почему отдельный модуль и отдельные InstancedMesh, а не блоки в вокселях:
 *
 *  - Столбик травы — это НЕ куб. В воксельном меше он занял бы целый блок,
 *    перекрыл бы свет и AO и превратил бы лес в «стог». Настоящий подлесок —
 *    скрещённые квады: две пересекающиеся плоскости, у которых нет толщины.
 *  - Плотность. На чанк 32×32 приходится ~6000 экземпляров травы. Отдельные
 *    Mesh на каждый — это 6000 draw call'ов. InstancedMesh рисует весь чанк
 *    одним вызовом (2 вызова с LOD), а матрицы считаются один раз.
 *  - Стоимость на CPU. Позиция каждого кустика — чистая функция (x, z, seed),
 *    поэтому чанк можно собрать где угодно и когда угодно, без состояния.
 *
 * Нормали. У скрещённых квадов нормаль плоскости смотрит вбок, и при
 * освещении солнцем кустик темнеет с одной стороны и вспыхивает с другой —
 * «наждачка». Для растительности нормаль принудительно поднимается вверх
 * (SOFT_NORMAL): лист ловит свет как горизонтальная поверхность. Плюс шейдер
 * разворачивает нормаль по gl_FrontFacing — иначе квады, видимые с обратной
 * стороны, получают инвертированный N·L и читаются чёрными треугольниками.
 *
 * LOD. Кольцо LOD_RADIUS_FULL (в чанках) — полная геометрия, дальше — только
 * цвет: те же инстансы, но геометрия из одного квада, без цветов и без
 * мелких видов (цветы, грибы). На дистанции отдельная травинка всё равно
 * меньше пикселя.
 */

import * as THREE from 'three';
import { hash2D } from './noise';
import { moistureAt } from './trees';
import type { TerrainGenerator } from './TerrainGenerator';

/** Виды подлеска. Порядок = порядок в атласе флоры. */
export type FloraKind =
  | 'grassLow'
  | 'grassMid'
  | 'grassTall'
  | 'flowerRed'
  | 'flowerYellow'
  | 'flowerBlue'
  | 'mushroom'
  | 'bush';

/**
 * Виды в порядке атласа.
 *
 * Переработка по замечанию пользователя: лес был «слишком красочным» — цветов
 * почти столько же, сколько травы. Теперь ровно 35% цветов (включая грибы) и
 * 65% травы, а трава — трёх видов по высоте (низкая/средняя/высокая), чтобы
 * луг не выглядел одним стриженым газоном.
 *
 * `bush` оставлен в атласе (занимает тайл), но в лесу больше не сажается —
 * его роль играет высокая трава.
 */
export const FLORA_KINDS: FloraKind[] = [
  'grassLow',
  'grassMid',
  'grassTall',
  'flowerRed',
  'flowerYellow',
  'flowerBlue',
  'mushroom',
  'bush',
];

/** Доля цветов+грибов среди всей поставленной флоры. Трава = 1 - это. */
export const FLOWER_SHARE = 0.35;

/** Радиус полной геометрии, в чанках. Дальше — LOD «только цвет». */
export const LOD_RADIUS_FULL = 2;

/**
 * Мягкая нормаль растительности: не строго вверх (это выглядело бы мертвенно
 * плоским), а с небольшим наклоном — лист слегка «дышит» на свету.
 */
const SOFT_NORMAL = new THREE.Vector3(0.12, 0.98, 0.08).normalize();

/** Один экземпляр флоры на местности */
export interface FloraInstance {
  kind: FloraKind;
  /** мировая позиция основания */
  x: number;
  y: number;
  z: number;
  /** поворот вокруг Y, радианы */
  rot: number;
  /** масштаб (высота кустика в блоках для травы/цветов) */
  scale: number;
  /** сдвиг оттенка [-1..1] — чтобы поле не было одного цвета */
  tint: number;
}

/**
 * Сколько флоры сажать в колонке и какой.
 *
 * Плотность по биомам (moisture): трава — влажные биомы, кактусы/сухостой —
 * пустыня. Требование: «густо в травяных биомах, реже в пустыне и горах».
 * Поэтому базовая плотность умножается на moisture и падает с высотой:
 * выше линии леса трава редеет естественно.
 */
function densityFor(moisture: number, height: number, seaLevel: number): number {
  if (height <= seaLevel) return 0; // под водой флоры нет
  // НА ПЕСКЕ НИЧЕГО НЕ РАСТЁТ. Пользователь заметил: на пляже трава выглядит
  // неуместно. Раньше там стоял минимум 0.26 плотности — теперь 0.
  // Песок определяется по влажности почвы: у нас она падает к пляжу и в
  // пустынных биомах ниже 0.24; граница 0.28 оставляет траву только на земле.
  if (moisture < 0.28) return 0;
  // 0.26 в сухой земле … 1.0 во влажном лугу
  const wet = 0.26 + 0.74 * Math.min(1, Math.max(0, (moisture - 0.28) / 0.42));
  // выше 24 блоков трава редеет (предгорья, ельники — там мхи и камни)
  const alt = height > 24 ? Math.max(0.18, 1 - (height - 24) / 12) : 1;
  return wet * alt;
}

/** Выбрать вид по влажности и высоте — детерминированно по хэшу */
/**
 * Выбрать вид по влажности и высоте — детерминированно по хэшу.
 *
 * Пропорция жёсткая: 65% травы (три вида по высоте) и 35% цветов, из которых
 * часть — грибы. Грибы тянутся к влажным и тенистым местам, цветы — к лугам,
 * поэтому доля внутри «цветочных» 35% зависит от влажности, а сама граница
 * 65/35 — нет.
 */
function pickKind(r: number, moisture: number, height: number, seaLevel: number): FloraKind | null {
  const lush = densityFor(moisture, height, seaLevel);
  if (r > lush) return null;
  if (height <= seaLevel + 1) return null; // у самой воды — голая кромка

  const r2 = hash2D(Math.floor(r * 100000), 7, 0x1234);

  // --- 65% ТРАВА: три вида по высоте ---
  if (r2 < 1 - FLOWER_SHARE) {
    // внутри травы: низкая 40%, средняя 40%, высокая 20%
    const g = hash2D(Math.floor(r * 77777), 11, 0x5A5A);
    if (g < 0.4) return 'grassLow';
    if (g < 0.8) return 'grassMid';
    return 'grassTall';
  }

  // --- 35% ЦВЕТЫ И ГРИБЫ ---
  // В сухом месте цветов мало, грибов почти нет; во влажном — наоборот.
  const wet = moisture >= 0.34;
  const f = hash2D(Math.floor(r * 33331), 13, 0xC0FFEE);
  if (wet) {
    // влажный луг: 22% красные, 24% жёлтые, 22% синие, 32% грибы
    if (f < 0.22) return 'flowerRed';
    if (f < 0.46) return 'flowerYellow';
    if (f < 0.68) return 'flowerBlue';
    return 'mushroom';
  }
  // сухо: цветы есть, грибов почти нет (12%)
  if (f < 0.34) return 'flowerRed';
  if (f < 0.62) return 'flowerYellow';
  if (f < 0.88) return 'flowerBlue';
  return 'mushroom';
}

/**
 * Собрать экземпляры флоры для прямоугольника мира [x0,x1) × [z0,z1).
 *
 * Чистая функция от (координаты, seed): одинакова для чанка и для его
 * пересборки после правки игрока. Никакого состояния — это важно, потому что
 * чанк может быть выгружен и загружен заново.
 */
export function floraInRect(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  seed: number,
  seaLevel: number,
  heightAt: (x: number, z: number) => number,
  /** Тип поверхности колонки: на песке флора не сажается вовсе. */
  groundAt?: (x: number, z: number) => 'sand' | 'grass' | 'stone' | 'other',
  /**
   * Множитель плотности 0..1 из настроек графики. Применяется К СЛОТАМ до
   * генерации экземпляров: 0.5 — сажаем только половину, а не «режем готовый
   * список», иначе мы всё равно платим за генерацию отброшенного.
   */
  density = 1,
): FloraInstance[] {
  const out: FloraInstance[] = [];
  for (let x = Math.floor(x0); x < x1; x++) {
    for (let z = Math.floor(z0); z < z1; z++) {
      const h = heightAt(x, z);
      if (h <= seaLevel) continue;
      // Песок и камень — без травы и цветов. Это не «вкус», а грубая ошибка
      // прежней версии: на пляже стоял лес травы.
      if (groundAt && groundAt(x, z) !== 'grass') continue;
      const m = moistureAt(x, z, seed);

      // 4 слота на колонку: трава растёт пучками, а не по одной травинке.
      // Шаг 0.5 блока со сдвигом на хэше — без сетки, но плотно.
      // Плотность: 4 слота на колонку при 1.0. При 0.45 остаётся 2 слота —
      // луг редеет, но не превращается в проплешину.
      const slots = Math.max(1, Math.round(4 * Math.max(0.15, density)));
      for (let s = 0; s < slots; s++) {
        const rx = hash2D(x * 4 + s, z, seed ^ 0xA1);
        const rz = hash2D(x, z * 4 + s, seed ^ 0xB7);
        const rr = hash2D(x * 7 + s, z * 3, seed ^ 0xC3);

        const kind = pickKind(rr, m, h, seaLevel);
        if (!kind) continue;

        // смещение внутри блока — убирает «квадратную» сетку
        const px = x + rx;
        const pz = z + rz;

        // Высота кустика. Три вида травы — три разных диапазона: низкая
        // (косят/вытаптывают) 0.30..0.5, средняя 0.55..0.8, высокая 0.9..1.25.
        // Плюс небольшой разброс внутри вида, чтобы поле не было «по линейке».
        const jitter = hash2D(x + s, z * 2, seed ^ 0xD1);
        let scale: number;
        // Трава ниже и тоньше (та же жалоба «слишком яркая / лезет в кадр»):
        // высота уменьшена примерно на 20 %, у высокой — и разброс поменьше.
        if (kind === 'grassLow') scale = 0.24 + jitter * 0.16;
        else if (kind === 'grassMid') scale = 0.44 + jitter * 0.20;
        else if (kind === 'grassTall') scale = 0.72 + jitter * 0.26;
        else if (kind === 'bush') scale = 0.5 + hash2D(x * 2, z + s, seed ^ 0xD9) * 0.6;
        else if (kind === 'mushroom') scale = 0.22 + hash2D(x, z + s, seed ^ 0xE1) * 0.2;
        else scale = 0.45 + hash2D(x + s * 3, z, seed ^ 0xE7) * 0.35;

        out.push({
          kind,
          x: px,
          y: h + 1,
          z: pz,
          rot: hash2D(x + s * 11, z + s * 7, seed ^ 0xF3) * Math.PI * 2,
          scale,
          tint: hash2D(x * 3 + s, z * 5, seed ^ 0x1F) * 0.1 - 0.05,  // слабый шум ±0.05, биомный tint задаётся шейдером
        });
      }
    }
  }
  return out;
}

/**
 * Геометрия скрещённых квадов.
 *
 * Два квада под 90°, у каждого две стороны — итого 8 треугольников.
 * Центр основания в (0,0,0), высота 1.0 (масштабируется матрицей).
 *
 * Зачем обе стороны: если рисовать только лицевую, камера, обойдя кустик,
 * видит пустоту. Backface culling выключен, а шейдер разворачивает нормаль
 * по gl_FrontFacing, поэтому изнанка не чернеет.
 */
export function makeCrossGeometry(quads: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let q = 0; q < quads; q++) {
    const a = (q / quads) * Math.PI; // 0, 90° для двух квадов
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const hw = 0.5; // половина ширины
    // четыре угла квада
    const corners: Array<[number, number]> = [
      [-hw, 0], [hw, 0], [hw, 1], [-hw, 1],
    ];
    const base = positions.length / 3;
    for (const [cx, cy] of corners) {
      positions.push(cx * ca, cy, cx * sa);
      normals.push(0, 1, 0);
      uvs.push((cx / hw) * 0.5 + 0.5, cy);
    }
    // обе стороны
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    indices.push(base + 2, base + 1, base, base + 3, base + 2, base);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  return g;
}

/** Геометрия для LOD: один квад, без изнанки — на дистанции её не видно. */
export function makeBillboardGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([
      -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0,
    ], 3),
  );
  g.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3),
  );
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

export { SOFT_NORMAL };
