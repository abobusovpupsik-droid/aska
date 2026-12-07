/**
 * Общий GLSL-чанк: аналитическое небо по Preetham (1999).
 *
 * Источник: A. J. Preetham, P. Shirley, B. Smits, «A Practical Analytic
 * Model for Daylight», SIGGRAPH 1999 — распределительные коэффициенты из
 * Appendix A.2 (линейные функции turbidity T и функций θ_s для зенитных
 * яркости/хроматичностей). Распределение Perez — Eq. (3), Eq. (4).
 *
 * Используется ДВАЖДЫ:
 *   1) SkyDome — визуальный купол;
 *   2) Шейдер мира — airlight (Koschmieder) для дальнего мира.
 * Поэтому функция чистая: только аргументы + константы; никаких uniforms —
 * значения (T, skyBrightness) приходят параметрами.
 *
 * Возвращает linear-sRGB радианс, УЖЕ умноженную на skyBrightness.
 */
export const PREETHAM_GLSL = /* glsl */ `
const float PREETHAM_PI = 3.14159265358979;

float preethamPerezF(float cosTheta, float gamma, float A, float B, float C, float D, float E) {
  return (1.0 + A * exp(B / max(cosTheta, 1e-5)))
       * (1.0 + C * exp(D * gamma) + E * cos(gamma) * cos(gamma));
}

float preethamSafeDiv(float a, float b) {
  float d = abs(b) < 1e-5 ? (b < 0.0 ? -1e-5 : 1e-5) : b;
  return a / d;
}

// d — направление (unit), sunDir — направление на солнце (unit),
// turbidity T ∈ [2, 6] (модель валидна только там).
vec3 preethamSky(vec3 d, vec3 sunDir, float turbidity, float skyBrightness) {
  float T = clamp(turbidity, 2.0, 6.0);

  // Углы
  float cosTheta = clamp(d.y, -1.0, 1.0);
  float theta = acos(cosTheta);
  float thetaS = acos(clamp(sunDir.y, 0.0, 1.0));   // солнце над горизонтом (Game клампит)
  thetaS = min(thetaS, 1.50);
  float gamma = acos(clamp(dot(d, sunDir), -1.0, 1.0));

  // --- Распределительные коэффициенты (Appendix A.2), линейны по T ---
  float Ay =  0.1787 * T - 1.4630;
  float By = -0.3554 * T + 0.4275;
  float Cy = -0.0227 * T + 5.3251;
  float Dy =  0.1206 * T - 2.5771;
  float Ey = -0.0670 * T + 0.3703;

  float Ax = -0.0193 * T - 0.2592;
  float Bx = -0.0665 * T + 0.0008;
  float Cx = -0.0004 * T + 0.2125;
  float Dx = -0.0641 * T - 0.8989;
  float Ex = -0.0033 * T + 0.0452;

  float Ac = -0.0167 * T - 0.2608;
  float Bc = -0.0950 * T + 0.0092;
  float Cc = -0.0079 * T + 0.2102;
  float Dc = -0.0441 * T - 1.6537;
  float Ec = -0.0109 * T + 0.0529;

  float cosGamma = cos(gamma);

  // --- Яркость в зените (Appendix A.2) ---
  float chi = (4.0 / 9.0 - T / 120.0) * (PREETHAM_PI - 2.0 * thetaS);
  float Yz = (4.0453 * T - 4.9710) * tan(chi) - 0.2155 * T + 2.4192;
  Yz = max(Yz, 0.05);

  // --- Хроматичности в зените: кубика по θ_s (базис [θ³ θ² θ 1]) ---
  float t2 = thetaS * thetaS;
  float t3 = t2 * thetaS;
  float T2 = T * T;

  float xz = T2 * ( 0.0017 * t3 - 0.0037 * t2 + 0.0021 * thetaS)
           + T  * (-0.0290 * t3 + 0.0638 * t2 - 0.0320 * thetaS + 0.0039)
           +      ( 0.1169 * t3 - 0.2120 * t2 + 0.0605 * thetaS + 0.2589);

  float yz = T2 * ( 0.0028 * t3 - 0.0061 * t2 + 0.0032 * thetaS)
           + T  * (-0.0421 * t3 + 0.0897 * t2 - 0.0415 * thetaS + 0.0052)
           +      ( 0.1535 * t3 - 0.2676 * t2 + 0.0667 * thetaS + 0.2669);

  // --- Нормированные распределения F(θ,γ) и F(0,θ_s) ---
  float cosTheta0 = 1.0; // cos(0) для зенита
  float Fy  = preethamPerezF(cosTheta,  gamma, Ay, By, Cy, Dy, Ey);
  float Fy0 = preethamPerezF(cosTheta0, thetaS, Ay, By, Cy, Dy, Ey);
  float Fx  = preethamPerezF(cosTheta,  gamma, Ax, Bx, Cx, Dx, Ex);
  float Fx0 = preethamPerezF(cosTheta0, thetaS, Ax, Bx, Cx, Dx, Ex);
  float Fc  = preethamPerezF(cosTheta,  gamma, Ac, Bc, Cc, Dc, Ec);
  float Fc0 = preethamPerezF(cosTheta0, thetaS, Ac, Bc, Cc, Dc, Ec);

  // --- Итог: Y, x, y ---
  float Y = Yz * preethamSafeDiv(Fy, Fy0);
  float x = xz * preethamSafeDiv(Fx, Fx0);
  float y = yz * preethamSafeDiv(Fc, Fc0);
  y = max(y, 1e-4);

  // --- xyY → XYZ → linear sRGB (sRGB/D65) ---
  float X = (x / y) * Y;
  float Z = ((1.0 - x - y) / y) * Y;
  vec3 c;
  c.r =  3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  c.g = -0.9692660 * X + 1.8760108 * Y + 0.0415560 * Z;
  c.b =  0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;

  return max(c, vec3(0.0)) * skyBrightness;
}
`;
