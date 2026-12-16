# План реализации Фазы 5.4.5

**Версия цели после приёмки:** `0.0.0.5-6`<br>
**Статус:** пользователь одобрил план и подтвердил сбор TeaLeaf ломанием TeaBush; реализация 5.4.5 начинается по утверждённой последовательности.<br>
**Зависимость:** исследование — [`docs/RESEARCH-5-4-5.md`](RESEARCH-5-4-5.md).

---

## 1. Цель и границы

Добавить азиатский и радужный биомы с плавными переходами; новые деревья/куст; радужную воду, листву, стволы и траву; обновить декор/resource plants старых биомов; сохранить существующие климат, горный overlay, погоду, деревья/растения, воду, PBR/atlas pipeline, реки/озёра, руды, пещеры и дропы.

Сохраняемые инварианты:

- `biomeAt`, `heightForBiome`, climate weights/tint и независимый mountain overlay остаются едиными архитектурными точками; без «стен» на границах.
- `fillChunk` — не более **+30% от записанного baseline** по median и p95.
- частицы и растения ограничены по памяти, освобождают GPU resources при выгрузке/выключении.
- BlockId append-only, строго `<0x80`; ID 86 зарезервирован под Glass; новые блоки не переиспользуют существующие ID.
- Никаких новых тиров инструментов/брони, зелий/зачарований, фауны/NPC/боссов, Glass/Cloth и отложенных систем.
- 5.3 артефакты не менять. 5.4.5 кадры/отчёты — только в `docs/qa/phase-5-4-5/`.
- Фаза 5.4 не считается визуально подтверждённой задним числом: её честный статус уже записан в `docs/qa/phase-5-4/README.md`.

---

## 2. Предложенный лимит блоков

| ID | BlockId proposal | Реализация/роль |
|---:|---|---|
| 86 | Glass | Зарезервирован; не трогать |
| 87 | `LogMagnolia` | Ствол магнолии |
| 88 | `LeavesMagnolia` | Cutout-листва магнолии |
| 89 | `TeaBush` | Asian resource plant; yields `TeaLeaf=333` |
| 90 | `LogSequoia` | Ствол секвойи |
| 91 | `LeavesSequoia` | Cutout-листва секвойи |
| 92 | `LogRainbow` | Тинтуемый радужный ствол |
| 93 | `LeavesRainbow` | Cutout/tintable радужная листва |
| 94–127 | Свободно | 34 ID остаются свободны; не резервировать без задачи |

Sakura использует имеющиеся `LeavesSakura=13`/`leaves_sakura`. Grass — существующий tintable `Grass`; Rainbow Water — общий water shader. Запланировано 7 новых BlockId из 41 доступного (87–127). Любой новый блок сверх таблицы сначала сверить с budget; при превышении 127 — остановиться и согласовать.

Новые append-only tiles: `bark_magnolia`, `leaves_magnolia`, `tea_bush`, `tea_leaf`, `bark_sequoia`, `leaves_sequoia`, `bark_rainbow`, `leaves_rainbow`. Атлас станет 98/196 тайлов; normal/roughness генерируются штатным `atlasBuild.ts` из `tileArt.ts`. Никакого отдельного atlas/material pipeline или внешних текстур.

**Новый предмет:** `MaterialItemId.TeaLeaf = 333`, отображение через `tea_leaf`. Чайный лист — собираемый материал, не еда; рецепт/крафт/зелье не включать без отдельного согласования. `Cloth` не добавлять.

---

## 3. Последовательность работ

### Шаг 0 — зафиксировать решения и baseline (до реализации)

1. Сохранить одобренные решения пользователя и неизменённые baseline-файлы; зафиксировать seeded QA coordinates для новых биомов/переходов и пройти BlockId budget check.
2. Сохранить неизменёнными baseline-файлы 5.3; новые измерения и доказательства писать отдельно.
3. Зафиксировать координаты/seed для Asian, Rainbow, двух переходов, mountain overlay, каждой старой зоны, воды/погоды; использовать повторяемый seed и уникальные точки.
4. Проверить BlockId/table ещё раз перед первым изменением реестра. При любом прогнозе больше 41 нового блока — **не кодировать**, сначала согласовать пересмотр бюджета.

### Шаг 1 — биомы, климат, переходы и высота

1. Сохранить сигнатуру `biomeAt()` и семантику текущих четырёх нормализованных климатических `weights`/климатического `primary`. Различать базовый климатический ID и региональные Asian/Rainbow labels; добавить отдельные `regionalWeights` и region selector. Специальные маски seed-зависимые, крупномасштабные, warped и smooth. Asian ограничен подходящим влажно-умеренным климатом, Rainbow — редкая связная область; перекрытие масок исключить или мягко нормализовать. `WeatherClimate.primary` продолжает получать базовый климатический биом.
2. Переиспользовать существующие temp/moisture поля; сохранить frequencies, warp и altitude lapse. Не превращать горы в ещё один взаимоисключающий биом и не включать `mountain` в сумму climate/regional weights.
3. Добавить профили Asian/Rainbow в `heightForBiome()` и фактический `TerrainGenerator.baseHeightFloat()`. На переходах сочетать базовый рельеф из четырёх climate weights с regional contribution, используя общие для колонки шумовые samples; у Asian — мягкий умеренный холм, у Rainbow — мягкий низкоамплитудный рельеф. Для старых четырёх профилей не менять параметры глобально. Отдельный mountain relief остаётся поверх смеси.
4. Сохранить порядок/условия воды, рек, озёр, пещер, руд, пляжа и снеговой линии. Новые биомы по умолчанию используют текущие Grass/Dirt; не добавлять новые ground blocks.
5. Новые Asian/Rainbow регионы наследуют базовые climate weights для погоды; существующие desert/taiga snow/weather behavior не регрессируют. Regional label не передаётся как `WeatherClimate.primary`.
6. Расширить общий tint generator для Asian tint и Rainbow weight/spectrum. Синхронно обновить использование в World и Flora materials; не заменять snow cap/mountain tint.
7. Добавить тесты: четыре climate weights конечны и суммируются примерно в 1; regional weights детерминированы и лежат в [0,1]; новые регионы достигаются по фиксированным координатам; transition scan не имеет резких перепадов; старые климатические/горные/снеговые проверки проходят; helper и фактический генератор проверяются оба.

**Гейт шага:** переходные cross-section и старые seed-сценарии не показывают стен; CPU terrain и tint GLSL используют одинаковую семантику weights.

### Шаг 2 — BlockId, registry и текстуры

1. Добавить только BlockId 87–93 append-only и TileName/TileOrder append-only. Не назначать 86 и не менять старые ID.
2. Для каждой записи согласованно обновить `BLOCKS`, `BLOCK_ITEM_IDS`, `RESOURCE_PLANT_IDS` (для TeaBush), `isBark`/`isLeaves`, `AXE_BLOCKS`/hardness/log tags, `DROP_OVERRIDE` только если действительно нужен, cutout/tint/wind flags и item/block icon mapping. `TeaBush` зарегистрировать как cutout/crossed resource plant и block-item; его чайный лист идёт отдельным предметом.
3. Добавить восемь tile painters в `tileArt.ts`: семь блоковых (bark, leaves, plant) плюс `tea_leaf` item icon; все различимы в 32×32 и имеют корректные height/roughness. Проверить build всех трёх атласов, UV стабильность прежних entries и отсутствие PBR/alpha bleed.
4. Добавить `MaterialItemId.TeaLeaf=333` и material definition с `tea_leaf` icon, без food/recipe tags. Проверить ID 333 не совпадает ни с существующими MaterialItemId, ни с equipment.
5. Для новых брёвен добавить стандартный путь к generic Planks по принятому pattern; без новых материалов для инструмента/брони и без изменения существующей прогрессии.
6. Не вводить отдельные IDs для Rainbow grass/water или новый Sakura leaves tile.

**Гейт шага:** все семь IDs зарегистрированы ниже 128; старые atlas UV не сдвинулись; leaves cutout и trunks solid/tintable как задумано.

### Шаг 3 — деревья и растения

1. Добавить Magnolia и Rainbow species descriptors; Sequoia добавить с весом только в `taiga`. Обновить `treeSpecies.ts`, типы, `ALL_SPECIES`, `BARK`/`LEAVES` maps и базовые/regional biome weights. Держать выбор детерминированным; секвойя редкая и не вытесняет существующие таёжные породы.
2. Включить Sakura только вместе с Asian regional weight; trunk mapping — существующий `BarkMaple`, leaves — ID 13. Не создавать новый Sakura BlockId.
3. Учесть все новые trunks/leaves в mesh/crown/leaf metadata, `isBark`/`isLeaves`, axe/log/drop/item path; обновить `Mesher.speciesOf` cases, чтобы новая листва не попадала в default Oak metadata.
4. Добавить TeaBush в существующий cell-based `resourcePlantAt`/`stampResourcePlants`, а не как mesh на каждый кадр. Размещать только в Asian region на подходящем грунте, не в воде и не внутри дерева; сбор выдаёт `TeaLeaf=333`.
5. Harvest mode утверждён: при ломании TeaBush обычный block-item drop сохраняется, дополнительно детерминированно выпадают 1–2 `TeaLeaf=333`; куст удаляется, cooldown/regrowth/save-state не добавляются. Не добавлять чайный рецепт/еду; BlockState bit `0x80` остаётся зарезервированным для berry-ready.
6. Старые resource plants выбирать/смешивать по weights у границ, сохраняя типы, дропы, cooldown/state berries и рост через обычный World edit/remesh путь.
7. Добавить QA для распределения пород, Sequoia только в тайге, chunk seams, повторного seed, листьев Sakura ID 13, tea item/harvest, неперекрытия поверхности и смешанных transition bands.
7. Исправить и проверить lifetime `FloraLayer`: dispose per-chunk cloned geometry в `removeChunk()`, удалить/освободить все chunk entries в общем `dispose()`, не оставлять удалённые meshes в Maps/scene. Проверить выгрузку/перезагрузку чанков и смену LOD/density.

**Гейт шага:** Sakura реально штампует `LeavesSakura`; все новые породы одинаковы при повторной генерации/на швах; многократная выгрузка не наращивает GPU geometry.

### Шаг 4 — Rainbow water, leaves, trunks и grass

1. В существующий WaterSurface shader добавить дешёвый world-space spectrum, строго замаскированный Rainbow weight. Применять цветовой mix к воде без изменения opacity, depth, Fresnel, refraction/reflection, wave/SWE и water render order. Вне rainbow weight эффект равен текущему.
2. `Grass` остаётся тем же block; обновить tint для grass top/side с учётом альфа-маски, чтобы не перекрашивать dirt. `LeavesRainbow` cutout и `LogRainbow` solid получают спектральный tint; обычные бревна не становятся радужными.
3. В `floraMaterial` использовать тот же biome/rainbow tint helper, чтобы визуальная трава/цветы в Rainbow соответствовали блоковой траве. Не перекрашивать меши per-frame на CPU.
4. Время спектра — медленный, не мигающий дрейф. Отключить новый Rainbow tint вне зоны и оставить существующую воду/растительность в старых биомах прежней.
5. Проверить кадры RGB/HSV полос, плавный вход/выход на границе, regular-vs-rainbow water и переключение времени; убедиться, что другие воды не изменились.

**Гейт шага:** Rainbow readably colorful, но без flashing/aliasing; обычная вода и обычные trunks остаются нормальными; shader compiles на целевом WebGL path.

### Шаг 5 — оживить старые биомы без смены их механик

1. Использовать текущие блоки/декор: temperate — существующие ягоды/цветы/грибы/трава; taiga — брусника/грибы/хвойные/лишайник; desert — кактус/сухая трава/мёртвый куст; savanna — сухая трава/кусты/саванна-деревья; mountain — лишайник/редкий подлесок; у воды — Reed.
2. Повысить выразительность группировкой и весовым blending по текущим полям, но не удалять виды, не дублировать drops и не менять зрелость/сбор ягод. Seed стабильный, cell/column-based, нет per-frame генерации.
3. Проверить Flora LOD/density и visual density на обычном/низком пресете; избежать цветочного overdraw и заселения песка/камня неподходящей флорой.
4. Оставить хвойные/пустынные/саванновые побочные дропы 5.4 и все предыдущие drops нетронутыми.

### Шаг 6 — weather/particles и полная QA

1. Сохранить контракт `WeatherState` и существующие none/rain/snow правила; новые биомы используют фактическую температуру/влажность, taiga/mountain snowline, desert no-rain.
2. Сохранить precipitation pool 1400. Добавить одобренный Sakura-petal pool: capacity не больше 192, детерминированный camera-relative recycle, выключение вне Asian/при выключенных или низких VFX-настройках и полноценный `dispose()`.
3. Unit/regression tests (см. раздел 4), screenshot capture в `docs/qa/phase-5-4-5/`, perf report в той же папке. Никаких кадров в каталоге 5.4.
4. Выполнить `npm run build` и `npm run smoke`; оба должны быть PASS. Проверить browser errors, чанки drained и встроенные World/Terrain/phase tests.
5. После полного PASS обновить версию до `0.0.0.5-6` в `package.json`, HUD/меню/документации, добавить отчёт/QA ссылки, повторить финальные `build` и `smoke`.
6. Только после прохождения всего acceptance — push в `origin/main`; затем запросить закрытие 5.4.5. До согласования плана и до PASS ничего не пушить.

---

## 4. QA-план и критерии приёмки

### Чистые unit/invariant проверки

- `biomeAt`: одинаковые координата/seed → одинаковый sample; четыре climate weights конечны и суммируются примерно в 1; regional Asian/Rainbow weights детерминированы и в [0,1]; оба новых региона представлены на стабильных тест-координатах; `mountain` остаётся независимым.
- Climate: temperature/humidity в [0,1], height lapse сохраняется; desert weather остаётся сухим; mountain/taiga snow rules прежние.
- Height: проверять actual `TerrainGenerator.heightAt/groundHeightAt`, не только `heightForBiome`; серия координат на каждом biome seam не образует cliff/wall; sea level, rivers/lakes/caves/ores regression.
- Tint: `validateBiomeTintGlsl`, shader compile smoke; world/Flora tint совпадает по смыслу; old biome palettes/snow cap/mountain tint не регрессируют; grass-side alpha не красит землю.
- Sakura: `getBlockDef(LeavesSakura)`, `isLeaves`, `tileForFace`, `treeAtColumn`, `stampTrees`/crown output — каждый явно проверяет ID 13 и его отображение в генерации/meshing. Отдельно зафиксировать legacy mined drop: текущий `DROP_OVERRIDE` отдаёт generic `Leaves`; не менять его молча.
- Tree registry: deterministic species, Bark/Leaves mappings, item/drop/tool-class/planks behavior; cross-chunk tree placement/crown metadata identical.
- Resource plants: все существующие biomes/IDs/drops, berry state/regrowth, Reed near water; TeaBush deterministic только в Asian region, при ломании даёт обычный block drop + deterministic 1–2 TeaLeaf=333; никакого cooldown/persistence/regrowth.
- Water: regular-water path unaffected at rainbow weight 0; rainbow mask only changes color; shader keeps existing alpha/Fresnel/refraction/reflection/waves.
- Weather/particles: deterministic weather; precipitation pool capacity never grows; Sakura pool ≤192 and disabled outside Asian; dispose/recreate leaves no scene children or GPU resources accumulated.
- Flora lifetime: repeated add/remove/rebuild/density/LOD cycles do not increase live cloned-geometry count; dispose clears per-chunk maps and geometry.

### Интеграционные проверки

- `npm run build` — PASS.
- `npm run smoke` — PASS: runtime ready, chunks drained, built-in World/Terrain/5.4.5 tests PASS, browser errors none.
- Seeded visual views: Asian forest/Sakura/Magnolia/TeaBush; separate taiga Sequoia scene; Rainbow foliage/trunk/grass/water; two smooth biome boundaries; mountain overlay; old temperate, taiga, desert, savanna, river/lake, snowy scene, resource plants.
- Зафиксировать `camera`/seed/biome/weights/HUD координаты для каждого кадра; menu/overlay скрыты; реальные кадры с уникальными hashes. Каталог только `docs/qa/phase-5-4-5/`.
- Старые capture/report PNG в `docs/qa/phase-5-3/` и `docs/qa/phase-5-4/` не перегенерировать и не перемещать.

### Performance gates

Сравнение тем же seed 1337, радиусом 6, 25 координатами и теми же cold/warm фазами; отдельный отчёт в `docs/qa/phase-5-4-5/`.

| Режим | Baseline median / p95 | Потолок +30% median / p95 |
|---|---:|---:|
| Cold | 92.138 / 117.301 ms | 119.780 / 152.491 ms |
| Warm | 36.212 / 49.438 ms | 47.076 / 64.269 ms |

Обе метрики в обоих режимах ≤ потолка; при превышении сначала оптимизировать кэш/шумовые выборки, не принимать с регрессией.

### Общие критерии PASS

1. Asian и Rainbow генератся deterministically, встречаются в поиске/QA и имеют плавные границы; существующие биомы доступны и узнаваемы.
2. Sakura/Magnolia в Asian, Sequoia только в тайге, TeaBush/TeaLeaf в Asian и Rainbow tree/log/leaf forms корректно генерируются и отображаются; `LeavesSakura=13` проходит отдельную регрессию.
3. Rainbow tint есть на grass/leaves/trunks/water, но не расползается на обычные регионы/обычные брёвна/обычную воду.
4. Старые растения, harvest/drops, ягоды/regrowth, руды, реки/озёра/пещеры, mountain overlay, погода и PBR проходят регрессии.
5. BlockId — append-only 87–93, Glass 86 нетронут, ID <0x80; atlas old UV стабильны.
6. `fillChunk` остаётся в +30%; particles/FloraLayer не текут при перемещении/выгрузке.
7. Все отдельные capture PNG/JSON/README 5.4.5 существуют в новом каталоге; нет подмены искусственно нарисованными кадрами.
8. Build и smoke PASS; только потом версия/docs и push.

---

## 5. Не включать

- Glass (ID 86), Cloth, новые тиры инструментов/брони, зелья/зачарования, фауна/NPC/боссы.
- Новый прозрачный render pass или отдельный RainbowWater BlockId.
- Переписывание/замена текущих генераторов, atlas/PBR, WeatherState, chunk pipeline или world-save encoding.
- Перемещение/пересоздание артефактов Phase 5.3/5.4; изменение FSR 3.1, code-splitting и старых кадров.
- Brewing/крафт/еда/зелья из TeaLeaf и чайные рецепты без отдельного одобрения. `TeaLeaf=333` как собираемый материал одобрен.

---

## 6. Одобренные решения пользователя

Пользователь одобрил план и зафиксировал:

1. TeaBush даёт собираемый материал `TeaLeaf=333`, новый тайл `tea_leaf`; предмет — не еда, без рецепта/крафта в этой фазе.
2. Сбор TeaLeaf: ломание удаляет TeaBush; выдаётся обычный block-item drop и дополнительно deterministic 1–2 TeaLeaf. Cooldown/regrowth/save-state не нужны.
3. Sequoia — редкая порода **только в тайге**, не в Asian/temperate corridor.
4. Rainbow water — низкочастотный медленно дрейфующий спектр, строго внутри Rainbow weight.
5. Sakura использует existing `LeavesSakura=13`; trunk reuse `BarkMaple`, без нового Sakura ID.
6. Sakura petals — отдельный fixed pool до 192, с deterministic recycle и `dispose()`.
7. BlockId 87–93 и Glass 86 остаются по таблице; TeaLeaf занимает отдельный item ID 333, Cloth не добавляется.

Исследование и план завершены; дальнейшая реализация следует разделу 3 и acceptance gates. Артефакты 5.3/5.4, FSR 3.1, code-splitting и старые кадры не трогать.