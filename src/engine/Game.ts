import * as THREE from 'three';
import { World } from '../world/World';
import { TextureAtlas } from '../world/TextureAtlas';
import { tileUv } from '../world/atlasLayout';
import { TerrainGenerator } from '../world/TerrainGenerator';
import { CHUNK_SIZE, RENDER_RADIUS, SEED } from '../utils/constants';
import { loadSettings, applyTier, saveSettings, type GraphicsSettings } from '../game/Settings';
import { FrameProfiler, formatStats, type RenderTargetMemorySource } from './FrameProfiler';
import { FsrEasuEffect, FsrRcasEffect } from './FsrUpscaler';
import { Fsr3Upscaler, Fsr3Pass, haltonJitter } from './Fsr3Upscaler';
import type { SaveData } from '../game/SaveCode';
import { PlayerController } from './PlayerController';
import { InputRouter } from './InputRouter';
import { runMesherTests } from '../world/mesherValidation';
import { runTerrainTests } from '../world/terrainValidation';
import { runPhase54Tests } from '../game/phase54Tests';
import { runPhase545Tests } from '../game/phase545Tests';
import { runPhase546Tests } from '../game/phase546Tests';
import { raycastVoxel, type VoxelHit } from './VoxelRaycaster';
import { BlockId, isBlastProtected, isSolidForCollision } from '../world/BlockRegistry';
import { blockIdOf, normalizeBlockState } from '../world/BlockState';
import { hash2D } from '../world/noise';
import { berryHarvestOf } from '../game/berryHarvest';
import { teaBushHarvestDrops } from '../game/teaHarvest';
import { legacyBiomeSideDrops, phase546SupplementalDrops } from '../game/biomeResourceDrops';
import { ChunkManager } from './ChunkManager';
import { estimateLoadingPercent, LOADING_TIPS, MIN_MESH_READY_VISIBLE_MS, type LoadingMapColumn, type LoadingPhase, type LoadingProgressSnapshot, type WorldWarmupResult } from '../game/loadingProgress';
import { FloraLayer } from '../world/FloraLayer';
import { InventoryScreen } from '../game/InventoryScreen';
import { FurnaceSystem } from '../game/Furnace';
import { stationTypeForBlock } from '../game/Stations';
import { cachedIconIds } from '../game/ItemIcons';
import { breakTimeSeconds, costsDurability, miningDropOfBlock, getItemDef, EquipmentItemId, MaterialItemId } from '../game/items';
import { tryFireRangedWeapon, type RangedUseState } from '../game/Combat';
import { ItemEntities } from './ItemEntities';
import { CrackOverlay } from './CrackOverlay';
import { SunCascades } from './cascades';
import {
  createLightingUniforms,
  applyTimeOfDay,
  computeTimeOfDay,
  DAY_SECONDS,
  type LightingUniforms,
} from './lighting';
import { SkyDome } from './SkyDome';
import { LIGHTING, whiteBalanceFromKelvin } from './LightingConfig';
import { WaterDynamics } from './WaterDynamics';
import { WaterSurface } from './WaterSurface';
import { WaterImpactSystem } from './WaterImpacts';
import { BlastEffects } from './BlastEffects';
import { TNT_MAX_ARMED, TNT_MAX_EDITS_PER_TICK, TntFuseManager, planBlastDestruction, planTntWaterImpact, tntDamageAtDistance } from '../game/Tnt';
import {
  EffectComposer, RenderPass, EffectPass, NormalPass,
  SMAAEffect, SMAAPreset,
  SSAOEffect, ToneMappingEffect, ToneMappingMode,
} from 'postprocessing';
import { VelocityDepthNormalPass, TRAAEffect } from 'realism-effects';
import { WindState, createWindUniforms } from './wind';
import { SsgiEffectCompat } from './SsgiEffectCompat';
import { resolveSsgiPreset } from './qualityPresets';
import type { SsgiEffectCompat as SSGICompat } from './SsgiEffectCompat';
import type { SSGIEffect } from 'realism-effects';
import { ExposureEffect } from './ExposureEffect';
import { ColorGradingEffect } from './ColorGradingEffect';
import { climateAt, biomeAt, normalizeBiomeSeed, isAboveSnowline } from '../world/biomes';
import { SEA_LEVEL } from '../world/TerrainGenerator';
import { weatherAt, WeatherParticles, type WeatherState } from './Weather';
import { SakuraPetals } from './SakuraPetals';
import { UI_BIOME_COLORS } from '../game/uiTheme';

/**
 * Игровой цикл (Шаг 3):
 * - Математическая валидация мешера и террейна при старте.
 * - Бесконечный мир: Web Worker + очередьChunkManager (радиус рендера 4).
 * - Хотбар (1–9 / колесо мыши): ПКМ ставит выбранный блок.
 */
/**
 * CUTOUT В СЛУЖЕБНЫХ ПРОХОДАХ (Б-4) — обязательный патч.
 *
 * VelocityDepthNormalPass перерисовывает сцену своим материалом и копирует
 * из оригинала только `side`/`flatShading`/`instancing` и т.п. Поля `map` и
 * `alphaTest` он НЕ забирает. Значит листва попала бы в буфер глубины и
 * нормалей сплошным кубом: SSGI решил бы, что там плотная геометрия, и
 * выдал бы мусор в GI — ровно та чёрно-белая катастрофа, что была с флорой.
 *
 * Лечим адресно: после того как пасс разложил свои материалы, дописываем в
 * них чтение альфы из атласа и discard. Тогда глубина и нормали совпадают с
 * тем, что видно в основном проходе, и SSGI ведёт себя как до листвы.
 */
type PatchablePass = { setVelocityDepthNormalMaterialInScene: () => void };

function patchCutoutIntoPass(pass: unknown): void {
  const p = pass as PatchablePass;
  const original = p.setVelocityDepthNormalMaterialInScene.bind(p);
  p.setVelocityDepthNormalMaterialInScene = function patched(): void {
    original();
    const self = p as unknown as {
      visibleMeshes: Array<{ material: THREE.Material & { uniforms?: Record<string, { value: unknown }>; fragmentShader?: string; needsUpdate?: boolean; userData: Record<string, unknown>; defines?: Record<string, unknown> } }>;
      cachedMaterials: WeakMap<object, [THREE.Material, unknown]>;
    };
    for (const mesh of self.visibleMeshes) {
      const pair = self.cachedMaterials.get(mesh as unknown as object);
      const source = pair?.[0] as (THREE.Material & { alphaTest?: number; map?: THREE.Texture }) | undefined;
      if (!source || !(source.alphaTest && source.alphaTest > 0) || !source.map) continue;
      const m = mesh.material;
      if (m.userData.askaCutout) continue; // патчим один раз на материал
      m.userData.askaCutout = true;
      m.uniforms = m.uniforms ?? {};
      m.uniforms.uAlphaMap = { value: source.map };
      m.defines = { ...(m.defines ?? {}), USE_UV: '' };
      if (m.fragmentShader) {
        m.fragmentShader =
          'uniform sampler2D uAlphaMap;\n' +
          m.fragmentShader.replace(
            'void main() {',
            'void main() {\n\tif (texture2D(uAlphaMap, vUv).a < 0.5) discard;',
          );
      }
      m.needsUpdate = true;
    }
  };
}

/**
 * ИСКЛЮЧИТЬ ФЛОРУ ИЗ СЛУЖЕБНЫХ ПРОХОДОВ.
 *
 * Зачем: флора — инстансные скрещённые квады с discard. В основном проходе она
 * обязана писать глубину (иначе сквозь листву видно то, что за ней), но в
 * служебных перерисовках она приносит только вред:
 *   • VelocityDepthNormal и MRT-проход SSGI перекладывают сцену своими
 *     материалами, и у инстансных квадов там нет согласованных нормалей —
 *     GI получал глубину без нормалей и выдавал чёрно-белую кашу (именно
 *     поэтому когда-то отключили depthWrite у флоры, разменяв мерцание
 *     листвы на корректный GI);
 *   • это ещё и целая перерисовка сотен инстансов в каждом служебном проходе.
 *
 * Лечение: на время служебного прохода группа флоры прячется целиком. Земля
 * под травой там всё равно есть, поэтому SSGI видит плоскость грунта — ровно
 * как до появления флоры. В основном проходе группа снова видима.
 */
function excludeFloraFromServicePasses(pass: unknown, floraGroup: THREE.Object3D | null): void {
  if (!floraGroup) return;
  const p = pass as {
    setVelocityDepthNormalMaterialInScene?: () => void;
    unsetVelocityDepthNormalMaterialInScene?: () => void;
    setMRTMaterialInScene?: () => void;
    unsetMRTMaterialInScene?: () => void;
  };
  if (p.setVelocityDepthNormalMaterialInScene) {
    const original = p.setVelocityDepthNormalMaterialInScene.bind(p);
    p.setVelocityDepthNormalMaterialInScene = function patched(): void {
      const wasVisible = floraGroup.visible;
      floraGroup.visible = false;
      original();
      floraGroup.visible = wasVisible;
    };
  }
  if (p.setMRTMaterialInScene) {
    const original = p.setMRTMaterialInScene.bind(p);
    p.setMRTMaterialInScene = function patched(): void {
      const wasVisible = floraGroup.visible;
      floraGroup.visible = false;
      original();
      floraGroup.visible = wasVisible;
    };
  }
}

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private atlas: TextureAtlas;
  private world: World;
  private chunkManager: ChunkManager;
  private flora: FloraLayer | null = null;
  private terrain: TerrainGenerator;
  player!: PlayerController;
  /**
   * Маршрутизатор ввода (Esc/Pointer Lock). Ставится извне (main.ts), потому
   * что именно он знает про меню. Game не открывает паузу сам — он только
   * сообщает роутеру, что произошло.
   */
  inputRouter: InputRouter | null = null;
  /** Публично: роутеру ввода нужно знать, открыт ли инвентарь */
  inventoryScreen!: InventoryScreen;
  private drops: ItemEntities;
  /** Sparse persistent furnace block entities keyed by world coordinates. */
  private readonly furnaces = new FurnaceSystem();
  private crack: CrackOverlay;
  private weatherParticles: WeatherParticles | null = null;
  private sakuraPetals: SakuraPetals | null = null;
  private weatherState: WeatherState | null = null;
  private baseFogBeta = 0;
  private precipitationOverride: number | null = null;
  private inventoryOpen = false;
  private rangedUseState: RangedUseState = { readyAt: 0, shotsFired: 0 };
  lastWeaponAction: { kind: 'melee' | 'shot'; damage: number; ammoItemId?: number; range?: number; direction?: [number, number, number] } | null = null;
  private breakHeld = false;
  private breaking: { x: number; y: number; z: number; progress: number } | null = null;
  /** Перенос незавершённого удара (отпустили ЛКМ / прицел мигнул) */
  private breakCarry = 0;
  private breakCarryBlock: { x: number; y: number; z: number } | null = null;
  private breakFill: HTMLElement | null = null;
  private breakBar: HTMLElement | null = null;
  private clock = new THREE.Clock();
  private overlay: HTMLElement;
  private statsEl: HTMLElement;
  private posEl: HTMLElement | null = null;
  private highlight: THREE.LineSegments;
  private rafId = 0;
  private currentHit: VoxelHit | null = null;
  private lighting!: LightingUniforms;
  private cascades!: SunCascades;
  private skyDome!: SkyDome;
  /** PMREM неба (IBL для PBR + MIS в SSGI) */
  private pmrem: THREE.PMREMGenerator | null = null;
  /** Куб неба для отражений воды: PMREM нельзя сэмплить как textureCube */
  private skyCubeRT: THREE.WebGLCubeRenderTarget | null = null;
  private skyCubeCam: THREE.CubeCamera | null = null;
  /** Препасс непрозрачной сцены для экранного преломления (half-res) */
  private refractRT: THREE.WebGLRenderTarget | null = null;
  private refractDepth: THREE.DepthTexture | null = null;
  private pmremScene: THREE.Scene | null = null;
  private pmremSky: SkyDome | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envTimer = 0;
  /** Пропуск препасса преломления в этом кадре (через кадр на слабых) */
  private refractSkip = false;
  /** Дальность, которую надо применить после перезагрузки мира */
  private pendingRenderDistance: number | null = null;
  /** Печка окружения отложена из-за тяжёлого кадра */
  private envPending = false;
  /** dt текущего кадра — нужен обёртке композера */
  private lastDt = 1 / 60;
  /** FSR-проходы (EASU+RCAS), если апскейлер включён */
  private fsrPass: EffectPass | null = null;
  /**
   * FSR 3.1 — чистый апскейлер (8 проходов). Отдельно от fsrPass (FSR 1):
   * пресеты используют fsr3, fsr1 остаётся как запасной путь и для сравнения.
   */
  private fsr3Upscaler: Fsr3Upscaler | null = null;
  private fsr3Pass: Fsr3Pass | null = null;
  /** Размер входа FSR 3.1 (разрешение рендера) */
  private fsr3RenderW = 1;
  private fsr3RenderH = 1;
  /** Карта глубины и векторы движения, которые читает FSR 3.1 */
  private fsr3Depth: THREE.Texture | null = null;
  private fsr3Motion: THREE.Texture | null = null;
  /** Переиспользуемая реактивная маска (сейчас нулевая, задел под будущее) */
  private fsr3Reactive: THREE.WebGLRenderTarget | null = null;
  /** Джиттер текущего кадра в пикселях рендера */
  private jitterPx: [number, number] = [0, 0];
  private jitterIndex = 0;
  /**
   * Собственный буфер сцены пониженного разрешения (FSR). Сцена идёт в него,
   * последний проход композера — EASU+RCAS на экран. Без этого FSR был
   * фикцией: буфер композера всегда равен drawing buffer, а «низкое
   * разрешение» реализовывалось через renderer.setPixelRatio, из-за чего
   * картинку растягивал браузер билинейно (мыло), а не EASU.
   */
  private sceneRT: THREE.WebGLRenderTarget | null = null;
  /** Сид текущего мира (для сохранений) */
  private worldSeed = SEED;
  /** Имя мира */
  private worldName = 'Мир';
  /** Сколько секунд игрок в мире */
  private playedSec = 0;
  /** Сколько блоков сломано — статистика мира */
  private brokenCount = 0;
  /** Скользящее среднее времени кадра, мс (для адаптивных решений) */
  private avgFrameMs = 16;
  private envSunDir = new THREE.Vector3(1e9, 0, 0);
  private composer: EffectComposer | null = null;
  private ssgiEffect: SSGICompat | null = null;
  /** Пассы, которые надо уметь гасить в рантайме (изоляция шума) */
  private ssaoPass: EffectPass | null = null;
  private traaPass: EffectPass | null = null;
  /** Что за пресет SSGI выбран и почему (в HUD/консоль) */
  private ssgiPresetNote = '';
  /** Ветер: сила, направление, порывы. Общий для мира/флоры/облаков */
  wind!: WindState;
  private dayTime = 0.31; // утро — длинные тени (Подшаг А)
  private frozenTime: number | null = null;
  /** ?cinematic=1 — камера едет по таймлайну из четырёх сцен (для финального ролика) */
  private cinematic: { startDayTime: number[]; shotStart: number[] } | null = null;
  private cinematicClock = 0;
  private cinematicImpulseDone = false;
  private cinematicScene = -1;
  /** Отладка раскадровки: ?cam=x,y,z,yaw,pitch — жёстко ставит камеру после кинематики */
  private debugCamPose: [number, number, number, number, number] | null = null;
  /** Ожидание стриминга не должно двигать кинематический таймлайн (см. __askaPump) */
  private cinematicPaused = false;
  /** Пропуск отрисовки: нужен только для прокачки стриминга без рендера */
  private skipRender = false;
  /** Holds simulation and the ordinary RAF tick while the truthful loading pump owns streaming/rendering. */
  private gameplayLoading = false;
  /** Отладка: не гонять таймлайн сцен, только поза камеры и время суток */
  private debugFree = false;
  private debugTod = 0.34;
  private drainStreaming = false;
  private elapsed = 0;
  /** FPS HUD (?fps=0 выключает; F3 сворачивает) */
  private fpsEl: HTMLElement | null = null;
  private fpsEnabled = true;
  private fpsVisible = true;
  private fpsTimer = 0;
  /**
   * Честный замер кадра. Раньше HUD считал среднее по dt, а dt приходил из
   * clock.getDelta() — на машине пользователя это давало «10 000 fps», т.е.
   * метрика врала и по ней нельзя было ничего оптимизировать. Теперь меряем
   * реальные интервалы между КАДРАМИ через performance.now() и показываем
   * медиану (устойчива к одиночным провалам) + 1% low по худшим кадрам.
   */
  private frameStamps: number[] = [];
  /** Unbounded only while an explicit benchmark capture is active; stores raw wall-clock intervals. */
  private frameCaptureSamples: number[] | null = null;
  private lastFrameStamp = 0;
  private frameTimes: number[] = [];
  /** ?bench=<scene>: накопление frame-times для scripts/bench.mjs */
  private benchTimes: number[] | null = null;
  private benchOrbit: { tx: number; ty: number; tz: number; radius: number; height: number; speed: number } | null = null;
  /** Динамика воды (мелкая вода SWE) + живое зеркало + шина всплесков */
  private water!: WaterDynamics;
  private waterSurface!: WaterSurface;
  private impacts!: WaterImpactSystem;
  private readonly tntFuses = new TntFuseManager();
  private blastEffects!: BlastEffects;
  /** At most TNT_MAX_ARMED events; editLog flips immediately, loaded voxels drain in bounded batches. */
  private blastQueue: Array<{ cells: Array<{ x: number; y: number; z: number }>; cursor: number }> = [];
  private tntStatusEl: HTMLElement | null = null;
  private waterBucketX = 1e9;
  private waterBucketZ = 1e9;
  private editBucket: Map<string, Array<{ y: number; id: number }>> | null = null;
  private editBucketSize = -1;
  /** Семплер колонок воды (передаётся в сим/зеркало) */
  private readonly waterColumnSampler = (wx: number, wz: number) => this.getWaterColumn(wx, wz);
  private readonly bgColor = new THREE.Color(LIGHTING.sky.nightHorizon);

  /** Текущие настройки графики (источник истины для всех переключателей) */
  settings: GraphicsSettings;
  /** Профилировщик кадра: время каждого прохода против бюджета */
  readonly profiler = new FrameProfiler();
  private readonly profiledPasses = new WeakSet<object>();
  /** Откуда взялся стартовый пресет — для меню */
  settingsSource = '';

  constructor(container: HTMLElement) {
    // --- Математическая валидация (консоль) ---
    runMesherTests();
    runTerrainTests();
    runPhase54Tests();
    runPhase545Tests();
    runPhase546Tests();

    // --- НАСТРОЙКИ ГРАФИКИ (Б-5) ---
    // Единый источник истины: localStorage → автоопределение по устройству.
    // URL-флаги (?ssgi=, ?msaa=...) ОСТАЮСЬ для отладки и записи роликов, но
    // теперь они лишь перекрывают настройки, а не являются единственным UI.
    const loaded = loadSettings();
    this.settings = loaded.settings;
    this.settingsSource = loaded.source;

    // --- Параметры качества из URL (нужны до создания renderer) ---
    const params0 = new URLSearchParams(window.location.search);
    // ??tier=low|medium|high|ultra — принудительный пресет для замеров.
    // Нужен до сборки композера: состав цепочки (SSGI/SSAO/velocity/normal,
    // HDR-буферы) решается один раз при создании, на лету не пересобирается.
    const tierParam = (params0.get('tier') ?? '').toLowerCase();
    if (tierParam === 'low' || tierParam === 'medium' || tierParam === 'high' || tierParam === 'ultra') {
      this.settings = applyTier(this.settings, tierParam);
    }
    const lightMode0 = (params0.get('light') ?? 'high').toLowerCase();
    const seedParam = Number(params0.get('seed'));
    const worldSeed = Number.isFinite(seedParam) && seedParam > 0 ? seedParam | 0 : SEED;

    // --- Renderer ---
    // preserveDrawingBuffer: без него toDataURL/скриншот из скриптов отдаёт
    // ПУСТОЙ кадр (буфер очищается после композита) — на этом молча ломались
    // проверки воды. Цена — лишний blit, на FPS не влияет заметно.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    // ACES делает цепочка EffectComposer (ToneMappingEffect) — рендереру не тон-мепить;
    // низкое качество (?light=low) — без композера: ACES на рендерере.
    this.renderer.toneMapping = lightMode0 === 'high' ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = LIGHTING.tone.exposure;
    // Холст — полное разрешение; пониженное разрешение сцены считает relayout()
    // (см. applyUpscaler: сцена идёт в буфер, FSR поднимает её до экрана).
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);
    this.profiler.attach(this.renderer as unknown as { getContext: () => WebGL2RenderingContext });
    // Один сброс счётчиков за кадр — иначе draw calls каждого прохода
    // затирают предыдущий и в отчёте появляется «draw 1».
    this.renderer.info.autoReset = false;

    // --- ASKA: освещение и параметры качества (Подшаг А) ---
    const params = params0;
    const lightMode = lightMode0;
    this.lighting = createLightingUniforms();
    this.lighting.uShadowsEnabled.value = lightMode === 'low' ? 0 : 1;
    // Плейсхолдер 1×1, чтобы sampler2D не был null до первого теневого прохода
    const placeholder = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    placeholder.needsUpdate = true;
    this.lighting.uShadowMap0.value = placeholder;
    this.lighting.uShadowMap1.value = placeholder;

    // --- Атлас + мир ---
    this.atlas = new TextureAtlas();
    this.terrain = new TerrainGenerator(worldSeed);
    // --- Ветер (Б-4): один набор униформ на мир, флору и облака ---
    this.wind = new WindState(createWindUniforms());
    this.wind.setWeather((params.get('weather') as 'calm' | 'breeze' | 'storm') ?? 'breeze');
    this.baseFogBeta = this.lighting.uFogBeta.value;
    this.weatherParticles = new WeatherParticles(this.scene, worldSeed);
    this.sakuraPetals = new SakuraPetals(this.scene, worldSeed);
    this.world = new World({
      atlasTexture: this.atlas.texture,
      atlasNormal: this.atlas.normalMap,
      atlasRough: this.atlas.roughMap,
      atlasUv: tileUv,
      fallback: (x, y, z) => this.terrain.blockAtWithTrees(x, y, z),
      // Сид приходит из меню (?seed=…); без него — константа для smoke-тестов
      seed: worldSeed,
      lightingUniforms: this.lighting,
      windUniforms: this.wind.uniforms,
      windEnabled: params.get('wind') !== '0',
      biomeTint: params.get('tint') !== '0',
      heightAt: (x, z) => this.terrain.groundHeightAt(x, z),
      seaLevel: 14,
    });
    // --- Stylized PBR: рельеф и шероховатость из карт атласа ---
    // ?pbr=0 — аварийный выключатель (плоский шейдинг, как до Б-3.4)
    {
      const pbrParam = new URLSearchParams(window.location.search).get('pbr');
      const mode = pbrParam === null ? 2 : Math.max(0, Math.min(2, Number(pbrParam) || 0));
      this.world.pbrMode.value = mode;
      const md = Number(params.get('matdebug'));
      this.world.matDebug.value = Number.isFinite(md) ? md : 0;
      this.world.normalStrength.value = mode > 0 ? 1.0 : 0.0;
    }

    // Отладочный параметр ?radius=N — уменьшить радиус рендера (для smoke/weak GPU)
    const radiusParam = Number(params.get('radius'));
    // Дальность: URL (?radius=) важнее настроек — это отладочный путь.
    const renderRadius =
      Number.isFinite(radiusParam) && radiusParam > 0 ? radiusParam : this.settings.renderDistance;
    this.chunkManager = new ChunkManager(this.world, worldSeed, renderRadius);
    // Правки блоков пересобираются в фоне; подлесок пересаживаем тем же путём,
    // что и при загрузке колонны (иначе трава остаётся висеть в воздухе).
    this.chunkManager.attachFloraRebuild(this.world);
    // Воркер правок создаём сразу: первый удар кирки не должен платить за
    // ленивое создание воркера и разогрев кода.
    this.world.warmEditWorker();
    // --- Подлесок (трава, цветы, кусты, грибы) ---
    // ?flora=0 — выключатель: нужен и для отладки, и для дешёвых прогонов
    // (без флоры кадр считается в разы быстрее на SwiftShader).
    if (params.get('flora') !== '0') {
      this.flora = new FloraLayer(this.lighting, this.terrain, worldSeed);
      this.chunkManager.flora = this.flora;
      this.scene.add(this.flora.group);
    }
    this.scene.add(this.world.group);

    // --- Отладочные режимы ?shot=… и ?time=… (детерминированные скриншоты) ---
    // ?bench=<forest|sunset|cave> — то же замороженное время + авто-орбита камеры (для npm run bench)
    const benchScene = params.get('bench');
    const shot = params.get('shot') ?? (benchScene === 'forest' || benchScene === 'sunset' || benchScene === 'cave' ? benchScene : null);
    const timeParam = params.get('time');
    this.drainStreaming = params.has('drain');
    // ?cam=x,y,z,yaw,pitch is a stable profiling/visual-review pose. Keep it
    // independent of ?cinematic so fixed-pose GPU runs do not advance an orbit.
    const cp = (params.get('cam') ?? '').split(',').map(Number);
    if (cp.length === 5 && cp.every((v) => Number.isFinite(v))) {
      this.debugCamPose = [cp[0], cp[1], cp[2], cp[3], cp[4]];
    }
    if (params.get('cinematic') === '1') {
      // Время суток по сценам: день → день → закат → закат
      this.cinematic = {
        startDayTime: [0.32, 0.60, 0.735, 0.745],
        shotStart: [0, 4, 7, 11],
      };
      this.dayTime = this.cinematic.startDayTime[0];
      this.frozenTime = this.dayTime;
      // ?framestart=N — начать таймлайн с кадра N. Нужно батчевой записи:
      // программный рендер не тянет 900 кадров за один заход, ролик снимается
      // по сценам, а стык батчей совпадает с естественной сменой сцены.
      const fs0 = Number(params.get('framestart') ?? 0);
      if (Number.isFinite(fs0) && fs0 > 0) this.cinematicClock = fs0 / 60;
    }
    if (timeParam !== null && Number.isFinite(Number(timeParam))) {
      this.frozenTime = ((Number(timeParam) % 1) + 1) % 1;
    } else if (shot === 'cave') {
      this.frozenTime = 0.52;
    } else if (shot === 'sunset') {
      this.frozenTime = 0.741; // солнце чуть выше горизонта — зарево
    } else if (shot === 'forest') {
      this.frozenTime = 0.31; // утро — длинный свет, вода блестит
    } else if (shot === 'river' || shot === 'bay') {
      this.frozenTime = 0.31;
    } else if (shot === 'sunsetoverlake') {
      this.frozenTime = 0.705; // золотой час: солнце ~12° над горизонтом — зарево и дорожка отблеска
    } else if (shot === 'gitest') {
      this.frozenTime = 0.31; // утро — яркая трава, камень в тени → отскок GI читается
    }
    if (this.frozenTime !== null) this.dayTime = this.frozenTime;

    let cameraPose: { pos: [number, number, number]; yaw: number; pitch: number } | null = null;
    if (shot === 'cave') {
      const floorY = Math.floor(this.terrain.heightAt(16, 16)) - 7;
      // Вырезаем пещеру 9×4×9 в камне и ставим Glowrock в торцевую стену
      for (let x = 12; x <= 20; x++) {
        for (let y = floorY; y <= floorY + 3; y++) {
          for (let z = 12; z <= 20; z++) {
            this.world.editLog.set(`${x},${y},${z}`, BlockId.Air);
          }
        }
      }
      this.world.editLog.set(`20,${floorY + 2},16`, BlockId.Glowrock);
      cameraPose = { pos: [13.5, floorY + 1.6, 16.5], yaw: -Math.PI / 2, pitch: 0.02 };
    } else if (shot === 'sunset') {
      // Обзор с высоты на запад: закат над миром, без вмешательства крон
      cameraPose = { pos: [16, 50, 76], yaw: Math.PI / 2, pitch: -0.02 };
    } else if (shot === 'forest') {
      // Низкий ракурс «в лесу»: камера на уровне глаз (1.7), а не на 8.5.
      // Прежние 8.5 ставили камеру ВЫШЕ крон кустарника, и вниз открывалась
      // не земля, а сплошная крыша листвы — она и читалась как «газон в звёздочках».
      const gy = Math.floor(this.terrain.heightAt(16, 62));
      cameraPose = { pos: [-24, gy + 1.7, 52], yaw: 0, pitch: -0.05 };
    } else if (shot === 'river') {
      // Восточное море: с западного берега на горы напротив, река спускается к воде
      cameraPose = { pos: [133, 22.5, 4], yaw: -1.25, pitch: -0.17 };
    } else if (shot === 'sunsetoverlake') {
      // Восточный край озера, взгляд на запад: закатное солнце над водой и отблеск
      cameraPose = { pos: [172, 21, -2.5], yaw: Math.PI / 2 + 0.10, pitch: -0.145 };
    } else if (shot === 'bay') {
      // Северо-западная бухта: река с гор впадает в большой водоём
      cameraPose = { pos: [-90, 25, -54], yaw: 0.43, pitch: -0.18 };
    } else if (shot === 'drops') {
      // Низкий ракурс на место падения выпавших предметов
      const gy = Math.floor(this.terrain.heightAt(16, 66));
      cameraPose = { pos: [16.5, gy + 4.6, 73.2], yaw: 0, pitch: -0.58 };
    } else if (shot === 'gitest') {
      // Каменная «полянка» 5×5 в траве на открытом месте — проверка отскока (зелёный → камень).
      // Каждая колонка ставится на свою высоту рельефа (террасированный мир).
      for (let x = 14; x <= 18; x++) {
        for (let z = 72; z <= 76; z++) {
          const cgy = Math.floor(this.terrain.heightAt(x, z));
          this.world.editLog.set(`${x},${cgy},${z}`, BlockId.Stone);
        }
      }
      let maxGy = 0;
      for (let x = 14; x <= 18; x++) {
        for (let z = 72; z <= 76; z++) {
          maxGy = Math.max(maxGy, Math.floor(this.terrain.heightAt(x, z)));
        }
      }
      cameraPose = { pos: [16.5, maxGy + 13, 74], yaw: 0, pitch: -1.15 };
    }

    // --- Отладочная камера вблизи ?closeup=1: смотрим на блоки у ног (оценка текстур/PBR) ---
    if (new URLSearchParams(window.location.search).has('closeup')) {
      const gx = 16, gz = 66;
      const gy = Math.floor(this.terrain.heightAt(gx, gz));
      cameraPose = { pos: [gx + 0.5, gy + 2.05, gz + 2.6], yaw: 0, pitch: -0.42 };
    }

    // --- Бенчмарк-орбита ?bench=<scene>: камера летит по кругу (20 с на круг) ---
    if (benchScene === 'forest' || benchScene === 'sunset' || benchScene === 'cave') {
      const gy = Math.floor(this.terrain.heightAt(16, 62));
      const floorY = Math.floor(this.terrain.heightAt(16, 16)) - 7;
      const orbit =
        benchScene === 'forest'
          ? { tx: 16, ty: gy + 2, tz: 62, radius: 12, height: gy + 10.5, speed: (2 * Math.PI) / 20 }
          : benchScene === 'sunset'
            ? { tx: 16, ty: 44, tz: 60, radius: 17, height: 49.5, speed: (2 * Math.PI) / 20 }
            : { tx: 16, ty: floorY + 2, tz: 16, radius: 3.1, height: floorY + 2.3, speed: (2 * Math.PI) / 20 };
      this.benchOrbit = orbit;
      this.benchTimes = [];
      this.drainStreaming = true;
    }

    // --- Scene / Camera ---
    this.scene.background = this.bgColor;
    this.scene.fog = null; // туман — аналитически в шейдере мира (Beer–Lambert + Henyey–Greenstein)

    // --- CSM-тени (2 каскада) + небесный купол ---
    this.cascades = new SunCascades();
    this.cascades.addToScene(this.scene);
    // Стандартные материалы (выпавшие предметы) освещаем настоящим солнцем:
    // мир рендерится собственным шейдером и от этих источников не зависит.
    this.cascades.lights[0].intensity = 1.15;
    this.cascades.lights[1].intensity = 0.35;
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.5));
    this.skyDome = new SkyDome(this.lighting, this.wind.uniforms);
    // ?clouds=off|low|high — качество облаков. В CI (SwiftShader) — low.
    {
      const cq = params.get('clouds') ?? 'high';
      this.skyDome.setCloudQuality(cq === 'off' ? 0 : cq === 'low' ? 1 : 2);
      // Быстрая подстройка формы облаков из URL — без пересборки
      const f = this.skyDome.setCloudTuning;
      f.call(this.skyDome, {
        base: Number(params.get('cloudbase') ?? NaN),
        top: Number(params.get('cloudtop') ?? NaN),
        coverage: Number(params.get('cloudcover') ?? NaN),
        density: Number(params.get('clouddensity') ?? NaN),
        scale: Number(params.get('cloudscale') ?? NaN),
      });
    }
    this.scene.add(this.skyDome.mesh);
    // Env-карта неба (PMREM) — PBR-отражения + MIS для SSGI
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmremScene = new THREE.Scene();
    // В env-карту облака не печём: это размыло бы отражения в кашу.
    this.pmremSky = new SkyDome(this.lighting);
    this.pmremSky.setCloudQuality(0);
    this.pmremScene.add(this.pmremSky.mesh);
    this.updateEnvironment();
    this.lighting.uShadowMatrix0.value = this.cascades.lights[0].shadow.matrix;
    this.lighting.uShadowMatrix1.value = this.cascades.lights[1].shadow.matrix;

    this.camera = new THREE.PerspectiveCamera(
      75,
      container.clientWidth / container.clientHeight,
      0.1,
      1000,
    );
    if (cameraPose) {
      this.camera.position.set(...cameraPose.pos);
      this.camera.rotation.order = 'YXZ';
      const yawP = Number(params.get('yaw'));
      const pitchP = Number(params.get('pitch'));
      const yaw = params.has('yaw') && Number.isFinite(yawP) ? yawP : cameraPose.yaw;
      const pitch = params.has('pitch') && Number.isFinite(pitchP) ? pitchP : cameraPose.pitch;
      this.camera.rotation.set(pitch, yaw, 0);
    } else {
      // Старт: над миром на высоте ~50, смотрим вперёд-вниз на рельеф
      this.camera.position.set(16, 50, 76);
      this.camera.lookAt(16, 2, 8);
    }

    // --- Динамика воды (SWE) + живое зеркало ---
    this.water = new WaterDynamics(this.waterColumnSampler, this.camera.position.x, this.camera.position.z, 96);
    this.waterSurface = new WaterSurface(this.water, this.lighting, worldSeed);
    // ЕДИНАЯ ВОДА: воксельные грани чанков рисуются тем же шейдером, что и
    // живое зеркало. Раньше это был отдельный MeshStandardMaterial — из-за
    // него в пруду появлялись заплаты «старой» воды.
    this.world.setFluidMaterial(this.waterSurface.makeVoxelMaterial());
    const wd = new URLSearchParams(window.location.search).get('waterdebug');
    if (wd !== null) {
      (this.waterSurface.material.uniforms.uDebugMode as { value: number }).value = Number(wd) || 0;
      const ws = this.waterSurface;
      (window as unknown as { __askaWater: typeof ws }).__askaWater = ws;
      (window as unknown as { __askaWorld: unknown }).__askaWorld = this.world;
      // DBG: сцена/камера/рендерер для диагностики (только с ?waterdebug)
      (window as unknown as { __askaDbg: unknown }).__askaDbg = {
        scene: this.scene, camera: this.camera, renderer: (this as unknown as { renderer?: unknown }).renderer,
        waterSurface: this.waterSurface, world: this.world,
      };
    }
    this.waterSurface.rebuild(this.waterColumnSampler);
    this.scene.add(this.waterSurface.mesh);
    this.impacts = new WaterImpactSystem(
      (x, z) => {
        const base = this.water.waterTopAt(x, z);
        if (base === null) return null;
        const eta = this.water.surfaceHeightAt(x, z) ?? 0;
        return base + eta;
      },
      (x, z) => this.terrain.groundHeightAt(Math.floor(x), Math.floor(z)) + 1,
    );
    // Любой всплеск (T, позже стрелы/динамит) — один канал в SWE
    this.impacts.onImpact = (ev) => {
      this.water.applyImpulse(ev.x, ev.z, ev.energy, ev.radius);
      // Пена кругов: запоминаем точку удара и запускаем «возраст» с нуля.
      // Дальше круги расходятся в шейдере от этого центра.
      const u = this.waterSurface.material.uniforms;
      (u.uImpulseCenter.value as THREE.Vector2).set(ev.x, ev.z);
      u.uImpulseAge.value = 0;
      u.uImpulseStrength.value = Math.min(1.0, 0.5 + ev.energy * 0.45);
    };
    this.scene.add(this.impacts.group);
    this.blastEffects = new BlastEffects(this.scene);

    // --- Тени: применяем пресет сразу, до первого кадра/создания WebGL targets ---
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.applyShadowQuality(this.settings.shadowMapSize, this.settings.shadowCascades);

    // --- Постобработка (high): линейный HDR → SSGI → SSAO → TRAA → экспозиция/ACES ---
    // Рендерер не тон-мепит (NoToneMapping): ToneMappingEffect делает ACES в конце цепочки.
    // Velocity/Normal проходы нужны SSGI (лучи + темпоральный репроекшн), SSAO и TRAA.
    // Постобработка: собирается по текущим настройкам (см. buildComposer)
    this.buildComposer();

    // Первичная раскладка: размер буфера сцены зависит от пресета и
    // апскейлера, поэтому считаем её после сборки композера.
    this.relayout();
    this.applyUpscaler(this.settings);

    // --- Подсветка блока под прицелом ---
    const hlGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002));
    const hlMat = new THREE.LineBasicMaterial({ color: 0x000000 });
    this.highlight = new THREE.LineSegments(hlGeo, hlMat);
    this.highlight.visible = false;
    this.scene.add(this.highlight);

    // --- Player ---
    this.player = new PlayerController(this.camera, this.renderer.domElement);
    // Коллизии: контроллер спрашивает мир про твёрдость и воду. Вода —
    // отдельный запрос: в неё можно входить, но не «сквозь всё» как раньше.
    this.player.setWorld(
      (x, y, z) => isSolidForCollision(blockIdOf(this.world.getBlockWorld(x, y, z))),
      (x, y, z) => blockIdOf(this.world.getBlockWorld(x, y, z)) === BlockId.Water,
    );
    // Спавн на поверхность, а не в воздухе: пользователь на тесте летал над
    // миром и не мог проверить воду/коллизии.
    if (!cameraPose) {
      // СПАВН НА СУШЕ У ВОДЫ. Раньше старт был «где попало» и на деле
      // оказывался прямо в пруду (ground 18, water 19) — игрок открывал
      // глаза под водой. Теперь ищем сухую колонку с водой в 12–26 блоках
      // и разворачиваем камеру в её сторону: первое, что видно — вода.
      const found = this.findSpawnSpot();
      this.player.teleport(found.x + 0.5, found.ground + 1, found.z + 0.5);
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.set(-0.12, found.yaw, 0);
    }

    // --- Инвентарь и добыча (Подшаг Б-1) ---
    this.inventoryScreen = new InventoryScreen(document.body);
    this.inventoryScreen.onToggle = (open) => {
      this.inventoryOpen = open;
      if (open) {
        // Выходим из pointer lock, чтобы кликать по слотам
        if (document.pointerLockElement) document.exitPointerLock();
        this.overlay.classList.add('hidden');
      } else if (!this.player.isLocked) {
        this.overlay.classList.remove('hidden');
      }
      this.cancelBreak();
      // Роутер ввода должен знать, что инвентарь открылся/закрылся, иначе
      // следующий Esc «съест» нажатие (было: Esc в инвентаре закрывал его,
      // а пауза требовала второго нажатия).
      this.inputRouter?.noteInventoryChange(open);
    };
    // Fresh-world inventory and hotbar intentionally start empty. Players can
    // punch wood by hand, turn logs into planks, and progress from zero items.
    this.inventoryScreen.onCraft = () => this.playCraft();
    this.player.setArmor(
      () => this.inventoryScreen.inventory.getArmorDefense(),
      () => { this.inventoryScreen.inventory.damageArmor(1); this.inventoryScreen.renderAll(); },
    );
    this.player.onHealthChange = (health, max) => this.updateHealthHud(health, max);
    this.updateHealthHud(this.player.health, this.player.maxHealth);

    this.drops = new ItemEntities();
    this.drops.setAtlas(this.atlas.texture);
    this.scene.add(this.drops.mesh);
    this.inventoryScreen.onOverflow = (id, count, durability) => {
      const p = this.camera.position;
      this.drops.spawn(id, p.x + 0.4, p.y - 0.35, p.z, count, durability);
    };
    this.crack = new CrackOverlay();
    this.scene.add(this.crack.mesh);
    this.breakFill = document.getElementById('break-fill');
    this.breakBar = document.getElementById('break-progress');

    // Отладочные сценарии для скриншотов: заполненный инвентарь / лежащий дроп
    const shotMode = params.get('shot');
    if (shotMode === 'stock') {
      this.inventoryScreen.addItem(BlockId.Stone, 64);
      this.inventoryScreen.addItem(BlockId.Dirt, 47);
      this.inventoryScreen.addItem(BlockId.Grass, 12);
      this.inventoryScreen.addItem(BlockId.Log, 33);
      this.inventoryScreen.addItem(BlockId.Planks, 5);
      this.inventoryScreen.addItem(BlockId.Sand, 64);
      this.inventoryScreen.addItem(BlockId.Glowrock, 8);
    } else if (shotMode === 'drops') {
      const gy = Math.floor(this.terrain.heightAt(16, 66));
      this.drops.spawn(BlockId.Cobble, 13.5, gy + 2.5, 66, 2);
      this.drops.spawn(BlockId.IronOre, 15.5, gy + 3.5, 63.5, 1);
      this.drops.spawn(BlockId.Glowrock, 17.5, gy + 4.5, 65, 1);
      this.drops.spawn(BlockId.Log, 19.5, gy + 3.0, 67.5, 1);
      this.drops.spawn(BlockId.CoalOre, 15.0, gy + 2.0, 69.5, 3);
      this.drops.spawn(BlockId.Planks, 18.0, gy + 2.8, 63.0, 1);
    }

    // --- UI ---
    this.overlay = document.getElementById('lock-overlay')!;
    this.statsEl = document.getElementById('stats')!;
    this.posEl = document.getElementById('pos');
    this.tntStatusEl = document.getElementById('tnt-status');
    this.overlay.addEventListener('click', () => this.player.lock());
    this.player.controls.addEventListener('lock', () => this.overlay.classList.add('hidden'));
    this.player.controls.addEventListener('unlock', () => {
      document.getElementById('help-panel')?.classList.add('hidden');
      // Оверлей-подсказка нужна только в отладочных режимах (без меню).
      // В обычной игре потерю lock обрабатывает InputRouter: он открывает
      // паузу, и оверлей поверх меню выглядел бы мусором.
      if (this.inputRouter) return;
      if (!this.inventoryOpen) this.overlay.classList.remove('hidden');
    });
    window.addEventListener('keydown', (e) => {
      if (this.gameplayLoading) return;
      if (e.code === 'KeyH' && !this.inventoryOpen) {
        e.preventDefault();
        document.getElementById('help-panel')?.classList.toggle('hidden');
        this.cancelBreak();
      }
      if (e.code === 'KeyE') {
        e.preventDefault();
        this.inventoryScreen.toggle();
      }
      // Esc здесь НЕ обрабатываем: этим занимается единый InputRouter
      // (src/engine/InputRouter.ts). Раньше тут был второй обработчик, и
      // порядок срабатывания с main.ts решал, откроется пауза или нет.
    });

    // --- Редактирование: ЛКМ — сломать, ПКМ — поставить выбранный блок ---
    this.renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
    this.renderer.domElement.addEventListener('mousedown', (e) => {
      if (this.gameplayLoading || !this.player.isLocked || this.inventoryOpen) return;
      if (e.button === 0) { if (!this.useSelectedWeapon()) this.startBreak(); }
      else if (e.button === 2) { if (!this.interactStation() && !this.igniteTargetTnt() && !this.eatSelectedFood() && !this.useTargetBlock()) this.placeBlock(); }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.cancelBreak();
    });

    window.addEventListener('resize', () => this.onResize());

    // --- HUD: счётчик FPS (?fps=0 выключает; F3 сворачивает/показывает) ---
    this.fpsEl = document.getElementById('fps');
    if (params.get('fps') === '0') {
      this.fpsEnabled = false;
      this.fpsEl?.classList.add('hidden');
    }
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3') {
        e.preventDefault();
        if (!this.fpsEnabled || !this.fpsEl) return;
        this.fpsVisible = !this.fpsVisible;
        this.fpsEl.classList.toggle('hidden', !this.fpsVisible);
      }
    });
    // Отладочный инструмент: T — сбросить сферу-импульс в первую водную колонку
    // вдоль луча прицела (12–70 м) — падение, всплеск, расходящиеся кольца
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyT') return;
      e.preventDefault();
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      const cam = this.camera.position;
      let target: { x: number; z: number; sy: number; depth: number } | null = null;
      for (let d = 12; d <= 70; d += 1) {
        const px = cam.x + dir.x * d;
        const pz = cam.z + dir.z * d;
        const col = this.getWaterColumn(px, pz);
        if (!col) continue;
        const eta = this.water.surfaceHeightAt(px, pz) ?? 0;
        const sy = col.top + 1 + eta;
        if (sy >= cam.y + 1) continue; // луч ещё над водой, но выше камеры — пропускаем
        if (!target || col.depth > target.depth) {
          target = { x: px, z: pz, sy, depth: col.depth };
        }
      }
      if (target) {
        // Сфера над серединой воды: падение ~1.8 с — кольца успевают пойти
        this.impacts.spawnSphere(
          new THREE.Vector3(target.x, target.sy + 16, target.z),
          new THREE.Vector3(dir.x * 2.2, 0, dir.z * 2.2),
          'debug-sphere',
        );
      } else {
        const pos = cam.clone().addScaledVector(dir, 13);
        pos.y = Math.max(pos.y + 22, 30);
        this.impacts.spawnSphere(pos, new THREE.Vector3(dir.x * 3, 0, dir.z * 3), 'debug-sphere');
      }
    });
    // Хэндл для scripts/bench.mjs: сброс и выгрузка накопленных frame-times
    (window as unknown as { __askaFpsReset?: () => void }).__askaFpsReset = () => {
      this.benchTimes = [];
    };
    (window as unknown as { __askaFpsSnapshot?: () => { times: number[] } }).__askaFpsSnapshot = () => ({
      times: this.benchTimes ? this.benchTimes.slice() : [],
    });
    // Wall-clock frame samples (unclamped), separate from simulation dt which
    // is capped at 100 ms and therefore cannot be used as an FPS benchmark.
    const fpsDebug = window as unknown as {
      __askaFrameTimeReset?: () => void;
      __askaFrameTimeSnapshot?: () => { times: number[]; captureActive: boolean };
      __askaFrameTimeStop?: () => { times: number[] };
    };
    fpsDebug.__askaFrameTimeReset = () => {
      this.frameStamps = [];
      this.frameCaptureSamples = [];
      this.lastFrameStamp = performance.now();
      this.profiler.resetWindow();
    };
    fpsDebug.__askaFrameTimeSnapshot = () => ({
      times: (this.frameCaptureSamples ?? this.frameStamps).slice(),
      captureActive: this.frameCaptureSamples !== null,
    });
    fpsDebug.__askaFrameTimeStop = () => {
      const times = (this.frameCaptureSamples ?? this.frameStamps).slice();
      this.frameCaptureSamples = null;
      return { times };
    };

    // Отладочный хэндл (используется smoke-тестом для детерминированной камеры)
    (window as unknown as { __game?: Game }).__game = this;
    (window as unknown as { __askaItemIconCacheIds?: () => number[] }).__askaItemIconCacheIds = () => cachedIconIds();

    this.updateStats();
  }

  /**
   * ПРИМЕНИТЬ НАСТРОЙКИ НА ЛЕТУ (Б-5).
   *
   * Что можно менять без перезагрузки страницы:
   *   • разрешение рендера / renderScale / апскейл — пересчёт буферов;
   *   • туман, облака, плотность флоры, отражения воды;
   *   • SSGI/SSAO/SMAA — включение/выключение проходов;
   *   • тени — размер карт и число каскадов;
   *   • HDR-буферы композера.
   *
   * Что НЕЛЬЗЯ на лету (честно): смена дальности прорисовки требует
   * пересборки/выгрузки чанков — делаем через пересоздание ChunkManager,
   * и пресет с другой дальностью применяется с короткой паузой (см. ниже).
   */
  applySettings(next: GraphicsSettings): void {
    const prev = this.settings;
    this.settings = next;
    saveSettings(next);

    // --- разрешение рендера ---
    if (
      prev.renderScale !== next.renderScale ||
      prev.upscaler !== next.upscaler ||
      prev.upscaleRatio !== next.upscaleRatio
    ) {
      this.relayout();
    }

    // --- эффекты постобработки ---
    // СОСТАВ ЦЕПОЧКИ ЗАВИСИТ ОТ ПРЕСЕТА: SSGI ≠ 'off' требует velocity-прохода,
    // SSAO — normal-прохода. Включить «на лету» проход, которого нет в
    // композере, невозможно, поэтому при смене пресета цепочка
    // пересобирается целиком (кэш шейдеров у three делает это дешёвым после
    // первого раза). Иначе настройка «SSGI: ВКЛ» в меню ничего не меняла —
    // ровно на это и указывал аудит.
    if (prev.tier !== next.tier || prev.ssgi !== next.ssgi || prev.ssao !== next.ssao) {
      this.buildComposer();
    } else {
      this.setEffectEnabled('ssgi', next.ssgi !== 'off');
      this.setEffectEnabled('ssao', this.effectiveSsaoEnabled(next));
    }
    this.setEffectEnabled('traa', false);
    this.setEffectEnabled('smaa', next.smaa);

    // --- плотность флоры ---
    if (prev.floraDensity !== next.floraDensity && this.flora) {
      this.flora.setDensity(next.floraDensity);
    }

    // --- вода ---
    this.waterSurface?.setReflectionEnabled?.(next.waterReflections);
    this.waterSurface?.setWaveQuality?.(next.waterQuality);

    // --- облака ---
    // Облака: 0 — без облаков, 1 — дешёвый слой, 2 — полный
    this.skyDome?.setCloudQuality(next.clouds ? (next.tier === 'low' ? 1 : 2) : 0);

    // --- тени ---
    if (prev.shadowMapSize !== next.shadowMapSize || prev.shadowCascades !== next.shadowCascades) {
      this.applyShadowQuality(next.shadowMapSize, next.shadowCascades);
    }

    // --- дальность: требует перезагрузки мира, поэтому честно сообщаем ---
    if (prev.renderDistance !== next.renderDistance) {
      this.pendingRenderDistance = next.renderDistance;
    }

    // --- апскейлер ---
    this.applyUpscaler(next);

    // Обновить окружение (куб воды зависит от размера на низких)
    this.updateEnvironment(true);
  }

  /** Включить/выключить проход композера по имени эффекта */
  private setEffectEnabled(kind: 'ssgi' | 'ssao' | 'traa' | 'smaa', on: boolean): void {
    const passes = this.composer?.passes ?? [];
    for (const p of passes) {
      const eff = (p as unknown as { effects?: Array<{ constructor: { name: string } }> }).effects;
      if (!eff) continue;
      const name = eff.map((e) => e.constructor.name).join(' ');
      const hit =
        (kind === 'ssgi' && /Ssgi/i.test(name)) ||
        (kind === 'ssao' && /SSAO|Ssao/i.test(name)) ||
        (kind === 'traa' && /TRAA|Traa/i.test(name)) ||
        (kind === 'smaa' && /SMAA|Smaa/i.test(name));
      if (hit) (p as unknown as { enabled: boolean }).enabled = on;
    }
    // Запоминаем намерение: пересоздание композера подхватит его
    if (kind === 'ssao' && this.ssaoPass) this.ssaoPass.enabled = on;
    if (kind === 'traa' && this.traaPass) this.traaPass.enabled = on;
  }

  /** Теневые карты: размер и число каскадов */
  private applyShadowQuality(size: number, cascades: 0 | 1 | 2): void {
    // ?shadowmax=1024 — ограничитель для headless-замеров: софтверный
    // рендер (SwiftShader) на карте 4096² роняет процесс по памяти, а нам
    // нужно снять инвентарь цепочки, где размер карты роли не играет.
    const cap = Number(new URLSearchParams(window.location.search).get('shadowmax'));
    if (Number.isFinite(cap) && cap > 0) size = Math.min(size, cap);
    this.cascades?.setShadowQuality(size, cascades as 0 | 1 | 2);
    this.renderer.shadowMap.enabled = cascades > 0;
  }

  /**
   * Апскейлер: доля разрешения сцены. Истина живёт здесь, а не в меню —
   * меню только выставляет настройки. 1 = полноэкранное разрешение.
   */
  private upscaleRatioOf(s: GraphicsSettings): number {
    const on = s.upscaler !== 'off' && s.upscaleRatio < 0.99;
    return on ? Math.max(0.5, Math.min(1, s.upscaleRatio)) : 1;
  }

  /** Пересчитать размер сцены и буферов композера под текущий пресет */
  private relayout(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio, 2);
    const ratio = this.upscaleRatioOf(this.settings);
    // Холст ВСЕГДА в полном разрешении: FSR поднимает картинку до него, и
    // только потом рисуется DOM-интерфейс — текст UI не проходит через
    // апскейлер, он остаётся пиксель-в-пиксель.
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    const bw = Math.max(2, Math.round(w * dpr * this.settings.renderScale * ratio));
    const bh = Math.max(2, Math.round(h * dpr * this.settings.renderScale * ratio));
    if (ratio === 1) {
      this.sceneRT?.dispose();
      this.sceneRT = null;
    } else if (!this.sceneRT) {
      this.sceneRT = new THREE.WebGLRenderTarget(bw, bh, {
        type: this.composer ? (this.composer as unknown as { inputBuffer: THREE.WebGLRenderTarget }).inputBuffer.texture.type : THREE.UnsignedByteType,
        depthBuffer: true,
        samples: 0,
      });
      this.sceneRT.texture.colorSpace = THREE.NoColorSpace;
    } else if (this.sceneRT.width !== bw || this.sceneRT.height !== bh) {
      this.sceneRT.setSize(bw, bh);
    }
    this.resizeComposerBuffers(bw, bh);
    this.applyUpscalerUniforms();
    if (this.fsr3Pass) this.syncFsr3Sizes();
  }

  /**
   * Размер буферов композера. ВАЖНО: нельзя звать `composer.setSize(bw, bh)`
   * с уменьшенным размером — EffectComposer внутри вызывает
   * `renderer.setSize()`, и холст съёживается до буфера сцены (проверено:
   * canvas 643×362 при окне 1280×720, то есть апскейла не было вообще).
   * Поэтому масштабируем буферы и проходы сами, холст оставляем полным.
   */
  private resizeComposerBuffers(bw: number, bh: number): void {
    const c = this.composer as unknown as {
      inputBuffer?: THREE.WebGLRenderTarget;
      outputBuffer?: THREE.WebGLRenderTarget;
      depthRenderTarget?: THREE.WebGLRenderTarget | null;
      passes?: Array<{ setSize: (w: number, h: number) => void }>;
    } | null;
    if (!c) return;
    c.inputBuffer?.setSize(bw, bh);
    c.outputBuffer?.setSize(bw, bh);
    c.depthRenderTarget?.setSize(bw, bh);
    for (const p of c.passes ?? []) p.setSize(bw, bh);
  }

  /** Размер входа/выхода FSR-прохода — после каждого изменения геометрии */
  private applyUpscalerUniforms(): void {
    if (!this.fsrPass || !this.sceneRT) return;
    const dpr = Math.min(window.devicePixelRatio, 2);
    const outW = Math.round(window.innerWidth * dpr);
    const outH = Math.round(window.innerHeight * dpr);
    for (const e of (this.fsrPass as unknown as { effects: unknown[] }).effects) {
      const u = (e as unknown as { uniforms: Map<string, THREE.Uniform> }).uniforms;
      u.get('uOutputSize')?.value.set(outW, outH);
      u.get('uInputSizeInv')?.value.set(1 / this.sceneRT.width, 1 / this.sceneRT.height);
    }
  }

  /**
   * Пересборка хвоста цепочки под апскейлер. Порядок важен: тон-маппинг и
   * SMAA должны работать в РАЗРЕШЕНИИ СЦЕНЫ (до EASU), иначе резкость RCAS
   * размазывается по уже сглаженному кадру, а SMAA считает края по
   * апскейленным пикселям. Финальный проход EASU+RCAS пишет прямо в экран.
   */
  private applyUpscaler(settings: GraphicsSettings): void {
    // FSR 3.1 и FSR 1 взаимоисключающие: у них разная суть (темпоральный
    // накопитель против пространственного фильтра), и цепочка должна
    // содержать ровно один финальный апскейл.
    this.applyFsr3(settings);
    const want = settings.upscaler === 'fsr1' && this.upscaleRatioOf(settings) < 1;
    const c = this.composer ? (this.composer as unknown as { passes: unknown[] }) : null;
    if (!c) return;
    const already = !!this.fsrPass;
    if (want === already) {
      this.applyUpscalerUniforms();
      return;
    }
    // renderToScreen принадлежит последнему включённому проходу
    if (!c) return;
    const list = c.passes as Array<{ name?: string; enabled: boolean; rtt: boolean }>;
    const lastEnabled = [...list].reverse().find((p) => p.enabled);
    if (want) {
      if (lastEnabled) lastEnabled.rtt = true;
      const easu = new FsrEasuEffect(new THREE.Vector2(1, 1), new THREE.Vector2(1, 1));
      const rcas = new FsrRcasEffect(new THREE.Vector2(1, 1), 0.25);
      this.fsrPass = new EffectPass(this.camera, easu, rcas);
      this.fsrPass.name = 'fsr';
      (this.fsrPass as unknown as { rtt: boolean }).rtt = false; // пишем в экран
      this.composer!.addPass(this.fsrPass);
    } else {
      this.composer!.removePass(this.fsrPass!);
      this.fsrPass = null;
      if (lastEnabled) lastEnabled.rtt = false;
    }
    this.relayout();
  }

  /**
   * ПОДКЛЮЧЕНИЕ FSR 3.1.
   *
   * Отличия от FSR 1 (и то, ради чего возились):
   *   • кадр рендерится в МЕНЬШЕМ разрешении и с субпиксельным джиттером —
   *     джиттер даёт информацию о краях на уровне долей пикселя;
   *   • история копится по векторам движения: статичная картинка накапливает
   *     детализацию сверх разрешения рендера (это и есть главный выигрыш
   *     качества против FSR 1 при том же 0.5 масштабе);
   *   • RCAS в выходном разрешении доводит резкость, не размывая блоки.
   *
   * ЧЕСТНОЕ ОГРАНИЧЕНИЕ: векторы движения и глубина берутся из
   * VelocityDepthNormalPass (realism-effects). Если пресет его не создаёт,
   * FSR 3.1 переключается в чисто пространственный режим (история
   * сбрасывается каждый кадр) — картинка остаётся корректной, но без
   * темпорального накопления. Именно поэтому на всех пресетах с FSR 3.1
   * ниже включено создание velocity-пасса.
   */
  private applyFsr3(settings: GraphicsSettings): void {
    const want = settings.upscaler === 'fsr3' && this.upscaleRatioOf(settings) < 1;
    if (want && !this.fsr3Pass) {
      // FSR 1 убираем: два апскейла в одной цепочке = двойное размытие
      if (this.fsrPass) {
        this.composer?.removePass(this.fsrPass);
        this.fsrPass = null;
      }
      this.fsr3Upscaler = new Fsr3Upscaler({
        ratio: settings.upscaleRatio,
        historyStrength: 0.9,
        sharpness: 0.3,
      });
      this.fsr3Pass = new Fsr3Pass(this.fsr3Upscaler);
      // Последний проход цепочки пишет в экран; всё до него — в буферы
      for (const p of this.composer?.passes ?? []) {
        (p as unknown as { renderToScreen?: boolean }).renderToScreen = false;
      }
      this.composer?.addPass(this.fsr3Pass);
    } else if (!want && this.fsr3Pass) {
      this.composer?.removePass(this.fsr3Pass);
      this.fsr3Upscaler?.dispose();
      this.fsr3Upscaler = null;
      this.fsr3Pass = null;
    }
    if (this.fsr3Pass) this.syncFsr3Sizes();
  }

  /** Размеры входа/выхода FSR 3.1 и буферов, которые он читает */
  private syncFsr3Sizes(): void {
    if (!this.fsr3Upscaler || !this.fsr3Pass) return;
    const dpr = Math.min(window.devicePixelRatio, 2);
    const outW = Math.round(window.innerWidth * dpr);
    const outH = Math.round(window.innerHeight * dpr);
    const ratio = this.upscaleRatioOf(this.settings);
    const rw = Math.max(2, Math.round(outW * ratio));
    const rh = Math.max(2, Math.round(outH * ratio));
    this.fsr3RenderW = rw;
    this.fsr3RenderH = rh;
    this.fsr3Upscaler.setSize(rw, rh, outW, outH);
  }

  /**
   * ДЖИТТЕР ПРОЕКЦИИ — сердце темпорального апскейлера.
   *
   * Последовательность Холтона (2,3) на 32 фазы: каждая фаза смещает камеру
   * на доли пикселя, накопитель складывает фазы в историю, и в сумме
   * получается выборка «между пикселями». ВАЖНО: джиттер живёт в проекционной
   * матрице, поэтому его НЕЛЬЗЯ применять к векторам движения — иначе
   * репроекция уедет на величину джиттера и картинка «поплывёт».
   */
  private applyJitter(): void {
    if (!this.fsr3Pass) return;
    const [jx, jy] = haltonJitter(this.jitterIndex);
    this.jitterIndex = (this.jitterIndex + 1) % 32;
    this.jitterPx = [jx, jy];
    // Смещение в NDC: 2·доля_пикселя → координаты клипа
    const offX = (jx * 2) / this.fsr3RenderW;
    const offY = (jy * 2) / this.fsr3RenderH;
    this.camera.projectionMatrix.elements[8] += offX;
    this.camera.projectionMatrix.elements[9] += offY;
    // inverse НЕ трогаем: three пересчитает её при следующем обновлении матриц,
    // а шейдеры используют projectionMatrixInverse только в эффектах, которые
    // и так работают в разрешении рендера.
  }

  /** Копия матрицы проекции без джиттера — для подачи в velocity-проход */
  private unjitterProjection: THREE.Matrix4 | null = null;

  private clearJitter(): void {
    if (!this.fsr3Pass) return;
    if (!this.unjitterProjection) this.unjitterProjection = new THREE.Matrix4();
    // Восстанавливаем чистую проекцию из параметров камеры
    this.camera.updateProjectionMatrix();
  }

  /** API для меню: смена пресета целиком */
  setQualityTier(tier: 'low' | 'medium' | 'high' | 'ultra'): void {
    this.applySettings(applyTier(this.settings, tier));
  }

  /** Дальность, ожидающая перезагрузки мира */
  get pendingDistance(): number | null {
    return this.pendingRenderDistance;
  }

  /** Suspend simulation and input while the loading renderer advances chunks. */
  setGameplayLoading(loading: boolean): void {
    this.gameplayLoading = loading;
    this.player.setInputEnabled(!loading);
    if (loading) {
      this.cancelBreak();
      document.getElementById('help-panel')?.classList.add('hidden');
      this.overlay?.classList.add('hidden');
    }
  }

  /** Called synchronously from the Play click, before storage/worker awaits. */
  requestPointerLockFromGesture(): Promise<boolean> {
    try {
      const request = this.renderer.domElement.requestPointerLock();
      if (request && typeof request.then === 'function') {
        return request.then(() => true).catch(() => false);
      }
      return Promise.resolve(document.pointerLockElement === this.renderer.domElement);
    } catch {
      // The non-modal in-game hint covers browsers that reject the request.
      return Promise.resolve(false);
    }
  }

  /**
   * Load a frozen render-distance target using real worker/applied states.
   * 100% is reserved for every target column being applied plus 20 actual
   * post-ready renderer frames; a timeout can only yield partial or blocked.
   */
  async warmupWorld(
    onProgress: (snapshot: LoadingProgressSnapshot) => void,
    maxMs = 25000,
  ): Promise<WorldWarmupResult> {
    const started = performance.now();
    const p = this.camera.position;
    this.chunkManager.beginInitialLoad(Math.floor(p.x / CHUNK_SIZE), Math.floor(p.z / CHUNK_SIZE), p.x, p.z);
    const warmupRequired = 20;
    let warmupFrames = 0;
    let lastPublishedAt = -Infinity;
    let lastPercent = 0;
    let lastSnapshot: LoadingProgressSnapshot | null = null;

    const biomeStyle: Record<LoadingMapColumn['biome'], { label: string; color: string }> = {
      temperate: { label: 'Трава / лес', color: UI_BIOME_COLORS.temperate },
      taiga: { label: 'Тайга', color: UI_BIOME_COLORS.taiga },
      desert: { label: 'Пустыня', color: UI_BIOME_COLORS.desert },
      savanna: { label: 'Саванна', color: UI_BIOME_COLORS.savanna },
      asian: { label: 'Азиатский край', color: UI_BIOME_COLORS.asian },
      rainbow: { label: 'Радужный край', color: UI_BIOME_COLORS.rainbow },
      stone: { label: 'Камень', color: UI_BIOME_COLORS.stone },
      snow: { label: 'Снег', color: UI_BIOME_COLORS.snow },
      sand: { label: 'Песок', color: UI_BIOME_COLORS.sand },
      water: { label: 'Вода', color: UI_BIOME_COLORS.water },
    };
    const biomeVisualCache = new Map<string, { biome: LoadingMapColumn['biome']; biomeLabel: string; color: string }>();

    const makeSnapshot = (phaseOverride?: LoadingPhase, labelOverride?: string): LoadingProgressSnapshot => {
      const load = this.chunkManager.getInitialLoadProgress();
      const fullReady = load.total > 0 && load.applied === load.total && load.failed === 0;
      const safeReady = load.safeTotal > 0 && load.safeApplied === load.safeTotal;
      const elapsedMs = performance.now() - started;
      let percent = estimateLoadingPercent({
        planned: load.total,
        pending: load.pending,
        inflight: load.inflight,
        workerCompleted: load.workerCompleted,
        applied: load.applied,
        fullReady,
        warmupFrames,
        warmupRequired,
        completionConfirmed: phaseOverride === 'ready',
      });
      // Keep the visual estimate steady if a failed worker attempt is retried;
      // the separate counters continue to report the real lifecycle.
      if (phaseOverride !== 'ready') percent = Math.max(lastPercent, percent);
      lastPercent = percent;

      const phase: LoadingPhase = phaseOverride ?? (
        load.pending + load.inflight > 0 ? 'generating'
          : load.workerCompleted > 0 ? 'applying'
            : fullReady ? (warmupFrames < warmupRequired ? 'warmup' : 'ready')
              : 'generating'
      );
      const phaseLabel = labelOverride ?? (
        phase === 'generating' ? `Генерация колонок · ${load.applied}/${load.total} применено`
          : phase === 'applying' ? `Построение и применение мешей · ${load.workerCompleted} готовы к применению`
            : phase === 'warmup' ? `Прогрев рендерера · ${Math.min(warmupFrames, warmupRequired)}/${warmupRequired} кадров`
              : phase === 'background' ? 'Безопасная область готова · остальной мир продолжит загружаться в фоне'
                : phase === 'error' ? 'Область появления не готова · загрузку можно повторить'
                  : 'Готово'
      );
      const columns: LoadingMapColumn[] = load.columns.map((column) => {
        const key = `${column.cx},${column.cz}`;
        let visual = biomeVisualCache.get(key);
        if (!visual) {
          const wx = column.cx * CHUNK_SIZE + CHUNK_SIZE / 2;
          const wz = column.cz * CHUNK_SIZE + CHUNK_SIZE / 2;
          const x = Math.floor(wx), z = Math.floor(wz);
          const sample = biomeAt(wx, wz, this.worldSeed, SEA_LEVEL);
          const ground = this.terrain.groundHeightAt(x, z);
          const waterTop = this.terrain.waterLevelAt(x, z);
          const surfaceY = Math.max(ground, waterTop);
          const surface = this.terrain.baseBlockAt(x, surfaceY, z);
          const biome: LoadingMapColumn['biome'] = surface === BlockId.Snow || surface === BlockId.SnowGrass || surface === BlockId.Ice
            ? 'snow'
            : surface === BlockId.Stone || surface === BlockId.Gravel
              ? 'stone'
              : surface === BlockId.Sand
                ? 'sand'
                : surface === BlockId.Water
                  ? 'water'
                  : (sample.region ?? sample.primary) as LoadingMapColumn['biome'];
          const style = biomeStyle[biome];
          visual = { biome, biomeLabel: style.label, color: style.color };
          biomeVisualCache.set(key, visual);
        }
        return { ...column, ...visual };
      });
      return {
        percent,
        phase,
        phaseLabel,
        planned: load.total,
        pending: load.pending,
        inflight: load.inflight,
        workerCompleted: load.workerCompleted,
        applied: load.applied,
        failed: load.failed,
        retries: load.retries,
        safePlanned: load.safeTotal,
        safeApplied: load.safeApplied,
        warmupFrames,
        warmupRequired,
        fullReady,
        safeReady,
        columns,
        tip: LOADING_TIPS[Math.floor(elapsedMs / 5000) % LOADING_TIPS.length],
      };
    };

    const publish = (force = false, phase?: LoadingPhase, label?: string): LoadingProgressSnapshot => {
      const now = performance.now();
      const snapshot = makeSnapshot(phase, label);
      lastSnapshot = snapshot;
      // Publish at 10 Hz: the UI state and counters stay truthful, and a
      // completed mesh remains visible long enough to satisfy its 120 ms dwell.
      if (force || now - lastPublishedAt >= 100) {
        onProgress(snapshot);
        this.chunkManager.markInitialProgressVisible(snapshot.columns);
        lastPublishedAt = now;
      }
      return snapshot;
    };

    try {
      for (;;) {
        this.streamingPumpForLoad();
        const load = this.chunkManager.getInitialLoadProgress();
        const fullReady = load.total > 0 && load.applied === load.total && load.failed === 0;
        const safeReady = load.safeTotal > 0 && load.safeApplied === load.safeTotal;
        warmupFrames = fullReady ? warmupFrames + 1 : 0;
        let snapshot = publish();

        if (fullReady && warmupFrames >= warmupRequired) {
          snapshot = publish(true, 'ready', 'Готово · все начальные колонки применены, рендерер прогрет');
          return { status: 'ready', elapsedMs: performance.now() - started, progress: snapshot };
        }

        const elapsedMs = performance.now() - started;
        if (elapsedMs >= maxMs) {
          if (safeReady) {
            snapshot = publish(true, 'background', fullReady
              ? 'Безопасная область готова · финальный прогрев продолжится в игре'
              : 'Безопасная область готова · дальние колонки продолжат загружаться в игре');
            if (this.chunkManager.hasInitialMeshReadyDwellPending()) {
              // Keep the truthful mesh-ready status on screen through its full dwell
              // before removing the loading UI on partial direct entry.
              await new Promise<void>((resolve) => window.setTimeout(resolve, MIN_MESH_READY_VISIBLE_MS + 5));
              continue;
            }
            return { status: 'partial', elapsedMs, progress: snapshot, reason: 'Initial target or warm-up exceeded the loading budget.' };
          }
          snapshot = publish(true, 'error', 'Область появления не готова · загрузку можно повторить');
          return { status: 'blocked', elapsedMs, progress: snapshot, reason: 'The safe spawn ring was not applied before the loading timeout.' };
        }

        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const snapshot = publish(true, 'error', 'Ошибка генерации · загрузку можно повторить');
      return { status: 'blocked', elapsedMs: performance.now() - started, progress: snapshot, reason: message };
    } finally {
      this.chunkManager.endInitialProgressVisibilityTracking();
      // Keep the last truthful snapshot available to smoke/tests without keeping a DOM updater alive.
      (window as unknown as { __askaLastLoadingProgress?: LoadingProgressSnapshot | null }).__askaLastLoadingProgress = lastSnapshot;
    }
  }

  /** Один тик стриминга без пользовательского ввода (для экрана загрузки). */
  private streamingPumpForLoad(): void {
    const p = this.camera.position;
    // Приоритет стриминга: куда смотрит и куда бежит игрок (камера = глаза)
    {
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      this.chunkManager.setLookDirection(dir.x, dir.z);
    }
    this.chunkManager.update(p.x, p.y, p.z);
    this.chunkManager.flushLod();
    // Готовые меши правок применяем с бюджетом 2 мс: пачка ответов не съест кадр
    this.world.flushEdits(2);
    this.cascades.update(this.camera, computeTimeOfDay(this.dayTime).sunDir);
    this.water.update(1 / 60);
    this.waterSurface.update(1 / 60, this.camera);
    this.renderRefractionPrepass();
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  // -------------------------------------------------------------------------
  // СОХРАНЕНИЯ (Б-5). Мир = seed + журнал правок + состояние игрока.
  // -------------------------------------------------------------------------

  /** Сериализовать текущее состояние мира в структуру сохранения */
  snapshotSave(name?: string): SaveData {
    const p = this.camera.position;
    const edits: Array<[number, number, number, number]> = [];
    for (const [key, id] of this.world.editLog) {
      const first = key.indexOf(',');
      const last = key.lastIndexOf(',');
      const x = Number(key.slice(0, first));
      const y = Number(key.slice(first + 1, last));
      const z = Number(key.slice(last + 1));
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) edits.push([x, y, z, id]);
    }
    const activeTnt = this.tntFuses.snapshot().filter(([x, y, z]) => {
      const live = blockIdOf(this.world.getBlockWorld(x, y, z)) === BlockId.TNT;
      if (!live) this.tntFuses.cancel(x, y, z);
      return live;
    });
    return {
      v: 1,
      game: '0.0.1',
      name: name ?? this.worldName,
      seed: this.worldSeed,
      dayTime: this.dayTime,
      savedAt: Date.now(),
      player: {
        x: p.x,
        y: p.y,
        z: p.z,
        yaw: this.camera.rotation.y,
        pitch: this.camera.rotation.x,
      },
      edits,
      berryCooldowns: this.world.berryCooldownSnapshot(),
      furnaces: this.furnaces.snapshot(),
      inventory: this.inventoryScreen.snapshotState(),
      activeTnt,
      playedSec: this.playedSec,
      broken: this.brokenCount,
    };
  }

  /** Загрузить состояние из сохранения: сид, правки, время, игрок */
  restoreSave(data: SaveData): void {
    this.worldSeed = data.seed;
    this.terrain.reseed(data.seed);
    this.chunkManager.setSeed(data.seed);
    this.waterSurface.uniforms.uBiomeSeed.value = normalizeBiomeSeed(data.seed);
    this.sakuraPetals?.setSeed(data.seed);
    this.worldName = data.name;
    this.playedSec = data.playedSec ?? 0;
    this.brokenCount = data.broken ?? 0;
    // Журнал правок: применяем ДО первого меша, иначе чанки соберутся без них
    this.world.editLog.clear();
    for (const [x, y, z, id] of data.edits ?? []) {
      this.world.editLog.set(`${x},${y},${z}`, normalizeBlockState(id));
    }
    this.world.restoreBerryCooldowns(data.berryCooldowns);
    this.inventoryScreen.restoreState(data.inventory);
    this.blastQueue.length = 0;
    this.tntFuses.restore(
      data.activeTnt,
      (x, y, z) => blockIdOf(this.world.getBlockWorld(x, y, z)) === BlockId.TNT,
    );
    const validFurnaces = (data.furnaces ?? []).filter(([x, y, z]) =>
      blockIdOf(this.world.getBlockWorld(x, y, z)) === BlockId.Furnace,
    );
    this.furnaces.restore(validFurnaces);
    if (Number.isFinite(data.dayTime)) {
      this.dayTime = data.dayTime;
      this.frozenTime = null;
    }
    const pl = data.player;
    if (pl && Number.isFinite(pl.x)) {
      this.player.teleport(pl.x, pl.y, pl.z, false);
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.set(pl.pitch ?? 0, pl.yaw ?? 0, 0);
    }
    // Мир должен перестроиться с учётом правок
    this.rebuildAroundPlayer();
  }

  /** Выгрузить все чанки и собрать их заново (после загрузки/смены дальности) */
  private rebuildAroundPlayer(): void {
    for (const key of this.world.columnKeys()) {
      const [cx, cz] = key.split(',').map(Number);
      this.world.removeColumn(cx, cz);
      this.flora?.removeChunk(cx, cz);
    }
    this.chunkManager.resetRequested?.();
    this.chunkManager.update(this.camera.position.x, this.camera.position.y, this.camera.position.z);
  }

  /** Применить дальность, отложенную до перезагрузки мира */
  flushPendingRenderDistance(): boolean {
    if (this.pendingRenderDistance === null) return false;
    this.chunkManager.setRadius(this.pendingRenderDistance);
    this.pendingRenderDistance = null;
    this.rebuildAroundPlayer();
    return true;
  }

  /** Статистика для HUD меню: очередь чанков */
  get streamingProgress(): { queue: number; ready: boolean } {
    const q = this.chunkManager.queueSize;
    return { queue: q, ready: q === 0 && this.world.stats.chunks > 0 };
  }

  /** Имя мира (для сохранения) */
  setWorldName(name: string): void {
    this.worldName = name;
  }

  /**
   * Освободить предыдущую цепочку: буферы, проходы, текстуры. Без этого
   * пересборка пресета текла бы видеопамятью (на 2 ГБ это фатально).
   */
  private disposeComposer(): void {
    this.fsrPass = null;
    this.ssaoPass = null;
    this.traaPass = null;
    this.ssgiEffect = null;
    if (!this.composer) return;
    for (const pass of this.composer.passes) pass.dispose?.();
    this.composer.dispose();
    this.composer = null;
    this.sceneRT?.dispose();
    this.sceneRT = null;
  }

  /**
   * Resolve the SSAO opt-in consistently for composer construction and the UI.
   * Explicit URL diagnostics override saved settings; otherwise the live UI value wins.
   */
  private effectiveSsaoEnabled(settings: GraphicsSettings = this.settings): boolean {
    const query = (new URLSearchParams(window.location.search).get('ssao') ?? '').toLowerCase();
    if (query === 'on' || query === '1') return true;
    if (query === 'off' || query === '0' || query === 'false') return false;
    return settings.ssao;
  }

  /**
   * СБОРКА ЦЕПОЧКИ ПОСТОБРАБОТКИ по текущим настройкам.
   *
   * Вынесено из конструктора, потому что состав цепочки зависит от пресета:
   * SSGI требует velocity/normal, SSAO — normal, FSR — своего буфера. Раньше
   * цепочка собиралась один раз при старте мира, и смена пресета из паузы
   * включала SSGI в настройках, но в кадре его не было (проход не создан) —
   * настройка врала. Теперь applySettings пересобирает цепочку.
   */
  private buildComposer(): void {
    this.disposeComposer();
    // ?hdr=0 — буферы композера в 8 бит вместо half-float: вдвое меньше
    // видеопамяти, но тон-маппинг работает на уже обрезанных значениях
    // (солнце и блики на воде получают клиппинг). Аварийный режим для
    // 2 ГБ VRAM; по умолчанию HDR включён — от него зависит вся
    // световая картинка.
    const hdrOn = this.settings.hdr && new URLSearchParams(window.location.search).get('hdr') !== '0';
    this.composer = new EffectComposer(this.renderer, {
      frameBufferType: hdrOn ? THREE.HalfFloatType : THREE.UnsignedByteType, // линейный HDR
      // MSAA вместо temporal-сглаживания. Замер ВЧ-шума кадра:
      //   вода 3.00 с TRAA → 2.26 без TRAA (при полностью выключенных
      //   эффектах — 1.82). TRAA джиттерит субпиксельно и копит кадры по
      //   velocity, а у moving-воды и листвы репроекция ошибается — джиттер
      //   не сходится и превращается в «соль с перцем» на статичной картинке.
      // MSAA 4× шумит нулём, потому что это пространственное сглаживание
      // краёв, а не накопление. Цена — память на буферы, не FPS.
      // ?msaa=0|2|4|8 — переопределение (на записи 720p в SwiftShader
      // MSAA 4× упирается в память и роняет скорость в 15 раз).
      multisampling: (() => {
        const q = Number(new URLSearchParams(window.location.search).get('msaa'));
        // ДЕФОЛТ БЕЗ MSAA. Целевая машина — GTX 1050 с 2 ГБ видеопамяти.
        // Композер держит 2 half-float буфера в R11G11B10/RGBA16F плюс
        // буферы эффектов; MSAA 2×…4× умножает это на число сэмплов и на
        // 2 ГБ легко упирается в лимит (браузер начинает терять контекст).
        // Включается флагом: ?msaa=2 (средние) / ?msaa=4 (сильные GPU).
        // Лесенку убирает SMAA в конце цепочки (см. ниже) — он есть всегда,
        // пока не передан ?aa=off.
        // MSAA по умолчанию 0: на 2 ГБ VRAM это риск, а лесенку убирает
        // SMAA в конце цепочки. ?msaa=2|4 — для сильных GPU.
        return Number.isFinite(q) && q >= 0 ? q : 0;
      })(),
    });
    // --- СКОЛЬКО РАЗ СЦЕНА РИСУЕТСЯ ЗА КАДР ---
    // VelocityDepthNormalPass и NormalPass — это ПОЛНЫЕ перерисовки сцены
    // своими материалами (свой шейдер на каждый объект). Замер профайлера
    // при 960×540: fx:velocityDepthNormalPass 3.90 мс (12% бюджета),
    // fx:NormalPass 1.83 мс (6%). На LOW нет ни SSGI, ни SSAO, ни TRAA —
    // эти проходы были мёртвым грузом, сцена рисовалась 3 раза вместо одного.
    // Теперь создаём их только когда они реально кому-то нужны.
    const ssgiParamEarly = (new URLSearchParams(window.location.search).get('ssgi') ?? '').toLowerCase();
    const ssgiRuntimeOffEarly = ssgiParamEarly === '0' || ssgiParamEarly === 'off' || ssgiParamEarly === 'false';
    // The URL preset overrides stored graphics settings below as well. Decide
    // whether to allocate the required velocity/depth pass from that same source;
    // otherwise `?ssgi=low` can construct SSGI with a null pass on LOW presets.
    const ssgiWanted = ssgiParamEarly
      ? (!ssgiRuntimeOffEarly && resolveSsgiPreset(window.location.search).enabled)
      : this.settings.ssgi !== 'off';
    const ssaoWanted = this.effectiveSsaoEnabled(this.settings);
    const traaParamEarly = (new URLSearchParams(window.location.search).get('traa') ?? '').toLowerCase();
    const traaWanted = traaParamEarly === 'on' || traaParamEarly === '1';
    // Cost-isolation diagnostic: render the velocity/depth-normal scene pass
    // without enabling SSGI/SSAO/TRAA. `?velocity=only` is for profiling only.
    const velocityMode = (new URLSearchParams(window.location.search).get('velocity') ?? '').toLowerCase();
    const velocityOnly = velocityMode === 'only' || velocityMode === 'on' || velocityMode === '1';

    let velocityDepthNormalPass: VelocityDepthNormalPass | null = null;
    // FSR 3.1 нужны векторы движения и глубина: без velocity-пасса
    // накопитель истории работать не может (остаётся пространственный режим).
    const fsr3Wanted = this.settings.upscaler === 'fsr3' && this.upscaleRatioOf(this.settings) < 1;
    if (ssgiWanted || traaWanted || fsr3Wanted || velocityOnly) {
      velocityDepthNormalPass = new VelocityDepthNormalPass(this.scene, this.camera);
      patchCutoutIntoPass(velocityDepthNormalPass);
      // Флора не участвует в перерисовке служебных буферов (см. комментарий
      // у функции): иначе у SSGI нет согласованных нормалей, а листва,
      // чтобы не мерцать, вынуждена не писать глубину в основном проходе.
      excludeFloraFromServicePasses(velocityDepthNormalPass, this.flora?.group ?? null);
      (velocityDepthNormalPass as unknown as { name?: string }).name = 'velocity';
      this.composer.addPass(velocityDepthNormalPass);
      // FSR 3.1 читает эти две текстуры: глубина (R32F) и векторы движения.
      // Векторы realism-effects пишет в NDC-долях и БЕЗ джиттера (джиттер
      // живёт в проекционной матрице камеры, а не в матрицах velocity), то
      // есть требование спецификации «MV без джиттера» выполняется по
      // построению — это проверяется тестом scripts/fsr3-test.mjs.
      const vp = velocityDepthNormalPass as unknown as {
        renderTarget?: {
          textures?: THREE.Texture[];
          depthTexture?: THREE.Texture | null;
        } & { textures?: THREE.Texture[] };
        lastDepthTexture?: THREE.Texture | null;
      };
      // В renderTarget пассы realism-effects держат ДВА MRT-буфера:
      //   textures[0] — упакованная глубина (RGBA8), textures[1] — скорость (FP16)
      //            .rgb = NDC-вектор, .b = 0, .ba = октаэдрическая нормаль
      // Раньше сюда попадал textures[0] (глубина) и MV читались как цвет —
      // тест на «MV без джиттера» честно это поймал.
      const rt = (velocityDepthNormalPass as unknown as { renderTarget?: unknown }).renderTarget as {
        textures?: THREE.Texture[];
        depthTexture?: THREE.Texture | null;
        depthTexture2?: THREE.Texture | null;
      };
      this.fsr3Motion = rt?.textures?.[1] ?? rt?.textures?.[0] ?? null;
      // Глубина: у RT есть depthTexture (FloatType). Если её нет — берём
      // упакованную в textures[0] (тогда шейдер распаковывает её сам).
      this.fsr3Depth = rt?.depthTexture ?? rt?.depthTexture2 ?? rt?.textures?.[0] ?? null;
      // Диагностика для теста: сколько MRT-буферов и есть ли карта глубины
      (window as unknown as { __askaVelRes?: () => unknown }).__askaVelRes = () => ({
        textures: rt?.textures?.length ?? 0,
        depthTexture: !!rt?.depthTexture,
        motionIsSecond: !!rt?.textures?.[1],
      });
    }
    const renderPass = new RenderPass(this.scene, this.camera);
    renderPass.name = 'main';
    this.composer.addPass(renderPass);

    // SSGI (realism-effects поверх postprocessing): диффузный отскок, half-res + temporal SVGF
    // ?ssgi=0 — диагностический выключатель (и запасной путь на слабом GPU)
    // Пресет по устройству: ?ssgi=off|low|medium|high или автоопределение.
    // Свойства честности (dayGate/dayFloor/maxGiRatio) берём из LIGHTING.ssgi —
    // они одинаковы на всех пресетах: честность не должна зависеть от железа.
    // SSGI: приоритет — URL (?ssgi=...), затем настройки графики.
    // Настройки содержат 'off' для LOW — именно это даёт 30+ fps на 1050.
    const ssgiFromSettings = this.settings.ssgi;
    const ssgiQuery = new URLSearchParams(window.location.search).get('ssgi');
    const preset = ssgiQuery
      ? resolveSsgiPreset(window.location.search)
      : resolveSsgiPreset(`ssgi=${ssgiFromSettings}`);
    this.ssgiPresetNote = preset.note + ' · ' + preset.reason;
    // Рантайм-выключатель (?ssgi=0/off): нужен для изоляции шума без
    // перезагрузки страницы.
    const ssgiParam = (new URLSearchParams(window.location.search).get('ssgi') ?? '').toLowerCase();
    const ssgiRuntimeOff = ssgiParam === '0' || ssgiParam === 'off' || ssgiParam === 'false';
    if (preset.enabled && !ssgiRuntimeOff) {
      const h = LIGHTING.ssgi as unknown as {
        dayGate: number;
        dayFloor: number;
        maxGiRatio: number;
      };
      this.ssgiEffect = new SsgiEffectCompat(this.scene, this.camera, velocityDepthNormalPass!, {
        ...preset.options,
        dayGate: h.dayGate,
        dayFloor: h.dayFloor,
        maxGiRatio: h.maxGiRatio,
        // sunRef: опорная интенсивность солнца в полдень — SSGI по ней считает
        // долю дневного света (ночью отскок гаснет, а не светится)
        sunRef: { value: LIGHTING.sun.intensity },
      } as never);
      // realism-effects ожидает переключения isUsingRenderPass через свой rAF,
      // но следующий update() отменяет его — useDirectLight никогда не выставляется,
      // и SSGI выдаёт только GI (террейн чёрный). Выставляем define явно.
      (this.ssgiEffect as any).updateUsingRenderPass?.();
      // Внутри SSGI-пасса сцена перерисовывается MRT-материалами — флору туда
      // тоже не пускаем, по той же причине.
      excludeFloraFromServicePasses(this.ssgiEffect as unknown, this.flora?.group ?? null);
      this.composer.addPass(new EffectPass(this.camera, this.ssgiEffect));
    }

    // SSAO (postprocessing SSAOEffect): half-res + depth-aware upsample; нормали от NormalPass
    // NormalPass нужен ТОЛЬКО SSAO. Нет SSAO — нет перерисовки сцены ради
    // нормалей. Если SSAO когда-нибудь включат на лету, композер
    // пересобирается (см. applySettings).
    const normalPass = ssaoWanted
      ? new NormalPass(this.scene, this.camera, { resolutionScale: LIGHTING.ssao.resolutionScale })
      : null;
    if (normalPass) normalPass.name = 'normal';
    // ВОДА НЕ УЧАСТВУЕТ В NORMAL-PASS.
    // NormalPass перерисовывает сцену ради нормалей и глубины. У живой
    // поверхности воды — свой ShaderMaterial без атрибута normal, поэтому в
    // буфер нормалей попадает мусор, а SSAO по нему рисует тёмные крапины
    // ПРЯМО НА ВОДЕ (замер: ВЧ-шум на воде 3.20 с SSAO против 1.73 без него).
    // Вода прозрачная и в AO не нуждается вовсе — прячем её на время пасса.
    if (normalPass) {
    const origNormalRender = normalPass.render.bind(normalPass);
    normalPass.render = ((...args: Parameters<typeof origNormalRender>) => {
      const mirrors = this.waterSurface?.mesh;
      const mirrorVisible = mirrors ? mirrors.visible : false;
      if (mirrors) mirrors.visible = false;
      this.world.setFluidVisible(false);
      origNormalRender(...args);
      if (mirrors) mirrors.visible = mirrorVisible;
      this.world.setFluidVisible(true);
    }) as typeof normalPass.render;
    this.composer.addPass(normalPass);
    }
    const { resolutionScale: _rs, ...ssaoOptions } = LIGHTING.ssao;
    // ?ssao=on/off is an explicit diagnostic override; otherwise the saved/UI
    // setting controls the chain. The same effective value created normalPass,
    // so SSAO can never bind a null normal texture.
    if (ssaoWanted) {
      if (!normalPass) throw new Error('SSAO requested without its required NormalPass');
      const ssaoEffect = new SSAOEffect(this.camera, normalPass.texture, ssaoOptions);
      this.ssaoPass = new EffectPass(this.camera, ssaoEffect);
      this.composer.addPass(this.ssaoPass);
    }

    // TRAA (realism-effects): темпоральное AA в линейном HDR — subpixel джиттер +
    // репроекция по velocity (пасс уже есть для SSGI). Лестницы на горизонте уходят,
    // в отличие от spatial-сглаживания (FXAA убран — мылил и дублировал TRAA).
    // ?traa=off — для отладки: на неподвижной воде TRAA копит джиттер и
    // даёт характерное «зерно»; нужно уметь выключить и сравнить.
    // TRAA по умолчанию ВЫКЛЮЧЕН: см. комментарий у multisampling выше.
    // ?traa=on — включить обратно (для сравнения/будущих пресетов).
    const traaQ = (new URLSearchParams(window.location.search).get('traa') ?? '').toLowerCase();
    const traaOn = traaQ === 'on' || traaQ === '1';
    if (traaOn && velocityDepthNormalPass) {
      this.traaPass = new EffectPass(this.camera, new TRAAEffect(
        this.scene,
        this.camera,
        velocityDepthNormalPass,
      ));
      this.composer.addPass(this.traaPass);
    }

    // Экспозиция (линейный HDR) → колор-грейдинг (stylized Minecraft) → AGX
    // (AGX держит солнце без белого блэкаута; грейдинг возвращает сочность:
    // тёплый WB, vibrance, холодные тени — до тон-маппинга, в линейном HDR)
    const exposureEffect = new ExposureEffect(LIGHTING.tone.exposure);
    const wb = whiteBalanceFromKelvin(LIGHTING.grading.temperatureK);
    const gradingEffect = new ColorGradingEffect({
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
    const toneMappingEffect = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
    this.composer.addPass(new EffectPass(this.camera, exposureEffect, gradingEffect, toneMappingEffect));

    // СГЛАЖИВАНИЕ КРАЁВ В КОНЦЕ ЦЕПОЧКИ.
    // TRAA выключен (он давал зерно), MSAA по умолчанию 0 (память на 2 ГБ
    // VRAM) — значит без этого прохода блоки остаются с лесенкой. SMAA
    // работает по LDR-кадру после тон-маппинга, стоит доли миллисекунды и
    // памяти почти не тратит (две lookup-текстуры). ?aa=off — выключить.
    // СМАА ПРИ ВКЛЮЧЁННОМ FSR 3.1 НЕ НУЖЕН. У темпорального апскейлера
    // сглаживание — это свойство накопителя (джиттер + сходимость истории);
    // второй пространственный сглаживатель после него только мылит кадр,
    // ровно на это указывал пользователь. ?aa=on — принудительно вернуть.
    const aaQ = (new URLSearchParams(window.location.search).get('aa') ?? '').toLowerCase();
    const fsr3Active = this.settings.upscaler === 'fsr3' && this.upscaleRatioOf(this.settings) < 1;
    if (this.settings.smaa && !fsr3Active && aaQ !== 'off' && aaQ !== '0') {
      const smaa = new SMAAEffect({ preset: SMAAPreset.MEDIUM });
      this.composer.addPass(new EffectPass(this.camera, smaa));
    }

  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.relayout();
  }

  /** Прямой проход сцены (когда композера нет / пониженного буфера нет) */
  private renderSceneDirect(): void {
    if (this.sceneRT) {
      const prev = this.renderer.getRenderTarget();
      this.renderer.setRenderTarget(this.sceneRT);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(prev);
      return;
    }
    this.renderer.render(this.scene, this.camera);
  }

  /** Assign a stable CPU/GPU label to every pass, including the ordinary composer path. */
  private instrumentComposerPasses(): void {
    for (const pass of this.composer?.passes ?? []) {
      const key = pass as object;
      if (this.profiledPasses.has(key)) continue;
      const profiled = pass as unknown as {
        name?: string;
        effects?: Array<{ constructor?: { name?: string } }>;
        render: (...args: Parameters<typeof pass.render>) => ReturnType<typeof pass.render>;
      };
      const effectNames = (profiled.effects ?? [])
        .map((effect) => effect.constructor?.name?.replace(/Effect$/, '').toLowerCase())
        .filter((name): name is string => !!name);
      const label = profiled.name && profiled.name !== 'EffectPass'
        ? profiled.name
        : effectNames.join('+') || profiled.name || pass.constructor.name || 'pass';
      const profileName = `fx:${label}`;
      const original = profiled.render.bind(pass);
      profiled.render = ((...args: Parameters<typeof pass.render>) =>
        this.profiler.measure(profileName, () => original(...args))) as typeof profiled.render;
      this.profiledPasses.add(key);
    }
  }

  /** Best-effort target inventory. The estimate stays explicitly partial because libraries own hidden buffers. */
  private profileRenderTargets(): RenderTargetMemorySource[] {
    const sources: RenderTargetMemorySource[] = [];
    const seen = new WeakSet<object>();
    let visited = 0;
    const targetKey = /render.?target|target|buffer|pass|effect|ssgi|svgf|history|accum|texture|pyramid|^t[A-Z]/i;
    const visit = (value: unknown, name: string, depth: number): void => {
      if (!value || typeof value !== 'object' || depth > 6 || visited > 1200) return;
      const object = value as Record<string, unknown>;
      const targetLike = Number.isFinite(object.width) && Number.isFinite(object.height)
        && (object.isWebGLRenderTarget === true || object.isWebGLCubeRenderTarget === true
          || !!object.texture || Array.isArray(object.textures) || !!object.depthTexture);
      if (targetLike) {
        sources.push({ name, target: value });
        return;
      }
      if (seen.has(value)) return;
      seen.add(value);
      visited++;
      if (Array.isArray(value)) {
        value.slice(0, 128).forEach((child, index) => visit(child, `${name}[${index}]`, depth + 1));
        return;
      }
      let descriptors: PropertyDescriptorMap;
      try { descriptors = Object.getOwnPropertyDescriptors(value); } catch { return; }
      for (const [key, descriptor] of Object.entries(descriptors)) {
        if (!targetKey.test(key) || !('value' in descriptor)) continue;
        visit(descriptor.value, `${name}.${key}`, depth + 1);
      }
    };

    visit(this.composer, 'composer', 0);
    visit(this.sceneRT, 'sceneRT', 0);
    visit(this.refractRT, 'refractionRT', 0);
    visit(this.envRT, 'environmentRT', 0);
    visit(this.skyCubeRT, 'skyCubeRT', 0);
    visit(this.fsr3Reactive, 'fsr3Reactive', 0);
    for (let i = 0; i < (this.cascades?.lights.length ?? 0); i++) {
      visit(this.cascades.lights[i].shadow.map, `shadowCascade${i}`, 0);
    }
    return sources;
  }

  /** Public profile metadata; GPU/renderer identity is optional and never inferred from CPU timings. */
  private rendererDiagnostics(): Record<string, unknown> {
    const gl = this.renderer.getContext();
    const safeParameter = (parameter: number): unknown => {
      try { return gl.getParameter(parameter); } catch { return null; }
    };
    type DebugRendererInfo = { UNMASKED_VENDOR_WEBGL: number; UNMASKED_RENDERER_WEBGL: number };
    let debugInfo: DebugRendererInfo | null = null;
    try { debugInfo = gl.getExtension('WEBGL_debug_renderer_info') as unknown as DebugRendererInfo | null; } catch { /* optional extension */ }
    return {
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
      webglVersion: safeParameter(gl.VERSION),
      shadingLanguageVersion: safeParameter(gl.SHADING_LANGUAGE_VERSION),
      vendor: safeParameter(gl.VENDOR),
      renderer: safeParameter(gl.RENDERER),
      unmaskedVendor: debugInfo ? safeParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : null,
      unmaskedRenderer: debugInfo ? safeParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : null,
      drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      contextAttributes: gl.getContextAttributes?.() ?? null,
    };
  }

  /**
   * Прогон цепочки композера. Обычный путь — `composer.render()`.
   * С пониженным буфером (FSR) проходим пассы сами: композер всегда
   * рендерит в свой буфер размером с холст, а нам нужно, чтобы сцена и все
   * эффекты жили в маленьком буфере, и только последний проход (EASU+RCAS)
   * выводил картинку на экран.
   */
  private renderComposer(): void {
    this.instrumentComposerPasses();
    // С FSR 3.1 сцену рисуем в буфер размера рендера, а поднимает картинку
    // сам апскейлер (последний проход, пишет в экран). sceneRT для этого не
    // нужен: размер буферов композера уже уменьшен в relayout().
    if (!this.sceneRT) {
      this.composer!.render();
      return;
    }
    // ВХОДЫ FSR 3.1 обновляем ДО рендера: цвет берётся из буфера сцены,
    // глубина и векторы движения — из velocity-прохода прошлого кадра (они
    // описывают движение этого кадра, поэтому допустимо читать их здесь).
    if (this.fsr3Pass && this.fsr3Upscaler) {
      this.fsr3Pass.inputs = {
        color: (this.composer as unknown as { inputBuffer: THREE.WebGLRenderTarget }).inputBuffer
          .texture,
        depth: this.fsr3Depth as THREE.Texture,
        motion: this.fsr3Motion as THREE.Texture,
        reactive: null,
      };
    }

    const c = this.composer as unknown as {
      passes: Array<{
        enabled: boolean;
        name?: string;
        render: (r: unknown, i: unknown, o: unknown, dt: number, stencil: boolean) => void;
      }>;
      inputBuffer: THREE.WebGLRenderTarget;
      outputBuffer: THREE.WebGLRenderTarget;
    };
    const prevTarget = this.renderer.getRenderTarget();
    // Сцена рисуется в inputBuffer композера — он уже размером с рендер
    // (relayout уменьшает буферы и все проходы). Раньше здесь был отдельный
    // sceneRT, и с FSR 3.1 писать в него было бы ошибкой: все эффекты
    // работают в inputBuffer, а sceneRT имел бы другой размер.
    this.renderer.setRenderTarget(c.inputBuffer);
    this.renderer.clear();
    let inputBuffer = c.inputBuffer;
    let outputBuffer = c.outputBuffer;
    for (const pass of c.passes) {
      if (!pass.enabled) continue;
      // Проход FSR пишет в экран, а не в буфер сцены
      // FSR 1 и FSR 3.1 пишут прямо в экран — остальные проходы в буферы
      const isFsr = pass.name === 'fsr' || pass.name === 'fsr3';
      if (isFsr) this.renderer.setRenderTarget(prevTarget);
      // Pass.render is wrapped once above, so this manual FSR route and the
      // ordinary EffectComposer.render() route report identical per-pass rows.
      pass.render(this.renderer, inputBuffer, outputBuffer, this.lastDt, false);
      const p = pass as unknown as { needsSwap: boolean };
      if (p.needsSwap) {
        const tmp = inputBuffer;
        inputBuffer = outputBuffer;
        outputBuffer = tmp;
      }
    }
    this.renderer.setRenderTarget(prevTarget);
  }

  /** Два ближайших Glowrock к камере → динамические точечные света (decay=2) */
  private updateGlowrockPool(): void {
    const emitters = this.world.getGlowrockEmitters();
    const p = this.camera.position;
    let bi0 = -1, bi1 = -1;
    let bd0 = Infinity, bd1 = Infinity;
    for (let i = 0; i < emitters.length; i += 3) {
      const dx = emitters[i] + 0.5 - p.x;
      const dy = emitters[i + 1] + 0.5 - p.y;
      const dz = emitters[i + 2] + 0.5 - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bd0) {
        bd1 = bd0; bi1 = bi0;
        bd0 = d2; bi0 = i;
      } else if (d2 < bd1) {
        bd1 = d2; bi1 = i;
      }
    }
    const L = this.lighting;
    if (bi0 >= 0) {
      L.uGlowPos0.value.set(emitters[bi0] + 0.5, emitters[bi0 + 1] + 0.5, emitters[bi0 + 2] + 0.5);
      L.uGlowIntensity0.value = LIGHTING.glowrock.dynamicIntensity;
    } else {
      L.uGlowIntensity0.value = 0;
    }
    if (bi1 >= 0) {
      L.uGlowPos1.value.set(emitters[bi1] + 0.5, emitters[bi1 + 1] + 0.5, emitters[bi1 + 2] + 0.5);
      L.uGlowIntensity1.value = LIGHTING.glowrock.dynamicIntensity;
    } else {
      L.uGlowIntensity1.value = 0;
    }
  }

  /**
   * Точка старта: сухая земля (ground 15..30), не в воде, и вода в 12–26 блоках
   * по любому направлению. Если такой нет — берётся любой сухой участок,
   * иначе стартовая точка как есть.
   */
  private findSpawnSpot(): { x: number; z: number; ground: number; yaw: number } {
    const x0 = Math.floor(this.camera.position.x);
    const z0 = Math.floor(this.camera.position.z);
    let fallback: { x: number; z: number; ground: number; yaw: number } | null = null;
    for (let r = 0; r <= 96; r += 4) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const x = x0 + Math.round(Math.cos(ang) * r);
        const z = z0 + Math.round(Math.sin(ang) * r);
        const g = this.terrain.groundHeightAt(x, z);
        if (this.terrain.waterLevelAt(x, z) >= 0) continue; // мокро
        if (g < 14 || g > 32) continue;
        if (!fallback) fallback = { x, z, ground: g, yaw: 0 };
        // вода неподалёку + сухая земля в 2 метрах (чтобы не на обрыве)
        for (let d = 12; d <= 26; d += 4) {
          for (let b = 0; b < 8; b++) {
            const wa = (b / 8) * Math.PI * 2;
            const wx = x + Math.round(Math.cos(wa) * d);
            const wz = z + Math.round(Math.sin(wa) * d);
            if (this.terrain.waterLevelAt(wx, wz) < 0) continue;
            if (this.terrain.groundHeightAt(wx, wz) > g) continue; // вода ниже — хорошо
            // смотрим на воду
            const yaw = Math.atan2(-(wx - x), -(wz - z));
            return { x, z, ground: g, yaw };
          }
        }
      }
    }
    if (fallback) return fallback;
    return { x: x0, z: z0, ground: this.terrain.groundHeightAt(x0, z0), yaw: 0 };
  }

  private updateHealthHud(health: number, maxHealth: number): void {
    const fill = document.getElementById('health-fill');
    const value = document.getElementById('health-value');
    const pct = maxHealth > 0 ? Math.max(0, Math.min(1, health / maxHealth)) : 0;
    if (fill) fill.style.width = `${(pct * 100).toFixed(1)}%`;
    if (value) value.textContent = `${Math.ceil(health)}/${maxHealth}`;
    const hud = document.getElementById('health-hud');
    hud?.setAttribute('aria-valuenow', String(health));
    hud?.setAttribute('aria-valuemax', String(maxHealth));
  }

  private updateStats(): void {
    const s = this.world.stats;
    const q = this.chunkManager.queueSize;
    // Скрытый технический вывод для smoke/bench (в HUD не показывается)
    this.statsEl.textContent =
      `Чанков: ${s.chunks} (в очереди: ${q}) · Треугольников: ${s.triangles.toLocaleString('ru-RU')}` +
      (this.ssgiPresetNote ? ` · SSGI: ${this.ssgiPresetNote}` : '');
    // Для smoke/диагностики: какой пресет реально выбран
    (window as unknown as { __askaSsgi?: string }).__askaSsgi = this.ssgiPresetNote;
    if (this.posEl) {
      const p = this.camera.position;
      this.posEl.textContent =
        `x ${p.x.toFixed(0)} · y ${p.y.toFixed(0)} · z ${p.z.toFixed(0)}` +
        (this.player.flying ? ' · полёт' : this.player.inWater ? ' · вода' : '');
    }
  }

  /** Правки игрока, сгруппированные по колонке x,z (перестраивается при изменении размера editLog) */
  private getEditColumnBuckets(): Map<string, Array<{ y: number; id: number }>> {
    if (this.editBucket && this.editBucketSize === this.world.editLog.size) return this.editBucket;
    const map = new Map<string, Array<{ y: number; id: number }>>();
    for (const [key, id] of this.world.editLog) {
      const first = key.indexOf(',');
      const last = key.lastIndexOf(',');
      const x = Number(key.slice(0, first));
      const y = Number(key.slice(first + 1, last));
      const z = Number(key.slice(last + 1));
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const k = `${x},${z}`;
      const arr = map.get(k);
      if (arr) arr.push({ y, id });
      else map.set(k, [{ y, id }]);
    }
    this.editBucket = map;
    this.editBucketSize = this.world.editLog.size;
    return map;
  }

  /** Колонка воды для динамики/зеркала: top (мировой Y верхнего водного блока) + глубина (м) */
  private getWaterColumn(wx: number, wz: number): { top: number; depth: number } | null {
    const fx = Math.floor(wx), fz = Math.floor(wz);
    const base = this.terrain.waterLevelAt(fx, fz);
    const ground = this.terrain.groundHeightAt(fx, fz); // floor
    const bucket = this.getEditColumnBuckets().get(`${fx},${fz}`);
    if (!bucket) {
      if (base < 0) return null;
      const depth = Math.max(0, base - ground);
      return depth > 0 ? { top: base, depth: Math.min(depth, 16) } : null;
    }
    const editAt = (y: number): number | undefined => {
      for (const e of bucket) if (e.y === y) return e.id;
      return undefined;
    };
    const isWaterAt = (y: number): boolean => {
      const e = editAt(y);
      if (e !== undefined) return e === BlockId.Water;
      return base >= 0 && y > ground && y <= base;
    };
    let top = -1;
    for (let y = 64; y > ground; y--) {
      if (isWaterAt(y)) { top = y; break; }
    }
    if (top < 0) return null;
    let depth = 0;
    for (let y = top; y > ground; y--) {
      if (!isWaterAt(y)) break;
      depth++;
    }
    return depth > 0 ? { top, depth: Math.min(depth, 16) } : null;
  }

  /** Пересобрать статику воды после правок игрока (ломание/установка блоков) */
  private refreshWaterStatic(): void {
    this.water.resample();
    this.waterSurface.rebuild(this.waterColumnSampler);
  }

  /** Половинное разрешение непрозрачной сцены → RT + depthTexture (для рефракции) */
  /**
   * Нужен ли препасс преломления в этом кадре. Единственный источник правды:
   * раньше решение принималось в двух местах (настройки + «через кадр»), и
   * препасс всё равно вызывался, чтобы тут же выйти — то есть в профайлере
   * занимал место, а на LOW ничего не давал.
   */
  private waterRefractionNeeded(): boolean {
    if (!this.settings.waterRefraction) return false;
    if (!LIGHTING.water.refraction) return false;
    // ВОДА ДОЛЖНА БЫТЬ В КАДРЕ. Препасс — вторая полная перерисовка сцены
    // (замер: 14.6 мс CPU на средних при 640×360). Он нужен только чтобы
    // искажать то, что видно сквозь воду. Если пруд целиком за спиной или за
    // пределами экрана, 14 мс уходят в никуда — каждый второй кадр в лесу.
    const wb = this.waterSurface?.mesh?.geometry?.boundingSphere;
    if (wb) {
      const halfFov = THREE.MathUtils.degToRad(this.camera.fov * 0.5);
      const dist = this.camera.position.distanceTo(wb.center);
      const radiusOnScreen = Math.atan(wb.radius / Math.max(0.001, dist));
      if (radiusOnScreen < halfFov * 0.35 || dist > 260) {
        this.waterSurface?.setRefractionSource(null, null, 1, 1, 0, 0, false);
        return false;
      }
    }
    return true;
  }

  private renderRefractionPrepass(): void {
    // НАСТРОЙКИ ГЛАВНЕЕ: препасс — это ВТОРОЙ полный проход сцены без воды
    // (вариация всех мешей + шейдеров). На 1050 это 6–12 мс, поэтому на низких
    // и средних он либо выключен, либо работает через кадр.
    if (!this.settings.waterRefraction) {
      this.waterSurface?.setRefractionSource(null, null, 1, 1, 0, 0, false);
      return;
    }
    // Через кадр: буфер преломления переиспользуется, картинка почти не
    // страдает (искажение мелкое), а кадр дешевеет вдвое.
    if (this.settings.tier !== 'ultra' && this.settings.tier !== 'high') {
      this.refractSkip = !this.refractSkip;
      if (this.refractSkip) return;
    }
    const enabled = LIGHTING.water.refraction;
    if (!enabled) {
      this.waterSurface?.setRefractionSource(null, null, 1, 1, 0, 0, false);
      return;
    }
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const w = Math.max(2, Math.floor(size.x * (LIGHTING.water.refractionHalfRes ? 0.5 : 1)));
    const h = Math.max(2, Math.floor(size.y * (LIGHTING.water.refractionHalfRes ? 0.5 : 1)));
    if (!this.refractRT || this.refractRT.width !== w || this.refractRT.height !== h) {
      this.refractRT?.dispose();
      this.refractDepth?.dispose();
      this.refractDepth = new THREE.DepthTexture(w, h);
      this.refractRT = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        depthTexture: this.refractDepth,
        depthBuffer: true,
      });
    }
    const waterMesh = this.waterSurface?.mesh;
    if (waterMesh) waterMesh.visible = false;
    this.world.setFluidVisible(false);
    const prevRT = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.refractRT);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(prevRT);
    if (waterMesh) waterMesh.visible = true;
    this.world.setFluidVisible(true);
    this.waterSurface?.setRefractionSource(
      this.refractRT.texture,
      this.refractDepth,
      size.x, size.y,
      LIGHTING.water.refractScale,
      LIGHTING.water.refractStrength,
      true,
    );
  }

  /** PMREM неба → scene.environment (dispose старого RT) */
  /**
   * Таймлайн финального ролика (15 с, 4 сцены).
   * Камера задаётся в мировых координатах и едет по кривым; высота берётся
   * над РЕАЛЬНЫМ грунтом, поэтому пролёт не врезается в холм.
   *
   * Сцены:
   *   0–4   пролёт над лесом (видны породы, трава, облака)
   *   4–7   спуск к воде (пена у берега, преломление, дно)
   *   7–11  закат над водой (SSR/PMREM отражают небо и деревья)
   *   11–15 бросок импульса T, расходящиеся круги с пеной
   */
  private applyCinematic(t: number): void {
    const c = this.cinematic;
    if (!c) return;
    if (this.debugFree) {
      this.frozenTime = this.debugTod;
      this.dayTime = this.debugTod;
      return;
    }
    let scene = 0;
    for (let i = 0; i < c.shotStart.length; i++) if (t >= c.shotStart[i]) scene = i;

    // При смене сцены вода переезжает к новой камере (SWE-сетка вокруг игрока)
    if (scene !== this.cinematicScene) {
      this.cinematicScene = scene;
      const cx = scene >= 2 ? -88 : -43;
      const cz = scene >= 2 ? -60 : 120;
      this.water.recenterTo(cx, cz);
      this.waterSurface.rebuild(this.waterColumnSampler);
      this.cinematicImpulseDone = false;
    }

    // Время суток переключается на границе сцен (не «плывёт» внутри сцены)
    this.dayTime = c.startDayTime[scene];
    this.frozenTime = this.dayTime;

    const g = (x: number, z: number): number => this.terrain.groundHeightAt(x, z);
    const ease = (u: number): number => u * u * (3 - 2 * u);

    let px = 0, py = 0, pz = 0, yaw = 0, pitch = 0;

    // Курс на точку (three: вперёд = -Z, поворот YXZ)
    const yawTo = (fx: number, fz: number, tx: number, tz: number): number =>
      Math.atan2(-(tx - fx), -(tz - fz));

    // РАСКАДРОВКА ПО КАРТЕ МИРА (замер scripts/_cols.mjs):
    //   лес с кронами до y≈50 — x,z ∈ [−100,−60] × [60,90]
    //   пруд с водой на y≈15 — центр (−72, 110)
    //   открытый берег — x ∈ [−48,−32], z ∈ [100,124]
    if (scene === 0) {
      // 0–4 с: пролёт над лесом, выше крон, курс на пруд
      const u = ease(Math.min(1, t / 4));
      px = -84 + u * 12;
      pz = 70 + u * 26;
      py = 40 - u * 5;
      yaw = yawTo(px, pz, px + 10, pz + 26) + 0.06 * u;
      pitch = -0.34 + u * 0.06; // смотрим вниз на кроны
    } else if (scene === 1) {
      // 4–7 с: спуск к пруду, взгляд на берег и воду
      const u = ease(Math.min(1, (t - 4) / 3));
      px = -80 + u * 8;
      pz = 92 + u * 14;
      py = 33 - u * 14;
      yaw = yawTo(px, pz, -72, 110);
      pitch = -0.30 - u * 0.10;
    } else if (scene === 2) {
      // 7–11 с: закат, низко над водой, взгляд на запад вдоль пруда
      const u = ease(Math.min(1, (t - 7) / 4));
      px = -60 - u * 4;
      pz = 110 + u * 2;
      py = 18.6 + u * 0.8;
      yaw = Math.PI / 2 + 0.06 * u;
      pitch = -0.13 - u * 0.03;
    } else {
      // 11–15 с: импульс падает в центр пруда — расходящиеся круги и пена
      const u = ease(Math.min(1, (t - 11) / 4));
      px = -64 - u * 2;
      pz = 114 - u * 1.5;
      py = 18.2 + u * 0.6;
      yaw = yawTo(px, pz, -74, 108);
      pitch = -0.30 - u * 0.04;

      if (!this.cinematicImpulseDone) {
        this.cinematicImpulseDone = true;
        // Бьём строго по оси взгляда в 10 м перед камерой: иначе круги
        // расходятся за краем кадра и всплеск не читается
        this.throwImpulseAt(px - Math.sin(yaw) * 10, pz - Math.cos(yaw) * 10);
      }
    }

    this.camera.position.set(px, py, pz);
    this.camera.rotation.set(pitch, yaw, 0, 'YXZ');
  }

  /** Бросок импульса в воду: сфера падает и рождает всплеск + круги пены */
  private throwImpulseAt(x: number, z: number): void {
    // SWE-сетка покрывает окно вокруг камеры; если точка вне него — уровень
    // воды берём у генератора (иначе бросок молча не происходит)
    const wl = this.terrain.waterLevelAt(x, z);
    const top = this.water.waterTopAt(x, z) ?? (wl > 0 ? wl + 1 : null);
    if (top === null) return;
    this.impacts.spawnSphere(
      new THREE.Vector3(x, top + 6, z),
      new THREE.Vector3(0, -9, 0),
      'debug-sphere',
    );
  }

  /**
   * Перепечка окружения (PMREM + куб неба для воды).
   *
   * СКОЛЬКО ЭТО СТОИТ. `pmrem.fromScene()` — это рендер 6 граней неба + свёртка
   * по mip-уровням, плюс отдельный CubeCamera на 256² для отражений воды.
   * Всё это вызывалось каждые 1.5 с и при каждом сдвиге солнца >2.6°.
   * На 1050 один такой кадр — это рывок в 20–40 мс, а игрок видит его как
   * «залипание» раз в полторы секунды.
   *
   * ЧТО СДЕЛАНО:
   *  • на низких настройках окружение печётся ТОЛЬКО при смене времени суток
   *    на 0.02 (≈24 с игрового времени) и куб воды — 128² вместо 256²;
   *  • на средних/высоких — как раньше 1.5 с, но печка вынесена в «дешёвый
   *    кадр»: если средний frame time за последние кадры высокий, печка
   *    переносится на следующий кадр (адаптивная отсрочка).
   */
  private updateEnvironment(force = false): void {
    if (!this.pmrem || !this.pmremScene) return;
    // Адаптивная отсрочка: не усугубляем и без того тяжёлый кадр
    const heavyFrame = this.avgFrameMs > 45 && !force;
    if (heavyFrame) {
      this.envPending = true;
      return;
    }
    this.envPending = false;
    const rt = this.pmrem.fromScene(this.pmremScene, 0, 1, 1300);
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = 0.9;
    // ВОДЕ НУЖЕН НАСТОЯЩИЙ КУБ, А НЕ PMREM.
    // Раньше сюда отдавалась PMREM-текстура, а шейдер читал её как
    // textureCube() — то есть брал сырые тайлы атласа с мипами. В отражение
    // попадала не небо, а его «крошево»: именно оно рассыпалось по пруду
    // пятнами, и никакие настройки поглощения/пены этого не лечили.
    // CubeCamera рисует небо в честный куб (mip 0, linear).
    if (!this.skyCubeRT) {
      // 128² на низких: куб нужен только для отражений воды, а на низких
      // отражающих поверхностей почти нет (SSR выключен, вода — «качеством 1»).
      const cubeSize = this.settings.tier === 'low' ? 128 : 256;
      this.skyCubeRT = new THREE.WebGLCubeRenderTarget(cubeSize, {
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
      });
      this.skyCubeCam = new THREE.CubeCamera(1, 1400, this.skyCubeRT);
    }
    if (this.skyCubeCam && this.pmremScene) {
      this.skyCubeCam.update(this.renderer, this.pmremScene);
      this.waterSurface?.setEnvironment(this.skyCubeRT.texture);
    }
    this.envRT?.dispose();
    this.envRT = rt;
  }

  private updateRaycast(): void {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    // Вода не блокирует луч: можно целиться «сквозь» неё в дно/стены
    this.currentHit = raycastVoxel(
      this.camera.position,
      dir,
      8,
      (x, y, z) => {
        const raw = this.world.getBlockWorld(x, y, z);
        return blockIdOf(raw) === BlockId.Water ? 0 : raw;
      },
    );

    if (this.currentHit) {
      this.highlight.visible = true;
      this.highlight.position.set(
        this.currentHit.x + 0.5,
        this.currentHit.y + 0.5,
        this.currentHit.z + 0.5,
      );
    } else {
      this.highlight.visible = false;
    }
  }

  /** ЛКМ (удержание): начать/продолжать ломание блока под прицелом */
  private startBreak(): void {
    this.breakHeld = true;
  }

  /** Ленивый WebAudio: контекст создаём по первому звуку (иначе Chrome ругается) */
  private audioCtx: AudioContext | null = null;
  private ensureAudio(): AudioContext | null {
    if (this.audioCtx) return this.audioCtx;
    try {
      this.audioCtx = new AudioContext();
    } catch {
      return null;
    }
    return this.audioCtx;
  }

  /**
   * Звук сломанного инструмента: короткий «хруст» — шум с падающей огибающей
   * и низким тоном, чтобы поломка читалась на слух, а не только по пустому слоту.
   */
  playToolBreak(): void {
    const ctx = this.ensureAudio();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * 0.22);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      // шум + «дребезг» палки
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.2) * 0.5 +
        Math.sin(t * 240 * Math.PI * 2) * Math.pow(1 - t, 4) * 0.25;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.5, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1400;
    filter.Q.value = 0.8;
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.24);
  }

  /** Звук крафта: короткий «стук» двух тонов — не мешает, но подтверждает действие */
  playCraft(): void {
    const ctx = this.ensureAudio();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    for (const [freq, delay] of [[520, 0], [780, 0.07]] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + delay);
      gain.gain.setValueAtTime(0.0001, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.22, now + delay + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + 0.18);
    }
  }

  /**
   * Шаг физики дропов с настоящими колбэками мира/инвентаря.
   * Вынесено из tick, чтобы тесты могли прокрутить ту же логику без кадров
   * (в headless SwiftShader кадр стоит ~1 с, а подбирать надо сотни предметов).
   */
  private updateDrops(dt: number): void {
    this.drops.update(
      dt,
      this.camera.position,
      (x, y, z) => {
        const b = blockIdOf(this.world.getBlockWorld(x, y, z));
        return isSolidForCollision(b);
      },
      (x, y, z) => blockIdOf(this.world.getBlockWorld(x, y, z)) === BlockId.Water,
      (id, count, durability) => {
        // Сколько реально влезло — остаток остаётся лежать в мире
        const leftover = this.inventoryScreen.addItem(id, count, durability);
        return count - leftover;
      },
    );
  }

  /** Отладка для тестов: прокрутить N шагов физики дропов тем же кодом, что в тике */
  debugAdvanceDrops(steps: number, dt = 1 / 60): void {
    for (let i = 0; i < steps; i++) this.updateDrops(dt);
  }

  /** Прервать ломание (отпустили ЛКМ / Esc / открыли инвентарь) */
  private cancelBreak(): void {
    // Запоминаем незавершённый удар по блоку: при возврате к нему прогресс
    // продолжится (канон: рука не «остывает» мгновенно).
    if (this.breaking && this.breaking.progress > 0.02) {
      this.breakCarry = this.breaking.progress;
      this.breakCarryBlock = { x: this.breaking.x, y: this.breaking.y, z: this.breaking.z };
    }
    this.breakHeld = false;
    this.breaking = null;
    this.crack.hide();
    if (this.breakBar) this.breakBar.classList.add('hidden');
    if (this.breakFill) this.breakFill.style.width = '0%';
  }

  /**
   * Покадровое ломание: накопление прогресса по жёсткости блока,
   * трещина на грани, по завершении — блок выпадает предметом и исчезает.
   */
  private updateBreaking(dt: number): void {
    if (!this.breakHeld || this.inventoryOpen) return;
    // Запас «нанесённого урона» по блоку. Копится, даже если прицел ушёл
    // с блока на кадр-другой (рука в фокусе дрожит) — иначе прогресс сбрасывался
    // почти на каждом движении мыши.
    const hit = this.currentHit;
    if (!hit) {
      if (this.breaking) this.cancelBreak();
      return;
    }
    this.breakCarry = Math.max(0, this.breakCarry - dt * 1.2);
    const raw = this.world.getBlockWorld(hit.x, hit.y, hit.z);
    const id = blockIdOf(raw);
    if (id === BlockId.Air) {
      if (this.breaking) this.cancelBreak();
      return;
    }

    if (
      !this.breaking ||
      this.breaking.x !== hit.x ||
      this.breaking.y !== hit.y ||
      this.breaking.z !== hit.z
    ) {
      // Перенос незавершённого удара на другой блок: только если недавно били
      // этот же блок (иначе «долбёжка по кругу» ломала бы всё подряд).
      const carryBlock = this.breakCarryBlock;
      const sameTarget =
        carryBlock !== null && carryBlock.x === hit.x && carryBlock.y === hit.y && carryBlock.z === hit.z;
      this.breaking = {
        x: hit.x,
        y: hit.y,
        z: hit.z,
        progress: sameTarget ? Math.min(0.99, this.breakCarry) : 0,
      };
      this.breakCarry = 0;
      this.breakCarryBlock = null;
    }

    // Время ломания по канону: speed инструмента применяется только к «своему» классу
    const breakTime = breakTimeSeconds(id, this.inventoryScreen.inventory.getSelected()?.id ?? null);
    this.breaking.progress = Math.min(1, this.breaking.progress + (dt + this.breakCarry) / breakTime);
    this.breakCarry = 0;

    // Трещина на подсвеченной грани
    this.crack.attach(hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz);
    this.crack.setProgress(this.breaking.progress);
    if (this.breakFill) this.breakFill.style.width = `${Math.min(100, this.breaking.progress * 100)}%`;
    if (this.breakBar) this.breakBar.classList.remove('hidden');

    if (this.breaking.progress >= 1) {
      if (hit.y > 0) {
        // Станционная block entity живёт отдельно от чанка; при добыче печи
        // возвращаем содержимое как pickup до удаления записи.
        if (id === BlockId.Furnace) {
          const state = this.furnaces.remove(hit.x, hit.y, hit.z);
          if (state) for (const stack of [state.input, state.fuel, state.output]) {
            if (stack) this.drops.spawn(stack.id, hit.x + 0.5, hit.y + 1.0, hit.z + 0.5, stack.count, stack.durability);
          }
        }
        // Блок уничтожен → превращается в выпавший предмет
        this.world.setBlockWorld(hit.x, hit.y, hit.z, BlockId.Air);
        if (id === BlockId.TNT) this.tntFuses.cancel(hit.x, hit.y, hit.z);
        // Блок → предмет: камень даёт булыжник, руда — уголь/руду, трава — землю
        const seed = this.world.getSeed();
        const dropId = miningDropOfBlock(id, this.inventoryScreen.inventory.getSelected()?.id ?? null);
        const plantSeedDrops = id !== BlockId.TallGrass || hash2D(hit.x, hit.z, seed ^ hit.y) < 0.28;
        const pos = hit.x + 0.5;
        const pz = hit.z + 0.5;
        const py = hit.y + 1.0;
        if (id === BlockId.TeaBush) {
          for (const drop of teaBushHarvestDrops(hit.x, hit.y, hit.z, seed)) {
            this.drops.spawn(drop.id, pos, py, pz, drop.count);
          }
        } else if (dropId !== null && plantSeedDrops) {
          this.drops.spawn(dropId, pos, py, pz, 1);
        }
        // The accepted Phase 5.4 rates live in a pure helper and retain their exact
        // same seed/threshold/count expressions; new 5.4.6 resource yields are additive.
        for (const bonus of legacyBiomeSideDrops(id, hit.x, hit.y, hit.z, seed)) {
          this.drops.spawn(bonus.id, pos, py, pz, bonus.count);
        }
        for (const bonus of phase546SupplementalDrops(id, hit.x, hit.y, hit.z, seed)) {
          this.drops.spawn(bonus.id, pos, py, pz, bonus.count);
        }
        // Износ инструмента: −1 за блок (листва и трава бесплатны)
        if (costsDurability(id)) {
          if (this.inventoryScreen.damageSelectedTool()) this.playToolBreak();
        }
        this.refreshWaterStatic();
        this.updateStats();
      }
      this.cancelBreak();
    }
  }

  /** Primary action for melee weapons and the flintlock; no mobs are required yet. */
  private useSelectedWeapon(): boolean {
    const selected = this.inventoryScreen.inventory.getSelected();
    const def = selected ? getItemDef(selected.id) : undefined;
    const weapon = def?.weapon;
    if (!selected || !weapon) return false;
    if (weapon.ranged) {
      const result = tryFireRangedWeapon(
        weapon,
        this.rangedUseState,
        this.playedSec,
        (ammoId) => this.inventoryScreen.inventory.countOwned(ammoId) > 0 &&
          getItemDef(ammoId)?.ammo?.kind === getItemDef(weapon.ranged!.ammoItemId)?.ammo?.kind,
      );
      if (!result.fired || result.ammoItemId === null) return true;
      if (!this.inventoryScreen.inventory.consumeItem(result.ammoItemId, 1)) return true;
      this.rangedUseState = result.state;
      const direction = new THREE.Vector3();
      this.camera.getWorldDirection(direction);
      this.lastWeaponAction = {
        kind: 'shot', damage: result.damage, ammoItemId: result.ammoItemId,
        range: weapon.ranged.range, direction: [direction.x, direction.y, direction.z],
      };
      if (this.inventoryScreen.damageSelectedEquipment()) this.playToolBreak();
      this.inventoryScreen.renderAll();
      return true;
    }
    this.lastWeaponAction = { kind: 'melee', damage: weapon.meleeDamage };
    if (this.inventoryScreen.damageSelectedEquipment()) this.playToolBreak();
    else this.inventoryScreen.renderAll();
    return true;
  }

  eatSelectedFood(): boolean {
    const selected = this.inventoryScreen.inventory.getSelected();
    const food = selected ? getItemDef(selected.id)?.food : undefined;
    if (!selected || !food || this.player.health >= this.player.maxHealth) return false;
    const healed = this.player.heal(food.heal);
    if (healed <= 0) return false;
    this.inventoryScreen.consumeSelected(1);
    return true;
  }

  /** Debug/test API: exact same action path as the primary mouse button. */
  debugUseSelectedWeapon(): boolean { return this.useSelectedWeapon(); }
  debugApplyDamage(raw: number): number { return this.player.applyDamage(raw); }

  /** ПКМ с факелом/смоляным факелом запускает один сохранённый 3-секундный фитиль. */
  private igniteTargetTnt(): boolean {
    const hit = this.currentHit;
    if (!hit || blockIdOf(this.world.getBlockWorld(hit.x, hit.y, hit.z)) !== BlockId.TNT) return false;
    const selected = this.inventoryScreen.inventory.getSelected();
    if (!selected || (selected.id !== BlockId.Torch && selected.id !== BlockId.ResinTorch)) return false;
    if (this.tntFuses.size + this.blastQueue.length < TNT_MAX_ARMED) {
      this.tntFuses.ignite(hit.x, hit.y, hit.z, selected.id);
    }
    this.refreshTntStatus();
    return true; // consume repeated clicks too; a lit fuse is never duplicated
  }

  private refreshTntStatus(): void {
    const el = this.tntStatusEl;
    if (!el) return;
    const hit = this.currentHit;
    if (!hit || blockIdOf(this.world.getBlockWorld(hit.x, hit.y, hit.z)) !== BlockId.TNT) {
      el.classList.add('hidden');
      el.dataset.armed = 'false';
      return;
    }
    const remaining = this.tntFuses.remainingMsAt(hit.x, hit.y, hit.z);
    el.classList.remove('hidden');
    el.dataset.armed = String(remaining !== null);
    el.textContent = remaining === null
      ? 'ДИНАМИТ · ПКМ с факелом или смоляным факелом'
      : `ДИНАМИТ · ВЗРЫВ ЧЕРЕЗ ${(remaining / 1000).toFixed(1)} с`;
  }

  private detonateTnt(x: number, y: number, z: number): void {
    const center = { x: x + 0.5, y: y + 0.5, z: z + 0.5 };
    const cells = planBlastDestruction(
      center,
      (bx, by, bz) => blockIdOf(this.world.getBlockWorld(bx, by, bz)),
      (id) => isBlastProtected(id),
    );
    // Flip the sparse world journal immediately, so queries and save snapshots
    // see the completed result while loaded chunk voxels drain in bounded work.
    for (const cell of cells) {
      this.world.editLog.set(`${cell.x},${cell.y},${cell.z}`, BlockId.Air);
      if (cell.id === BlockId.TNT) this.tntFuses.cancel(cell.x, cell.y, cell.z); // no chain reaction
      if (cell.id === BlockId.Furnace) this.furnaces.remove(cell.x, cell.y, cell.z);
    }
    this.editBucket = null;
    this.editBucketSize = -1;
    if (cells.length) this.blastQueue.push({ cells: cells.map(({ x: bx, y: by, z: bz }) => ({ x: bx, y: by, z: bz })), cursor: 0 });

    this.blastEffects.spawn(center, this.worldSeed);
    this.player.applyDamage(tntDamageAtDistance(this.player.position.distanceTo(new THREE.Vector3(center.x, center.y, center.z))));
    this.triggerTntWaterImpact(center);
    this.refreshTntStatus();
  }

  private triggerTntWaterImpact(center: { x: number; y: number; z: number }): void {
    const impact = planTntWaterImpact(
      center,
      (x, z) => this.getWaterColumn(x, z),
      (x, z) => this.water.surfaceHeightAt(x, z) ?? 0,
    );
    if (impact) this.impacts.triggerImpact(impact.x, impact.y, impact.z, impact.energy, 2.1, 'dynamite');
  }

  private processBlastBatch(): void {
    let budget = TNT_MAX_EDITS_PER_TICK;
    while (budget > 0 && this.blastQueue.length > 0) {
      const batch = this.blastQueue[0];
      while (budget > 0 && batch.cursor < batch.cells.length) {
        const cell = batch.cells[batch.cursor++];
        // The Air edit was journaled at detonation; this applies it to loaded
        // voxels/light and sends the normal worker-backed remesh request.
        this.world.setBlockWorld(cell.x, cell.y, cell.z, BlockId.Air);
        budget--;
      }
      if (batch.cursor >= batch.cells.length) this.blastQueue.shift();
    }
  }

  /** Right-click station interaction; only the actual raycast target may consume use. */
  private interactStation(): boolean {
    const hit = this.currentHit;
    if (!hit) return false;
    const id = blockIdOf(this.world.getBlockWorld(hit.x, hit.y, hit.z));
    const station = stationTypeForBlock(id);
    if (station === 'workbench') {
      this.inventoryScreen.openWorkbench();
      return true;
    }
    if (station === 'furnace') {
      this.inventoryScreen.openFurnace(this.furnaces.getOrCreate(hit.x, hit.y, hit.z));
      return true;
    }
    return false;
  }

  /** Right-click use action for ripe berry shrubs. Empty shrubs deliberately pass through. */
  private useTargetBlock(): boolean {
    const hit = this.currentHit;
    if (!hit || this.inventoryScreen.inventory.getSelected()) return false;
    const raw = this.world.getBlockWorld(hit.x, hit.y, hit.z);
    const harvest = berryHarvestOf(raw, hit.x, hit.y, hit.z, this.world.getSeed());
    if (!harvest) return false;
    this.world.setBlockWorld(hit.x, hit.y, hit.z, harvest.emptyRaw);
    this.world.scheduleBerryRegrowth(hit.x, hit.y, hit.z, this.playedSec);
    const leftover = this.inventoryScreen.addItem(harvest.itemId, harvest.count);
    if (leftover > 0) this.drops.spawn(harvest.itemId, hit.x + 0.5, hit.y + 1.0, hit.z + 0.5, leftover);
    return true;
  }

  private placeBlock(): void {
    if (!this.currentHit) return;
    const placedId = this.inventoryScreen.selectedBlockId;
    if (placedId === null) return; // пустой слот — ставить нечего
    const px = this.currentHit.x + this.currentHit.nx;
    const py = this.currentHit.y + this.currentHit.ny;
    const pz = this.currentHit.z + this.currentHit.nz;
    if (blockIdOf(this.world.getBlockWorld(px, py, pz)) !== BlockId.Air) return;
    // Не ставим блок внутрь игрока
    const cp = this.camera.position;
    if (
      px === Math.floor(cp.x) &&
      pz === Math.floor(cp.z) &&
      (py === Math.floor(cp.y) || py === Math.floor(cp.y) - 1)
    ) {
      return;
    }
    if (!this.inventoryScreen.consumeSelected(1)) return;
    this.world.setBlockWorld(px, py, pz, placedId);
    this.refreshWaterStatic();
    this.updateStats();
  }

  start(): void {
    let statsTimer = 0;
    const params0 = new URLSearchParams(window.location.search);
    const debugWindow = window as unknown as { __askaWeather?: () => WeatherState | null; __askaSetPrecipitation?: (value: number | null) => void };
    debugWindow.__askaWeather = () => this.weatherState ? { ...this.weatherState, wind: [...this.weatherState.wind] as [number, number] } : null;
    debugWindow.__askaSetPrecipitation = (value) => {
      this.precipitationOverride = value === null ? null : Math.max(0, Math.min(1, Number(value) || 0));
    };
    const recordMode = params0.has('record');
    // ?record=1&drain: у батчевой записи ролика нет ни одного «живого» кадра —
    // первый render() создаёт теневые карты, SSGI-историю и PMREM, а без
    // прогревочных прогонов кадр выходит пустым. Даём камере N кадров до съёмки.
    const recordWarmup = recordMode && params0.has('warmup') ? Number(params0.get('warmup')) || 12 : 0;
    // Тело кадра вынесено в tick — в режиме ?record=1 цикл rAF не запускается,
    // а кадр выдаётся детерминированно через window.__askaRecordStep(dt)
    // (scripts/record-water.mjs: фиксированный шаг симуляции + скриншоты).
    const tick = (dt: number) => {
      if (this.gameplayLoading) return; // warmupWorld owns the sole streaming/render pump
      this.profiler.frameStart();
      this.lastDt = dt;
      // Счётчики draw calls копятся за кадр целиком (autoReset выключен)
      this.renderer.info.reset();
      // Реальное время кадра (не dt симуляции: в ?record=1 dt фиксирован)
      const stamp = performance.now();
      if (this.lastFrameStamp > 0) {
        const ms = stamp - this.lastFrameStamp;
        this.frameStamps.push(ms);
        if (this.frameStamps.length > 120) this.frameStamps.shift();
        if (this.frameCaptureSamples) this.frameCaptureSamples.push(ms);
        // Скользящее среднее по последним 30 кадрам — быстрый и устойчивый
        // индикатор «нам сейчас тяжело» для адаптивных решений (печка env,
        // пропуск препасса преломления).
        this.avgFrameMs = this.avgFrameMs * 0.9 + ms * 0.1;
      }
      this.lastFrameStamp = stamp;
      this.frameTimes.push(dt);
      if (this.frameTimes.length > 240) this.frameTimes.shift();
      if (this.benchTimes) this.benchTimes.push(dt);

      // --- КИНЕМАТИК: камера по таймлайну (финальный ролик) ---
      if (this.cinematic) {
        if (!this.cinematicPaused) this.cinematicClock += dt;
        this.applyCinematic(this.cinematicClock);
      }
      if (this.debugCamPose) {
        const [x, y, z, yaw, pitch] = this.debugCamPose;
        this.camera.position.set(x, y, z);
        this.camera.rotation.set(pitch, yaw, 0, 'YXZ');
        // Камера съёмки — источник истины и для игрока: без пересадки
        // PlayerController в следующем кадре отскокивал камеру по коллизиям к
        // своей старой позиции, и все проверки воды шли из спавна.
        this.player.teleport(x, y, z);
      }

      // --- ASKA: сутки, небо, тени, свечение ---
      if (this.frozenTime === null) {
        this.dayTime = (this.dayTime + dt / DAY_SECONDS) % 1;
      }
      this.elapsed += dt;
      this.playedSec += dt;
      this.world.updateBerryRegrowth(this.playedSec);
      this.furnaces.update(dt);
      this.inventoryScreen.renderFurnaceProgress();
      // ЧЕСТНОСТЬ SSGI: доля дневного света. Ночью отскок гаснет вместе с
      // солнцем — иначе он остаётся дневным и светит из ничего.
      if (this.ssgiEffect && this.ssgiEffect.honesty.uDayGate) {
        const sunNow = this.lighting.uSunIntensity.value as number;
        const sunRef = Math.max(1e-3, LIGHTING.sun.intensity);
        this.ssgiEffect.honesty.uDayGate.value = Math.max(0, Math.min(1, sunNow / sunRef));
      }
      // Опорная интенсивность солнца: нужна шейдеру воды, чтобы понять долю
      // дневного света (ночью вода не должна светиться сама)
      {
        const ud = this.waterSurface.material.uniforms.uDaySunIntensity as { value: number };
        if (!ud.value || ud.value < 1e-3) ud.value = Math.max(1e-3, this.lighting.uSunIntensity.value as number);
        else ud.value = Math.max(ud.value, this.lighting.uSunIntensity.value as number);
        // Цвет «неба» для воды: ambient + зарево. Считается здесь, потому что
        // именно в этом месте уже известны и цвет неба, и цвет/сила солнца
        // текущего времени суток.
        this.waterSurface.setSkyTint(
          this.lighting.uSkyAmbient.value as THREE.Color,
          this.lighting.uSunColor.value as THREE.Color,
          (this.lighting.uSunIntensity.value as number) / Math.max(1e-3, LIGHTING.sun.intensity),
        );
      }
      // Weather is a pure function of the saved world seed, elapsed world time,
      // and local climate; one fixed GPU pool drives snow/rain at bounded cost.
      const wx = this.camera.position.x, wz = this.camera.position.z, wy = this.camera.position.y;
      const localClimate = climateAt(wx, wz, this.terrain.seed, wy);
      const localBiome = biomeAt(wx, wz, this.terrain.seed, SEA_LEVEL);
      const sampledWeather = weatherAt(this.terrain.seed, this.elapsed, {
        temperature: localClimate.temp, humidity: localClimate.moisture,
        primary: localBiome.primary, mountain: localBiome.mountain, snowline: localBiome.snowline, height: wy,
      });
      if (this.precipitationOverride !== null) {
        sampledWeather.precipitation = this.precipitationOverride;
        // Снег только в тайге (снеговая линия) или в горах — не в пустыне/саванне
        const aboveSnowline = isAboveSnowline(wy, localBiome.snowline, SEA_LEVEL);
        const isSnowCondition = (localBiome.primary === 'taiga' && aboveSnowline)
          || (localBiome.mountain > 0.05 && aboveSnowline);
        sampledWeather.kind = sampledWeather.precipitation <= 0.01 ? 'none'
          : isSnowCondition && localClimate.temp < 0.34 ? 'snow' : 'rain';
      }
      this.weatherState = sampledWeather;
      const weather = sampledWeather;
      this.wind.uniforms.uWindDir.value.set(weather.wind[0], weather.wind[1]);
      this.wind.update(dt);
      this.flora?.update(this.elapsed);
      this.wind.uniforms.uWindStrength.value += (weather.windStrength - this.wind.uniforms.uWindStrength.value) * Math.min(1, dt * 0.8);
      this.lighting.uFogBeta.value = this.baseFogBeta * (1 + weather.fog * 2.0);
      this.skyDome.setWeatherCloudCoverage(0.18 + weather.cloud * 0.64, dt);
      this.weatherParticles?.update(dt, this.camera.position, weather, params0.get('precip') !== '0');
      // Sakura petals are an independent fixed pool (≤192), gated by Asian
      // regional weight and VFX quality; precipitation retains its own 1400.
      this.sakuraPetals?.update(
        dt,
        this.camera.position,
        weather,
        localBiome.regionalWeights.asian,
        params0.get('vfx') !== '0' && this.settings.tier !== 'low',
      );
      // Круги от всплеска: фронт расходится, пена гаснет
      {
        const u = this.waterSurface.material.uniforms;
        const age = u.uImpulseAge.value as number;
        if (age < 900) {
          u.uImpulseAge.value = age + dt;
          u.uImpulseStrength.value = Math.max(0, (u.uImpulseStrength.value as number) - dt * 0.07);
          if (u.uImpulseStrength.value <= 0) u.uImpulseAge.value = 999;
        }
      }
      const tod = computeTimeOfDay(this.dayTime);
      applyTimeOfDay(this.lighting, tod);
      this.lighting.uSunIntensity.value *= 1 - weather.cloud * 0.20;
      // CSM CPU bounds/texel-snapping only; shadow-map GPU draw is inside fx:main.
      this.profiler.measure('cascades:update', () => this.cascades.update(this.camera, tod.sunDir), { gpu: false });
      this.skyDome.update(this.camera.position, this.elapsed);
      this.envTimer += dt;
      // Низкие: печём редко (раз в 8 с), высокие — раз в 1.5 с. Солнечный
      // триггер на низких расширен: 0.12 рад вместо 0.045.
      const envInterval = this.settings.tier === 'low' ? 8 : 1.5;
      const envAngle = this.settings.tier === 'low' ? 0.12 : 0.045;
      if (
        this.envTimer > envInterval ||
        this.envSunDir.angleTo(tod.sunDir) > envAngle ||
        this.envRT === null
      ) {
        this.envTimer = 0;
        this.envSunDir.copy(tod.sunDir);
        this.profiler.measure('environmentBake', () => this.updateEnvironment(this.envRT === null));
      }
      // Теневые карты появляются после первого теневого прохода — подхватываем
      const map0 = this.cascades.lights[0].shadow.map?.texture ?? null;
      if (map0 && this.lighting.uShadowMap0.value !== map0) this.lighting.uShadowMap0.value = map0;
      const map1 = this.cascades.lights[1].shadow.map?.texture ?? null;
      if (map1 && this.lighting.uShadowMap1.value !== map1) this.lighting.uShadowMap1.value = map1;
      this.updateGlowrockPool();

      // Бенчмарк-орбита: камера летит по кругу вокруг точки (npm run bench)
      if (this.benchOrbit) {
        const o = this.benchOrbit;
        const a = this.elapsed * o.speed;
        this.camera.position.set(o.tx + Math.cos(a) * o.radius, o.height, o.tz + Math.sin(a) * o.radius);
        this.camera.lookAt(o.tx, o.ty, o.tz);
      }

      this.player.update(dt);
      this.tntFuses.tick(
        dt * 1000,
        (x, y, z) => blockIdOf(this.world.getBlockWorld(x, y, z)) === BlockId.TNT,
        (x, y, z) => this.detonateTnt(x, y, z),
      );

      // --- Динамика воды: пересборка области у игрока + шаг SWE + зеркало + всплески ---
      {
        const pc = this.camera.position;
        const bx = Math.floor(pc.x / 4), bz = Math.floor(pc.z / 4);
        if (bx !== this.waterBucketX || bz !== this.waterBucketZ) {
          this.waterBucketX = bx;
          this.waterBucketZ = bz;
          this.water.recenterTo(pc.x, pc.z);
          this.waterSurface.rebuild(this.waterColumnSampler);
        }
        this.water.update(dt);
        this.waterSurface.update(dt, this.camera);
        this.impacts.update(dt);
        this.blastEffects.update(dt);
      }

      // Стриминг чанков вокруг игрока
      const p = this.camera.position;
      if (this.drainStreaming) {
        // Отладочный режим ?drain — для headless-скриншотов: 20 итераций за кадр
        for (let i = 0; i < 20; i++) this.chunkManager.update(p.x, p.y, p.z);
        this.chunkManager.flushLod();
      } else {
        this.chunkManager.update(p.x, p.y, p.z);
        this.chunkManager.flushLod();
      }

      // Drain explosion edits with a hard per-frame cap before applying worker meshes.
      this.processBlastBatch();
      // Готовые меши правок применяем с бюджетом: пачка ответов воркера не
      // должна съесть кадр (свап геометрии дешёвый, но не бесплатный).
      this.world.flushEdits(2);

      this.updateRaycast();
      this.refreshTntStatus();
      this.updateBreaking(dt);

      // Физика и подбор выпавших предметов
      this.updateDrops(dt);

      // HUD обновляем 2 раза в секунду, а не каждый кадр
      statsTimer += dt;
      this.fpsTimer += dt;
      if (statsTimer >= 0.5) {
        statsTimer = 0;
        this.updateStats();
      }
      if (this.fpsEnabled && this.fpsVisible && this.fpsEl && this.fpsTimer >= 0.5) {
        this.fpsTimer = 0;
        const n = this.frameStamps.length;
        if (n >= 10) {
          const sorted = [...this.frameStamps].sort((a, b) => a - b);
          const median = sorted[Math.floor(n * 0.5)];
          const worst = sorted.slice(-Math.max(1, Math.floor(n * 0.01)));
          let wsum = 0;
          for (const t of worst) wsum += t;
          const low1ms = wsum / worst.length;
          this.fpsEl.textContent =
            `${(1000 / median).toFixed(1)} fps · ${median.toFixed(1)} мс · 1% low ${(1000 / low1ms).toFixed(0)}`;
        }
      }

      // Препасс непрозрачной сцены → рефракция воды (default ON).
      // На LOW, где отражений/преломления нет, он не нужен вовсе.
      if (this.waterRefractionNeeded()) {
        this.profiler.measure('refraction', () => this.renderRefractionPrepass());
      }

      // ДИАГНОСТИКА ?skymode=1 — гасим мир, чтобы увидеть только небо/облака.
      if (new URLSearchParams(window.location.search).get('skymode') === '1') {
        this.world.group.visible = false;
        if (this.flora) this.flora.group.visible = false;
      }
      // Тестам иногда нужно «прокрутить мир», а не кадры: отрисовка в SwiftShader
      // стоит ~1 с/кадр, а физике дропов нужны секунды. `?norender=1` гоняет
      // полный tick() без отрисовки — шапка HUD не нужна.
      if (this.skipRender) return; // прокачка стриминга без отрисовки
      // Джиттер — последним перед рендером: камера уже посчитана, матрицы
      // обновлены, и никакой другой код не перезапишет проекцию.
      this.applyJitter();
      // Aggregate CPU wall time only; named pass wrappers inside own independent GPU queries.
      this.profiler.measure('composer:aggregate', () => this.renderComposer(), { gpu: false });
      // Отладка тестов: держим прочитанный кадр в поле, чтобы проверить, что
      // FSR 3.1 выдаёт картинку, а не чёрный экран.
      if ((window as unknown as { __askaReadPixels?: boolean }).__askaReadPixels) {
        (window as unknown as { __askaReadPixels?: boolean }).__askaReadPixels = false;
        const gl = this.renderer.getContext();
        const w = this.renderer.domElement.width;
        const h = this.renderer.domElement.height;
        const buf = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        let sum = 0;
        let sum2 = 0;
        const n = w * h;
        for (let i = 0; i < n; i++) {
          const l = buf[i * 4] * 0.299 + buf[i * 4 + 1] * 0.587 + buf[i * 4 + 2] * 0.114;
          sum += l;
          sum2 += l * l;
        }
        const mean = sum / n;
        (window as unknown as { __askaPixels?: unknown }).__askaPixels = {
          mean,
          std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)),
          w,
          h,
        };
      }
    };

    // Отладочные хуки съёмки — ДО ветки recordMode: они нужны и в обычном
    // режиме (?cinematic без ?record), где цикл rAF крутится сам.
    (window as unknown as { __askaSplashAt?: (x: number, z: number, afterS: number) => string }).__askaSplashAt =
      (x: number, z: number, afterS: number) => {
        this.throwImpulseAt(x, z);
        for (let i = 0; i < Math.max(1, Math.round(afterS * 30)); i++) {
          this.skipRender = true;
          tick(1 / 30);
        }
        this.skipRender = false;
        tick(1 / 30);
        return (document.querySelector('canvas') as HTMLCanvasElement).toDataURL('image/jpeg', 0.92);
      };

    // ГАШЕНИЕ ЭФФЕКТОВ В РАНТАЙМЕ (изоляция шума без перезагрузок).
    // enabled=false у пасса = он не выполняется; RenderPass остаётся всегда.
    (window as unknown as { __askaSetFx?: (o: Record<string, boolean>) => unknown }).__askaSetFx = (o) => {
      if (o.ssao !== undefined && this.ssaoPass) this.ssaoPass.enabled = o.ssao;
      if (o.traa !== undefined && this.traaPass) this.traaPass.enabled = o.traa;
      if (o.ssgi !== undefined && this.ssgiEffect) {
        for (const p of this.composer?.passes ?? []) {
          const eff = (p as unknown as { effects?: Array<{ constructor: { name: string } }> }).effects;
          if (eff?.some((e) => e.constructor.name.includes('Ssgi'))) (p as unknown as { enabled: boolean }).enabled = o.ssgi;
        }
      }
      return {
        ssao: this.ssaoPass?.enabled ?? null,
        traa: this.traaPass?.enabled ?? null,
      };
    };

    // ПРОФИЛЬ КАДРА (Б-6): снимок профайлера + счётчики рендера.
    // budgetMs — целевые мс кадра (33.3 для гейта «30 fps», 16.7 для 60).
    (window as unknown as { __askaProfile?: (budgetMs?: number) => unknown }).__askaProfile = (budgetMs = 33.3) => {
      const st = this.profiler.snapshot(
        { render: this.renderer.info.render, memory: this.renderer.info.memory, programs: this.renderer.info.programs },
        budgetMs,
        this.profileRenderTargets(),
        false, // library-owned effect/shadow buffers may not all be exposed
      );
      const hooks = window as unknown as { __askaRaster?: () => unknown; __askaChain?: () => unknown };
      return {
        ...st,
        text: formatStats(st),
        settings: { ...this.settings },
        effectiveSettings: {
          ...this.settings,
          ssao: this.effectiveSsaoEnabled(this.settings),
          shadowMapSize: this.cascades.lights[0]?.shadow.mapSize.x ?? this.settings.shadowMapSize,
          shadowCascades: this.cascades.lights.filter((light) => light.castShadow).length as 0 | 1 | 2,
        },
        chain: hooks.__askaChain?.() ?? null,
        raster: hooks.__askaRaster?.() ?? null,
        renderer: this.rendererDiagnostics(),
        gpuQuerySupport: this.profiler.gpuDiagnostics,
      };
    };
    // Lightweight per-frame renderer counter hook for the target profile harness.
    // renderer.info is reset once at tick start, so these fields cover all passes
    // of the most recently completed frame when sampled from requestAnimationFrame.
    (window as unknown as { __askaCounters?: () => { drawCalls: number; triangles: number; points: number; lines: number } }).__askaCounters = () => ({
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      points: this.renderer.info.render.points,
      lines: this.renderer.info.render.lines,
    });
    // Текущие настройки графики — чтобы отчёт печатал реальные значения пресета
    (window as unknown as { __askaSettings?: () => GraphicsSettings & { effectiveSsao?: boolean } }).__askaSettings = () => ({
      ...this.settings,
      effectiveSsao: this.effectiveSsaoEnabled(this.settings),
    });
    // Реальная раскладка: холст (полное разрешение) против буфера сцены (FSR)
    (window as unknown as { __askaRaster?: () => unknown }).__askaRaster = () => ({
      canvas: [this.renderer.domElement.width, this.renderer.domElement.height],
      scene: this.sceneRT ? [this.sceneRT.width, this.sceneRT.height] : null,
      composer: this.composer
        ? [
            (this.composer as unknown as { inputBuffer: THREE.WebGLRenderTarget }).inputBuffer.width,
            (this.composer as unknown as { inputBuffer: THREE.WebGLRenderTarget }).inputBuffer.height,
          ]
        : null,
      fsr: !!this.fsrPass,
      ratio: this.upscaleRatioOf(this.settings),
      renderScale: this.settings.renderScale,
    });
    // СОСТАВ ЦЕПОЧКИ — для отчёта и тестов: какие проходы реально созданы.
    // Нужно, чтобы «SSGI включён в настройках» нельзя было принять за «SSGI
    // есть в кадре» (именно так и было до пересборки цепочки).
    (window as unknown as { __askaChain?: () => unknown }).__askaChain = () => ({
      tier: this.settings.tier,
      passes: (this.composer as unknown as { passes?: { name?: string; constructor: { name: string } }[] } | null)
        ?.passes?.map((p) => p.name || p.constructor.name) ?? [],
      velocity: !!(this.composer as unknown as { passes?: { name?: string }[] } | null)
        ?.passes?.some((pass) => pass.name === 'velocity'),
      velocityOnlyDiagnostic: (() => {
        const mode = (new URLSearchParams(window.location.search).get('velocity') ?? '').toLowerCase();
        return mode === 'only' || mode === 'on' || mode === '1';
      })(),
      shadowPreset: {
        requestedMapSize: this.settings.shadowMapSize,
        requestedCascades: this.settings.shadowCascades,
        effectiveMapSize: this.cascades.lights[0]?.shadow.mapSize.x ?? null,
        activeCascades: this.cascades.lights.filter((light) => light.castShadow).length,
      },
      shadowTargets: this.cascades.lights.map((light, index) => ({
        cascade: index,
        active: light.castShadow,
        configuredSize: [light.shadow.mapSize.x, light.shadow.mapSize.y],
        allocatedSize: light.shadow.map ? [light.shadow.map.width, light.shadow.map.height] : null,
      })),
      ssgi: !!this.ssgiEffect,
      ssao: !!this.ssaoPass,
      ssaoEnabled: this.ssaoPass?.enabled ?? false,
      ssaoEffectiveSetting: this.effectiveSsaoEnabled(this.settings),
      normalPass: (this.composer as unknown as { passes?: { name?: string }[] } | null)
        ?.passes?.some((pass) => pass.name === 'normal') ?? false,
      fsr: !!this.fsrPass,
      fsr3: !!this.fsr3Pass,
      // Проходы апскейлера — именами из спецификации FSR 3.1
      fsr3Passes: this.fsr3Upscaler
        ? [
            'prepare_inputs',
            'luma_pyramid',
            'shading_change_pyramid',
            'shading_change',
            'prepare_reactivity',
            'luma_instability',
            'accumulate',
            'rcas',
          ]
        : [],
      fsr3Sizes: this.fsr3Upscaler?.sizes ?? null,
      jitter: this.jitterPx,
      traa: !!this.traaPass,
      hdr: this.settings.hdr,
      refraction: this.settings.waterRefraction,
      reflections: this.settings.waterReflections,
    });
    /**
     * Отладочное чтение вектора движения в центре кадра (для тестов FSR 3.1).
     * Нужно, чтобы доказать требование спецификации «MV без джиттера»: при
     * неподвижной камере значение должно быть ≈ 0 при любом джиттере.
     */
    (window as unknown as { __askaMotionCenter?: () => [number, number] | null }).__askaMotionCenter = () => {
      const tex = this.fsr3Motion;
      if (!tex) return null;
      const rt = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.FloatType,
        depthBuffer: false,
        stencilBuffer: false,
      });
      const rtRead = this.renderer.getRenderTarget();
      const quad = new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.ShaderMaterial({
          uniforms: { uTex: { value: tex } },
          vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.0,1.0); }',
          fragmentShader: 'varying vec2 vUv; uniform sampler2D uTex; void main(){ gl_FragColor = texture2D(uTex, vUv); }',
          depthTest: false,
          depthWrite: false,
        }),
      );
      const scn = new THREE.Scene();
      scn.add(quad);
      const cam = new THREE.Camera();
      this.renderer.setRenderTarget(rt);
      this.renderer.render(scn, cam);
      const buf = new Float32Array(4);
      this.renderer.readRenderTargetPixels(rt, 0, 0, 1, 1, buf);
      this.renderer.setRenderTarget(rtRead);
      rt.dispose();
      quad.geometry.dispose();
      (quad.material as THREE.ShaderMaterial).dispose();
      return [buf[0], buf[1]];
    };
    // Смена пресета из скрипта (тот же путь, что у меню)
    (window as unknown as { __askaSetTier?: (t: 'low' | 'medium' | 'high' | 'ultra') => GraphicsSettings }).__askaSetTier =
      (t) => {
        this.setQualityTier(t);
        return { ...this.settings };
      };

    // Камера и время суток из скрипта. Раньше эти два хука жили ТОЛЬКО в
    // ветке ?record, и все проверки воды/света в обычной игре молча снимали
    // один и тот же кадр со спавна (камера не двигалась).
    (window as unknown as { __askaSetCam?: (x: number, y: number, z: number, yaw: number, pitch: number) => void }).__askaSetCam =
      (x, y, z, yaw, pitch) => {
        this.debugCamPose = [x, y, z, yaw, pitch];
      };
    // Смена времени суток БЕЗ перезагрузки мира. Важный нюанс: applyTimeOfDay
    // живёт в цикле кадра, поэтому одного присваивания dayTime мало — свет,
    // небо, PMREM-окружение и тени пересчитываются только следующим тиком.
    // Возвращаем уже применённое состояние, чтобы проверки не гадали.
    // ВАЖНО: имя __askaSetClock уже занято кинематическими часами (ниже, в
    // ветке ?record), поэтому время суток живёт под отдельным именем —
    // иначе скриншоты «на закате» молча снимали полдень.
    (window as unknown as { __askaSetTimeOfDay?: (t: number) => unknown }).__askaSetTimeOfDay = (t) => {
      this.frozenTime = ((t % 1) + 1) % 1;
      this.dayTime = this.frozenTime;
      return { dayTime: this.dayTime, sun: this.lighting.uSunIntensity.value as number };
    };

    // Крупнейший водоём вокруг точки. Нужен проверкам воды (scripts/qa.mjs):
    // раньше он жил только в ветке ?record, и в обычной игре камера для
    // съёмки воды молча вставала на траву.
    (window as unknown as { __askaPond?: (cx: number, cz: number, r: number) => unknown }).__askaPond = (
      cx: number, cz: number, r: number,
    ) => {
      const cells: number[][] = [];
      // Шаг 2 м: на шаге 3 небольшой пруд попадал в одну точку выборки,
      // и «лучший водоём» оставался пустым.
      for (let x = cx - r; x <= cx + r; x += 2) {
        for (let z = cz - r; z <= cz + r; z += 2) {
          const wl = this.terrain.waterLevelAt(x, z);
          if (wl > 0) cells.push([x, z, wl]);
        }
      }
      let best = { n: 0, x: 0, z: 0, y: 0 };
      for (const c of cells) {
        let n = 0;
        let sy = 0;
        for (const d of cells) {
          if (Math.abs(d[0] - c[0]) <= 10 && Math.abs(d[1] - c[1]) <= 10) {
            n++;
            sy += d[2];
          }
        }
        if (n > best.n) best = { n, x: c[0], z: c[1], y: Math.round(sy / n) };
      }
      return { cells: cells.length, best, around: cells.slice(0, 12) };
    };

    // Пересборка SWE-сетки вокруг точки (телепорт камеры не двигает её сам:
    // сетка переезжает только при смене 4-блочного ведра в tick). Для съёмок
    // и для будущих телепортов игрока это нужно явно.
    (window as unknown as { __askaRecenterWater?: (x: number, z: number) => void }).__askaRecenterWater =
      (x: number, z: number) => {
        this.waterBucketX = Math.floor(x / 4);
        this.waterBucketZ = Math.floor(z / 4);
        this.water.recenterTo(x, z);
        this.waterSurface.rebuild(this.waterColumnSampler);
      };

    // Шаг кадра для съёмки: время +dt, полный рендер, отдача JPEG.
    (window as unknown as { __askaFrameStep?: (dt: number) => string }).__askaFrameStep = (dt: number) => {
      this.cinematicPaused = true;
      tick(dt);
      this.cinematicPaused = false;
      return (document.querySelector('canvas') as HTMLCanvasElement).toDataURL('image/jpeg', 0.92);
    };

    // ??autostart=1 — обычная игра без меню (профилировщик, аудит картинки):
    // нужен тот же отладочный API, что и в записи (__askaPump и пр.), но с
    // живым rAF-циклом.
    if (recordMode || params0.has('autostart')) {
      // Прогрев: продвигаем таймлайн назад на recordWarmup кадров, прокручиваем
      // их без съёмки и возвращаем таймлайн туда, где стоит камера. Иначе
      // смена сцены (переезд воды, стриминг чанков) попадает в первый кадр.
      const clock0 = this.cinematicClock;
      if (this.cinematic && recordWarmup > 0) this.cinematicClock = Math.max(0, clock0 - recordWarmup / 60);
      this.cinematicPaused = true;
      for (let i = 0; i < recordWarmup; i++) tick(1 / 60);
      this.cinematicPaused = false;
      this.cinematicClock = clock0;
      if (this.cinematic) this.cinematicImpulseDone = true;
      const recWin = window as unknown as {
        __askaRecordStep?: (dt: number) => void;
        __askaPose?: (x: number, y: number, z: number, yaw: number, pitch: number) => void;
        __askaProbeFn?: () => unknown;
        __askaScan?: (step: number, half: number) => unknown;
      };
      recWin.__askaRecordStep = (dt: number) => tick(dt);
      // Для проверок в живой игре: время суток без перезагрузки мира
      (window as unknown as { __askaGame?: unknown }).__askaGame = {
        setTimeOfDay: (t: number) => {
          this.frozenTime = t;
          this.dayTime = t;
        },
      };
      // Для отладки: перемотка в момент всплеска и рендер кадра
      (window as unknown as { __askaSplashShot?: (afterS: number) => string }).__askaSplashShot = (
        afterS: number,
      ) => {
        this.cinematicClock = 11.4;
        this.cinematicScene = -1;
        this.cinematicImpulseDone = false;
        this.cinematicPaused = true;
        tick(1 / 30); // здесь срабатывает бросок
        for (let i = 0; i < Math.round(afterS * 30); i++) {
          this.skipRender = true;
          tick(1 / 30);
        }
        this.skipRender = false;
        tick(1 / 30);
        this.cinematicPaused = false;
        return (document.querySelector('canvas') as HTMLCanvasElement).toDataURL('image/jpeg', 0.9);
      };
      (window as unknown as { __askaFoamDebug?: (v: number) => void }).__askaFoamDebug = (v: number) => {
        (this.waterSurface.material.uniforms.uFoamAmount as { value: number }).value = v;
      };
      (window as unknown as { __askaSplashState?: () => unknown }).__askaSplashState = () => {
        const u = this.waterSurface.material.uniforms;
        return {
          age: u.uImpulseAge.value,
          strength: u.uImpulseStrength.value,
          center: [u.uImpulseCenter.value.x, u.uImpulseCenter.value.y],
          done: this.cinematicImpulseDone,
          t: this.cinematicClock,
          cam: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
        };
      };
      // Прогрев всей траектории ролика: стриминг чанков и вода прогреваются
      // один раз ДО съёмки, иначе генерация чанков на ходу стоит десятки
      // секунд на кадр (замерено: 55 с против 3 с на прогретом мире).
      (window as unknown as { __askaWarmPath?: (fromS: number, toS: number, dt: number) => number }).__askaWarmPath =
        (fromS: number, toS: number, dt: number) => {
          const n = Math.round((toS - fromS) / dt);
          this.cinematicPaused = true;
          for (let i = 0; i <= n; i++) {
            // Сцену меняем только на её границе: пересборка воды на каждом
            // шаге съедает память и время впустую (проверено — OOM)
            const tt = fromS + i * dt;
            const sc = tt >= 11 ? 3 : tt >= 7 ? 2 : tt >= 4 ? 1 : 0;
            if (sc !== this.cinematicScene) this.cinematicScene = -1;
            this.cinematicClock = tt;
            this.cinematicImpulseDone = true;
            this.skipRender = true;
            tick(dt);
          }
          this.skipRender = false;
          this.cinematicPaused = false;
          return n;
        };
      // Раздельный замер: тик без отрисовки / только отрисовка
      (window as unknown as { __askaSimOnly?: (dt: number) => void }).__askaSimOnly = (dt: number) => {
        this.skipRender = true; tick(dt); this.skipRender = false;
      };
      // QA Ф5-1: отрисовать ровно один кадр и вернуть его как dataURL.
      // Годится и для мира, и для UI-оверлеев (они не в canvas — для них
      // скрипт делает page.screenshot на замороженном цикле).
      (window as unknown as { __askaGameShot?: () => string }).__askaGameShot = () => {
        this.skipRender = false;
        tick(1 / 60);
        return (document.querySelector('canvas') as HTMLCanvasElement).toDataURL('image/jpeg', 0.92);
      };
      (window as unknown as { __askaRenderOnly?: () => void }).__askaRenderOnly = () => {
        if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
      };
      // Отладка раскадровки: поставить камеру и отрисовать один кадр
      const probe = window as unknown as { __askaProbe?: () => unknown };
      void probe;
      recWin.__askaProbeFn = () => {
        const bbox = (o: THREE.Object3D | null): number[] | null => {
          if (!o) return null;
          const b = new THREE.Box3().setFromObject(o);
          return [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z];
        };
        return {
          // Истинная поза камеры, которой рендерится кадр (может отличаться от
          // this.camera, если controls.object — другой объект)
          controlsPos: [this.player.controls.object.position.x, this.player.controls.object.position.y, this.player.controls.object.position.z],
          sceneCam: (() => { const c = this.composer ? (this.composer as unknown as { renderer: unknown }) : null; void c; return null; })(),
          cinematicClock: this.cinematicClock,
          hasCinematic: !!this.cinematic,
          paused: (this as unknown as { cinematicPaused?: boolean }).cinematicPaused ?? null,
          groundAt: [[0, 0], [-30, 70], [-44, 96], [-20, 64], [-10, 50], [-9, 42]].map(
            ([x, z]) => [x, z, this.terrain.groundHeightAt(x, z)],
          ),
          waterAt: [[-30, 70], [-10, 50], [-9, 42]].map(([x, z]) => [x, z, this.water.waterTopAt(x, z)]),
          worldBox: bbox(this.world.group),
          floraBox: bbox(this.flora ? this.flora.group : null),
          dayTime: this.dayTime,
          cam: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
          chunks: this.chunkManager ? (this.chunkManager as unknown as { loadedCount?: number }).loadedCount ?? null : null,
        };
      };
      // Крупнейший водоём в окне вокруг точки: центр, уровень, площадь
      (window as unknown as { __askaPond?: (cx: number, cz: number, r: number) => unknown }).__askaPond = (
        cx: number, cz: number, r: number,
      ) => {
        const cells: number[][] = [];
        // Шаг 2 м, а не 3: на шаге 3 небольшой пруд (10×14 м) попадал в одну
        // точку, `best` оставался пустым, и все проверки воды молча уезжали
        // «в спавн» — камера смотрела на траву вместо воды.
        for (let x = cx - r; x <= cx + r; x += 2) {
          for (let z = cz - r; z <= cz + r; z += 2) {
            const wl = this.terrain.waterLevelAt(x, z);
            if (wl > 0) cells.push([x, z, wl]);
          }
        }
        let best = { n: 0, x: 0, z: 0, y: 0 };
        for (const c of cells) {
          let n = 0, sy = 0;
          for (const d of cells) if (Math.abs(d[0] - c[0]) <= 10 && Math.abs(d[1] - c[1]) <= 10) { n++; sy += d[2]; }
          if (n > best.n) best = { n, x: c[0], z: c[1], y: Math.round(sy / n) };
        }
        return { cells: cells.length, best, around: cells.slice(0, 12) };
      };
      // Карта колонок: земля, вода, верхний непустой блок (крона) — чтобы
      // построить траекторию камеры по свободному воздуху, а не сквозь лес
      (window as unknown as { __askaCols?: (x0: number, x1: number, z0: number, z1: number, step: number) => unknown }).__askaCols =
        (x0: number, x1: number, z0: number, z1: number, step: number) => {
          const out: number[][] = [];
          for (let x = x0; x <= x1; x += step) {
            for (let z = z0; z <= z1; z += step) {
              let top = 0;
              for (let y = 60; y >= 1; y--) {
                if (blockIdOf(this.world.getBlockWorld(x, y, z)) !== BlockId.Air) { top = y; break; }
              }
              out.push([x, z, this.terrain.groundHeightAt(x, z), this.terrain.waterLevelAt(x, z), top]);
            }
          }
          return out;
        };
      // Поиск воды по ГЕНЕРАТОРУ (не по SWE-сетке у камеры): где вообще есть вода
      (window as unknown as { __askaWaterScan?: () => unknown }).__askaWaterScan = () => {
        const cells: number[][] = [];
        for (let x = -132; x <= -28; x += 4) {
          for (let z = -132; z <= -28; z += 4) {
            const wl = this.terrain.waterLevelAt(x, z);
            if (wl > 0) cells.push([x, z, wl, this.terrain.groundHeightAt(x, z)]);
          }
        }
        // Плотность воды в окне 16×16 — центры водоёмов
        const best: number[][] = [];
        for (let x = -128; x <= -32; x += 8) {
          for (let z = -128; z <= -32; z += 8) {
            let n = 0, sy = 0;
            for (const c of cells) if (Math.abs(c[0] - x) <= 8 && Math.abs(c[1] - z) <= 8) { n++; sy += c[2]; }
            if (n > 20) best.push([x, z, n, Math.round(sy / n)]);
          }
        }
        best.sort((a, b) => b[2] - a[2]);
        return { total: cells.length, lakes: best.slice(0, 8), sample: cells.slice(0, 20) };
      };
      // Поиск берега/леса для раскадровки
      recWin.__askaScan = (step: number, half: number) => {
        const shores: number[][] = [];
        const trees: number[][] = [];
        for (let sx = -half; sx <= half; sx += step) {
          for (let sz = -half; sz <= half; sz += step) {
            const g = this.terrain.groundHeightAt(sx, sz);
            const w = this.water.waterTopAt(sx, sz);
            if (w !== null && g - w >= 0 && g - w <= 2) shores.push([sx, sz, g, w]);
            if (g > 16 && g < 26 && w === null) trees.push([sx, sz, g]);
          }
        }
        return { ns: shores.length, nt: trees.length, shores: shores.slice(0, 60), trees: trees.slice(0, 40) };
      };
      recWin.__askaPose = (x, y, z, yaw, pitch) => {
        if (this.cinematic) this.cinematicClock = -1e6; // кинематик не перетирает позу
        this.camera.position.set(x, y, z);
        this.camera.rotation.set(pitch, yaw, 0, 'YXZ');
        if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
      };
      // Отладка раскадровки: поставить камеру из консоли, без перезагрузки мира
      // Прокачка мира без движения кинематики: ожидание стриминга чанков
      // __askaPump(dt, n) — n тиков без движения таймлайна; render=false гонит
      // только стриминг чанков (в 100 раз дешевле полного кадра)
      (window as unknown as { __askaPump?: (dt: number, n?: number, render?: boolean) => void }).__askaPump = (
        dt: number,
        n = 1,
        render = true,
      ) => {
        this.cinematicPaused = true;
        for (let i = 0; i < n; i++) {
          this.skipRender = !render || i < n - 1;
          tick(dt);
        }
        this.skipRender = false;
        this.cinematicPaused = false;
      };
      // Перемотка кинематического таймлайна в секунду t: ставит часы, воду под
      // новую сцену и камеру — без прокрутки всех кадров заново.
      (window as unknown as { __askaSeek?: (t: number) => void }).__askaSeek = (t: number) => {
        this.cinematicClock = t;
        this.cinematicScene = -1; // заставит applyCinematic переставить воду
        this.applyCinematic(t);
        this.cinematicImpulseDone = true;
        this.cinematicPaused = true;
        tick(1 / 60);
        this.cinematicPaused = false;
      };
      // Отладка раскадровки: перемотка кинематического таймлайна в секунду T
      // Отладка раскадровки: поза камеры + замороженное время суток
      (window as unknown as { __askaDebugCam?: (o: { x: number; y: number; z: number; yaw: number; pitch: number; tod: number }) => void }).__askaDebugCam = (o) => {
        this.debugCamPose = [o.x, o.y, o.z, o.yaw, o.pitch];
        this.debugFree = true;
        this.debugTod = o.tod;
        this.frozenTime = o.tod;
        this.dayTime = o.tod;
      };
      (window as unknown as { __askaSetClock?: (t: number) => void }).__askaSetClock = (t: number) => {
        this.cinematicClock = t;
      };
      (window as unknown as { __askaSetCam?: (x: number, y: number, z: number, yaw: number, pitch: number) => void }).__askaSetCam =
        (x, y, z, yaw, pitch) => { this.debugCamPose = [x, y, z, yaw, pitch]; };
      // Кадры выдаёт скрипт (__askaPump / __askaRecordStep). При ??autostart=1
      // цикл rAF, наоборот, должен жить — это обычная игра без меню.
      if (recordMode) return;
    }

    // ?norender=1 — полный игровой тик без отрисовки (для тестов физики/дропов)
    const noRender = params0.get('norender') === '1';
    if (noRender) this.skipRender = true;

    const loop = () => {
      this.rafId = requestAnimationFrame(loop);
      const dt = Math.min(this.clock.getDelta(), 0.1);
      tick(dt);
    };
    loop();
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.player.dispose();
    this.chunkManager.dispose();
    this.world.dispose();
    this.atlas.dispose();
    this.inventoryScreen.dispose();
    this.drops.dispose();
    this.crack.dispose();
    this.impacts.dispose();
    this.blastEffects.dispose();
    this.tntFuses.clear();
    this.blastQueue.length = 0;
    this.sakuraPetals?.dispose();
    this.waterSurface.dispose();
    this.composer?.dispose();
    this.pmremSky?.dispose();
    this.refractRT?.dispose();
    this.refractDepth?.dispose();
    this.envRT?.dispose();
    this.pmrem?.dispose();
    this.profiler.dispose();
    this.renderer.dispose();
  }
}
