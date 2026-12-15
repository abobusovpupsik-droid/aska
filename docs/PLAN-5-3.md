# Фаза 5.3 — биомы и погода: архитектурный план

**Статус: только исследование и планирование; код не менялся. Ожидаю «ОК» перед реализацией.** Исследовательская записка: [`RESEARCH-5-3.md`](./RESEARCH-5-3.md).

## 1. Согласованная интерпретация scope

В требованиях написано «4 биома», а в таблице перечислены смешанный лес, тайга, пустыня, снежный и горный биомы. Чтобы сохранить четыре climate biomes и не потерять горы, принимается предлагаемая модель:

- **Четыре базовых климатических biome:** `temperate/mixedForest` (default), `taiga`, `desert`, `snowy`.
- **Горный режим — overlay по высоте/рельефу** над любым из четырёх. Он не заменяет базовый климат: гора в лесу остаётся лесным foothill, выше становится камнем, на snowline — снегом.
- Руды, cave generation и ore distributions не зависят от biome. Реки и озёра продолжают работать во всех climate biomes; пустынные оазисы используют только существующие water bodies.
- Смешанный лес сохраняет текущую экосистему/палитру настолько, насколько позволяют плавные transitions. `meadow` может остаться внутренним surface variant, `highland` стать mountain overlay, `asian` остаётся выключенным и не превращается в content scope.
- Новые ресурсы из будущих биомов, фауна, NPC, боссы и музыка вне фазы.

## 2. API биомов и непрерывные переходы

### Pure climate sample

Предлагаемый единый API — `biomeAt(x, z, seed, groundHeight)` (чистая функция, без mutable cache/DOM/Three), возвращающий immutable `BiomeSample`:

```ts
interface BiomeSample {
  primary: 'mixedForest' | 'taiga' | 'desert' | 'snowy';
  temperature: number;       // normalized [0, 1], включает height lapse
  moisture: number;          // [0, 1]
  weights: Record<BaseBiome, number>; // сумма 1, плавные веса
  mountain: number;          // [0, 1], независимый overlay
  snowline: number;          // климатическая/высотная маска [0, 1]
}
```

- Climate maps seeded от `TerrainGenerator.seed`, с целевой низкой частотой порядка `0.008–0.012` и лёгким domain warp. Брать существующий `Simplex`/hash path, а не `Math.random`; начать от текущих climate scales `temp=0.009`, `moisture=0.014`, откалибровать moisture около `0.009–0.011` под большие биомные пятна.
- Temperature получает lapse по высоте над выбранной опорой. Предложенные пороги: very cold → snowy; cold → taiga; hot + dry → desert; остальное → default mixed forest. Пороги и warp strength фиксируются тестами распределения и визуальным seed sweep, не считаются заранее окончательными.
- Отдельный low-frequency mountain mask и ridged terrain component; mountains классифицируются по relief + height score, а не одной плоской `height > constant` линией. Высотные bands: у подножия vegetation, средний склон exposed stone, над snowline snow/ice.
- Мягкие веса получают smoothstep bands вокруг climate thresholds. Для высоты интерполировать профиль между биомами до округления в voxel. Surface block выбирать dominant biome с deterministic hash/dither в тонкой пограничной полосе; плотность/веса feature смешивать плавно.
- World shader tint и CPU biome sampler обязаны совпадать. Вариант реализации — общий config с сгенерированными CPU/GLSL коэффициентами и одинаковым seeded noise/domain warp, покрытый parity test. Если shader-side noise заметно дороже, передавать рассчитанный tint/biome weight как worker mesh vertex attribute.
- Заменить или адаптировать существующую `biomeAt(temp, moisture, height, seaLevel)` с обязательной миграцией callsites в `trees.ts`, `TerrainGenerator.ts`, `World.ts` shader builder и тестах; не оставлять параллельные правила биомов.

## 3. Генерация рельефа и слоёв

Вносить изменения в верхний слой и высотный компонент, сохраняя базовую deterministic pipeline:

1. Existing `baseHeightFloat`, river/lake heights, cave carving, ore placement оставляются самостоятельными системами.
2. Biome-weighted height profile применяется к поверхности поверх текущего базового height field. Transition smoothstep делается до `floor/round`; не создавать biome cliffs/вертикальные стены на границе чанка.
3. **Тайга:** пологие rolling hills (не замещать текущие rivers/lakes); снег/снежная трава на exposed cold surfaces и random/noise snowline; дерево/растения продолжаются под кронами.
4. **Пустыня:** warped ridged dunes небольшой амплитуды, маска `desertWeight`; песок на верхнем слое, ограниченная подложка sandstone. Dune signal гасится к нулю на биомной границе, не меняет глубинную геологию.
5. **Снежный:** snowy hills, снег на доступной поверхности, exposed water can become ice только в разрешённом поверхностном слое; обильная брусника/грибы по таблице density.
6. **Горы:** отдельный ridged component, помаскированный mountain weight; высотная поясность ground cover → stone → snow. Контролировать максимальные перепады, чтобы не создать отвесные стены от одной climate границы.
7. **Поверхности:** `Snow` (цельный voxel), `SnowGrass` (snow top / dirt underside), `Ice`, `Sandstone`, cactus, dry grass, dead bush, lichen. Руды/пещеры под поверхностью остаются прежними.
8. Кандидаты кактуса/деревьев/растений — seeded coordinates, placement rules включают biome weights, поддержку и минимум расстояния. Россыпи растений/рощи остаются deterministic.

### Snow caps

Для минимального риска текущему full-cube mesher предлагается без снежного accumulation/block edits на каждом frame: SnowGrass для рельефа, exposed Ice для вод, а для игл — снежные верхние tile variants/leaf blocks. Это обеспечивает видимые белые пиксели на кронах и не требует persistent per-leaf block entity. Настоящий частичный snow layer требует отдельного согласования/подзадачи на partial block geometry, raycast и collision.

## 4. Деревья/растения и ID registry

Расширить существующие `treeSpecies.ts` descriptors и `trees.ts` placement pipeline; сохранять `stampTrees`/`forEachTree`, deterministic grove density, trunk/crown mesh, соседние чанки и существующие деревья mixed forest. Pine уже существует как `BarkPine=24`/`LeavesPine=19`; не дублировать его.

- Таёжные деревья: pine (existing), cedar/spruce/fir/larch — свои trunk/leaf variants и silhouette параметры из RESEARCH. Снежные leaf-top variants для пяти хвойных пород.
- Пустыня: baobab (толстый 2×2 bottle trunk, sparse flat crown); saxaul (2–4 блока, корявый почти без листвы); date palm (тонкий trunk + fan fronds); short-leaved yucca — cutout resource plant.
- Биомная частота: для каждой породы явно задать weights, tree density и grove density; тайга/снежный/горный overlay допускают нужные хвойные, desert flora — только desert; mountain tree density уменьшается с высотой.
- Сухая трава, мёртвый куст, yucca, lichen используют существующий crossed/cutout meshing path, где достаточно. Кактус — вертикальный block feature, не resource ore; колючий урон необязателен и не входит в обязательную приемку.

### Append-only BlockId budget (предварительная раскладка)

Сейчас `BlockRegistry.ts` показывает **51 зарегистрированный ID**, maximum assigned `55`; ID обязаны оставаться ниже `0x80` из-за BlockState high bit. Предлагаем выделить **27** последовательных новых IDs `56–82` (точные имена/порядок в реализации сверить с текущим registry):

- `56–63`: spruce/cedar/fir/larch trunk + leaves (**8**);
- `64–68`: pine/spruce/cedar/fir/larch snowy-leaf variants (**5**);
- `69–74`: baobab log/leaves, saxaul log, palm trunk/fronds, yucca (**6**);
- `75–81`: snow, snow grass, ice, sandstone, cactus, dry grass, dead bush (**7**);
- `82`: lichen (**1**).

Всего после добавления: ориентировочно **78 registered BlockIds**; остаётся **45** допустимых append-only значений `83–127`. ID вместимости хватает; старые IDs, ItemStack и raw block-state byte contract не меняются. Никаких новых enum values не писать до «ОК».

Новые 32×32 tiles идут через `tileArt.ts` → `TextureAtlas` и получают albedo/normal/roughness в существующей pipeline. Не добавлять отдельный material/geometry на каждое дерево; reuse block atlas / cutout mesh.

## 5. WeatherState и rendering

### Модель/детерминизм

Ввести `WeatherState` как serializable/plain data snapshot (без Three refs):

```ts
interface WeatherState {
  wind: { strength: number; azimuth: number };
  precipitation: { type: 'none'|'rain'|'snow'|'hail'; intensity: number };
  temperature: number;
  humidity: number;
  fog: { density: number; color: number };
  clouds: { coverage: number; speed: number };
  eventPhase: number;
}
```

Seed + game-time keyed hash задаёт погоду/порывы; `dt` используется для плавных переходов. Биом/высота преобразуют общий event в локальные условия и тип precip. Full visual scope в этой фазе: calm/strong snow, ветровой drift, fog, ослабление света и облачная реакция. Rain/hail присутствуют в type model как extension points, но не требуют сейчас полноценной particle/art/gameplay реализации.

### Интеграция с текущими подсистемами

- Extend/compose existing `WindState` (`calm/breeze/storm`, shared uniforms for plants/leaves/clouds), а не создавать параллельный wind shader. Нормализовать requested strength `[0,3]` и аккуратно расширить storm `2.2` при необходимости.
- Runtime weather adapter управляет текущими `LightingConfig`/`lighting.ts` Fog, sky/sun intensity/turbidity и cloud shader uniforms; base LightingConfig остаётся source of defaults и не мутируется безвозвратно.
- Particle module в main thread; генерация чанка/погода не загружают terrain worker. Fixed-capacity `THREE.Points` + typed arrays и free-list/pool; deterministic spawn; camera-relative bounded volume, LOD по расстоянию/quality preset, frame delta clamp. Не создавать/dispose геометрию/материал при смене интенсивности.
- Strong snow profile — высокий particle density, заметный wind drift, lower visibility, cool fog tint, dimmer sun/clouds. Intensity `[0,1]`, значения непрерывно интерполируются.
- Не добавлять скольжение/динамическое накопление снега/рост растений в этот scope. Оставить surface-property/gameplay hook на будущее.

## 6. Performance & safety gates

- Перед изменениями записать baseline на фиксированных seed/координатах: `fillChunk` median/p95, full worker column generation median/p95, cold/warm cache. После биомного шага, terrain features и дерева повторять те же tests. Target ≤20% overhead, absolute ceiling 30%; при превышении оптимизировать cache/noise.
- Хранить один `BiomeColumnSample` на `(x,z)` и использовать его в base surface, tree stamping, plants. Не пересчитывать climate/domain warp на каждом Y. Использовать bounded per-column/per-chunk cache; не добавить Map/object per voxel. Учитывать уже существующий 400k-entry numeric cache.
- Проверить синхронность `TerrainGenerator`/worker и boundary halo: одинаковые voxel/features на границе чанков и повторная генерация при другом порядке загрузки.
- Particle cap фиксирован и конфигурируем по quality. Перед capture зафиксировать frame-time/FPS в clear weather и strong snow, calls/geometry/texture memory. Pool остаётся bounded, ноль объектов/геометрий течёт после повторных toggles.
- Новая генерация не меняет WorkerEdit, SaveCode, BlockState high-bit rules, `world.editLog`, текущую ore depth, cave carve, river/lake water semantics.

## 7. Порядок реализации (после «ОК»)

1. **Baseline + biome core:** сохранить perf baseline, реализовать pure climate sample/soft weights/mountain overlay, domain warp/cache, CPU/GLSL parity.
2. **Registry + art:** append IDs `56–82`, block definitions, atlas 32×32 tiles, PBR maps, texture/tile tests.
3. **Trees + flora:** descriptor-based tree species and biome weights, snow-capped leaves, desert silhouettes and cutout plants.
4. **Terrain integration:** biome height/surface profiles, desert dunes/sandstone, snow/ice, mountain belts, tree/plant placement; preserve caves/ores/rivers/lakes.
5. **Weather:** WeatherState scheduler, adapter to existing wind/lighting/fog/clouds, pooled snow Points and strong-snow profile.
6. **QA + screenshots + report:** unit tests, integration/browser QA, seed sweep, perf gates, screenshots, regression suite, итоговый QA report.

## 8. QA acceptance plan

### Biomes / blocks / generation

- Pure `biomeAt` deterministic: same `(seed,x,z)` identical, independent of evaluation order and chunk boundary.
- Big fixed sample across multiple seeds includes all four base climate biomes and mountain overlay; report exact counts/ranges and check proportions to avoid one biome swallowing the map.
- Snow only in taiga/snowy/high mountain; sand/dunes/sandstone/cactus/baobab/saxaul/palm/yucca only in desert; cold conifers only in taiga/snowy/mountain; mountain transitions include foot grass → exposed rock → above-snowline snow.
- Surface override never changes cave air, underground block distribution or ore frequency/depth; ores remain biome-independent.
- Determinism, cross-chunk seams, tree tree-count stability, existing plants (IDs `42–52`), water/river/lake, SaveCode/BlockState roundtrips.
- Texture atlas completeness (all tiles exist, 32×32, expected normal/roughness map entries).

### Weather

- Weather state repeatable for same seed/game-time; transition values stay clamped and wind direction normalized.
- Pool invariant: active count ≤ configured cap; thousands of respawns/toggle cycles cause no mesh/geometry growth; no per-frame allocation churn in the system's own update path.
- Weather toggles visibly change fog/visibility and clouds/lighting; wind influences grass/leaves and particle trajectory.
- Compare clear/strong snowfall frame time and `renderer.info`; cap/LOD if FPS or frame budget fails. Particle runtime remains independent of terrain worker.

### Screenshots & regressions

Save only new evidence in `docs/qa/phase-5-3/`, leaving earlier phase screenshots untouched:

1. Taiga: pine, cedar, spruce, fir, larch, snow, lingonberry.
2. Desert: dunes, baobab, saxaul, palm, yucca, dry grass.
3. Snowy: surface snow, fir/spruce snow caps, strong snowfall.
4. Mountain: cliffs/ledges, foot grass → stone → snow bands.
5. Forest→taiga and forest→desert transitions using `?radius=6`.

Run smoke, `block-state-test`, plants, ore, inventory/items regressions, updated Esc test and UI audit; keep FSR 3.1 and JS chunk splitting untouched. Store fillChunk and weather frame performance measurements with the QA report.

## Awaiting approval

После проверки этих документов дождаться **«ОК»**. Ни один файл с кодом/контентом в рамках фазы 5.3 до этого подтверждения не менять.
