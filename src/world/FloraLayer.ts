/**
 * FloraLayer — подлесок как InstancedMesh на чанк.
 *
 * Два уровня LOD:
 *   near (дистанция ≤ LOD_RADIUS_FULL чанков) — скрещённые квады, все виды;
 *   far  (дальше)                                — один квад, только трава/кусты,
 *                                                  без цветов и грибов.
 *
 * Почему LOD именно по кольцам чанков, а не по треугольникам: флора — это
 * fill-rate, а не геометрия. На SwiftShader 6000 экземпляров × 8 треугольников
 * упираются в пиксели, а не в вершины, поэтому «дальний» LOD обязан быть не
 * только проще, но и малочисленнее. Дальние чанки получают прореженный набор
 * (каждый третий экземпляр) и билборд — этого достаточно, чтобы лес читался
 * зелёным ковром, а не пустой землёй.
 */

import * as THREE from 'three';
import { CHUNK_SIZE } from '../utils/constants';
import { BlockId } from './BlockRegistry';
import { floraInRect, makeCrossGeometry, makeBillboardGeometry, LOD_RADIUS_FULL } from './flora';
import { createFloraMaterial } from './floraMaterial';
import { buildFloraTexture, floraRects } from './floraAtlas';
import { FLORA_KINDS, type FloraKind } from './flora';
import type { LightingUniforms } from '../engine/lighting';
import type { TerrainGenerator } from './TerrainGenerator';

const SEA_LEVEL = 14;

interface ChunkFlora {
  near: THREE.InstancedMesh | null;
  far: THREE.InstancedMesh | null;
}

/** Тип поверхности по блоку: трава сажается только на дёрн */
function surfaceKind(id: number): 'grass' | 'sand' | 'stone' | 'other' {
  if (id === BlockId.Grass) return 'grass';
  if (id === BlockId.Sand) return 'sand';
  if (id === BlockId.Stone || id === BlockId.Cobble || id === BlockId.Gravel) return 'stone';
  return 'other';
}

export class FloraLayer {
  readonly group = new THREE.Group();
  private material: THREE.ShaderMaterial;
  private nearGeo: THREE.BufferGeometry;
  private farGeo: THREE.BufferGeometry;
  private atlas: THREE.CanvasTexture;
  private byChunk = new Map<string, ChunkFlora>();
  private terrain: TerrainGenerator;
  private seed: number;
  /**
   * Доля поставляемой флоры (0..1). Меняется настройками графики на лету.
   * Это НЕ «срезать половину после генерации» (пустая трата CPU), а множитель
   * плотности до создания инстансов — см. floraInRect(..., density).
   */
  private densityScale = 1;
  private lodCx = 0;
  private lodCz = 0;
  private clonedGeometriesCreated = 0;
  private clonedGeometriesDisposed = 0;
  private disposed = false;

  /** Read-only lifetime diagnostics used by Phase 5.4.5 churn regression. */
  get geometryLifetimeStats(): { chunks: number; created: number; disposed: number; live: number; sceneMeshes: number } {
    return {
      chunks: this.byChunk.size,
      created: this.clonedGeometriesCreated,
      disposed: this.clonedGeometriesDisposed,
      live: this.clonedGeometriesCreated - this.clonedGeometriesDisposed,
      sceneMeshes: this.group.children.length,
    };
  }

  constructor(lighting: LightingUniforms, terrain: TerrainGenerator, seed: number) {
    this.terrain = terrain;
    this.seed = seed;
    this.atlas = buildFloraTexture();
    this.material = createFloraMaterial({ lighting, biomeSeed: seed, seaLevel: SEA_LEVEL });
    this.material.uniforms.uAtlas.value = this.atlas;
    this.nearGeo = makeCrossGeometry(2);
    this.farGeo = makeBillboardGeometry();
  }

  /**
   * Сменить плотность подлеска. Требует пересборки чанков — вызывается из
   * применения настроек, поэтому пересобираем только уже загруженное.
   */
  setDensity(scale: number): void {
    const next = Math.max(0, Math.min(1, scale));
    if (Math.abs(next - this.densityScale) < 0.01) return;
    this.densityScale = next;
    this.rebuildAll();
  }

  /** Пересобрать все загруженные чанки (после смены плотности/качества). */
  private releaseMesh(mesh: THREE.InstancedMesh | null): void {
    if (!mesh) return;
    this.group.remove(mesh);
    // buildNear/buildFar clone the shared base geometry per chunk; each clone
    // must be disposed both on unload and when changing LOD/density.
    mesh.geometry.dispose();
    this.clonedGeometriesDisposed++;
  }

  private rebuildAll(): void {
    // Iterate a snapshot: deleting and re-inserting the current Map key while
    // iterating can visit the replacement again and leak/rebuild indefinitely.
    const entries = [...this.byChunk.entries()];
    this.byChunk.clear();
    for (const [key, cf] of entries) {
      this.releaseMesh(cf.near);
      this.releaseMesh(cf.far);
      const [cx, cz] = key.split(',').map(Number);
      const d = Math.max(Math.abs(cx - this.lodCx), Math.abs(cz - this.lodCz));
      const wantNear = d <= LOD_RADIUS_FULL;
      this.byChunk.set(key, {
        near: wantNear ? this.buildNear(cx, cz) : null,
        far: wantNear ? null : this.buildFar(cx, cz),
      });
    }
  }

  /** Время для ветра. Вызывается из игрового цикла. */
  update(time: number): void {
    this.material.uniforms.uTime.value = time;
  }

  /** Пересобрать LOD всех загруженных чанков вокруг центра. */
  setLodCenter(cx: number, cz: number): void {
    this.lodCx = cx;
    this.lodCz = cz;
    for (const [key, entry] of this.byChunk) {
      const [kcx, kcz] = key.split(',').map(Number);
      const d = Math.max(Math.abs(kcx - cx), Math.abs(kcz - cz));
      const wantNear = d <= LOD_RADIUS_FULL;
      if (entry.near && !wantNear) {
        this.releaseMesh(entry.near);
        entry.near = null;
      }
      if (entry.far && wantNear) {
        this.releaseMesh(entry.far);
        entry.far = null;
      }
      if (wantNear && !entry.near) entry.near = this.buildNear(kcx, kcz);
      if (!wantNear && !entry.far) entry.far = this.buildFar(kcx, kcz);
    }
  }

  /**
   * Добавить чанк. LOD выбирается по расстоянию до центра прямо сейчас,
   * а setLodCenter потом переносит чанк между уровнями при движении игрока.
   */
  addChunk(
    cx: number,
    cz: number,
    centerCx: number,
    centerCz: number,
    /** Если задан — высота/тип поверхности берутся из мира (после правок) */
    ground?: (x: number, z: number) => { y: number; block: number },
  ): void {
    this.lodCx = centerCx;
    this.lodCz = centerCz;
    const key = `${cx},${cz}`;
    if (this.byChunk.has(key)) this.removeChunk(cx, cz);
    const d = Math.max(Math.abs(cx - centerCx), Math.abs(cz - centerCz));
    const near = d <= LOD_RADIUS_FULL;
    this.byChunk.set(key, {
      near: near ? this.buildNear(cx, cz, ground) : null,
      far: near ? null : this.buildFar(cx, cz, ground),
    });
  }

  private buildNear(
    cx: number,
    cz: number,
    ground?: (x: number, z: number) => { y: number; block: number },
  ): THREE.InstancedMesh | null {
    const x0 = cx * CHUNK_SIZE;
    const z0 = cz * CHUNK_SIZE;
    const heightAt = ground ? (x: number, z: number) => ground(x, z).y : (x: number, z: number) => this.terrain.groundHeightAt(x, z);
    const instances = floraInRect(
      x0, z0, x0 + CHUNK_SIZE, z0 + CHUNK_SIZE,
      this.seed, SEA_LEVEL,
      heightAt,
      // Тип поверхности: трава сажается только на дёрн. На песке пляжа и в
      // каменных пустошах флора не появляется вовсе (см. flora.ts).
      (x, z) => {
        if (ground) return surfaceKind(ground(x, z).block);
        const g = this.terrain.groundHeightAt(x, z);
        return surfaceKind(this.terrain.blockAt(x, g, z));
      },
      this.densityScale,
    );
    if (instances.length === 0) return null;

    const geo = this.nearGeo.clone();
    this.clonedGeometriesCreated++;
    const mesh = new THREE.InstancedMesh(geo, this.material, instances.length);
    mesh.frustumCulled = true;
    // Порядок: 0 — непрозрачный мир, 1 — флора, 2 — вода.
    // Флора не пишет глубину (см. floraMaterial), поэтому обязана рисоваться
    // ПОСЛЕ мира: иначе трава, попавшая в кадр раньше блока, окажется поверх
    // него и блок будет выглядеть полупрозрачным.
    mesh.renderOrder = 1;
    mesh.castShadow = false;
    mesh.receiveShadow = true;

    const kindIdx = new Float32Array(instances.length);
    const tint = new Float32Array(instances.length);
    const light = new Float32Array(instances.length * 2);
    const rects = floraRects();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    // UV нельзя задать на инстанс — поэтому вид зашивается в атрибут aKind,
    // а UV тайла выбираются в шейдере... но проще: используем отдельный
    // инстансный атрибут aUvRect и подменяем uv. Здесь кладём его как два vec2.
    const uvRects = new Float32Array(instances.length * 4);

    instances.forEach((inst, i) => {
      pos.set(inst.x, inst.y, inst.z);
      q.setFromAxisAngle(up, inst.rot);
      const h = inst.kind === 'mushroom' ? inst.scale : inst.scale * 1.15;
      scl.set(inst.kind === 'bush' ? inst.scale * 1.1 : inst.scale, h, inst.kind === 'bush' ? inst.scale * 1.1 : inst.scale);
      m.compose(pos, q, scl);
      mesh.setMatrixAt(i, m);

      kindIdx[i] = FLORA_KINDS.indexOf(inst.kind as FloraKind);
      tint[i] = inst.tint;
      // Небо: у подлеска свет всегда «открытый», даже в чаще — иначе трава
      // становится чёрной. Тень от крон приходит из shadow map.
      light[i * 2] = 1.0;
      light[i * 2 + 1] = 0.0;
      const r = rects.get(inst.kind as FloraKind)!;
      uvRects[i * 4] = r.u0;
      uvRects[i * 4 + 1] = r.v0;
      uvRects[i * 4 + 2] = r.u1;
      uvRects[i * 4 + 3] = r.v1;
    });

    geo.setAttribute('aKind', new THREE.InstancedBufferAttribute(kindIdx, 1));
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 1));
    geo.setAttribute('aLight', new THREE.InstancedBufferAttribute(light, 2));
    geo.setAttribute('aUvRect', new THREE.InstancedBufferAttribute(uvRects, 4));
    mesh.instanceMatrix.needsUpdate = true;
    this.group.add(mesh);
    return mesh;
  }

  private buildFar(
    cx: number,
    cz: number,
    ground?: (x: number, z: number) => { y: number; block: number },
  ): THREE.InstancedMesh | null {
    const x0 = cx * CHUNK_SIZE;
    const z0 = cz * CHUNK_SIZE;
    const all = floraInRect(
      x0, z0, x0 + CHUNK_SIZE, z0 + CHUNK_SIZE,
      this.seed, SEA_LEVEL,
      ground ? (x: number, z: number) => ground(x, z).y : (x: number, z: number) => this.terrain.groundHeightAt(x, z),
    );
    // Дальний LOD: только трава и кусты, каждый третий
    // LOD: на дистанции оставляем треть травы (любой высоты) и кусты —
    // цветы/грибы мельче пикселя, они только жгут overdraw.
    const keep = all.filter(
      (v, i) => i % 3 === 0 && (v.kind.startsWith('grass') || v.kind === 'bush'),
    );
    if (keep.length === 0) return null;

    const geo = this.farGeo.clone();
    this.clonedGeometriesCreated++;
    const mesh = new THREE.InstancedMesh(geo, this.material, keep.length);
    mesh.renderOrder = 1;
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    const kindIdx = new Float32Array(keep.length);
    const tint = new Float32Array(keep.length);
    const light = new Float32Array(keep.length * 2);
    const uvRects = new Float32Array(keep.length * 4);
    const rects = floraRects();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    keep.forEach((inst, i) => {
      pos.set(inst.x, inst.y, inst.z);
      q.setFromAxisAngle(up, inst.rot);
      scl.set(inst.scale * 1.4, inst.scale * 1.3, inst.scale * 1.4);
      m.compose(pos, q, scl);
      mesh.setMatrixAt(i, m);
      kindIdx[i] = FLORA_KINDS.indexOf(inst.kind as FloraKind);
      tint[i] = inst.tint;
      light[i * 2] = 1.0;
      const r = rects.get(inst.kind as FloraKind)!;
      uvRects[i * 4] = r.u0;
      uvRects[i * 4 + 1] = r.v0;
      uvRects[i * 4 + 2] = r.u1;
      uvRects[i * 4 + 3] = r.v1;
    });

    geo.setAttribute('aKind', new THREE.InstancedBufferAttribute(kindIdx, 1));
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 1));
    geo.setAttribute('aLight', new THREE.InstancedBufferAttribute(light, 2));
    geo.setAttribute('aUvRect', new THREE.InstancedBufferAttribute(uvRects, 4));
    mesh.instanceMatrix.needsUpdate = true;
    this.group.add(mesh);
    return mesh;
  }

  removeChunk(cx: number, cz: number): void {
    const key = `${cx},${cz}`;
    const entry = this.byChunk.get(key);
    if (!entry) return;
    this.releaseMesh(entry.near);
    this.releaseMesh(entry.far);
    this.byChunk.delete(key);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.byChunk.values()) {
      this.releaseMesh(entry.near);
      this.releaseMesh(entry.far);
    }
    this.byChunk.clear();
    this.atlas.dispose();
    this.material.dispose();
    this.nearGeo.dispose();
    this.farGeo.dispose();
  }
}
