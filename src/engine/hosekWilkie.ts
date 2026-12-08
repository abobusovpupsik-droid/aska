/**
 * Оценщик Hosek–Wilkie (SIGGRAPH 2012) на CPU.
 * Аргументы: turbidity T∈[1,10], ground albedo α∈[0,1], высота солнца η (рад).
 * Возвращает 30 чисел: для каждого канала X/Y/Z — 9 параметров распределения
 * (A..I) и master-значение L_M, по формуле квинтического Безье
 * (x = cbrt(η / (π/2))), Eq. (11) статьи.
 *
 * Таблицы: src/engine/hosekWilkie.data.ts (public reference data).
 * Интерполяция: по T (целочисленные узлы 1..10) и по α (узлы 0 и 1).
 */
import {
  HOSEKCOEFFSX,
  HOSEKCOEFFSY,
  HOSEKCOEFFSZ,
  HOSEKRADX,
  HOSEKRADY,
  HOSEKRADZ,
} from './hosekWilkie.data';

const PI_HALF = Math.PI / 2;

/** Квинтический Безье по x∈[0,1]; контрольные точки лежат равномерно в таблице с шагом `stride` */
function bezier6(table: number[], base: number, stride: number, x: number): number {
  const u = 1 - x;
  const u2 = u * u, u3 = u2 * u, u4 = u3 * u, u5 = u4 * u;
  const t = x, t2 = t * t, t3 = t2 * t, t4 = t3 * t, t5 = t4 * t;
  return (
    table[base + 0 * stride] * u5 +
    table[base + 1 * stride] * 5 * t * u4 +
    table[base + 2 * stride] * 10 * t2 * u3 +
    table[base + 3 * stride] * 10 * t3 * u2 +
    table[base + 4 * stride] * 5 * t4 * u +
    table[base + 5 * stride] * t5
  );
}

/** Одна вертикаль (albedo∈{0,1}, t∈[0,9]) → 9 параметров через Безье + master-значение */
function evalChannel(
  coeffs: number[],
  rad: number[],
  t0: number,
  t1: number,
  ft: number,
  albedo: number,
  x: number,
): number[] {
  const out: number[] = new Array(10);
  for (let p = 0; p < 9; p++) {
    const a0 = bezier6(coeffs, ((0 * 10 + t0) * 6) * 9 + p, 9, x);
    const a1 = bezier6(coeffs, ((1 * 10 + t0) * 6) * 9 + p, 9, x);
    const b0 = bezier6(coeffs, ((0 * 10 + t1) * 6) * 9 + p, 9, x);
    const b1 = bezier6(coeffs, ((1 * 10 + t1) * 6) * 9 + p, 9, x);
    const s0 = a0 + (a1 - a0) * albedo;   // интерполяция по альбедо при T0
    const s1 = b0 + (b1 - b0) * albedo;   // интерполяция по альбедо при T1
    out[p] = s0 + (s1 - s0) * ft;          // интерполяция по turbidity
  }
  // master-значение — тоже квинтический Безье по 6 контрольным точкам
  const master = (ti: number, al: number) => {
    const base = (al * 10 + ti) * 6;
    const u = 1 - x;
    const u2 = u * u, u3 = u2 * u, u4 = u3 * u, u5 = u4 * u;
    const t = x, t2 = t * t, t3 = t2 * t, t4 = t3 * t, t5 = t4 * t;
    return (
      rad[base + 0] * u5 +
      rad[base + 1] * 5 * t * u4 +
      rad[base + 2] * 10 * t2 * u3 +
      rad[base + 3] * 10 * t3 * u2 +
      rad[base + 4] * 5 * t4 * u +
      rad[base + 5] * t5
    );
  };
  const s0m = master(t0, 0) + (master(t0, 1) - master(t0, 0)) * albedo;
  const s1m = master(t1, 0) + (master(t1, 1) - master(t1, 0)) * albedo;
  out[9] = s0m + (s1m - s0m) * ft;
  return out;
}

export interface HosekEvaluation {
  /** 30 float'ов: [X: A..I, Lx][Y: A..I, Ly][Z: A..I, Lz] — для юниформов uHosek */
  values: Float32Array;
}

export function evaluateHosek(turbidity: number, groundAlbedo: number, elevationRad: number): HosekEvaluation {
  const T = Math.min(10, Math.max(1, turbidity));
  const ti = Math.min(10, Math.max(1, Math.floor(T))); // 1..10
  const t0 = ti - 1; // индекс 0..9
  const t1 = Math.min(t0 + 1, 9);
  const ft = t1 === t0 ? 0 : T - ti;
  const albedo = Math.min(1, Math.max(0, groundAlbedo));
  const eta = Math.min(PI_HALF, Math.max(0, elevationRad));
  const x = Math.cbrt(eta / PI_HALF);

  const xc = evalChannel(HOSEKCOEFFSX, HOSEKRADX, t0, t1, ft, albedo, x);
  const yc = evalChannel(HOSEKCOEFFSY, HOSEKRADY, t0, t1, ft, albedo, x);
  const zc = evalChannel(HOSEKCOEFFSZ, HOSEKRADZ, t0, t1, ft, albedo, x);

  const values = new Float32Array(30);
  values.set(xc, 0);
  values.set(yc, 10);
  values.set(zc, 20);
  return { values };
}
