# Фаза 5.3 — QA-отчёт (закрытая фаза)

Фаза закрывается только после визуального QA, пуша в `origin/main` и бампа версии до `0.0.0.5-3`.

## Снимки выполненных кадров

Все файлы только в `docs/qa/phase-5-3/`; `docs/qa/phase-5-2/` не менялся и не затрагивался.

| # | Файл | Сцена | Witness | Координаты | Примечание |
|---|---:|---|---|---|---|
| 1 | `01-taiga-five-conifers-berries.png` | Тайга: пять пород хвои + брусника | offline PASS (pine/cedar/spruce/fir/larch, BerryLingonberry); biome taiga 1.0 | `(-2656, 2240)` | Снеговая линия 1.0; переснято с высотой 38 и FOV 68 для подавления широколиственного фона |
| 2 | `02-desert-species-dunes.png` | Пустыня: дюны, баобаб, саксаул, пальма, юкка, сухая трава | offline PASS (desert 0.9994, baobab/saxaul/palm, Cactus/Yucca/DeadBush/DryGrass) | `(-2635, 2045)` | Переснято с камерой 40; песчаная территория доминирует |
| 3 | `03-snowfall.png` | Снежный биом со снегопадом | offline PASS (5 видов snow-capped, spruce/fir включены); runtime PASS (snow, precip=1, 1400/1400 частиц) | `(-2544, 2288)` | Захвачено после increase снежинки до 0.28 юнитов для читаемости на 960×540 |
| 4 | `04-mountain-overlay.png` | Горный overlay: скалы, обрывы, высотные пояса | offline PASS (mountain 0.70 ≥ 0.60, snowy 1.0, 5 снежных пород) | `(-2640, 2448)` | Без пост-процессов, day |
| 5 | `05-transition-forest-taiga.png` | Плавный лес → тайга, без резкой стены | offline PASS (temperate 0.70 / taiga 0.30, обе ≥ 0.15) | `(-2576, 2288)` | |
| 6 | `06-transition-forest-desert.png` | Плавный лес → пустыня, без резкой стены | offline PASS (temperate 0.45 / desert 0.55, обе ≥ 0.15) | `(-2628, 1988)` | Переснято с сушей в кадре; witness = desert-сторона перехода |
| 7 | `07-river.png` | Естественная река: природные water voxels над руслом | offline + runtime PASS (waterId=12, riverFactor 0.966, edits=0) | `(-760, 170)` | Переснято на natural river候选 `(-760,170)` вместо старого кадра |
| 8 | `08-lake.png` | Естественное озеро: природные water voxels, не река | offline + runtime PASS (waterId=12, riverFactor 0, edits=0) | `(668, 584)` | |
| 9 | `09-natural-cave-ore.png` | Естественная пещера и природная руда в стене | offline + runtime PASS (cave=Air, ore=RedstoneOre, hit=136,16,-120, edits=0); raycast без ручных правок | `(137, -120)` | Камера `142.5,18,-119.5`, yaw π/2, pitch -0.52 |

JSON-свидетельства: `capture-biomes.json`, `capture-taiga.json`, `capture-desert.json`, `capture-snowy.json`, `capture-ridges.json`, `capture-forestDesert.json`, `capture-water.json`, `capture-river.json`, `capture-cave.json`.

## Скорость съёмки (ускорение)

- Viewport 960×540; SSGI off, SSAO off, low tier;PBR-проход выключен (`pbr=0`).
- Захват начинается по готовности локального радиуса 1 (3×3 чанков), а не по полному drain radius 6; глобальная очередь может быть не пустой в момент кадра — это нормально для локальной съёмки.
- Время фиксируется через `__askaSetTimeOfDay`; для биомов — день, для гор — день; снегопад — `__askaSetPrecipitation(1)`.
- Один browser page на сцену; агрегация browser errors через `allErrors`.
- HUD скрыт для кадров.

## Runtime fix

Причина `Cannot read properties of null (reading 'texture')`: URL-пресет SSGI мог включить эффект в composer, тогда как предварительное решение о создании velocity/depth pass опиралось на качество/настройки и не учитывало URL-resolved пресет. В итоге SSGI получал null render target при инициализации.

Исправление в `src/engine/Game.ts`: выбор необходимости velocity/depth pass теперь учитывает `resolveSsgiPreset(...)` — те же разрешённые параметры, что и фактическая сборка pass. Исправление выделено в отдельный коммит **`3781213`** (`fix(runtime): allocate velocity pass for URL SSGI preset`). FSR 3.1 не изменялся.

## Снегопад: читаемость частиц на 960×540

До правки снежинки были 0.09 юнитов — на 960×540 и обычных дистанциях камеры они почти не различались, хотя пул был полным (1400/1400, movedParticles=1400). После увеличения Material.size до 0.28 юнитов кадр `03-snowfall.png` показывает явный сильный снегопад; пул, емкость и объект `Points` остались неизменными (1400, 1400, 1).

## Perf: fillChunk (воспроизводимое сравнение)

Baseline воспроизведён с чистого commit **`65f39a1`** (до изменений фазы 5.3); та же методика: seed 1337, 25 фиксированных координат chunk `(cx,cz) ∈ {-6,-3,0,3,6}²`, `cy=0`, один cold `fillChunk`, немедленный повтор тем же генератором для warm, median/p95. Исходный прогон: `fillchunk-baseline-reproduced.json`.

| Режим / метрика | Baseline ms | Текущий ms | Изменение |
|---|---:|---:|---:|
| cold median | 92.14 | 100.96 | +9.58% |
| cold p95 | 117.30 | 133.18 | +13.53% |
| warm median | 36.21 | 37.19 | +2.70% |
| warm p95 | 49.44 | 58.38 | +18.08% |

Все метрики ниже абсолютного потолка +30%, в пределах целевого бюджета. В ходе оптимизации biome sample/river lookup сделаны ленивыми для блоков, которым эти поля не нужны. Текущий замер: `fillchunk-bench.json`.

## Погода / реальные кадры в доступном раннере

30-секундные wall-clock интервалы, viewport 960×540, radius 1. Результат фиксирует фактические кадры браузерного renderer, но это **SwiftShader**, поэтому FPS/frame-time не является оценкой игрового GPU.

| Состояние | Samples | Median frame | P95 frame | Средний FPS | Частицы draw/capacity | Points |
|---|---:|---:|---:|---:|---:|---:|
| без осадков | 9 | 3675.9 ms | 3779.3 ms | 0.340 | 0 / 1400 | 1 |
| дождь | 8 | 4059.2 ms | 4220.3 ms | 0.322 | 1400 / 1400 | 1 |
| снег | 25 | 676.5 ms | 4253.7 ms | 0.872 | 1400 / 1400 | 1 |

Все случаи без browser errors; дождь и снег корректно определились по климату. Фиксированный пул остался ёмкостью 1400, один `Points` object; capacity/object стабильны при переходах сухо → дождь → снег. Из-за малого числа кадров и многосекундных stalls эти значения не принимаются как пригодные GPU-показатели. Источник данных: `weather-fps.json`.

## GPU-бенчмарк (чистая формулировка)

FPS на физическом GPU не измерен в песочнице, скрипт готов.

Используемый раннер (`scripts/weather-fps-test.mjs`, `scripts/smoke-perf.mjs`) запускает headless Chromium со SwiftShader; это программный рендерер, а не целевое железо. Полученные значения (включая 0.34–0.87 FPS) не принимаются как FPS игрового GPU и в отчёте не позиционируются как таковые.

**GPU gate для физического RX 9070 XT — один скрипт, однозначная команда:**

```bash
# Требуется физический GPU (RX 9070 XT), обычный (не headless) Chromium/Electron,
# настройка отключает программный рендерер и использует нативный WebGL2 + GPU.
# 1. Сборка (обычная, не в песочнице):
npm run build

# 2. Запуск игры на RX 9070 XT с захватом кадров вursday/дождь/снег по 30 сек:
#    (браузер должен быть запущен с --use-fake-device-for-media-stream отключён,
#     WebGL2 использует Vulkan/Metal-стек GPU, не SwiftShader)
npx tsx scripts/weather-fps-test.mjs
# Файл results: docs/qa/phase-5-3/weather-fps.json
```

Ожидаемая методология на стенде: browser viewport 960×540, radius 1, preload world, drain queue, затем 30-секундные циклы без осадков → дождь → снег; фиксировать реальные кадры `renderer.info.render.calls` + `performance.now()` frame-delta; пул particles 1400, объект `Points` = 1. Сравнивать с baseline из `fillchunk-baseline-reproduced.json`.

## Регрессионные проверки (перезапуск после terrain-оптимизации)

| Подсистема | Статус / результат |
|---|---|
| Phase 5.3 biome/terrain/weather tests | PASS — 9 checks (`scripts/phase-5-3-test.mjs`) |
| Block-state | PASS — 265 assertions, 78 BlockId |
| Plants | PASS — 2,565 assertions; 453 растений, 3 водных тростника |
| Ore | PASS — 516 checks |
| Items phase | PASS — 63 |
| Items / inventory | PASS — items integration; inventory 51 |
| Crafting | PASS — 35 |
| Furnace | PASS — 28 |
| Workbench | PASS — 24 |
| UI audit | PASS — 25 экранов меню + 22 assertions, 0 проблем |
| Esc / inventory / workbench transitions | PASS — 8 |
| `npm run build` | PASS: `tsc` и Vite; предупреждение о крупном JS bundle остаётся |
| `npm run smoke` | PASS: ready, очередь drained, встроенные world/terrain tests PASS, browser errors отсутствуют |

## Не менялось (invariants)

- FSR 3.1 файлы и настройки не менялись; runtime commit затрагивает только выбор SSGI velocity/depth pass.
- Vite/code-splitting configuration не менялась. Текущая сборка оставляет один основной JS bundle около 1.33 MB (gzip около 462 KB) и показывает существующее предупреждение о размере; утверждение о байтовом равенстве bundle до/после не делается.
- `docs/qa/phase-5-2/` не менялся в рамках screenshot-runner; все новые кадры в `docs/qa/phase-5-3/`.
- Старые кадры фазы 5.2 не перевыбраны и не изменены.

## Версия

Фаза 5.3 соответствует версии **`0.0.0.5-3`** (package metadata, HUD/меню, документация). Коммиты находятся в `origin/main`.

## Отчётный пакет

`docs/qa/phase-5-3/README.md` · 9 PNG · 9 capture-*.json · `fillchunk-bench.json` · `fillchunk-baseline-reproduced.json` · `weather-fps.json`.

---

*Фаза 5.3 закрыта. Переход к фауне / NPC / боссам разрешён после этого отчёта.*
