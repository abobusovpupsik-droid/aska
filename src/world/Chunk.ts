import { CHUNK_SIZE, CHUNK_HEIGHT } from '../utils/constants';
import { BlockId } from './BlockRegistry';
import { normalizeBlockState } from './BlockState';

/**
 * Класс Chunk (Фаза 2, утверждено):
 *
 * - Хранение вокселей: один плоский Uint16Array размером 32×32×32 = 65536 байт.
 *   Каждый элемент — 15-битный ID блока + 1 state bit (0 = воздух). Никаких объектов на воксель,
 *   никаких аллокаций в горячем цикле.
 * - Индексация: index = x + SIZE * z + SIZE*SIZE * y  (x — самый быстрый индекс,
 *   удобно для построчного мешинга).
 * - Чанк знает только свои координаты (cx, cy, cz) и локальные данные.
 *   Доступ к соседям — через World (для корректного face culling на границах).
 * - Меш (BufferGeometry) НЕ хранится здесь — его строит Mesher и отдаёт в World.
 *   Это разделение позволит позже перенести генерацию в Web Worker.
 */
export class Chunk {
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;

  /** Плоское хранилище вокселей: [x + SIZE*z + SIZE*SIZE*y] */
  readonly voxels: Uint16Array;
  /**
   * КАРТЫ СВЕТА (0..15) — та же индексация, что у вокселей.
   *
   * Зачем хранить: после правки блока свет надо пересчитать ЛОКАЛЬНО вокруг
   * изменения. Раньше свет жил только в паддинг-объёме воркера, и единственным
   * способом его обновить был полный flood-fill по колонне — это и был фриз
   * на полкадра при каждом ударе кирки.
   */
  readonly sky: Uint8Array;
  readonly blockLight: Uint8Array;
  /**
   * Есть ли в срезе ненулевой блочный свет. Флаг нужен локальному пересчёту:
   * без него он сканирует 6 чанков вокруг правки (до 192 KiB light data) на
   * каждое ломание блока, чтобы понять «а есть ли вообще источник рядом». Замер: 5.9 мс —
   * больше, чем весь остальной пересчёт света.
   */
  hasBlockLight = false;

  constructor(cx: number, cy: number, cz: number) {
    this.cx = cx;
    this.cy = cy;
    this.cz = cz;
    this.voxels = new Uint16Array(CHUNK_SIZE * CHUNK_SIZE * CHUNK_HEIGHT);
    this.sky = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * CHUNK_HEIGHT);
    this.blockLight = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * CHUNK_HEIGHT);
  }

  /** Мировая позиция левого нижнего угла чанка (в блоках) */
  get originX(): number {
    return this.cx * CHUNK_SIZE;
  }
  get originY(): number {
    return this.cy * CHUNK_HEIGHT;
  }
  get originZ(): number {
    return this.cz * CHUNK_SIZE;
  }

  static index(x: number, y: number, z: number): number {
    return x + CHUNK_SIZE * z + CHUNK_SIZE * CHUNK_SIZE * y;
  }

  static inBounds(x: number, y: number, z: number): boolean {
    return (
      x >= 0 && x < CHUNK_SIZE &&
      y >= 0 && y < CHUNK_HEIGHT &&
      z >= 0 && z < CHUNK_SIZE
    );
  }

  /** Локальный доступ к raw BlockState. Вне границ — воздух. Consumers must call blockIdOf(). */
  getBlock(x: number, y: number, z: number): number {
    if (!Chunk.inBounds(x, y, z)) return BlockId.Air;
    return normalizeBlockState(this.voxels[Chunk.index(x, y, z)]);
  }

  setBlock(x: number, y: number, z: number, id: number): void {
    if (!Chunk.inBounds(x, y, z)) return;
    this.voxels[Chunk.index(x, y, z)] = normalizeBlockState(id);
  }

  /** Ключ для Map в World: "cx,cy,cz" */
  get key(): string {
    return `${this.cx},${this.cy},${this.cz}`;
  }
}
