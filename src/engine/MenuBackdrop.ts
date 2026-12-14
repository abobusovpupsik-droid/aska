/**
 * ЗАСТАВКА МЕНЮ: медленно вращающаяся камера над миром сида 0000000001.
 *
 * Почему ОТДЕЛЬНЫЙ лёгкий класс, а не Game:
 *   • Game в конструкторе вешает слушатели, которые не снимаются в dispose()
 *     (KeyE, mousedown, contextmenu, mouseup, resize), создаёт игрока,
 *     инвентарь, HUD-оверлей, дропы, луч прицела — всё это заставке не нужно
 *     и вредно: оно перехватывает ввод и тянет память;
 *   • заставке не нужны SSGI/SSAO/TRAA/преломление — только солнце, небо,
 *     тени, мир, флора и вода. Это один RenderPass + Exposure→Grading→AGX.
 *
 * ОПТИМИЗАЦИЯ (главное требование — «не грузить CPU/GPU зря»):
 *   • тик 20 fps (кадр раз в 50 мс): камера едет медленно, 20 fps глазом не
 *     отличить от 60, а работа GPU/CPU втрое меньше;
 *   • шаг симуляции воды ограничен 12 Гц (волна не успевает заметно уйти);
 *   • облака — полный слой (дешёвый давал «соль» на 6 шагах);
 *   • тени — один каскад 1024² (два каскада и 4096² — это память на 2 ГБ);
 *   • канвас рендерится в пониженном разрешении (0.6–0.75 от экрана) и
 *     растягивается CSS: это фон под полупрозрачным меню, разницы не видно;
 *   • document.hidden → пауза (ноль кадров в неактивной вкладке);
 *   • карта мира радиусом 5 чанков (160 блоков вокруг) — дальность кадра даёт
 *     туман/небо (far=1000), а не число чанков: лес уходит в дымку, как в игре.
 *     Туман заставки заглушен под размер карты (koschmiederBeta(170)), иначе
 *     край загруженного мира торчал бы «островом» на фоне неба.
 *
 * Жизненный цикл: main.ts создаёт заставку при показе меню и зовёт dispose()
 * перед созданием Game (иначе два WebGL-контекста и двойная память).
 */
import * as THREE from 'three';
import { World } from '../world/World';
import { TextureAtlas } from '../world/TextureAtlas';
import { tileUv } from '../world/atlasLayout';
import { TerrainGenerator } from '../world/TerrainGenerator';
import { FloraLayer } from '../world/FloraLayer';
import { ChunkManager } from './ChunkManager';
import { SkyDome } from './SkyDome';
import { SunCascades } from './cascades';
import { WaterDynamics } from './WaterDynamics';
import { WaterSurface } from './WaterSurface';
import { WindState, createWindUniforms } from './wind';
import {
  createLightingUniforms,
  applyTimeOfDay,
  computeTimeOfDay,
  type LightingUniforms,
} from './lighting';
import { LIGHTING, koschmiederBeta, whiteBalanceFromKelvin } from './LightingConfig';
import {
  EffectComposer,
  RenderPass,
  EffectPass,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { ExposureEffect } from './ExposureEffect';
import { ColorGradingEffect } from './ColorGradingEffect';

/** Сид заставки — строго 0000000001 (число 1). */
export const BACKDROP_SEED = 1;
/** Центр, вокруг которого ходит камера: холмы, лес и пруд на юго-западе. */
const PIVOT_X = -78;
const PIVOT_Z = 204;
/** Радиус орбиты и высота над рельефом. */
const ORBIT_R = 34;
const ORBIT_H = 15;
/** Скорость обхода: полный круг за ~3.5 минуты (медленно и плавно). */
const ORBIT_SPEED = (Math.PI * 2) / 210;
/** Кадров в секунду у заставки. */
const FPS = 20;
/** Максимальная частота шага симуляции воды. */
const WATER_HZ = 12;
/** Радиус стриминга (чанков) — 192 блока вокруг камеры. */
const CHUNK_RADIUS = 5;

export interface BackdropOptions {
  /** Слой под меню (z-index ниже .aska-menu) */
  container: HTMLElement;
}

/**
 * СОФТВЕРНЫЙ РЕНДЕР. На SwiftShader/llvmpipe/WARP полноценный мир в 20 fps
 * не тянет (кадр — сотни миллисекунд), и заставка превратила бы меню в
 * слайдшоу. Это не «отключение ради теста»: у игрока без GPU заставки не
 * будет и в релизе — меню просто останется на CSS-фоне.
 */
export function detectSoftwareRenderer(): string | null {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return 'нет WebGL';
    const ext = (gl as WebGLRenderingContext).getExtension('WEBGL_debug_renderer_info');
    const name = ext
      ? String((gl as WebGLRenderingContext).getParameter(ext.UNMASKED_RENDERER_WEBGL))
      : String((gl as WebGLRenderingContext).getParameter(gl.RENDERER));
    // Освобождаем контекст сразу: он нужен был только для строки драйвера
    (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context')?.loseContext();
    if (/swiftshader|llvmpipe|software|basic render|warp/i.test(name)) return name;
    return null;
  } catch {
    return null;
  }
}

export class MenuBackdrop {
  private readonly container: HTMLElement;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly lighting: LightingUniforms;
  private readonly wind = new WindState(createWindUniforms());
  private readonly atlas: TextureAtlas;
  private readonly terrain: TerrainGenerator;
  private readonly world: World;
  private readonly chunkManager: ChunkManager;
  private readonly sky: SkyDome;
  private readonly cascades: SunCascades;
  private readonly water: WaterDynamics;
  private readonly waterSurface: WaterSurface;
  private readonly flora: FloraLayer | null;
  private readonly placeholder: THREE.DataTexture;
  private readonly clock = new THREE.Clock();
  private readonly timer: number | null;

  private angle = 2.35;
  private elapsed = 0;
  private dayTime = 0.36; // утро: длинные тени, солнце не в зените
  private waterAcc = 0;
  private disposed = false;
  private readonly onVisibility: () => void;
  private readonly onResize: () => void;

  constructor(opts: BackdropOptions) {
    this.container = opts.container;
    const w = Math.max(2, window.innerWidth);
    const h = Math.max(2, window.innerHeight);

    // --- Рендерер ---------------------------------------------------------
    // preserveDrawingBuffer не нужен (скриншотов из заставки не делаем),
    // antialias: true — сглаживание краёв дешевле SMAA и в 20 fps достаточно.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.NoToneMapping; // тон-маппинг делает ToneMappingEffect
    this.renderer.toneMappingExposure = LIGHTING.tone.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Пониженное разрешение: под полупрозрачным меню разницы не видно,
    // а пикселей у GPU в 2–3 раза меньше. DPR ограничен 1.5.
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.setPixelRatio(dpr * 0.75);
    this.renderer.setSize(w, h);
    this.renderer.domElement.className = 'aska-backdrop-canvas';
    this.renderer.domElement.style.cssText =
      'position:fixed;left:0;top:0;width:100%;height:100%;z-index:1;pointer-events:none;display:block;';
    this.container.appendChild(this.renderer.domElement);

    // --- Свет ---------------------------------------------------------------
    this.lighting = createLightingUniforms();
    this.lighting.uShadowsEnabled.value = 1;
    // ДЫМКА ДЛЯ ЗАСТАВКИ. В игре дальность видимости 750 м, а карта вокруг
    // камеры — 5 чанков (160 блоков): край мира торчал бы «островом» на фоне
    // неба. Глушим видимость под размер карты — лес уходит в ту же самую
    // физическую дымку Косchmieder'а, что и в игре, и обрыв не виден.
    this.lighting.uFogBeta.value = koschmiederBeta(170);
    this.placeholder = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    this.placeholder.needsUpdate = true;
    this.lighting.uShadowMap0.value = this.placeholder;
    this.lighting.uShadowMap1.value = this.placeholder;
    this.wind.setWeather('breeze');

    // --- Камера -------------------------------------------------------------
    this.camera = new THREE.PerspectiveCamera(70, w / h, 0.3, 1000);
    this.scene.background = new THREE.Color(LIGHTING.sky.nightHorizon);
    this.scene.fog = null; // туман аналитический в шейдере мира

    // --- Мир ----------------------------------------------------------------
    this.atlas = new TextureAtlas();
    this.terrain = new TerrainGenerator(BACKDROP_SEED);
    this.world = new World({
      atlasTexture: this.atlas.texture,
      atlasNormal: this.atlas.normalMap,
      atlasRough: this.atlas.roughMap,
      atlasUv: tileUv,
      fallback: (x, y, z) => this.terrain.blockAtWithTrees(x, y, z),
      seed: BACKDROP_SEED,
      lightingUniforms: this.lighting,
      windUniforms: this.wind.uniforms,
      windEnabled: true,
      biomeTint: true,
      heightAt: (x, z) => this.terrain.groundHeightAt(x, z),
      seaLevel: 14,
    });
    this.world.pbrMode.value = 2;
    this.world.normalStrength.value = 1.0;
    this.scene.add(this.world.group);

    this.flora = new FloraLayer(this.lighting, this.terrain, BACKDROP_SEED);
    this.flora.setDensity(0.7);
    this.chunkManager = new ChunkManager(this.world, BACKDROP_SEED, CHUNK_RADIUS);
    this.chunkManager.flora = this.flora;
    this.scene.add(this.flora.group);

    // --- Небо и тени (один каскад 1024²) ------------------------------------
    this.cascades = new SunCascades();
    this.cascades.addToScene(this.scene);
    // Второй каскад заставке не нужен: карта 1024² на него — это память
    // и второй полный теневой проход. Гасим castShadow у дальнего света.
    this.cascades.lights[1].castShadow = false;
    for (const l of this.cascades.lights) {
      l.shadow.mapSize.set(1024, 1024);
    }
    this.lighting.uShadowMatrix0.value = this.cascades.lights[0].shadow.matrix;
    this.lighting.uShadowMatrix1.value = this.cascades.lights[1].shadow.matrix;

    this.sky = new SkyDome(this.lighting, this.wind.uniforms);
    this.sky.setCloudQuality(2); // полный слой: на 6 шагах джиттер виден как «соль»
    this.scene.add(this.sky.mesh);

    // --- Вода ---------------------------------------------------------------
    const sampler = (wx: number, wz: number) => {
      const fx = Math.floor(wx);
      const fz = Math.floor(wz);
      const base = this.terrain.waterLevelAt(fx, fz);
      if (base < 0) return null;
      const ground = this.terrain.groundHeightAt(fx, fz);
      const depth = Math.max(0, base - ground);
      if (depth <= 0) return null;
      return { top: base, depth: Math.min(depth, 16) };
    };
    this.water = new WaterDynamics(sampler, PIVOT_X, PIVOT_Z, 96);
    this.waterSurface = new WaterSurface(this.water, this.lighting);
    this.waterSurface.setReflectionEnabled(false); // экранных отражений нет (нет препасса)
    this.waterSurface.setWaveQuality(1);
    this.world.setFluidMaterial(this.waterSurface.makeVoxelMaterial());
    this.waterSurface.rebuild(sampler);
    this.scene.add(this.waterSurface.mesh);

    // --- Постобработка: Exposure → Grading → AGX ----------------------------
    // Та же цветовая ступень, что в игре: заставка не должна отличаться
    // по тону от мира, в который игрок сейчас войдёт.
    this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const wb = whiteBalanceFromKelvin(LIGHTING.grading.temperatureK);
    const grading = new ColorGradingEffect({
      whiteBalance: wb,
      vibrance: LIGHTING.grading.vibrance,
      saturation: LIGHTING.grading.saturation,
      contrast: LIGHTING.grading.contrast,
      pivot: LIGHTING.grading.pivot,
      shadowTint: [
        ((LIGHTING.grading.shadowTint >> 16) & 255) / 255,
        ((LIGHTING.grading.shadowTint >> 8) & 255) / 255,
        (LIGHTING.grading.shadowTint & 255) / 255,
      ],
      shadowRange: LIGHTING.grading.shadowRange,
      shadowStrength: LIGHTING.grading.shadowStrength,
    });
    this.composer.addPass(
      new EffectPass(this.camera, new ExposureEffect(LIGHTING.tone.exposure), grading, new ToneMappingEffect({ mode: ToneMappingMode.AGX })),
    );

    // --- Пауза в неактивной вкладке -----------------------------------------
    this.onVisibility = () => {
      if (document.hidden) this.clock.stop();
      else this.clock.start();
    };
    document.addEventListener('visibilitychange', this.onVisibility);
    this.onResize = () => {
      if (this.disposed) return;
      const rw = Math.max(2, window.innerWidth);
      const rh = Math.max(2, window.innerHeight);
      this.camera.aspect = rw / rh;
      this.camera.updateProjectionMatrix();
      const dpr2 = Math.min(window.devicePixelRatio || 1, 1.5);
      this.renderer.setPixelRatio(dpr2 * 0.75);
      this.composer.setSize(rw, rh);
    };
    window.addEventListener('resize', this.onResize);

    // --- Тик 20 fps ----------------------------------------------------------
    this.clock.start();
    this.timer = window.setInterval(() => this.tick(), 1000 / FPS);
    // Первый кадр сразу, чтобы меню не открывалось на чёрном фоне
    this.tick();
  }

  private poseCamera(): void {
    // Центр орбиты: над рельефом, но не ниже уровня воды + запас
    const groundCenter = this.terrain.groundHeightAt(Math.round(PIVOT_X), Math.round(PIVOT_Z));
    const baseY = Math.max(groundCenter, 19) + ORBIT_H;
    const x = PIVOT_X + Math.cos(this.angle) * ORBIT_R;
    const z = PIVOT_Z + Math.sin(this.angle) * ORBIT_R;
    // Сглаживаем высоту по рельефу под камерой, чтобы не врезаться в холм
    const g = this.terrain.groundHeightAt(Math.round(x), Math.round(z));
    const y = Math.max(baseY, g + 10);
    this.camera.position.set(x, y, z);
    // Смотрим на центр орбиты чуть вниз: горизонт остаётся в верхней трети,
    // а дальний план (лес и пруд) закрывает край загруженной карты.
    this.camera.lookAt(PIVOT_X, Math.max(groundCenter + 5, 22), PIVOT_Z);
  }

  private tick(): void {
    if (this.disposed) return;
    const dt = Math.min(this.clock.getDelta(), 0.25);
    this.elapsed += dt;
    this.angle += dt * ORBIT_SPEED;

    // --- Время суток: медленно ползёт (сутки ~ 20 минут, как в игре) -------
    this.dayTime = (this.dayTime + dt / 1200) % 1;
    const tod = computeTimeOfDay(this.dayTime);
    applyTimeOfDay(this.lighting, tod);
    this.sky.setSunIntensity(this.lighting.uSunIntensity.value as number);

    this.poseCamera();

    // --- Тени: только один каскад ------------------------------------------
    this.cascades.update(this.camera, tod.sunDir);
    const map0 = this.cascades.lights[0].shadow.map?.texture ?? null;
    if (map0 && this.lighting.uShadowMap0.value !== map0) this.lighting.uShadowMap0.value = map0;

    // --- Ветер, небо, вода ------------------------------------------------
    this.wind.update(dt);
    this.sky.update(this.camera.position, this.elapsed);
    this.waterAcc += dt;
    if (this.waterAcc >= 1 / WATER_HZ) {
      this.water.update(this.waterAcc);
      this.waterSurface.update(this.waterAcc, this.camera);
      this.waterAcc = 0;
      // Цвет «неба» для воды: тот же расчёт, что в Game.tick
      this.waterSurface.setSkyTint(
        this.lighting.uSkyAmbient.value as THREE.Color,
        this.lighting.uSunColor.value as THREE.Color,
        (this.lighting.uSunIntensity.value as number) / Math.max(1e-3, LIGHTING.sun.intensity),
      );
    }

    // --- Стриминг чанков вокруг камеры ------------------------------------
    const p = this.camera.position;
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    this.chunkManager.setLookDirection(dir.x, dir.z);
    this.chunkManager.update(p.x, p.y, p.z);
    this.chunkManager.flushLod();

    this.composer.render();
  }

  /** Диагностика для тестов и отладки */
  diagnostics(): {
    chunks: number;
    queue: number;
    camera: [number, number, number];
    dayTime: number;
    canvas: [number, number];
  } {
    const c = this.renderer.domElement;
    return {
      chunks: this.world.stats.chunks,
      queue: this.chunkManager.queueSize,
      camera: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
      dayTime: this.dayTime,
      canvas: [c.width, c.height],
    };
  }

  /** Полностью освободить GPU/CPU (перед созданием Game) */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer !== null) window.clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('resize', this.onResize);
    this.chunkManager.dispose();
    this.flora?.dispose();
    this.world.dispose();
    this.atlas.dispose();
    this.waterSurface.dispose();
    this.sky.dispose();
    this.cascades.lights.forEach((l) => {
      l.shadow.map?.dispose();
      l.shadow.map = null as never;
    });
    this.placeholder.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
