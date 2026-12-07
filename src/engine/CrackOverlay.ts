import * as THREE from 'three';

/**
 * Трещина на ломаемом блоке: 6 кадров процедурной трещины на одном полотне 512×64
 * (кадры 64×64). Раскрытие по мере прогресса ломания — классическая механика
 * Minecraft, без текстур-пачек.
 */
export class CrackOverlay {
  readonly mesh: THREE.Mesh;
  private texture: THREE.CanvasTexture;
  private frame = -1;

  constructor() {
    const canvas = this.buildCrackCanvas();
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    // Видим только 1/6 полотна; остальное — другие кадры
    this.texture.repeat.set(1 / 6, 1);
    this.texture.offset.set(0, 0);

    const material = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.002, 1.002), material);
    this.mesh.visible = false;
    this.mesh.renderOrder = 5;
  }

  /** Привязать к грани блока. faceNormal — направление грани наружу. */
  attach(blockX: number, blockY: number, blockZ: number, faceNx: number, faceNy: number, faceNz: number): void {
    this.mesh.position.set(blockX + 0.5 + faceNx * 0.501, blockY + 0.5 + faceNy * 0.501, blockZ + 0.5 + faceNz * 0.501);
    const target = new THREE.Vector3(faceNx, faceNy, faceNz).normalize();
    this.mesh.lookAt(this.mesh.position.clone().add(target));
    this.mesh.visible = true;
  }

  setProgress(progress01: number): void {
    const frame = Math.min(5, Math.floor(progress01 * 6));
    if (frame !== this.frame) {
      this.frame = frame;
      this.texture.offset.set(frame / 6, 0);
    }
  }

  hide(): void {
    this.mesh.visible = false;
    this.frame = -1;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.texture.dispose();
  }

  /** Детерминированные трещины: радиальные ветви от центра, раскрываемые по кадрам */
  private buildCrackCanvas(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 384, 64);

    // Детерминированный PRNG (mulberry32)
    let seed = 0x9e3779b9;
    const rand = () => {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    // Генерируем ветви трещин: от центра к краям, с изгибами
    interface Crack { points: { x: number; y: number }[] }
    const cracks: Crack[] = [];
    const BRANCHES = 11;
    for (let b = 0; b < BRANCHES; b++) {
      const baseAngle = (b / BRANCHES) * Math.PI * 2 + rand() * 0.5;
      const len = 0.35 + rand() * 0.65; // доля пути от центра к краю тайла
      const pts: { x: number; y: number }[] = [];
      let x = 32, y = 32;
      let angle = baseAngle;
      pts.push({ x, y });
      const steps = 3 + Math.floor(rand() * 3);
      for (let s = 0; s < steps; s++) {
        angle += (rand() - 0.5) * 0.9;
        const segLen = (len / steps) * (0.7 + rand() * 0.6) * 30;
        x += Math.cos(angle) * segLen;
        y += Math.sin(angle) * segLen;
        pts.push({ x, y });
      }
      cracks.push({ points: pts });
    }

    // 6 кадров: раскрываем всё больше ветвей
    for (let frame = 0; frame < 6; frame++) {
      const ox = frame * 64;
      const visible = Math.ceil(((frame + 1) / 6) * BRANCHES);
      // Лёгкая кромочная виньетка — «углубление» трещины
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, 0, 64, 64);
      ctx.clip();
      ctx.fillStyle = `rgba(20, 12, 6, ${0.06 + frame * 0.03})`;
      ctx.fillRect(ox, 0, 64, 64);

      for (let i = 0; i < visible; i++) {
        const crack = cracks[i];
        // Тёмное тело трещины
        ctx.strokeStyle = 'rgba(28, 16, 8, 0.82)';
        ctx.lineWidth = 3.2;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        crack.points.forEach((p, j) => {
          if (j === 0) ctx.moveTo(ox + p.x, p.y);
          else ctx.lineTo(ox + p.x, p.y);
        });
        ctx.stroke();
        // Ядро трещины тоньше и чернее
        ctx.strokeStyle = 'rgba(8, 5, 3, 0.9)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        crack.points.forEach((p, j) => {
          if (j === 0) ctx.moveTo(ox + p.x, p.y);
          else ctx.lineTo(ox + p.x, p.y);
        });
        ctx.stroke();
      }
      ctx.restore();
    }

    return canvas;
  }
}
