/**
 * ВЫПАВШИЕ ПРЕДМЕТЫ (Ф5-1): структуры массивов (SoA) + ОДИН InstancedMesh.
 *
 * Почему так, а не как раньше (меш на каждый дроп):
 *   каждый `new THREE.Mesh` — это геометрия + материал + отдельный draw call;
 *   500 подборов оставляли в GPU-памяти мусор (renderer.info.memory.geometries
 *   рос). Здесь геометрия одна на всю игру, capacity фиксирована в конструкторе,
 *   а «удаление» дропа — это decrement `count` и swap с последним элементом.
 *   Поэтому число геометрий до и после N подборов совпадает (тест items-test.mjs).
 *
 * Данные дропа — индексы в плоских типизированных массивах:
 *   id (uint16), count (uint8), durability (uint16),
 *   pos/vel (float32 ×3), age/pickupDelay/phase (float32).
 *
 * UV каждого дропа задаётся per-instance атрибутом (u0,v0,u1,v1) — один материал
 * и один атлас тайлов на все предметы.
 */
import * as THREE from 'three';
import { TILE_ORDER, type TileName } from '../world/atlasLayout';
import { getItemDef, isEquipment, maxDurabilityOf, maxStackOf } from '../game/items';

const MAX_DROPS = 512;
/** Половина ребра кубика дропа (габарит 0.24) */
const R = 0.12;

/** Гравитация дропа (в каноне мягче земной — предметы «плавают» вниз) */
const GRAVITY = -24;
const AIR_DRAG = 0.98;
const WATER_DRAG = 0.94;
const BOUNCE_Y = 0.25;
const GROUND_FRICTION = 0.6;
const MAGNET_START = 1.5;   // секунд «лежания» до включения магнита
const MAGNET_RADIUS = 2.0;
const MAGNET_ACCEL = 18;
const PICKUP_RADIUS = 0.9;
const MERGE_INTERVAL = 0.25;
const MERGE_RADIUS = 0.6;

/** Индекс тайла в атласе по имени — для per-instance UV */
const TILE_INDEX = new Map<string, number>(TILE_ORDER.map((n, i) => [n, i]));
const COLS = Math.floor(512 / (32 + 4));
const TILE_PX = 32;
const GAP_PX = 4;
const INSET_PX = 0.5;
const ATLAS = 512;

function tileUvRect(name: string): { u0: number; v0: number; u1: number; v1: number } {
  const idx = TILE_INDEX.get(name) ?? 0;
  const col = idx % COLS;
  const row = Math.floor(idx / COLS);
  const ox = col * (TILE_PX + GAP_PX);
  const oy = row * (TILE_PX + GAP_PX);
  return {
    u0: (ox + INSET_PX) / ATLAS,
    v0: (oy + INSET_PX) / ATLAS,
    u1: (ox + TILE_PX - INSET_PX) / ATLAS,
    v1: (oy + TILE_PX - INSET_PX) / ATLAS,
  };
}

export class ItemEntities {
  readonly mesh: THREE.InstancedMesh;
  private readonly geometry: THREE.BoxGeometry;
  private readonly material: THREE.MeshLambertMaterial;
  /** Позиция экземпляра — пишется в матрицу при рендере */
  private readonly dummy = new THREE.Object3D();

  // --- SoA ---
  private readonly ids = new Uint16Array(MAX_DROPS);
  private readonly counts = new Uint8Array(MAX_DROPS);
  private readonly durability = new Uint16Array(MAX_DROPS);
  private readonly px = new Float32Array(MAX_DROPS);
  private readonly py = new Float32Array(MAX_DROPS);
  private readonly pz = new Float32Array(MAX_DROPS);
  private readonly vx = new Float32Array(MAX_DROPS);
  private readonly vy = new Float32Array(MAX_DROPS);
  private readonly vz = new Float32Array(MAX_DROPS);
  private readonly age = new Float32Array(MAX_DROPS);
  private readonly life = new Float32Array(MAX_DROPS); // время с момента спавна (для магнита/деспавна)
  private readonly phase = new Float32Array(MAX_DROPS);

  private capacity = 0; // текущее число живых дропов (= mesh.count)
  private mergeTimer = 0;
  /** Счётчики для тестов/отладки */
  spawned = 0;
  picked = 0;

  constructor() {
    this.geometry = new THREE.BoxGeometry(R * 2, R * 2, R * 2);
    // per-instance UV: 4 числа на экземпляр
    const uvAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_DROPS * 4), 4);
    uvAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aTileUv', uvAttr);

    this.material = new THREE.MeshLambertMaterial({ map: null });
    // Патчим шейдер: подменяем UV на per-instance прямоугольник атласа
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.atlas = { value: this.atlasTexture };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute vec4 aTileUv;
           varying vec2 vTileUv;`,
        )
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
           vTileUv = mix(aTileUv.xy, aTileUv.zw, uv);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec2 vTileUv;`,
        )
        .replace('#include <map_fragment>', 'diffuseColor *= texture2D(map, vTileUv);')
        // Предметы должны читаться в тени (в траве, под кронами): лёгкая
        // самоподсветка тем же тайлом — как emissive у прежних дропов.
        .replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\n  totalEmissiveRadiance += texture2D(map, vTileUv).rgb * 0.45;',
        );
    };

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, MAX_DROPS);
    this.mesh.name = 'item-entities';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  /** Атласная текстура — та же, что у мира (ставится из Game) */
  private atlasTexture: THREE.Texture | null = null;
  setAtlas(tex: THREE.Texture): void {
    this.atlasTexture = tex;
    this.material.map = tex;
    this.material.needsUpdate = true;
  }

  get count(): number {
    return this.capacity;
  }

  /** Сколько дропов сейчас в мире */
  get liveCount(): number {
    return this.capacity;
  }

  /** Диагностика для тестов: реальные данные массива */
  snapshot(): Array<{ id: number; count: number; durability: number; x: number; y: number; z: number }> {
    const out = [];
    for (let i = 0; i < this.capacity; i++) {
      out.push({
        id: this.ids[i],
        count: this.counts[i],
        durability: this.durability[i],
        x: this.px[i],
        y: this.py[i],
        z: this.pz[i],
      });
    }
    return out;
  }

  /**
   * Спавн дропа. Если такой же предмет уже лежит рядом — сливаем в один стак
   * (до maxStack), а излишек становится отдельным дропом.
   */
  spawn(id: number, x: number, y: number, z: number, count = 1, durability = 0): void {
    const def = getItemDef(id);
    if (!def) return;
    let rest = Math.max(1, count);
    const max = maxStackOf(id);
    this.spawned += rest; // сколько предметов вообще попало в мир (тесты/отладка)

    // Слияние с уже лежащими: сначала в соседние стаки того же типа
    if (!isEquipment(id)) {
      for (let i = 0; i < this.capacity && rest > 0; i++) {
        if (this.ids[i] !== id) continue;
        if (this.counts[i] >= max) continue;
        const dx = this.px[i] - x, dy = this.py[i] - y, dz = this.pz[i] - z;
        if (dx * dx + dy * dy + dz * dz > MERGE_RADIUS * MERGE_RADIUS) continue;
        const add = Math.min(max - this.counts[i], rest);
        this.counts[i] += add;
        rest -= add;
        this.touchMatrix(i);
      }
    }
    if (rest <= 0) return;

    const dur = isEquipment(id) ? Math.max(1, durability || maxDurabilityOf(id)) : 0;
    while (rest > 0 && this.capacity < MAX_DROPS) {
      const i = this.capacity++;
      const part = Math.min(max, rest);
      rest -= part;
      this.ids[i] = id;
      this.counts[i] = part;
      this.durability[i] = dur;
      this.px[i] = x;
      this.py[i] = y;
      this.pz[i] = z;
      const a = Math.random() * Math.PI * 2;
      this.vx[i] = Math.cos(a) * 1.2;
      this.vy[i] = 2.2 + Math.random() * 1.2;
      this.vz[i] = Math.sin(a) * 1.2;
      this.age[i] = 0;
      this.life[i] = 0;
      this.phase[i] = Math.random() * Math.PI * 2;
      this.setTileUv(i, def.tile);
      this.touchMatrix(i);
    }
    this.mesh.count = this.capacity;
  }

  private setTileUv(i: number, tile: string): void {
    const rect = tileUvRect(tile);
    const attr = this.geometry.getAttribute('aTileUv') as THREE.InstancedBufferAttribute;
    attr.setXYZW(i, rect.u0, rect.v0, rect.u1, rect.v1);
    attr.needsUpdate = true;
  }

  /** Обновить матрицу одного экземпляра (позиция + вращение + масштаб) */
  private touchMatrix(i: number): void {
    const s = 0.9 + Math.sin(this.phase[i]) * 0.05;
    this.dummy.position.set(this.px[i], this.py[i], this.pz[i]);
    this.dummy.rotation.set(0, this.age[i] * 1.6, 0);
    this.dummy.scale.setScalar(s);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Удалить дроп i: swap с последним, чтобы массив оставался плотным */
  private removeAt(i: number): void {
    const last = this.capacity - 1;
    if (i !== last) {
      const copy = <T extends Float32Array | Uint16Array | Uint8Array>(arr: T) => {
        (arr as unknown as { [k: number]: number })[i] = (arr as unknown as { [k: number]: number })[last];
      };
      copy(this.ids);
      copy(this.counts);
      copy(this.durability);
      copy(this.px); copy(this.py); copy(this.pz);
      copy(this.vx); copy(this.vy); copy(this.vz);
      copy(this.age); copy(this.life); copy(this.phase);
      // UV и матрицу перетаскиваем из последнего
      const attr = this.geometry.getAttribute('aTileUv') as THREE.InstancedBufferAttribute;
      attr.setXYZW(
        i,
        attr.getX(last), attr.getY(last), attr.getZ(last), attr.getW(last),
      );
      attr.needsUpdate = true;
      this.mesh.getMatrixAt(last, this.dummy.matrix);
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.instanceMatrix.needsUpdate = true;
    }
    this.capacity--;
    this.mesh.count = this.capacity;
  }

  /**
   * Физика + магнит + подбор.
   * onPickup(id, count, durability) → сколько реально ВЛЕЗЛО в инвентарь (0..count).
   * Остаток остаётся лежать в мире — предметы не исчезают бесследно.
   */
  update(
    dt: number,
    playerPos: THREE.Vector3,
    isSolid: (x: number, y: number, z: number) => boolean,
    isWater: (x: number, y: number, z: number) => boolean,
    onPickup: (id: number, count: number, durability: number) => number,
  ): void {
    const step = Math.min(dt, 0.05); // защита от «прыжка сквозь блок» на длинном кадре
    this.mergeTimer += step;
    const doMerge = this.mergeTimer >= MERGE_INTERVAL;
    if (doMerge) this.mergeTimer = 0;

    for (let i = this.capacity - 1; i >= 0; i--) {
      this.life[i] += step;
      this.age[i] += step;
      const inWater = isWater(Math.floor(this.px[i]), Math.floor(this.py[i]), Math.floor(this.pz[i]));
      const drag = inWater ? WATER_DRAG : AIR_DRAG;

      // Магнит: только после «остывания» и только если игрок близко
      const dx = playerPos.x - this.px[i];
      // playerPos — это камера (глаза ≈ 1.6 м над ступнями). Магнит и подбор
      // считаем до середины корпуса, иначе лежащий на земле предмет «не достаётся».
      const dy = playerPos.y - 0.8 - this.py[i];
      const dz = playerPos.z - this.pz[i];
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
      if (this.life[i] > MAGNET_START && dist < MAGNET_RADIUS) {
        const k = (MAGNET_ACCEL * (1 - dist / MAGNET_RADIUS)) / dist;
        this.vx[i] += dx * k * step;
        this.vy[i] += dy * k * step;
        this.vz[i] += dz * k * step;
      }

      // Гравитация
      this.vy[i] += GRAVITY * step;
      // Сопротивление среды
      this.vx[i] *= Math.pow(drag, step * 60);
      this.vz[i] *= Math.pow(drag, step * 60);
      this.vy[i] *= inWater ? Math.pow(WATER_DRAG, step * 60) : 1;

      // Интеграция по осям Y→X→Z с разрешением коллизий
      this.moveAxis(i, 1, this.vy[i] * step, isSolid);
      this.moveAxis(i, 0, this.vx[i] * step, isSolid);
      this.moveAxis(i, 2, this.vz[i] * step, isSolid);

      // Подбор
      if (this.life[i] > 0.25 && dist < PICKUP_RADIUS) {
        const accepted = onPickup(this.ids[i], this.counts[i], this.durability[i]);
        if (accepted > 0) {
          this.picked += accepted;
          if (accepted >= this.counts[i]) {
            this.removeAt(i);
            continue;
          }
          this.counts[i] -= accepted;
        }
      }

      // Падение в бездну / переполнение времени жизни — без награды
      if (this.py[i] < -8 || this.life[i] > 300) {
        this.removeAt(i);
        continue;
      }

      this.touchMatrix(i);
    }

    if (doMerge) this.tryMerge();
    this.mesh.count = this.capacity;
  }

  /** Слияние соседних стаков одного типа (раз в 0.25 с) */
  private tryMerge(): void {
    for (let i = 0; i < this.capacity; i++) {
      if (isEquipment(this.ids[i])) continue;
      const max = maxStackOf(this.ids[i]);
      if (this.counts[i] >= max) continue;
      for (let j = i + 1; j < this.capacity; j++) {
        if (this.ids[j] !== this.ids[i]) continue;
        const dx = this.px[i] - this.px[j];
        const dy = this.py[i] - this.py[j];
        const dz = this.pz[i] - this.pz[j];
        if (dx * dx + dy * dy + dz * dz > MERGE_RADIUS * MERGE_RADIUS) continue;
        const add = Math.min(max - this.counts[i], this.counts[j]);
        this.counts[i] += add;
        this.counts[j] -= add;
        if (this.counts[j] <= 0) {
          this.removeAt(j);
          j--;
        }
        if (this.counts[i] >= max) break;
      }
    }
  }

  private moveAxis(i: number, axis: 0 | 1 | 2, delta: number, isSolid: (x: number, y: number, z: number) => boolean): void {
    if (delta === 0) return;
    const pos = axis === 0 ? this.px : axis === 1 ? this.py : this.pz;
    const vel = axis === 0 ? this.vx : axis === 1 ? this.vy : this.vz;
    const before = pos[i];
    pos[i] += delta;

    // Проверяем углы AABB дропа
    const x = this.px[i], y = this.py[i], z = this.pz[i];
    const minX = Math.floor(x - R), maxX = Math.floor(x + R);
    const minY = Math.floor(y - R), maxY = Math.floor(y + R);
    const minZ = Math.floor(z - R), maxZ = Math.floor(z + R);
    let hit = false;
    for (let bx = minX; bx <= maxX && !hit; bx++)
      for (let by = minY; by <= maxY && !hit; by++)
        for (let bz = minZ; bz <= maxZ && !hit; bz++)
          if (isSolid(bx, by, bz)) hit = true;

    if (!hit) return;

    pos[i] = before;
    if (axis === 1) {
      // Приземление: гасим скорость, отскок только на быстром падении
      if (vel[i] < 0) {
        if (vel[i] < -3.0) {
          vel[i] = -vel[i] * BOUNCE_Y;
        } else {
          vel[i] = 0;
          this.vx[i] *= GROUND_FRICTION;
          this.vz[i] *= GROUND_FRICTION;
        }
      } else {
        vel[i] = -vel[i] * BOUNCE_Y;
      }
    } else {
      vel[i] *= -BOUNCE_Y;
    }
  }

  /** Полная очистка (тесты, выход из мира). Геометрия/материал остаются живы. */
  clear(): void {
    this.capacity = 0;
    this.mesh.count = 0;
    this.spawned = 0;
    this.picked = 0;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.count = 0;
    this.capacity = 0;
  }
}

/** Экспорт для тестов/отладки */
export const ITEM_ENTITY_LIMITS = { MAX_DROPS, R, MAGNET_RADIUS, PICKUP_RADIUS, MERGE_RADIUS };
export type { TileName };
