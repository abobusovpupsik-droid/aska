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
  constructor(
    scene: Scene,
    camera: Camera,
    velocityDepthNormalPass: VelocityDepthNormalPass,
    options: SSGIOptions & { giBoost?: number },
  ) {
    const { giBoost = 1, ...ssgiOptions } = options;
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
    const denoiseMat0 = (this as any).svgf?.denoisePass?.fullscreenMaterial;
    if (denoiseMat0?.fragmentShader?.includes('denoisedColor[0]+=directLight;') && giBoost !== 1) {
      denoiseMat0.fragmentShader = denoiseMat0.fragmentShader.replace(
        'denoisedColor[0]+=directLight;',
        `denoisedColor[0] = denoisedColor[0] * ${Number(giBoost).toFixed(4)} + directLight;`,
      );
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
