/**
 * ColorGradingEffect — кинематографичная LMT-ступень в линейном HDR
 * (после экспозиции, до тон-маппинга AGX):
 *
 *   HDR × uWB (баланс белого) → vibrance (защищает уже насыщенные)
 *   → saturation → contrast (вокруг линейного mid-gray 0.18)
 *   → холодные тени (smoothstep-тинт тёмной области)
 *
 * Не ломает физику: работает мультипликативно/через luma-миксы,
 * до AGX — тени AGX остаются «плёночными», цвета не слабеют.
 */
import { Effect } from 'postprocessing';
import { Uniform, Vector3 } from 'three';

const FRAGMENT = /* glsl */ `
uniform vec3 uWB;
uniform float uVibrance;
uniform float uSaturation;
uniform float uContrast;
uniform float uPivot;
uniform vec3 uShadowTint;
uniform float uShadowRange;
uniform float uShadowStrength;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = inputColor.rgb;

  // Баланс белого (линейный мультипликатор)
  c *= uWB;

  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float maxc = max(c.r, max(c.g, c.b));
  float minc = min(c.r, min(c.g, c.b));
  float sat = maxc - minc;

  // Vibrance: усиливает блеклые цвета, не трогая насыщенные
  float vib = uVibrance * (1.0 - clamp(sat, 0.0, 1.0));
  c = mix(vec3(luma), c, 1.0 + vib);

  // Saturation: глобально
  c = mix(vec3(luma), c, 1.0 + uSaturation);

  // Contrast вокруг линейного mid-gray (0.18)
  c = (c - uPivot) * (1.0 + uContrast) + uPivot;

  // Холодные тени: умножаем тёмную часть кадра на тинт
  float luma2 = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float shadowW = (1.0 - smoothstep(0.0, uShadowRange, luma2)) * uShadowStrength;
  c = mix(c, c * uShadowTint, shadowW);

  outputColor = vec4(max(c, vec3(0.0)), inputColor.a);
}
`;

export interface GradingOptions {
  /** Баланс белого, линейные мультипликаторы (r, g, b) */
  whiteBalance?: [number, number, number];
  vibrance?: number;
  saturation?: number;
  contrast?: number;
  pivot?: number;
  /** Тинт теней (линейный RGB), напр. голубоватый */
  shadowTint?: [number, number, number];
  shadowRange?: number;
  shadowStrength?: number;
}

export class ColorGradingEffect extends Effect {
  constructor(options: GradingOptions = {}) {
    const wb = options.whiteBalance ?? [1.08, 1.0, 0.9];
    const st = options.shadowTint ?? [0.82, 0.93, 1.16];
    super('ColorGradingEffect', FRAGMENT, {
      uniforms: new Map<string, Uniform>([
        ['uWB', new Uniform(new Vector3(wb[0], wb[1], wb[2]))],
        ['uVibrance', new Uniform(options.vibrance ?? 0.22)],
        ['uSaturation', new Uniform(options.saturation ?? 0.14)],
        ['uContrast', new Uniform(options.contrast ?? 0.08)],
        ['uPivot', new Uniform(options.pivot ?? 0.18)],
        ['uShadowTint', new Uniform(new Vector3(st[0], st[1], st[2]))],
        ['uShadowRange', new Uniform(options.shadowRange ?? 0.32)],
        ['uShadowStrength', new Uniform(options.shadowStrength ?? 0.5)],
      ]),
    });
  }
}
