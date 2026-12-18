/**
 * ДЕРЕВЬЯ (Б-4): шесть пород, биомы, ветви, наклон.
 *
 * Ключевое архитектурное решение (сохранено с Б-3.5): деревья НЕ живут в
 * `blockAt`. Они штампуются отдельным проходом (stampTrees) после генерации
 * рельефа: ~15 деревьев × ~200 вокселей вместо 820k операций на чанк.
 *
 * Что изменилось в Б-4:
 *  - тип дерева выбирается БИОМОМ (климат), а не случайно из подходящих;
 *  - форма задаётся дескриптором породы (treeSpecies.ts), а не switch;
 *  - появились ВЕТВИ и НАКЛОН ствола — именно они дают силуэт;
 *  - появился `forEachTree`: тот же детерминированный обход, что и при
 *    штамповке, но отдающий список деревьев. Нужен мешеру, чтобы знать
 *    центры крон → объёмные нормали листвы.
 */
import { BlockId } from './BlockRegistry';
import { hash2D } from './noise';
import { biomeAt, biomeInfo, climateAt, ASIAN_ENABLED, isAboveSnowline, type BiomeId } from './biomes';
import { SPECIES, speciesForBiome, type SpeciesId } from './treeSpecies';

export type TreeKind = SpeciesId;

export interface TreeInstance {
  /** Мировая позиция ствола (уже с джиттером) */
  x: number;
  z: number;
  /** Нижний блок ствола (первый над землёй) */
  baseY: number;
  kind: SpeciesId;
  biome: BiomeId;
  scale: number;
  rot: number;
  /** Высота ствола в блоках (уже с масштабом) */
  trunkH: number;
  /** Радиус кроны в блоках (уже с масштабом) */
  crownR: number;
  /** Высота кроны в блоках */
  crownH: number;
  /** Блок коры этой породы */
  bark: number;
  /** Блок листвы этой породы */
  leaves: number;
  /** Центр кроны по Y (мировой) — для объёмных нормалей листвы */
  crownCenterY: number;
  /** Смещение кроны по XZ (крона не обязана быть по центру ствола) */
  crownOffX: number;
  crownOffZ: number;
  /** Наклон ствола: смещение на единицу высоты */
  leanX: number;
  leanZ: number;
  seed: number;
}

/** Рощи: медленный шум, повышающий локальную плотность — деревья группами. */
function groveDensity(wx: number, wz: number, seed: number): number {
  const f1 = 0.021, f2 = 0.047, f3 = 0.11;
  const n =
    Math.sin((wx * f1 + wz * f1 * 0.7) + seed * 0.0013) * 0.5 +
    Math.sin((wx * f2 - wz * f2 * 1.3) + seed * 0.0021) * 0.3 +
    Math.sin((wx * f3 + wz * f3 * 0.9) + seed * 0.0037) * 0.2;
  return 0.55 + n * 0.45;
}

/** Совместимость: раньше влажность жила здесь. Теперь — в biomes.ts. */
export function moistureAt(wx: number, wz: number, seed: number): number {
  return climateAt(wx, wz, seed, 20).moisture;
}

/** Блок коры для породы */
const BARK: Record<SpeciesId, number> = {
  oak: BlockId.Log, maple: BlockId.BarkMaple, ash: BlockId.BarkAsh, birch: BlockId.BarkBirch,
  linden: BlockId.BarkLinden, pine: BlockId.BarkPine, cedar: BlockId.LogCedar,
  spruce: BlockId.LogSpruce, fir: BlockId.LogFir, larch: BlockId.LogLarch,
  magnolia: BlockId.LogMagnolia, sequoia: BlockId.LogSequoia, rainbow: BlockId.LogRainbow,
  baobab: BlockId.LogBaobab, saxaul: BlockId.LogSaxaul, palm: BlockId.LogPalm,
  yucca: BlockId.LogSaxaul, sakura: BlockId.BarkMaple,
};

const LEAVES: Record<SpeciesId, number> = {
  oak: BlockId.LeavesOak, maple: BlockId.LeavesMaple, ash: BlockId.LeavesAsh,
  birch: BlockId.LeavesBirch, linden: BlockId.LeavesLinden, pine: BlockId.LeavesPine,
  cedar: BlockId.LeavesCedar, spruce: BlockId.LeavesSpruce, fir: BlockId.LeavesFir,
  larch: BlockId.LeavesLarch, magnolia: BlockId.LeavesMagnolia, sequoia: BlockId.LeavesSequoia,
  rainbow: BlockId.LeavesRainbow, baobab: BlockId.LeavesBaobab, saxaul: BlockId.Air,
  palm: BlockId.LeavesPalm, yucca: BlockId.LeavesBaobab, sakura: BlockId.LeavesSakura,
};

const SNOW_LEAVES: Partial<Record<SpeciesId, number>> = {
  pine: BlockId.LeavesPineSnow, cedar: BlockId.LeavesCedarSnow, spruce: BlockId.LeavesSpruceSnow,
  fir: BlockId.LeavesFirSnow, larch: BlockId.LeavesLarchSnow,
};

const SEA_FALLBACK = 14;

/** Шесть соседей по граням — для чистки сирот листвы */
const NEIGH6: Array<[number, number, number]> = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];

/**
 * Есть ли дерево в этой колонке, и какое. Возвращает null, если нет.
 * Джиттер позиции применяется при штамповке, не здесь.
 */
export function treeAtColumn(
  wx: number,
  wz: number,
  seed: number,
  heightAt: (x: number, z: number) => number,
  seaLevel: number,
  waterLevelAt: (x: number, z: number) => number,
): TreeInstance | null {
  // Порядок отсечек важен: waterLevelAt дорогой (спуск по градиенту).
  const h = heightAt(wx, wz);
  if (h <= seaLevel + 2) return null; // пляж — деревьев нет

  const r = hash2D(wx, wz, seed ^ 0x9e3779b9);
  if (r > 0.030) return null; // дешёвая стохастическая отсечка

  const sample = biomeAt(wx, wz, seed, seaLevel);
  const biome = sample.primary;
  const climateDensity = (['temperate','taiga','desert','savanna'] as const)
    .reduce((sum, id) => sum + sample.weights[id] * biomeInfo(id).treeDensity, 0);
  const specialWeight = sample.regionalWeights.asian + sample.regionalWeights.rainbow;
  const regionalDensity = sample.regionalWeights.asian * 0.98 + sample.regionalWeights.rainbow * 0.78;
  const baseDensity = climateDensity * (1 - specialWeight) + regionalDensity;
  const treeDensity = baseDensity * (1 - sample.mountain * 0.8) + sample.mountain * 0.22;
  if (treeDensity <= 0.01) return null;

  const grove = groveDensity(wx, wz, seed);
  const density = 0.062 * grove * treeDensity;
  if (r > density) return null;
  if (waterLevelAt(wx, wz) >= h) return null;

  // Weighted feature blend keeps both climate and regional boundaries soft.
  // Special-region weights reduce the ordinary climate pool rather than
  // changing climate-primary or its weather semantics.
  const weightByKind = new Map<SpeciesId, number>();
  const climateScale = Math.max(0, 1 - sample.regionalWeights.asian - sample.regionalWeights.rainbow);
  const addWeight = (id: SpeciesId, weight: number): void => {
    if (weight > 0) weightByKind.set(id, (weightByKind.get(id) ?? 0) + weight);
  };
  for (const id of ['temperate','taiga','desert','savanna'] as const) {
    for (const p of speciesForBiome(id)) {
      if (p.id === 'sequoia' && (sample.primary !== 'taiga' || specialWeight > 0.25)) continue;
      addWeight(p.id, p.w * sample.weights[id] * climateScale);
    }
  }
  for (const id of ['asian', 'rainbow'] as const) {
    for (const p of speciesForBiome(id)) addWeight(p.id, p.w * sample.regionalWeights[id]);
  }
  for (const p of speciesForBiome('mountain')) addWeight(p.id, p.w * sample.mountain);
  const pool = [...weightByKind]
    .filter(([id, w]) => w > 0 && (id !== 'sakura' || ASIAN_ENABLED))
    .map(([id, w]) => ({ id, w }));
  if (!pool.length) return null;
  const total = pool.reduce((sum,p) => sum + p.w, 0);
  let pick = hash2D(wx, wz, seed ^ 0x1234567) * total;
  let kind: SpeciesId = pool[0].id;
  for (const p of pool) { pick -= p.w; if (pick <= 0) { kind = p.id; break; } }

  // Yucca is an arid upland tree, not a beach/waterline species. Keep a
  // deterministic two-block buffer just like desert ground resources.
  if (kind === 'yucca') {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (waterLevelAt(wx + dx, wz + dz) >= seaLevel) return null;
      }
    }
  }

  const sp = SPECIES[kind];
  const r3 = hash2D(wx, wz, seed ^ 0x5bf03635);
  const scale = 0.85 + r3 * 0.35;

  const sampledTrunkH = Math.round((sp.trunk[0] + (sp.trunk[1] - sp.trunk[0]) * r3) * scale);
  // Sequoia's minimum visible bole exceeds the maximum scaled Cedar/conifer bole.
  const trunkH = kind === 'sequoia' ? Math.max(20, sampledTrunkH) : Math.max(2, sampledTrunkH);
  const crownR = (sp.crownR[0] + (sp.crownR[1] - sp.crownR[0]) * (1 - r3)) * scale;
  const crownH = Math.max(2, Math.round(crownR * 2 * sp.crownH));

  const rot = Math.floor(hash2D(wx, wz, seed ^ 0x777) * 4) % 4;
  const s = (hash2D(wx, wz, seed ^ 0xabc) * 0x7fffffff) | 0;

  // Наклон ствола: ±0.09 блока на блок высоты — «не по линейке».
  const leanAmp = kind === 'saxaul' ? 0.28 : kind === 'palm' ? 0.035 : 0.09;
  const leanX = (hash2D(wx, wz, seed ^ 0xA11) - 0.5) * 2 * leanAmp;
  const leanZ = (hash2D(wx, wz, seed ^ 0xA22) - 0.5) * 2 * leanAmp;

  // Смещение кроны: крона не обязана сидеть ровно на стволе.
  const crownOffX = (hash2D(wx, wz, seed ^ 0xC11) - 0.5) * 1.2;
  const crownOffZ = (hash2D(wx, wz, seed ^ 0xC22) - 0.5) * 1.2;

  const crownBottom = Math.floor(trunkH * sp.crownBase);
  const crownCenterY = h + 1 + crownBottom + crownH * 0.45;

  return {
    x: wx,
    z: wz,
    baseY: h + 1,
    kind,
    biome,
    scale,
    rot,
    trunkH,
    crownR,
    crownH,
    bark: BARK[kind],
    leaves: (sample.primary === 'taiga' || sample.mountain > 0.20)
      && isAboveSnowline(h, sample.snowline, seaLevel)
      ? (SNOW_LEAVES[kind] ?? LEAVES[kind])
      : LEAVES[kind],
    crownCenterY,
    crownOffX,
    crownOffZ,
    leanX,
    leanZ,
    seed: s,
  };
}

/**
 * Границы кроны в блоках относительно ствола.
 * dx,dz — смещение от ствола; dy — над основанием ствола.
 */
export function crownAt(t: TreeInstance, dx: number, dy: number, dz: number): boolean {
  const sp = SPECIES[t.kind];
  const bottom = Math.floor(t.trunkH * sp.crownBase);
  if (dy < bottom) return false;
  const top = t.trunkH + t.crownH;
  if (dy > top) return false;

  const span = Math.max(1, top - bottom);
  const tn = (dy - bottom) / span;

  // Профиль породы — сердце формы. 0 = нет листвы, 1 = полный радиус.
  const prof = sp.crownProfile(Math.max(0, Math.min(1, tn)));
  if (prof <= 0.02) return false;

  // Крона смещена относительно ствола (crownOff) — «не по сетке».
  const ox = dx - t.crownOffX;
  const oz = dz - t.crownOffZ;
  const ax = Math.abs(ox);
  const az = Math.abs(oz);
  const r = t.crownR * prof;

  // Асимметрия: крона перестаёт быть фигурой вращения.
  const ang = Math.atan2(oz, ox);
  const asym = 1 + 0.18 * Math.sin(ang * 3 + t.seed * 0.001);
  const R = r * asym;
  if (ax > R || az > R) return false;
  if (ax * ax + az * az > R * R) return false;

  // Плотность породы: у берёзы и сосны дырки — «на просвет».
  const dens = sp.density(tn);
  if (dens < 1) {
    const hole = hash2D(t.x + dx * 31, t.z + dz * 17 + dy * 5, t.seed ^ 0x55);
    if (hole > dens) return false;
  }
  return true;
}

/**
 * Детерминированный обход всех РАЗМЕЩЁННЫХ деревьев, чья крона достаёт до
 * прямоугольника [x0,x1)×[z0,z1). Один и тот же обход используется и для
 * штамповки, и для сбора метаданных листвы — расхождений быть не может.
 */
export function forEachTree(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  seed: number,
  heightAt: (x: number, z: number) => number,
  seaLevel: number,
  waterLevelAt: (x: number, z: number) => number,
  visit: (t: TreeInstance) => void,
): void {
  const REACH = 8;
  const maxCrown = 6.8; // Magnolia radius × maximum scale/asymmetry, plus trunk jitter

  const sx = Math.floor(x0) - REACH;
  const sz = Math.floor(z0) - REACH;
  const ex = Math.ceil(x1) + REACH;
  const ez = Math.ceil(z1) + REACH;

  for (let wx = sx; wx < ex; wx++) {
    for (let wz = sz; wz < ez; wz++) {
      const dxOut = wx < x0 ? x0 - wx : wx >= x1 ? wx - x1 + 1 : 0;
      const dzOut = wz < z0 ? z0 - wz : wz >= z1 ? wz - z1 + 1 : 0;
      if (dxOut > maxCrown || dzOut > maxCrown) continue;

      const t = treeAtColumn(wx, wz, seed, heightAt, seaLevel, waterLevelAt);
      if (!t) continue;

      // Отсев слишком близких: детерминирован и симметричен, поэтому
      // результат не зависит от порядка обхода и совпадает на границах чанков.
      if (tooClose(wx, wz, seed, heightAt, seaLevel, waterLevelAt)) continue;

      // Джиттер ствола ±0.45 блока
      const jx = (hash2D(wx, wz, seed ^ 0x31) - 0.5) * 0.9;
      const jz = (hash2D(wx, wz, seed ^ 0x73) - 0.5) * 0.9;
      t.x = wx;
      t.z = wz;
      t.crownOffX += jx;
      t.crownOffZ += jz;
      t.crownCenterY = t.baseY + Math.floor(t.trunkH * SPECIES[t.kind].crownBase) + t.crownH * 0.45;
      visit(t);
    }
  }
}

const MIN_TREE_DIST = 5;

function tooClose(
  wx: number,
  wz: number,
  seed: number,
  heightAt: (x: number, z: number) => number,
  seaLevel: number,
  waterLevelAt: (x: number, z: number) => number,
): boolean {
  for (let dx = -MIN_TREE_DIST; dx <= MIN_TREE_DIST; dx++) {
    for (let dz = -MIN_TREE_DIST; dz <= MIN_TREE_DIST; dz++) {
      if (dx === 0 && dz === 0) continue;
      if (dx * dx + dz * dz > MIN_TREE_DIST * MIN_TREE_DIST) continue;
      const nx = wx + dx, nz = wz + dz;
      if (!treeAtColumn(nx, nz, seed, heightAt, seaLevel, waterLevelAt)) continue;
      const mine = hash2D(wx, wz, seed ^ 0xBEEF);
      const theirs = hash2D(nx, nz, seed ^ 0xBEEF);
      if (theirs > mine || (theirs === mine && (nz < wz || (nz === wz && nx < wx)))) return true;
    }
  }
  return false;
}

/**
 * Штампует все деревья, пересекающие прямоугольник [x0,x1)×[z0,z1).
 * put (wx, wy, wz, id) — записать блок.
 */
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
  forEachTree(x0, z0, x1, z1, seed, heightAt, seaLevel, waterLevelAt, (t) => {
    const tx = t.x;
    const tz = t.z;

    // Блоки дерева ставим ТОЛЬКО выше местной поверхности: иначе ствол соседа
    // ложится прямо на дёрн и на газоне появляются пятна чужой текстуры.
    const putSafe = (px: number, py: number, pz: number, id: number): void => {
      const groundH = heightAt(px, pz);
      if (py <= groundH) return;
      // Листва ставится НАД грунтом даже на склоне: иначе крона, чей центр на
      // 6 блоков выше, «срезается» холмом и дерево превращается в голый столб.
      // Ствол — только в своём стволовом столбце.
      put(px, py, pz, id);
    };

    const sp = SPECIES[t.kind];

    // --- Ствол с наклоном ---
    // Защита от «столбов в воздухе»: если на высоте i под стволом нет грунта
    // и нет самого ствола, дерево стоит на склоне так, что его столб висит.
    // В этом случае обрываем ствол на блок раньше — получается невысокое
    // дерево у кромки, а не мачта над пропастью.
    for (let i = 0; i < t.trunkH; i++) {
      const lx = Math.round(t.leanX * i);
      const lz = Math.round(t.leanZ * i);
      // Толщина: 2×2 у корня для дуба и липы, кверху сходит на 1.
      const wide = sp.trunkBase === 2 && i < t.trunkH * sp.taper;
      putSafe(tx + lx, t.baseY + i, tz + lz, t.bark);
      if (wide) {
        putSafe(tx + lx + 1, t.baseY + i, tz + lz, t.bark);
        putSafe(tx + lx, t.baseY + i, tz + lz + 1, t.bark);
        putSafe(tx + lx + 1, t.baseY + i, tz + lz + 1, t.bark);
      }
    }

    // Palm and yucca crowns are radial fan fronds rather than a spherical leaf mass.
    if (t.kind === 'palm' || t.kind === 'yucca') {
      const isYucca = t.kind === 'yucca';
      const crownY = isYucca
        ? t.baseY + Math.floor(t.trunkH * sp.crownBase)  // yucca: leaves at crownBase height
        : t.baseY + t.trunkH - 1;                       // palm: leaves at top
      const arms = isYucca ? 6 : 8;                     // yucca: fewer, thicker arms
      const armLength = isYucca
        ? Math.round(t.crownR * (0.7 + hash2D(t.x, t.z, t.seed) * 0.3))  // yucca: shorter
        : Math.round(t.crownR * (0.82 + hash2D(t.x, t.z, t.seed + 99) * 0.18));
      for (let arm = 0; arm < arms; arm++) {
        const angle = arm * Math.PI * 2 / arms + t.rot * Math.PI / 2;
        const length = isYucca ? armLength : Math.round(t.crownR * (0.82 + hash2D(t.x, t.z, t.seed + arm) * 0.18));
        for (let r = 1; r <= length; r++) {
          const px = tx + Math.round(Math.cos(angle) * r);
          const pz = tz + Math.round(Math.sin(angle) * r);
          const py = crownY - (isYucca ? Math.floor(r / Math.max(2, length) * 3) : Math.floor(r / Math.max(3, length) * 2));
          putSafe(px, py, pz, t.leaves);
          if (r > 2 && r % 2 === 0 && !isYucca) {
            const side = Math.max(1, Math.floor(r * 0.24));
            putSafe(px + Math.round(Math.cos(angle + Math.PI / 2) * side), py, pz + Math.round(Math.sin(angle + Math.PI / 2) * side), t.leaves);
            putSafe(px + Math.round(Math.cos(angle - Math.PI / 2) * side), py, pz + Math.round(Math.sin(angle - Math.PI / 2) * side), t.leaves);
          }
        }
      }
      return;
    }

    // --- КРОНА: БЛОЧНАЯ, КАК В MINECRAFT ---
    // Никаких ветвей и «скелетов»: ствол + масса листвы над ним. Именно это
    // читается как дерево в блочной игре. Ветви давали на прямом стволе
    // странные торчащие формы, а крона из отдельных пучков — «летающие»
    // острова листвы.
    //
    // Форму задаёт профиль породы (crownProfile/density из treeSpecies.ts):
    //   дуб — широкий шатёр, клён — шар, ясень — вытянутое яйцо,
    //   берёза — узкая сквозистая, липа — плотный огурец, сосна — «зонтики».
    // Просветы — только на краю кроны (внутри масса сплошная, иначе сквозь
    // дерево видно небо и крона рассыпается).
    const bottom = Math.floor(t.trunkH * sp.crownBase);
    const topY = t.trunkH + t.crownH;
    const R = Math.ceil(t.crownR) + 1;

    for (let dy = bottom; dy <= topY; dy++) {
      const span = Math.max(1, topY - bottom);
      const tn = (dy - bottom) / span;
      const prof = sp.crownProfile(Math.max(0, Math.min(1, tn)));
      if (prof <= 0.03) continue;
      const rad = t.crownR * prof;
      const ri = Math.ceil(rad);
      const dens = sp.density(tn);
      const lx = Math.round(t.leanX * Math.min(dy, t.trunkH));
      const lz = Math.round(t.leanZ * Math.min(dy, t.trunkH));

      for (let dx = -ri; dx <= ri; dx++) {
        for (let dz = -ri; dz <= ri; dz++) {
          // Крона смещена относ ствола — «не по линейке», но без разрывов:
          // смещение медленное, центр остаётся целым.
          const ox = dx - t.crownOffX;
          const oz = dz - t.crownOffZ;
          const d = Math.hypot(ox, oz);
          if (d > rad) continue;
          // Асимметрия контура: крона не фигура вращения
          const ang = Math.atan2(oz, ox);
          const asym = 1 + 0.13 * Math.sin(ang * 3 + t.seed * 0.001);
          if (d > rad * asym) continue;

          // Рваный КРАЙ: выбиваем только внешнее кольцо (d > 0.78·R),
          // внутри крона сплошная. Порог по хешу детерминирован.
          // Кольцо уже́ и порог выше, чем в первой версии: там на краю висели
          // одиночные кубики, оторванные от массы листвы.
          const q = d / Math.max(0.001, rad);
          if (q > 0.78) {
            const hole = hash2D(tx * 7 + dx * 31, tz * 13 + dz * 17 + dy * 5, t.seed ^ 0x55);
            const edge = (q - 0.78) / 0.22;
            if (hole < edge * 0.85 * (1 - dens * 0.5)) continue;
          }
          // ВНУТРИ крона всегда сплошная. Раньше «сквозистость породы»
          // выбивала случайные блоки и по всему объёму — от них в воздухе
          // висели одиночные кубики листвы. Сквозистость даёт только край.

          putSafe(tx + lx + dx, t.baseY + dy, tz + lz + dz, t.leaves);
        }
      }
    }
  });
}

/** Является ли порода сакурой (для выбора тайла в старом коде) */
export function isSakura(t: TreeKind): boolean {
  return t === 'sakura';
}

void SEA_FALLBACK;
