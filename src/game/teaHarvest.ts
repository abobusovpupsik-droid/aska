import { hash2D } from '../world/noise';

/** Deterministic TeaBush bonus drop: exactly one or two leaves per broken block. */
export function teaLeafDropCount(x: number, y: number, z: number, worldSeed: number): 1 | 2 {
  return hash2D(x, z, worldSeed ^ y) < 0.5 ? 1 : 2;
}
