/**
 * Глобальные константы мира.
 * Утверждено в Фазе 1 (GAME_DESIGN.md §9):
 * - Чанк 32×32×32, высота мира 128 (= 4 чанка по Y)
 * - Строго Naive meshing (без Greedy в MVP)
 * - Полёт включён по умолчанию
 */
export const CHUNK_SIZE = 32;
export const CHUNK_HEIGHT = 32; // высота одного чанка
export const WORLD_HEIGHT = 128; // 4 чанка по Y
export const CHUNKS_VERTICAL = WORLD_HEIGHT / CHUNK_HEIGHT; // 4
/** Какие cy генерируем: рельеф max ~50 блоков → хватает cy=0 и cy=1 (y 0..63) */
export const GENERATED_CY = [0, 1] as const;

/** Стриминг (Шаг 3) */
export const RENDER_RADIUS = 4; // радиус в чанках (по кольцам)
export const SEED = 1337; // фиксированный seed — детерминизм для smoke-тестов
