# Фаза 5.2 — QA evidence

Новые проверенные визуальные доказательства только этой фазы. Старые скриншоты и тестовые видео удалены согласно процедуре начала фазы.

## AO (подшаг 1)

- `01-ao-sealed-room.png` — закрытая каменная полость; AO validation PASS (верхняя грань 0.580, нижняя 0.360).

## Руды (подшаг 2)

- `02-ore-texture-atlas.png` — отдельные 32×32 atlas painter tiles, nearest-neighbor увеличенные для проверки материалов. Порядок слева направо, сверху вниз: coal, copper, tin, iron, gold, niter, sulfur, redstone, lapis, diamond, emerald. Источник — сами `PAINTERS` из `src/world/tileArt.ts`.
- `03-ore-drops.png` — in-game QA harness capture: вручную установленный каменный ore-layer fixture и четыре pickup entities. Это проверка визуального появления блоков/дропов, не скриншот естественной пещеры; естественные генерационные координаты проверены unit-тестом. Визуальные различия палитр лучше видны на atlas sheet выше.

## Воспроизводимость

- `node --import tsx scripts/ore-test.mjs` — 516 assertions: definitions, depth bounds, byte limit, painter output, 2–6 connected blocks, deterministic world witnesses, chunk seam, and tier-gated drops.
- `node --import tsx scripts/ore-atlas-preview.mjs` — пересобрать визуальный atlas QA.
- `node scripts/qa-ores.mjs` — in-game визуальная проверка ore/drop entities (headless Chromium + SwiftShader).
