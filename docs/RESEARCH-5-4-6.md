# Исследование Фазы 5.4.6

**Дата:** 2026-12-07
**База аудита:** `main`, commit `9be2f3b`, версия `0.0.0.5-7`
**Статус:** это аудит исходного baseline `9be2f3b`/`0.0.0.5-7`, а не описание текущего рабочего дерева. План 5.4.6 утверждён пользователем; исправления Stage A/shadow и target-GPU harness уже реализованы. Target-device measurements остаются unrun, но это не блокирует GPU-независимую реализацию.
**Цель:** сначала получить достоверные профили производительности, затем спланировать измеряемую оптимизацию, единый UI, правдивую загрузку мира и ограниченный по объёму контент биомов/TNT.

---

## 1. Краткий вывод

Фаза должна начинаться не с «подкрутки графики», а с исправления и проверки стенда измерений. В игре уже есть `FrameProfiler`, четыре графических пресета, фиксированные очереди растительности/частиц и несколько профилировочных скриптов, но их текущих результатов недостаточно для принятия решений по отдельным GPU-проходам. В частности, обычный путь `composer.render()` агрегирует постобработку, текущий GPU-таймер не обрабатывает disjoint-состояние, а профиль Low/Medium нельзя считать репрезентативным для всех проходов без проверки фактической цепочки.

Ключевые выводы исходников:

1. **Обычный Low действительно задаёт `ssgi: 'off'`.** При принудительном `?ssgi=low` SSGI создаётся отдельно и вместе с ним создаётся `VelocityDepthNormalPass`; это другой, существенно более дорогой сценарий. В коде `SSGI_PRESETS.low` фактическое `resolutionScale` равно `0.5`, `steps=8`, `refineSteps=2`, `spp=1`, `distance=8`, `denoiseIterations=2`, `denoiseKernel=3`. Комментарии рядом противоречат друг другу насчёт «четверти»/«половины», поэтому замерять надо реальный размер render target и реальную цепочку, а не доверять только подписи.
2. **Пока нет подтверждённых измерений на GTX 1050 и RX 9070 XT для этой фазы.** Исторический benchmark Phase 5.4.5 — не новая базовая линия 5.4.6. До изменений надо снять baseline с чистого `0.0.0.5-7`, а GPU-гейты выполнять на целевых физических устройствах. Скрипты с SwiftShader годятся для проверки harness, но не для утверждения FPS целевого GPU.
3. **Загрузка сейчас показывает оценку, а не фактический процент готовности.** `queueSize` считает `pending + inflight`, но не `completed`; `warmupWorld()` оценивает прогресс через `queue/60` и время прогрева, а по таймауту всё равно сообщает `100% / Готово`. Счётчиков готовых колонок и сгенерированных биомов в UI нет. Экран загрузки имеет сплошной фон, поэтому работающий render loop не равен видимой сборке мира.
4. **UI разнесён между меню, HTML HUD и инвентарём.** Нужен общий набор CSS-токенов, состояний управления и правил иконок, а затем визуальная приёмка каждого экрана.
5. **В четырёх базовых климатах уже есть значительная часть ресурсных циклов; Asian и Rainbow требуют прикладного завершения.** `TeaLeaf=333` выпадает с TeaBush, но намеренно не имеет рецепта/использования. Rainbow bloom/grass можно подобрать как блоки-декор, однако отдельного полезного материала/рецепта нет. Drop-правила биомов сейчас в основном собраны в ветвлениях `Game.updateBreaking()`; их надо описать и тестировать как данные, не менять старые вероятности без измерений.
6. **В реестре нет TNT, Bedrock или защиты от взрывов; мобов тоже нет.** Зато уже имеются `PlayerController.applyDamage()`, сохранённый журнал правок мира, WebAudio и `WaterImpactSystem` с источником `'dynamite'` и ограниченным пулом. Это позволяет спланировать компактное решение без нового прозрачного render pass.

Исходный аудит рекомендовался для дальнейшего согласования; после него пользователь утвердил фазу и конкретные значения. Для актуальных требований TNT/Bedrock/recipes и визуальных gates authoritative документ — `docs/PLAN-5-4-6.md`; приведённые выше заметки описывают baseline source, а не текущую реализацию.

---

## 2. Проверенные факты в текущем коде

### 2.1 Производительность и графический pipeline

| Наблюдение | Факт по исходникам | Следствие для 5.4.6 |
|---|---|---|
| Пресеты | `src/game/Settings.ts`: Low — дальность 3, SSGI off, SSAO off, SMAA on, flora 0.45, 1 cascade 1024, без отражений/рефракции, PBR 1, HDR off. Medium — дальность 4, SSGI low, 2 cascades 2048, water reflections/refraction on, flora 0.7, PBR/HDR on. High отличается дальностью 6, SSGI medium и flora 0.9. Ultra — дальность 8, SSGI high, тени 4096 и flora 1.0. | Декларативные значения обещают четыре уровня, но сами по себе не доказывают, что четыре реальных GPU-стоимости различимы. Нужна таблица `GPU ms / frame ms / draw calls / triangles / buffers` и проверка порядка Low < Medium < High < Ultra. |
| Порядок pass | `Game.buildComposer()` условно добавляет velocity/depth-normal, main, SSGI, SSAO, тонмаппинг/грейдинг, SMAA и FSR. Velocity/depth-normal нужен при включённых SSGI, TRAA или FSR3. | В отчёте фиксировать фактический `__askaChain()` и размеры каждого буфера; нельзя выводить наличие прохода только из настроек меню. |
| SSGI Low | Пресет игры Low по умолчанию задаёт `off`. Отдельный `SSGI_PRESETS.low` включён при явном `?ssgi=low` или настройке SSGI: `resolutionScale 0.5`, `steps 8`, `refineSteps 2`, `spp 1`, `distance 8`, denoise 2×3. Для Medium: `0.5`, 14 шагов, 3 refine, 1 spp, denoise 3×3. | Сопоставить обычный `?tier=low` с принудительным `?tier=low&ssgi=low`. Зафиксировать компиляцию программы, реальный размер SSGI/depth/velocity буферов, стоимость velocity отдельно, SSGI отдельно и совместную стоимость с world shader. Не возвращать SSGI в Low только по субъективному виду. |
| Обычный профайлер | `FrameProfiler` берёт `performance.now()` вокруг участка — это CPU wall time/время вызова GL, не изолированное время GPU. В `Game.renderComposer()` стандартная ветка вызывает `composer.render()` целиком; цикл с `fx:*`-таймерами есть только в ручной ветке при `sceneRT`. Текущие пресеты обычно работают при renderScale 1 и FSR off. | Для основного пути нужны отдельные измерения postprocessing-проходов, а не только `composer` aggregate. Для water/flora/particles часть стоимости находится внутри main draw — измерять её изолированным A/B с одним toggle при неизменных остальных условиях. |
| GPU query | `FrameProfiler.begin()` начинает `TIME_ELAPSED_EXT` на каждом вложенном `measure`; WebGL timer query не поддерживает произвольные одновременно активные elapsed-запросы. `pollGpu()` не отбрасывает результаты при `GPU_DISJOINT_EXT`. Отсутствующие результаты могут некорректно усредняться; очередь старых запросов ограничивается срезом. | До доверия GPU ms исправить/обойти вложенность, проверять disjoint, удалять отброшенные запросы, вести число валидных измерений отдельно. При отсутствии расширения сообщать `GPU timing unavailable`, не подменять его CPU ms. |
| Счётчики renderer | `renderer.info` даёт draw calls, triangles, geometries, textures/programs, но не длительность прохода. Счётчики при нескольких проходах требуют контролируемого reset/агрегации за frame. `FrameProfiler.frameBufferMB` сейчас суммирует CPU millisecond values и **не является оценкой MB**. | Использовать `renderer.info` только как счётчики. Не публиковать `frameBufferMB` до исправления или переименования и расчёта памяти из форматов/размеров render targets. |
| Вода, флора, particles | Вода имеет отдельный refraction prepass, CubeCamera/PMREM обновления и draw внутри main; `FloraLayer` — отдельная группа InstancedMesh с LOD; weather/Sakura — ограниченные пулы, обновление CPU и draw внутри main. Отдельных измерений всех этих этапов сейчас нет. | Замерять CPU update, редкие environment bake и GPU A/B visibility отдельно. Не считать разницу между разными сценами стоимостью одной подсистемы. |
| SSAO | В стандартных пресетах SSAO выключен, `LIGHTING.ssao.enabled=false`. При этом логика создания `NormalPass` и логика `?ssao=on` разведены: диагностический включатель может создать SSAOEffect без нужного `NormalPass`. | Исправление dependency/wiring и smoke check — предварительное условие измерения SSAO; до этого нельзя утверждать его стоимость или корректность. |
| Текущие benchmark scripts | `scripts/bench.mjs` снимает forest/sunset/cave, но не отдельную water сцену и применяет `radius=6` ко всем пресетам. `scripts/gate.mjs` использует headed браузер, но текущая проверка ориентируется на median из HUD, не фиксирует требуемую mean frame time и 1% low в отчёте. | Для 5.4.6 создать воспроизводимую матрицу seed 1 с forest/water/cave; radius должен браться из проверяемого пресета, а не принудительно становиться 6. Снимать среднее, median/p95 и 1% low. |

### 2.2 Сценарий с SSGI на Low — ответ по исходникам, не по GPU-замеру

Пользовательский симптом, который нельзя потерять: GTX 1050 laptop reportedly падает примерно с **17 FPS до 6–8 FPS** при SSGI Low. Эти два FPS не сняты заново в этом исследовательском turn; сначала надо зафиксировать точные starting settings/scene/resolution и воспроизвести A/B на целевой машине.

- При принудительном `tier=low` `applyTier()` применяет полный `PRESETS.low`, где `ssgi='off'`. Если нет другого потребителя velocity, SSGI/velocity pass не строятся.
- `?ssgi=low` имеет приоритет над настройкой SSGI: выбирается `SSGI_PRESETS.low`; `buildComposer()` включает `VelocityDepthNormalPass`, затем создаёт `SsgiEffectCompat` и добавляет его в composer. В этом сценарии SSGI одновременно **строится и выполняется**, а не только присутствует как dormant setting.
- Обычная загрузка настроек может содержать пользовательскую комбинацию; в каждом отчёте надо сохранять `__askaSettings()`, `__askaChain()`, `__askaRaster()`, GPU name, `renderer.info.programs` до/после прогрева и размеры target-ов. Следует отдельно подтвердить, что SSGI шейдеры не компилируются в обычном Low после запуска и прогрева.
- Исходники содержат комментарии с историческими pass timings (например, около 3.90 ms для velocity и 1.83 ms для NormalPass при 960×540); это **не новый целевой GPU результат**, а лишь причина обязательно замерить service passes отдельно.
- Диагностические сравнения: (A) обычный Low; (B) Low + принудительный SSGI Low; (C) Low с `?velocity=only`, без SSGI/SSAO/TRAA; (D) SSGI toggle при фиксированной цепочке и world shader. `?velocity=only` now creates and reports the isolated velocity/depth-normal pass; smoke asserts its chain. Hardware A/B remains pending. Change one parameter at a time (steps, denoise, resolution, velocity) and save a before/after table.

### 2.3 Прогресс загрузки и вход в игру

- `ChunkManager` ведёт `pending`, `inflight`, `completed`, `requested`, но `queueSize` возвращает только `pending.length + inflight.size`. Worker response удаляет запрос из `inflight` и кладёт его в `completed`; готовая колонна применяется позже, максимум шесть за update.
- `Game.warmupWorld()` использует искусственную смесь 70% `queue/60` и 30% числа тиков; завершает ожидание по `queue===0 && ticks>=20` либо по 25-секундному timeout. При timeout он всё равно отправляет `onProgress(1, 'Готово')`.
- `streamingProgress.ready` тоже считает готовность по `queue===0` и наличию хотя бы одной колонки. Оба пути могут не совпасть с числом действительно применённых колонок.
- `Menu.renderLoading()` показывает progress bar, текст и статичный список hotkeys; экран имеет solid background. `streamingPumpForLoad()` рендерит мир, но пользователь не получает ни карту очереди/чанков, ни actual biome status.
- После загрузки вызывается `InputRouter.startPlaying()`, который закрывает меню и запрашивает pointer lock. Pointer lock ограничен браузерным user activation: после долгого async loading нельзя обещать автоматический захват во всех браузерах. План должен обеспечивать прямой переход в состояние PLAYING и отсутствие блокирующего «начать игру» оверлея; при отказе браузера допускается только не блокирующая подсказка управления мышью.

### 2.4 Биомы, дропы и crafting

Имеются четыре базовых климата (`temperate`, `taiga`, `desert`, `savanna`) и два региональных веса (`asian`, `rainbow`). В TerrainGenerator посадка растений детерминирована по 6×6 cells. В Game side-drops также используют `hash2D`, поэтому их можно проверять одинаково для seed/координаты.

| Биом/регион | Уже есть в коде | Существующая польза / незакрытый пункт |
|---|---|---|
| Temperate | Земляника, облепиха, обычные ягоды/грибы/цветы; лиственные породы | Ягоды восстанавливают 2 HP; все wood logs текущего набора имеют путь в общий `Planks ×4`. Точные биомные частоты и узкие места стоит зафиксировать seeded census. |
| Taiga | Брусника, хвойные породы, смола, хвоя, шишки/кедровые орехи | Брусника лечит 2; волокно идёт в верёвку, смола — в ResinTorch, шишка — в CedarNut. Существующие рецепты и выпадения нельзя случайно ухудшить. |
| Desert | Cactus, сухая трава, DeadBush, Sandstone | CactusFlesh лечит 1; Hay → HayBlock; DeadBush даёт sticks. Юкка удалена из пустынного resource-plant профиля; не переносить её обратно без согласования. |
| Savanna | Баобаб, пальма, саксаул/юкка, сухая трава | BaobabFruit лечит 4; Date лечит 2; PalmFiber → rope/PalmRoof; Hay → HayBlock. |
| Asian | TeaBush → `TeaLeaf=333`, Asian Iris/Fern, Sakura/Magnolia | TeaLeaf выпадает детерминированно 1–2, но по текущему согласованному поведению это не еда и у него нет рецепта. В 5.4.6 можно предложить применение, но оно требует явного одобрения и не подразумевается задним числом для 5.4.5. |
| Rainbow | Rainbow tree/log/leaves, RainbowBloom, PrismGrass | Растения можно подбирать как блок-декор; у нового региона нет отдельного материала с понятной craft/consumable application. В 5.4.6 нужен один полезный цикл либо явная отсрочка; не добавлять новый прозрачный pipeline. |

Доступные item IDs: материалы до `TeaLeaf=333`, следующие append-only кандидаты начинаются с `334`. Block IDs заняты до `97`; `Glass=86` остаётся зарезервированным. Все текущие виды logs имеют отдельный hand recipe `log → 4 generic Planks`; это надо сохранить и покрыть тестом, даже если новые species-specific plank IDs не добавлять.

Текущие baseline stats для баланса из `items.ts`: инструменты wood/stone/bronze/iron имеют speed `2/4/5/6` и durability `60/132/200/250`; мечи имеют melee damage `4/5/6/7`. В фазе рекомендуется сохранить эти тиры, а новые resource recipes не должны обходить станцию, durability или урон. Еда/consumables должны сравниваться с существующими heal values (`1–6 HP`), а не балансироваться по названию предмета.

### 2.5 TNT, мир и вода

- В `BlockRegistry` нет TNT/Bedrock. `hardnessOf()` считает неизвестные блоки ломаемыми по умолчанию; отдельного `blast resistance`/`protected` свойства нет. `World.setBlockWorld()` пишет изменения в persistent `editLog` и запускает пересборку; массовое разрушение нельзя делать одним синхронным циклом без ограничения работы.
- В Game нет общей модели мобов/живых сущностей; `PlayerController.applyDamage()` уже применяет броню и обновляет HUD. На текущем этапе проверяем урон игроку; item drops не считать живыми entity.
- `WaterImpactSystem` уже имеет `WaterImpactSource='dynamite'`, bounded particle pool 384, `onImpact`, `WaterDynamics.applyImpulse()` и кольцо `WaterSurface`. В текущем handler используются случайные частицы; explosion visuals должны иметь верхнюю границу, cleanup и тест, что повторные детонации не увеличивают число ресурсов.
- В Game уже есть ленивый WebAudio контекст. Можно добавить короткий procedural thump/woosh, но звук должен безопасно отключаться/не падать при браузерной блокировке AudioContext.
- Текущий SaveData имеет формат v2 с world edits и optional sparse state. Активный fuse нельзя молча терять при сохранении/загрузке: предложить ограниченный optional list с remaining time либо заранее выбрать documented unarmed-on-load поведение.

---

## 3. Варианты и рекомендуемые решения

| Вопрос | Варианты | Рекомендация для плана | Риск/проверка |
|---|---|---|---|
| GPU profiling | CPU-only wall time; GPU timer queries без CPU; комбинированные CPU+GPU+renderer.info | Комбинированный профиль. CPU всегда, GPU только если extension доступен и sample valid; `renderer.info` — counters. Не вызывать `gl.finish()` в обычном кадре. | Extension не гарантирован и GPU-disjoint invalidates sample; помечать такие интервалы. См. спецификацию Khronos/MDN ниже. |
| SSGI на слабом GPU | Оставить Low off; форсировать SSGI Low; оптимизировать его и затем включать | Сохранить Low-off как безопасную исходную точку. Сначала измерить обычный Low, velocity-only и SSGI Low; оптимизировать/включать только при доказанном выигрыше без выхода за Low gate. | Низкое разрешение может не снять стоимость полного повторного прохода сцены, а также есть стоимость денойза/мировых шейдеров. |
| Water/flora/particles | Считать всю стоимость в main; выделить отдельные render passes; A/B visibility; только CPU timers | Не создавать отдельный постоянный render pass только ради профайлера. Измерить CPU update отдельно, затем фиксированные A/B окна с одним объектным слоем скрытым; дополнительно пометить main GPU cost. Для воды отдельно мерить refraction, CubeCamera/PMREM редкие spikes, и surface/fluid draw. | Сумма A/B delta не обязана совпасть с frame delta из-за GPU overlap/overdraw; хранить end-to-end кадр отдельно. |
| Загрузка | Процент по длине очереди; детерминированный список целевых чанков; живой мир без статуса | Замороженный initial target set и реальные статусы `pending → worker → completed → applied/ready`, цвет ячейки по фактическому biome sample. Рекомендован live-world background на уже созданном renderer + дешёвая карта чанков; progress DOM обновлять ограниченно. | Не считать completion при одной лишь пустой queue; не держать вторую WebGL-сцену/постоянный polling после входа. |
| Экран входа | Полный обязательный стартовый overlay; полное отсутствие pointer-lock feedback; прямой PLAYING с graceful fallback | Direct PLAYING без блокирующего «начать» overlay. Запрашивать pointer lock в синхронном user gesture до async загрузки, если это возможно; если браузер отказал — игровой мир всё равно открыт, не-модальная подсказка клика по canvas. | Проверить Chrome/Firefox/Edge: browser gesture policy, pointer-lock change order, тестирование headless ограничено. |
| Деревянные доски | Новые доски на каждый вид дерева; generic `Planks` для всех логов; только региональные variants | Пока сохранить generic `Planks ×4` для всех текущих деревьев, покрыть рецепты тестом и сделать палитру/иконки читаемой. Новые species-specific доски не добавлять до отдельного согласования: это 6+ IDs, atlas и новые балансовые рецепты. | Пользователь может ожидать уникальную 3D-палитру plank-видов; это отдельный scope choice. |
| Ресурсы Asian/Rainbow | Оставить как декор; несколько новых ресурсов на каждый регион; 1–2 прикладных resource loops | Наименьший полезный scope: TeaLeaf получает один сбалансированный application; Sakura/Asian — один декоративный resource drop; Rainbow — один pollen/pigment drop и craft use. Остальные четыре климатических зоны используют существующие 1–3 ресурса, если аудит подтверждает drop+application. | TeaLeaf recipe/еда — новое применение и требует подтверждения, несмотря на прежнее решение «не в 5.4.5». |
| Ignition | Клик/удар по TNT; добавить новый зажигатель; torch item; огнестрельное оружие | ПКМ по TNT при выбранном `Torch` или `ResinTorch`, без расхода предмета. Это использует существующее понятие света и не вводит новый tool/weapon. | Нужен тест при установленном Torch и корректный приоритет station/food interaction. |
| Взрыв | Большой куб; произвольные ray march-и; детерминированная сфера по клеткам | Сфера радиусом 5 world blocks, стабильный seed/cell damage pass и ограниченная batch-очередь правок. Bedrock и `protectedFromExplosion` исключаются централизованно. | Массовый synchronous remesh создаст hitch; правки группировать/подаваць в существующую очередь безопасно. |
| Вода и TNT | Вода полностью гасит TNT; TNT ведёт себя одинаково; видимый, но приглушённый водный взрыв | Не отменять взрыв; геометрический радиус остаётся 5, вода повышает сопротивление разрушению, но не разрушает/не искажает fluid state. Вызвать существующий `dynamite` water-impact path и ограниченные splash/ripple/bubble эффекты. | Зафиксировать одно поведение в тестах и screenshot; проверить отсутствие «дыр» в воде, NaN и утечки частиц. |
| Fuse при сохранении | Не сохранять fuse; сохранять остаток таймера; детонировать синхронно при загрузке | Предпочтительно сохранять `remainingMs` в optional sparse list, валидировать координату и TNT state, ограничить размер списка. Не детонировать сразу при загрузке; восстановить таймер. | SaveData v2 migration/validation и сброс просроченных таймеров требуют отдельных тестов. |

---

## 4. Методика и жёсткие acceptance gates

### Hardware и воспроизводимость

- Измерять **на реальных** GTX 1050 laptop и RX 9070 XT, в headed Chromium, без SwiftShader и без DevTools-профайлера. Сохранять браузер, ОС, драйвер, GPU renderer string, viewport/DPR, tier, активный `__askaSettings()`, chain, render-target размеры, scene seed/координату, `renderer.info` и наличие timer extension.
- Текущие `gate.mjs`/`bench.mjs` используют 1920×1080 как типовой viewport; рекомендуем зафиксировать 1920×1080, DPR=1, VSync/frame limiter off как canonical. Если это не соответствует целевому устройству пользователя, resolution нужно согласовать **до** acceptance замера; сравнение разных разрешений не принимать как before/after.
- Сцены: seed 1, одна фиксированная camera pose в лесу, у воды и в пещере. Координаты искать/сохранять в QA-файле заранее; во время замера не орбитить камеру и не менять time/weather. Перед каждым run ждать готовности initial target чанков, затем warm-up shaders/эффектов; не включать время генерации чанков в steady-state FPS.
- Не меньше трёх runs на сцену/пресет/режим и достаточное окно не менее 60 s после warm-up. Отдельно сообщать число валидных кадров, mean frame time, average FPS (`1000 / meanFrameMs`), median, p95 и 1% low (`1000 / average(worst 1% frame times)`). 1% low обязателен в отчёте; отдельный минимум для него пользователь пока не задавал.
- Разделять CPU-ms и GPU-ms. GPU query samples asynchronous; учитывать только `available && !GPU_DISJOINT_EXT`; не блокировать render loop при чтении. В `renderer.info` сообщать draw calls/triangles/geometries/textures/programs, reset/aggregate согласованно по полному frame. Сохранять raw JSON, не только итоговый FPS.

### Состав проходов

| Проход/система | Нужные данные | Однопроходный контроль |
|---|---|---|
| Main scene | GPU/CPU ms, draws, triangles, размеры world/fluid meshes | Стабильная камера; один main render; сравнивать полный кадр и pass отдельно. |
| Velocity/depth-normal | GPU/CPU ms, MRT/target resolution, число объектов/triangles | Включить без SSGI (test-only diagnostic), затем выключить; остальные параметры те же. |
| SSGI | pass GPU/CPU ms, scale, width/height, steps/refine/spp, denoise, программы после warm-up | Обычный Low off против forced SSGI Low; дополнительно оставить velocity включённым при отключённом SSGI, чтобы отделить цену velocity. Один параметр за раз. |
| SSAO | normal pass + SSAO effect ms и target resolution, visual noise | До замера поправить создание NormalPass/SSAO dependency. Снять off/on A/B; текущий preset-off не заменяет этот diagnostic. |
| Shadows / CSM | время shadow-map update/draw, каскады, resolution, draw calls, shadow-map memory | Одинаковое солнце/камера; менять только cascades/resolution или shadow toggle. Учитывать редкие пересчёты отдельно от steady pass. |
| Water | WaterSurface/fluid draw delta, refraction prepass, reflections/CubeCamera, water dynamics CPU | Water scene + фиксированная forest control scene; отдельно refraction/reflections; один toggle за прогон. Записывать редкие PMREM/CubeCamera spikes. |
| Flora | CPU `FloraLayer.update`/chunk add-remove, draw delta, LOD/density, geometry count | Одинаковый кадр и chunks; `flora.visible` A/B без изменения остальной сцены; отдельно прогон moving camera/LOD для стабильности ресурсов. |
| Particles | CPU weather/Sakura update, GPU draw delta, живые/свободные слоты | Toggle only target system; дождь/снег и Asian petals отдельно; проверить pool ceiling и release/dispose. |
| Post-processing | Main+tone/grading/SMAA и отдельные Effects по возможности | В ручном profiler path измерять реальные пассы; в стандартном composer path instrument pass callbacks. Не выдавать aggregate `composer` за сумму независимых pass times. |
| FSR/upscaling | off vs FSR1; FSR3 diagnostic отдельно; render/output dimensions, per-pass/total GPU ms, visual quality | Профиль native и каждый апскейлер с фиксированным выходным размером. FSR3 остаётся diagnostic-only до доказанного выигрыша/качества; не включать в preset автоматически. |
| fillChunk | cold/warm median+p95 на фиксированных координатах, cache hits отдельно | Снять baseline именно на `0.0.0.5-7` до генерационных/content изменений; не использовать cached-hit как uncached-warm. |

Pass matrix для Low и Medium снимается на обеих целевых машинах, на тех сценах, где pass применим; для отключённых штатных эффектов делать отдельные явно помеченные diagnostic A/B запуски. End-to-end gates снимаются на forest/water/cave. High/Ultra тоже снимаются end-to-end на RX 9070 XT и в cost comparison для всех четырёх tiers.

### Performance gates

1. **GTX 1050 laptop, Low:** в каждом из forest/water/cave `average FPS ≥30` (эквивалентно `mean frame time ≤33.33 ms`). В отчёте обязательно показывать mean frame time и 1% low для каждой сцены.
2. **RX 9070 XT:** High `average FPS ≥60` (mean `≤16.67 ms`) и Ultra `average FPS ≥80` (mean `≤12.5 ms`) на тех же контрольных сценах. 1% low и p95 обязательно сообщаются, но отдельного 1% low порога пока нет.
3. **FillChunk:** все заранее выбранные cold/uncached-warm median и p95 ≤ `1.30 ×` соответствующего baseline, на тех же seed/координатах/сборке/harness. Новый baseline для фазы — чистый `9be2f3b`/`0.0.0.5-7`, снятый до первых terrain/content изменений и сохранённый в `docs/qa/phase-5-4-6/`. Предыдущий Phase 5.4.5 attempt 20 остаётся исторической справкой, не подменяет baseline.
4. **Четыре пресета:** показать фактический и статистически устойчивый cost ordering Low < Medium < High < Ultra (CPU/GPU ms, frame distributions и pass chain) на обоих целевых GPU. Если соседние уровни неотличимы от шума, изменить ровно одну настройку/подсистему и повторить ту же матрицу; не объявлять разные уровни только потому, что их поля отличаются.
5. **Live switching:** замерить переходы Low↔Medium↔High↔Ultra через реальное меню и прямой tier API, 5 повторов на пару: shader warmup, максимальный hitch, время применения, очередь чанков, frame time после стабилизации, renderer memory/program counts и отсутствие context loss/leak. Пользователь не задал числового лимита на одиночный transition hitch — его отдельно от steady-state gate показать в отчёте, не скрывать усреднением.

---

## 5. Риски и пункты на подтверждение

- **Разрешение гейта:** предлагаемое canonical 1920×1080/DPR1 согласуется с текущими `bench.mjs` и `gate.mjs`, но пользователь не называл разрешение. Зафиксировать до hardware acceptance.
- **Pointer lock:** браузер может запретить поздний pointer-lock запрос после async loading. Прямой PLAYING без стартового оверлея должен работать и при unlock; проверить на целевом Chromium/браузерах.
- **Timer extension:** если недоступно, GPU-пасс отдельно подтвердить другим безопасным средством на целевой машине либо честно оставить GPU ms недоступным; CPU timing не является заменой. MDN помечает базовый WebGL timer-query API как ограниченно доступный.
- **Water/flora attribution:** они входят в main draw; вклад оценивать controlled A/B, а не складывать CPU update с GPU pass.
- **SSGI / SSAO wiring:** фактическая цепочка может отличаться от текста настроек; SSAO diagnostic сейчас имеет dependency mismatch. Сначала сделать измерительный путь корректным.
- **Биомные рецепты:** включение TeaLeaf в food/crafting пересматривает прежнее решение «не в 5.4.5», поэтому это только предлагаемое новое решение для 5.4.6. Если не одобрено — TeaLeaf остаётся коллекционным материалом без recipe, а Asian application переносится.
- **TNT и сохранения:** fuse persistence и новый Bedrock могут повлиять на SaveData/terrain floor. Проверить старые ASKA1/ASKA2 коды и bounded active-fuse validation.
- **Blast hitches:** взрыв меняет много блоков; нужна детерминированная batch-edit очередь, лимит частиц и проверка соседних чанков, lighting, editLog и загрузки сохранения.
- **Баланс:** текущие тулы/оружие/броня уже имеют data-driven stats; Phase 5.4.6 должна расширять применение ресурсов, а не создавать необоснованный новый тир.
- **Шрифты/иконки:** не полагаться на remote font/CDN; используемый pixel font должен быть локальным, легальным для проекта и иметь fallback. Иконки должны оставаться читаемыми при integer scaling.

---

## 6. Источники

- Khronos, [EXT_disjoint_timer_query_webgl2 specification](https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/) — asynchronous query results, `TIME_ELAPSED_EXT`, `GPU_DISJOINT_EXT`.
- MDN, [EXT_disjoint_timer_query](https://developer.mozilla.org/en-US/docs/Web/API/EXT_disjoint_timer_query) — GL command duration without stalling, limited availability, WebGL2 counterpart.
- MDN, [WebGLQuery](https://developer.mozilla.org/en-US/docs/Web/API/WebGLQuery) — query objects are asynchronous; GPU profiling requires the timer extension.
- Three.js, [WebGLRenderer Info](https://threejs.org/docs/pages/WebGLRenderer.html) — `renderer.info` counters for draw calls, triangles and active geometries/textures; these are counters, not per-pass timings.

---

## 7. Итог

Исследовательские выводы фиксируют исходное состояние commit `9be2f3b`; часть замечаний была исправлена в ходе Phase 5.4.6. Целевые GPU-профили и live visual review ещё не выполнены. Пользовательские значения/ID/specs в утверждённом `docs/PLAN-5-4-6.md` — обязательные требования; этот baseline audit не заменяет текущий код, smoke evidence или план.
