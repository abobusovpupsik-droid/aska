import * as THREE from 'three';

export interface PassTiming {
  name: string;
  /** CPU wall time around the call; this is not GPU execution time. */
  cpu: number;
  /** Average of valid asynchronous GPU queries, or null when unavailable. */
  gpu: number | null;
  /** CPU call count in this snapshot window. */
  calls: number;
  /** Count of valid, non-disjoint GPU query samples. */
  gpuSamples: number;
  /** Queries dropped because of nesting, disjoint state, queue pressure or GL errors. */
  gpuDropped: number;
}

export interface RenderTargetMemorySource {
  name: string;
  target: unknown;
}

export interface RenderTargetMemoryDetail {
  name: string;
  width: number | null;
  height: number | null;
  colorAttachments: number;
  samples: number;
  estimatedBytes: number | null;
  status: 'estimated' | 'unknown-format' | 'not-a-render-target';
}

export interface FrameStats {
  /** Median real frame interval in milliseconds. */
  frameMs: number;
  /** Arithmetic mean real frame interval in milliseconds. */
  frameMeanMs: number;
  /** P95 real frame interval in milliseconds. */
  frameP95Ms: number;
  /** Average frame interval of the slowest 1% of the window, in milliseconds. */
  frameLow1Ms: number;
  /** Median FPS derived from frameMs. */
  fps: number;
  /** Average FPS derived from mean frame interval; use for the approved FPS gate. */
  averageFps: number;
  /** 1% low FPS derived from frameLow1Ms. */
  low1Fps: number;
  validFrameCount: number;
  budgetMs: number;
  passes: PassTiming[];
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  gpuTimingAvailable: boolean;
  gpuPendingQueries: number;
  gpuValidSamples: number;
  gpuDroppedSamples: number;
  /** Format/size-based estimate; explicitly partial unless all targets are enumerated. */
  renderTargetMemoryEstimateMB: number | null;
  renderTargetMemoryEstimateComplete: boolean;
  renderTargetMemoryDetails: RenderTargetMemoryDetail[];
}

interface Recorder {
  name: string;
  totalCpu: number;
  calls: number;
  totalGpu: number;
  gpuSamples: number;
  gpuDropped: number;
}

interface Scope {
  id: number;
  name: string;
  t0: number;
  recorder: Recorder;
  gpuRequested: boolean;
  queryStarted: boolean;
}

interface ActiveQuery {
  id: number;
  name: string;
  query: WebGLQuery;
  recorder: Recorder;
  nested: boolean;
  windowId: number;
}

interface PendingQuery {
  /** Store the key, not the recorder object: snapshots clear windows before GPU work resolves. */
  name: string;
  query: WebGLQuery;
  nested: boolean;
  windowId: number;
}

interface TimerQueryExtension {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

interface RenderTargetLike {
  width?: number;
  height?: number;
  samples?: number;
  texture?: unknown;
  textures?: unknown[];
  depthTexture?: unknown;
  depthBuffer?: boolean;
  stencilBuffer?: boolean;
  isWebGLRenderTarget?: boolean;
  isWebGLCubeRenderTarget?: boolean;
}

interface TextureLike {
  format?: number;
  type?: number;
  generateMipmaps?: boolean;
}

const MAX_PENDING_QUERIES = 256;
const FRAME_WINDOW = 180;

function newRecorder(name: string): Recorder {
  return { name, totalCpu: 0, calls: 0, totalGpu: 0, gpuSamples: 0, gpuDropped: 0 };
}

function bytesPerChannel(type: number | undefined): number | null {
  if (type === THREE.UnsignedByteType || type === THREE.ByteType) return 1;
  if (type === THREE.UnsignedShortType || type === THREE.ShortType || type === THREE.HalfFloatType) return 2;
  if (type === THREE.UnsignedIntType || type === THREE.IntType || type === THREE.FloatType || type === THREE.UnsignedInt248Type) return 4;
  return null;
}

function channelsPerTexel(format: number | undefined): number | null {
  if (format === THREE.AlphaFormat || format === THREE.RedFormat || format === THREE.RedIntegerFormat || format === THREE.DepthFormat) return 1;
  if (format === THREE.RGFormat || format === THREE.RGIntegerFormat) return 2;
  if (format === THREE.RGBFormat || format === THREE.RGBIntegerFormat) return 3;
  if (format === THREE.RGBAFormat || format === THREE.RGBAIntegerFormat || format === THREE.DepthStencilFormat) return 4;
  return null;
}

function textureBytes(texture: unknown, width: number, height: number, samples: number): number | null {
  if (!texture || typeof texture !== 'object') return null;
  const t = texture as TextureLike;
  const mipMultiplier = t.generateMipmaps ? 4 / 3 : 1;
  // DEPTH24_STENCIL8 is a packed 32-bit texel, not four 32-bit channels.
  if (t.format === THREE.DepthStencilFormat && t.type === THREE.UnsignedInt248Type) {
    const sampleMultiplier = samples > 0 ? samples + 1 : 1;
    return width * height * 4 * mipMultiplier * sampleMultiplier;
  }
  const channels = channelsPerTexel(t.format);
  const bytes = bytesPerChannel(t.type);
  if (channels === null || bytes === null) return null;
  // A multisample target normally has N renderbuffer samples plus a resolved texture.
  const sampleMultiplier = samples > 0 ? samples + 1 : 1;
  return width * height * channels * bytes * mipMultiplier * sampleMultiplier;
}

function isRenderTarget(value: unknown): value is RenderTargetLike {
  if (!value || typeof value !== 'object') return false;
  const v = value as RenderTargetLike;
  return Number.isFinite(v.width) && Number.isFinite(v.height)
    && (v.isWebGLRenderTarget === true || v.isWebGLCubeRenderTarget === true
      || !!v.texture || Array.isArray(v.textures) || !!v.depthTexture);
}

function estimateRenderTargets(
  sources: readonly RenderTargetMemorySource[],
  inventoryComplete: boolean,
): { mb: number | null; complete: boolean; details: RenderTargetMemoryDetail[] } {
  const details: RenderTargetMemoryDetail[] = [];
  const seenTargets = new Set<object>();
  const seenTextures = new Set<object>();
  let bytesTotal = 0;
  let estimatedAny = false;
  let unknown = false;

  for (const source of sources) {
    const value = source.target;
    if (!isRenderTarget(value)) {
      details.push({ name: source.name, width: null, height: null, colorAttachments: 0, samples: 0, estimatedBytes: null, status: 'not-a-render-target' });
      unknown = true;
      continue;
    }
    if (seenTargets.has(value as object)) continue;
    seenTargets.add(value as object);
    const width = Math.max(0, Math.floor(value.width ?? 0));
    const height = Math.max(0, Math.floor(value.height ?? 0));
    const samples = Math.max(0, Math.floor(value.samples ?? 0));
    if (!width || !height) {
      details.push({ name: source.name, width: width || null, height: height || null, colorAttachments: 0, samples, estimatedBytes: null, status: 'not-a-render-target' });
      unknown = true;
      continue;
    }

    const textures = Array.isArray(value.textures)
      ? value.textures
      : value.texture ? [value.texture] : [];
    const uniqueTextures = textures.filter((texture): texture is object => !!texture && typeof texture === 'object' && !seenTextures.has(texture as object));
    for (const texture of uniqueTextures) seenTextures.add(texture);
    let targetBytes = 0;
    let targetKnown = true;
    const faceCount = value.isWebGLCubeRenderTarget ? 6 : 1;
    for (const texture of uniqueTextures) {
      const amount = textureBytes(texture, width, height, samples);
      if (amount === null) targetKnown = false;
      else targetBytes += amount * faceCount;
    }

    const depthTexture = value.depthTexture;
    if (depthTexture && typeof depthTexture === 'object' && !seenTextures.has(depthTexture as object)) {
      seenTextures.add(depthTexture as object);
      const amount = textureBytes(depthTexture, width, height, samples);
      if (amount === null) targetKnown = false;
      else targetBytes += amount * faceCount;
    } else if (value.depthBuffer) {
      // Depth24/depth-stencil storage is commonly 4 bytes per pixel; report as an estimate.
      targetBytes += width * height * (samples > 0 ? samples : 1) * 4 * faceCount;
    }

    if (targetKnown) {
      bytesTotal += targetBytes;
      estimatedAny = true;
      details.push({ name: source.name, width, height, colorAttachments: uniqueTextures.length, samples, estimatedBytes: Math.round(targetBytes), status: 'estimated' });
    } else {
      unknown = true;
      details.push({ name: source.name, width, height, colorAttachments: uniqueTextures.length, samples, estimatedBytes: null, status: 'unknown-format' });
    }
  }

  return {
    mb: estimatedAny ? bytesTotal / (1024 * 1024) : null,
    complete: inventoryComplete && !unknown,
    details,
  };
}

export class FrameProfiler {
  private records = new Map<string, Recorder>();
  private stack: Scope[] = [];
  private nextScopeId = 1;
  private frameStamps: number[] = [];
  private lastStamp = 0;
  private gl: WebGL2RenderingContext | null = null;
  private timerExt: TimerQueryExtension | null = null;
  private activeGpu: ActiveQuery | null = null;
  private pendingQueries: PendingQuery[] = [];
  private windowId = 0;

  private recorder(name: string): Recorder {
    let rec = this.records.get(name);
    if (!rec) {
      rec = newRecorder(name);
      this.records.set(name, rec);
    }
    return rec;
  }

  private deleteQuery(query: WebGLQuery): void {
    try { this.gl?.deleteQuery(query); } catch { /* context loss during teardown */ }
  }

  attach(renderer: { getContext: () => WebGLRenderingContext | WebGL2RenderingContext }): void {
    const ctx = renderer.getContext();
    if (typeof WebGL2RenderingContext === 'undefined' || !(ctx instanceof WebGL2RenderingContext)) return;
    this.gl = ctx;
    this.timerExt = ctx.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExtension | null;
  }

  /** GPU timing is asynchronous and optional; never infer it from CPU wall time. */
  get hasGpuTimers(): boolean {
    return !!(this.gl && this.timerExt);
  }

  get gpuDiagnostics(): { available: boolean; extension: string | null; pending: number } {
    return {
      available: this.hasGpuTimers,
      extension: this.hasGpuTimers ? 'EXT_disjoint_timer_query_webgl2' : null,
      pending: this.pendingQueries.length + (this.activeGpu ? 1 : 0),
    };
  }

  /** Release active and pending query objects during renderer teardown. */
  dispose(): void {
    if (this.activeGpu) {
      try { this.gl?.endQuery(this.timerExt?.TIME_ELAPSED_EXT ?? 0); } catch { /* context lost */ }
      this.deleteQuery(this.activeGpu.query);
    }
    for (const pending of this.pendingQueries) this.deleteQuery(pending.query);
    this.activeGpu = null;
    this.pendingQueries = [];
    this.stack = [];
    this.records.clear();
    this.gl = null;
    this.timerExt = null;
  }

  /** Called at frame start: poll older GPU work without waiting or stalling the render loop. */
  frameStart(): void {
    this.pollGpu();
    const now = performance.now();
    if (this.lastStamp > 0) {
      const interval = now - this.lastStamp;
      if (Number.isFinite(interval) && interval > 0) {
        this.frameStamps.push(interval);
        if (this.frameStamps.length > FRAME_WINDOW) this.frameStamps.shift();
      }
    }
    this.lastStamp = now;
  }

  /** Start a fresh measurement window without blocking for older GPU queries. */
  resetWindow(): void {
    this.windowId++;
    this.records.clear();
    this.frameStamps = [];
    this.lastStamp = performance.now();
  }

  /** Begin a CPU scope and, when safe, one non-nested asynchronous GPU query. */
  begin(name: string, options: { gpu?: boolean } = {}): void {
    const recorder = this.recorder(name);
    const scope: Scope = {
      id: this.nextScopeId++,
      name,
      t0: performance.now(),
      recorder,
      gpuRequested: options.gpu !== false,
      queryStarted: false,
    };
    this.stack.push(scope);
    if (!scope.gpuRequested || !this.gl || !this.timerExt) return;

    // TIME_ELAPSED_EXT cannot be nested. Keep one query at a time and explicitly
    // invalidate the enclosing query if an instrumented child appears inside it.
    if (this.activeGpu) {
      this.activeGpu.nested = true;
      recorder.gpuDropped++;
      return;
    }

    const query = this.gl.createQuery();
    if (!query) {
      recorder.gpuDropped++;
      return;
    }
    try {
      this.gl.beginQuery(this.timerExt.TIME_ELAPSED_EXT, query);
      this.activeGpu = { id: scope.id, name, query, recorder, nested: false, windowId: this.windowId };
      scope.queryStarted = true;
    } catch {
      this.gl.deleteQuery(query);
      recorder.gpuDropped++;
    }
  }

  /** End the most recent scope of this name. */
  end(name: string): void {
    const idx = this.stack.map((scope) => scope.name).lastIndexOf(name);
    if (idx < 0) return;
    const [scope] = this.stack.splice(idx, 1);
    const dt = performance.now() - scope.t0;
    scope.recorder.totalCpu += dt;
    scope.recorder.calls++;

    if (!scope.queryStarted || !this.gl || !this.timerExt || !this.activeGpu || this.activeGpu.id !== scope.id) return;
    const active = this.activeGpu;
    try {
      this.gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
      this.pendingQueries.push({ name: active.name, query: active.query, nested: active.nested, windowId: active.windowId });
      this.activeGpu = null;
      this.trimPendingQueries();
    } catch {
      this.deleteQuery(active.query);
      active.recorder.gpuDropped++;
      this.activeGpu = null;
    }
  }

  /** Convenience wrapper. Set gpu:false for aggregate scopes that contain named pass timers. */
  measure<T>(name: string, fn: () => T, options: { gpu?: boolean } = {}): T {
    this.begin(name, options);
    try {
      return fn();
    } finally {
      this.end(name);
    }
  }

  private trimPendingQueries(): void {
    while (this.pendingQueries.length > MAX_PENDING_QUERIES) {
      const dropped = this.pendingQueries.shift()!;
      this.deleteQuery(dropped.query);
      if (dropped.windowId === this.windowId) this.recorder(dropped.name).gpuDropped++;
    }
  }

  /** Poll asynchronously, discard all samples in a disjoint interval, and delete every finished query. */
  private pollGpu(): void {
    if (!this.gl || !this.timerExt || this.pendingQueries.length === 0) return;
    const gl = this.gl;
    let disjoint = false;
    try {
      disjoint = Boolean(gl.getParameter(this.timerExt.GPU_DISJOINT_EXT));
    } catch {
      disjoint = true;
    }

    const keep: PendingQuery[] = [];
    for (const pending of this.pendingQueries) {
      if (pending.windowId !== this.windowId) {
        this.deleteQuery(pending.query);
        continue;
      }
      const rec = this.recorder(pending.name);
      if (disjoint || pending.nested) {
        this.deleteQuery(pending.query);
        rec.gpuDropped++;
        continue;
      }
      try {
        const available = Boolean(gl.getQueryParameter(pending.query, gl.QUERY_RESULT_AVAILABLE));
        if (!available) {
          keep.push(pending);
          continue;
        }
        const ns = Number(gl.getQueryParameter(pending.query, gl.QUERY_RESULT));
        this.deleteQuery(pending.query);
        if (!Number.isFinite(ns) || ns < 0) {
          rec.gpuDropped++;
          continue;
        }
        rec.totalGpu += ns / 1e6;
        rec.gpuSamples++;
      } catch {
        this.deleteQuery(pending.query);
        rec.gpuDropped++;
      }
    }
    this.pendingQueries = keep;
    this.trimPendingQueries();
  }

  snapshot(
    info: {
      render: { calls: number; triangles: number };
      memory: { geometries: number; textures: number };
      programs?: Array<unknown> | null;
    },
    budgetMs = 33.3,
    renderTargets: readonly RenderTargetMemorySource[] = [],
    renderTargetInventoryComplete = false,
  ): FrameStats {
    this.pollGpu();
    const rawStamps = [...this.frameStamps];
    const sorted = [...rawStamps].sort((a, b) => a - b);
    const percentile = (q: number): number => sorted.length
      ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)))]
      : 0;
    const median = percentile(0.5);
    const mean = rawStamps.length ? rawStamps.reduce((sum, value) => sum + value, 0) / rawStamps.length : 0;
    const p95 = percentile(0.95);
    const slowCount = sorted.length ? Math.max(1, Math.ceil(sorted.length * 0.01)) : 0;
    const slow = slowCount ? sorted.slice(-slowCount) : [];
    const low1Ms = slow.length ? slow.reduce((sum, value) => sum + value, 0) / slow.length : 0;

    const passes: PassTiming[] = [];
    for (const recorder of this.records.values()) {
      if (recorder.calls === 0 && recorder.gpuSamples === 0 && recorder.gpuDropped === 0) continue;
      passes.push({
        name: recorder.name,
        cpu: recorder.calls ? recorder.totalCpu / recorder.calls : 0,
        gpu: recorder.gpuSamples ? recorder.totalGpu / recorder.gpuSamples : null,
        calls: recorder.calls,
        gpuSamples: recorder.gpuSamples,
        gpuDropped: recorder.gpuDropped,
      });
    }
    passes.sort((a, b) => b.cpu - a.cpu);
    const memory = estimateRenderTargets(renderTargets, renderTargetInventoryComplete);
    const gpuValidSamples = passes.reduce((sum, pass) => sum + pass.gpuSamples, 0);
    const gpuDroppedSamples = passes.reduce((sum, pass) => sum + pass.gpuDropped, 0);

    const out: FrameStats = {
      frameMs: median,
      frameMeanMs: mean,
      frameP95Ms: p95,
      frameLow1Ms: low1Ms,
      fps: median > 0 ? 1000 / median : 0,
      averageFps: mean > 0 ? 1000 / mean : 0,
      low1Fps: low1Ms > 0 ? 1000 / low1Ms : 0,
      validFrameCount: rawStamps.length,
      budgetMs,
      passes,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
      gpuTimingAvailable: this.hasGpuTimers,
      gpuPendingQueries: this.pendingQueries.length + (this.activeGpu ? 1 : 0),
      gpuValidSamples,
      gpuDroppedSamples,
      renderTargetMemoryEstimateMB: memory.mb,
      renderTargetMemoryEstimateComplete: memory.complete,
      renderTargetMemoryDetails: memory.details,
    };
    this.records.clear();
    return out;
  }
}

/** Human-readable profiler report; CPU, GPU and framebuffer estimate stay distinct. */
export function formatStats(s: FrameStats): string {
  const head =
    `FPS ${s.averageFps.toFixed(1)} average / ${s.fps.toFixed(1)} median · ` +
    `mean ${s.frameMeanMs.toFixed(2)} ms · median ${s.frameMs.toFixed(2)} ms · ` +
    `p95 ${s.frameP95Ms.toFixed(2)} ms · ` +
    `1% low ${s.low1Fps.toFixed(1)} FPS (${s.frameLow1Ms.toFixed(2)} ms) · ` +
    `frames ${s.validFrameCount} · budget ${s.budgetMs} ms · ` +
    `draw ${s.drawCalls} · tri ${s.triangles.toLocaleString('ru-RU')} · ` +
    `geo ${s.geometries} · tex ${s.textures} · programs ${s.programs}`;
  const gpuSummary = s.gpuTimingAvailable
    ? `GPU queries ${s.gpuValidSamples} valid / ${s.gpuDroppedSamples} dropped / ${s.gpuPendingQueries} pending`
    : 'GPU timing unavailable';
  const targetSummary = s.renderTargetMemoryEstimateMB === null
    ? 'render-target memory estimate unavailable'
    : `render-target estimate ≈${s.renderTargetMemoryEstimateMB.toFixed(2)} MiB${s.renderTargetMemoryEstimateComplete ? '' : ' (partial)'}`;
  const rows = s.passes.map((pass) => {
    const cpuShare = ((pass.cpu / s.budgetMs) * 100).toFixed(0);
    const bar = '█'.repeat(Math.max(0, Math.min(20, Math.round((pass.cpu / s.budgetMs) * 40))));
    const gpu = pass.gpu === null ? 'GPU n/a' : `${pass.gpu.toFixed(2)} ms GPU (${pass.gpuSamples} valid)`;
    return `  ${pass.name.padEnd(28)} ${pass.cpu.toFixed(2)} ms CPU · ${gpu} · ${pass.calls} calls / ${pass.gpuDropped} dropped · ${cpuShare}% ${bar}`;
  });
  return [head, gpuSummary, targetSummary, ...rows].join('\n');
}
