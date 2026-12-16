# План Фазы 5.4 — Новые ресурсы, предметы и крафты (тайга / пустыня / саванна)

Версия цели: **0.0.0.5-5**. Фаза 5.3 не трогается (скриншоты, README, capture-all.json, пуш 1c74fe4).
**Принят с правками от пользователя.** Правки внесены в этот 문서 ниже.

---

## 0. Что уже есть (подтверждено исследованием кода)

### Блоки (BlockRegistry.ts)
- Занято: 1..82 (до BlockId.Lichen = 82). `MAX_BLOCK_ID = 0x7f` (127).
- Свободно: **83–127** (45 слотов). Все новые блоки — append-only, < 0x80.

### Предметы (items.ts)
- Инструменты 256–267, оружие/броня 297–309, материалы 281–296 + 310–322.
- Последний предметный ID: **322 (Shot)**. Новые предметы — **323+**.
- `ITEM_DEFS` — словарь id→ItemDef; `hasItemTag`, `maxStackOf`, `food` и т.д. — через него.

### Рецепты (Crafting.ts)
- `RECIPES` — shaped/shapeless, data-only. `SMELT_RECIPES` — печь.
- **Доски всех 8 новых пород уже есть:** `planks_from_spruce_log`, `planks_from_cedar_log`, `planks_from_fir_log`, `planks_from_larch_log`, `planks_from_baobab_log`, `planks_from_saxaul_log`, `planks_from_palm_log` (все → BlockId.Planks, 4 шт, hand). **Не дублировать.**
- Верёвка (MaterialItemId.Rope = 315) — предмет есть, **рецепта нет** (ждёт добавления).
- Тегов `fiber` — нет. Нужно добавить.

### Дропы при ломании (Game.ts:2323 + items.ts:342/350)
- `dropOfBlock(blockId)` — один основной дроп (ORE_BY_BLOCK / DROP_OVERRIDE / сам блок).
- `miningDropOfBlock` — для руд (требует кирку нужного тира).
- **Побочных дропов нет** — нужно добавить в Game.ts после основного `dropId`.
- Блок ломается, выпадает pickup через `this.drops.spawn(id, x+0.5, y+1.0, z+0.5, count)`.

### Печь (Furnace.ts)
- `SmeltRecipe`: input + топливо → output за N сек.
- Топливо по тегу `fuel`: Coal=8s, Stick=0.75s, logs=4s, planks=2s.

### Деревья (trees.ts + treeSpecies.ts)
- Брёвна: LogSpruce(56), LogCedar(58), LogFir(60), LogLarch(62), LogBaobab(69), LogSaxaul(71), LogPalm(72), BarkPine(24).
- **Имена блоков (факт, из кода):**
  - Сосна = **BarkPine (24)** — не LogSpruce! (в treeSpecies.ts: pine → bark 'bark_pine' → BlockId.BarkPine)
  - Кедр = **LogCedar (58)** — bark 'bark_cedar' → BlockId.LogCedar
  - Ель = **LogSpruce (56)** — bark 'bark_spruce' → BlockId.LogSpruce
  - Пихта = LogFir (60), Лиственница = LogLarch (62), Баобаб = LogBaobab (69), Саксаул = LogSaxaul (71), Пальма = LogPalm (72)
- Дроп листвы: в DROP_OVERRIDE — Leaves→Leaves, LeavesSakura→Leaves. Хвойная листва (LeavesSpruce и т.д.) **не в DROP_OVERRIDE** → выпадает собой (блок), а не предметом.

---

## 1. Новые блоки (83–85, все < 0x80)

| ID | Имя | ruName | Назначение | Примечание |
|----|-----|--------|------------|------------|
| **83** | ResinTorch | Смоляной факел | Блок+предмет, свет **15** (Torch=14, +1), ярче обычного факела | Не «тёплый оттенок» — block light монохромный. 넉넉 подхватывается baked BFS через scanChunkGlowrock (любой блок с light>0 сканируется) — динамический пул не нужен |
| **84** | HayBlock | Сноп сена | Блок-декор (4 сена → 1 сноп); пока без механик горения | |
| **85** | PalmRoof | Пальмовая кровля | Блок-декор (4 листья пальмы → 1 кровля) | |

**Glass (стекло) — ОТЛОЖЕН до 5.5.** Причина: в render pipeline нет transparent bucket/material для alpha-blend стекла (листва — alphaTest/depthWrite=true, вода — отдельный MeshBasicMaterial). Alpha-blend Glass потребовал бы depthSort или отдельный renderPass — это отдельный рефакторинг, рискующий FSR/SSGI/сортировкой. **Не заменяем cutout-заглушкой.** Решение зафиксировано в этом плане и в отчёте.

### Использованные ID (блоки)
- 83: ResinTorch (используется)
- 84: HayBlock (используется)
- 85: PalmRoof (используется)
- 86: (зарезервирован, пока не используется — Glass в будущем)

---

## 2. Новые предметы (323–332)

| ID | ruName | Теги | Food | Примечание |
|----|--------|------|------|------------|
| **323** | Смола | — | — | Побочный дроп хвойных; для смоляного факела |
| **324** | Хвоя | **fiber** | — | Побочный дроп хвойных; для верёвки |
| **325** | Шишка | — | — | Дроп с **кедра (LogCedar)** и **сосны (BarkPine)**, НЕ с ели (LogSpruce); перерабатывается в орехи |
| **326** | Кедровый орех | **food** | heal: 2 | 1 шишка → 2 ореха (без станции) |
| **327** | Баобабовый плод | **food** | heal: 4 | Дроп с баобаба |
| **328** | Финик | **food** | heal: 2 | Дроп с финиковой пальмы |
| **329** | Пальмовое волокно | **fiber** | — | Дроп с пальмы; для верёвки |
| **330** | Юкка-волокно | **fiber** | — | Дроп с юкки; для верёвки |
| **331** | Кактусовая мякоть | **food** | heal: 1 | Дроп с кактуса |
| **332** | Сено | **fiber** | — | Дроп с сухой травы; для верёвки и блока-декора |

**Cloth (ткань, ID 333) — НЕ ДОБАВЛЯЕМ в 5.4.** Причина: нет применения в этой фазе (мёртвый предмет без рецептов/использования). **Откладываем до появления использования.** ID 333 не резервируется, не добавляется в ITEM_DEFS.

---

## 3. Новые рецепты

### Шишка → кедровые орехи (shapeless, hand)
```
{ key: 'cone_to_cedar_nuts', station: 'hand', out: { id: CedarNut, count: 2 }, shapeless: [exact(Cone)] }
```
1 шишка → 2 кедровых ореха. Без станции.

### Волокно → верёвка (shapeless, hand) — добавление к существующей верёвке
```
{ key: 'rope_from_fiber', station: 'hand', out: { id: Rope, count: 1 }, shapeless: [tag('fiber', 2)] }
```
Тег `fiber` покрывает: PineNeedle(324), PalmFiber(329), YuccaFiber(330), Hay(332), **Reed(52, существующий block-item)**.
- `hasItemTag` работает для block-item Reed(52) через `ITEM_DEFS[52].tags` — тег добавляется к существующему предмету-блоку.
- `tag('fiber', 2)` матчит смешанные волокна (хвоя+сено, пальма+юкка и т.д.) — тест покроет.

Старый рецепта верёвки не существует — это первая верёвка в системе. Тростник (Reed) тоже получает тег `fiber` → можно крафтить верёвку из тростника (ранее не было ни рецепта, ни тега).

### Смоляной факел (shapeless, hand)
```
{ key: 'resin_torch', station: 'hand', out: { id: ResinTorch, count: 4 }, shapeless: [exact(Stick), exact(Resin)] }
```
1 палка + 1 смола → 4 смоляных факела. Свет 15 (обычный факел = 14, +1). Не ломает обычный факел (отдельный BlockId).

### Сноп сена (shapeless, hand)
```
{ key: 'hay_block', station: 'hand', out: { id: HayBlock, count: 1 }, shapeless: [exact(Hay, 4)] }
```
4 сена → 1 сноп сена (блок-декор).

### Пальмовая кровля (shapeless, hand)
```
{ key: 'palm_roof', station: 'hand', out: { id: PalmRoof, count: 1 }, shapeless: [exact(LeavesPalm, 4)] }
```
4 листья пальмы → 1 пальмовая кровля (блок-декор).

### Доски новых пород — УЖЕ ЕСТЬ, не дублировать
Все 8 рецептов (спruce/cedar/fir/larch/baobab/saxaul/palm + maple/ash/birch/linden/pine) уже в Crafting.ts.

### Стекло (sand→glass) — ОТЛОЖЕН до 5.5 (см. раздел 1)
SmeltRecipe не добавляется в 5.4 — Glass блок не добавляется.

---

## 4. Побочные дропы при ломании (Game.ts)

В Game.ts, после `const dropId = miningDropOfBlock(id, ...)` и основного `this.drops.spawn(dropId, ...)`, добавить побочные спавны. **Детерминированные через hash2D(x, z, seed⊕y).** Побочные дропы — только ДОБАВИТЕЛЬНЫЕ, без дублей базового дропа.

**Факты о базовых дропах (до правок):**
- Cactus(79): нет в DROP_OVERRIDE, нет в ORE_BY_BLOCK → dropOfBlock = сам Cactus (блок). Базовый дроп: Cactus блок.
- Yucca(74): нет в DROP_OVERRIDE → базовый дроп: Yucca блок.
- DryGrass(80): нет в DROP_OVERRIDE → базовый дроп: DryGrass блок.
- DeadBush(81): нет в DROP_OVERRIDE → базовый дроп: DeadBush блок.
- LogSpruce(56), LogFir(60), LogLarch(62): нет в DROP_OVERRIDE → базовый дроп: сам блок (брёвна).
- LogCedar(58), LogBaobab(69), LogSaxaul(71), LogPalm(72): нет в DROP_OVERRIDE → базовый дроп: сам блок.
- BarkPine(24): есть в DROP_OVERRIDE? Нет — BarkPine не в DROP_OVERRIDE → базовый дроп: сам BarkPine (бревно сосны). (Обратите внимание: `isBark` включает BarkPine, и это топорный блок — дроп сам bark.)

**Побочные дропы (добавление, детерминированные):**

| Блок (факт) | Побочный дроп | Шанс/кол-во | Примечание |
|------------|---------------|-------------|------------|
| LogSpruce(56), LogFir(60), LogLarch(62), LogCedar(58), BarkPine(24) | Resin (323) | 30% × 1 | Смола — все хвойные |
| LogSpruce(56), LogFir(60), LogLarch(62), LogCedar(58), BarkPine(24) | PineNeedle (324) | 80% × (1 + (hash&1)) | Хвоя — все хвойные, 1–2 |
| LogCedar(58), BarkPine(24) | Cone (325) | 40% × (1 + (hash&1)) | **Шишка ТОЛЬКО с кедра и сосны**, не с ели (Spruce) |
| LogBaobab(69) | BaobabFruit (327) | 35% × (1 + (hash&1)) | Баобабовый плод |
| LogPalm(72) | Date (328) | 50% × (2 + (hash&3)) | Финик, 2–4 |
| LogPalm(72) | PalmFiber (329) | 60% × (1 + (hash&2)) | Пальмовое волокно, 1–3 |
| Yucca(74) | YuccaFiber (330) | 50% × (1 + (hash&1)) | Юкка-волокно, 1–2 |
| Cactus(79) | CactusFlesh (331) | 40% × (1 + (hash&1)) | Кактусовая мякоть, 1–2 |
| DryGrass(80) | Hay (332) | 50% × (1 + (hash&1)) | Сено, 1–2 |
| DeadBush(81) | Stick (281) | 40% × (1 + (hash&1)) | Палки из мёртвого куста, 1–2 |

Реализация: в Game.ts после основного дропа добавить проверку `id` на эти блоки, `hash2D(x, z, seed⊕y) < threshold` для детерминизма.

**Не ломать текущие дропы:** брёвна, листва, ягоды, грибы — остаются как есть. Побочные дропы только ДОБАВЛЕНИЕ.

---

## 5. Новые теги (items.ts)

- **`fiber`** — тег для волокон: PineNeedle(324), PalmFiber(329), YuccaFiber(330), Hay(332), **Reed(52, существующий block-item)**.
  - `hasItemTag` работает для block-item Reed(52): `ITEM_DEFS[52] = { id:52, ..., tags: [...] }` — тег добавляется к существующему предмету.
  - `tag('fiber', 2)` матчит смешанные волокна (хвоя+сено, пальма+юкка и т.д.) — тест покроет.
- **`food`** — уже есть. Новые еды: CedarNut(326, heal 2), BaobabFruit(327, heal 4), Date(328, heal 2), CactusFlesh(331, heal 1) — все с тегом `food` + `food: { heal: N }`.

---

## 6. QA и доказательства

### Unit-тесты (встроенные + чистые функции)

**ItemRegistry (items.ts):**
- Новые предметы есть в ITEM_DEFS (323–332) — `getItemDef(id) !== undefined`
- Тег `fiber` — `hasItemTag(id, 'fiber')` для PineNeedle(324), PalmFiber(329), YuccaFiber(330), Hay(332), Reed(52)
- **Смешанные волокна:** `matchRecipe` с grid из PineNeedle + Hay матчит рецепт rope_from_fiber → 1×Rope
- Food: `getItemDef(id).food?.heal` для CedarNut(2), BaobabFruit(4), Date(2), CactusFlesh(1)
- Тег `food` — `hasItemTag(id, 'food')` для новых ед

**Рецепты (Crafting.matchRecipe / countCraftable):**
- Шишка → 2 кедровых ореха: 1×Cone → craft → 2×CedarNut (countCraftable=1, consume → 2 nuts)
- Fiber → верёвка: 2× любого fiber (напр. PineNeedle + Hay) → 1×Rope
- Смоляной факел: 1×Stick + 1×Resin → 4×ResinTorch
- Сноп сена: 4×Hay → 1×HayBlock
- Пальмовая кровля: 4×LeavesPalm → 1×PalmRoof
- Доски новых пород: проверить, что существующие рецепты не сломались (напр. planks_from_spruce_log всё ещё craftable)

**Печь (Furnace.tickFurnace):**
- Песок + уголь → стекло: ОТЛОЖЕН (Glass не существует). В 5.4 тест печи не добавляется для Glass.
- Проверить, что существующие smeltRecipe не сломались (iron_ingot, copper_ingot и т.д.)

**Дропы (моделирование побочных через swap/test):**
- Ломание Cactus(79) → базовый дроп: Cactus блок + побочный: CactusFlesh (40%, детерминированно по hash2D)
- Ломание DeadBush(81) → базовый дроп: DeadBush + Stick (40%)
- Ломание DryGrass(80) → базовый дроп: DryGrass + Hay (50%)
- Ломание LogCedar(58) → базовый: LogCedar + (Resin 30%, PineNeedle 1–2, Cone 1–2)
- Ломание LogSpruce(56) → базовый: LogSpruce + (Resin 30%, PineNeedle 1–2), **без шишки**
- Ломание BarkPine(24) → базовый: BarkPine + (Resin 30%, PineNeedle 1–2, Cone 1–2)
- Ломание LogPalm(72) → базовый: LogPalm + (Date 2–4, PalmFiber 1–3)
- Ломание Yucca(74) → базовый: Yucca + YuccaFiber (50%)
- Ломание LogBaobab(69) → базовый: LogBaobab + BaobabFruit (35%)

**Регрессии (npm run build + npm run smoke PASS):**
- `build`: `tsc && vite build` — PASS
- `smoke`: запуск, чанки, built-in tests (OVERALL: PASS) — PASS
- Встроенные тесты mesher/terrain — PASS
- Регрессионные проверки: block-state, plants, ore, items, inventory, crafting, furnace, workbench, audit-ui, esc — PASS (smoke + ручная проверка тестов)

### Скриншоты (опционально, ≤1–2 попыток)
- Новые ресурсы/предметы в инвентаре (Resin, PineNeedle, Cone, CedarNut, BaobabFruit, Date, PalmFiber, YuccaFiber, CactusFlesh, Hay)
- Смоляной факел в мире (ставлен блок ResinTorch, свет 15)
- Сноп сена (HayBlock), пальмовая кровля (PalmRoof)
- Если среда не даёт — не тратить >2 попыток, приложить unit-тесты, пользователь проверит вручную

### Perf
- fillChunk не хуже бюджета (+30% от базового). Новые дропы — спавн pickup entities, не течь (утилизация как у существующих).

---

## 7. Отчёт (README/документация)

В `docs/qa/phase-5-4/README.md`:
- Что добавлено: ресурсы (список по биомам), предметы (ID-таблица), рецепты (список), блоки (ID-таблица), дропы (таблица побочных)
- ID-таблица новых блоков (83–85) и предметов (323–332)
- Решение по стеклу: отложено до 5.5 — transparent render-pass в pipeline нет, alpha-blend Glass требует depthSort/отдельный проход, риск FSR/SSGI/сортировки; не заменяем cutout-заглушкой
- Решение по ткани: не добавлена — нет применения в фазе, отложена до появления использования
- Тесты: какие проверены, результат
- Скриншоты (если есть)
- Подтверждение, что 5.3 не трогал (скриншоты 5.3, capture-all.json, README 5.3 — без изменений)

---

## 8. Версия и порядок

1. **План** (docs/PLAN-5-4.md) — сейчас (с правками)
2. **Код** по подшагам (без отдельного «ОК» — план принят с правками):
   - **Шаг А:** новые блоки (BlockRegistry.ts + BlockId: ResinTorch=83, HayBlock=84, PalmRoof=85) + новые предметы (items.ts: 323–332) + тег fiber для новых предметов + Reed(52)
   - **Шаг Б:** побочные дропы (Game.ts: switch по id блоков, hash2D детерминированный)
   - **Шаг В:** рецепты (Crafting.ts: cone→орехи, fiber→верёвка, смоляной факел, сноп сена, пальмовая кровля)
   - **Шаг Г:** QA-тесты (встроенные + smoke) + регрессии
3. `npm run build` + `npm run smoke` → PASS
4. Версия 0.0.0.5-5 (package.json, HUD/меню, документация)
5. Пуш в origin/main
6. Только после этого — запрос на закрытие 5.4

---

## 9. Не делать (по ТЗ)

- Новые тиры инструментов/брони из новых ресурсов (ломает прогрессию 4 тиров)
- Зелья, зачарования, фауна, НПС, боссы
- Кремень/стрелы (нет кремня в реестре — гравий есть, но кремень не добавим; без кремня стрелы не делаем)
- Кедровое/баобабовое масло (опционально — только если просто; пока не делаем)
- **Glass/стекло** — отложено до 5.5 (см. раздел 1)
- **Cloth/ткань** — не добавляем (нет применения)
- FSR 3.1, code-splitting, docs/qa/phase-5-2/, старые кадры 5.2 — не трогать
- Погода/биомы/рельеф — не трогать

---

## 10. ID-таблица (сводка — после правок)

### Новые блоки (BlockRegistry.ts → BlockId)
| ID | Имя | ruName | Статус |
|----|-----|--------|--------|
| 83 | ResinTorch | Смоляной факел | Используется (свет 15) |
| 84 | HayBlock | Сноп сена | Используется |
| 85 | PalmRoof | Пальмовая кровля | Используется |
| 86 | (резерв) | — | Зарезервирован под Glass (5.5) |

### Новые предметы (items.ts → ITEM_DEFS)
| ID | ruName | Теги | Food |
|----|--------|------|------|
| 323 | Смола | — | — |
| 324 | Хвоя | fiber | — |
| 325 | Шишка | — | — |
| 326 | Кедровый орех | food | heal: 2 |
| 327 | Баобабовый плод | food | heal: 4 |
| 328 | Финик | food | heal: 2 |
| 329 | Пальмовое волокно | fiber | — |
| 330 | Юкка-волокно | fiber | — |
| 331 | Кактусовая мякоть | food | heal: 1 |
| 332 | Сено | fiber | — |

**Cloth (333) — НЕ ДОБАВЛЯЕМ** (нет применения, отложено).

### Теги (новый)
- `fiber` — PineNeedle(324), PalmFiber(329), YuccaFiber(330), Hay(332), Reed(52, existing block-item)
- `food` — CedarNut(326), BaobabFruit(327), Date(328), CactusFlesh(331) (плюс существующие berries)

### Факты об именах блоков (важно для дропов)
| Блок | ID | ruName | Дроп (базовый) | Побочные |
|------|----|--------|----------------|----------|
| BarkPine | 24 | Сосна (кору) | BarkPine | Resin, PineNeedle, Cone |
| LogCedar | 58 | Кедр | LogCedar | Resin, PineNeedle, Cone |
| LogSpruce | 56 | Ель | LogSpruce | Resin, PineNeedle (без шишки) |
| LogFir | 60 | Пихта | LogFir | Resin, PineNeedle |
| LogLarch | 62 | Лиственница | LogLarch | Resin, PineNeedle |
| LogBaobab | 69 | Баобаб | LogBaobab | BaobabFruit |
| LogPalm | 72 | Пальма | LogPalm | Date, PalmFiber |
| Yucca | 74 | Юкка | Yucca | YuccaFiber |
| Cactus | 79 | Кактус | Cactus | CactusFlesh |
| DryGrass | 80 | Сухая трава | DryGrass | Hay |
| DeadBush | 81 | Мёртвый куст | DeadBush | Stick |
