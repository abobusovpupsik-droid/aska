export type LoadingColumnState = 'pending' | 'generating' | 'mesh-ready' | 'applied' | 'failed';
export type LoadingPhase = 'reading' | 'generating' | 'applying' | 'warmup' | 'ready' | 'background' | 'error';

export const MIN_MESH_READY_VISIBLE_MS = 120;

/** A worker-completed column is held until its status has actually been visible for 120 ms. */
export function isMeshReadyDwellComplete(visibleSince: number | undefined, now: number): boolean {
  return visibleSince !== undefined && now - visibleSince >= MIN_MESH_READY_VISIBLE_MS;
}

export interface LoadingMapColumn {
  cx: number;
  cz: number;
  biome: 'temperate' | 'taiga' | 'desert' | 'savanna' | 'asian' | 'rainbow' | 'stone' | 'snow' | 'sand' | 'water';
  biomeLabel: string;
  color: string;
  state: LoadingColumnState;
}

/** Live, immutable snapshot; percentages are estimates until the final warm-up completes. */
export interface LoadingProgressSnapshot {
  percent: number;
  phase: LoadingPhase;
  phaseLabel: string;
  planned: number;
  pending: number;
  inflight: number;
  workerCompleted: number;
  applied: number;
  failed: number;
  retries: number;
  safePlanned: number;
  safeApplied: number;
  warmupFrames: number;
  warmupRequired: number;
  fullReady: boolean;
  safeReady: boolean;
  columns: LoadingMapColumn[];
  tip?: string;
}

export interface WorldWarmupResult {
  status: 'ready' | 'partial' | 'blocked';
  elapsedMs: number;
  progress: LoadingProgressSnapshot;
  reason?: string;
}

/** Work estimate stays below 100 until the caller confirms full target + warm-up completion. */
export function estimateLoadingPercent(input: {
  planned: number;
  pending: number;
  inflight: number;
  workerCompleted: number;
  applied: number;
  fullReady: boolean;
  warmupFrames: number;
  warmupRequired: number;
  completionConfirmed?: boolean;
}): number {
  if (input.completionConfirmed) return 100;
  if (input.planned <= 0) return 0;
  if (input.fullReady) {
    const fraction = input.warmupRequired > 0 ? Math.min(1, input.warmupFrames / input.warmupRequired) : 1;
    return Math.min(99, 95 + Math.floor(fraction * 5));
  }
  const weighted = input.applied + input.workerCompleted * 0.78 + input.inflight * 0.24;
  return Math.min(99, Math.floor((weighted / input.planned) * 95));
}

export const LOADING_TIPS: readonly string[] = [
  'Подсказка: WASD — ходьба; мышь — обзор.',
  'Подсказка: Space — прыжок, Ctrl — бег, F — полёт.',
  'Подсказка: E открывает инвентарь; H — краткая справка.',
  'Подсказка: ЛКМ добывает блок; ПКМ использует или ставит предмет.',
  'Подсказка: 1–9 или колесо мыши выбирают слот хотбара.',
  'Подсказка: Esc открывает паузу; из неё можно сохранить мир.',
];
