import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { PLAYER_MAX_HEALTH, healHealth, mitigateDamage } from '../game/Combat';

/**
 * Управление от первого лица с КОЛЛИЗИЯМИ.
 *
 * Что было: класс умел только «летать сквозь всё» — WASD + Space/Shift, без
 * гравитации и без проверок. Пользователь на тесте именно на это и пожаловался
 * («летаем в воздухе и проходим сквозь блоки, хочу проверить воду»).
 *
 * Что стало:
 *  - ДВА режима: ходьба (по умолчанию) и полёт (F, для стройки/осмотра).
 *  - Ходьба: гравитация, прыжок, AABB 0.6×1.8, шаг по осям X→Z→Y со
 *    скольжением вдоль стен (классическая схема воксельных игр: если по X
 *    упёрлись — по Z продолжаем двигаться).
 *  - Вода: замедление и пониженная гравитация, «плавание» — удержание Space
 *    поднимает, Shift опускает. Скорость в воде ~45% от суши.
 *  - collisionWorld — функция (x,y,z) => solid?, приходит из Game (учитывает
 *    правки игрока и чанки, которые ещё грузятся).
 */

export type SolidQuery = (x: number, y: number, z: number) => boolean;

const PLAYER_HALF_W = 0.3;   // половина ширины AABB (0.6 итого — как в MC)
const PLAYER_HEIGHT = 1.8;
const EYE_HEIGHT = 1.62;     // глаза ниже макушки — так камера «в голове»
const WALK_SPEED = 4.5;      // м/с
const RUN_SPEED = 7.2;       // Shift на земле
const FLY_SPEED = 12;
const GRAVITY = 26;          // м/с² (ощутимо, но не как в реальности)
const JUMP_VELOCITY = 8.4;   // ≈1.35 блока высоты
const WATER_GRAVITY = 6;
const WATER_DRAG = 3.2;
const SWIM_UP = 3.2;
const TERMINAL_VELOCITY = 55;
const ACCEL_GROUND = 14;
const ACCEL_AIR = 4;
const STEP_UP = 0.55;        // авто-шаг на полблока вверх (тропинки, ступени)

export class PlayerController {
  readonly controls: PointerLockControls;
  private keys = new Set<string>();
  private velocity = new THREE.Vector3();
  private solid: SolidQuery = () => false;
  private waterQuery: SolidQuery = () => false;
  private inputEnabled = true;

  /** Ходьба (false) или полёт (true). F переключает. */
  flying = false;
  /** Игрок на земле (HUD/прыжок). */
  onGround = false;
  /** Игрок в воде (влияет на управление и HUD). */
  inWater = false;
  readonly maxHealth = PLAYER_MAX_HEALTH;
  health = PLAYER_MAX_HEALTH;
  onHealthChange: ((health: number, maxHealth: number) => void) | null = null;
  private armorDefenseProvider: () => number = () => 0;
  private wearArmor: () => void = () => {};
  /** Начали ходьбу? Нужно один раз посадить камеру на поверхность. */
  private grounded = false;

  constructor(camera: THREE.Camera, domElement: HTMLElement) {
    this.controls = new PointerLockControls(camera, domElement);

    window.addEventListener('keydown', (e) => {
      if (!this.inputEnabled) return;
      if (e.code === 'KeyF' && !e.repeat) {
        this.flying = !this.flying;
        if (this.flying) this.grounded = true; // в полёте не «падаем» при выходе
        else this.velocity.y = 0;
      }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    // При потере фокуса клавиши «залипают» — чистим
    window.addEventListener('blur', () => this.keys.clear());
  }

  get isLocked(): boolean {
    return this.controls.isLocked;
  }

  get position(): THREE.Vector3 {
    return this.controls.object.position;
  }

  lock(): void {
    this.controls.lock();
  }

  setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
    if (!enabled) this.keys.clear();
  }

  /**
   * Подключить мир. вызывается из Game после готовности чанков.
   * @param solid  есть ли твёрдый блок в целых координатах
   * @param water  есть ли вода в целых координатах
   */
  setWorld(solid: SolidQuery, water: SolidQuery): void {
    this.solid = solid;
    this.waterQuery = water;
  }

  setArmor(defense: () => number, wear: () => void): void {
    this.armorDefenseProvider = defense;
    this.wearArmor = wear;
  }

  /** Apply raw incoming damage through one clamped armor-mitigation path. */
  applyDamage(raw: number): number {
    const before = this.health;
    const dealt = Math.min(before, mitigateDamage(raw, this.armorDefenseProvider()));
    this.health = Math.max(0, before - dealt);
    if (dealt > 0) this.wearArmor();
    if (this.health !== before) this.onHealthChange?.(this.health, this.maxHealth);
    return dealt;
  }

  heal(amount: number): number {
    const before = this.health;
    this.health = healHealth(before, this.maxHealth, amount);
    if (this.health !== before) this.onHealthChange?.(this.health, this.maxHealth);
    return this.health - before;
  }

  setHealthForTest(value: number): void {
    this.health = Math.max(0, Math.min(this.maxHealth, Number.isFinite(value) ? value : 0));
    this.onHealthChange?.(this.health, this.maxHealth);
  }

  /** Телепорт (спавн, отладочная камера): ставит ноги на y, сбрасывает физику. */
  teleport(x: number, y: number, z: number, feetAtY = true): void {
    this.position.set(x, feetAtY ? y + EYE_HEIGHT : y, z);
    this.velocity.set(0, 0, 0);
    this.grounded = false;
  }

  /** Есть ли коллизия у вертикального цилиндра-как-AABB в позиции центра. */
  private collides(cx: number, cy: number, cz: number): boolean {
    const x0 = Math.floor(cx - PLAYER_HALF_W);
    const x1 = Math.floor(cx + PLAYER_HALF_W);
    const z0 = Math.floor(cz - PLAYER_HALF_W);
    const z1 = Math.floor(cz + PLAYER_HALF_W);
    // cy — это координата ЦЕНТРА камеры (глаза). Тело: [cy-1.62, cy+0.18]
    const y0 = Math.floor(cy - EYE_HEIGHT + 0.02);
    const y1 = Math.floor(cy + (PLAYER_HEIGHT - EYE_HEIGHT) - 0.02);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++)
        for (let z = z0; z <= z1; z++) if (this.solid(x, y, z)) return true;
    return false;
  }

  /** Касается ли вода любая часть тела */
  private touchesWater(cx: number, cy: number, cz: number): boolean {
    const y0 = Math.floor(cy - EYE_HEIGHT + 0.02);
    const y1 = Math.floor(cy + 0.1);
    return this.waterQuery(Math.floor(cx), y0, Math.floor(cz)) ||
      this.waterQuery(Math.floor(cx), y1, Math.floor(cz));
  }

  update(dt: number): void {
    if (!this.inputEnabled || !this.controls.isLocked) return;
    dt = Math.min(dt, 0.05); // защита от «прыжка на 3 блока» после фриза

    const pos = this.position;
    this.inWater = this.touchesWater(pos.x, pos.y, pos.z);

    // --- ввод ---
    const fwd = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const right = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const up = this.keys.has('Space');
    const down = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const running = this.keys.has('ControlLeft') || this.keys.has('ControlRight');

    if (this.flying) {
      // ----- ПОЛЁТ (F): без гравитации, сквозь воздух, но НЕ сквозь блоки -----
      const input = new THREE.Vector3(right, (up ? 1 : 0) - (down ? 1 : 0), fwd);
      if (input.lengthSq() > 0) input.normalize();
      const speed = FLY_SPEED * (running ? 2 : 1);
      const target = input.multiplyScalar(speed);
      this.velocity.lerp(target, 1 - Math.exp(-10 * dt));
      this.moveWithCollisions(dt, true);
      this.onGround = false;
      return;
    }

    // ----- ХОДЬБА -----
    const speed = this.inWater ? WALK_SPEED * 0.45 : running ? RUN_SPEED : WALK_SPEED;
    // Целевая горизонтальная скорость в мировых осях (вперёд — по взгляду)
    const yawObj = this.controls.object;
    const dirF = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(0, yawObj.rotation.y, 0, 'YXZ'));
    const dirR = new THREE.Vector3(1, 0, 0).applyEuler(new THREE.Euler(0, yawObj.rotation.y, 0, 'YXZ'));
    const wish = new THREE.Vector3()
      .addScaledVector(dirF, fwd)
      .addScaledVector(dirR, right);
    if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(speed);

    const accel = this.onGround ? ACCEL_GROUND : this.inWater ? ACCEL_GROUND * 0.6 : ACCEL_AIR;
    const k = 1 - Math.exp(-accel * dt);
    this.velocity.x += (wish.x - this.velocity.x) * k;
    this.velocity.z += (wish.z - this.velocity.z) * k;

    // Вертикаль
    if (this.inWater) {
      // Плавание: Space вверх, Shift вниз, иначе медленно тонем
      const targetVy = up ? SWIM_UP : down ? -SWIM_UP : -0.6;
      this.velocity.y += (targetVy - this.velocity.y) * (1 - Math.exp(-WATER_DRAG * dt));
      this.velocity.y -= WATER_GRAVITY * dt * 0.25;
      this.onGround = false;
    } else {
      if (this.onGround && up) {
        this.velocity.y = JUMP_VELOCITY;
        this.onGround = false;
      }
      this.velocity.y -= GRAVITY * dt;
      if (this.velocity.y < -TERMINAL_VELOCITY) this.velocity.y = -TERMINAL_VELOCITY;
    }

    this.moveWithCollisions(dt, false);
  }

  /**
   * Перемещение с разрешением коллизий по осям (X → Z → Y).
   * Если по оси упёрлись — остаток по этой оси гасится, движение продолжается
   * по другим (скольжение вдоль стен). Для Y: приземление ставит onGround.
   */
  private moveWithCollisions(dt: number, isFly: boolean): void {
    const pos = this.position;
    let dx = this.velocity.x * dt;
    let dz = this.velocity.z * dt;
    const dy = this.velocity.y * dt;

    // --- X ---
    if (dx !== 0) {
      const nx = pos.x + dx;
      if (!this.collides(nx, pos.y, pos.z)) pos.x = nx;
      else if (!isFly) {
        // авто-шаг: попробовать подняться на полблока
        if (this.onGround && !this.collides(nx, pos.y + STEP_UP, pos.z)) {
          pos.y += STEP_UP;
          pos.x = nx;
        } else this.velocity.x = 0;
      } else this.velocity.x = 0;
    }
    // --- Z ---
    if (dz !== 0) {
      const nz = pos.z + dz;
      if (!this.collides(pos.x, pos.y, nz)) pos.z = nz;
      else if (!isFly) {
        if (this.onGround && !this.collides(pos.x, pos.y + STEP_UP, nz)) {
          pos.y += STEP_UP;
          pos.z = nz;
        } else this.velocity.z = 0;
      } else this.velocity.z = 0;
    }
    // --- Y ---
    if (dy !== 0) {
      const ny = pos.y + dy;
      if (!this.collides(pos.x, ny, pos.z)) {
        pos.y = ny;
        if (dy < 0) this.onGround = false;
      } else if (dy < 0) {
        // приземление: ставим ноги на верхнюю границу блока
        const feet = Math.floor(pos.y - EYE_HEIGHT + dy);
        pos.y = feet + 1 + EYE_HEIGHT;
        this.velocity.y = 0;
        this.onGround = true;
      } else {
        this.velocity.y = 0; // потолок
      }
    }

    // «Посадка» на поверхность при спавне/телепорте: если под нами блок
    if (!this.grounded && !isFly && !this.collides(pos.x, pos.y, pos.z)) {
      this.grounded = true;
      this.onGround = false;
    }
    // Выпал из мира — вернуть наверх (иначе бесконечное падение)
    if (pos.y < -8) {
      pos.y = 90;
      this.velocity.set(0, 0, 0);
    }
  }

  dispose(): void {
    this.controls.dispose();
  }
}
