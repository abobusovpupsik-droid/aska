import * as THREE from 'three';
import { paintTile } from '../world/TextureAtlas';
import { getItemDef } from '../game/items';

/**
 * Выпавшие предметы (Подшаг Б-1): куб 0.16 с тайлом блока,
 * физика (гравитация, отскок о блоки), магнит к игроку в 1.6 м,
 * подбор по касанию. Детерминированные начальные параметры — для smoke.
 */
export class DropManager {
  readonly group = new THREE.Group();
  private drops: {
    mesh: THREE.Mesh;
    vel: THREE.Vector3;
    id: number;
    phase: number;
    age: number;
  }[] = [];
  private iconCache = new Map<number, THREE.CanvasTexture>();

  constructor() {
    this.group.name = 'drops';
  }

  get count(): number {
    return this.drops.length;
  }

  private iconFor(id: number): THREE.CanvasTexture {
    let tex = this.iconCache.get(id);
    if (tex) return tex;
    const def = getItemDef(id);
    const tile = (def?.tile ?? 'dirt') as Parameters<typeof paintTile>[0];
    tex = new THREE.CanvasTexture(paintTile(tile, 32));
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.iconCache.set(id, tex);
    return tex;
  }

  /** Спавн дропа: count предметов одной пачки → максимум 4 физических куба */
  spawn(id: number, x: number, y: number, z: number, count = 1): void {
    const cubes = Math.min(count, 4);
    for (let i = 0; i < cubes; i++) {
      const geo = new THREE.BoxGeometry(0.22, 0.22, 0.22);
      const tex = this.iconFor(id);
      const mat = new THREE.MeshLambertMaterial({
        map: tex,
        emissive: 0xffffff,
        emissiveMap: tex,
        emissiveIntensity: 0.38, // предметы читаются даже в глубокой тени
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(
        x + (Math.random() - 0.5) * 0.5,
        y + 0.3 + Math.random() * 0.25,
        z + (Math.random() - 0.5) * 0.5,
      );
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.group.add(mesh);
      const angle = Math.random() * Math.PI * 2;
      this.drops.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(angle) * 1.6, 2.4 + Math.random() * 1.6, Math.sin(angle) * 1.6),
        id,
        phase: Math.random() * Math.PI * 2,
        age: 0,
      });
    }
  }

  /**
   * Обновление: гравитация, столкновение с вокселями (простая AABB), магнит, подбор.
   * onPickup(id) вызывается на каждый подобранный предмет.
   */
  update(
    dt: number,
    playerPos: THREE.Vector3,
    isSolid: (x: number, y: number, z: number) => boolean,
    onPickup: (id: number, x: number, y: number, z: number) => boolean,
  ): void {
    const GRAV = 18;
    const MAGNET_RADIUS = 1.6;
    const MAGNET_FORCE = 30;
    const PICKUP_RADIUS = 0.62;

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.age += dt;
      const p = d.mesh.position;

      // Магнит к игроку
      const toPlayer = new THREE.Vector3().subVectors(playerPos, p);
      const dist = toPlayer.length();
      if (dist < MAGNET_RADIUS && dist > 1e-4) {
        toPlayer.normalize();
        d.vel.addScaledVector(toPlayer, MAGNET_FORCE * dt);
        const speed = d.vel.length();
        if (speed > 7.5) d.vel.setLength(7.5);
      }

      // Гравитация
      d.vel.y -= GRAV * dt;

      // Интеграция с разрешением коллизий по осям
      p.x += d.vel.x * dt;
      p.y += d.vel.y * dt;
      p.z += d.vel.z * dt;

      const r = 0.11;
      const minX = Math.floor(p.x - r), maxX = Math.floor(p.x + r);
      const minY = Math.floor(p.y - r), maxY = Math.floor(p.y + r);
      const minZ = Math.floor(p.z - r), maxZ = Math.floor(p.z + r);

      let collidedY = false;
      let collidedXZ = false;
      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          for (let z = minZ; z <= maxZ; z++) {
            if (isSolid(x, y, z)) {
              if (d.vel.y < 0 && Math.floor(p.y - r) === y) collidedY = true;
              else if (d.vel.y > 0 && Math.floor(p.y + r) === y) collidedY = true;
              else collidedXZ = true;
            }
          }
        }
      }

      if (collidedY) {
        if (d.vel.y < 0) {
          // Встали на блок
          p.y = Math.floor(p.y - r) + 1 + r;
          if (Math.abs(d.vel.y) > 2.2) {
            d.vel.y = -d.vel.y * 0.35; // отскок
          } else {
            d.vel.y = 0;
          }
          d.vel.x *= 0.82;
          d.vel.z *= 0.82;
        } else if (d.vel.y > 0) {
          p.y = Math.floor(p.y + r) - r;
          d.vel.y = -d.vel.y * 0.3;
        }
      }
      if (collidedXZ) {
        d.vel.x *= -0.35;
        d.vel.z *= -0.35;
      }

      // Ниже мира — удаляем без награды (не должно происходить: низ закрыт камнем)
      if (p.y < -4) {
        this.removeAt(i);
        continue;
      }

      // Вращение и лёгкое покачивание
      d.mesh.rotation.y += dt * 1.6;
      d.mesh.position.y += Math.sin(d.age * 2.2 + d.phase) * 0.0006;

      // Подбор
      if (dist < PICKUP_RADIUS) {
        const accepted = onPickup(d.id, p.x, p.y, p.z);
        if (accepted) this.removeAt(i);
      }
    }
  }

  private removeAt(index: number): void {
    const d = this.drops[index];
    this.group.remove(d.mesh);
    d.mesh.geometry.dispose();
    (d.mesh.material as THREE.Material).dispose();
    this.drops.splice(index, 1);
  }

  dispose(): void {
    for (let i = this.drops.length - 1; i >= 0; i--) this.removeAt(i);
    for (const tex of this.iconCache.values()) tex.dispose();
    this.iconCache.clear();
  }
}
