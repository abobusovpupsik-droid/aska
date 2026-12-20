import * as THREE from 'three';
import { hash2D } from '../world/noise';
import { type BlastCenter } from '../game/Tnt';

/** Fixed-capacity single-draw-call explosion particles plus one lazy WebAudio context. */
export class BlastEffects {
  static readonly CAPACITY = 256;
  static readonly PARTICLES_PER_BLAST = 128;
  readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly positions = new Float32Array(BlastEffects.CAPACITY * 3);
  private readonly velocities = new Float32Array(BlastEffects.CAPACITY * 3);
  private readonly life = new Float32Array(BlastEffects.CAPACITY);
  private readonly maxLife = new Float32Array(BlastEffects.CAPACITY);
  private readonly lifeRatio = new Float32Array(BlastEffects.CAPACITY);
  private cursor = 0;
  private alive = 0;
  private burstSerial = 0;
  private audioContext: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private disposed = false;

  constructor(scene: THREE.Scene) {
    this.geometry = new THREE.BufferGeometry();
    this.positions.fill(-10000);
    const position = new THREE.BufferAttribute(this.positions, 3);
    position.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', position);
    const lifeAttribute = new THREE.BufferAttribute(this.lifeRatio, 1);
    lifeAttribute.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aLife', lifeAttribute);
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute float aLife;
        varying float vLife;
        void main() {
          vLife = aLife;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = 110.0 * (1.0 / max(-mv.z, 0.6)) * (0.45 + 0.8 * aLife);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vLife;
        void main() {
          vec2 q = gl_PointCoord - 0.5;
          float d = length(q);
          float a = smoothstep(0.50, 0.08, d) * clamp(vLife, 0.0, 1.0);
          if (a < 0.015) discard;
          vec3 col = mix(vec3(0.62, 0.11, 0.035), vec3(1.0, 0.78, 0.30), clamp(vLife * 1.4, 0.0, 1.0));
          gl_FragColor = vec4(col, a * 0.88);
        }
      `,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.name = 'tnt-blast-particles';
    this.points.frustumCulled = false;
    this.points.renderOrder = 7;
    scene.add(this.points);
  }

  get liveCount(): number { return this.alive; }
  get capacity(): number { return BlastEffects.CAPACITY; }

  spawn(center: BlastCenter, seed: number): void {
    if (this.disposed) return;
    const serial = ++this.burstSerial;
    for (let i = 0; i < BlastEffects.PARTICLES_PER_BLAST; i++) {
      const slot = this.cursor;
      this.cursor = (this.cursor + 1) % BlastEffects.CAPACITY;
      if (this.life[slot] <= 0) this.alive++;
      const salt = (seed ^ Math.imul(serial, 0x45d9f3b) ^ 0xB1A57) >>> 0;
      const u = hash2D(i + serial * 17, serial + 3, salt);
      const v = hash2D(i + 41, serial * 7 + 11, salt ^ 0x713);
      const w = hash2D(i * 3 + 19, serial * 13 + 5, salt ^ 0xA19);
      const zDir = u * 2 - 1;
      const phi = v * Math.PI * 2;
      const ring = Math.sqrt(Math.max(0, 1 - zDir * zDir));
      const speed = 4.2 + w * 7.6;
      const index = slot * 3;
      this.positions[index] = center.x;
      this.positions[index + 1] = center.y;
      this.positions[index + 2] = center.z;
      this.velocities[index] = Math.cos(phi) * ring * speed;
      this.velocities[index + 1] = zDir * speed + 1.2;
      this.velocities[index + 2] = Math.sin(phi) * ring * speed;
      const duration = 0.38 + hash2D(i + 71, serial + 29, salt ^ 0x319) * 0.62;
      this.life[slot] = duration;
      this.maxLife[slot] = duration;
      this.lifeRatio[slot] = 1;
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aLife.needsUpdate = true;
    this.playSound();
  }

  update(dt: number): void {
    if (this.disposed || this.alive === 0) return;
    const step = Math.min(0.1, Math.max(0, Number.isFinite(dt) ? dt : 0));
    if (step <= 0) return;
    for (let i = 0; i < BlastEffects.CAPACITY; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= step;
      if (this.life[i] <= 0) {
        this.life[i] = 0;
        this.lifeRatio[i] = 0;
        this.positions[i * 3 + 1] = -10000;
        this.alive--;
        continue;
      }
      const offset = i * 3;
      this.velocities[offset + 1] -= 12.5 * step;
      this.positions[offset] += this.velocities[offset] * step;
      this.positions[offset + 1] += this.velocities[offset + 1] * step;
      this.positions[offset + 2] += this.velocities[offset + 2] * step;
      this.lifeRatio[i] = this.life[i] / this.maxLife[i];
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aLife.needsUpdate = true;
  }

  private playSound(): void {
    try {
      if (typeof window === 'undefined') return;
      const host = window as Window & { webkitAudioContext?: typeof AudioContext };
      const AudioCtor = window.AudioContext ?? host.webkitAudioContext;
      if (!AudioCtor) return;
      this.audioContext ??= new AudioCtor();
      const context = this.audioContext;
      if (context.state === 'suspended') void context.resume().catch(() => {});
      if (!this.noiseBuffer) {
        const length = Math.max(1, Math.floor(context.sampleRate * 0.28));
        const buffer = context.createBuffer(1, length, context.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < length; i++) {
          const envelope = 1 - i / length;
          data[i] = (Math.random() * 2 - 1) * envelope * envelope;
        }
        this.noiseBuffer = buffer;
      }
      const now = context.currentTime;
      const source = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const gain = context.createGain();
      source.buffer = this.noiseBuffer;
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1150, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.32, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.27);
      source.connect(filter); filter.connect(gain); gain.connect(context.destination);
      source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
      source.start(now);
      source.stop(now + 0.29);
    } catch {
      // AudioContext autoplay denial / unsupported audio must never affect gameplay.
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.alive = 0;
    this.life.fill(0);
    this.lifeRatio.fill(0);
    this.points.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    const context = this.audioContext;
    this.audioContext = null;
    this.noiseBuffer = null;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }
}
