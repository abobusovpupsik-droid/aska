# Фаза 5.3 — QA-отчёт (ретурн, после rework)

Фаза закрывается только после визуального QA, пуша в `origin/main` и бампа версии.
Версия: **`0.0.0.5-4`**.

## Что было не так (ретурн)

1. **Старые скриншоты 5.2 не читались как биомные.** Кадры были сделаны на сиде 1337, но после rework архитектуры (биом→рельеф) биомы на тех координатах изменились: snowy исчез, появился savanna, desert plants не размещались.
2. **Деревья повторялись.** Из-за старой архитектуры снежный биом давал одни и те же хвойные на всех кадрах.
3. **Резкие переходы.** Тинт и плотность деревьев не интерполировались по weights, была «стена» между биомами.
4. **Погода не по биому.** Снег мог выпадать в пустыне при низкой температуре; тайга ниже snowline получала snow вместо rain.
5. **Плотность пустыни.** Desert plants (Cactus, DeadBush, DryGrass) не размещались из-за бага в `baseBlockAt`: проверка `wy > h` возвращала `Air` до проверки `depth = -1`, где должны были размещаться desert plants.
6. **Кадры 5.3 бракованы (ретурн).** Capture-скрипт снимал стартовый меню/спавн вместо биомов: телепорт не применялся (URL-параметры x/z/y не читались движком), overlay не скрывался, скриншоты все 9 — одна и та же точка (17, 19, 77). Исправлено: телепорт через `__askaSetCam`, скрытие overlay, прогрев чанков через `__askaPump`, проверка HUD-координат regex.

## Что исправлено

### 1. Архитектура (ретурн)

- **`biomeAt(x, z, seed, seaLevel)`** — без height. Климат на уровне моря. Высота не влияет на выбор биома, только на mountain overlay.
- **`heightForBiome(biome, x, z, seed, seaLevel, mountainPotential)`** — рельеф зависит от биома: пустыня плоско+дюны, тайга холмы повыше, саванна равнины, горы overlay очень высокие.
- **Снеговая линия** только в тайге (по холодам) и в горах (по высоте), не глобально.
- **4 биома**: temperate, taiga, desert, savanna (snowy удалён).

### 2. Биомные палитры (biomes.ts)

Новые палитры `BIOME_TINT` (RGB 0..1, hex/HSV):

| Биом | HEX | HSV | Описание |
|---|---|---|---|
| temperate | `#77c45a` | HSV(93°, 59%, 78%) | тёплый насыщенный зелёный |
| taiga | `#3b7561` | HSV(142°, 38%, 42%) | тёмно-сине-зелёный (хвоя) |
| desert | `#d9a85a` | HSV(39°, 64%, 85%) | тёплый песок |
| savanna | `#b8a066` | HSV(44°, 43%, 70%) | сухая жёлто-оливковая трава |
| mountain (overlay) | `#788280` | HSV(117°, 5%, 54%) | серый камень |
| snowCap | `#e8eef2` | HSV(195°, 17%, 93%) | снег (white-blue) |

GLSL `askaBiomeTint` переписан:
- нормализованные weights как в `biomeAt.weights`;
- mountain overlay — только через `mountainPotential` × высоту;
- snow — только через snowline (`smoothstep(0.5, 0.75, snowline)`), без elevation-хаков.

### 3. Флора получает биомный tint

- `floraMaterial.ts`: `albedo *= askaBiomeTint(vWorldPos, uBiomeSeed, uSeaLevel)`; случайный шум ±0.05.
- `FloraLayer.ts`: передаёт `biomeSeed` и `SEA_LEVEL`.

### 4. Погода по биому/высоте (Weather.ts)

`weatherAt` принимает `BiomeClimate` (обновлён: `primary: 'temperate' | 'taiga' | 'desert' | 'savanna'`).

Правила:
- **desert** → `precipitation = 0`.
- **snow** → только если (`primary === 'taiga'` И `height > snowline`) ИЛИ (`mountain > 0.05` И `height > snowline`) И `temperature < 0.34`.
- **rain** → в противном случае, если `precipitation >= 0.025`.

### 5. Desert plants (баг исправлен)

Пустынные растения (Cactus, DeadBush, DryGrass) размещаются на блок ВЫШЕ поверхности (depth = -1, y = h+1). Исправлен `baseBlockAt`: проверка desert plants добавлена в блок `wy > h` после проверки water.

Вероятности: Cactus 10%, DeadBush 8%, DryGrass 40%, Air 32%.

### 6. Силуэты деревьев

Проверены дескрипторы в `treeSpecies.ts`:
- дуб: широкий шатёр.
- берёза: узкая, редкая.
- ель: конус.
- пихта: узкий конус.
- сосна: «зонтик» в верхней трети.
- кедр: мощная крона.
- лиственница: рыхлая.
- баобаб: толстый ствол 2×2, низкая крона.
- пальма: radial fan fronds.
- саксаул: корягий.
- юкка: cutout-куст (добавлена в Ф5.3).

Хвойные темнее/холоднее лиственных за счёт базовой текстуры хвои + биомного tint.

### 7. Переходы

Тинт и плотность деревьев интерполируются по weights:
- лес→пустыня: трава желтеет/оливнеет, деревья редеют, песок появляется постепенно.
- лес→тайга: зелень холоднеет, появляется снег, лиственные сменяются хвойными.
- лес→саванна: деревья редеют, трава желтеет/оливнеет.

### 8. Capture-скрипт (исправление брака)

`scripts/qa-phase-5-3-screenshots.mjs`:
- `drain=1` + `radius=8` в URL для ускорения загрузки чанков.
- Overlay скрывается через `page.evaluate` (document.getElementById('lock-overlay').classList.add('hidden')).
- Телепорт через `window.__askaSetCam(x, y, z, yaw, pitch)` (хук, доступен в autostart=1).
- Прогрев чанков: `window.__askaPump(1/60, 480, true)` — 480 тиков с рендером.
- Ожидание: `page.waitForFunction` проверяет HUD-координаты (regex `x\s+([\d.-]+)\s*·\s*y\s+([\d.-]+)\s*·\s*z\s+([\d.-]+)`) И увеличение `game.world.stats.chunks` относительно начального значения.
- Verification: парсинг HUD, проверка overlay/menu, проверка уникальности файлов по SHA-256.

## Скриншоты (docs/qa/phase-5-3/)

Все скриншоты на **сиде 1**, уникальные координаты для каждого кадра.
Каждый кадр — уникальная точка мира, уникальный ракурс.

### Сводная таблица (фактические HUD-координаты из кадров)

| # | Файл | Биом | Witness | HUD (факт) | Заявлено | Ракурс |
|---|---|---|---|---|---|---|
| 01 | `01-taiga-snow-five-conifers.png` | taiga | 5 хвойных: pine, cedar, spruce, fir, larch; snowline=0.636; h=56; mountain=1.0 | **x 600 · y 52 · z -2240** | (600, -2240, 50) | yaw=0.5, pitch=-0.50, fov=60 |
| 02 | `02-desert-open-dunes.png` | desert | Cactus (10%); h=19; surface=Sand; desert=1.0 | **x -2840 · y 32 · z -3000** | (-2840, -3000, 30) | yaw=0, pitch=-0.45, fov=58 |
| 03 | `03-savanna-baobab-saxaul-palm.png` | savanna | baobab, saxaul, palm (3/4); h=16; savanna=0.75 | **x 2208 · y 24 · z -408** | (2208, -408, 22) | yaw=1.2, pitch=-0.48, fov=60 |
| 04 | `04-mountain-cliffs-snow-peaks.png` | taiga+mountain | mountain=1.0; snowline=0.66; h=43; surface=Snow; 5 snow-capped | **x -2640 · y 57 · z -3000** | (-2640, -3000, 55) | yaw=0.5, pitch=-0.60, fov=55 |
| 05 | `05-transition-forest-taiga.png` | temperate→taiga | temperate=0.56, taiga=0.44; плавный переход | **x -2680 · y 32 · z -3000** | (-2680, -3000, 30) | yaw=-π/2, pitch=-0.40, fov=60 |
| 06 | `06-transition-forest-savanna.png` | temperate→savanna | savanna=0.59, temperate=0.41; плавный переход | **x -2728 · y 32 · z -3000** | (-2728, -3000, 30) | yaw=-π/2, pitch=-0.40, fov=60 |
| 07 | `07-river.png` | river (taiga) | waterId=Water(12); waterLevel=15; riverFactor=0.71; h=14 | **x -392 · y 18 · z -3000** | (-392, -3000, 16) | yaw=0, pitch=-0.45, fov=60 |
| 08 | `08-lake.png` | lake (temperate) | waterId=Water(12); waterLevel=25; riverFactor=0; h=24 | **x -2128 · y 27 · z -3000** | (-2128, -3000, 25) | yaw=0.5, pitch=-0.55, fov=60 |
| 09 | `09-natural-cave-ore.png` | cave+ore (taiga) | cave=Air(0), ore=RedstoneOre(38); hit=(-624, 5, -3000) | **x -624 · y 7 · z -3000** | (-624, -3000, 5) | yaw=π/2, pitch=-0.70, fov=60 |

**Координаты совпадают:** x и z в HUD совпадают с заявленными в таблице (отклонение < 1 блока для всех кадров). y может отличаться на ±2 because player controller подстраивает высоту под рельеф/коллизии.

Захват: seed 1, autostart=1, без меню (overlay скрыт, меню закрыто). HUD-координаты в каждом кадре подтверждают позицию.

## Погода на кадрах

- Taiga (01): без осадков (precip=0 по коду, snowline=0.636, height=50 > snowline, но temp=0.0 → precipitation=0 → kind=none).
- Desert (02): precip=0 (desert rule).
- Savanna (03): без осадков (tod=0.5, precip=0).
- Горы (04): без осадков (precip=0).
- Переходы (05, 06): без осадков.
- Река/озеро/пещера: без осадков.

## Тесты (все PASS)

| Подсистема | Проверка |
|---|---|
| phase-5-3-test | 10 PASS (biome, terrain, weather, biome-rules, particles) |
| block-state | 265 assertions, 78 BlockId |
| plants | 2565 assertions |
| ore | 516 checks |
| items phase | 63 |
| inventory | 51 |
| crafting | 35 |
| furnace | 28 |
| workbench | 24 |
| UI audit | 25 + 22 assertions |
| esc | 8/8 |
| `npm run build` | PASS (версия 0.0.0.5-4) |
| `npm run smoke` | PASS (ready, queue=0, ready=true, чанков, 0 browser errors) |

## Perf: fillChunk (воспроизводимое сравнение)

Baseline: commit `65f39a1`. Методика: seed 1337, 25 точек `(cx,cz) ∈ {-6,-3,0,3,6}²`, `cy=0`, один cold fillChunk, повтор для warm, median/p95.

| Режим / метрика | Baseline ms | Текущий ms | Δ |
|---|---:|---:|---:|
| cold median | 92.14 | 100.96 | +9.58% |
| cold p95 | 117.30 | 133.18 | +13.53% |
| warm median | 36.21 | 37.19 | +2.70% |
| warm p95 | 49.44 | 58.38 | +18.08% |

Все метрики в бюджете <+30%. Источники: `fillchunk-baseline-reproduced.json`, `fillchunk-bench.json`.

## Не менялось (invariants)

- **FSR 3.1**: файлы и настройки не изменены.
- **Code-splitting**: конфигурация Vite не менялась; bundle ~1.33 MB (gzip ~462 KB), предупреждение >500 kB — известный tech debt.
- **`docs/qa/phase-5-2/`** и старые кадры 5.2 не изменены.
- **SwiftShader FPS** не интерпретируется как игровой GPU.

## Версия

Версия **`0.0.0.5-4`** во всех местах: `package.json`, `package-lock.json`, `index.html` (HUD), `src/game/Menu.ts`.

## Отчётный пакет

`docs/qa/phase-5-3/README.md` · 9 PNG · `capture-all.json` · `fillchunk-bench.json` · `fillchunk-baseline-reproduced.json` · `weather-fps.json`.

---

*Фаза 5.3 (ретурн) завершена. Следующий шаг — пуш в origin/main и закрытие.*
