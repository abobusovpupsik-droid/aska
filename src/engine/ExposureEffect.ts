/**
 * Экспозиция линейного HDR перед ACES (postprocessing ToneMappingEffect
 * принимает exposure не везде/не имеет его — ACES_FILMIC там фиксирован).
 * Умножает входной HDR на uExposure. Blend SRC (заменяет цвет), opacity 1.
 */
import { Effect } from 'postprocessing';
import { Uniform } from 'three';

const FRAGMENT = /* glsl */ `
uniform float exposure;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  outputColor = vec4(inputColor.rgb * exposure, inputColor.a);
}
`;

export class ExposureEffect extends Effect {
  constructor(exposure = 1.0) {
    super('ExposureEffect', FRAGMENT, {
      uniforms: new Map<string, Uniform>([['exposure', new Uniform(exposure)]]),
    });
  }
  get exposure(): number {
    return this.uniforms.get('exposure')!.value as number;
  }
  set exposure(value: number) {
    this.uniforms.get('exposure')!.value = value;
  }
}
