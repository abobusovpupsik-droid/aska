/**
 * WaterImpacts — единая шина «ударов по воде».
 *
 * Любой источник всплеска (отладочная сфера по клавише T, будущие стрелы и
 * динамит) создаёт объект ImpactSource; система ведёт его физику падения,
 * определяет касание поверхности (зеркало воды или дно) и вызывает onImpact.
 * Подписчик (Game) вкладывает импульс в WaterDynamics и поднимает частицы.
 *
 * Источники имеют общий контракт:
 *   • масса/скорость на входе → energy = clamp(speed / 24, 0.4, 1.8)
 *   • радиус всплеска (вода): debug-сфера 2.1 м (расширяемые кольца)
 */
import * as THREE from 'three';

export type WaterImpactSource = 'debug-sphere' | 'arrow' | 'dynamite';

export interface WaterImpactEvent {
  x: number;
  y: number;
  z: number;
  /** |v| в момент касания, м/с */
  speed: number;
  /** Нормированная энергия для импульса (см. energyScale) */
  energy: number;
  /** Радиус возмущения на зеркале, м */
  radius: number;
  source: WaterImpactSource;
}

interface TrackedImpact {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  source: WaterImpactSource;
  radius: number;
  energyScale: number;
}

const PARTICLE_CAP = 256;

export class WaterImpactSystem {
  readonly group = new THREE.Group();
  onImpact: ((e: WaterImpactEvent) => void) | null = null;
  private disposed = false;

  private spheres: TrackedImpact[] = [];
  private readonly sphereGeo = new THREE.SphereGeometry(0.38, 14, 10);
  private readonly sphereMat = new THREE.MeshStandardMaterial({
    color: 0x93a4b6,
    roughness: 0.5,
    metalness: 0.25,
    emissive: 0x0b0e12,
  });

  // --- Частицы брызг (аддитивные точки) ---
  private pPos: Float32Array = new Float32Array(PARTICLE_CAP * 3);
  private pVel: Float32Array = new Float32Array(PARTICLE_CAP * 3);
  private pLife: Float32Array = new Float32Array(PARTICLE_CAP);   // осталось, с
  private pMaxLife: Float32Array = new Float32Array(PARTICLE_CAP);
  private pGeo: THREE.BufferGeometry;
  private pPoints: THREE.Points;
  private pMat: THREE.ShaderMaterial;

  constructor(
    /** Мировая высота зеркала воды в точке (верх + η + 1), либо null если воды нет */
    private readonly surfaceY: (x: number, z: number) => number | null,
    /** Высота твёрдой поверхности (для промахов по воде) */
    private readonly solidY: (x: number, z: number) => number,
  ) {
    // Частицы: одна геометрия, пересоздаём атрибут положения при спавне
    this.pGeo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this.pPos, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    this.pGeo.setAttribute('position', posAttr);
    const lifeAttr = new THREE.BufferAttribute(new Float32Array(PARTICLE_CAP), 1);
    lifeAttr.setUsage(THREE.DynamicDrawUsage);
    this.pGeo.setAttribute('aLife', lifeAttr);
    this.pMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute float aLife;
        varying float vLife;
        void main() {
          vLife = aLife;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = 340.0 * (1.0 / max(-mv.z, 0.5)) * (0.35 + 0.65 * aLife);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vLife;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv);
          float alpha = smoothstep(0.5, 0.06, d) * clamp(vLife, 0.0, 1.0);
          if (alpha < 0.02) discard;
          vec3 col = mix(vec3(0.75, 0.88, 1.0), vec3(1.0), vLife * 0.7);
          gl_FragColor = vec4(col, alpha * 0.62);
        }
      `,
    });
    this.pPoints = new THREE.Points(this.pGeo, this.pMat);
    this.pPoints.frustumCulled = false;
    this.pPoints.renderOrder = 6;
    this.group.add(this.pPoints);
    // Все точки «мертвы» в начале
    for (let i = 0; i < PARTICLE_CAP; i++) {
      this.pPos[i * 3 + 1] = -10000;
      this.pLife[i] = 0;
      this.pMaxLife[i] = 1;
    }
  }

  get activeSphereCount(): number { return this.spheres.length; }
  get liveParticleCount(): number { return this.pLife.reduce((count, life) => count + (life > 0 ? 1 : 0), 0); }
  get particleCapacity(): number { return PARTICLE_CAP; }

  /** Trigger a bounded impact immediately (used by a detonation touching water). */
  triggerImpact(x: number, y: number, z: number, energy: number, radius: number, source: WaterImpactSource): void {
    if (this.disposed) return;
    const safeEnergy = THREE.MathUtils.clamp(Number.isFinite(energy) ? energy : 0, 0, 1.8);
    const safeRadius = THREE.MathUtils.clamp(Number.isFinite(radius) ? radius : 0, 0.1, 5);
    const speed = safeEnergy * 24;
    this.onImpact?.({ x, y, z, speed, energy: safeEnergy, radius: safeRadius, source });
    this.spawnSplash(x, y, z, safeEnergy, safeRadius);
  }

  /** Создать падающую сферу-импульс (ключ T — отладка; стрелы/динамит позже) */
  spawnSphere(origin: THREE.Vector3, velocity: THREE.Vector3, source: WaterImpactSource = 'debug-sphere'): void {
    if (this.disposed) return;
    const mesh = new THREE.Mesh(this.sphereGeo, this.sphereMat);
    mesh.position.copy(origin);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.group.add(mesh);
    this.spheres.push({
      mesh,
      vel: velocity.clone(),
      source,
      radius: 2.1,
      energyScale: 1.0,
    });
  }

  update(dt: number): void {
    if (this.disposed) return;
    this.updateSpheres(dt);
    this.updateParticles(dt);
  }

  private updateSpheres(dt: number): void {
    for (let i = this.spheres.length - 1; i >= 0; i--) {
      const s = this.spheres[i];
      s.vel.y -= 9.81 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      const p = s.mesh.position;
      const sy = this.surfaceY(p.x, p.z);
      if (sy !== null && p.y <= sy + 0.15) {
        // Касание поверхности — всплеск + импульс
        const speed = s.vel.length();
        const energy = THREE.MathUtils.clamp(speed / 24, 0.45, 1.8) * s.energyScale;
        this.onImpact?.({
          x: p.x,
          y: sy,
          z: p.z,
          speed,
          energy,
          radius: s.radius,
          source: s.source,
        });
        this.spawnSplash(p.x, sy, p.z, energy, s.radius);
        this.removeSphere(i);
        continue;
      }
      const gy = this.solidY(p.x, p.z);
      if (p.y <= gy + 0.35) {
        // Удар о землю (не вода) — тихо убираем, без всплеска
        this.removeSphere(i);
        continue;
      }
      if (p.y < -40) this.removeSphere(i);
    }
  }

  private removeSphere(i: number): void {
    const s = this.spheres[i];
    this.group.remove(s.mesh);
    this.spheres.splice(i, 1);
  }

  /** Кольцевой всплеск: брызги вверх и наружу + мелкие капли */
  private spawnSplash(x: number, y: number, z: number, energy: number, radius: number): void {
    const count = Math.min(PARTICLE_CAP, Math.floor(46 + energy * 40));
    for (let n = 0; n < count; n++) {
      const slot = this.nextFreeParticle();
      if (slot < 0) break;
      const angle = Math.random() * Math.PI * 2;
      const radial = (0.4 + Math.random() * 1.6) * radius * (0.5 + energy * 0.55);
      const up = 2.6 + Math.random() * 4.6 * (0.6 + energy * 0.6);
      this.pPos[slot * 3 + 0] = x + Math.cos(angle) * 0.25;
      this.pPos[slot * 3 + 1] = y + 0.1;
      this.pPos[slot * 3 + 2] = z + Math.sin(angle) * 0.25;
      this.pVel[slot * 3 + 0] = Math.cos(angle) * radial;
      this.pVel[slot * 3 + 1] = up;
      this.pVel[slot * 3 + 2] = Math.sin(angle) * radial;
      const life = 0.55 + Math.random() * 0.5;
      this.pLife[slot] = life;
      this.pMaxLife[slot] = life;
    }
    this.pGeo.attributes.position.needsUpdate = true;
  }

  private nextFreeParticle(): number {
    // Ищем мёртвую частицу (life ≤ 0); если все живы — перезаписываем самую старую по индексу
    for (let i = 0; i < PARTICLE_CAP; i++) {
      if (this.pLife[i] <= 0) return i;
    }
    return -1;
  }

  private updateParticles(dt: number): void {
    const lifeAttr = this.pGeo.attributes.aLife as THREE.BufferAttribute;
    for (let i = 0; i < PARTICLE_CAP; i++) {
      if (this.pLife[i] <= 0) continue;
      this.pLife[i] -= dt;
      if (this.pLife[i] <= 0) {
        this.pLife[i] = 0;
        this.pPos[i * 3 + 1] = -10000;
        lifeAttr.setX(i, 0);
        continue;
      }
      this.pVel[i * 3 + 1] -= 7.4 * dt; // брызги легче воды, но не планируют
      this.pPos[i * 3 + 0] += this.pVel[i * 3 + 0] * dt;
      this.pPos[i * 3 + 1] += this.pVel[i * 3 + 1] * dt;
      this.pPos[i * 3 + 2] += this.pVel[i * 3 + 2] * dt;
      lifeAttr.setX(i, this.pLife[i] / this.pMaxLife[i]);
    }
    this.pGeo.attributes.position.needsUpdate = true;
    lifeAttr.needsUpdate = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.onImpact = null;
    this.sphereGeo.dispose();
    this.sphereMat.dispose();
    this.pGeo.dispose();
    this.pMat.dispose();
    for (const s of this.spheres) this.group.remove(s.mesh);
    this.spheres.length = 0;
    this.group.clear();
    this.group.removeFromParent();
  }
}
