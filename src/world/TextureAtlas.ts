import * as THREE from 'three';
import { ATLAS_SIZE, computeTileRects, type TileName, type TileRect } from './atlasLayout';
import { buildAtlases } from './atlasBuild';
import { PAINTERS } from './tileArt';

export type { TileName } from './atlasLayout';

/**
 * Три атласа одного размера и одной раскладки (Б-3.4, stylized PBR):
 *   - texture  : albedo, sRGB
 *   - normalMap: нормали в tangent-space (из художественной карты высот), ЛИНЕЙНАЯ
 *   - roughMap : roughness в G-канале (+ задел под AO в R), ЛИНЕЙНАЯ
 *
 * Ловушка, на которой легко попасться: карты данных нельзя помечать SRGBColorSpace —
 * three применит к ним гамма-декод и рельеф «поедет». Поэтому colorSpace = NoColorSpace.
 *
 * Фильтрация — компромисс, найденный на живых кадрах:
 *   magFilter = Nearest  → вблизи хрустящий пиксель-арт, ровно как нарисовано;
 *   minFilter = LinearMipmapLinear + anisotropy → вдали НЕТ «наждачки».
 * Nearest без мипов на 32×32 давал именно наждачку: каждый пиксель тайла на дистанции
 * попадал в отдельный пиксель экрана и рампы превращались в крап. Анизотропия
 * добивает косые поверхности (склоны, крыши), где обычные мипы мылят сильнее всего.
 */
export class TextureAtlas {
  readonly texture: THREE.CanvasTexture;
  readonly normalMap: THREE.CanvasTexture;
  readonly roughMap: THREE.CanvasTexture;
  private readonly tileRects: Map<TileName, TileRect>;

  constructor() {
    const px = buildAtlases();

    const makeCanvas = (data: Uint8ClampedArray): HTMLCanvasElement => {
      const c = document.createElement('canvas');
      c.width = ATLAS_SIZE;
      c.height = ATLAS_SIZE;
      const ctx = c.getContext('2d')!;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(data), ATLAS_SIZE, ATLAS_SIZE), 0, 0);
      return c;
    };

    const toTex = (canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => {
      const t = new THREE.CanvasTexture(canvas);
      t.flipY = false; // v=0 — верх canvas (v0 рисуем как top)
      // Мипы здесь — зло: атлас 512px, тайл 32px. На дистанции тайл попадает в мип,
      // где он усреднён в одно пятно, и на газоне проступают «кляксы» от рисунка
      // травы. Пиксель-арт принципиально живёт без мипов: хрустящий тексель везде.
      // Дальний план гасит Height Fog, а не мыло.
      t.magFilter = THREE.NearestFilter;
      t.minFilter = THREE.NearestFilter;
      t.generateMipmaps = false;
      t.anisotropy = 1;
      t.wrapS = THREE.ClampToEdgeWrapping;
      t.wrapT = THREE.ClampToEdgeWrapping;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.needsUpdate = true;
      return t;
    };

    this.texture = toTex(makeCanvas(px.albedo), true);
    this.normalMap = toTex(makeCanvas(px.normal), false);
    this.roughMap = toTex(makeCanvas(px.rough), false);
    this.tileRects = computeTileRects();
  }

  uv(name: TileName): TileRect {
    const r = this.tileRects.get(name);
    if (!r) throw new Error(`Tile not in atlas: ${name}`);
    return r;
  }

  dispose(): void {
    this.texture.dispose();
    this.normalMap.dispose();
    this.roughMap.dispose();
  }
}

/**
 * Один тайл как canvas (иконки инвентаря, грань выпавшего предмета).
 * Раньше здесь был отдельный упрощённый painter — теперь источник один:
 * те же художественные тайлы, что и в атласе, поэтому иконка = блок в мире.
 */
export function paintTile(name: TileName, size: number): HTMLCanvasElement {
  const art = PAINTERS[name]?.();
  const out = document.createElement('canvas');
  out.width = size;
  out.height = size;
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  if (!art) {
    ctx.fillStyle = '#ff00ff';
    ctx.fillRect(0, 0, size, size);
    return out;
  }
  const T = 32;
  const tile = document.createElement('canvas');
  tile.width = T;
  tile.height = T;
  tile.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(art.rgba), T, T), 0, 0);
  ctx.drawImage(tile, 0, 0, size, size);
  return out;
}
