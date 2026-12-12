/**
 * WaterDynamics — динамическая поверхность воды на линейных уравнениях
 * мелкой воды (shallow-water, momentum-форма по импульсу).
 *
 *   η_t = −∂/∂x((d+η)·u) − ∂/∂z((d+η)·w)          (сохранение массы)
 *   u_t = −g·∂η/∂x − u/τ                          (импульс, без адвекции (u·∇)u — линейка по амплитуде)
 *   w_t = −g·∂η/∂z − w/τ
 *
 * где d — глубина колонки (м), η — отклонение зеркала от уровня покоя (м),
 * τ — затухание (дно/вязкость), g = 9.81.
 * Сухие клетки (d+η ≤ ηmin) — стены: поток обрывается, волна отражается.
 * Нелинейная связка ((d+η)·u) оставлена — кольца после всплеска выходят
 * естественно; полная адвекция (u·∇)u намеренно отброшена ради стабильности
 * на Δx=1 м без мелких шагов (CFL держится с запасом).
 *
 * Детерминизм: состояние зависит только от начального η/u и порядка вызовов.
 * Симуляция CPU, 1 ячейка = 1 блок, область — квадрат size×size со сдвигом
 * (recenterTo) при уходе камеры; за пределами области η≡0 (вода в покое).
 */

export interface WaterColumnSample {
  /** Верхний блок воды (мировой Y) */
  top: number;
  /** Глубина колонки в блоках (для sqrt(g·d) — клампится снаружи) */
  depth: number;
}

export type WaterColumnSampler = (wx: number, wz: number) => WaterColumnSample | null;

const G = 9.81;
const ETA_MAX = 1.4;          // м, максимум отклонения поверхности вверх
const VEL_MAX = 6.0;          // м/с, кламп скорости
const TAU = 4.0;              // с, затухание волны
const STEP = 1 / 90;          // с, шаг физики (CFL: c·dt/dx ≤ 0.5 при d ≤ 5 м)
const MAX_SIM_DEPTH = 5;      // м, кламп глубины для скорости волны
const WET_EPS = 0.03;         // м — «мокрость» ячейки

export class WaterDynamics {
  readonly size: number;
  readonly pitch = 1.0;

  private eta: Float32Array;
  private vx: Float32Array;
  private vz: Float32Array;
  private depth: Float32Array;
  /** 1 — водная колонка */
  readonly mask: Uint8Array;
  /** Мировые координаты клетки (0,0) — центр области, выровненный по блокам */
  originX: number;
  originZ: number;

  private acc = 0;
  /** Поколение сетки (для индикации перестроения) */
  epoch = 0;
  private etaScratch: Float32Array = new Float32Array(1); // пересоздаётся при первом step

  constructor(
    private readonly sampler: WaterColumnSampler,
    centerX: number,
    centerZ: number,
    size = 96,
  ) {
    if (size % 2 !== 0) size += 1;
    this.size = size;
    const n = size * size;
    this.eta = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.depth = new Float32Array(n);
    this.mask = new Uint8Array(n);
    this.originX = 0;
    this.originZ = 0;
    this.etaScratch = new Float32Array(this.size * this.size);
    this.recenterTo(centerX, centerZ);
  }

  /** Полное перестроение маски/глубин вокруг новой точки (сдвигает накопленные волны) */
  recenterTo(centerX: number, centerZ: number): void {
    const s = this.size;
    const half = s >> 1;
    const newOriginX = Math.floor(centerX) - half;
    const newOriginZ = Math.floor(centerZ) - half;
    const dx = newOriginX - this.originX;
    const dz = newOriginZ - this.originZ;

    if (this.epoch === 0 || (dx === 0 && dz === 0)) {
      this.originX = newOriginX;
      this.originZ = newOriginZ;
      this.resample();
      this.epoch++;
      return;
    }

    // Сдвиг накопленных полей на (dx, dz), хвост — нули
    const shift = <A extends Float32Array | Uint8Array>(src: A): A => {
      const out = new (src.constructor as new (n: number) => A)(src.length);
      for (let z = 0; z < s; z++) {
        const sz = z + dz;
        if (sz < 0 || sz >= s) continue;
        for (let x = 0; x < s; x++) {
          const sx = x + dx;
          if (sx < 0 || sx >= s) continue;
          out[z * s + x] = src[sz * s + sx];
        }
      }
      return out;
    };
    this.etaScratch = this.eta; // старый буфер станет «новым» после swap в step
    this.eta = shift(this.eta);
    this.vx = shift(this.vx);
    this.vz = shift(this.vz);
    this.originX = newOriginX;
    this.originZ = newOriginZ;
    this.resample(); // глубина/маска — заново из мира
    this.epoch++;
  }

  /** Пересэмплировать d и mask из мира (после правок/сдвига) */
  resample(): void {
    const s = this.size;
    for (let z = 0; z < s; z++) {
      for (let x = 0; x < s; x++) {
        const wx = this.originX + x;
        const wz = this.originZ + z;
        const i = z * s + x;
        const sample = this.sampler(wx, wz);
        if (sample && sample.depth > 0) {
          this.mask[i] = 1;
          this.depth[i] = Math.min(sample.depth, MAX_SIM_DEPTH);
        } else {
          this.mask[i] = 0;
          this.depth[i] = 0;
          this.eta[i] = 0;
          this.vx[i] = 0;
          this.vz[i] = 0;
        }
      }
    }
  }

  private idx(x: number, z: number): number {
    return z * this.size + x;
  }

  /** Высота зеркала в мировой точке (билинейно), либо null вне воды/области */
  surfaceHeightAt(wx: number, wz: number): number | null {
    const s = this.size;
    const fx = wx - this.originX - 0.5;
    const fz = wz - this.originZ - 0.5;
    if (fx < -0.5 || fz < -0.5 || fx > s - 0.5 || fz > s - 0.5) return null;
    const x0 = Math.max(0, Math.min(s - 2, Math.floor(fx)));
    const z0 = Math.max(0, Math.min(s - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - x0));
    const tz = Math.max(0, Math.min(1, fz - z0));
    const h = (x: number, z: number): number => {
      const i = this.idx(x, z);
      if (!this.mask[i]) return 0;
      return this.eta[i];
    };
    const i00 = h(x0, z0), i10 = h(x0 + 1, z0), i01 = h(x0, z0 + 1), i11 = h(x0 + 1, z0 + 1);
    const a = i00 + (i10 - i00) * tx;
    const b = i01 + (i11 - i01) * tx;
    return a + (b - a) * tz;
  }

  /** Поверхность (верхняя грань воды) в мировой колонке — для столкновений */
  waterTopAt(wx: number, wz: number): number | null {
    const sample = this.sampler(Math.floor(wx), Math.floor(wz));
    if (!sample) return null;
    return sample.top + 1; // блок над верхней ячейкой воды
  }

  /** Импульс: лунка в зеркале + радиальная выталкивающая скорость (кольца расходятся сами) */
  applyImpulse(wx: number, wz: number, energy: number, radius = 2.1): void {
    const s = this.size;
    const cx = wx - this.originX - 0.5;
    const cz = wz - this.originZ - 0.5;
    const x0 = Math.max(0, Math.floor(cx - radius - 1));
    const x1 = Math.min(s - 1, Math.ceil(cx + radius + 1));
    const z0 = Math.max(0, Math.floor(cz - radius - 1));
    const z1 = Math.min(s - 1, Math.ceil(cz + radius + 1));
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dz = z - cz;
        const d = Math.hypot(dx, dz);
        if (d > radius) continue;
        const i = this.idx(x, z);
        if (!this.mask[i]) continue;
        const w = 0.5 + 0.5 * Math.cos((Math.PI * d) / radius); // 1 центре → 0 на краю
        const bump = energy * w * w;
        const floorEta = -Math.max(WET_EPS, this.depth[i] * 0.35);
        this.eta[i] = Math.max(floorEta, this.eta[i] - 0.52 * bump);
        const inv = d > 1e-4 ? 1 / d : 0;
        const push = 4.6 * bump;
        this.vx[i] += dx * inv * push;
        this.vz[i] += dz * inv * push;
      }
    }
  }

  /** Шаг физики на dt секунд (внутри — подшаги с фиксированным h) */
  update(dt: number): void {
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= STEP) {
      this.step(STEP);
      this.acc -= STEP;
    }
  }

  private step(dt: number): void {
    const s = this.size;
    const eta = this.eta, vx = this.vx, vz = this.vz, depth = this.depth, mask = this.mask;
    const damp = Math.exp(-dt / TAU);

    // 1) Скорости: u_t = −g·∇η, затухание (граница — «стена»: свой η)
    for (let z = 0; z < s; z++) {
      for (let x = 0; x < s; x++) {
        const i = z * s + x;
        if (!mask[i]) continue;
        const xm = x > 0 && mask[i - 1] ? eta[i - 1] : eta[i];
        const xp = x < s - 1 && mask[i + 1] ? eta[i + 1] : eta[i];
        const zm = z > 0 && mask[i - s] ? eta[i - s] : eta[i];
        const zp = z < s - 1 && mask[i + s] ? eta[i + s] : eta[i];
        const etaX = (xp - xm) / (2 * this.pitch);
        const etaZ = (zp - zm) / (2 * this.pitch);
        let nvx = (vx[i] - G * etaX * dt) * damp;
        let nvz = (vz[i] - G * etaZ * dt) * damp;
        const sp = nvx * nvx + nvz * nvz;
        if (sp > VEL_MAX * VEL_MAX) { const k = VEL_MAX / Math.sqrt(sp); nvx *= k; nvz *= k; }
        vx[i] = nvx;
        vz[i] = nvz;
      }
    }

    // 2) Зеркало: η_t = −∇·F, F = ũ·h̄ (h̄ — средняя полная глубина через грань)
    const etaNew = this.etaScratch;
    const P = this.pitch;
    for (let z = 0; z < s; z++) {
      for (let x = 0; x < s; x++) {
        const i = z * s + x;
        if (!mask[i]) { etaNew[i] = 0; continue; }
        const hC = depth[i] + eta[i];
        let divX = 0, divZ = 0;
        // Восток (грань x+1/2)
        if (x < s - 1 && mask[i + 1]) {
          const hE = depth[i + 1] + eta[i + 1];
          const u = (vx[i] + vx[i + 1]) * 0.5;
          divX += u * (hC + hE) * 0.5;
        }
        // Запад (грань x-1/2)
        if (x > 0 && mask[i - 1]) {
          const hW = depth[i - 1] + eta[i - 1];
          const u = (vx[i] + vx[i - 1]) * 0.5;
          divX -= u * (hC + hW) * 0.5;
        }
        // Юг (грань z+1/2)
        if (z < s - 1 && mask[i + s]) {
          const hS = depth[i + s] + eta[i + s];
          const v = (vz[i] + vz[i + s]) * 0.5;
          divZ += v * (hC + hS) * 0.5;
        }
        // Север (грань z-1/2)
        if (z > 0 && mask[i - s]) {
          const hN = depth[i - s] + eta[i - s];
          const v = (vz[i] + vz[i - s]) * 0.5;
          divZ -= v * (hC + hN) * 0.5;
        }
        let neta = eta[i] - ((divX / P) + (divZ / P)) * dt;
        // НИЖНИЙ ПРЕДЕЛ — не дно ячейки, а доля глубины.
        // Было: eta ≥ −depth + eps, то есть поверхность проваливалась до дна,
        // и соседние ячейки расходились по высоте на метр-два. В шейдере это
        // давало «пилу» из треугольников (видно в режиме глубины), а нормали
        // от таких граней почти горизонтальны → весь пруд превращался в
        // зеркало и читался молочной пеленой. Куб воды не может «схлопнуться»
        // ниже 35 % своей глубины: это уже не волна, а дыра в поверхности.
        const minEta = -Math.max(WET_EPS, depth[i] * 0.35);
        if (neta < minEta) neta = minEta;
        // Симметричный верхний предел: 40 % глубины, но не меньше 0.35 м.
        const maxEta = Math.min(ETA_MAX, Math.max(0.35, depth[i] * 0.4));
        if (neta > maxEta) neta = maxEta;
        etaNew[i] = neta;
      }
    }
    this.eta = etaNew;
    this.etaScratch = eta;
  }

  /** Буферы для отрисовки: копия η (для Float32-текстуры/вершин) */
  heights(): Float32Array {
    return this.eta;
  }
}
