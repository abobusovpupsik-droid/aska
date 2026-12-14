/**
 * КРАФТ ASKA (Ф5-1): рецепты + бэкенд-логика сетки 3×3.
 *
 * Рецепт — это ФОРМА (shape) или набор (shapeless):
 *   shape: ['##.', '##.', '##.'] — символы, ' ' или '.' = пусто.
 * Совпадение формы проверяется с учётом позиции: сетка 3×3 совпадает, если
 * массив слотов contains шаблон в ЛЮБОМ смещении (как в каноне — рецепт 2×2
 * можно собрать в правом верхнем углу). Зеркальные варианты не поддерживаем:
 * у нас нет несимметричных рецептов.
 */
import { BlockId } from '../world/BlockRegistry';
import { MaterialItemId, ToolItemId } from './items';
import type { Slot } from './Inventory';

export interface Recipe {
  /** Уникальный ключ (для тестов и логов) */
  key: string;
  /** Что даёт рецепт */
  out: { id: number; count: number };
  /** Форма 1..3 строк по 1..3 символа; пробел/'.' = пусто */
  shape?: string[];
  /** Карта символ → id предмета */
  keyMap?: Record<string, number>;
  /** Бесформенный рецепт: набор id (порядок не важен) */
  shapeless?: number[];
}

export const RECIPES: Recipe[] = [
  {
    key: 'planks_from_log',
    out: { id: BlockId.Planks, count: 4 },
    shapeless: [BlockId.Log],
  },
  {
    key: 'planks_from_bark',
    out: { id: BlockId.Planks, count: 4 },
    shapeless: [BlockId.BarkMaple],
  },
  {
    key: 'sticks_from_planks',
    out: { id: MaterialItemId.Stick, count: 4 },
    shape: ['#', '#'],
    keyMap: { '#': BlockId.Planks },
  },
  {
    key: 'wood_pickaxe',
    out: { id: ToolItemId.WoodPickaxe, count: 1 },
    shape: ['###', ' | ', ' | '],
    keyMap: { '#': BlockId.Planks, '|': MaterialItemId.Stick },
  },
  {
    key: 'wood_axe',
    out: { id: ToolItemId.WoodAxe, count: 1 },
    shape: ['##', '#|', ' |'],
    keyMap: { '#': BlockId.Planks, '|': MaterialItemId.Stick },
  },
  {
    key: 'wood_shovel',
    out: { id: ToolItemId.WoodShovel, count: 1 },
    shape: ['#', '|', '|'],
    keyMap: { '#': BlockId.Planks, '|': MaterialItemId.Stick },
  },
  {
    key: 'stone_pickaxe',
    out: { id: ToolItemId.StonePickaxe, count: 1 },
    shape: ['###', ' | ', ' | '],
    keyMap: { '#': BlockId.Cobble, '|': MaterialItemId.Stick },
  },
  {
    key: 'stone_axe',
    out: { id: ToolItemId.StoneAxe, count: 1 },
    shape: ['##', '#|', ' |'],
    keyMap: { '#': BlockId.Cobble, '|': MaterialItemId.Stick },
  },
  {
    key: 'stone_shovel',
    out: { id: ToolItemId.StoneShovel, count: 1 },
    shape: ['#', '|', '|'],
    keyMap: { '#': BlockId.Cobble, '|': MaterialItemId.Stick },
  },
  {
    key: 'iron_pickaxe',
    out: { id: ToolItemId.IronPickaxe, count: 1 },
    shape: ['###', ' | ', ' | '],
    keyMap: { '#': MaterialItemId.IronIngot, '|': MaterialItemId.Stick },
  },
  {
    key: 'torches_from_coal',
    out: { id: BlockId.Torch, count: 4 },
    shape: ['#', '|'],
    keyMap: { '#': MaterialItemId.Coal, '|': MaterialItemId.Stick },
  },
  {
    key: 'glowrock_from_coal',
    out: { id: BlockId.Glowrock, count: 1 },
    shape: ['###', '#@#', '###'].map((r) => r.replace(/\./g, ' ')),
    keyMap: { '#': BlockId.Cobble, '@': MaterialItemId.Coal },
  },
];

/** Привести строку формы к «плотному» виду (без пустых рядов/колонок) */
function trimShape(rows: string[]): string[] {
  const grid = rows.map((r) => r.replace(/\./g, ' ').split(''));
  const w = Math.max(...grid.map((r) => r.length));
  for (const r of grid) while (r.length < w) r.push(' ');

  // убрать пустые столбцы слева/справа
  const colUsed = new Array(w).fill(false);
  grid.forEach((r) => r.forEach((c, i) => { if (c !== ' ') colUsed[i] = true; }));
  const firstCol = colUsed.indexOf(true);
  const lastCol = colUsed.lastIndexOf(true);
  const cleaned = grid.map((r) => (firstCol < 0 ? '' : r.slice(firstCol, lastCol + 1).join('')));
  // убрать пустые строки сверху/снизу
  while (cleaned.length && cleaned[0].trim() === '') cleaned.shift();
  while (cleaned.length && cleaned[cleaned.length - 1].trim() === '') cleaned.pop();
  return cleaned;
}

/** «Плотный» ключ сетки 3×3 — форма + порядок, устойчивый к сдвигу */
function gridPattern(grid: Slot[]): string {
  const rows: string[] = [];
  for (let y = 0; y < 3; y++) {
    let row = '';
    for (let x = 0; x < 3; x++) {
      const s = grid[y * 3 + x];
      row += s ? String(s.id) : '.';
    }
    rows.push(row);
  }
  return trimShape(rows).join('/');
}

function recipePattern(r: Recipe): string | null {
  if (!r.shape) return null;
  const rows = r.shape.map((row) =>
    row
      .replace(/\./g, ' ')
      .split('')
      .map((ch) => (ch === ' ' ? '.' : String(r.keyMap?.[ch] ?? '?')))
      .join(''),
  );
  return trimShape(rows).join('/');
}

/**
 * Подобрать рецепт для сетки 3×3. Возвращает рецепт или null.
 * Сначала формы (они специфичнее), потом бесформенные.
 */
export function matchRecipe(grid: Slot[]): Recipe | null {
  const filled = grid.filter((s) => s !== null) as NonNullable<Slot>[];
  if (filled.length === 0) return null;

  const pattern = gridPattern(grid);
  for (const r of RECIPES) {
    if (!r.shape) continue;
    if (recipePattern(r) === pattern) return r;
  }

  // Бесформенные: мультимножество id должно совпасть точно
  const have = filled.map((s) => s.id).sort((a, b) => a - b);
  for (const r of RECIPES) {
    if (!r.shapeless) continue;
    if (r.shapeless.length !== have.length) continue;
    const want = [...r.shapeless].sort((a, b) => a - b);
    if (want.every((id, i) => id === have[i])) return r;
  }
  return null;
}

/** Сколько раз рецепт можно скрафтить из текущей сетки (1 для формы, n для стака) */
export function craftableCount(grid: Slot[], r: Recipe): number {
  let n = Infinity;
  for (const s of grid) if (s) n = Math.min(n, s.count);
  return n === Infinity ? 0 : Math.max(0, n);
}

/** Съесть по одному предмету из каждого непустого слота; вернуть новый массив */
export function consumeGrid(grid: Slot[], times = 1): Slot[] {
  return grid.map((s) => {
    if (!s) return null;
    const count = s.count - times;
    return count > 0 ? { ...s, count } : null;
  });
}
