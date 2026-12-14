import * as THREE from 'three';
import { LIGHTING, koschmiederBeta } from './LightingConfig';
import { evaluateHosek } from './hosekWilkie';

/**
 * Общие uniform'ы освещения ASKA (Свет v2).
 * Один объект разделяется материалом мира и игровым циклом —
 * менять можно из любого места, шейдеры подхватят.
 *
 * Атмосфера теперь:
 *   прямой свет  = солнце × N·L × CSM-тени × (запечённый skyVis)
 *   небо         = Preetham (в куполе и в воздухе/airlight)
 *   туман        = Косchmieder: T(d) = e^{−σd}, σ = 3.912 / V (LightingConfig)
 */

export interface LightingUniforms {
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uSunIntensity: { value: number };
  uMoonDir: { value: THREE.Vector3 };
  uMoonColor: { value: THREE.Color };
  uMoonIntensity: { value: number };
  uNightFactor: { value: number };
  uDayFactor: { value: number };
  // Атмосфера / Косchmieder
  uTurbidity: { value: number };
  uSkyBrightness: { value: number };
  uSkyModel: { value: number };
  uHosek: { value: Float32Array };
  uFogBeta: { value: number };
  uFogBaseY: { value: number };
  uFogHeight: { value: number };
  uFogMin: { value: number };
  uNightFog: { value: THREE.Color };
  uCaveFogColor: { value: THREE.Color };
  // Тени
  uShadowMap0: { value: THREE.Texture | null };
  uShadowMap1: { value: THREE.Texture | null };
  uShadowMatrix0: { value: THREE.Matrix4 };
  uShadowMatrix1: { value: THREE.Matrix4 };
  uShadowMapSize0: { value: THREE.Vector2 };
  uShadowMapSize1: { value: THREE.Vector2 };
  uShadowSplit: { value: number };
  uShadowMaxDistance: { value: number };
  uNormalBias: { value: number };
  uShadowsReady: { value: number };
  uShadowsEnabled: { value: number };
  // Непрямой свет
  uSkyAmbient: { value: THREE.Color };
  uGroundAmbient: { value: THREE.Color };
  // Свечение Glowrock
  uGlowPos0: { value: THREE.Vector3 };
  uGlowPos1: { value: THREE.Vector3 };
  uGlowIntensity0: { value: number };
  uGlowIntensity1: { value: number };
  uGlowColor: { value: THREE.Color };
  uGlowDistance: { value: number };
  uBlockGlowIntensity: { value: number };
  // Микро-блик Cook–Torrance (GGX)
  uGlintEnabled: { value: number };
  uGlintStrength: { value: number };
  uGlintRoughness: { value: number };
  uGlintF0: { value: number };
}

export function createLightingUniforms(): LightingUniforms {
  const cfg = LIGHTING;
  return {
    uSunDir: { value: new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
    uSunColor: { value: new THREE.Color(cfg.sun.colorDay) },
    uSunIntensity: { value: cfg.sun.intensity },
    uMoonDir: { value: new THREE.Vector3(-0.5, 0.7, -0.3).normalize() },
    uMoonColor: { value: new THREE.Color(cfg.moon.color) },
    uMoonIntensity: { value: cfg.moon.intensity },
    uNightFactor: { value: 0 },
    uDayFactor: { value: 1 },
    uTurbidity: { value: cfg.sky.turbidity },
    uSkyBrightness: { value: cfg.sky.skyBrightness },
    uSkyModel: { value: cfg.sky.model === 'hosek' ? 0 : 1 },
    uHosek: { value: evaluateHosek(cfg.sky.turbidity, cfg.sky.groundAlbedo, Math.PI / 3).values },
    uFogBeta: { value: koschmiederBeta(cfg.fog.visibilityMeters) },
    uFogBaseY: { value: cfg.fog.heightBaseY },
    uFogHeight: { value: cfg.fog.heightFalloff },
    uFogMin: { value: cfg.fog.heightMinFactor },
    uNightFog: { value: new THREE.Color(cfg.sky.nightHorizon) },
    uCaveFogColor: { value: new THREE.Color(cfg.fog.caveFogColor) },
    uShadowMap0: { value: null },
    uShadowMap1: { value: null },
    uShadowMatrix0: { value: new THREE.Matrix4() },
    uShadowMatrix1: { value: new THREE.Matrix4() },
    uShadowMapSize0: { value: new THREE.Vector2(cfg.shadows.cascade0, cfg.shadows.cascade0) },
    uShadowMapSize1: { value: new THREE.Vector2(cfg.shadows.cascade1, cfg.shadows.cascade1) },
    uShadowSplit: { value: cfg.shadows.split },
    uShadowMaxDistance: { value: cfg.shadows.maxDistance },
    uNormalBias: { value: cfg.shadows.normalBias },
    uShadowsReady: { value: 0 },
    uShadowsEnabled: { value: 1 },
    uSkyAmbient: { value: new THREE.Color(cfg.ambient.skyDay) },
    uGroundAmbient: { value: new THREE.Color(cfg.ambient.groundDay) },
    uGlowPos0: { value: new THREE.Vector3(0, -10000, 0) },
    uGlowPos1: { value: new THREE.Vector3(0, -10000, 0) },
    uGlowIntensity0: { value: 0 },
    uGlowIntensity1: { value: 0 },
    uGlowColor: { value: new THREE.Color(cfg.glowrock.color) },
    uGlowDistance: { value: cfg.glowrock.dynamicDistance },
    uBlockGlowIntensity: { value: cfg.glowrock.intensity },
    uGlintEnabled: { value: cfg.glint.enabled ? 1 : 0 },
    uGlintStrength: { value: cfg.glint.strength },
    uGlintRoughness: { value: cfg.glint.roughness },
    uGlintF0: { value: cfg.glint.fresnelF0 },
  };
}

/**
 * Состояние времени суток. time ∈ [0, 1):
 * 0.00 полночь · 0.25 восход · 0.50 полдень · 0.75 закат
 * Игровой день = LightingConfig.time.dayLengthSeconds реального времени.
 */
export const DAY_SECONDS = LIGHTING.time.dayLengthSeconds;

export interface TimeOfDay {
  time: number; // 0..1
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  dayFactor: number; // 0 ночь → 1 день
  nightFactor: number; // обратное
  sunElevation: number; // sin угла (−1..1)
  thetaS: number; // зенитный угол солнца, рад (для шейдера/диагностики)
}

export function computeTimeOfDay(time: number): TimeOfDay {
  const t = ((time % 1) + 1) % 1;
  // Высота солнца: sin((t−0.25)·2π): t=0.25 восход(0), t=0.5 полдень(1), t=0.75 закат(0)
  const sunElevation = Math.sin((t - 0.25) * Math.PI * 2);
  const azimuth = (t - 0.25) * Math.PI * 2;
  const horizontal = Math.sqrt(Math.max(0, 1 - sunElevation * sunElevation));
  const sunDir = new THREE.Vector3(
    Math.cos(azimuth) * horizontal,
    sunElevation,
    Math.sin(azimuth) * horizontal,
  ).normalize();
  const moonDir = sunDir.clone().negate();
  const thetaS = Math.acos(THREE.MathUtils.clamp(sunDir.y, -1, 1));

  const dayFactor = smoothstep(-0.09, 0.22, sunElevation);
  const nightFactor = 1 - dayFactor;

  return { time: t, sunDir, moonDir, dayFactor, nightFactor, sunElevation, thetaS };
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const SUN_WHITE = new THREE.Color(LIGHTING.sun.colorDay);
const SUN_LOW = new THREE.Color(LIGHTING.sun.colorLow);
const SKY_DAY = new THREE.Color(LIGHTING.ambient.skyDay);
const SKY_NIGHT = new THREE.Color(LIGHTING.ambient.skyNight);
const GROUND_DAY = new THREE.Color(LIGHTING.ambient.groundDay);
const GROUND_NIGHT = new THREE.Color(LIGHTING.ambient.groundNight);
const SUNSET_WARM = new THREE.Color(LIGHTING.ambient.sunsetWarm);

/**
 * Применяет состояние времени суток к uniforms.
 * Палитры зенит/горизонт/туман больше не нужны — небо и airlight
 * эмерджентно вычисляются Preetham-моделью в шейдерах.
 */
export function applyTimeOfDay(uniforms: LightingUniforms, tod: TimeOfDay): void {
  const el = tod.sunElevation;
  const day = tod.dayFactor;

  // Коэффициенты Hosek–Wilkie на CPU (квинтический Безье, ~100 flops)
  const eta = Math.asin(THREE.MathUtils.clamp(el, 0, 1));
  uniforms.uHosek.value.set(
    evaluateHosek(LIGHTING.sky.turbidity, LIGHTING.sky.groundAlbedo, eta).values,
  );
  uniforms.uSkyModel.value = LIGHTING.sky.model === 'hosek' ? 0 : 1;

  // Сила заката — пик при |el| < 0.22; влияет только на цвет солнца и тёплый подогрев румбы
  const sunsetStrength = Math.max(0, 1 - Math.abs(el) / 0.24) * (el > -0.12 ? 1 : 0);

  uniforms.uSunColor.value.copy(SUN_WHITE).lerp(SUN_LOW, Math.min(1, sunsetStrength * 1.15));
  uniforms.uSunIntensity.value = LIGHTING.sun.intensity * (0.12 + 0.88 * day);
  uniforms.uSunDir.value.copy(tod.sunDir);

  uniforms.uMoonDir.value.copy(tod.moonDir);
  uniforms.uMoonIntensity.value = LIGHTING.moon.intensity * tod.nightFactor;
  uniforms.uNightFactor.value = tod.nightFactor;
  uniforms.uDayFactor.value = day;

  // Непрямой свет: дневная румба неба → ночная тёмно-синяя; закат подогревает землю
  const skyAmb = SKY_NIGHT.clone().lerp(SKY_DAY, day);
  skyAmb.lerp(SUNSET_WARM, sunsetStrength * 0.35);
  const groundAmb = GROUND_NIGHT.clone().lerp(GROUND_DAY, day);
  groundAmb.lerp(new THREE.Color(0x8a5c34), sunsetStrength * 0.4);
  // Вклад неба/земли в непрямой свет. Было жёстко 0.8; теперь из конфига и с
  // подмесом «горизонта» — днём тени должны быть синеватыми, а не чёрными.
  const fill = 0.16 * day;
  skyAmb.multiplyScalar(LIGHTING.ambient.bounce + fill);
  groundAmb.multiplyScalar(LIGHTING.ambient.bounce + fill);
  uniforms.uSkyAmbient.value.copy(skyAmb);
  uniforms.uGroundAmbient.value.copy(groundAmb);

  // Glowrock (константы из конфига)
  // uGlowPos* выставляет Game по ближайшим эммиттерам
}
