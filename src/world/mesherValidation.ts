import * as THREE from 'three';
import { BlockId } from './BlockRegistry';
import { buildSliceArrays } from './Mesher';
import { createPaddedVolume } from './PaddedVolume';
import { volIndex } from './volume';
import { tileUv, computeTileRects } from './atlasLayout';

/**
 * Математическая валидация мешера и освещения (Шаг 4).
 *
 * [MESHER TEST] 1x1x1 — один блок: 24 вершины, 36 индексов
 * [MESHER TEST] 2x2x2 — сплошной куб: 96 вершин, 144 индекса (внутренние грани отсечены)
 * [MESHER TEST] winding — нормали треугольников смотрят наружу
 * [MESHER TEST] uv-in-tile — каждая грань использует один тайл, тайлы не перекрываются
 * [AO TEST] sealed room — один air-блок в камне: верх AO=0.58, низ≈0.36 по действующей мягкой таблице
 * [LIGHT TEST] sealed room — внутренний air-блок получает sky = 0
 * [LIGHT TEST] block light — затухание flood-fill от Glowrock: 14, 13, 12 в коридоре; камень не пропускает
 */

const atlasUv = tileUv;

type FillFn = (wx: number, wy: number, wz: number) => number;

function volumeFromFill(fill: FillFn) {
  return createPaddedVolume({ fallback: fill, edits: [], cx: 0, cz: 0 });
}

const air = BlockId.Air;
const stone = BlockId.Stone;

function sliceGeo(volume: ReturnType<typeof volumeFromFill>, cy = 0) {
  const arrays = buildSliceArrays(volume, cy, atlasUv);
  if (!arrays) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(arrays.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(arrays.normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(arrays.colors, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(arrays.uvs, 2));
  geometry.setAttribute('aLight', new THREE.BufferAttribute(arrays.light, 2));
  geometry.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
  return geometry;
}

function testSingleBlock(): { pass: boolean; detail: string } {
  const volume = volumeFromFill((x, y, z) => (x === 16 && y === 16 && z === 16 ? stone : air));
  const geo = sliceGeo(volume, 0);
  if (!geo) return { pass: false, detail: 'geometry is null' };
  const verts = geo.getAttribute('position').count;
  const indices = geo.getIndex()!.count;
  const pass = verts === 24 && indices === 36;
  return { pass, detail: `${verts} verts, ${indices} indices (expected 24/36)` };
}

function testSolidCube(): { pass: boolean; detail: string } {
  const volume = volumeFromFill((x, y, z) =>
    x >= 15 && x <= 16 && y >= 15 && y <= 16 && z >= 15 && z <= 16 ? stone : air,
  );
  const geo = sliceGeo(volume, 0);
  if (!geo) return { pass: false, detail: 'geometry is null' };
  const verts = geo.getAttribute('position').count;
  const indices = geo.getIndex()!.count;
  const pass = verts === 96 && indices === 144;
  return { pass, detail: `${verts} verts, ${indices} indices (expected 96/144)` };
}

function testWinding(): { pass: boolean; detail: string } {
  const volume = volumeFromFill((x, y, z) => (x === 16 && y === 16 && z === 16 ? stone : air));
  const geo = sliceGeo(volume, 0);
  if (!geo) return { pass: false, detail: 'geometry is null' };

  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const idx = geo.getIndex()!.array;

  const blockCenter = new THREE.Vector3(16.5, 16.5, 16.5);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const triNormal = new THREE.Vector3();
  const vertexNormal = new THREE.Vector3();
  const faceCenter = new THREE.Vector3();
  const outward = new THREE.Vector3();

  let checked = 0;
  for (let f = 0; f < idx.length; f += 6) {
    const v0 = idx[f];
    const v1 = idx[f + 1];
    const v2 = idx[f + 2];
    const v3 = idx[f + 5];

    faceCenter.set(0, 0, 0);
    for (const vi of [v0, v1, v2, v3]) {
      a.fromBufferAttribute(pos, vi);
      faceCenter.add(a);
    }
    faceCenter.divideScalar(4);
    outward.subVectors(faceCenter, blockCenter).normalize();

    for (const t of [0, 3]) {
      const ia = idx[f + t];
      const ib = idx[f + t + 1];
      const ic = idx[f + t + 2];

      a.fromBufferAttribute(pos, ia);
      b.fromBufferAttribute(pos, ib);
      c.fromBufferAttribute(pos, ic);

      ab.subVectors(b, a);
      ac.subVectors(c, a);
      triNormal.crossVectors(ab, ac).normalize();
      vertexNormal.fromBufferAttribute(norm, ia);

      const dotWithVertex = triNormal.dot(vertexNormal);
      if (dotWithVertex < 0.99) {
        return {
          pass: false,
          detail: `tri ${(f + t) / 3}: dot(triNormal, vertexNormal)=${dotWithVertex.toFixed(3)}`,
        };
      }
      const dotOutward = triNormal.dot(outward);
      if (dotOutward < 0.99) {
        return {
          pass: false,
          detail: `tri ${(f + t) / 3}: dot(triNormal, outward)=${dotOutward.toFixed(3)}`,
        };
      }
      checked++;
    }
  }
  return { pass: true, detail: `${checked} triangles checked, all normals point outward` };
}

function testUvInsideTiles(): { pass: boolean; detail: string } {
  const volume = volumeFromFill((x, y, z) => (x === 16 && y === 16 && z === 16 ? BlockId.Grass : air));
  const geo = sliceGeo(volume, 0);
  if (!geo) return { pass: false, detail: 'geometry is null' };

  const uv = geo.getAttribute('uv');
  const idx = geo.getIndex()!.array;
  const rects = [...computeTileRects().entries()];

  const contains = (r: { u0: number; v0: number; u1: number; v1: number }, u: number, v: number) =>
    u >= r.u0 - 1e-6 && u <= r.u1 + 1e-6 && v >= r.v0 - 1e-6 && v <= r.v1 + 1e-6;

  let facesChecked = 0;
  for (let f = 0; f < idx.length; f += 6) {
    const quadVerts = [idx[f], idx[f + 1], idx[f + 2], idx[f + 5]];
    const quadUV = quadVerts.map((vi) => ({ u: uv.getX(vi), v: uv.getY(vi) }));
    const match = rects.find(([, r]) => quadUV.every((p) => contains(r, p.u, p.v)));
    if (!match) {
      const desc = quadUV.map((p) => `(${p.u.toFixed(4)},${p.v.toFixed(4)})`).join(' ');
      return { pass: false, detail: `face ${f / 6}: no single tile contains UVs: ${desc}` };
    }
    facesChecked++;
  }

  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const [n1, r1] = rects[i];
      const [n2, r2] = rects[j];
      const overlap =
        r1.u0 < r2.u1 - 1e-6 && r1.u1 > r2.u0 + 1e-6 && r1.v0 < r2.v1 - 1e-6 && r1.v1 > r2.v0 + 1e-6;
      if (overlap) return { pass: false, detail: `tiles ${n1} and ${n2} overlap in atlas` };
    }
  }
  return { pass: true, detail: `${facesChecked} faces mapped to single tiles, no tile overlaps` };
}

/** Герметичная «комната»: 1 air-блок в камне; все 6 граней должны иметь AO level 0. */
function testSealedRoomAO(): { pass: boolean; detail: string } {
  const volume = volumeFromFill((x, y, z) => (x === 16 && y === 16 && z === 16 ? air : stone));
  const geo = sliceGeo(volume, 0);
  if (!geo) return { pass: false, detail: 'geometry is null' };

  const col = geo.getAttribute('color');
  const norm = geo.getAttribute('normal');
  let topCount = 0;
  let topMax = 0;
  let topMin = Infinity;
  let bottomCount = 0;
  let bottomMin = Infinity;
  let bottomMax = 0;
  for (let i = 0; i < col.count; i++) {
    const color = Math.max(col.getX(i), col.getY(i), col.getZ(i));
    if (norm.getY(i) > 0.99) {
      topCount++;
      topMax = Math.max(topMax, color);
      topMin = Math.min(topMin, color);
    } else if (norm.getY(i) < -0.99) {
      bottomCount++;
      bottomMax = Math.max(bottomMax, color);
      bottomMin = Math.min(bottomMin, color);
    }
  }

  // 7c7ede4 намеренно смягчил darkest AO с 0.42 до 0.58. Для полностью
  // закрытой полости верхняя грань должна быть AO_TABLE[0]×shade(1)=0.58;
  // нижняя — 0.58×bottomShade(0.62)≈0.36. Проверяем обе грани отдельно,
  // чтобы тест не путал AO с directional face shading и не возвращал старый
  // порог, который требовал более тёмную, уже отменённую политику.
  const topPass = topCount === 4 && topMin >= 0.57 && topMax <= 0.59;
  const bottomPass = bottomCount === 4 && bottomMin >= 0.35 && bottomMax <= 0.37;
  const pass = topPass && bottomPass;
  return {
    pass,
    detail: `sealed faces: top max=${topMax.toFixed(3)} [0.57,0.59], bottom=[${bottomMin.toFixed(3)},${bottomMax.toFixed(3)}] ≈0.36; vertices=${topCount}/${bottomCount}`,
  };
}

function testSealedRoomSkyLight(): { pass: boolean; detail: string } {
  const volume = volumeFromFill((x, y, z) => (x === 16 && y === 16 && z === 16 ? air : stone));
  const geo = sliceGeo(volume, 0);
  if (!geo) return { pass: false, detail: 'geometry is null' };
  const light = geo.getAttribute('aLight');
  let maxSky = 0;
  for (let i = 0; i < light.count; i++) maxSky = Math.max(maxSky, light.getX(i));
  const pass = maxSky === 0;
  return { pass, detail: `max interior sky light = ${maxSky.toFixed(3)} (must be 0)` };
}

/** Коридор от Glowrock: 14, 13, 12 на воздушные клетки; камень поглощает */
function testBlockLightDecay(): { pass: boolean; detail: string } {
  // Грибной туннель: коридор по X на y=20, z=16 из воздуха, окружён камнем
  const volume = volumeFromFill((x, y, z) => {
    if (y === 20 && z === 16 && x >= 4 && x <= 15) {
      return x === 4 ? BlockId.Glowrock : air;
    }
    return stone;
  });

  const cell = (wx: number, wy: number, wz: number) =>
    volume.block[volIndex(volume, wx + 1, wy + 1, wz + 1)];

  const l5 = cell(5, 20, 16);
  const l6 = cell(6, 20, 16);
  const l7 = cell(7, 20, 16);
  const behind = cell(5, 20, 15); // камень за коридором

  const pass = l5 === 14 && l6 === 13 && l7 === 12 && behind === 0;
  return {
    pass,
    detail: `glowrock→ 5:${l5}, 6:${l6}, 7:${l7} (expect 14/13/12), behind stone: ${behind} (expect 0)`,
  };
}

export function runMesherTests(): boolean {
  const results: Array<[string, { pass: boolean; detail: string }]> = [
    ['[MESHER TEST] 1x1x1', testSingleBlock()],
    ['[MESHER TEST] 2x2x2', testSolidCube()],
    ['[MESHER TEST] winding', testWinding()],
    ['[MESHER TEST] uv-in-tile', testUvInsideTiles()],
    ['[AO TEST] sealed room', testSealedRoomAO()],
    ['[LIGHT TEST] sealed room sky=0', testSealedRoomSkyLight()],
    ['[LIGHT TEST] block light decay', testBlockLightDecay()],
  ];

  let allPass = true;
  for (const [name, r] of results) {
    console.log(`${name}: ${r.pass ? 'PASS' : 'FAIL'} (${r.detail})`);
    if (!r.pass) allPass = false;
  }
  console.log(`[WORLD TESTS] OVERALL: ${allPass ? 'PASS' : 'FAIL'}`);
  return allPass;
}
