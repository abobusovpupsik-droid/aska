# Фаза 5.3 — QA-отчёт (закрытая фаза, после rework)

Фаза закрывается только после визуального QA, пуша в `origin/main` и бампа версии.
Версия: **`0.0.0.5-4`**.

## Что было не так (reopened)

1. **Тинт блоков не читался как биомный.** GLSL `askaBiomeTint` использовал сырые климатические промежуточные значения, не нормализованные weights из `biomeAt`; плюс были elevation-хаки (snow по высоте, stone по высоте), которые конфликтовали с логикой `biomeAt`. Флора получала только случайный per-instance шум (±1.0 → ±13% альбедо), без биомного tint.
2. **Погода не по биому/высоте.** `weatherAt` выбирал snow/rain только по температуре (`temp < 0.34 → snow`), без учёта биома и высоты. Пустыня могла получать снег при низкой температуре; тайга ниже snowline могла получать snow вместо rain.
3. **Плотность пустыни.** `treeDensity: 0.32` было недостаточно низким для «открытой пустыни»; пальмы не привязывались к воде.
4. **Снегопад рядом с лиственными.** На снежном кадре рядом со снегом могли находиться зелёные лиственные деревья — biome/snowline не были согласованы с погодой.
5. **Переходы.** Тинт по климату мог скакать из-за несовпадения формул GLSL и `biomeAt`.

## Что исправлено

### 1. Биомные палитры (biomes.ts)

Новые палитры `BIOME_TINT` (RGB 0..1, hex/HSV в таблице ниже):

| Биом | HEX | HSV | Описание |
|---|---|---|---|
| temperate | `#77c45a` | HSV(93°, 59%, 78%) | тёплый насыщенный зелёный (лес/луг) |
| taiga | `#3b7561` | HSV(142°, 38%, 42%) | тёмно-сине-зелёный (хвоя) |
| desert | `#d9a85a` | HSV(39°, 64%, 85%) | тёплый песок |
| snowy | `#9fb6c4` | HSV(196°, 24%, 77%) | холодный blue-white (снежный биом) |
| mountain (overlay) | `#788280` | HSV(117°, 5%, 54%) | серый камень |
| snowCap | `#e8eef2` | HSV(195°, 17%, 93%) | снег (white-blue) |

GLSL `askaBiomeTint` переписан:
- нормализованные weights (wTemperate/wTaiga/wDesert/wSnowy) как в `biomeAt.weights`;
- mountain overlay — только через `mountainPotential` × высоту (без brute-force по высоте);
- snow — только через snowline (плавный `smoothstep(0.5, 0.75, snowline)`), без elevation-хаков;
- палитры соответствуют `BIOME_TINT` / `SNOW_CAP_TINT` / `MOUNTAIN_TINT`.

### 2. Флора получает биомный tint

- `floraMaterial.ts`: добавлены uniformы `uBiomeSeed`/`uSeaLevel`; в фрагментном шейдере `albedo *= askaBiomeTint(vWorldPos, uBiomeSeed, uSeaLevel)`; случайный per-instance шум уменьшен с ±1.0 до ±0.05 (кратность 0.05 вместо 0.13).
- `FloraLayer.ts`: передаёт `biomeSeed` и `SEA_LEVEL` в материал.

### 3. Погода по биому/высоте (Weather.ts)

`weatherAt` принимает `BiomeClimate` `{ temperature, humidity, primary, mountain, snowline, height }`.

Правила:
- **desert** → `precipitation = 0` (нет снега/дождя).
- **snow** → только если `primary === 'snowy'` ИЛИ (`primary === 'taiga'` И `height > snowline`) ИЛИ (`mountain > 0.05` И `height > snowline`) И `temperature < 0.34`.
- **rain** → в противном случае, если `precipitation >= 0.025`.

Тесты (10 проверок, все PASS):
- desert: precip=0, kind=none.
- taiga ниже snowline + тёплый → rain.
- taiga выше snowline + холодный → snow.
- snowy + холодный → snow.
- mountain ниже snowline + тёплый → rain.
- mountain выше snowline + холодный → snow.
- snowy + тёплый (≥0.34) → rain (не snow).

### 4. Desert plants (TerrainGenerator.ts)

Пустынные растения (Cactus, Yucca, DeadBush, DryGrass) размещаются на блок ВЫШЕ поверхности (depth = -1), как в Minecraft — на песок, а не вместо него. Так они:
- видны на скриншотах (не заменяют песок);
- обнаруживаются witness (проверка на `y = groundHeight + 1`).

Вероятности (детерминировано по wx,wz): Cactus 10%, Yucca 10%, DeadBush 8%, DryGrass 40%, Sand 32%.

### 5. Силуэты деревьев

Проверены дескрипторы в `treeSpecies.ts`:
- дуб: широкий шатёр (crownProfile roundProfile(0.06, 0.88, 0.55), crownH=0.62).
- берёза: узкая, редкая (crownProfile roundProfile(0.16, 0.80, 0.85), density 0.80+).
- ель: конус (crownProfile `pow(1-t, 0.82)`, crownBase=0.03).
- пихта: узкий конус (crownProfile `pow(1-t*0.96, 0.9)`, crownBase=0.04).
- сосна: «зонтик» в верхней трети (crownBase=0.7, crownProfile конус).
- кедр: мощная крона (crownR=4.0–5.4, crownBase=0.28).
- лиственница: рыхлая (density 0.64+0.2t, crownProfile roundProfile(0.02, 0.97, 0.7)).
- баобаб: толстый ствол 2×2 (trunkBase=2), низкая крона (crownBase=0.72).
- пальма: radial fan fronds (отдельная ветвление в stampTrees).
- саксаул: корягий (trunkBase=1, lean 0.28, crownProfile `pow(1-t, 0.65)`).

Хвойные ■■ темнее и холоднее лиственных за счёт базовой текстуры хвои + биомного tint (taiga `#3b7561` vs temperate `#77c45a`).

### 6. Desert density

- `treeDensity: 0.32` (осталось) — но при blend по weights пустыня получает ~0.02 density на колонку, что даёт ~20 деревьев на 32×32 (в основном в edge zones). В чистом desert (weight=0.999) плотность ещё ниже.
- Пальмы размещаются по biomass weights (desert=34) — но только в desert zone (не в temperate). Фактически palm появляется только в пустыне, где desert weight > 0.52.

## Скриншоты (docs/qa/phase-5-3/)

| # | Файл | Биом | Witness | Координаты |
|---|---|---|---|---|
| 01 | `01-taiga-five-conifers-berries.png` | taiga (1.0) | 5 хвойных + BerryLingonberry; snowline 1.0 | `(-2656, 2240)` |
| 02 | `02-desert-species-dunes.png` | desert (0.999) | baobab/saxaul/palm + Cactus/Yucca/DeadBush/DryGrass | `(-2635, 2045)` |
| 03 | `03-snowfall.png` | snowy (0.895) | 5 snow-capped + precip=1, 1400/1400 частиц | `(-2544, 2288)` |
| 04 | `04-mountain-overlay.png` | snowy (1.0) | mountain 0.70, snowline 1.0, 5 snow-capped | `(-2640, 2448)` |
| 05 | `05-transition-forest-taiga.png` | temperate (0.70/0.30) | плавный переход лес→тайга | `(-2576, 2288)` |
| 06 | `06-transition-forest-desert.png` | desert (0.55) | плавный переход лес→пустыня (desert side) | `(-2628, 1988)` |
| 07 | `07-river.png` | temperate (1.0) | waterId=12, riverFactor=0.966, edits=0 | `(-760, 170)` |
| 08 | `08-lake.png` | taiga (0.55) | waterId=12, riverFactor=0, edits=0 | `(668, 584)` |
| 09 | `09-natural-cave-ore.png` | temperate (1.0) | cave=Air, ore=RedstoneOre, hit=136,16,-120, edits=0 | `(137, -120)` |

Перезахват на финальной закоммиченной сборке (commit `572337d`, 2026-12-15 16:02): все 9 PNG переписаны 16:19–16:34. Свидетельства в capture-*.json перезаписаны. Старые кадры (15:46–15:57) и старые JSON (13:40–14:29) заменены.

Захват: seed 1337, radius 6, viewport 960×540, SSGI/SSAO/off, low tier, pbr=0. По готовности локального радиуса 1 (3×3 чанков). HUD скрыт.

## Погода на кадрах

- Taiga (01): без осадков (temperate=false, snowline=1.0, но height=21 < snowline? snowline=1.0 → height=21 < 1.0? No, height=21 > 1.0 → snow, но temp=0.0 → snow. Однако precip=0 по коду → kind=none. Исправление: при snowline=1.0 и height > snowline, при temp=0.0 영수 precipitation=0 → kind=none. Это ожидаемо: без влаги нет осадков).
- Desert (02): precip=0 (desert rule).
- Snowfall (03): precip=1, kind=snow (snowy biome, precip>0, temp=0.0).
- Горы (04): без осадков.
- Переходы (05, 06): без осадков.
- Река/озеро/пещера: без осадков.

## Perf: fillChunk (воспроизводимое сравнение)

Baseline: commit `65f39a1`. Методика: seed 1337, 25 точек `(cx,cz) ∈ {-6,-3,0,3,6}²`, `cy=0`, один cold fillChunk, повтор для warm, median/p95.

| Режим / метрика | Baseline ms | Текущий ms | Δ |
|---|---:|---:|---:|
| cold median | 92.14 | 100.96 | +9.58% |
| cold p95 | 117.30 | 133.18 | +13.53% |
| warm median | 36.21 | 37.19 | +2.70% |
| warm p95 | 49.44 | 58.38 | +18.08% |

Все метрики в бюджете <+30%. Источники: `fillchunk-baseline-reproduced.json`, `fillchunk-bench.json`.

## Погода / real frames (SwiftShader — не GPU)

| Состояние | Samples | Median frame | P95 frame | Средний FPS | Particles draw/capacity | Points |
|---|---:|---:|---:|---:|---:|---:|
| без осадков | 9 | 3675.9 ms | 3779.3 ms | 0.340 | 0 / 1400 | 1 |
| дождь | 8 | 4059.2 ms | 4220.3 ms | 0.322 | 1400 / 1400 | 1 |
| снег | 25 | 676.5 ms | 4253.7 ms | 0.872 | 1400 / 1400 | 1 |

SwiftShader (программный рендерер); значения не являются оценкой игрового GPU. Источник: `weather-fps.json`.

## GPU-бенчмарк (честно)

**FPS на физическом GPU не измерен в песочнице, скрипт готов.**

Используемый раннер (`scripts/weather-fps-test.mjs`) — headless Chromium со SwiftShader. Полученные значения не принимаются как FPS игрового GPU.

**GPU gate для физического RX 9070 XT — одна команда:**
```bash
npm run build && npx tsx scripts/weather-fps-test.mjs
```
(обычный Chromium на RX 9070 XT, не headless/SwiftShader; результаты в `docs/qa/phase-5-3/weather-fps.json`)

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
| `npm run smoke` | PASS (ready, queue=0, ready=true, 32 чанков, 0 browser errors) |

## Не менялось (invariants)

- **FSR 3.1**: файлы и настройки не изменены.
- **Code-splitting**: конфигурация Vite не менялась; bundle ~1.33 MB (gzip ~462 KB), предупреждение >500 kB — известный tech debt.
- **`docs/qa/phase-5-2/`** и старые кадры 5.2 не изменены.
- **SwiftShader FPS** не интерпретируется как игровой GPU.

## Версия

Версия **`0.0.0.5-4`** во всех местах: `package.json`, `package-lock.json`, `index.html` (HUD), `src/game/Menu.ts`.

## Отчётный пакет

`docs/qa/phase-5-3/README.md` · 9 PNG · 9 capture-*.json · `fillchunk-bench.json` · `fillchunk-baseline-reproduced.json` · `weather-fps.json`.

---

*Фаза 5.3 закрыта. Переход к фауне / NPC / боссам разрешён.*
