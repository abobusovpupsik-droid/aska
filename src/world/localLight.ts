import { isOpaque, isLeaves, blockLightValue } from './BlockRegistry';
import { blockIdOf } from './BlockState';
import { CHUNK_SIZE, CHUNK_HEIGHT } from '../utils/constants';

/**
 * ЛОКАЛЬНЫЙ ПЕРЕСЧЁТ СВЕТА ВОКРУГ ПРАВКИ (Б-7).
 *
 * ЗАЧЕМ. Раньше каждая правка блока вызывала полный flood-fill по колонне
 * 34×34×66 (~76 тыс. ячеек, два BFS) синхронно в главном потоке — это и был
 * «стоп на долю секунды» при ударе кирки.
 *
 * КАК. Схема «снятие + заливка», как в воксельных движках:
 *   1. от правки идём по убывающему свету и гасим всё, что от неё питалось;
 *   2. заново считаем вертикальные столбцы 3×3 вокруг правки — у неба прямой
 *      свет не убывает с высотой, поэтому его нельзя получить одним BFS;
 *   3. заливаем свет BFS от границы погашенной области.
 * Всё ограничено кубом 31³ вокруг правки: свет уровня 15 дальше 15 блоков не
 * доходит, значит за его пределами измениться ничего не может.
 *
 * ИСТОРИЯ ЗАМЕРОВ (живая игра, LOW, 640×360) — почему файл выглядит именно так:
 *   строковые ключи + массивы объектов + запись всего куба — 350 мс;
 *   плоские буферы, запись только изменённого — 16.6 мс;
 *   куб 31³ вместо «31×31 на всю высоту» — 10.4 мс;
 *   «снятие/заливка» вместо полного пересчёта неба — 12.1 мс;
 *   кеш чанков — 11.6 мс (load 5.3 + sky 4.6).
 * ВЫВОД: промежуточная копия куба стоила дороже самого алгоритма. Поэтому
 * читаем и пишем НАПРЯМУЮ в чанки через кеш из ≤9 записей: ни одной лишней
 * копии, ни строковых ключей, ни объектов в горячем цикле.
 *
 * Класс создаётся один раз на мир: очереди выделены в конструкторе и
 * переиспользуются, чтобы правка не порождала мусор для GC.
 */

export const RELIGHT_RADIUS = 15;

interface LightChunk {
  readonly voxels: Uint16Array;
  readonly sky: Uint8Array;
  readonly blockLight: Uint8Array;
  readonly hasBlockLight?: boolean;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
}

export interface LocalLightHost {
  getChunk(cx: number, cy: number, cz: number): LightChunk | null | undefined;
}

export interface RelightTiming {
  sky: number;
  block: number;
}

const MAX_CELLS = 512 * 1024;
const WORLD_TOP = CHUNK_HEIGHT * 2 - 1;

/** Упаковка координат в одно число: без строк и объектов в горячем цикле */
const PACK = (x: number, y: number, z: number): number =>
  ((x + 512) << 20) | ((z + 512) << 10) | y;

const DIR = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;

export class LocalRelight {
  private readonly queue = new Int32Array(MAX_CELLS);
  private readonly visited = new Set<number>();

  /** Кеш чанков вокруг правки */
  private readonly cacheCx: number[] = [];
  private readonly cacheCz: number[] = [];
  private readonly cacheC0: Array<LightChunk | null> = [];
  private readonly cacheC1: Array<LightChunk | null> = [];

  private x0 = 0;
  private x1 = 0;
  private y0 = 0;
  private y1 = 0;
  private z0 = 0;
  private z1 = 0;

  readonly timing: RelightTiming = { sky: 0, block: 0 };
  /** Сколько ячеек света изменено последней правкой (метрика) */
  lastChanged = 0;

  constructor(private readonly host: LocalLightHost) {}

  apply(
    wx: number,
    wy: number,
    wz: number,
    wasLightSource: boolean,
  ): { sky: number; block: number } {
    this.x0 = wx - RELIGHT_RADIUS;
    this.x1 = wx + RELIGHT_RADIUS;
    this.z0 = wz - RELIGHT_RADIUS;
    this.z1 = wz + RELIGHT_RADIUS;
    this.y0 = Math.max(0, wy - RELIGHT_RADIUS);
    this.y1 = Math.min(WORLD_TOP, wy + RELIGHT_RADIUS);
    this.loadChunks();
    this.memoCx = NaN; // сброс мемо: чанки могли смениться
    this.lastChanged = 0;

    let t = performance.now();
    this.relightSky(wx, wy, wz);
    const skyChanged = this.lastChanged;
    this.timing.sky = performance.now() - t;

    t = performance.now();
    this.lastChanged = 0;
    this.relightBlock(wx, wy, wz, wasLightSource);
    const blockChanged = this.lastChanged;
    this.timing.block = performance.now() - t;

    return { sky: skyChanged, block: blockChanged };
  }

  // ---------- доступ к чанкам ----------

  /**
   * Резолвим чанки один раз на правку. Ключ числовой, линейный поиск по ≤9
   * записям: строковые ключи в Map давали 10 мс на 1900 обращений — дороже
   * всего алгоритма света.
   */
  private loadChunks(): void {
    this.cacheCx.length = 0;
    this.cacheCz.length = 0;
    this.cacheC0.length = 0;
    this.cacheC1.length = 0;
    const cxA = Math.floor(this.x0 / CHUNK_SIZE);
    const cxB = Math.floor(this.x1 / CHUNK_SIZE);
    const czA = Math.floor(this.z0 / CHUNK_SIZE);
    const czB = Math.floor(this.z1 / CHUNK_SIZE);
    for (let cx = cxA; cx <= cxB; cx++) {
      for (let cz = czA; cz <= czB; cz++) {
        this.cacheCx.push(cx);
        this.cacheCz.push(cz);
        this.cacheC0.push(this.host.getChunk(cx, 0, cz) ?? null);
        this.cacheC1.push(this.host.getChunk(cx, 1, cz) ?? null);
      }
    }
  }

  /**
   * Чанк по мировым координатам. Линейный поиск по ≤9 записям с МЕМО на
   * последний чанк: BFS почти всегда ходит внутри одного чанка, а вызов этой
   * функции — самая частая операция пересчёта (замер: без мемо свет стоил
   * 1.9 мс, с мемо — доли миллисекунды).
   */
  private chunk(wx: number, wy: number, wz: number): LightChunk | null {
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    if (cx === this.memoCx && cz === this.memoCz) {
      return wy < CHUNK_HEIGHT ? this.memoC0 : this.memoC1;
    }
    const n = this.cacheCx.length;
    for (let k = 0; k < n; k++) {
      if (this.cacheCx[k] === cx && this.cacheCz[k] === cz) {
        this.memoCx = cx;
        this.memoCz = cz;
        this.memoC0 = this.cacheC0[k];
        this.memoC1 = this.cacheC1[k];
        return wy < CHUNK_HEIGHT ? this.memoC0 : this.memoC1;
      }
    }
    return null;
  }

  private memoCx = NaN;
  private memoCz = NaN;
  private memoC0: LightChunk | null = null;
  private memoC1: LightChunk | null = null;

  private at(c: LightChunk, wx: number, wy: number, wz: number): number {
    return (
      wx - c.originX + CHUNK_SIZE * (wz - c.originZ) + CHUNK_SIZE * CHUNK_SIZE * (wy - c.originY)
    );
  }

  private voxAt(wx: number, wy: number, wz: number): number {
    const c = this.chunk(wx, wy, wz);
    return c ? c.voxels[this.at(c, wx, wy, wz)] : 0;
  }

  private skyAt(wx: number, wy: number, wz: number): number {
    const c = this.chunk(wx, wy, wz);
    return c ? c.sky[this.at(c, wx, wy, wz)] : 0;
  }

  private skyPut(wx: number, wy: number, wz: number, v: number): void {
    const c = this.chunk(wx, wy, wz);
    if (!c) return;
    const i = this.at(c, wx, wy, wz);
    if (c.sky[i] === v) return;
    c.sky[i] = v;
    this.lastChanged++;
  }

  private blkAt(wx: number, wy: number, wz: number): number {
    const c = this.chunk(wx, wy, wz);
    return c ? c.blockLight[this.at(c, wx, wy, wz)] : 0;
  }

  private blkPut(wx: number, wy: number, wz: number, v: number): void {
    const c = this.chunk(wx, wy, wz);
    if (!c) return;
    const i = this.at(c, wx, wy, wz);
    if (c.blockLight[i] === v) return;
    c.blockLight[i] = v;
    this.lastChanged++;
  }

  private inBox(x: number, y: number, z: number): boolean {
    return x >= this.x0 && x <= this.x1 && y >= this.y0 && y <= this.y1 && z >= this.z0 && z <= this.z1;
  }

  // ---------- небесный свет ----------

  private relightSky(wx: number, wy: number, wz: number): void {
    const { queue, visited } = this;
    visited.clear();

    // 1) СНЯТИЕ: от правки по убывающему свету, гасим всё, что питалось от неё.
    let tail = 0;
    const killedStart = 0;
    queue[tail++] = PACK(wx, wy, wz);
    visited.add(PACK(wx, wy, wz));
    for (let head = 0; head < tail; head++) {
      const key = queue[head];
      const x = (key >>> 20) - 512;
      const z = ((key >>> 10) & 1023) - 512;
      const y = key & 1023;
      const level = this.skyAt(x, y, z);
      if (level > 0) this.skyPut(x, y, z, 0);
      if (level <= 1) continue;
      for (let d = 0; d < 6; d++) {
        const nx = x + DIR[d][0];
        const ny = y + DIR[d][1];
        const nz = z + DIR[d][2];
        if (!this.inBox(nx, ny, nz)) continue;
        const nk = PACK(nx, ny, nz);
        if (visited.has(nk)) continue;
        const nl = this.skyAt(nx, ny, nz);
        if (nl === 0 || nl >= level) continue;
        visited.add(nk);
        if (tail < MAX_CELLS) queue[tail++] = nk;
      }
    }
    const killedEnd = tail;

    // 2) ВЕРТИКАЛЬНЫЕ СТОЛБЦЫ 3×3. Начальный свет берём из реального неба над
    //    кубом (не «15 по умолчанию»: над правкой может быть навес).
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = wx + dx;
        const z = wz + dz;
        let light = 15;
        for (let y = WORLD_TOP; y > this.y1; y--) {
          const v = blockIdOf(this.voxAt(x, y, z));
          if (isLeaves(v)) light = Math.max(0, light - 6);
          else if (isOpaque(v)) light = 0;
        }
        for (let y = this.y1; y >= this.y0; y--) {
          const v = blockIdOf(this.voxAt(x, y, z));
          if (isLeaves(v)) {
            this.skyPut(x, y, z, light);
            light = Math.max(0, light - 6);
          } else if (isOpaque(v)) {
            this.skyPut(x, y, z, 0);
            light = 0;
          } else {
            this.skyPut(x, y, z, light);
          }
        }
      }
    }

    // 3) ЗАЛИВКА. Семена — ячейки, СОСЕДНИЕ с погашенной областью (у них свет
    //    уцелел), и сами пересчитанные столбцы. Погашенные ячейки сами по себе
    //    семенами не являются: их свет мы только что обнулили.
    let head = 0;
    tail = 0;
    for (let k = killedStart; k < killedEnd; k++) {
      const key = queue[k];
      const x = (key >>> 20) - 512;
      const z = ((key >>> 10) & 1023) - 512;
      const y = key & 1023;
      for (let d = 0; d < 6; d++) {
        const nx = x + DIR[d][0];
        const ny = y + DIR[d][1];
        const nz = z + DIR[d][2];
        if (!this.inBox(nx, ny, nz)) continue;
        if (this.skyAt(nx, ny, nz) > 1 && tail < MAX_CELLS) queue[tail++] = PACK(nx, ny, nz);
      }
    }
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let y = this.y0; y <= this.y1; y++) {
          const x = wx + dx;
          const z = wz + dz;
          if (this.skyAt(x, y, z) > 1 && tail < MAX_CELLS) queue[tail++] = PACK(x, y, z);
        }
      }
    }
    while (head < tail) {
      const key = queue[head++];
      const x = (key >>> 20) - 512;
      const z = ((key >>> 10) & 1023) - 512;
      const y = key & 1023;
      const cur = this.skyAt(x, y, z);
      if (cur <= 1) continue;
      const want = cur - 1;
      for (let d = 0; d < 6; d++) {
        const nx = x + DIR[d][0];
        const ny = y + DIR[d][1];
        const nz = z + DIR[d][2];
        if (!this.inBox(nx, ny, nz)) continue;
        if (isOpaque(blockIdOf(this.voxAt(nx, ny, nz)))) continue;
        if (this.skyAt(nx, ny, nz) >= want) continue;
        this.skyPut(nx, ny, nz, want);
        if (tail < MAX_CELLS) queue[tail++] = PACK(nx, ny, nz);
      }
    }
  }

  // ---------- блочный свет ----------

  private relightBlock(wx: number, wy: number, wz: number, wasLightSource: boolean): void {
    // Нет источников в области — блочный свет не меняется. В обычной игре
    // Glowrock редок, поэтому это самый частый (и самый дешёвый) исход.
    if (!wasLightSource && !this.hasBlockLightInBox()) return;

    const { queue, visited } = this;
    visited.clear();

    // 1) Снятие
    let tail = 0;
    queue[tail++] = PACK(wx, wy, wz);
    visited.add(PACK(wx, wy, wz));
    for (let head = 0; head < tail; head++) {
      const key = queue[head];
      const x = (key >>> 20) - 512;
      const z = ((key >>> 10) & 1023) - 512;
      const y = key & 1023;
      const level = this.blkAt(x, y, z);
      if (level > 0) this.blkPut(x, y, z, 0);
      if (level <= 1) continue;
      for (let d = 0; d < 6; d++) {
        const nx = x + DIR[d][0];
        const ny = y + DIR[d][1];
        const nz = z + DIR[d][2];
        if (!this.inBox(nx, ny, nz)) continue;
        const nk = PACK(nx, ny, nz);
        if (visited.has(nk)) continue;
        const nl = this.blkAt(nx, ny, nz);
        if (nl === 0 || nl >= level) continue;
        visited.add(nk);
        if (tail < MAX_CELLS) queue[tail++] = nk;
      }
    }
    const killedEnd = tail;

    // 2) Заливка от светящихся блоков и от уцелевшего света
    for (let y = this.y0; y <= this.y1; y++) {
      for (let z = this.z0; z <= this.z1; z++) {
        for (let x = this.x0; x <= this.x1; x++) {
          const emit = blockLightValue(blockIdOf(this.voxAt(x, y, z)));
          if (emit > 0) {
            this.blkPut(x, y, z, emit);
            if (tail < MAX_CELLS) queue[tail++] = PACK(x, y, z);
          }
        }
      }
    }
    let head = 0;
    while (head < tail) {
      const key = queue[head++];
      const x = (key >>> 20) - 512;
      const z = ((key >>> 10) & 1023) - 512;
      const y = key & 1023;
      const cur = this.blkAt(x, y, z);
      if (cur <= 1) continue;
      const want = cur - 1;
      for (let d = 0; d < 6; d++) {
        const nx = x + DIR[d][0];
        const ny = y + DIR[d][1];
        const nz = z + DIR[d][2];
        if (!this.inBox(nx, ny, nz)) continue;
        if (isOpaque(blockIdOf(this.voxAt(nx, ny, nz)))) continue;
        if (this.blkAt(nx, ny, nz) >= want) continue;
        this.blkPut(nx, ny, nz, want);
        if (tail < MAX_CELLS) queue[tail++] = PACK(nx, ny, nz);
      }
    }
    void killedEnd;
  }

  /**
   * Есть ли блочный свет в кубе правки — по флагу чанка, который
   * поддерживается при загрузке колонны и при постановке/снятии лампы.
   * Сканировать сами массивы (6 чанков × 32 KiB = 192 KiB на каждое ломание
   * блока) оказалось дороже всего остального пересчёта: 5.9 мс.
   */
  private hasBlockLightInBox(): boolean {
    for (let k = 0; k < this.cacheC0.length; k++) {
      const c0 = this.cacheC0[k];
      const c1 = this.cacheC1[k];
      if (c0?.hasBlockLight) return true;
      if (c1?.hasBlockLight) return true;
    }
    return false;
  }
}
