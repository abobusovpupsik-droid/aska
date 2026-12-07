import * as THREE from 'three';

/**
 * Общие uniform'ы освещения ASKA (Подшаг А).
 * Один объект разделяется материалом мира, sky-домом и игровым циклом —
 * менять можно из любого места, шейдеры подхватят.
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
  uFogColor: { value: THREE.Color };
  uFogDensity: { value: number };
  uInscatterColor: { value: THREE.Color };
  uInscatterStrength: { value: number };
  uShadowMap0: { value: THREE.Texture | null };
  uShadowMap1: { value: THREE.Texture | null };
  uShadowMatrix0: { value: THREE.Matrix4 };
  uShadowMatrix1: { value: THREE.Matrix4 };
  uShadowMapSize0: { value: THREE.Vector2 };
  uShadowMapSize1: { value: THREE.Vector2 };
  uShadowSplit: { value: number };
  uShadowsReady: { value: number };
  uShadowsEnabled: { value: number };
  uSkyAmbient: { value: THREE.Color };
  uGroundAmbient: { value: THREE.Color };
  uGlowPos0: { value: THREE.Vector3 };
  uGlowPos1: { value: THREE.Vector3 };
  uGlowIntensity0: { value: number };
  uGlowIntensity1: { value: number };
}

export function createLightingUniforms(): LightingUniforms {
  return {
    uSunDir: { value: new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
    uSunColor: { value: new THREE.Color(0xfff2dd) },
    uSunIntensity: { value: 3.1 },
    uMoonDir: { value: new THREE.Vector3(-0.5, 0.7, -0.3).normalize() },
    uMoonColor: { value: new THREE.Color(0xb9c8ff) },
    uMoonIntensity: { value: 0.35 },
    uNightFactor: { value: 0 },
    uDayFactor: { value: 1 },
    uFogColor: { value: new THREE.Color(0xa8c2dc) },
    uFogDensity: { value: 0.0042 },
    uInscatterColor: { value: new THREE.Color(1.0, 0.62, 0.32) },
    uInscatterStrength: { value: 0.0 },
    uShadowMap0: { value: null },
    uShadowMap1: { value: null },
    uShadowMatrix0: { value: new THREE.Matrix4() },
    uShadowMatrix1: { value: new THREE.Matrix4() },
    uShadowMapSize0: { value: new THREE.Vector2(2048, 2048) },
    uShadowMapSize1: { value: new THREE.Vector2(1024, 1024) },
    uShadowSplit: { value: 48.0 },
    uShadowsReady: { value: 0 },
    uShadowsEnabled: { value: 1 },
    uSkyAmbient: { value: new THREE.Color(0x5f7591) },
    uGroundAmbient: { value: new THREE.Color(0x3a332c) },
    uGlowPos0: { value: new THREE.Vector3(0, -10000, 0) },
    uGlowPos1: { value: new THREE.Vector3(0, -10000, 0) },
    uGlowIntensity0: { value: 0 },
    uGlowIntensity1: { value: 0 },
  };
}

/**
 * Состояние времени суток. time ∈ [0, 1):
 * 0.00 полночь · 0.25 восход · 0.50 полдень · 0.75 закат
 * Игровой день = DAY_SECONDS реального времени (по умолчанию 20 минут).
 */
export const DAY_SECONDS = 1200;

export interface TimeOfDay {
  time: number; // 0..1
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  dayFactor: number; // 0 ночь → 1 день
  nightFactor: number; // обратное
  sunElevation: number; // sin угла (−1..1)
}

export function computeTimeOfDay(time: number): TimeOfDay {
  const t = ((time % 1) + 1) % 1;
  // Высота солнца: sin(4*t-π/2): t=0.25 восход(0), t=0.5 полдень(1), t=0.75 закат(0)
  const sunElevation = Math.sin((t - 0.25) * Math.PI * 2);
  // Азимут: полные 2π за сутки, стартует с востока утром
  const azimuth = (t - 0.25) * Math.PI * 2;
  const horizontal = Math.sqrt(Math.max(0, 1 - sunElevation * sunElevation));
  const sunDir = new THREE.Vector3(
    Math.cos(azimuth) * horizontal,
    sunElevation,
    Math.sin(azimuth) * horizontal,
  ).normalize();
  const moonDir = sunDir.clone().negate();

  const dayFactor = smoothstep(-0.09, 0.22, sunElevation);
  const nightFactor = 1 - dayFactor;

  return { time: t, sunDir, moonDir, dayFactor, nightFactor, sunElevation };
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const DAY_ZENITH = new THREE.Color(0x3f719f);
const DAY_HORIZON = new THREE.Color(0xa9c6de);
const DAY_FOG = new THREE.Color(0xa9c6de);
const SUNSET_ZENITH = new THREE.Color(0x3d3a6e);
const SUNSET_HORIZON = new THREE.Color(0xff9750);
const SUNSET_FOG = new THREE.Color(0xd8906a);
const NIGHT_ZENITH = new THREE.Color(0x050b1c);
const NIGHT_HORIZON = new THREE.Color(0x101a30);
const NIGHT_FOG = new THREE.Color(0x0e1727);

const SUN_WHITE = new THREE.Color(0xfff3de);
const SUN_LOW = new THREE.Color(0xffa050);

export interface SkyColors {
  zenith: THREE.Color;
  horizon: THREE.Color;
  fog: THREE.Color;
  sunsetStrength: number;
}

/** Раскраска неба/тумана/солнца по высоте солнца; возвращает палитру для sky-dome */
export function applyTimeOfDay(uniforms: LightingUniforms, tod: TimeOfDay): SkyColors {
  const el = tod.sunElevation;
  const day = tod.dayFactor;

  // Затмение/закат: сила заката — пик на |el| < 0.22
  const sunsetStrength = Math.max(0, 1 - Math.abs(el) / 0.24) * (el > -0.12 ? 1 : 0);

  // Солнце: белое днём, оранжевое у горизонта
  uniforms.uSunColor.value.copy(SUN_WHITE).lerp(SUN_LOW, Math.min(1, sunsetStrength * 1.15));
  uniforms.uSunIntensity.value = 3.1 * day;
  uniforms.uSunDir.value.copy(tod.sunDir);

  // Луна (противоположна солнцу)
  uniforms.uMoonDir.value.copy(tod.moonDir);
  uniforms.uMoonIntensity.value = 0.4 * tod.nightFactor;
  uniforms.uNightFactor.value = tod.nightFactor;
  uniforms.uDayFactor.value = day;

  // Зенит/горизонт/туман: ночь → закат → день
  const zenith = new THREE.Color().copy(NIGHT_ZENITH).lerp(DAY_ZENITH, day);
  const horizon = new THREE.Color().copy(NIGHT_HORIZON).lerp(DAY_HORIZON, day);
  const fog = new THREE.Color().copy(NIGHT_FOG).lerp(DAY_FOG, day);
  // Закатный оттенок
  zenith.lerp(SUNSET_ZENITH, sunsetStrength * 0.65);
  horizon.lerp(SUNSET_HORIZON, sunsetStrength * 0.85);
  fog.lerp(SUNSET_FOG, sunsetStrength * 0.6);

  uniforms.uFogColor.value.copy(fog);
  uniforms.uFogDensity.value = 0.0042;
  uniforms.uInscatterColor.value.copy(horizon).lerp(new THREE.Color(1, 0.55, 0.25), sunsetStrength);
  uniforms.uInscatterStrength.value = 0.22 + sunsetStrength * 0.75;

  // Непрямой свет: дневная румба неба → ночная тёмно-синяя; закат греет землю
  const skyAmbDay = new THREE.Color(0xaec6de);
  const skyAmbNight = new THREE.Color(0x1a2338);
  const skyAmb = skyAmbNight.clone().lerp(skyAmbDay, day);
  skyAmb.lerp(new THREE.Color(0xd98a52), sunsetStrength * 0.35);
  const groundAmbDay = new THREE.Color(0x6b5f4f);
  const groundAmbNight = new THREE.Color(0x11111a);
  const groundAmb = groundAmbNight.clone().lerp(groundAmbDay, day);
  groundAmb.lerp(new THREE.Color(0x8a5c34), sunsetStrength * 0.4);
  uniforms.uSkyAmbient.value.copy(skyAmb);
  uniforms.uGroundAmbient.value.copy(groundAmb);

  return { zenith, horizon, fog, sunsetStrength };
}

