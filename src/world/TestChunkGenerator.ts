import { CHUNK_SIZE, CHUNK_HEIGHT } from '../utils/constants';
import { Chunk } from './Chunk';
import { BlockId } from './BlockRegistry';

/**
 * Тестовый генератор террейна для Шага 1.
 * Детерминированный, без шума: холм + дерево + песчаная «лужа» + каменный столб.
 * Цель — проверить мешинг со всех сторон: верх, бока, низ, стыки, выступы.
 *
 * В Фазе 3 заменится на процедурный шум (Simplex) + биомы + пещеры в воркерах.
 */
export function generateTestChunk(): Chunk {
  const chunk = new Chunk(0, 0, 0);

  // Холмистый рельеф: высота зависит от x/z (синусы — без внешних зависимостей)
  for (let x = 0; x < CHUNK_SIZE; x++) {
    for (let z = 0; z < CHUNK_SIZE; z++) {
      const hill =
        Math.round(
          8 +
            Math.sin(x * 0.25) * 3 +
            Math.cos(z * 0.3) * 3 +
            Math.sin((x + z) * 0.12) * 2,
        );
      const height = Math.max(4, Math.min(CHUNK_HEIGHT - 8, hill));

      for (let y = 0; y <= height; y++) {
        let id: number = BlockId.Stone;
        if (y === height) id = BlockId.Grass;
        else if (y >= height - 2) id = BlockId.Dirt;
        chunk.setBlock(x, y, z, id);
      }
    }
  }

  // Песчаная площадка в углу (проверка другого цвета/материала)
  for (let x = 24; x < 30; x++) {
    for (let z = 24; z < 30; z++) {
      const top = topY(chunk, x, z);
      for (let y = Math.max(0, top - 1); y <= top; y++) {
        chunk.setBlock(x, y, z, BlockId.Sand);
      }
    }
  }

  // Дерево: ствол 4 блока + крона из листвы (проверка выступов и внутренних граней)
  const tx = 10;
  const tz = 10;
  const baseY = topY(chunk, tx, tz) + 1;
  for (let y = 0; y < 4; y++) {
    chunk.setBlock(tx, baseY + y, tz, BlockId.Log);
  }
  const crownY = baseY + 4;
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) {
      for (let dy = 0; dy <= 1; dy++) {
        if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue; // скруглить углы
        const x = tx + dx;
        const z = tz + dz;
        const y = crownY + dy;
        if (chunk.getBlock(x, y, z) === BlockId.Air) {
          chunk.setBlock(x, y, z, BlockId.Leaves);
        }
      }
    }
  }
  chunk.setBlock(tx, crownY + 2, tz, BlockId.Leaves);

  // Каменный столб с досками наверху (проверка вертикальных граней и стыка материалов)
  const px = 20;
  const pz = 8;
  const pBase = topY(chunk, px, pz) + 1;
  for (let y = 0; y < 6; y++) {
    chunk.setBlock(px, pBase + y, pz, BlockId.Stone);
  }
  chunk.setBlock(px, pBase + 6, pz, BlockId.Planks);

  return chunk;
}

function topY(chunk: Chunk, x: number, z: number): number {
  for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
    if (chunk.getBlock(x, y, z) !== BlockId.Air) return y;
  }
  return 0;
}
