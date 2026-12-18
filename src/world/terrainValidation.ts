import { TerrainGenerator, SEED } from './TerrainGenerator';
import { CHUNK_SIZE } from '../utils/constants';

/**
 * Проверка детерминизма генерации: один seed → идентичный массив вокселей.
 * Две независимые "сессии" (два экземпляра генератора) обязаны совпасть.
 */

function buildArray(gen: TerrainGenerator, cx: number, cy: number, cz: number): Uint16Array {
  const out = new Uint16Array(CHUNK_SIZE * CHUNK_SIZE * CHUNK_SIZE);
  return gen.fillChunk(cx, cy, cz, out);
}

function arraysEqual(a: Uint16Array, b: Uint16Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function runTerrainTests(): boolean {
  const genA = new TerrainGenerator(SEED);
  const genB = new TerrainGenerator(SEED);

  // Одинаковые чанки из двух экземпляров генератора
  const coords: Array<[number, number, number]> = [
    [0, 0, 0],
    [3, 0, -2],
    [-5, 0, 4],
  ];

  let allMatch = true;
  for (const [cx, cy, cz] of coords) {
    const a = buildArray(genA, cx, cy, cz);
    const b = buildArray(genB, cx, cy, cz);
    const eq = arraysEqual(a, b);
    console.log(
      `[TERRAIN TEST] chunk(${cx},${cy},${cz}): ${eq ? 'PASS' : 'FAIL'} (${a.byteLength} bytes)`,
    );
    if (!eq) allMatch = false;
  }

  // Разный seed → разные данные
  const genC = new TerrainGenerator(SEED + 1);
  const a = buildArray(genA, 0, 0, 0);
  const c = buildArray(genC, 0, 0, 0);
  const diff = !arraysEqual(a, c);
  console.log(`[TERRAIN TEST] distinct seeds differ: ${diff ? 'PASS' : 'FAIL'}`);
  if (!diff) allMatch = false;

  console.log(`[TERRAIN TEST] OVERALL: ${allMatch ? 'PASS' : 'FAIL'}`);
  return allMatch;
}
