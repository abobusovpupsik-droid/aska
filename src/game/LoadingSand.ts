import type { LoadingColumnState, LoadingMapColumn, LoadingProgressSnapshot } from './loadingProgress';
import { UI_LOADING_COLORS } from './uiTheme';

type GrainKind = 'worker' | 'staged' | 'applied';

interface SandGrain {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  source: string;
  kind: GrainKind;
}

interface Lane {
  column: LoadingMapColumn;
  index: number;
  x: number;
  left: number;
  right: number;
}

const GRAIN_SIZE = 5;
const APPLIED_GRAINS_PER_COLUMN = 96;
const MAX_ACTIVE_GRAINS = 1_000;
const MAX_SETTLED_GRAINS = 5_000;
const DRAW_INTERVAL_MS = 1000 / 30;
const TERMINAL_PHASES = new Set(['ready', 'background', 'error']);

function hashText(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function makeRandom(seed: number): () => number {
  let state = seed >>> 0 || 0x6d2b79f5;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function keyOf(column: Pick<LoadingMapColumn, 'cx' | 'cz'>): string {
  return `${column.cx},${column.cz}`;
}

function stateCounts(columns: readonly LoadingMapColumn[]): Record<LoadingColumnState, number> {
  const counts: Record<LoadingColumnState, number> = {
    pending: 0, generating: 0, 'mesh-ready': 0, applied: 0, failed: 0,
  };
  for (const column of columns) counts[column.state]++;
  return counts;
}

/**
 * Pixel-grain loading visual. Only `applied` columns become permanent sand;
 * worker and mesh-ready states animate above a separate staging line. The
 * instance owns one short-lived 30 Hz canvas loop and must be disposed when
 * the loading DOM is removed.
 */
export class LoadingSandAnimation {
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D | null;
  private readonly resizeObserver: ResizeObserver | null;
  private readonly reducedMotion: MediaQueryList | null;
  private readonly columns = new Map<string, LoadingMapColumn>();
  private readonly states = new Map<string, LoadingColumnState>();
  private readonly lastEmitterAt = new Map<string, number>();
  private readonly settled = new Map<number, string>();
  private readonly active: SandGrain[] = [];
  private readonly heightByColumn: number[] = [];
  private snapshot: LoadingProgressSnapshot | null = null;
  private lanes: Lane[] = [];
  private cssWidth = 1;
  private cssHeight = 1;
  private pixelRatio = 1;
  private gridWidth = 1;
  private gridHeight = 1;
  private gridLeft = 0;
  private gridTop = 0;
  private tankLeft = 0;
  private tankTop = 0;
  private tankWidth = 1;
  private tankHeight = 1;
  private rafId = 0;
  private lastFrameAt = 0;
  private lastDrawAt = 0;
  private visibilityHandler: (() => void) | null = null;
  private motionHandler: (() => void) | null = null;
  private disposed = false;
  private viewVisible = true;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d', { alpha: false });
    this.reducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    this.resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => this.resize())
      : null;
    this.resizeObserver?.observe(canvas);
    this.visibilityHandler = () => {
      this.viewVisible = document.visibilityState !== 'hidden';
      if (this.viewVisible) this.startLoop();
      else this.stopLoop();
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
    this.motionHandler = () => {
      this.draw(performance.now());
      if (this.reducedMotion?.matches) this.stopLoop();
      else this.startLoop();
    };
    this.reducedMotion?.addEventListener?.('change', this.motionHandler);
    this.resize();
    this.canvas.dataset.sandDisposed = 'false';
    this.canvas.dataset.sandRunning = 'false';
    this.draw(performance.now());
    this.startLoop();
  }

  update(snapshot: LoadingProgressSnapshot): void {
    if (this.disposed) return;
    const now = performance.now();
    const initial = this.snapshot === null;
    this.snapshot = snapshot;
    this.canvas.dataset.sandPercent = String(snapshot.percent);
    this.canvas.dataset.sandPlanned = String(snapshot.planned);
    this.canvas.dataset.sandApplied = String(snapshot.applied);
    this.canvas.dataset.sandGenerating = String(snapshot.inflight);
    this.canvas.dataset.sandMeshReady = String(snapshot.workerCompleted);
    this.canvas.dataset.sandSettledColumns = String(snapshot.columns.filter((column) => column.state === 'applied').length);
    this.canvas.dataset.sandPhase = snapshot.phase;

    const ordered = [...snapshot.columns].sort((a, b) => a.cz - b.cz || a.cx - b.cx);
    let lifecycleChanged = initial;
    this.columns.clear();
    this.lanes = ordered.map((column, index) => {
      const key = keyOf(column);
      this.columns.set(key, column);
      const laneWidth = this.gridWidth / Math.max(1, ordered.length);
      const left = Math.floor(index * laneWidth);
      const right = Math.max(left + 1, Math.floor((index + 1) * laneWidth));
      return { column, index, left, right, x: Math.floor((left + right - 1) / 2) };
    });

    for (const column of ordered) {
      const key = keyOf(column);
      const previous = this.states.get(key);
      if (previous !== column.state) lifecycleChanged = true;
      if (initial) {
        if (column.state === 'applied') this.seedAppliedColumn(column);
      } else if (column.state === 'applied' && previous !== 'applied') {
        if (this.reducedMotion?.matches) {
          this.removeStagedColumn(key);
          this.seedAppliedColumn(column);
        } else this.spawnAppliedColumn(column, now);
      } else if (column.state === 'pending' || column.state === 'failed') {
        this.removeStagedColumn(key);
      }
      this.states.set(key, column.state);
    }
    for (const key of this.states.keys()) {
      if (!this.columns.has(key)) {
        this.states.delete(key);
        this.lastEmitterAt.delete(key);
      }
    }

    const counts = stateCounts(ordered);
    this.canvas.dataset.sandColumns = JSON.stringify(ordered.map(({ cx, cz, biome, biomeLabel, color, state }) => ({ cx, cz, biome, biomeLabel, color, state })));
    this.canvas.dataset.sandStateCounts = JSON.stringify(counts);
    const summary = `Начальные колонки: ${counts.pending} в очереди, ${counts.generating} в worker, ${counts['mesh-ready']} mesh готовы, ${counts.applied} применено, ${counts.failed} ошибок. Постоянный песчаный слой показывает только применённые колонки.`;
    this.canvas.setAttribute('aria-label', summary);
    if (TERMINAL_PHASES.has(snapshot.phase)) this.canvas.dataset.sandRunning = 'false';
    else this.emitWorkerGrains(now); // the current worker/mesh-ready snapshot owns this visible flow
    if (lifecycleChanged || this.reducedMotion?.matches || !this.rafId || now - this.lastDrawAt >= DRAW_INTERVAL_MS) {
      this.draw(now);
      this.lastDrawAt = now;
    }
    if (!TERMINAL_PHASES.has(snapshot.phase)) this.startLoop();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.resizeObserver?.disconnect();
    if (this.visibilityHandler) document.removeEventListener('visibilitychange', this.visibilityHandler);
    if (this.motionHandler) this.reducedMotion?.removeEventListener?.('change', this.motionHandler);
    this.visibilityHandler = null;
    this.motionHandler = null;
    this.active.length = 0;
    this.settled.clear();
    this.states.clear();
    this.columns.clear();
    this.lanes = [];
    this.canvas.dataset.sandRunning = 'false';
    this.canvas.dataset.sandDisposed = 'true';
    if (this.context) this.context.clearRect(0, 0, this.cssWidth, this.cssHeight);
  }

  private resize(): void {
    if (this.disposed) return;
    const rect = this.canvas.getBoundingClientRect();
    this.cssWidth = Math.max(1, Math.floor(rect.width || 520));
    this.cssHeight = Math.max(1, Math.floor(rect.height || 390));
    this.pixelRatio = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
    const width = Math.round(this.cssWidth * this.pixelRatio);
    const height = Math.round(this.cssHeight * this.pixelRatio);
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    if (!this.context) return;
    this.context.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);

    this.tankLeft = 16;
    this.tankTop = 18;
    this.tankWidth = Math.max(1, this.cssWidth - 32);
    this.tankHeight = Math.max(1, this.cssHeight - 36);
    this.gridLeft = this.tankLeft + 10;
    this.gridTop = this.tankTop + 42;
    this.gridWidth = Math.max(1, Math.floor((this.tankWidth - 20) / GRAIN_SIZE));
    this.gridHeight = Math.max(1, Math.floor((this.tankHeight - 58) / GRAIN_SIZE));
    this.heightByColumn.length = this.gridWidth;
    this.heightByColumn.fill(0);
    this.settled.clear();
    this.active.length = 0;
    if (this.snapshot) {
      for (const column of this.snapshot.columns) {
        if (column.state === 'applied') this.seedAppliedColumn(column);
      }
    }
    this.draw(performance.now());
  }

  private startLoop(): void {
    if (this.disposed || this.rafId || !this.viewVisible || this.reducedMotion?.matches
        || !this.context || (this.snapshot && TERMINAL_PHASES.has(this.snapshot.phase))) return;
    this.canvas.dataset.sandRunning = 'true';
    this.rafId = requestAnimationFrame((time) => this.frame(time));
  }

  private stopLoop(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    if (!this.disposed) this.canvas.dataset.sandRunning = 'false';
  }

  private frame(time: number): void {
    this.rafId = 0;
    if (this.disposed || !this.viewVisible || (this.snapshot && TERMINAL_PHASES.has(this.snapshot.phase))) {
      this.stopLoop();
      return;
    }
    const dt = this.lastFrameAt ? Math.min(50, Math.max(0, time - this.lastFrameAt)) : DRAW_INTERVAL_MS;
    this.lastFrameAt = time;
    this.emitWorkerGrains(time);
    if (time - this.lastDrawAt >= DRAW_INTERVAL_MS) {
      this.step(dt, time);
      this.draw(time);
      this.lastDrawAt = time;
    }
    this.startLoop();
  }

  private spawnAppliedColumn(column: LoadingMapColumn, now: number): void {
    if (!this.gridWidth || !this.gridHeight) return;
    const key = keyOf(column);
    const lane = this.laneFor(key);
    if (!lane) return;
    const staged = this.active.filter((grain) => grain.source === key && grain.kind === 'staged');
    for (const grain of staged) {
      grain.kind = 'applied';
      grain.vy = 0.5;
    }
    const random = makeRandom(hashText(key) ^ Math.floor(now));
    const span = Math.max(2, lane.right - lane.left);
    const available = Math.max(0, MAX_ACTIVE_GRAINS - this.active.length);
    const count = Math.min(Math.max(0, APPLIED_GRAINS_PER_COLUMN - staged.length), available);
    for (let i = 0; i < count; i++) {
      const x = lane.left + Math.floor(random() * span);
      this.active.push({
        x,
        y: -1 - Math.floor(random() * 7),
        vx: (random() - 0.5) * 0.18,
        vy: 0,
        color: column.color,
        source: key,
        kind: 'applied',
      });
    }
  }

  private seedAppliedColumn(column: LoadingMapColumn): void {
    if (!this.gridWidth || !this.gridHeight) return;
    const lane = this.laneFor(keyOf(column));
    if (!lane) return;
    const random = makeRandom(hashText(keyOf(column)) ^ 0xa51a);
    const span = Math.max(2, lane.right - lane.left);
    for (let i = 0; i < APPLIED_GRAINS_PER_COLUMN; i++) {
      const start = lane.left + Math.floor(random() * span);
      const x = this.lowestNearbyColumn(start);
      const height = this.heightByColumn[x] ?? 0;
      const y = this.gridHeight - 1 - height;
      if (y < 0) break;
      this.settled.set(this.cellKey(x, y), column.color);
      this.heightByColumn[x] = height + 1;
      if (this.settled.size >= MAX_SETTLED_GRAINS) break;
    }
  }

  private lowestNearbyColumn(start: number): number {
    let best = Math.max(0, Math.min(this.gridWidth - 1, start));
    const end = Math.min(this.gridWidth - 1, best + 2);
    const first = Math.max(0, best - 2);
    for (let x = first; x <= end; x++) {
      if ((this.heightByColumn[x] ?? 0) < (this.heightByColumn[best] ?? 0)) best = x;
    }
    return best;
  }

  private emitWorkerGrains(time: number): void {
    if (!this.snapshot || this.active.length >= MAX_ACTIVE_GRAINS) return;
    for (const column of this.snapshot.columns) {
      if (column.state !== 'generating' && column.state !== 'mesh-ready') continue;
      const key = keyOf(column);
      const last = this.lastEmitterAt.get(key) ?? -Infinity;
      const firstVisibleBurst = !Number.isFinite(last);
      const interval = column.state === 'mesh-ready' ? 125 : 240;
      if (!firstVisibleBurst && time - last < interval) continue;
      this.lastEmitterAt.set(key, time);
      const lane = this.laneFor(key);
      if (!lane) continue;
      const random = makeRandom(hashText(key) ^ Math.floor(time / interval));
      const stagedCount = this.active.reduce((count, grain) => count + (grain.source === key && grain.kind === 'staged' ? 1 : 0), 0);
      const stageRoom = Math.max(0, 24 - stagedCount);
      const amount = Math.min(stageRoom, firstVisibleBurst ? 12 : column.state === 'mesh-ready' ? 3 : 2);
      const stagingY = Math.max(2, Math.floor(this.gridHeight * 0.64));
      for (let i = 0; i < amount && this.active.length < MAX_ACTIVE_GRAINS; i++) {
        this.active.push({
          x: lane.left + random() * Math.max(1, lane.right - lane.left),
          y: firstVisibleBurst ? Math.floor(random() * Math.max(1, stagingY * 0.48)) : 0,
          vx: (random() - 0.5) * 0.12,
          vy: 0,
          color: column.color,
          source: key,
          kind: 'worker',
        });
      }
    }
  }

  private step(dt: number, time: number): void {
    const counts = this.snapshot ? stateCounts(this.snapshot.columns) : null;
    const stagingY = Math.max(2, Math.floor(this.gridHeight * 0.64));
    const occupied = new Set<number>(this.settled.keys());
    for (const grain of this.active) {
      if (grain.y >= 0 && grain.y < this.gridHeight) occupied.add(this.cellKey(Math.round(grain.x), Math.floor(grain.y)));
    }

    this.active.sort((a, b) => b.y - a.y);
    for (let index = 0; index < this.active.length; index++) {
      const grain = this.active[index];
      let x = Math.max(0, Math.min(this.gridWidth - 1, Math.round(grain.x)));
      let y = Math.floor(grain.y);
      if (y >= 0 && y < this.gridHeight) occupied.delete(this.cellKey(x, y));
      if (grain.kind === 'staged') {
        occupied.add(this.cellKey(x, y));
        continue;
      }
      const scale = Math.min(3, Math.max(0.4, dt / DRAW_INTERVAL_MS));
      grain.vy = Math.min(5, grain.vy + 0.62 * scale);
      const moves = Math.max(1, Math.floor(grain.vy * scale));
      let removed = false;
      for (let move = 0; move < moves; move++) {
        x = Math.max(0, Math.min(this.gridWidth - 1, Math.round(grain.x)));
        y = Math.floor(grain.y);
        if (grain.kind === 'worker' && y >= stagingY) {
          if (this.stageGrain(grain, occupied, stagingY)) break;
          this.active.splice(index, 1);
          index--;
          removed = true;
          break;
        }
        const nextY = y + 1;
        if (nextY >= this.gridHeight) {
          if (grain.kind === 'applied') this.settleGrain(grain, x, this.gridHeight - 1, occupied);
          this.active.splice(index, 1);
          index--;
          removed = true;
          break;
        }
        if (!occupied.has(this.cellKey(x, nextY))) {
          grain.y = nextY;
          continue;
        }
        const direction = ((hashText(grain.source) ^ Math.floor(time) ^ index) & 1) ? 1 : -1;
        const sides = [direction, -direction];
        let shifted = false;
        for (const side of sides) {
          const nx = x + side;
          if (nx < 0 || nx >= this.gridWidth || occupied.has(this.cellKey(nx, nextY))) continue;
          grain.x = nx;
          grain.y = nextY;
          shifted = true;
          break;
        }
        if (shifted) continue;
        if (grain.kind === 'applied') this.settleGrain(grain, x, y, occupied);
        this.active.splice(index, 1);
        index--;
        removed = true;
        break;
      }
      if (!removed && grain.y >= 0 && grain.y < this.gridHeight) {
        occupied.add(this.cellKey(Math.round(grain.x), Math.floor(grain.y)));
      }
    }
    if (counts && counts.applied === 0 && this.settled.size > 0) this.settled.clear();
    if (this.settled.size > MAX_SETTLED_GRAINS) {
      const excess = this.settled.size - MAX_SETTLED_GRAINS;
      let removed = 0;
      for (const key of this.settled.keys()) {
        this.settled.delete(key);
        if (++removed >= excess) break;
      }
    }
  }

  private stageGrain(grain: SandGrain, occupied: Set<number>, stagingY: number): boolean {
    const lane = this.laneFor(grain.source);
    if (!lane) return false;
    const width = Math.max(1, lane.right - lane.left);
    const start = hashText(grain.source) % width;
    for (let row = stagingY - 1; row >= Math.max(0, stagingY - 5); row--) {
      for (let offset = 0; offset < width; offset++) {
        const x = lane.left + ((start + offset) % width);
        const key = this.cellKey(x, row);
        if (occupied.has(key)) continue;
        grain.x = x;
        grain.y = row;
        grain.vy = 0;
        grain.kind = 'staged';
        occupied.add(key);
        return true;
      }
    }
    return false;
  }

  private removeStagedColumn(key: string): void {
    for (let index = this.active.length - 1; index >= 0; index--) {
      if (this.active[index].source === key && this.active[index].kind === 'staged') this.active.splice(index, 1);
    }
  }

  private settleGrain(grain: SandGrain, x: number, y: number, occupied: Set<number>): void {
    const cx = Math.max(0, Math.min(this.gridWidth - 1, x));
    const cy = Math.max(0, Math.min(this.gridHeight - 1, y));
    const key = this.cellKey(cx, cy);
    if (this.settled.has(key)) return;
    this.settled.set(key, grain.color);
    occupied.add(key);
    this.heightByColumn[cx] = Math.max(this.heightByColumn[cx] ?? 0, this.gridHeight - cy);
  }

  private draw(time: number): void {
    const context = this.context;
    if (!context) return;
    const ctx = context;
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
    ctx.fillStyle = UI_LOADING_COLORS.canvas;
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    const left = this.tankLeft, top = this.tankTop, width = this.tankWidth, height = this.tankHeight;
    ctx.fillStyle = UI_LOADING_COLORS.panel;
    ctx.fillRect(left, top, width, height);
    ctx.fillStyle = UI_LOADING_COLORS.panelEdge;
    ctx.fillRect(left, top, width, 2);
    ctx.fillRect(left, top, 2, height);
    ctx.fillRect(left + width - 2, top, 2, height);
    ctx.fillRect(left, top + height - 2, width, 2);

    const counts = this.snapshot ? stateCounts(this.snapshot.columns) : null;
    ctx.fillStyle = UI_LOADING_COLORS.text;
    ctx.font = '10px monospace';
    ctx.textBaseline = 'top';
    const label = counts
      ? `АПPLIED ${counts.applied}/${this.snapshot?.planned ?? 0}  ·  WORKER ${counts.generating}  ·  MESH ${counts['mesh-ready']}`
      : 'ОЖИДАНИЕ РЕАЛЬНЫХ КОЛОНОК';
    ctx.fillText(label, left + 9, top + 8, Math.max(40, width - 18));

    const x0 = this.gridLeft, y0 = this.gridTop, cell = GRAIN_SIZE;
    const bandY = y0 + Math.floor(this.gridHeight * 0.64) * cell;
    ctx.fillStyle = UI_LOADING_COLORS.staging;
    ctx.fillRect(x0, bandY, this.gridWidth * cell, 2);
    ctx.fillStyle = UI_LOADING_COLORS.muted;
    ctx.fillRect(x0, bandY - 2, this.gridWidth * cell, 1);

    for (const lane of this.lanes) {
      const column = lane.column;
      const x = x0 + lane.x * cell;
      if (column.state === 'generating') {
        ctx.fillStyle = column.color;
        ctx.fillRect(x, y0 - 12, 3, 3);
      } else if (column.state === 'mesh-ready') {
        ctx.fillStyle = UI_LOADING_COLORS.accent;
        ctx.fillRect(x - 1, y0 - 13, 5, 1);
        ctx.fillRect(x - 1, y0 - 13, 1, 5);
        ctx.fillRect(x + 3, y0 - 13, 1, 5);
        ctx.fillRect(x - 1, y0 - 9, 5, 1);
      } else if (column.state === 'applied') {
        ctx.fillStyle = column.color;
        ctx.fillRect(x, y0 - 11, 3, 3);
        ctx.fillStyle = UI_LOADING_COLORS.applied;
        ctx.fillRect(x + 3, y0 - 12, 1, 1);
      } else if (column.state === 'failed') {
        ctx.fillStyle = UI_LOADING_COLORS.failed;
        ctx.fillRect(x - 1, y0 - 12, 5, 2);
        ctx.fillRect(x + 1, y0 - 14, 2, 6);
      } else {
        ctx.fillStyle = UI_LOADING_COLORS.pending;
        ctx.fillRect(x, y0 - 11, 3, 3);
      }
    }

    let flowGrains = 0;
    const motionStep = Math.floor(time / 100);
    for (const lane of this.lanes) {
      const column = lane.column;
      if (column.state !== 'generating' && column.state !== 'mesh-ready') continue;
      const laneHeight = Math.max(2, Math.min(this.gridHeight - 1, Math.floor(this.gridHeight * 0.64)));
      const streamHeight = column.state === 'mesh-ready' ? Math.min(laneHeight, 14) : laneHeight;
      const grains = column.state === 'mesh-ready' ? 6 : 8;
      const verticalSpacing = Math.max(1, Math.floor(streamHeight / grains));
      const seedOffset = hashText(keyOf(column)) % verticalSpacing;
      const streamLeft = Math.max(lane.left, lane.x - 1);
      const streamWidth = Math.max(1, Math.min(lane.right, lane.x + 2) - streamLeft);
      for (let index = 0; index < grains; index++) {
        const row = (seedOffset + index * verticalSpacing + motionStep * 2) % streamHeight;
        const columnOffset = index % streamWidth;
        const px = x0 + (streamLeft + columnOffset) * cell;
        const topForStream = bandY - streamHeight * cell;
        const py = topForStream + row * cell;
        ctx.fillStyle = column.color;
        ctx.fillRect(px, py, cell - 1, cell - 1);
        ctx.fillStyle = UI_LOADING_COLORS.shimmer;
        ctx.fillRect(px, py, Math.max(1, cell - 3), 1);
        flowGrains++;
      }
    }

    for (const [key, color] of this.settled) {
      const x = key % this.gridWidth;
      const y = Math.floor(key / this.gridWidth);
      const px = x0 + x * cell, py = y0 + y * cell;
      ctx.fillStyle = color;
      ctx.fillRect(px, py, cell - 1, cell - 1);
      ctx.fillStyle = UI_LOADING_COLORS.stream;
      ctx.fillRect(px, py, Math.max(1, cell - 3), 1);
      ctx.fillStyle = UI_LOADING_COLORS.shadow;
      ctx.fillRect(px + cell - 2, py + 1, 1, cell - 2);
    }

    for (const grain of this.active) {
      const x = x0 + Math.round(grain.x) * cell;
      const y = y0 + Math.floor(grain.y) * cell;
      if (y < y0 - cell || y > bandY + cell) continue;
      ctx.globalAlpha = grain.kind === 'worker' ? 0.8 : 1;
      ctx.fillStyle = grain.color;
      ctx.fillRect(x, y, cell - 1, cell - 1);
      ctx.fillStyle = UI_LOADING_COLORS.appliedShimmer;
      ctx.fillRect(x, y, Math.max(1, cell - 3), 1);
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = UI_LOADING_COLORS.muted;
    ctx.font = '9px monospace';
    ctx.fillText('ПОЛКА = WORKER / MESH  ·  НИЖНИЙ СЛОЙ = APPLIED', left + 9, top + height - 16, width - 18);
    this.canvas.dataset.sandFlowGrains = String(flowGrains);
    this.canvas.dataset.sandParticles = String(this.active.length + flowGrains);
    this.canvas.dataset.sandSettledGrains = String(this.settled.size);
    this.canvas.dataset.sandFrame = String((Number(this.canvas.dataset.sandFrame) || 0) + 1);
  }

  private laneFor(key: string): Lane | undefined {
    return this.lanes.find((lane) => keyOf(lane.column) === key);
  }

  private cellKey(x: number, y: number): number {
    return y * this.gridWidth + x;
  }
}
