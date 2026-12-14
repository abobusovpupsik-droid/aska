# Фаза 5.2 — архитектурный план

Статус: **на согласовании, кода фазы 5.2 не писать до «ОК»**.
Основание: исследование в [`RESEARCH-5-2.md`](./RESEARCH-5-2.md).

## Фиксированный content scope (утверждён пользователем)

Это обязательный список фазы, не optional backlog. Никаких ресурсов будущих биомов.

- Руды в любых биомах, только в камне на глубине ниже поверхности, жилы 2–6: уголь 5–60; медь/олово 10–50; железо 15–60; золото 25–70; селитра 15–55; сера 20–60; красный камень 10–45; лазурит 20–55; алмаз/изумруд 40–80. Drops: уголь, соответствующая руда/материал; руда ниже требуемого киркового тира не даёт drop.
- Растения: кусты брусники (лес/тайга), земляники (лес), облепихи (лес/склоны) ripe/empty; высокая трава (лес/луга), 3–4 цветка, 2 гриба, тростник у воды.
- Материалы целиком: уголь; все 11 руд; медный/оловянный/бронзовый/железный/золотой слитки; бревно, доски, палки, булыжник, песок, глина, верёвка, кожа, мясо, три ягоды, гриб, семена, порох, пули, дробь.
- Инструменты: кирка/топор/лопата × дерево 60, камень 132, бронза 200, железо 250; скорости ×2/×4/×5/×6.
- Оружие: мечи 4 тиров, кремнёвый мушкет с одним выстрелом и reload 2 секунды, использует только пули.
- Броня: кожаные и железные шлем/нагрудник/поножи/ботинки, defense points, `Player.applyDamage` с mitigation.
- Расходники: факел; сырое/жареное мясо, ягоды, сырой/жареный гриб лечат здоровье; health HUD обязателен.
- Станции: верстак 4 доски (2×2, открывает 3×3); печь 8 булыжников, smelting ores→ingots и cooking, fuel/progress block entity, данные round-trip.

## Архитектурные контракты

### A. Единое пространство ID и item tags

1. Block IDs и item IDs остаются append-only. Блоки остаются в старом byte-диапазоне; предметы/инструменты — в текущих диапазонах `256+`/`280+`. Не переиспользовать IDs старых сейвов.
2. Добавить `ItemTag` registry/предикаты (`planks`, `logs`, `stone_material`, `fuel`, `ore`, `berries`, `food`, `leather`, `iron_ingot`). Таблицы рецептов не включают ручные цепочки сравнений ID.
3. Перед реализацией зафиксировать таблицу ID всей фазы: руды, ресурсные растения, рабочий стол, печь, items, инструменты, оружие, броня. Для raw block byte состояние reserve high bit, поэтому block IDs данной фазы строго `< 128`; validation test это гарантирует. Остальные предметы могут занимать текущие свободные ID `256+` и далее.

### B. Recipe data + единый matcher

Концептуальный тип данных:

```ts
Ingredient = { itemId: number } | { tag: ItemTag }
Recipe =
  | { kind: 'shaped'; key: string; station: 'hand'|'workbench'; pattern: IngredientGrid; result: StackSpec; mirrored?: boolean }
  | { kind: 'shapeless'; key: string; station: 'hand'|'workbench'; ingredients: CountedIngredient[]; result: StackSpec }
SmeltRecipe = { key: string; input: Ingredient; fuel: Ingredient; seconds: number; result: StackSpec }
```

- Хранить в `RECIPES`/`SMELT_RECIPES`, не в `if`/switch на каждый предмет.
- Matcher — чистая функция без DOM/Three: `(gridWidth, gridHeight, slots, station) => Recipe|null`.
- Shaped: trim шаблон; проверить входное bounding box во всех смещениях, разрешить горизонтальное зеркало по умолчанию; все клетки вне шаблона пусты; ingredient tag совпадает через единый resolver.
- Shapeless: сопоставить количества item/tag как мультимножество, без зависимости от порядка/позиции.
- Результат рассчитывается при каждом update сетки; commit повторно валидирует рецепт + слот результата + output capacity, атомарно расходует входы.
- `2×2` UI использует 4 слота row-major, допускает только 1–2 wide/high recipes из allowlist простых ручных. `3×3` у стола — те же matcher/данные, расширенные recipes. Рецепт стола никогда не доступен в 2×2 только потому, что ингредиенты нашлись.

### C. Воксельные состояния и ресурсные растения

Raw byte интерфейс (формат чанка не меняет размер):

```text
BLOCK_ID_MASK = 0x7f
BERRY_READY_BIT = 0x80
raw = id | (ready ? BERRY_READY_BIT : 0)
```

- Единый модуль `BlockState.ts`: encode/decode/validate. Все системы, которым нужен тип блока, получают `blockIdOf(raw)`; ягодная логика — `metadataOf(raw)`/`berryReady(raw)`.
- `World.editLog`, `WorkerEdit`, `sliceVoxels` и save format передают raw byte, чтобы state не терялся на ремеше, выгрузке и reload. Старые saves с byte <128 читаются без миграции.
- Подготовить матрицу call sites до правки: `World.getBlockWorld/setBlockWorld`, `Chunk.getBlock/setBlock`, `PaddedVolume` light source/opacity, `Mesher` tile/opaque/cutout, raycaster, drops/mining, placement, worker output, SaveCode.
- Валидатор запрещает bit 7 у любого типа, кроме трёх ягодных кустов. ID base block ≤127.
- Руды — обычные opaque block IDs; block definition описывает `ore`, mining tier, drop id/count, texture tile.
- Resource plants (высокая трава, цветы, грибы, reed) — отдельные targetable IDs, отдельный cutout/crossed-quad mesh path; не смешивать с декоративным InstancedMesh из `FloraLayer`.
- Берри-сбор: ПКМ/use на ready-bush → выдать предмет (сколько войдёт, остаток — pickup entity либо не собирать), записать state bit=0 и cooldown. Пустой куст остаётся. ЛКМ по resource plant → drops, world block=Air.
- Регенерация: sparse persistent `berryCooldowns` по координатам только пустых кустов. По событию game-time при готовности проверить base block, установить bit, убрать cooldown. Глобальное время/таймеры корректно сериализуются; выгрузка колонок не сбрасывает срок.

### D. Печь/станции и сохранение

- Верстак: block capability `crafting_table`, открывает crafting overlay 3×3, `Recipe station=workbench`; верстак крафтится вручную из 4 досок в 2×2.
- Печь: block capability `furnace`, ПКМ открывает UI с input/fuel/output и progress. 8 булыжников создают печь в crafting grid 3×3. Плавка проходит по `SMELT_RECIPES` с длительностью; топливо — уголь и допустимые tags.
- `FurnaceState` хранить в sparse block-entity map `position -> state` (не в байте блока): input/fuel/output stack + progress/fuelTime. Машинное состояние round-trip в `SaveData`, с валидацией ID/count/durability при load. При добыче печи — корректно вернуть предметы либо выбросить их pickup entities; выбрать один контракт до реализации.
- Не добавлять массив/объект на каждый блок; только реально установленные печи и активные berry cooldowns занимают sparse entries.

### E. Предметы, инструменты, combat/food

- `ItemDef` расширяется optional tags/tool/armor/food/weapon/ammo; `ItemStack{id,count,durability}` остаётся прежним и компактным. Durability имеет смысл у инструментов/оружия, у материалов остаётся 0.
- Инструменты: 3 класса × 4 tiers, durability `[60,132,200,250]`, speed `[2,4,5,6]`; mining resolver проверяет class + tier. Кирка — камень/руды, топор — древесина, лопата — грунт. Для руды ниже required tier не выдавать drops (и либо запретить break, либо дать явно очень медленный break; предлагаемый контракт: блок не ломается эффективным действием/не даёт drop ниже уровня).
- Мечи 4 tier (wood/stone/bronze/iron) получают прочность и `meleeDamage`; отдельный action path для атаки можно подготовить, без мобов/анимационного combat в этой фазе. Огнестрельный мушкет — запасной этап внутри предметов: один заряд/выстрел, cooldown/reload 2 с, только пуля в ammo.
- Armor: 4 слота (head/chest/legs/feet), ItemDef defense points, `Player.applyDamage(raw)` API с clamp mitigation. Сложный damage types/effects — после появления мобов.
- Здоровья/голода в текущем коде не обнаружено. Решение: без hunger meter/decay; ягоды/мясо/грибы лечат через минимальный health pool/API. Health HUD обязателен; автоматическую регенерацию от голода не вводить. Создать все 8 подтверждённых частей кожаной/железной брони.

### F. UI interaction

- Сохранить текущий ghost stack, click/drag, merge/swap и ПКМ split/place-one. Вынести общие slot-transfer операции или проверить их на одинаковую семантику для inventory/craft/furnace.
- Craft grid и furnace slots имеют explicit slot capability; нельзя положить tool в fuel, unrelated item в furnace input, ничего руками в output.
- Результат крафта — preview; ЛКМ забирает одно повторение, Shift+ЛКМ (опционально) максимально возможный batch с корректным учётом output capacity.
- На закрытие интерфейса возвращать сетку и cursor в инвентарь; при заполнении — сохранять предметы/создавать pickup, не терять их.
- UI не создаёт Three geometry/material. Статичные иконки берутся из canvas/atlas/cache; renderer memory проверяется циклическим craft test.

## Подшаги после «ОК»

### 0. Отдельная AO-regression проверка — до контентных изменений

Диагноз: intentional AO-floor change в `7c7ede4` (`0.42 → 0.58`) оставила старый threshold `≤0.43` в `mesherValidation.ts`. Исправить только тест-контракт, не ослабляя визуальный AO: полностью закрытая полость должна давать `max≈0.58` на top face и нижний предел около `0.36` на наиболее затемнённой directional face. Тест делает диапазонные assertions, запускаются smoke и mesher tests; ожидаемый `[AO TEST] sealed room: PASS`. Отдельный небольшой commit, легко откатываемый независимо от фазы.

### 1. Руды

- Таблица 11 ores/block IDs + data-driven config по y/frequency/depth/drop/mining tier.
- Кластерные жилы в TerrainGenerator, проверки stone-only/surface/caves, deterministic seed, seam/performance tests.
- Atlas tiles: stone base + material speckles, normal/roughness coherent; block registry, drops, item tags.

### 2. Растения / ягодные кусты

- State helpers/raw-byte contract с backwards-compat tests.
- Resource plants generation/meshing/targeting/drop.
- Ripe/empty bushes, right-click harvest, sparse cooldown/regrowth/save-load.
- Проверка взаимодействия с уже существующим decorative flora, чтобы не было двойной плотности/нецелевых drops.

### 3. Предметы и tool tiers

- Append-only IDs/ItemDefs/material tags, icon fallback для предметов.
- Новые 4×3 инструменты и скорости/durability; drop/tier rules; тесты прочности и выпадения.
- Мечи; оружие/armor/item use slices по объёму.

### 4. Рабочий стол + crafting engine/UI

- Расширить существующий Crafting matcher до typed grid, tags, mirror/offset, station filtering.
- Inventory 2×2 mode и workbench 3×3 mode; recipes 15+ включая руки/станцию.
- UI: live preview, drag, split, place-one, result click; recipe tests из требования.

### 5. Печь и предметные рецепты

- Furnace block + placement/break; sparse persistent state; furnace slots/progress/fuel.
- Smelting ingots, roast meat/mushroom; save/load tests и output-slot edge cases.

### 6. Броня/еда/оружие

- Реализовать все 8 частей leather/iron armor, equip slots, defense points, `Player.applyDamage` mitigation; добавить health HUD и healing предметами.
- Мечи всех 4 тиров. Кремнёвый мушкет: один выстрел до reload 2 с, ammunition строго bullet; 2 железа + доска + порох; 8 пуль = 1 железный слиток + порох; порох = уголь + селитра; дробь из железа.
- Реализовать все обязательные materials из фиксированного списка, включая rope, leather, meat и все типы руды/слитков/ягод/семян/пороха/пуль/дроби. Кожа/ткань-производная без шерсти в текущем контенте: ткань только если выбранный согласованный источник есть; остальной явный список обязателен.

### 7. QA, доказательства и фиксация

- Unit: shaped pickaxe right/wrong shape; shapeless log→4 planks; tag matching; mirror; 2×2 dimension restrictions; печь ore+coal→ingot; berry state/drop/regrowth/save round-trip; mining tier drops.
- 500 pick-up/craft cycles: `renderer.info.memory.geometries` returns to baseline (or stable plateau); ensure event-driven UI no geometry allocations.
- Screenshots: 2×2 inventory, 3×3 workbench, craft pickaxe preview/result, placed workbench, furnace with smelting progress, ripe/empty bush, cave ore, ore pickup.
- Regression: smoke PASS incl AO; `esc-test.mjs`; UI audit; HUD; FSR 3.1 setting/build paths unchanged.
- Final `npx tsc --noEmit`, `npx vite build`, smoke + unit scripts, diff review; only then commit/push.

## Решения, требующие «ОК»

1. Подтвердить byte encoding high bit `0x80` для berry-ready state и временное ограничение BlockId <128 на этой фазе.
2. Подтвердить ПКМ/use для ягод, ЛКМ для срыва остальных растений, sparse cooldowns и health-healing вместо hunger.
3. Подтвердить AO тестовый контракт `[0.57,0.59]` для max fully-occluded face + нижняя грань около `0.36`, не менять AO table.
4. Подтвердить, что phase code starts with отдельный AO fix, затем пользовательский порядок: руды → растения → предметы → станции → рецепты → UI → QA.
5. Подтвердить объём мушкета/брони в этом этапе; предлагаемая защита/здоровье требует новых UI/HUD работ, хотя мобов пока нет.
