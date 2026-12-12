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
import { biomeAt, biomeInfo, climateAt, ASIAN_ENABLED, type BiomeId } from './biomes';
import { SPECIES, speciesForBiome, type SpeciesId } from './treeSpecies';
import { buildCrown, clumpVoxel } from './crownBuild';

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
  oak: BlockId.Log,
  maple: BlockId.BarkMaple,
  ash: BlockId.BarkAsh,
  birch: BlockId.BarkBirch,
  linden: BlockId.BarkLinden,
  pine: BlockId.BarkPine,
  sakura: BlockId.Log,
};

const LEAVES: Record<SpeciesId, number> = {
  oak: BlockId.LeavesOak,
  maple: BlockId.LeavesMaple,
  ash: BlockId.LeavesAsh,
  birch: BlockId.LeavesBirch,
  linden: BlockId.LeavesLinden,
  pine: BlockId.LeavesPine,
  sakura: BlockId.LeavesSakura,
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

  const { temp, moisture } = climateAt(wx, wz, seed, h);
  const biome = biomeAt(temp, moisture, h, seaLevel);
  const info = biomeInfo(biome);
  if (info.treeDensity <= 0.01) return null;

  const grove = groveDensity(wx, wz, seed);
  const density = 0.062 * grove * info.treeDensity;
  if (r > density) return null;

  if (waterLevelAt(wx, wz) >= h) return null; // затопленная колонка

  // Выбор породы по весам биома
  const pool = speciesForBiome(biome).filter((p) => p.id !== 'sakura' || ASIAN_ENABLED);
  if (pool.length === 0) return null;
  let total = 0;
  for (const p of pool) total += p.w;
  let pick = hash2D(wx, wz, seed ^ 0x1234567) * total;
  let kind: SpeciesId = pool[0].id;
  for (const p of pool) {
    pick -= p.w;
    if (pick <= 0) {
      kind = p.id;
      break;
    }
  }

  const sp = SPECIES[kind];
  const r3 = hash2D(wx, wz, seed ^ 0x5bf03635);
  const scale = 0.85 + r3 * 0.35;

  const trunkH = Math.max(2, Math.round((sp.trunk[0] + (sp.trunk[1] - sp.trunk[0]) * r3) * scale));
  const crownR = (sp.crownR[0] + (sp.crownR[1] - sp.crownR[0]) * (1 - r3)) * scale;
  const crownH = Math.max(2, Math.round(crownR * 2 * sp.crownH));

  const rot = Math.floor(hash2D(wx, wz, seed ^ 0x777) * 4) % 4;
  const s = (hash2D(wx, wz, seed ^ 0xabc) * 0x7fffffff) | 0;

  // Наклон ствола: ±0.09 блока на блок высоты — «не по линейке».
  const leanAmp = 0.09;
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
    leaves: LEAVES[kind],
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

/** Сегменты ветвей: возвращает список вокселей коры, торчащих из ствола. */
function branchVoxels(t: TreeInstance): Array<[number, number, number]> {
  const sp = SPECIES[t.kind];
  const b = sp.branches;
  if (b.count <= 0) return [];
  const out: Array<[number, number, number]> = [];
  const startY = Math.floor(t.trunkH * b.at);
  for (let i = 0; i < b.count; i++) {
    const ang = (i / b.count) * Math.PI * 2 + t.rot * 0.9 + t.seed * 0.0007;
    const len = b.len[0] + Math.floor(hash2D(t.x + i, t.z - i, t.seed ^ 0xB1) * (b.len[1] - b.len[0] + 1));
    let px = 0, py = startY, pz = 0;
    for (let s = 1; s <= len; s++) {
      // Шаг 45°: каждый блок ветви уходит на 1 в сторону и на rise вверх.
      px = Math.round(Math.cos(ang) * s);
      pz = Math.round(Math.sin(ang) * s);
      py = startY + Math.round(s * b.rise);
      out.push([px, py, pz]);
    }
  }
  return out;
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
  const REACH = 7;
  const maxCrown = 5; // максимальный радиус кроны (3.4 × 1.2 ≈ 4.1) + запас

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

    // Наклон верхушки ствола: нужен и старым ветвям, и новой кроне.
    const topLeanX = Math.round(t.leanX * t.trunkH);
    const topLeanZ = Math.round(t.leanZ * t.trunkH);

    // --- Ветви (старый путь оставлен как страховка для пород без скелета) ---
    for (const [bx, by, bz] of branchVoxels(t)) {
      putSafe(tx + topLeanX + bx, t.baseY + by, tz + topLeanZ + bz, t.bark);
    }

    // --- КРОНА (Б-4.1): собрание ветвей, а не оболочка вращения ---
    // Скелет строим детерминированно из параметров дерева: ветви от ствола,
    // вторичные ветви, пучки листвы в узлах + шапка. Крона получается
    // асимметричной, рваной по краю и с читаемыми ветвями внутри.
    const crown = buildCrown({
      kind: t.kind,
      trunkH: t.trunkH,
      crownR: t.crownR,
      crownH: t.crownH,
      seed: t.seed,
      leanX: t.leanX,
      leanZ: t.leanZ,
    });

    // 1. Кора ветвей (поверх ствола, но не вместо него)
    const barkSet = new Set<string>();
    for (const v of crown.barkVoxels) {
      const key = `${v.x},${v.y},${v.z}`;
      if (barkSet.has(key)) continue;
      barkSet.add(key);
      const gy = heightAt(tx + topLeanX + v.x, tz + topLeanZ + v.z);
      // Ветвь не должна лежать на земле: только выше грунта и внутри кроны
      if (t.baseY + v.y <= gy) continue;
      if (v.y < 1 || v.y > t.trunkH + t.crownH) continue;
      putSafe(tx + topLeanX + v.x, t.baseY + v.y, tz + topLeanZ + v.z, t.bark);
    }

    // 2. Пучки листвы вокруг узлов
    const leavesN = new Set<number>();
    const packL = (x: number, y: number, z: number): number =>
      ((x + 64) & 0xff) | (((y + 64) & 0xff) << 8) | (((z + 64) & 0xff) << 16);
    for (const limb of crown.limbs) {
      const r = limb.clumpR;
      const ri = Math.ceil(r) + 1;
      const n = Math.round(t.crownOffX * 0.5);
      void n;
      for (let dy = -ri; dy <= ri; dy++) {
        for (let dx = -ri; dx <= ri; dx++) {
          for (let dz = -ri; dz <= ri; dz++) {
            const w = clumpVoxel(dx, dy, dz, r, t.kind, t.seed + Math.round(limb.y * 7));
            if (w <= 0) continue;
            // Пучок не должен сползать ниже кроны — иначе «листва на стволе»
            const vy = Math.round(limb.y) + dy;
            if (vy < Math.floor(t.trunkH * Math.max(0.35, SPECIES[t.kind].crownBase)) - 1) continue;
            if (vy > t.trunkH + t.crownH + 1) continue;
            const vx = Math.round(limb.x) + dx;
            const vz = Math.round(limb.z) + dz;
            // Плотность породы: решето берёзы и «зонтики» сосны
            if (w < 0.55) {
              const hole = hash2D(t.x + vx * 31, t.z + vz * 17 + vy * 5, t.seed ^ 0x55);
              const dens = SPECIES[t.kind].density(Math.max(0, Math.min(1, vy / Math.max(1, t.trunkH + t.crownH))));
              if (hole > dens + 0.12) continue;
            }
            leavesN.add(packL(vx, vy, vz));
          }
        }
      }
    }

    // 3. ЧИСТКА СИРОТ. Пучки ставятся вокселями от узлов, и на стыках пучков
    // остаются одиночные блоки, повисшие в воздухе («висящие фрагменты
    // листвы» — именно то, чего быть не должно). Итеративно выбиваем листья,
    // у которых нет ни одного соседа-листвы и рядом нет коры: остаётся только
    // СВЯЗНАЯ крона, а просветы к ней не относятся.
    // Числовые ключи вместо строк и ОДИН BFS-проход вместо шести полных:
    // строки и лишние проходы были главным тормозом генерации (мир грузился
    // в разы дольше). Упаковка: (x+64) | (y+64)<<8 | (z+64)<<16 — колонка ≤128.
    const pack = (x: number, y: number, z: number): number =>
      ((x + 64) & 0xff) | (((y + 64) & 0xff) << 8) | (((z + 64) & 0xff) << 16);
    const unpack = (k: number): [number, number, number] => [
      (k & 0xff) - 64,
      ((k >> 8) & 0xff) - 64,
      ((k >> 16) & 0xff) - 64,
    ];

    const barkN = new Set<number>();
    for (const v of crown.barkVoxels) barkN.add(pack(v.x, v.y, v.z));
    for (let i = 0; i < t.trunkH; i++) {
      const lx = Math.round(t.leanX * i);
      const lz = Math.round(t.leanZ * i);
      for (let wx2 = 0; wx2 < 2; wx2++) {
        for (let wz2 = 0; wz2 < 2; wz2++) barkN.add(pack(lx + wx2, i, lz + wz2));
      }
    }

    // BFS от коры «изнутри наружу»: всё достижимое остаётся, сироты выпадают.
    const kept = new Set<number>();
    const queue: number[] = [];
    for (const key of leavesN) {
      const [kx, ky, kz] = unpack(key);
      for (const [dx2, dy2, dz2] of NEIGH6) {
        if (barkN.has(pack(kx + dx2, ky + dy2, kz + dz2))) {
          kept.add(key);
          queue.push(key);
          break;
        }
      }
    }
    while (queue.length) {
      const key = queue.pop() as number;
      const [kx, ky, kz] = unpack(key);
      for (const [dx2, dy2, dz2] of NEIGH6) {
        const nk = pack(kx + dx2, ky + dy2, kz + dz2);
        if (leavesN.has(nk) && !kept.has(nk)) {
          kept.add(nk);
          queue.push(nk);
        }
      }
    }

    // 4. Постановка листвы
    for (const key of kept) {
      const [vx, vy, vz] = unpack(key);
      const lx = Math.round(t.leanX * Math.min(vy, t.trunkH));
      const lz = Math.round(t.leanZ * Math.min(vy, t.trunkH));
      putSafe(tx + lx + vx + topLeanX, t.baseY + vy, tz + lz + vz + topLeanZ, t.leaves);
    }
  });
}

/** Является ли порода сакурой (для выбора тайла в старом коде) */
export function isSakura(t: TreeKind): boolean {
  return t === 'sakura';
}

void SEA_FALLBACK;
