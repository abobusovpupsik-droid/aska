import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';

/**
 * Управление от первого лица (Шаг 1):
 * - PointerLockControls из three/addons (мышь → обзор).
 * - Полёт включён по умолчанию (утверждено в §9): WASD + Space вверх + Shift вниз.
 * - Движение сглажено (lerp ускорения), без коллизий пока —
 *   коллизии с вокселями появятся вместе с режимом ходьбы.
 */
export class PlayerController {
  readonly controls: PointerLockControls;
  private velocity = new THREE.Vector3();
  private keys = new Set<string>();
  private flySpeed = 12;

  constructor(camera: THREE.Camera, domElement: HTMLElement) {
    this.controls = new PointerLockControls(camera, domElement);

    window.addEventListener('keydown', (e) => this.keys.add(e.code));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  get isLocked(): boolean {
    return this.controls.isLocked;
  }

  lock(): void {
    this.controls.lock();
  }

  update(dt: number): void {
    if (!this.controls.isLocked) return;

    // Локальное направление ввода (камера смотрит вдоль -Z)
    const input = new THREE.Vector3(
      (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0), // X: вправо
      (this.keys.has('Space') ? 1 : 0) - (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 1 : 0), // Y: вверх/вниз
      (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0), // Z: вперёд
    );

    if (input.lengthSq() > 0) input.normalize();

    // Плавное ускорение: velocity плавно догоняет целевую скорость
    const target = input.multiplyScalar(this.flySpeed);
    this.velocity.lerp(target, 1 - Math.exp(-10 * dt));

    // moveForward/moveRight двигают вдоль осей камеры (с учётом поворота)
    this.controls.moveForward(this.velocity.z * dt);
    this.controls.moveRight(this.velocity.x * dt);
    // Вертикаль — напрямую по мировой Y (полёт)
    this.controls.object.position.y += this.velocity.y * dt;
  }

  dispose(): void {
    this.controls.dispose();
  }
}
