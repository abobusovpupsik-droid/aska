/**
 * Общий GLSL-чанк: аналитическое небо по Hosek–Wilkie (2012).
 * Формула (Extended Perez, Eq. 8 статьи):
 *
 *   F(θ,γ) = (1 + A·e^{B/(cosθ+0.01)})
 *          · (C + D·e^{E·γ} + F·cos²γ + G·χ(H,γ) + I·cos^{½}θ)
 *   χ(H,γ) = (1 + cos²γ) / (1 + H² − 2H·cosγ)^{3/2}
 *   L_λ    = F(θ,γ) · L_Mλ          (Eq. 10)
 *
 * Коэффициенты A..I и master-значения L_M вычисляются на CPU
 * (src/engine/hosekWilkie.ts, квинтическое Безье по высоте солнца)
 * и передаются через uniform float uHosek[30]:
 *   X: [0..8]=A..I, [9]=L_X · Y: [10..18], [19]=L_Y · Z: [20..28], [29]=L_Z
 * Ни одного динамического индексирования — все индексы литералы.
 */
export const HOSEK_GLSL = /* glsl */ `
uniform float uHosek[30];
uniform float uSkyModel;   // 0 = Hosek–Wilkie (по умолчанию), 1 = Preetham

float hosekChannelF(float cosTheta, float gamma,
                    float A, float B, float C, float D, float E,
                    float F, float G, float H, float I) {
  float cosGamma = cos(gamma);
  float cosG2 = cosGamma * cosGamma;
  float chi = (1.0 + cosG2) * pow(max(1.0 + H * H - 2.0 * H * cosGamma, 1e-4), -1.5);
  return (1.0 + A * exp(B / (cosTheta + 0.01)))
       * (C + D * exp(E * gamma) + F * cosG2 + G * chi + I * pow(max(cosTheta, 0.0), 0.5));
}

vec3 hosekSky(vec3 d, vec3 sunDir, float skyBrightness) {
  // Модель обучена только на верхней полусфере (θ ∈ [0, π/2]).
  // Ниже горизонта cosθ + 0.01 уходит в минус → exp() взрывается:
  // клампим в верхнюю полусферу, дальше затемнение задаёт купол.
  float cosTheta = max(clamp(d.y, -1.0, 1.0), 0.001);
  float gamma = acos(clamp(dot(d, sunDir), -1.0, 1.0));
  float fx = hosekChannelF(cosTheta, gamma,
    uHosek[0], uHosek[1], uHosek[2], uHosek[3], uHosek[4], uHosek[5], uHosek[6], uHosek[7], uHosek[8]) * uHosek[9];
  float fy = hosekChannelF(cosTheta, gamma,
    uHosek[10], uHosek[11], uHosek[12], uHosek[13], uHosek[14], uHosek[15], uHosek[16], uHosek[17], uHosek[18]) * uHosek[19];
  float fz = hosekChannelF(cosTheta, gamma,
    uHosek[20], uHosek[21], uHosek[22], uHosek[23], uHosek[24], uHosek[25], uHosek[26], uHosek[27], uHosek[28]) * uHosek[29];
  // XYZ (D65) → linear sRGB
  vec3 c;
  c.r =  3.2404542 * fx - 1.5371385 * fy - 0.4985314 * fz;
  c.g = -0.9692660 * fx + 1.8760108 * fy + 0.0415560 * fz;
  c.b =  0.0556434 * fx - 0.2040259 * fy + 1.0572252 * fz;
  return max(c, vec3(0.0)) * skyBrightness;
}

// Селектор модели неба: 0 — Hosek–Wilkie (физический «огненный» закат),
// 1 — Preetham (классика, пыльная пастель)
vec3 askaSky(vec3 d, vec3 sunDir, float turbidity, float skyBrightness) {
  if (uSkyModel > 0.5) {
    return preethamSky(d, sunDir, turbidity, skyBrightness);
  }
  return hosekSky(d, sunDir, skyBrightness);
}
`;
