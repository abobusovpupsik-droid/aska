# План Фазы 5.4.6

**Целевая версия:** `0.0.0.6`
**Исходная версия:** `0.0.0.5-7`, commit `9be2f3b` на `main`
**Статус:** утверждён пользователем с поправками от 2026-12-07; реализация разрешена по порядку A→G после фиксации этой редакции плана. Числа и решения ниже — утверждённые acceptance requirements, если явно не помечены как диагностический вариант.
**QA-каталог:** `docs/qa/phase-5-4-6/`
**Порядок:** A evidence и исправления → shadow startup/switch test → подготовка B target-GPU harness/checklist → C измеряемая GPU-независимая оптимизация → D → E → F → G, с тестами и seed-1 captures. Отсутствие target GPU / headed display оставляет hardware/visual gates открытыми, но не блокирует независимую реализацию и code/CPU-verifiable QA. Запрошенная очистка старых QA изображений выполняется allowlist-based, сохраняя принятые 5.4.5 и все новые 5.4.6 evidence. Version/build/release commit/push остаются до всех gates и user visual review. Не делать промежуточных commit без разрешения; каждый эксперимент изолирован и измерен до/после.

---

## 1. Цели и границы

### Входит в 5.4.6

1. Достоверное профилирование CPU/GPU и отдельной стоимости render/system passes; исследование Low/Medium и причин SSGI slowdown; измеряемые оптимизации только по одному параметру за раз.
2. Проверка всех четырёх preset-ов и измерение live switching; достижение заданных GTX 1050/RX 9070 XT и `fillChunk` gates.
3. Единый UI kit для меню, экранов миров/настроек, HUD, инвентаря, workbench/furnace, tooltip/hints/focus states; единые item/biome palettes и pixel-art icon scale/outline.
4. Экран загрузки, который показывает готовность **реальных** чанков и биомов, не блокирует браузер/рендер и самоуничтожается после direct entry в игру. Вход без post-load «НАЧАТЬ ИГРУ» overlay.
5. Полезные resource loops (1–3 на каждый из четырёх климатических и двух региональных биомов), сохранение прежних drop chances и generic Planks recipe, новые GreenTea/SakuraPetal/PrismPollen uses, единый UI и декор; не вводить новые тиры оружия/брони (сохранить wood/stone/bronze/iron).
6. TNT по утверждённой спецификации: ID 98, recipe Workbench 3×3 (5 Gunpowder крестом, 4 Sand по углам → 1 TNT), ПКМ с Torch/ResinTorch без расхода, fuse 3.0 s, radius 5, сферический falloff, damage через бронезащищённый `applyDamage`, Bedrock ID 99 на y=0 с `isBlastProtected()`, вода не отменяет взрыв и не разрушается, block drops отсутствуют, blast-particle pool ≤256, bounded saved fuse.
7. Отдельный QA report, release version `0.0.0.6`, `npm run build`/`npm run smoke` PASS и push в `origin/main` после прохождения gates.

### Не входит без отдельного согласования

- Новая генерационная модель/переписывание climate, rivers, caves, tree placement или save encoding целиком.
- FSR 3.1 в штатных preset-ах только потому, что он уже есть в codebase; FSR1/FSR3 сначала измеряются, затем принимается отдельное решение о shipping.
- Новые тиры оружия/брони (оставить wood/stone/bronze/iron), новая система мобов, огонь/распространение пожаров, TNT chain reaction, прозрачный glass render pass или внешние шрифты/CDN.
- Переписывание/удаление исторических README и JSON отчётов. Очистка старых изображений/video явно включена в этап QA: сохранить только принятый актуальный набор 5.4.5 и новые 5.4.6 кадры; старые README/JSON не трогать.

---

## 2. Непереговорные инженерные правила

1. **До первого performance/terrain/shader optimization снять baseline** с исходной версии `0.0.0.5-7` и сохранить JSON. Не менять baseline после просмотра результата.
2. Каждый optimization/generation/shader update получает before/after table: hardware/browser, resolution/DPR, scene/seed/camera, preset и фактическая chain, параметры pass, валидные кадры, CPU ms, GPU ms (если доступны), mean/median/p95, 1% low, draw calls/triangles/memory, delta и вердикт. Неотдельный суммарный кадр нельзя выдавать за стоимость одного pass.
3. Менять **по одному pass/параметру** за сравнение. Для сцены с взаимозависимыми pass-ами отдельно показывать isolate A/B и полный end-to-end кадр.
4. WebGL timer query — только асинхронно, с проверкой доступности результата и disjoint state. Если GPU timer недоступен, отчёт явно говорит `GPU ms: unavailable`; CPU `performance.now()` остаётся отдельной метрикой. Никакого `gl.finish()` в обычном frame gate.
5. Кадровые ограничения проверять на реальных целевых GPU; SwiftShader/headless — только корректность harness, не основание объявить performance PASS.
6. World-generation изменения сравнивать с зафиксированным fillChunk baseline, seeded census и неизменными контрольными координатами. Сохранить determinism и прежние drops/recipes, если изменение не прошло отдельное согласование.
7. Для ресурсов, частиц, UI и TNT нужен cleanup/dispose; лимитированный pool и стресс-тест повторных add/remove/детонаций обязательны.
8. Не считать переход фазы принятым по одному `build`: нужны unit/integration, smoke, измерения, полный visual review и QA report.

---

## 3. Этап A — QA каркас и неизменяемый baseline

До любого изменения игровой логики:

1. Создать `docs/qa/phase-5-4-6/README.md`, `scene-coordinates-seed-1.json` и raw evidence каталог. Зафиксировать чистый source commit `9be2f3b`, версию `0.0.0.5-7`, OS/browser/driver/GPU, headed Chromium, viewport `1920×1080`, DPR 1, VSync off, `navigator.gpu`/WebGL renderer info, shader/timer extension availability и команды запуска. Условия измерений не менять между baseline и after.
2. До любых изменений игрового source снять `fillchunk-baseline-0.0.0.5-7.json` с исходной версии `9be2f3b`/`0.0.0.5-7`. Сохранить cold и uncached-warm median/p95 на seed 1 и фиксированном наборе координат/чанков; cached chunk hit отдельно. Снять и сохранить исходный FPS/profile baseline, если доступно на физическом целевом оборудовании; не выдавать sandbox/SwiftShader результат за GTX 1050 или RX 9070 XT. При недоступности hardware gate явно остановить соответствующую часть и сообщить blocker.
3. Для performance сцен на seed 1 найти и зафиксировать уникальные XZ camera poses при canonical `1920×1080`, DPR 1, VSync off, headed Chromium:
   - **forest** — плотная canopy/flora, стабильная статичная камера;
   - **water** — широкая видимая водная поверхность, берег, отражения/рефракция там, где включены;
   - **cave** — закрытая камера с фактическим world shader и блочным светом.
   Координаты и HUD сведения сохраняются в `scene-coordinates-seed-1.json` до основных замеров и не подменяются во время capture.
4. Перед steady FPS run дождаться применённых/готовых initial target chunks, затем прогреть shader/cache и только потом начинать окно измерения. Отдельно зафиксировать generation/warm-up time и не включать их в steady FPS.
5. Исправить/обойти дефекты профилирования без изменения качества графики:
   - разделить wall/CPU timings от GPU query timings;
   - исключить вложенные `TIME_ELAPSED_EXT` запросы, учитывать `GPU_DISJOINT_EXT`, корректно очищать query objects и считать валидные samples;
   - добавить pass-level timers также в обычный `composer.render()` путь;
   - aggregate `renderer.info` за полный frame с согласованным reset;
   - удалить/переименовать ошибочный `frameBufferMB` или считать framebuffer estimate по размерам и pixel formats;
   - экспортировать effective tier/settings/chain, target sizes, draw calls/triangles/programs, renderer and query support в отчёт.
6. Исправить SSAO diagnostic dependency: если реально включён SSAO, должен быть создан валидный `NormalPass`; `?ssao=on/off` и UI setting должны отражаться в фактической chain без `null` target.

**Gate A:** локальная часть профайлера/SSAO и baseline фиксируются, а target-GPU profile и live visual review остаются отдельными открытыми hardware gates. Их отсутствие не запрещает Stage C–G работу, если результаты не выдаются за hardware acceptance и изменения сопровождаются теми CPU/code-verifiable тестами, которые доступны.

---

## 4. Этап B — полная матрица pass profiling и пресетов

### 4.1 Протокол одного измерения

- Canonical конфигурация утверждена: `1920×1080`, DPR 1, VSync/frame limit off, headed Chromium. Фиксировать версию браузера, OS/driver и режим питания; не менять эти условия между baseline, A/B и acceptance.
- Каждую сцену/настройку снять не менее **3 раз**, каждый steady run — минимум **60 секунд** после прогрева; browser foreground, без DevTools, без background tabs/recording.
- Сохранять raw frame intervals. Отчёт содержит mean frame time, average FPS (`1000/mean`), median, p95, 1% low (`1000 / среднее времени худших 1% кадров`), число кадров, GPU timer valid count, renderer counters и pass chain. 1% low обязателен, хотя отдельный численный 1% low gate пока не задан.
- Pass matrix Low и Medium выполнять на GTX 1050 и RX 9070 XT; конечные forest/water/cave FPS gates выполнять на всех целевых tier/hardware сочетаниях, указанных ниже.

### 4.2 Таблица проходов

По каждому row создать before/after JSON и короткую таблицу; diagnostic toggles маркировать отдельно от штатного preset.

| Объект профиля | Где / что снять | Изоляция «один pass» |
|---|---|---|
| Main render | RenderPass GPU/CPU, scene draw calls/triangles, native/scene target size | Один фиксированный main pass и полная цепочка рядом как контроль. |
| Velocity/depth-normal | GPU/CPU, MRT textures, depth/motion target resolution, draw calls | Отдельный `velocity-only` diagnostic; A/B toggle без SSGI. |
| SSGI | total effect GPU/CPU, scale, buffer width/height, steps/refine/spp/distance, denoise iters/kernel, shader programs | Обычный Low off → forced SSGI Low; затем velocity-only → SSGI on при фиксированной остальной chain. После этого менять одну настройку за раз. |
| SSAO | normal/depth pass и SSAO effect отдельно, sample/resolution параметры, noise/artifacts | `ssao=off` ↔ `ssao=on` после repair NormalPass dependency. Отчёт должен доказать фактическую chain. |
| Shadows/CSM | Shadow map update/render GPU+CPU, cascades/resolution, counts, rare updates | Один cascade toggle/resolution за run; неизменные солнце, pose, scene. |
| Water | refraction prepass, reflections/CubeCamera/PMREM, WaterSurface/fluid draw delta, water CPU update | Water scene + control scene; reflection/refraction отдельно; WaterSurface/fluid A/B при той же камере. Редкий bake spike не усреднять в молчании. |
| Flora | CPU per-frame/LOD/update/build, GPU draw delta, flora density, geometry count | Только `FloraLayer` visibility/density меняется; затем отдельный moving-camera LOD/chunk unload cycle для lifetime. |
| Particles | weather/Sakura CPU updates, particle draw delta, pool live/free, alloc/dispose counts | Отключать только одну систему и фиксировать погоду/регион; explosion pool в отдельном stress test. |
| Post-processing | `tone/grading/SMAA` отдельно и aggregate, buffers/programs | Именованные pass timers на стандартном и manual render path; one-effect A/B и full chain. |
| FSR/upscaling | native vs FSR1; FSR3 diagnostic; input/output dimensions; per-stage/aggregate timings; visual output | Сохранять одинаковый output resolution. Для FSR3 — перечислить все 8 этапов, если доступны. Не включать в shipped preset без выигрыша/визуального PASS. |
| `fillChunk` | cold/uncached-warm median+p95, allocation/cache counts, output equivalence | Сравнить с зафиксированным Gate A baseline на том же наборе seed/coords/build. |

Если система не создаётся штатно на данном tier (например, SSAO Low), это не `0 ms` и не PASS; отдельно записать `disabled/not in chain` и провести diagnostic A/B, чтобы её реальная цена была известна. GPU timer unavailable, CPU update cost и GPU main draw delta никогда не смешивать в одной колонке.

### 4.3 SSGI: отдельный разбор пользовательского симптома

Исходный пользовательский симптом: на GTX 1050 laptop около 17 FPS без SSGI и 6–8 FPS при SSGI Low; эти значения — сообщённое наблюдение, не измеренный baseline. Зафиксировать точные scene/seed, resolution/DPR, browser/GPU, effective tier/settings и chain. Затем снять минимум четыре состояния на GTX 1050 Low, затем на Medium; отдельно провести один-параметрные A/B по `steps`, `denoise`, `scale` (каждый параметр отдельным сравнением):

1. `?tier=low` с effective `ssgi=off`: подтверждение chain, shader programs после прогрева и frame profile.
2. `?tier=low&ssgi=low`: SSGI и velocity/depth должны быть реально включены; записать total pass time и render target dimensions.
3. `velocity-only` при той же камере/target: отделить полную перерисовку сцены от SSGI/denoise.
4. SSGI Low с неизменным pass chain: один A/B parameter diff (steps; затем denoise; затем scale — отдельные runs). Сравнить forest/water/cave и quality/readability.

В таблице обязательно указать:

| Hardware/scene/tier | Effective SSGI | Velocity GPU/CPU ms | SSGI GPU/CPU ms | Target W×H | Steps/refine/spp | Denoise | Main shader/program count | Mean ms/FPS | 1% low | Decision |
|---|---:|---:|---:|---:|---|---|---|---:|---:|---|

Если SSGI Low не даёт разложенной стоимости или приводит к провалу 30 FPS на GTX 1050, он остаётся off в Low. Если измеренное состояние отличается от исходников/настроек, сначала исправить wiring/chain, не «оптимизировать» неподтверждённую конфигурацию.

### 4.4 Различимость всех preset-ов и live switching

- Снять all-tier settings+chain, pass cost, frame distribution, buffers, draw calls/triangles и peak frame time на обоих GPU.
- Проверить фактический порядок cost: Low < Medium < High < Ultra. Если отличие adjacent tiers меньше разброса/ошибки повторов, изменить один дорогой-понятный параметр (например, render distance, shadow resolution/cascades, water reflection/refraction quality, flora density либо SSGI parameters) и повторить полную парную таблицу.
- Не объявлять presets различными только по настройкам, если `GPU ms`, frame distribution и renderer counters этого не подтверждают.
- Проверить live apply через реальный экран Pause → Settings. Выполнить 5 повторов для каждой соседней пары Low↔Medium, Medium↔High, High↔Ultra и обратных переходов. Записать время применения, максимальный hitch, recompilation/first-frame behavior, render distance/queue, память/ресурсы, state chain до/после и стабильные 30–60 s после переключения.
- Переключение не должно терять мир/инвентарь/видимость HUD, создавать дублирующиеся GPU ресурсы, терять context или оставлять старый pass. Для hitch показать отдельный worst/p99; steady-state gate оценивается после стабилизации.

### 4.5 Жёсткие performance gates

1. **GTX 1050 laptop / Low:** в каждой из forest, water, cave `average FPS ≥30`, то есть mean frame time `≤33.33 ms`. На каждой строке отчёта показывать mean frame time и 1% low.
2. **RX 9070 XT / High:** в forest/water/cave `average FPS ≥60` (`mean ≤16.67 ms`).
3. **RX 9070 XT / Ultra:** в forest/water/cave `average FPS ≥80` (`mean ≤12.50 ms`).
4. **FillChunk:** cold и uncached-warm median+p95 не хуже `+30%` каждого соответствующего baseline. Все четыре сравнения (cold median, cold p95, warm median, warm p95) должны пройти; cache hit отдельно.
5. **Все четыре tiers:** cost order подтверждён на обоих GPU; live switching проходит без state/resource leak/context loss, а после settling tier возвращается в свой steady budget.

Численного 1% low или transition-hitch лимита пользователь не задавал. Поэтому обязательно публиковать эти значения без придумывания порога. Все перечисленные hardware gates используют forest/water/cave на seed 1, canonical `1920×1080`, DPR 1, VSync off и headed Chromium.

---

## 5. Этап C — измеряемые оптимизации

Использовать доступные CPU baseline, profiler wiring и static/runtime instrumentation для списка `bottleneck → hypothesis → single change → expected win → regression risks`; не ждать target GPU, чтобы начать GPU-независимые/code-verifiable улучшения. Когда пользовательские GPU-результаты появятся, подтвердить/отменить GPU-cost гипотезы на hardware. За один эксперимент менять один параметр/подсистему; фиксировать отдельный diff и не создавать промежуточный commit без разрешения. Каждое завершение сохранять в таблицу:

| Attempt | Baseline/config | Единственное изменение | CPU before/after | GPU before/after | Mean/p95/1% low | fillChunk before/after | Визуальная проверка | Решение |
|---|---|---|---:|---:|---|---|---|---|

Допустимые направления — только те, на которые указывают числа: лишний full-scene pass, fill rate/target resolution, CSM/shadow map, reflection/refraction, flora overdraw/density, particle update, postprocess/FSR. Для procedural generation — cache/sample path только после fillChunk профиля и equivalence tests. Любое выключение/упрощение должно быть видимым игроку, привязано к preset и доказано pass matrix. После каждого принятого изменения повторить прежний замер без перестройки camera/scenario.

**Gate C:** все принятые оптимизации имеют before/after в одном документе; fillChunk и visual behavior остаются в пределах критериев; повторная pass matrix показывает причину улучшения, а не случайный порядок/прогрев.

---

## 6. Этап D — единый UI kit и контентные UI

### 6.1 UI tokens и правила

1. Ввести один локальный источник design tokens (CSS custom properties и/или `src/game/uiTheme.ts`): palette surfaces/text/accent/danger/success/disabled, pixel/mono typography, spacing scale, corner radii, border thickness, shadow/highlight, icon-size scale. Не дублировать отдельные цветовые палитры в Menu, InventoryScreen и HTML HUD.
2. Для текста использовать локально поставляемый/licensed pixel font с понятным mono fallback; не грузить шрифт с CDN. Определить контрольные размеры/строки кириллицы, цифр `0–9`, `%`, кириллических hotkeys и знаков `+/-`.
3. Для pixel icons использовать единый logical grid (кандидат 16×16 px), integer scaling, nearest-neighbor, единый 1 px outline/контраст и max-icon boxes. Проверить item counts, durability overlays, biome/resource hues на 16/24/32 CSS px. Не менять сам atlas старых UV без отдельного измерения/регрессии.
4. Все интерактивные controls имеют общие hover, active, selected, disabled, focus-visible состояния; tooltip доступен мышью и клавиатурой, имеет задержку без мерцания и не перекрывает важный HUD. Проставить `aria-label`/role там, где icon-only.
5. Объединить визуальные правила для health/hotbar/progress bars, inventory/workbench/furnace slots, recipe output, item count/durability, crosshair/hints. Уважать `prefers-reduced-motion` и текстовый масштаб/маленький viewport.

### 6.2 Визуальная приёмка UI

Снимать реальные экраны и проверить отдельно:

- main menu; worlds list/import/delete; new-world form; controls; settings на всех четырёх preset-ах;
- pause/settings/resume; loading; direct in-game HUD/hotbar/health; help/hotkeys;
- inventory empty/full, cursor/held item, hovered tooltip, keyboard focus, workbench, furnace idle/running/output;
- новые items/resources, рецепты/tooltip/drop count; long Russian names, 0/1/64 counts, low viewport.

На каждом экране: margins, contrast, text clipping, keyboard focus order, button state, visual hierarchy, icon pixel crispness, consistent radius/palette. Перед закрытием пользователь получает отдельную визуальную review-подборку; автоматические DOM asserts не заменяют review.

**Gate D:** весь checklist PASS, capture актуален для final source и versions, нет внешнего font/network dependency, browser/page errors 0.

---

## 7. Этап E — loading progress и прямой вход

### 7.1 Истинный прогресс

1. Расширить `ChunkManager`/load observer с едиными counters: начальный frozen target set, `pending`, `inflight`, `worker completed`, `applied/mesh-ready`, `failed/retried`; не выводить проценты только из длины очереди.
2. Для loading создать отдельный initial target ring из выбранного render distance. UI показывает `готовые/запланированные` колонки и визуальную сетку с цветом base/regional biome, вычисленным в конкретном cell; маркер chunk меняется по реальным worker/application статусам. Предварительно записать denominator, чтобы dynamic prefetch за камерой не двигал progress назад.
3. Разделить стадии: `создание мира/чтение save`, `генерация чанков`, `построение/применение mesh`, `прогрев shader/renderer`. Каждая подпись отражает реальную очередь/счётчик. 100% ставить только при успешном окончании зафиксированного initial target и обязательного warm-up, никогда по timeout.
4. Не блокировать UI: worker остаётся асинхронным, main thread уступает frame через `requestAnimationFrame`, DOM progress/tips обновлять ограниченно (до 10 раз/сек). Для slow GPU не дублировать WebGL context. Обязательна видимая анимация на правой половине экрана: falling sand/частицы цветов текущих биомов либо слои/блоки; анимация синхронизирована с настоящими событиями worker → applied → ready (не декоративный независимый spinner). Использовать уже существующий renderer и лёгкую Canvas/CSS/DOM анимацию; если фон снижает плавность, уменьшать количество элементов/частоту, но не убирать анимацию. Loading также показывает chunk map и truthful counters.
5. Loading timeout не выдаёт ложный PASS. Если ближайший safe ring готов, разрешить direct PLAYING, пометив оставшийся streaming как background work до входа; если spawn-safe region не готов — показать recoverable error/retry. После перехода снять loading overlay, завершить listener/timer и не выполнять отдельное loading animation update в игровом кадре.
6. Tips/hotkeys — массив коротких игровых подсказок, обновлять без layout jump; включить WASD, Space, Ctrl, F, E, ЛКМ/ПКМ, 1–9/колесо, Esc, H. Учитывать locale/кириллицу и reduce-motion.

### 7.2 Direct entry и pointer lock

- При пользовательском Play gesture синхронно создать игровой canvas и попытаться запросить pointer lock до первого `await`, если браузер это допускает; `InputRouter` держит state `LOADING`, поэтому игровой input не двигает игрока до завершения.
- На готовом spawn ring закрыть loading screen, показать HUD и перейти в `PLAYING` автоматически. Удалить full-screen post-load `lock-overlay`/кнопку «кликни, чтобы играть» для обычного menu flow.
- Если браузер запретил pointer lock после async work, не возвращать блокирующий start overlay: оставить игру видимой/состояние `PLAYING` и показывать только ненавязчивую подсказку «клик по игре захватит мышь». Headless/debug entry может пользоваться своим autostart path.
- Тестировать переходы `MENU → LOADING → PLAYING`, закрытие меню, HUD visibility, pointerlock/no-pointerlock, Esc/PAUSE, свежий мир и восстановленный save. Ни один неверный/поздний `pointerlockchange` не должен вернуть фальшивый loading/PAUSE.

### 7.3 Loading visual acceptance

QA screenshot должен показывать настоящий runtime progress (например, `n/N`, chunk map, biome swatches/status, текущая стадия), не мокап и не фиксированный процент. Успешный run повторить на Low и High; в log проверить, что completion меняется после worker/applied events, а post-entry нет loading DOM, interval, second renderer или persistent overlay render cost.

**Gate E:** counters совпадают с фактически готовыми колонками; timeout не сообщает false 100%; UI остаётся responsive; direct PLAYING без start overlay; low/high screenshots и браузерный smoke PASS.

**QA status (2026-12-07):** sandbox Low/High Stage E lifecycle evidence now reaches the full nine-column target and all 20 renderer warm-up frames, captures both mesh-ready and full-ready states, records ≥120 ms for all nine `mesh-ready → applied` transitions, and verifies direct `PLAYING` after readiness. Evidence and capture limits are in `docs/qa/phase-5-4-6/README.md`; target-device GPU validation and final user visual sign-off remain open.

---

## 8. Этап F — biome resources, recipes, gear/food/decor

### 8.1 Функциональная сетка ресурсов

Фаза охватывает base zones temperate/taiga/desert/savanna и regional zones Asian/Rainbow. В каждом — **1–3 полезные функциональные resource lines**; line должна иметь биомно корректный drop и реальное применение (еда, material recipe, tool/utility, wood/planks или decor). Существующие loops засчитывать после source + seeded verification; не добавлять дубль ради количества.

| Зона | Существующая опора, которую сохранить | Предлагаемое закрытие/проверка |
|---|---|---|
| Temperate | Земляника/облепиха и деревья, 2 HP healing у berry items, все logs → generic Planks | Посчитать drops/seed coverage и не нарушить food/planks loop; 1–3 выбранных ресурса задокументировать в item matrix. |
| Taiga | Брусника; Resin/PineNeedle; Cone → CedarNut; ResinTorch/Rope | Закрепить три resource lines и сохранить детерминированные шансы/recipes; отдельно проверить pine/cone species conditions. |
| Desert | Cactus → CactusFlesh (heal 1); DryGrass → Hay; DeadBush → sticks | Сохранить desert-only generation, water/beach exclusions, HayBlock и существующий drop rate. |
| Savanna | BaobabFruit (heal 4); Palm Date (heal 2); PalmFiber → rope/PalmRoof | Сохранить resource/drop profile и отсутствие спавна в water buffer. Не менять tree species/IDs. |
| Asian | TeaBush → TeaLeaf 1–2; Asian Iris/Fern; Sakura/Magnolia | Утверждён `GreenTea` (item ID 334, heal 3; 3 TeaLeaf → 1 GreenTea, hand/shapeless) и `SakuraPetal` (item ID 335; 2 petals + 1 Planks → 1 SakuraScreen, hand/shapeless). Сохранить Sakura-petal particle pool ≤192 без изменений; реализуемый drop-source/условия зафиксировать по data audit и тестировать детерминированно. |
| Rainbow | RainbowBloom/PrismGrass, Rainbow wood/leaves, generic Planks | Утверждён `PrismPollen` (item ID 336; 2 pollen + 1 Planks → 1 PrismDecor, hand/shapeless). Выбрать и документировать подходящий уже существующий regional plant source, не трогая прежние drop rates; новые decorations — non-transparent. |

Утверждённый append-only ID ledger: `BlockId.TNT=98`, `BlockId.Bedrock=99`, `BlockId.SakuraScreen=100`, `BlockId.PrismDecor=101`; material/item IDs `GreenTea=334`, `SakuraPetal=335`, `PrismPollen=336`. `Glass=86` не менять. Не переиспользовать эти ID под другие значения; все четыре новых блока — non-transparent, новый transparent render pass не вводить.

### 8.2 Рецепты, инструменты/оружие/броня, food balance

- Сохранить универсальный shapeless hand recipe `каждый registered log → 4 generic Planks` и `Planks → Stick`; unit test перебирает все tree-log IDs, в том числе Magnolia/Sequoia/Rainbow, и доказывает item/tile/drop/crafting consistency.
- Реализовать утверждённые shapeless hand recipes: `3 TeaLeaf → 1 GreenTea` (heal 3); `2 SakuraPetal + 1 Planks → 1 SakuraScreen`; `2 PrismPollen + 1 Planks → 1 PrismDecor`. Декор — non-transparent; не добавлять стеклянный/прозрачный pass. Проверить точные counts, input consumption, output, unlock/station semantics и save round-trip.
- Не вводить новый тир инструментов/оружия/брони. Составить baseline stat table: mining time/effective durability по block class, melee damage/durability, armor defense/durability, crafting station/ingredient progression. Сверить с текущими wood/stone/bronze/iron values; только если test/баланс указывает на проблему — отдельная ограниченная правка с before/after и user review.
- Food/consumable matrix: source/drop chance/count, heal, recipe/station/time, health cap behavior, icon/name. Утверждённый GreenTea heal 3 помещается между healing `2` berries и `4` cooked mushrooms/baobab fruit; проверить его health cap/recipe balance без скрытого изменения старых recipes/drops.
- Side-drops вынести в data table только если это локальный ограниченный рефакторинг с прежними ID/chances/determinism. Проверить каждый current side drop до/после: resin 30%, needles 80%, cones 40%, baobab 35%, date 50%, palm fiber 60%, cactus flesh 40%, hay 50%; не «улучшать» их незаметно.
- Для каждого item/block: unique ID, Russian/localized name, max stack, tags, icon tile, mining drop, recipes, food/equipment stats, placement behavior, save round-trip. Item icons проверяются в сетке и в мире на единой палитре и пиксельном масштабе.

**Gate F:** в каждой из шести зон есть 1–3 подтверждённых полезных resource lines; нет drop/recipe dead ends в заявленной матрице; предыдущие drops/save/item IDs неизменны; gear/food/decor balance report PASS.

---

## 9. Этап G — TNT и детонация

### 9.1 Утверждённые значения и контракт реализации

| Решение | Утверждённое значение | Реализация / проверка |
|---|---|---|
| IDs | BlockId.TNT=98; BlockId.Bedrock=99; BlockId.SakuraScreen=100; BlockId.PrismDecor=101; GreenTea=334; SakuraPetal=335; PrismPollen=336 | Append-only; `Glass=86` unchanged; all new placed decor/TNT block definitions non-transparent unless TNT's existing render requirements need distinct opaque material; no new transparent render pass. |
| TNT recipe | Workbench 3×3 shaped: 5 Gunpowder (ID 320) крестом (центр + 4 стороны) и 4 Sand по углам → 1 TNT | Утверждённая раскладка; тестировать ровно эту форму и количество, без рецептурных альтернатив. |
| Ignition | ПКМ по поставленному TNT, когда выбран Torch или ResinTorch; факел не расходуется | Нет нового igniter item/system; однозначное input action. |
| Fuse | Ровно 3.0 s | Утверждено; fuse restored from save remains bounded and must not detonate synchronously on load. |
| Radius | Ровно 5 world blocks; spherical distance/falloff | Геометрический радиус 5 для определения затронутой области; damage/falloff и water attenuation — отдельные deterministic rules. |
| Protected | `Bedrock` = BlockId 99 на нижнем слое `y=0`; Bedrock не mineable, не drops, и общий `isBlastProtected()` исключает его из blast edits | Явный тест y=0, blast immunity, mining/drop denial и save/load; Glass 86 не затрагивать. |
| Player damage | Raw damage `12 × max(0, 1 − dist / 5)`, через существующий `PlayerController.applyDamage()` и armor mitigation | Утверждено. Проверить dist=0 при 20 HP без брони не убивает игрока, center/edge/outside falloff, armor mitigation, health clamp/HUD; мобов пока нет. |
| Water | Вода не отменяет взрыв; геометрический радиус остаётся 5; вода не разрушается и не получает дыр; water resistance attenuates block destruction; `source='dynamite'` вызывает splash/ripple/foam | Переиспользовать `WaterImpactSystem`/`WaterDynamics`/`WaterSurface`; проверить сохранность water IDs/mesh и стабильный возврат поверхности. |
| Visual/audio | Ограниченный blast particle pool ≤256; короткий procedural WebAudio blast; water effect bounded | Не менять Sakura petals pool (≤192). Нет unbounded allocations; audio autoplay denial безопасно обрабатывается; повторный stress не растит ресурсы. |
| Drops | Не создавать block drops ни для одного блока, разрушенного взрывом | Утверждено: ноль per-block pickups; Bedrock также не ломается и не дропается. |
| Save | Bounded optional `activeTnt` entries `[x,y,z,remainingMs]`; restore только если координата всё ещё содержит TNT; восстановить остаток, не detonating immediately | Утверждено. SaveData v2/legacy code migration, malformed/oversized list rejection and expiration semantics covered by tests. |

### 9.2 Интеграция и безопасность мира

1. Размещение/инициация TNT используют обычный world edit path и editLog. Ignited state/fuse хранится отдельно sparse по координате; fuse обновляется по bounded simulation tick, не через новый per-entity mesh.
2. При истечении timer создать ровно одно `ExplosionEvent`. Mark event processed/remove fuse до применения block batches, чтобы повторный update не взрывал второй раз.
3. Сначала вычислить deterministic affected voxel set в сферическом радиусе 5; исключить Air/Water/Bedrock/`isBlastProtected()`; не удалять blocks вне radius и не менять защищённые save/world state. Взрыв не спавнит никаких block drops (ноль pickups).
4. Пакетно ставить edits в `World` с ограничением работы на кадр/чанк; пересобрать mesh/local light через существующий async path. Соседние chunk boundaries, water mesh, flora, station state и save editLog синхронизировать.
5. Повторный TNT chain reaction не реализовывать в этой фазе без отдельного OK. Задавать максимальное число одновременно armed/queued TNT, чтобы пользовательское сохранение не могло создать бесконечный burst.
6. При underwater blast фиксировать одну позицию поверхности, импульс `source='dynamite'`, ограниченный particle burst и radial water update. Не добавлять новый alpha-blended pass. После эффекта водный mesh/height/ripple возвращается к устойчивому состоянию.

### 9.3 TNT unit/integration gates

- Recipe: только утверждённая shaped recipe; корректные количества/consume/output, станция и отсутствие recipe spoof через tag ambiguity.
- Ignition: Torch/ResinTorch запускает один fuse; иные предметы не запускают; повторный клик не удваивает timer; HUD/world state меняются сразу и читаемо.
- Fuse: ровно 3.0 s; test clock deterministic; save/reload восстанавливает bounded remaining time и не detonates immediately; expired/invalid fuse sanitizes safely.
- Destruction: в открытом воздухе блоки внутри сферического радиуса удаляются один раз; за радиусом остаются; batch корректно проходит через границу двух/четырёх чанков; editLog/save reload сохраняет result.
- Bedrock/protection: нижний слой остаётся целым; `protectedFromExplosion` fixture остаётся; обычные блоки у границы радиуса разрушаются по documented rule; Bedrock нельзя замайнить/дропнуть случайно.
- Player: formula `12 × max(0, 1 − dist/5)`; `applyDamage()` and armor mitigation; verify 20 HP, no armor, center blast does not kill; center/edge/outside falloff and health clamp/HUD. No living mob entity system currently, so report that limitation explicitly.
- Water: водный TNT-trigger сохраняет Water IDs/mesh, ripple/splash появляется без NaN/flicker/holes; impact повторно не увеличивает pool/геометрию; screenshot показывает ясный водный эффект.
- Particles/audio: фиксированный cap, повторить ≥100 spawn/detonate/dispose cycles; live resource counts возвращаются к baseline; muted/denied AudioContext не выбрасывает ошибку.
- Perf: worst-case radius5 detonation в dense forest/water/cave: измерить worst frame, batch queue drain, debris/particles bounds и влияние на fillChunk/frame targets. Никакой unbounded per-block audio/particles.

**Gate G:** TNT tests PASS, Bedrock/protected immunity доказана, save behavior валиден, water interaction стабилен, particle/audio cleanup подтверждён.

---

## 10. QA layout и visual acceptance

Все Phase 5.4.6 outputs находятся только под `docs/qa/phase-5-4-6/`, структура примерно такая:

```text
docs/qa/phase-5-4-6/
  README.md
  scene-coordinates-seed-1.json
  fillchunk-baseline-0.0.0.5-7.json
  pass-profile-low-medium.json
  preset-costs-and-live-switching.json
  ssgi-low-diagnosis.json
  loading-progress.json
  resource-balance-and-recipe-matrix.json
  tnt-tests.json
  visual-acceptance.json
  screenshots/
    01-water-tnt-explosion.png
    02-items-and-biome-resources.png
    03-unified-ui-menu.png
    04-unified-ui-inventory-hud.png
    05-loading-live-chunk-biome-progress.png
```

### 10.1 Очистка устаревших изображений и видео

После приёмки новых 5.4.6 кадров выполнить allowlist-based cleanup только внутри `docs/qa/` и корневого `screenshots/`:

- Оставить без изменений только актуальный принятый каталог `docs/qa/phase-5-4-5/visual-acceptance-current-2026-12-07/` с его 11 принятыми PNG (`01-river-bank-channel.png`, `02-non-mountain-slope.png`, `03-mountain-stone-slope.png`, `04-asian-cutout-flora-tea-bush.png`, `05-asian-magnolia-sakura.png`, `05-rainbow-spectrum-time-0.png`, `05-rainbow-spectrum-time-8.png`, `06-rainbow-white-trunk-ground-flora.png`, `07-rainbow-pond-two-cell-sand-banks.png`, `08-smooth-asian-transition.png`, `09-smooth-rainbow-transition.png`). JSON отчёт оставить.
- Оставить только новые принятые PNG под `docs/qa/phase-5-4-6/screenshots/` согласно allowlist итогового `visual-acceptance.json`.
- Удалить остальные исторические/непринятые image/video files в пределах этих двух корней (включая Phase 5.2/5.3/5.4/5.4.5 attempts и прежний `screenshots/`), сверив полный dry-run manifest до удаления. Исторические README/JSON и прочие текстовые доказательства не удалять.
- Добавить в `.gitignore` только точечные patterns для временных capture/encode/manifest files; не игнорировать QA evidence directories или конечные screenshots. Сохранить до/после инвентарь и hashes/allowlist в QA README; `git diff --check` и allowlist assertion обязательны.

Capture constraints:

- **Seed 1**, уникальные XZ camera locations для каждой gameplay screenshot; зафиксировать координаты в JSON. Не перегенерировать один кадр поверх другого.
- Все обычные игровые screenshots: menu/loading/lock overlay скрыты, consistent HUD visible, no pointer cursor/tooltips obscuring subject unless UI screen is the subject. Loading screenshot — единственное ожидаемое исключение: виден сам loading screen, но не главное меню и не post-load start screen.
- Водный explosion capture показывает настоящий TNT+surface impact, а не заранее нарисованный effect. Item screenshot показывает реальную inventory/resource state и читаемые pixel icons. Loading screenshot показывает действительные counters/biome cells. UI capture включает каждую screen/state из Gate D.
- Записывать `capture source`, game version/commit, viewport, seed, player/camera coordinates, settings/chain и browser errors; все картинки уникальны по hash и не являются mockups.
- Повторить visual audit на Low и High там, где качество/плотность различаются; пользователь проводит final visual sign-off перед closure.

---

## 11. Release, documentation и итоговая сдача (closeout policy superseded by user's 2026-12-07 authorization)

1. После закрытия всех **code-verifiable hard gates** синхронизировать release version `0.0.0.6` в `package.json`, оба root metadata version fields `package-lock.json`, `index.html`, `src/game/Menu.ts` и текущих release/QA docs; historical baseline/capture-version fields остаются неизменными и явно помечаются как provenance.
2. Обязательные regression/tests: `npm run build`, `npm run smoke`, `npm run test:phase546`, `npm run test:phase545`, `npm run test:save-code`, `npm run test:recipe-book`, `npm run test:loading-sand`, `npm run test:terrain-equivalence`, UI token/layout audit, `git diff --check`, media/hash audit. Любые build advisories описать, не маскировать.
3. Target-GPU profiles, human visual review and audible-audio acceptance are separate user/device gates. Harness/checklist, thresholds, missing runs and limits must be linked in QA; SwiftShader/headless evidence never substitutes for physical hardware, user visual acceptance or audible playback. These pending user/device gates do not block the code-only closeout/push when no code hard gate remains open, per the user's later authorization.
4. Финальный `docs/qa/phase-5-4-6/README.md` указывает code PASS/FAIL, media/hash counts, screenshot paths, release version/source commit, raw smoke report, target-GPU thresholds, and remaining user/device gates.
5. If and only if no code hard gate remains open: run final build and smoke after the version bump, `git diff --check`, commit and push to `origin/main`, then confirm commit hash, clean status and remote state. If audible audio is still unconfirmed, ask one concise line but do not hold an otherwise eligible push. After push write `docs/PLAN-5-4-7.md` (research/planning A–F only); do not implement 5.4.7 code until the user says “ОК”. Any failing code gate blocks bump/push and must be reported with its evidence.

---

## 12. Criteria: code-release closeout vs. full user/device acceptance

### Code-release closeout (required before push)

- Every biome/resource row has 1–3 resource lines with source, drop rate/count and use; all 16 generic-log→Planks recipes are enumerated/tested; old drop chances and new item/block save round-trip pass.
- TNT recipe/ignition/fuse/radius, destruction, Bedrock protection, water response, player damage via `applyDamage`, bounded effects/fuses, no-drop rule and 100-detonation/100-audio-denial evidence are documented and pass code tests.
- Stage D token migration audit has no unconverted screen source; all 16 gallery records are self-reviewed, with device/user sign-off distinctly reported.
- `npm run build`, `npm run smoke`, named regressions, UI audits, `git diff --check` and ≥54-media/hash audit pass; version `0.0.0.6` is synchronized; release QA README is complete; commit/push to `origin/main` is confirmed.

### Remaining physical-device/user acceptance (may remain OPEN after code push)

- GTX 1050 Low ≥30 FPS and RX 9070 XT High ≥60 / Ultra ≥80 FPS in forest/water/cave; report mean frame time, p95 and 1% low. Harness: `scripts/target-gpu-profile.mjs`; checklist: `docs/qa/phase-5-4-6/TARGET-GPU-CHECKLIST.md`.
- Final user visual acceptance on target devices and audible-audio confirmation. Never label sandbox/SwiftShader agent review as either.

**Current release-authorization update:** the user explicitly authorized the Phase 5.4.6 commit + push once the requested content/F/G/D artifacts and final regression/media checks pass. Target-hardware performance, human visual/device sign-off, and audible-audio confirmation remain distinct OPEN user gates to be run locally after push; headless/SwiftShader evidence satisfies none of them. After the push, prepare `docs/PLAN-5-4-7.md` for approval only; do not implement Phase 5.4.7 code until the user explicitly says “ОК”.**