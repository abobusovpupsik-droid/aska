/**
 * ПРОФИЛИРОВЩИК КАДРА (Б-6, тотальный контроль качества).
 *
 * Зачем: до этого мы спорили «что дорого» на глаз. Правильный разговор —
 * в миллисекундах против бюджета кадра:
 *   30 fps → 33.3 мс   60 fps → 16.7 мс   90 fps → 11.1 мс
 *
 * КАК ИЗМЕРЯЕМ. Идеальный путь — GPU-таймеры (`EXT_disjoint_timer_query_webgl2`),
 * но расширение доступно не везде и требует аккуратной работы с очередью
 * запросов, поэтому делаем два уровня:
 *
 *   1) **CPU-время вокруг вызова прохода** (всегда работает). Это НЕ время
 *      GPU-исполнения, но для нас оно полезно: оно показывает стоимость
 *      подготовки draw-вызовов и того, что синхронно ждёт GPU (glReadPixels,
 *      обновление текстур). Важно понимать разницу и не врать в отчёте.
 *   2) **GPU-таймеры**, если расширение есть: `beginGpu`/`endGpu` вокруг
 *      прохода, а результат приходит асинхронно через несколько кадров.
 *
 * Плюс счётчики Three: draw calls, треугольники, число переключений программы.
 * Порог тревоги: если проход съедает >30% бюджета — это кандидат на отсечение
 * на низком пресете.
 */

export interface PassTiming {
  name: string;
  /** CPU-время вокруг вызова, мс (скользящее среднее) */
  cpu: number;
  /** GPU-время, мс, если доступен таймер (NaN — недоступно) */
  gpu: number;
  /** Сколько раз вызвано за последнее окно */
  calls: number;
}

export interface FrameStats {
  /** Время кадра, мс (медиана и 1% low по реальным интервалам) */
  frameMs: number;
  frameLow1Ms: number;
  fps: number;
  /** Бюджет, мс (33.3 / 16.7 — зависит от цели) */
  budgetMs: number;
  /** Проходы, отсортированы по убыванию стоимости */
  passes: PassTiming[];
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  /** Оценка памяти под буферы кадра, МБ */
  frameBufferMB: number;
}

interface Recorder {
  name: string;
  totalCpu: number;
  calls: number;
  totalGpu: number;
}

export class FrameProfiler {
  private records = new Map<string, Recorder>();
  private stack: Array<{ name: string; t0: number }> = [];
  private frameStamps: number[] = [];
  private lastStamp = 0;
  /** GPU-таймеры, если браузер их отдаёт */
  private gl: WebGL2RenderingContext | null = null;
  private timerExt: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  private pendingQueries: Array<{ name: string; query: WebGLQuery }> = [];

  attach(renderer: { getContext: () => WebGLRenderingContext | WebGL2RenderingContext }): void {
    const ctx = renderer.getContext();
    if (ctx instanceof WebGL2RenderingContext) {
      this.gl = ctx;
      const ext = ctx.getExtension('EXT_disjoint_timer_query_webgl2') as
        | { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }
        | null;
      this.timerExt = ext;
    }
  }

  /** Есть ли аппаратные GPU-таймеры */
  get hasGpuTimers(): boolean {
    return !!(this.gl && this.timerExt);
  }

  /** Отметить начало кадра (реальные интервалы, не dt симуляции) */
  frameStart(): void {
    const now = performance.now();
    if (this.lastStamp > 0) {
      this.frameStamps.push(now - this.lastStamp);
      if (this.frameStamps.length > 180) this.frameStamps.shift();
    }
    this.lastStamp = now;
  }

  /** Начало прохода */
  begin(name: string): void {
    this.stack.push({ name, t0: performance.now() });
    if (this.gl && this.timerExt) {
      const q = this.gl.createQuery();
      if (q) {
        this.gl.beginQuery(this.timerExt.TIME_ELAPSED_EXT, q);
        this.pendingQueries.push({ name, query: q });
      }
    }
  }

  /** Конец прохода */
  end(name: string): void {
    const now = performance.now();
    const idx = this.stack.map((s) => s.name).lastIndexOf(name);
    if (idx < 0) return;
    const entry = this.stack[idx];
    this.stack.splice(idx, 1);
    const dt = now - entry.t0;
    const rec = this.records.get(name) ?? { name, totalCpu: 0, calls: 0, totalGpu: 0 };
    rec.totalCpu += dt;
    rec.calls++;
    this.records.set(name, rec);
    if (this.gl && this.timerExt && this.pendingQueries.length > 0) {
      const last = this.pendingQueries[this.pendingQueries.length - 1];
      if (last.name === name) this.gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
    }
  }

  /** Удобная обёртка */
  measure<T>(name: string, fn: () => T): T {
    this.begin(name);
    try {
      return fn();
    } finally {
      this.end(name);
    }
  }

  /** Забрать асинхронные GPU-результаты (раз в кадр) */
  private pollGpu(): void {
    if (!this.gl || !this.timerExt) return;
    const keep: Array<{ name: string; query: WebGLQuery }> = [];
    for (const p of this.pendingQueries) {
      const available = this.gl.getQueryParameter(p.query, this.gl.QUERY_RESULT_AVAILABLE) as boolean;
      if (available) {
        const ns = this.gl.getQueryParameter(p.query, this.gl.QUERY_RESULT) as number;
        const rec = this.records.get(p.name);
        if (rec) rec.totalGpu += ns / 1e6;
        this.gl.deleteQuery(p.query);
      } else {
        keep.push(p);
      }
    }
    this.pendingQueries = keep.slice(-32);
  }

  /** Снимок статистики; окно сбрасывается, чтобы замер был по свежим кадрам */
  snapshot(info: {
    render: { calls: number; triangles: number };
    memory: { geometries: number; textures: number };
    programs?: Array<unknown> | null;
  }, budgetMs = 33.3): FrameStats {
    this.pollGpu();
    const stamps = [...this.frameStamps].sort((a, b) => a - b);
    const median = stamps.length ? stamps[Math.floor(stamps.length / 2)] : 0;
    const worst = stamps.slice(-Math.max(1, Math.floor(stamps.length * 0.01)));
    const low1 = worst.length ? worst.reduce((a, b) => a + b, 0) / worst.length : 0;

    const passes: PassTiming[] = [];
    let frameBufferMB = 0;
    for (const rec of this.records.values()) {
      if (rec.calls === 0) continue;
      passes.push({
        name: rec.name,
        cpu: rec.totalCpu / rec.calls,
        gpu: rec.totalGpu / rec.calls || NaN,
        calls: rec.calls,
      });
      frameBufferMB += rec.totalCpu / rec.calls;
    }
    passes.sort((a, b) => b.cpu - a.cpu);

    const out: FrameStats = {
      frameMs: median,
      frameLow1Ms: low1,
      fps: median > 0 ? 1000 / median : 0,
      budgetMs,
      passes,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
      frameBufferMB,
    };
    // Сброс окна: следующий снимок снова по 100+ свежим кадрам
    this.records.clear();
    return out;
  }
}

/** Человекочитаемая таблица для консоли и отчёта */
export function formatStats(s: FrameStats): string {
  const head =
    `FPS ${s.fps.toFixed(1)} (${s.frameMs.toFixed(1)} мс, 1% low ` +
    `${s.frameLow1Ms.toFixed(1)} мс) · бюджет ${s.budgetMs} мс · ` +
    `draw ${s.drawCalls} · tri ${s.triangles.toLocaleString('ru-RU')} · ` +
    `geo ${s.geometries} · tex ${s.textures} · programs ${s.programs}`;
  const rows = s.passes.map((p) => {
    const share = ((p.cpu / s.budgetMs) * 100).toFixed(0);
    const bar = '█'.repeat(Math.max(0, Math.min(20, Math.round((p.cpu / s.budgetMs) * 40))));
    const gpu = Number.isFinite(p.gpu) ? `${p.gpu.toFixed(2)} мс GPU` : 'GPU н/д';
    return `  ${p.name.padEnd(22)} ${p.cpu.toFixed(2)} мс CPU (${gpu}) ${share}% ${bar}`;
  });
  return [head, ...rows].join('\n');
}
