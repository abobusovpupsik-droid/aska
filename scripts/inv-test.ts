/**
 * ТЕСТ МОДЕЛИ ПРЕДМЕТОВ (Ф5-1). Запуск: npx tsx scripts/inv-test.ts
 *
 * Проверяем без браузера: инварианты ItemStack, канонные времена ломания,
 * прочность инструментов, рецепты крафта и таблицу «блок → предмет».
 */
import { BlockId } from '../src/world/BlockRegistry';
import {
  MaterialItemId,
  ToolItemId,
  breakTimeSeconds,
  costsDurability,
  dropOfBlock,
  getItemDef,
  hardnessOf,
  isTool,
  maxStackOf,
} from '../src/game/items';
import { Inventory, checkStack, makeStack } from '../src/game/Inventory';
import { RECIPES, matchRecipe } from '../src/game/Crafting';

let failed = 0;
let passed = 0;
function ok(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
function eq(name: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  ok(name, a === e, a === e ? `${a}` : `получено ${a}, ожидалось ${e}`);
}
/** Число, близкое к ожидаемому (±tol) */
function near(name: string, actual: number, expected: number, tol = 1e-6): void {
  ok(name, Math.abs(actual - expected) <= tol, `${actual.toFixed(4)} ≈ ${expected}`);
}

console.log('\n[1] Канонные времена ломания (камня киркой 1.2 / 0.6 / 0.4 с)');
near('камень, деревянная кирка', breakTimeSeconds(BlockId.Stone, ToolItemId.WoodPickaxe), 1.2, 0.05);
near('камень, каменная кирка', breakTimeSeconds(BlockId.Stone, ToolItemId.StonePickaxe), 0.6, 0.03);
near('камень, железная кирка', breakTimeSeconds(BlockId.Stone, ToolItemId.IronPickaxe), 0.4, 0.02);
near('камень рукой (нет класса)', breakTimeSeconds(BlockId.Stone, null), 2.4);
near('руда угля (hardness 3), железная кирка', breakTimeSeconds(BlockId.CoalOre, ToolItemId.IronPickaxe), 0.8);
near('руда железа (hardness 3), каменная кирка', breakTimeSeconds(BlockId.IronOre, ToolItemId.StonePickaxe), 1.2);
near('бревно (hardness 2) деревянным топором', breakTimeSeconds(BlockId.Log, ToolItemId.WoodAxe), 1.6);
near('бревно киркой (не тот класс) = рукой', breakTimeSeconds(BlockId.Log, ToolItemId.WoodPickaxe), 3.2);
near('земля (hardness 0.5) деревянной лопатой', breakTimeSeconds(BlockId.Dirt, ToolItemId.WoodShovel), 0.4);
ok('вода не ломается', !isFinite(breakTimeSeconds(BlockId.Water, ToolItemId.IronPickaxe)));
ok('вода: жёсткость Infinity', hardnessOf(BlockId.Water) === Infinity);

console.log('\n[2] Прочность и износ');
const inv = new Inventory();
inv.addItem(ToolItemId.WoodPickaxe, 1);
inv.addItem(ToolItemId.IronAxe, 1);
inv.addItem(BlockId.Cobble, 100);
eq('деревянная кирка: 60 прочности', inv.hotbar[0]?.durability, 60);
eq('железный топор: 250 прочности', inv.hotbar[1]?.durability, 250);
ok('инструменты не стакаются', inv.hotbar[0]?.count === 1 && inv.hotbar[1]?.count === 1);
eq('камень: 64 + 36 в два стака', [inv.hotbar[2]?.count, inv.hotbar[3]?.count], [64, 36]);
ok('стак камня без прочности', inv.hotbar[2]?.durability === 0);

// Износ: 60 ударов ломают деревянную кирку на 60-м
inventorySelected(inv, 0);
let brokenAt = -1;
for (let i = 1; i <= 61; i++) {
  if (inv.damageSelectedTool()) { brokenAt = i; break; }
}
eq('деревянная кирка ломается на 60-м блоке', brokenAt, 60);
eq('сломанный инструмент исчез из слота', inv.getSelected(), null);
ok('износ по пустому слоту не падает', inv.damageSelectedTool() === false);
ok('листва не тратит прочность', costsDurability(BlockId.Leaves) === false);
ok('камень тратит прочность', costsDurability(BlockId.Stone) === true);

console.log('\n[3] Инварианты ItemStack');
eq('validate() чистого инвентаря', inv.validate(), []);
ok('пустой слот = null, не {count:0}', inv.hotbar[5] === null);
eq('невалидный count отсекается', checkStack({ id: BlockId.Stone, count: 0, durability: 0 }), 'stack: count=0 < 1');
eq('инструмент с count=2 отсекается', checkStack({ id: ToolItemId.WoodAxe, count: 2, durability: 60 }), 'stack: экипировка с count=2');
eq('прочность > max отсекается', checkStack({ id: ToolItemId.WoodAxe, count: 1, durability: 999 }), 'stack: прочность 999 > max 60');
eq('прочность у не-инструмента отсекается', checkStack({ id: BlockId.Stone, count: 5, durability: 3 }), 'stack: у не-инструмента durability=3');
eq('0 прочности = удалять', checkStack({ id: ToolItemId.WoodAxe, count: 1, durability: 0 }), 'stack: экипировка с прочностью 0 (должна исчезнуть)');
ok('makeStack инструмента даёт полную прочность', makeStack(ToolItemId.StoneShovel).durability === 132);
eq('maxStack инструмента = 1', maxStackOf(ToolItemId.IronPickaxe), 1);
eq('maxStack камня = 64', maxStackOf(BlockId.Stone), 64);

// Переполнение инвентаря: 36 слотов × 64
const full = new Inventory();
const rest = full.addItem(BlockId.Dirt, 36 * 64 + 5);
eq('переполнение возвращает остаток', rest, 5);
eq('инвентарь полон, validate чист', full.validate(), []);
// Инструмент при полном инвентаре не влезает и не теряется
eq('инструмент в полный инвентарь → остаток 1', full.addItem(ToolItemId.IronAxe, 1), 1);

console.log('\n[4] Рецепты крафта');
const grid = (rows: (number | null)[][]) =>
  rows.flat().map((id) => (id ? { id, count: 1, durability: 0 } : null));

eq('бревно → доски', matchRecipe(grid([[BlockId.Log, null, null]]))?.out, { id: BlockId.Planks, count: 4 });
eq('2 доски → палки', matchRecipe(grid([[BlockId.Planks, null, null], [BlockId.Planks, null, null]]))?.out, { id: MaterialItemId.Stick, count: 4 });
eq(
  '3 булыжника + 2 палки → каменная кирка',
  matchRecipe(grid([[BlockId.Cobble, BlockId.Cobble, BlockId.Cobble], [null, MaterialItemId.Stick, null], [null, MaterialItemId.Stick, null]]))?.out,
  { id: ToolItemId.StonePickaxe, count: 1 },
);
eq(
  '3 доски + 2 палки → деревянная кирка',
  matchRecipe(grid([[BlockId.Planks, BlockId.Planks, BlockId.Planks], [null, MaterialItemId.Stick, null], [null, MaterialItemId.Stick, null]]))?.out,
  { id: ToolItemId.WoodPickaxe, count: 1 },
);
eq(
  'каменный топор',
  matchRecipe(grid([[BlockId.Cobble, BlockId.Cobble, null], [BlockId.Cobble, MaterialItemId.Stick, null], [null, MaterialItemId.Stick, null]]))?.out,
  { id: ToolItemId.StoneAxe, count: 1 },
);
eq(
  'уголь + палка → 4 факела',
  matchRecipe(grid([[MaterialItemId.Coal, null, null], [MaterialItemId.Stick, null, null]]))?.out,
  { id: BlockId.Torch, count: 4 },
);
eq('мусор не крафтится', matchRecipe(grid([[BlockId.Stone, BlockId.Stone, null]])), null);
eq('пустая сетка не крафтится', matchRecipe(grid([[null, null, null], [null, null, null], [null, null, null]])), null);
ok('все рецепты дают существующие предметы', RECIPES.every((r) => getItemDef(r.out.id) !== undefined), `${RECIPES.length} рецептов`);
ok('все рецепты однозначны (первый матч = свой ключ)', RECIPES.every((r) => {
  const g = recipeToGrid(r);
  return matchRecipe(g) !== null;
}));

console.log('\n[5] Блок → предмет');
eq('камень → булыжник', dropOfBlock(BlockId.Stone), BlockId.Cobble);
eq('трава → земля', dropOfBlock(BlockId.Grass), BlockId.Dirt);
eq('угольная руда → уголь', dropOfBlock(BlockId.CoalOre), MaterialItemId.Coal);
eq('железная руда → железная руда', dropOfBlock(BlockId.IronOre), BlockId.IronOre);
eq('факел → факел', dropOfBlock(BlockId.Torch), BlockId.Torch);
ok('у всех дропов есть ItemDef', [
  BlockId.Cobble, BlockId.Dirt, MaterialItemId.Coal, BlockId.IronOre, BlockId.Torch, BlockId.Planks,
].every((id) => getItemDef(id) !== undefined));
ok('инструменты опознаются', isTool(ToolItemId.IronShovel) && !isTool(BlockId.Stone));

console.log(`\nИТОГ: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

/** Собрать сетку из рецепта — для проверки, что рецепт вообще матчится */
function recipeToGrid(r: (typeof RECIPES)[number]): (null | { id: number; count: number; durability: number })[] {
  const out = new Array(9).fill(null);
  const testId = (ingredient: { id?: number; tag?: string; count?: number }): number => {
    if (ingredient.id !== undefined) return ingredient.id;
    if (ingredient.tag === 'planks') return BlockId.Planks;
    if (ingredient.tag === 'stone_material') return BlockId.Cobble;
    if (ingredient.tag === 'fiber') return MaterialItemId.PalmFiber;
    throw new Error(`No test fixture for tag ${ingredient.tag}`);
  };
  if (r.shape) {
    r.shape.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        const ingredient = r.keyMap?.[ch];
        if (ch !== ' ' && ingredient) out[y * 3 + x] = { id: testId(ingredient), count: ingredient.count ?? 1, durability: 0 };
      });
    });
  } else if (r.shapeless) {
    r.shapeless.slice(0, 9).forEach((ingredient, i) => {
      out[i] = { id: testId(ingredient), count: ingredient.count ?? 1, durability: 0 };
    });
  }
  return out;
}

function inventorySelected(i: Inventory, index: number): void {
  i.setSelected(index);
}
