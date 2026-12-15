import { blockIdOf } from '../world/BlockState';
import { CHUNK_SIZE, RENDER_RADIUS } from '../utils/constants';
import { World } from '../world/World';
import type { GenerateResponse, WorkerEdit } from '../worker/terrain.worker';
import type { FloraLayer } from '../world/FloraLayer';

/**
 * ChunkManager — стриминг мира КОЛОННАМИ (Шаг 4).
 * Один job в воркере = колонна cy=0+cy=1 (y 0..63).
 * Кольца по дистанции, не больше MAX_INFLIGHT запросов, применение
 * готовых колонн по одной за кадр.
 */

const MAX_INFLIGHT = 4; // 16-поточный CPU; SwiftShader ест кадры, но воркерам нужно параллелиться
// Применяем несколько готовых колонн за кадр: кадры медленные (SwiftShader),
// а сама выгрузка — копеечная работа; иначе очередь radius=6 не дренится минутами.
const MAX_APPLY_PER_FRAME = 6;

interface PendingColumn {
  cx: number;
  cz: number;
  dist: number;
}

export class ChunkManager {
  private worker: Worker;
  private world: World;
  private seed: number;
  private radius: number;

  /**
   * НАПРАВЛЕНИЕ ДВИЖЕНИЯ И ВЗГЛЯДА (Б-7).
   * Раньше очередь грузилась по чистой дистанции, и при беге игрок упирался
   * в край загруженного мира: колонны ЗА СПИНОЙ имели тот же приоритет, что
   * и те, в которые он бежит. Теперь приоритет — дистанция минус бонус за
   * направление: впереди грузим раньше, сзади — позже.
   */
  private velocityX = 0;
  private velocityZ = 0;
  private lookX = 0;
  private lookZ = 0;
  private lastPlayerX = 0;
  private lastPlayerZ = 0;
  private hasLastPlayer = false;

  private pending: PendingColumn[] = [];
  private inflight = new Set<string>();
  private completed: GenerateResponse[] = [];
  private requested = new Set<string>();
  /** Подлесок. Необязателен: без него мир работает как раньше (голая земля). */
  flora: FloraLayer | null = null;
  /** Центр LOD флоры в чанках — обновляется вместе со стримингом */
  private lodCx = 0;
  private lodCz = 0;
  private lodDirty = false;

  constructor(world: World, seed: number, radius: number = RENDER_RADIUS) {
    this.world = world;
    this.seed = seed;
    // Мягкий кламп: пользовательский ?radius= может превышать дефолт (до 8)
    this.radius = Math.max(1, Math.min(8, Math.floor(radius)));
    this.worker = new Worker(
      new URL('../worker/terrain.worker.ts', import.meta.url),
      { type: 'module' },
    );
    this.worker.onmessage = (e: MessageEvent<GenerateResponse>) => {
      const res = e.data;
      if (res?.type !== 'column') return;
      this.inflight.delete(`${res.cx},${res.cz}`);
      this.completed.push(res);
    };
    this.worker.onerror = (e) => {
      console.error('[ChunkManager] worker error:', e.message);
    };
  }

  /**
   * Подключить хук пересборки подлеска после правок блока.
   * FloraLayer живёт здесь, поэтому World не может звать его напрямую.
   */
  /** Задать направление взгляда (единичный вектор в плоскости XZ) */
  setLookDirection(x: number, z: number): void {
    this.lookX = x;
    this.lookZ = z;
  }

  /**
   * Приоритет колонны: меньше — грузим раньше.
   *
   *   score = chebyshev − 2.2·(движение в сторону колонны)
   *                     − 1.2·(взгляд в сторону колонны)
   *
   * Стоя на месте остаётся чистая дистанция (прежнее поведение). Бегу вперёд —
   * колонны по курсу получают бонус до ~3.4, то есть прыгают вперёд сразу на
   * несколько колец: ровно это и убирает «бег по пустоте».
   */
  private priority(cx: number, cz: number, pcx: number, pcz: number): number {
    const dx = cx - pcx;
    const dz = cz - pcz;
    const cheb = Math.max(Math.abs(dx), Math.abs(dz));
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    const along = nx * this.velocityX + nz * this.velocityZ;
    const look = nx * this.lookX + nz * this.lookZ;
    return cheb - 2.2 * Math.max(0, along) - 1.2 * Math.max(0, look);
  }

  /** Отладочный доступ к приоритету (тесты стриминга) */
  priorityForTest(cx: number, cz: number, pcx: number, pcz: number): number {
    return this.priority(cx, cz, pcx, pcz);
  }

  attachFloraRebuild(world: World): void {
    world.floraRebuild = (cx, cz) => {
      if (!this.flora) return;
      this.flora.addChunk(cx, cz, this.lodCx, this.lodCz, (x, z) => {
        const g = world.groundHeightAtWorld(x, z);
        return { y: g, block: blockIdOf(world.getBlockWorld(x, g, z)) };
      });
    };
  }

  update(playerX: number, playerY: number, playerZ: number): void {
    const pcx = Math.floor(playerX / CHUNK_SIZE);
    const pcz = Math.floor(playerZ / CHUNK_SIZE);

    // Направление движения: разница позиций со сглаживанием (чтобы держать
    // курс между кадрами и не дёргаться от одного кадра дрожания).
    if (this.hasLastPlayer) {
      const dx = playerX - this.lastPlayerX;
      const dz = playerZ - this.lastPlayerZ;
      const len = Math.hypot(dx, dz);
      if (len > 1e-4) {
        const k = 0.25;
        this.velocityX = this.velocityX * (1 - k) + (dx / len) * k;
        this.velocityZ = this.velocityZ * (1 - k) + (dz / len) * k;
      }
    }
    this.lastPlayerX = playerX;
    this.lastPlayerZ = playerZ;
    this.hasLastPlayer = true;

    // Центр LOD флоры меняется только при переходе в соседний чанк —
    // пересборка всех InstancedMesh стоит миллисекунды, дёргать её каждый
    // кадр нельзя.
    if (pcx !== this.lodCx || pcz !== this.lodCz) {
      this.lodCx = pcx;
      this.lodCz = pcz;
      this.lodDirty = true;
    }

    // Отбрасываем дальние pending-запросы
    const before = this.pending.length;
    this.pending = this.pending.filter(
      (p) => Math.max(Math.abs(p.cx - pcx), Math.abs(p.cz - pcz)) <= this.radius,
    );
    if (this.pending.length !== before) {
      const keep = new Set<string>([
        ...this.pending.map((p) => `${p.cx},${p.cz}`),
        ...this.inflight,
        ...this.world.columnKeys(),
      ]);
      for (const key of this.requested) {
        if (!keep.has(key)) this.requested.delete(key);
      }
    }

    // 1) Выгрузка колонок за пределами радиуса
    for (const key of this.world.columnKeys()) {
      const [cx, cz] = key.split(',').map(Number);
      const dx = cx - pcx;
      const dz = cz - pcz;
      if (Math.max(Math.abs(dx), Math.abs(dz)) > this.radius) {
        this.world.removeColumn(cx, cz);
        this.flora?.removeChunk(cx, cz);
        this.requested.delete(key);
      }
    }

    // 2) Постановка недостающих колонн.
    //    Радиус «дышит»: вперёд по движению/взгляду на 1–2 чанка больше,
    //    назад на 1 меньше — та же стоимость, но игрок не видит край.
    const R = this.radius;
    for (let dx = -R - 1; dx <= R + 1; dx++) {
      for (let dz = -R - 1; dz <= R + 1; dz++) {
        const cheb = Math.max(Math.abs(dx), Math.abs(dz));
        if (cheb > R + 1) continue;
        const cx = pcx + dx;
        const cz = pcz + dz;
        const key = `${cx},${cz}`;
        if (this.world.hasColumn(cx, cz) || this.requested.has(key) || this.inflight.has(key)) {
          continue;
        }
        const score = this.priority(cx, cz, pcx, pcz);
        // Колонны за пределами радиуса держим только если они «впереди»:
        // это предзагрузка по курсу, а не расширение мира во все стороны.
        if (cheb > R && score > R - 0.5) continue;
        this.pending.push({ cx, cz, dist: score });
        this.requested.add(key);
      }
    }

    // Сортировка по приоритету (меньше — раньше)
    this.pending.sort((a, b) => a.dist - b.dist);

    // 3) Отправка в воркер до лимита inflight
    while (this.inflight.size < MAX_INFLIGHT && this.pending.length > 0) {
      const next = this.pending.shift()!;
      this.requestColumn(next);
    }

    // 4) Применение готовых колонн (по одной за кадр)
    let applied = 0;
    while (applied < MAX_APPLY_PER_FRAME && this.completed.length > 0) {
      const res = this.completed.shift()!;
      this.applyColumn(res);
      applied++;
    }
  }

  /**
   * Применить накопленный сдвиг LOD. Вызывается из update после стриминга:
   * пересборка InstancedMesh — не мгновенная, делаем её не чаще перехода
   * в новый чанк, а не каждый кадр.
   */
  flushLod(): void {
    if (!this.lodDirty || !this.flora) return;
    this.lodDirty = false;
    this.flora.setLodCenter(this.lodCx, this.lodCz);
  }

  /**
   * Сменить радиус прорисовки на лету (настройки графики).
   * Дальние колонны выгрузятся на следующем update(): он сравнивает
   * расстояние до игрока и сносит всё за пределами нового радиуса.
   */
  setRadius(r: number): void {
    this.radius = Math.max(1, Math.min(10, Math.floor(r)));
    // Список запрошенных надо почистить, иначе новые колонны не запросятся
    this.pending = this.pending.filter(
      (p) => Math.max(Math.abs(p.cx), Math.abs(p.cz)) <= this.radius * 2,
    );
  }

  /** Забыть поставленные в очередь запросы (после полной перезагрузки мира) */
  resetRequested(): void {
    this.pending = [];
    this.completed = [];
    this.requested.clear();
    // inflight не трогаем: ответы на летящие запросы придут и будут проигнорированы
  }

  get queueSize(): number {
    return this.pending.length + this.inflight.size;
  }

  private requestColumn(p: PendingColumn): void {
    const { cx, cz } = p;
    const key = `${cx},${cz}`;
    const edits: WorkerEdit[] = this.world.editsForBounds(
      cx * CHUNK_SIZE - 1, -10, cz * CHUNK_SIZE - 1,
      cx * CHUNK_SIZE + CHUNK_SIZE, 100, cz * CHUNK_SIZE + CHUNK_SIZE,
    );

    this.inflight.add(key);
    this.worker.postMessage({
      type: 'generate',
      cx,
      cz,
      seed: this.seed,
      edits,
    });
  }

  private applyColumn(res: GenerateResponse): void {
    // Подлесок ставится один раз на КОЛОНКУ (32×32 в плане), а не на каждый
    // вертикальный срез: трава растёт на поверхности, ей всё равно, сколько
    // чанков по высоте.
    this.flora?.addChunk(res.cx, res.cz, this.lodCx, this.lodCz);
    for (const chunk of res.chunks) {
      this.world.addGeneratedChunk(
        res.cx,
        chunk.cy,
        res.cz,
        chunk.voxels,
        chunk.skyLight,
        chunk.blockLight,
        chunk.hasBlockLight,
        chunk.empty
          ? null
          : {
              positions: chunk.positions,
              normals: chunk.normals,
              colors: chunk.colors,
              uvs: chunk.uvs,
              light: chunk.light,
              wind: chunk.wind,
              leafNormal: chunk.leafNormal,
              flutter: chunk.flutter,
              tintable: chunk.tintable,
              indices: chunk.indices,
            },
        chunk.fluid,
        chunk.empty ? null : chunk.leaves,
      );
    }
  }

  dispose(): void {
    this.worker.terminate();
    this.pending = [];
    this.inflight.clear();
    this.completed = [];
    this.requested.clear();
  }
}
