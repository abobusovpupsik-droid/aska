# Фаза 5.2 — QA evidence

## AO (предыдущий подшаг)

- `01-ao-sealed-room.png` — закрытая каменная полость; AO validation PASS (верхняя грань 0.580, нижняя 0.360).

## Руды (предыдущий подшаг)

- `02-ore-texture-atlas.png` — 11 atlas painter tiles.
- `03-ore-drops.png` — исторический in-game кадр с ручным ore fixture и pickup entities. Это не доказательство естественной генерации.
- `04-natural-cave-ore.png` — **естественная пещера и природно сгенерированная красная руда в стене**. Проверены `TerrainGenerator.blockAt(136,16,-120) === BlockId.RedstoneOre`, соседняя cave-air клетка `(137,16,-120) === Air`, луч игрока попадает в этот блок; `world.editLog` для witness пуст. Никакие блоки в QA не устанавливались.

## Растения

- `05-resource-meadow.png` — естественный смешанный лесной участок; `FloraLayer` оставлен включённым. В соседнем 32×32 surface scan генератор дал: кусты/растения IDs 42:2, 43:2, 45:6, 46:4, 47:1, 49:7, 51:2; witness diversity gate — PASS.
- `06-berry-ready-empty.png` — крупный план fixture-пары на природной почве: спелый синий ягодный кластер (явно различимые пиксельные ягоды) рядом с пустым кустом, где осталась только зелень. Для диагностики текстур скрыта только декоративная InstancedMesh-группа; ресурсные воксельные блоки/мешинг — игровые. `scripts/berry-art-test.mjs` проверяет 0 ягодных пикселей у empty и ≥40 у каждой ripe-текстуры.
- `07-reed-water.png` — естественно сгенерированный тростник у воды; witness `(136,21,-254)`, воксельный блок и соседняя вода проверены. Декоративная InstancedMesh-группа скрыта только для читаемости кадра.

## Регрессии (предыдущая сводка; актуальный повторный прогон — ниже)

- `npm run build` — PASS (`tsc` + Vite production build). Остаётся ожидаемое предупреждение JS-чанка >500 kB; code splitting и динамические импорты workers/тяжёлых модулей — release tech debt, не менялись.
- `node scripts/block-state-test.mjs` — 178 PASS; 49 зарегистрированных BlockId ≤ `0x7f`, codec/validator и invalid bit-7 cases.
- `node scripts/plants-test.mjs` — 3215 PASS; 595 естественных resource plants проверены на высоту/опору, 3 reeds на adjacency к воде, детерминизм чанков, crossed-quad mesh, дропы, harvest helper, cooldown/regrowth и SaveCode round-trip.
- `node scripts/ore-test.mjs` — 516 PASS.
- `npx tsx --tsconfig tsconfig.json scripts/inv-test.ts` — 51 PASS, 0 FAIL (confirmed in the current run).
- `node scripts/items-test.mjs` — PASS: 500/500 pickup, стабильная геометрическая память, drop physics/collision, overflow и mining/tool regressions.
- `npm run smoke` — PASS; world/terrain/mesher/AO/light self-tests PASS, 0 page/WebGL errors. Лог отметил несколько кадров с очередью генерации, но общий smoke завершился PASS.
- `node scripts/esc-test.mjs` — 8/8 PASS (один ожидаемый browser `NotAllowedError` при программном pointer-lock без user gesture).
- `node scripts/audit-ui.mjs` — 25 layout checks, 0 problems; HUD typography/layout OK.
- `node scripts/fsr3-test.mjs` — 4 PASS / 6 FAIL, **ожидаемый исторический результат**: FSR 3.1 отключён в рантайме по прежнему решению; в самом скрипте прямо указано, что он может падать и это не регресс. Сборку/настройки апскейлера в этом подшаге не меняли.

## Подшаг: предметы, инструменты, броня, еда, здоровье, мушкет (завершён)

Текущая сводка контрольного прогона:

- `npx tsc --noEmit` и production build — PASS; предупреждение о JS-чанке >500 kB оставлено как известный техдолг, вне scope.
- `npx tsx scripts/items-phase-test.ts` — 63 PASS.
- `npx tsx scripts/block-state-test.mjs` — 178 PASS; 49 BlockIds ≤ `0x7f`.
- `npx tsx scripts/plants-test.mjs` — 3215 PASS; `npx tsx scripts/ore-test.mjs` — 516 PASS.
- `npx tsx --tsconfig tsconfig.json scripts/inv-test.ts` — 51 PASS, 0 FAIL. Этот вариант запуска обошёл прежнюю ошибку Node loader, поэтому инвентарный тест теперь подтверждён.
- `npm run smoke` — PASS; `node scripts/esc-test.mjs` — 8/8 PASS; `node scripts/audit-ui.mjs` — 25 layout checks, 0 проблем.
- `node scripts/qa-items-phase.mjs` — gameplay assertions PASS, 500 pickup + 500 craft циклов, renderer geometries `95→95`, browser errors 0. Визуальный повтор `SKIP_STRESS=1 node scripts/qa-items-phase.mjs` также PASS.
- Gameplay assertions: броня defense 15 снижает 10 урона до 4 и изнашивается; raw food лечит 1, cooked food — 6; меч наносит урон и теряет durability; мушкет расходует пулю и блокирует повторный выстрел 2 секунды, дробь не подходит; HUD корректно показывает 12/20 и 60%.
- Скриншоты текущего подшага: `08-new-items-inventory.png`, `09-tool-tiers-hotbar.png`, `10-iron-armor-equipped.png`, `11-health-hud.png`.
- FSR 3.1 не менялся и не перепроверялся в этом подшаге; исторические 4 PASS / 6 FAIL не переинтерпретированы.

## Подшаг 5.2.2 — crafting, верстак, печь (завершён)

- Unit: `crafting-test.ts` **35 PASS**, `workbench-test.ts` **24 PASS**, `furnace-test.ts` **28 PASS**.
- Browser QA: Workbench `BlockId=54`, Furnace `BlockId=55`; 2×2 и 3×3 crafting, pickaxe preview/result, атомарный расход и возврат сетки/cursor, shift-craft максимум **12** досок. Furnace input `31`, progress `0.4` и burn time `6` пережили закрытие UI и выгрузку чанка; результат — `282×1`, pickup ровно одного слитка.
- Стресс: **500** open/close cycles, **1,000** opens, geometries `17→17`, browser/page errors **0**. Подробный протокол — [`../../QA-PHASE5-2.md`](../../QA-PHASE5-2.md).
- Финальные проверки: `tsc --noEmit` PASS, production build PASS (только известный >500 kB warning), smoke PASS; `esc-test.mjs` **8/8 PASS**, UI audit **25 menu + 22 station assertions, 0 issues**; BlockState **184 PASS**, 51 IDs ≤ `0x7f`.
- Скриншоты подшага: `12-crafting-2x2-inventory.png`, `13-workbench-3x3-pickaxe-preview.png`, `14-placed-workbench-world.png`, `15-furnace-smelting-progress.png`, `16-furnace-output.png`. Все пять PNG проверены и открываются.

## Воспроизводимость растений

- `node scripts/qa-plants.mjs` — три игровые QA-кадра; браузерная проверка ПКМ: пустой куст не перехватывает use; ripe shrub даёт ягоду, становится empty, записывает sparse cooldown и возвращается в ready через обычный `World.setBlockWorld`/remesh path. Дополнительно протестированы ЛКМ-добыча и ожидаемый дроп для всех 11 resource plant IDs (`42–52`): все блоки сняты, по 1 ожидаемому предмету; browser errors: none.
- `node scripts/qa-natural-cave.mjs` — естественный cave-ore witness с проверкой terrain и raycast до захвата.
