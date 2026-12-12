/**
 * Обёртка совместимости realism-effects@1.1.2 ↔ three r170.
 *
 * 1) Compose-шейдер SSGI обращается к OptimizedCineonToneMapping — эта функция
 *    удалена из ShaderChunk tonemapping_pars_fragment в новых three (есть
 *    CineonToneMapping — та же формула Hejl–Burgess-Dawson). Маппим при
 *    конструировании; прочие куски шейдера валидны в r170.
 * 3) giBoost (опция свыше SSGIOptions, не из realism-effects): амплитуда
 *    непрямого света в denoise перед сложением с directLight. giBoost=1 — no-op.
 * 2) В denoise-проходе realism-effects делает
 *      `if (depthTexel.r > 0.9999 || dot(depthTexel.rgb, depthTexel.rgb) == 0.0) discard;`
 *    При RGBA-packed глубине (RGBA_DEPTH_PACKING, r = depth при v<1) проверка
 *    отбрасывала все пиксели глубже ~99.99% z-буфера (у нас near=0.1/far=1000 →
 *    z ≳ 500 м): discard → пиксели никогда не пишутся → текстура остаётся
 *    чёрной → дальний террейн чёрный при чистой консоли. Проверку r>0.9999
 *    удаляем; dot==0 (непакованное «всё по нулям» = пиксель не отрендерился)
 *    сохраняем как guard.
 */
import { SSGIEffect } from 'realism-effects';
import type { SSGIOptions, VelocityDepthNormalPass } from 'realism-effects';
import type { Scene, Camera } from 'three';

export class SsgiEffectCompat extends SSGIEffect {
  /** Живые uniform'ы честности отскока (обновляет Game каждый кадр) */
  readonly honesty: Record<string, { value: number }> = {};

  constructor(
    scene: Scene,
    camera: Camera,
    velocityDepthNormalPass: VelocityDepthNormalPass,
    options: SSGIOptions & {
      giBoost?: number;
      dayGate?: number;
      dayFloor?: number;
      maxGiRatio?: number;
      /** Опорная интенсивность солнца в полдень (для доли дневного света) */
      sunRef?: { value: number };
    },
  ) {
    const {
      giBoost = 1,
      dayGate = 1,
      dayFloor = 0,
      maxGiRatio = 0,
      sunRef,
      ...ssgiOptions
    } = options;
    super(scene, camera, velocityDepthNormalPass, ssgiOptions);
    this.setFragmentShader(
      this.getFragmentShader()
        .split('OptimizedCineonToneMapping').join('CineonToneMapping')
        .replace(/\n[ \t]*#pragma tonemapping_pars_fragment[ \t]*\n/, '\n')
        // Экспозицией владеет ExposureEffect(0.85) в конце цепочки; без этого
        // geometry-пиксели умножались бы на toneMappingExposure ещё и в compose
        // (sky-пиксели — нет): двойной счёт экспозиции.
        .replace('ssgiClr*=toneMappingExposure;', ''),
    );
    // GI amplitude boost (просьба пользователя: картинка «должна цвести»).
    // Прямой свет (+=directLight) не масштабируется — только непрямой.
    // Живые uniform'ы честности: их значения обновляются каждый кадр из Game.
    // dayGate — доля дневного света 0..1, по ней гаснет отскок ночью.
    this.honesty = {
      uGiBoost: { value: giBoost },
      uDayGate: { value: 1 },
      uDayFloor: { value: dayFloor },
      uMaxGiRatio: { value: maxGiRatio },
    };
    const denoiseMat0 = (this as any).svgf?.denoisePass?.fullscreenMaterial;
    if (denoiseMat0?.fragmentShader?.includes('denoisedColor[0]+=directLight;')) {
      // ФОРМУЛА ЧЕСТНОГО ОТСКОКА.
      // gi  = denoisedColor[0]  — непрямой свет из лучей (% излучения)
      // dir = directLight       — прямой свет, посчитанный физически
      // Гейт: gi *= mix(dayFloor, 1, dayGate) — ночью отскока почти нет.
      // Ограничитель: gi ≤ maxGiRatio · dir — отскок не «изобретает» свет,
      // а только добавляет к уже освещённому. Именно это убирает свечение
      // в темноте, которое давал голый giBoost ×4.
      denoiseMat0.fragmentShader = denoiseMat0.fragmentShader.replace(
        'denoisedColor[0]+=directLight;',
        [
          '{',
          ' float gate = mix(uDayFloor, 1.0, clamp(uDayGate, 0.0, 1.0));',
          ' vec3 gi = denoisedColor[0] * uGiBoost * gate;',
          ' if (uMaxGiRatio > 0.0) {',
          '   vec3 cap = directLight * uMaxGiRatio + vec3(0.0005);',
          '   gi = min(gi, cap);',
          ' }',
          ' denoisedColor[0] = gi + directLight;',
          '}',
        ].join('\n'),
      );
      // Объявляем uniform'ы в шейдере один раз
      if (!denoiseMat0.fragmentShader.includes('uniform float uGiBoost;')) {
        denoiseMat0.fragmentShader = 'uniform float uGiBoost;\nuniform float uDayGate;\nuniform float uDayFloor;\nuniform float uMaxGiRatio;\n' + denoiseMat0.fragmentShader;
      }
      denoiseMat0.uniforms = { ...(denoiseMat0.uniforms ?? {}), ...this.honesty };
      denoiseMat0.needsUpdate = true;
    }
    const denoiseMat = (this as any).svgf?.denoisePass?.fullscreenMaterial;
    if (denoiseMat?.fragmentShader?.includes('depthTexel.r > 0.9999')) {
      // точное соответствие необязательно: в минифицированном dist нет пробелов
      denoiseMat.fragmentShader = denoiseMat.fragmentShader.replace('depthTexel.r>0.9999', 'false');
      denoiseMat.needsUpdate = true;
    } else if (denoiseMat?.fragmentShader?.includes('depthTexel.r>0.9999')) {
      denoiseMat.fragmentShader = denoiseMat.fragmentShader.replace('depthTexel.r>0.9999', 'false');
      denoiseMat.needsUpdate = true;
    }
  }
}
