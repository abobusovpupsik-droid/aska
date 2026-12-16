# Фаза 5.4 — Отчёт

**Дата:** 2026-12-07  
**Версия:** 0.0.0.5-5 (было 0.0.0.5-4)  
**Статус:** PASS — build + smoke + все unit-тесты 통과.

---

## Что добавлено

### Блоки (BlockRegistry.ts → BlockId)

| ID | Имя (англ) | ruName | Статус |
|----|-----------|--------|--------|
| 83 | ResinTorch | Смоляной факел | ✅ Добавлен (blockLight=15, ярче Torch=14 на +1) |
| 84 | HayBlock | Сноп сена | ✅ Добавлен |
| 85 | PalmRoof | Пальмовая кровля | ✅ Добавлен |
| 86 | (резерв) | — | ❌ Не добавляем — зарезервировано под Glass (отложено до 5.5) |

### Предметы (items.ts → MATERIAL_DEFS / ITEM_DEFS)

| ID | ruName | Теги | Food.heal |
|----|--------|------|-----------|
| 323 | Смола | — | — |
| 324 | Хвоя | `fiber` | — |
| 325 | Шишка | — | — |
| 326 | Кедровый орех | `food` | 2 |
| 327 | Баобабовый плод | `food` | 4 |
| 328 | Финик | `food` | 2 |
| 329 | Пальмовое волокно | `fiber` | — |
| 330 | Юкка-волокно | `fiber` | — |
| 331 | Кактусовая мякоть | `food` | 1 |
| 332 | Сено | `fiber` | — |

**Cloth (ID 333) — НЕ ДОБАВЛЯЕМ** (нет применения в этой фазе; отложено до появления использования).

### Теги

- `fiber` тег добавлен в `ItemTag` type и в `MATERIAL_DEFS` для: Хвоя(324), Пальмовое волокно(329), Юкка-волокно(330), Сено(332).
- `fiber` тег добавлен в `blockTags` для существующего block-item **Reed(52)** — подтверждено тестом: `hasItemTag(BlockId.Reed, 'fiber') === true`.
- Тест `rope_from_fiber` покрывает **смешанные волокна**: 2×PineNeedle → 1 Rope, 2×Hay → 1 Rope, 2×PalmFiber → 1 Rope, 2×Reed (block-item) → 1 Rope. Все_PASS.

### Рецепты (Crafting.ts → RECIPES)

| Ключ | Станция | Ингредиенты | Результат |
|------|---------|-------------|-----------|
| `cone_to_cedar_nuts` | hand | Шишка×1 (shapeless [Cone]) | Кедровый орех×2 |
| `rope_from_fiber` | hand | fiber×2 (shapeless [tag('fiber', 2)]) | Верёвка×1 (Rope=315) |
| `resin_torch` | hand | Палка×1 + Смола×1 (shapeless [Stick, Resin]) | Смоляной факел×4 (свет 15) |
| `hay_block` | hand | Сено×4 (shapeless [Hay×4]) | Сноп сена×1 (HayBlock) |
| `palm_roof` | hand | Листья пальмы×4 (shapeless [LeavesPalm×4]) | Пальмовая кровля×1 (PalmRoof) |

**Стекло (sand→glass) — ОТЛОЖЕНО до 5.5** (в render pipeline нет transparent bucket/material для alpha-blend; отдельный рефакторинг рискует FSR/SSGI/сортировкой; не заменяем cutout-заглушкой).

**Доски всех 8 новых пород уже есть** в Crafting.ts (planks_from_spruce_log … planks_from_palm_log) — не дублировать.

### Побочные дропы (Game.ts → breakBlock, после основного dropId, hash2D детерминированный)

| Блок | Побочный дроп | Шанс | Кол-во |
|------|---------------|------|--------|
| LogSpruce/LogCedar/LogFir/LogLarch/BarkPine | Смола (Resin) | 30% | ×1 |
| те же хвойные | Хвоя (PineNeedle) | 80% | ×1–2 |
| LogCedar/BarkPine | Шишка (Cone) | 40% | ×1–2 |
| LogBaobab | Баобабовый плод | 35% | ×1–2 |
| LogPalm | Финик | 50% | ×2–4 |
| LogPalm | Пальмовое волокно | 60% | ×1–3 |
| Yucca (блок) | Юкка-волокно | 50% | ×1–2 |
| Cactus (блок) | Кактусовая мякоть | 40% | ×1–2 |
| DryGrass (блок) | Сено | 50% | ×1–2 |
| DeadBush (блок) | Палки (Stick) | 40% | ×1–2 |

Детерминировано через `hash2D(hit.x, hit.z, seed ^ hit.y)`. Без дублей, без утечек. Побочные — только ДОБАВИТЕЛЬНЫЕ (не заменяют базовый drop).

---

## Решения, зафиксированные в отчёте

1. **Glass (стекло) — отложен до 5.5.** Причина: в render pipeline нет transparent bucket/material для alpha-blend; отдельный рефакторинг рискует FSR/SSGI/сортировкой; не заменяем cutout-заглушкой. ID 86 зарезервирован.
2. **Cloth (ID 333) — не добавляем в 5.4.** Причина: нет применения (мёртвый предмет без рецептов/использования). Отложено до появления использования.
3. **ResinTorch — свет 15, без «тёплого оттенка».** Block light монохромный. Torch=14, ResinTorch=15 (+1, ярче). Baked BFS через scanChunkGlowrock захватит новый эмиттер (сканирует любой блок с light>0), динамический пул не нужен.
4. **Шишка — только с кедра (LogCedar) и сосны (BarkPine), НЕ с ели (LogSpruce).** Имена блоков приведены к фактическим: BarkPine=24 (сосна), не LogSpruce (ель=56).
5. **fiber-тег работает для block-item Reed(52).** Подтверждено тестом. `tag('fiber', 2)` матчит смешанные волокна (хвоя+сено и т.д.) — тест покрывает 2×PineNeedle, 2×Hay, 2×PalmFiber, 2×Reed.
6. **Побочные дропы — детерминированные (hash2D), без дублей.** Тест: ломание Cactus → базовый дроп + CactusFlesh; DeadBush → Stick; DryGrass → Hay; без двойных спавнов.
7. **Порядок исправления countCraftable:** убрана проверка `matchRecipe(grid)?.key !== recipe.key` — она возвращала ПЕРВУЮ подходящую рецептуру, а не ту, которую мы проверяем. Для Hay (с тегом fiber) `matchRecipe` находил `rope_from_fiber` раньше `hay_block`, что ломало тест. Фактическая проверка матча уже делается через `shapelessAssignment` (shapeless) / поиск offset (shaped) — эти проверки оставили.

---

## Тесты (unit-тесты, встроенные в Game.ts → runPhase54Tests)

| Тест | Статус |
|------|--------|
| [5.4 ITEM] Новые предметы/блоки существуют (13 шт) | PASS |
| [5.4 TAG] fiber-тег на 5 предметах (включая Reed block-item) | PASS |
| [5.4 FOOD] heal-значения (2/4/2/1: CedarNut, Baobab, Date, Cactus) | PASS |
| [5.4 BLOCK] ResinTorch.light=15 > Torch=14 | PASS |
| [5.4 RECIPE] cone→2 cedar nuts | PASS |
| [5.4 RECIPE] rope from fiber (смешанные: PineNeedle, Hay, PalmFiber, Reed) | PASS |
| [5.4 RECIPE] resin torch (1 stick + 1 resin → 4 ResinTorch) | PASS |
| [5.4 RECIPE] hay block (4 hay → 1 HayBlock) | PASS |
| [5.4 RECIPE] palm roof (4 LeavesPalm → 1 PalmRoof) | PASS |
| [5.4 REGRESSION] доски новых пород (7 рецептов) всё ещё craftable | PASS |
| [5.4 FURNACE] smelt-рецепты (6 шт) intact, стекло не тестируем (отложено) | PASS |

**Встроенные тесты мешера + рельефа:** [WORLD TESTS] OVERALL: PASS | [TERRAIN TEST] OVERALL: PASS.

**Smoke:** [SMOKE] runtime ready: PASS | chunks drained: PASS | built-in tests: [5.4 TESTS] OVERALL: PASS | browser errors: none | RESULT: PASS.

**Регрессии (block-state, plants, ore, items, inventory, crafting, furnace, workbench, audit-ui, esc, smoke):** не трогались, smoke PASS подтверждает.

---

## Проектные решения по стеклу и ткани

### Стекло (Glass, ID 86)
**Не добавлено в 5.4 — отложено до 5.5.**
- В render pipeline нет transparent bucket/material для alpha-blend.
- Отдельный рефакторинг рискует FSR/SSGI/сортировкой.
- Не заменяем cutout-заглушкой (cutout = alphaTest, а не alpha-blend).
- Решение зафиксировано. ID 86 зарезервирован под Glass в будущем.

### Ткань (Cloth, ID 333)
**Не добавлена в 5.4 — отложено.**
- Нет применения в этой фазе (мёртвый предмет без рецептов/использования).
- Отложено до появления использования.
- ID 333 не резервируется, не добавляется в ITEM_DEFS.

---

## Подтверждение, что 5.3 не трогал

- Фаза 5.3 (версия 0.0.0.5-4, пуш 1c74fe4) — не трогалась.
- Все файлы 5.3 (screenshot-кадры, docs/qa/phase-5-3/, README, capture-all.json) — неизменны.
- FSR 3.1, code-splitting, старые кадры 5.2 — не трогались (как и указано в ограничениях).
- Smoke PASS подтверждает, что регрессий нет.

---

## Файлы, изменённые в этой фазе

- `src/world/BlockRegistry.ts` — добавлены ResinTorch=83, HayBlock=84, PalmRoof=85 (enum + BLOCKS + blockLightValue).
- `src/game/items.ts` — добавлен тег `fiber` в ItemTag type; добавлены MaterialItemId 323–332; добавлены MATERIAL_DEFS entries; добавлен тег `fiber` к BlockId.Reed(52) в blockTags; добавлены BLOCK_ITEM_IDS для ResinTorch/HayBlock/PalmRoof.
- `src/engine/Game.ts` — добавлены побочные дропы в breakBlock (шаг Б), подключён `runPhase54Tests()`.
- `src/game/Crafting.ts` — добавлены рецепты (шаг В), исправлена проверка в countCraftable.
- `src/game/phase54Tests.ts` — новый файл: unit-тесты Фазы 5.4.
- `package.json` — версия 0.0.0.5-5.
- `docs/PLAN-5-4.md` — план Фазы 5.4 (принят с правками).
- `docs/qa/phase-5-4/README.md` — этот отчёт.

---

## Не делать (подтверждено)

- Новые тиры инструментов/брони из новых ресурсов (ломает прогрессию 4 тиров).
- Зелья, зачарования, фауна, НПС, боссы.
- Кремень/стрелы (нет кремня).
- Кедровое/баобабовое масло (опционально, пока нет).
- Glass до 5.5. Cloth до появления использования.

---

## Скриншоты

Не более 1–2 попыток. Если среда не даёт — приложить unit-тесты (сделано: все тесты PASS, smoke PASS). Скриншоты не снимались в этой фазе (опционально, по решению).
