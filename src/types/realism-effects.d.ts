/** Минимальные типы для realism-effects (пакет типов не поставляет). */
declare module 'realism-effects' {
  import { Pass, Effect } from 'postprocessing';
  import type { Scene, Camera } from 'three';

  /** Пасс velocity+depth+normal (обязателен для SSGI/SSR/SSDGI/TRAA). */
  export class VelocityDepthNormalPass extends Pass {
    constructor(scene: Scene, camera: Camera, renderDepth?: boolean);
    setSize(width: number, height: number): void;
    dispose(): void;
  }

  export interface SSGIOptions {
    distance?: number;
    thickness?: number;
    autoThickness?: boolean;
    maxRoughness?: number;
    blend?: number;
    denoiseIterations?: number;
    denoiseKernel?: number;
    denoiseDiffuse?: number;
    denoiseSpecular?: number;
    depthPhi?: number;
    normalPhi?: number;
    roughnessPhi?: number;
    envBlur?: number;
    importanceSampling?: boolean;
    directLightMultiplier?: number;
    steps?: number;
    refineSteps?: number;
    spp?: number;
    resolutionScale?: number;
    missedRays?: boolean;
    /** Не из realism-effects: наша амплитуда непрямого света (применяется SsgiEffectCompat). */
    giBoost?: number;
  }

  export class SSGIEffect extends Effect {
    constructor(
      scene: Scene,
      camera: Camera,
      velocityDepthNormalPass: VelocityDepthNormalPass,
      options?: SSGIOptions,
    );
  }

  /** TRAA — темпоральное сглаживание (джиттер проекции + репроекция по velocity). */
  export interface TRAAOptions {
    blend?: number;
    constantBlend?: boolean;
    dilation?: boolean;
    logTransform?: boolean;
    neighborhoodClampRadius?: number;
    depthDistance?: number;
    worldDistance?: number;
    neighborhoodClamp?: boolean;
  }

  export class TRAAEffect extends Effect {
    constructor(
      scene: Scene,
      camera: Camera,
      velocityDepthNormalPass: VelocityDepthNormalPass,
      options?: TRAAOptions,
    );
  }
}
