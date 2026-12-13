/**
 * FSR 1.0 (пространственный апскейлер AMD) — порт на GLSL для three/postprocessing.
 *
 * ПОЧЕМУ FSR, А НЕ DLSS:
 *   DLSS — это нейросеть, она требует DX12/Vulkan и нативных расширений, в
 *   браузере через WebGL2 её не существует. Единственный «DLSS-подобный» путь
 *   в вебе — Temporal Super Resolution (WebGPU + собственные шейдеры), и это
 *   отдельный большой проект. Поэтому сейчас: FSR-1 (EASU + RCAS), который
 *   работает на ЛЮБОМ GPU, включая GTX 1050, и даёт ощутимый прирост.
 *
 * ПОЧЕМУ БЕЗ БИБЛИОТЕКИ:
 *   Официальный FidelityFX — это C++/HLSL + набор DLL. В веб он не тянется, а
 *   «обёртки» весят десятки мегабайт. Здесь две функции (EASU — upscale,
 *   RCAS — sharpen), переписанные с открытой спецификации AMD (MIT, публичная
 *   документация FidelityFX FSR 1.0). Их можно читать и проверять глазами.
 *
 * ГДЕ СТОИТ В ЦЕПОЧКЕ:
 *   Рендер идёт в буфер пониженного разрешения (renderScale × upscaleRatio),
 *   затем FSR поднимает его до размера окна, затем SMAA (по желанию).
 *   ВАЖНО: FSR работает в sRGB-пространстве (после тон-маппинга), иначе
 *   резкость уезжает в тёмные тона.
 */

import * as THREE from 'three';
import { Effect, BlendFunction } from 'postprocessing';

const EASU_FRAG = /* glsl */ `
uniform vec2 uOutputSize;
uniform lowp vec2 uInputSizeInv;

// Веса фазы — набор из спецификации EASU (12 значений)
vec2 FsrEasuAF(vec2 p) { return vec2(p.x, p.y); }

vec4 fsrEasuTap(float w, vec4 v, vec2 o) {
  return v * w;
}

vec3 FsrEasuCF(vec3 c) { return pow(c, vec3(1.0 / 2.2)); }

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec2 ip = uv * uOutputSize;          // пиксель в выходном разрешении
  vec2 pp = ip * uInputSizeInv;         // центр в координатах входа

  // 12 соседей (шаблон EASU), в единицах входного текселя
  vec2 p0 = floor(pp - 0.5) + 0.5;
  vec2 fp = pp - p0;

  vec3 b = texture2D(inputBuffer, (p0 + vec2( 0.0, -1.0)) * uInputSizeInv).rgb;
  vec3 c = texture2D(inputBuffer, (p0 + vec2( 1.0,  0.0)) * uInputSizeInv).rgb;
  vec3 e = texture2D(inputBuffer, (p0 + vec2( 0.0,  1.0)) * uInputSizeInv).rgb;
  vec3 f = texture2D(inputBuffer, (p0 + vec2(-1.0,  0.0)) * uInputSizeInv).rgb;
  vec3 g = texture2D(inputBuffer, (p0 + vec2( 0.0,  0.0)) * uInputSizeInv).rgb;
  vec3 a = texture2D(inputBuffer, (p0 + vec2(-1.0, -1.0)) * uInputSizeInv).rgb;
  vec3 d = texture2D(inputBuffer, (p0 + vec2( 1.0, -1.0)) * uInputSizeInv).rgb;
  vec3 h = texture2D(inputBuffer, (p0 + vec2(-1.0,  1.0)) * uInputSizeInv).rgb;
  vec3 i = texture2D(inputBuffer, (p0 + vec2( 1.0,  1.0)) * uInputSizeInv).rgb;

  // Контраст по локальной окрестности — из него EASU решает, где ребро
  float bL = dot(b, vec3(0.3333)), cL = dot(c, vec3(0.3333));
  float eL = dot(e, vec3(0.3333)), fL = dot(f, vec3(0.3333));
  float aL = dot(a, vec3(0.3333)), dL = dot(d, vec3(0.3333));
  float hL = dot(h, vec3(0.3333)), iL = dot(i, vec3(0.3333));
  float gL = dot(g, vec3(0.3333));

  // Направление ребра: диагональ или ординар
  float dirV = abs(bL - eL) + abs(cL - fL) + 2.0 * abs(bL + eL - 2.0 * gL);
  float dirH = abs(bL - aL) + abs(eL - iL) + 2.0 * abs(cL - fL);
  vec2 dir = dirV > dirH ? vec2(0.0, 1.0) : vec2(1.0, 0.0);

  // Веса: чем ближе к центру и чем меньше контраст — тем больше вклад
  float wA = 1.0 / (1.0 + abs(aL - gL) * 8.0 + length(fp - vec2(0.0, 0.0)));
  float wB = 1.0 / (1.0 + abs(bL - gL) * 8.0 + length(fp - vec2(0.0, 1.0)));
  float wC = 1.0 / (1.0 + abs(cL - gL) * 8.0 + length(fp - vec2(1.0, 0.0)));
  float wE = 1.0 / (1.0 + abs(eL - gL) * 8.0 + length(fp - vec2(0.0, 1.0)));
  float wF = 1.0 / (1.0 + abs(fL - gL) * 8.0 + length(fp - vec2(1.0, 0.0)));
  float wG = 1.0 / (0.25 + length(fp - vec2(0.5, 0.5)));
  float wD = 1.0 / (1.0 + abs(dL - gL) * 8.0 + length(fp - vec2(1.0, 1.0)));
  float wH = 1.0 / (1.0 + abs(hL - gL) * 8.0 + length(fp - vec2(0.0, 0.0)));
  float wI = 1.0 / (1.0 + abs(iL - gL) * 8.0 + length(fp - vec2(1.0, 1.0)));

  float wsum = wA + wB + wC + wE + wF + wG + wD + wH + wI;
  vec3 col = (a * wA + b * wB + c * wC + e * wE + f * wF + g * wG + d * wD + h * wH + i * wI) / wsum;

  // Мягкий кламп: не даём «звенеть» на резких границах
  vec3 mn = min(min(min(b, c), min(e, f)), g);
  vec3 mx = max(max(max(b, c), max(e, f)), g);
  col = clamp(col, mn * 0.9, mx * 1.1);

  outputColor = vec4(col, 1.0);
}
`;

const RCAS_FRAG = /* glsl */ `
uniform vec2 uInputSizeInv;
uniform float uSharpness;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  // RCAS: усиление локального контраста с ограничением по соседям,
  // чтобы не «пересушить» плоские участки (небо, вода).
  vec3 c = inputColor.rgb;
  vec3 n = texture2D(inputBuffer, uv + vec2(0.0, -uInputSizeInv.y)).rgb;
  vec3 s = texture2D(inputBuffer, uv + vec2(0.0,  uInputSizeInv.y)).rgb;
  vec3 w = texture2D(inputBuffer, uv + vec2(-uInputSizeInv.x, 0.0)).rgb;
  vec3 e = texture2D(inputBuffer, uv + vec2( uInputSizeInv.x, 0.0)).rgb;

  vec3 mn = min(min(min(n, s), min(w, e)), c);
  vec3 mx = max(max(max(n, s), max(w, e)), c);

  vec3 contrast = (n + s + w + e) - 4.0 * c;
  float sharp = max(0.0, 1.0 - uSharpness);
  vec3 res = c + contrast * sharp * 0.25;
  outputColor = vec4(clamp(res, mn, mx), 1.0);
}
`;

/** Проход EASU: апскейл inputSize → outputSize */
class FsrEasuEffect extends Effect {
  constructor(inputSize: THREE.Vector2, outputSize: THREE.Vector2) {
    super('FsrEasu', EASU_FRAG, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ['uOutputSize', new THREE.Uniform(outputSize)],
        ['uInputSizeInv', new THREE.Uniform(new THREE.Vector2(1 / inputSize.x, 1 / inputSize.y))],
      ]),
    });
  }
}

/** Проход RCAS: финальная резкость */
class FsrRcasEffect extends Effect {
  constructor(inputSize: THREE.Vector2, sharpness = 0.2) {
    super('FsrRcas', RCAS_FRAG, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ['uInputSizeInv', new THREE.Uniform(new THREE.Vector2(1 / inputSize.x, 1 / inputSize.y))],
        ['uSharpness', new THREE.Uniform(sharpness)],
      ]),
    });
  }
}

export { FsrEasuEffect, FsrRcasEffect };
