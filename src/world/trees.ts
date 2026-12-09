/**
 * ДЕРЕВЬЯ (Б-3.5): 5 типов, джиттер, рощи.
 *
 * Ключевое архитектурное решение: деревья НЕ живут в `blockAt`.
 * Раньше `blockAt` на каждый воксель сканировал 5×5 колонок соседей, чтобы понять
 * «не крона ли это» — это давало ~820k операций на чанк. Теперь деревья
 * штампуются ОТДЕЛЬНЫМ проходом (stampTrees) уже после генерации рельефа:
 * ~15 деревьев × ~200 вокселей кроны вместо 820k. Примерно в 270 раз дешевле.
 *
 * Детерминизм сохранён полностью: всё считается из hash2D(wx, wz, seed),
 * никакого состояния между вызовами.
 */
import { BlockId } from './BlockRegistry';
import { hash2D } from './noise';
import { CHUNK_SIZE } from '../utils/constants';

export type TreeKind = 'oak' | 'tall' | 'bush' | 'spruce' | 'sakura';

export interface TreeInstance {
  /** Мировая позиция ствола (может быть с джиттером в пределах колонки) */
  x: number;
  z: number;
  /** Нижний блок ствола (первый над землёй) */
  baseY: number;
  kind: TreeKind;
  /** Масштаб: множит высоту ствола и радиус кроны */
  scale: number;
  /** Поворот рисунка кроны (0..3) — чтобы одинаковые кроны не повторялись */
  rot: number;
  /** Высота ствола в блоках (уже с учётом scale) */
  trunkH: number;
  /** Радиус кроны в блоках (уже с учётом scale) */
  crownR: number;
  seed: number;
}

/** Профиль вида: базовая высота ствола, радиус кроны и как рисовать крону */
interface KindProfile {
  /** выбор по «высоте местности»: подходит ли колонка */
  fit: (h: number, moisture: number, seaLevel: number) => boolean;
  trunk: [number, number];
  crown: [number, number];
}

/** Рощи: медленный шум, повышающий локальную плотность — деревья группами, не сеткой. */
function groveDensity(wx: number, wz: number, seed: number): number {
  // 3 октавы низкой частоты: пятна рощ размером ~20–60 блоков
  const f1 = 0.021, f2 = 0.047, f3 = 0.11;
  const n =
    Math.sin((wx * f1 + wz * f1 * 0.7) + seed * 0.0013) * 0.5 +
    Math.sin((wx * f2 - wz * f2 * 1.3) + seed * 0.0021) * 0.3 +
    Math.sin((wx * f3 + wz * f3 * 0.9) + seed * 0.0037) * 0.2;
  // n ∈ [-1,1] → 0.35..1.0 (роща гуще, поляна реже, но никогда ровный «ноль»)
  return 0.55 + n * 0.45;
}

/** Влажность: второй медленный слой, определяет тип леса в местности */
export function moistureAt(wx: number, wz: number, seed: number): number {
  const f = 0.014;
  const n =
    Math.sin(wx * f + wz * f * 0.6 + seed * 0.0009) * 0.6 +
    Math.sin(wx * f * 2.7 - wz * f * 1.9 + seed * 0.0019) * 0.4;
  return n * 0.5 + 0.5; // 0..1
}

/**
 * Пороги подобраны по ФАКТИЧЕСКОМУ диапазону высот мира: 12..31 блоков
 * (замер по 128×128: 12 → 135 колонок, 20 → 1576, 28 → 348).
 * Первая версия требовала для ели h >= 32 — то есть НИКОГДА не срабатывала,
 * и елей в мире не было вообще. Теперь пороги делят реальный диапазон.
 */
const PROFILES: Record<TreeKind, KindProfile> = {
  // Дуб: низкие и средние места, широкий шатёр
  oak: { fit: (h, m, sea) => h > sea + 2 && h < 26 && m > 0.42, trunk: [4, 6], crown: [1.8, 2.4] },
  // Высокий тонкий: склоны повыше, узкий венчик на макушке
  tall: { fit: (h, _m, sea) => h >= 22 && h < 30 && h > sea + 2, trunk: [7, 11], crown: [1.2, 1.7] },
  // Пышный куст: поляны и опушки (средняя влажность)
  bush: { fit: (h, m, sea) => h > sea + 2 && h < 28 && m > 0.26 && m < 0.58, trunk: [2, 3], crown: [2.0, 2.6] },
  // Ель: самые высокие и сухие места (по высоте, не по влажности)
  spruce: { fit: (h, _m, sea) => h >= 25 && h > sea + 2, trunk: [6, 9], crown: [1.7, 2.4] },
  // Сакура: тёплые невысокие места, плоская «зонта»
  sakura: { fit: (h, m, sea) => h > sea + 2 && h < 24 && m > 0.62, trunk: [3, 5], crown: [2.2, 2.8] },
};

const KIND_ORDER: TreeKind[] = ['oak', 'tall', 'bush', 'spruce', 'sakura'];

/**
 * Есть ли дерево в этой колонке, и какое.
 * Возвращает null, если дерева нет. Джиттер позиции НЕ применяется здесь —
 * он применяется при штамповке (чтобы соседние колонки не «перехватывали» чужое дерево).
 */
export function treeAtColumn(
  wx: number,
  wz: number,
  seed: number,
  heightAt: (x: number, z: number) => number,
  seaLevel: number,
  waterLevelAt: (x: number, z: number) => number,
): TreeInstance | null {
  // ВАЖЕН ПОРЯДОК ОТСЕЧЕК. waterLevelAt дорогой: внутри lakeLevelAt с 64 шагами
  // спуска по градиенту. Поэтому сначала дёшево (высота, хэш), и только если
  // колонка реально претендует на дерево — спрашиваем воду.

  // 1) Дешёвая отсечка по высоте (heightAt кэшируется)
  const h = heightAt(wx, wz);
  if (h <= seaLevel + 2) return null; // пляж — деревьев нет

  // 2) Дешёвая стохастическая отсечка ДО расчёта рощи и влажности
  const r = hash2D(wx, wz, seed ^ 0x9e3779b9);
  // Максимально возможная плотность (роща=1) — по ней и отсекаем сразу
  const MAX_DENSITY = 0.026;
  if (r > MAX_DENSITY) return null;

  // 3) Теперь считаем рощу и влажность — только для ~2% колонок
  const grove = groveDensity(wx, wz, seed);
  const density = 0.055 * grove;
  if (r > density) return null;

  // 4) И только здесь — дорогая проверка воды
  if (waterLevelAt(wx, wz) >= h) return null; // затопленная колонка

  const m = moistureAt(wx, wz, seed);

  // Тип: из второго хэша, с учётом пригодности по высоте/влажности
  const r2 = hash2D(wx, wz, seed ^ 0x1234567);
  const candidates = KIND_ORDER.filter((k) => PROFILES[k].fit(h, m, seaLevel));
  if (candidates.length === 0) return null;
  const kind = candidates[Math.floor(r2 * candidates.length) % candidates.length];

  // Масштаб 0.85..1.2 — разная высота и ширина у каждого дерева
  const r3 = hash2D(wx, wz, seed ^ 0x5bf03635);
  const scale = 0.85 + r3 * 0.35;

  const p = PROFILES[kind];
  const trunkH = Math.max(2, Math.round((p.trunk[0] + (p.trunk[1] - p.trunk[0]) * r3) * scale));
  const crownR = (p.crown[0] + (p.crown[1] - p.crown[0]) * (1 - r3)) * scale;

  return {
    x: wx,
    z: wz,
    baseY: h + 1,
    kind,
    scale,
    rot: Math.floor(hash2D(wx, wz, seed ^ 0x777) * 4) % 4,
    trunkH,
    crownR,
    seed: (hash2D(wx, wz, seed ^ 0xabc) * 0x7fffffff) | 0,
  };
}

/** Рисует листву в форме, специфичной для вида. Возвращает true, если блок — листва. */
function crownAt(t: TreeInstance, dx: number, dy: number, dz: number): boolean {
  // dx,dz — смещение от ствола по осям; dy — над основанием ствола
  const ax = Math.abs(dx);
  const az = Math.abs(dz);
  const r = t.crownR;
  // поворот рисунка: для «квадратных» крон меняем оси местами
  const rx = t.rot % 2 === 0 ? ax : az;
  const rz = t.rot % 2 === 0 ? az : ax;
  // рваный край: псевдослучайный сдвиг по позиции, чтобы крона не была идеальным шаром
  const jitter = ((hash2D(t.x + dx * 7 + t.rot, t.z + dz * 13, t.seed) * 0.5)) * 0.9;

  switch (t.kind) {
    case 'oak': {
      // Шатёр: широкая нижняя «юбка» + более узкий верх.
      // Нижняя граница не ниже dy=2 — крона не должна лежать на земле.
      const top = t.trunkH;
      if (dy < Math.max(2, top - 2)) return false;
      const w = r + jitter;
      if (dy === top - 1 || dy === top) return rx <= w && rz <= w && rx + rz <= Math.ceil(w * 1.45);
      if (dy === top + 1) return rx <= Math.ceil(w * 0.65) && rz <= Math.ceil(w * 0.65);
      if (dy === top + 2) return rx === 0 && rz === 0;
      return false;
    }
    case 'tall': {
      // Узкий венчик у самой макушки, 3 слоя
      const top = t.trunkH;
      const d = top - dy;
      if (d < 0 || d > 2) return false;
      const w = r * (d === 0 ? 1.25 : d === 1 ? 0.9 : 0.45) + jitter * 0.5;
      return rx <= w && rz <= w && rx + rz <= Math.ceil(w * 1.5);
    }
    case 'bush': {
      // Пышная крона, но НЕ от земли: нижние 2 блока — чистый ствол,
      // иначе листва ложится на дёрн и «пятнает» газон дырами листвы.
      const top = t.trunkH;
      if (dy < 2 || dy > top + 1) return false;
      const cy = (top + 1) * 0.5;
      const dyc = dy - cy;
      const w = r * Math.sqrt(Math.max(0, 1 - (dyc / (top * 0.9 + 1)) ** 2)) + jitter;
      if (w <= 0) return false;
      // рыхлость: выбиваем часть блоков по хэшу — рваный край
      const hole = hash2D(t.x + dx * 31, t.z + dz * 17 + dy * 5, t.seed ^ 0x55) < 0.14;
      if (hole) return false;
      return rx <= w && rz <= w && rx * rx + rz * rz <= w * w * 1.15;
    }
    case 'spruce': {
      // Конус: радиус убывает кверху, каждый уровень — кольцо с пропусками
      const top = t.trunkH + 1;
      if (dy < Math.floor(t.trunkH * 0.35) || dy > top) return false;
      const tNorm = (top - dy) / (top - Math.floor(t.trunkH * 0.35)); // 0 сверху, 1 снизу
      const levelR = Math.max(0.6, r * (1 - tNorm));
      if (dy % 2 === 1 && tNorm < 0.85) {
        // чередующиеся уровни уже — «лапы» ели
        return rx <= levelR * 0.7 && rz <= levelR * 0.7 && rx + rz <= Math.ceil(levelR);
      }
      return rx <= levelR && rz <= levelR && rx + rz <= Math.ceil(levelR * 1.35);
    }
    case 'sakura': {
      // Плоская «зонта»: 2 слоя, широко но не на земле
      const top = Math.max(3, t.trunkH);
      if (dy !== top && dy !== top + 1) return false;
      const w = r + jitter * 0.8;
      return rx <= w && rz <= w && rx * rx + rz * rz <= w * w;
    }
  }
}

/** Листва какого типа — для выбора тайла (сакура розовая) */
export function isSakura(t: TreeKind): boolean {
  return t === 'sakura';
}

/**
 * Штампует все деревья, которые пересекают прямоугольник [x0,x1)×[z0,z1).
 * Вызывается ОДИН раз на колонну чанка после генерации рельефа.
 *
 * @param put (wx, wy, wz, id, replaceAirOnly) — записать блок
 */
/**
 * Минимальная дистанция между стволами.
 *
 * Ключевое требование: кроны НЕ должны смыкаться. Если два дерева стоят ближе,
 * чем (crownA + crownB + 1), их листва сливается в сплошной полог, и земля
 * сверху выглядит сплошным ковром листвы — «газон» на самом деле крыша крон.
 * Отсюда минимум 5: самая широкая крона 2.6 + 0.5 джиттера + 1 зазор.
 */
const MIN_TREE_DIST = 5;

export function stampTrees(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  seed: number,
  heightAt: (x: number, z: number) => number,
  seaLevel: number,
  waterLevelAt: (x: number, z: number) => number,
  put: (wx: number, wy: number, wz: number, id: number) => void,
): void {
  // Радиус поиска: максимальный радиус кроны (bush до 3.8*1.2 ≈ 4.6) + джиттер + запас.
  const REACH = 6;
  const maxCrown = 5;

  const sx = Math.floor(x0) - REACH;
  const sz = Math.floor(z0) - REACH;
  const ex = Math.ceil(x1) + REACH;
  const ez = Math.ceil(z1) + REACH;

  for (let wx = sx; wx < ex; wx++) {
    for (let wz = sz; wz < ez; wz++) {
      // Ранний пропуск: если колонка дальше maxCrown от прямоугольника,
      // её дерево (или крона) физически не достанет до целевой области.
      const dxOut = wx < x0 ? x0 - wx : wx >= x1 ? wx - x1 + 1 : 0;
      const dzOut = wz < z0 ? z0 - wz : wz >= z1 ? wz - z1 + 1 : 0;
      if (dxOut > maxCrown || dzOut > maxCrown) continue;

      const t = treeAtColumn(wx, wz, seed, heightAt, seaLevel, waterLevelAt);
      if (!t) continue;

      // Отсев слишком близких деревьев: оставляем то, чей хэш «сильнее».
      // Так как отсев ДЕТЕРМИНИРОВАН и симметричен, результат не зависит от
      // порядка обхода и совпадает на границах чанков.
      let tooClose = false;
      for (let dx = -MIN_TREE_DIST; dx <= MIN_TREE_DIST && !tooClose; dx++) {
        for (let dz = -MIN_TREE_DIST; dz <= MIN_TREE_DIST && !tooClose; dz++) {
          if (dx === 0 && dz === 0) continue;
          if (dx * dx + dz * dz > MIN_TREE_DIST * MIN_TREE_DIST) continue;
          const nx = wx + dx, nz = wz + dz;
          const nt = treeAtColumn(nx, nz, seed, heightAt, seaLevel, waterLevelAt);
          if (!nt) continue;
          // «Побеждает» ближайший к (0,0) по детерминированному сравнению
          const mine = hash2D(wx, wz, seed ^ 0xBEEF);
          const theirs = hash2D(nx, nz, seed ^ 0xBEEF);
          if (theirs > mine || (theirs === mine && (nz < wz || (nz === wz && nx < wx)))) {
            tooClose = true;
          }
        }
      }
      if (tooClose) continue;

      // Джиттер ствола: смещение до ±0.5 блока → «ствол не по сетке»
      const jx = (hash2D(wx, wz, seed ^ 0x31) - 0.5) * 0.9;
      const jz = (hash2D(wx, wz, seed ^ 0x73) - 0.5) * 0.9;
      const tx = Math.round(t.x + jx);
      const tz = Math.round(t.z + jz);

      // ВАЖНО: блоки дерева ставим ТОЛЬКО выше местной поверхности.
      // Иначе ствол соседа (или крона) ложится прямо на дёрн — и на газоне
      // появляются «пятна» чужой текстуры. Это и было причиной артефакта.
      const putSafe = (px: number, py: number, pz: number, id: number): void => {
        const groundH = heightAt(px, pz);
        if (py <= groundH) return;              // в землю и на её уровень — нельзя
        // Листва не должна висеть в первом блоке над дёрном: на газоне это читается
        // как «пятна» чужой текстуры. Ствол — можно (это его законное место).
        if (id !== BlockId.Log && py === groundH + 1) return;
        put(px, py, pz, id);
      };

      // Ствол
      for (let i = 0; i < t.trunkH; i++) putSafe(tx, t.baseY + i, tz, BlockId.Log);

      // Крона
      const R = Math.ceil(t.crownR) + 2;
      for (let dy = 0; dy <= t.trunkH + 3; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          for (let dz = -R; dz <= R; dz++) {
            if (dx === 0 && dz === 0 && dy < t.trunkH) continue; // ствол уже поставлен
            if (!crownAt(t, dx, dy, dz)) continue;
            putSafe(tx + dx, t.baseY + dy, tz + dz, isSakura(t.kind) ? BlockId.LeavesSakura : BlockId.Leaves);
          }
        }
      }
    }
  }
  void maxCrown;
  void CHUNK_SIZE;
}
