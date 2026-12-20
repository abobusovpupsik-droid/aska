import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TerrainGenerator } from '../src/world/TerrainGenerator.ts';
import { BlockId } from '../src/world/BlockRegistry.ts';
import { blockIdOf } from '../src/world/BlockState.ts';
import { CHUNK_SIZE } from '../src/utils/constants.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'docs/qa/phase-5-4-6/fillchunk-equivalence-before-C-seed-1.json');
const floorPath = path.join(root, 'docs/qa/phase-5-4-6/fillchunk-bedrock-legacy-y0-seed-1.json');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const floorFixture = JSON.parse(readFileSync(floorPath, 'utf8'));
assert.equal(floorFixture.seed, fixture.seed, 'legacy floor seed must match the Stage C equivalence fixture');
assert.equal(floorFixture.chunkSize, CHUNK_SIZE, 'legacy floor chunk size must match the current generator');
assert.equal(floorFixture.chunks.length, fixture.coordinates.length, 'legacy floor must cover every equivalence coordinate');

const floors = new Map(floorFixture.chunks.map((chunk) => [`${chunk.cx},${chunk.cy},${chunk.cz}`, Buffer.from(chunk.y0Base64, 'base64')]));
// One intentionally additive Phase 5.4.6 seed-1 forage voxel appears in the
// equivalence window after SaffronFlower gained Sand/Dirt savanna support.
// Strip only this exact new plant before comparing the legacy terrain oracle.
const forageDelta = { cx: -3, cy: 0, cz: -3, x: -79, y: 26, z: -96, id: BlockId.SaffronFlower, oldId: BlockId.Air };
let forageDeltaSeen = false;
const aggregate = createHash('sha256');
const mismatches = [];

for (const coordinate of fixture.coordinates) {
  const { cx, cy, cz } = coordinate;
  const blocks = new TerrainGenerator(fixture.seed).fillChunk(
    cx,
    cy,
    cz,
    new Uint16Array(CHUNK_SIZE ** 3),
  );
  const bytes = Buffer.allocUnsafe(blocks.length * 2);
  for (let i = 0; i < blocks.length; i++) bytes.writeUInt16LE(blocks[i], i * 2);

  const legacyFloor = floors.get(`${cx},${cy},${cz}`);
  assert.ok(legacyFloor, `missing pre-Bedrock y=0 fixture for ${cx},${cy},${cz}`);
  assert.equal(legacyFloor.length, CHUNK_SIZE * CHUNK_SIZE * 2, `invalid y=0 fixture size for ${cx},${cy},${cz}`);
  // Bedrock=99 is the one approved terrain change in F/G. Check it explicitly,
  // then put the captured pre-change row back to retain the original Stage C
  // full-chunk fingerprint for every other voxel.
  for (let z = 0; z < CHUNK_SIZE; z++) for (let x = 0; x < CHUNK_SIZE; x++) {
    const index = x + CHUNK_SIZE * z;
    assert.equal(blockIdOf(blocks[index]), BlockId.Bedrock, `missing Bedrock at y=0 (${cx * CHUNK_SIZE + x},${cz * CHUNK_SIZE + z})`);
    bytes.writeUInt16LE(legacyFloor.readUInt16LE(index * 2), index * 2);
  }

  if (cx === forageDelta.cx && cy === forageDelta.cy && cz === forageDelta.cz) {
    const localX = forageDelta.x - cx * CHUNK_SIZE;
    const localY = forageDelta.y - cy * CHUNK_SIZE;
    const localZ = forageDelta.z - cz * CHUNK_SIZE;
    const index = localX + CHUNK_SIZE * localZ + CHUNK_SIZE * CHUNK_SIZE * localY;
    assert.equal(blockIdOf(blocks[index]), forageDelta.id, 'approved SaffronFlower savanna forage delta must remain generated');
    assert.equal(forageDelta.oldId, BlockId.Air, 'forage delta oracle must declare an additive air→plant placement');
    bytes.writeUInt16LE(forageDelta.oldId, index * 2);
    forageDeltaSeen = true;
  }

  const actual = createHash('sha256').update(bytes).digest('hex');
  aggregate.update(Buffer.from(`${cx},${cy},${cz}\n`, 'utf8')).update(bytes);
  if (actual !== coordinate.sha256) mismatches.push({ cx, cy, cz, expected: coordinate.sha256, actual });
}
assert.equal(forageDeltaSeen, true, 'seed-1 equivalence window must exercise the single approved savanna forage addition');
const aggregateSha256 = aggregate.digest('hex');
if (aggregateSha256 !== fixture.aggregateSha256) {
  mismatches.push({ kind: 'aggregate', expected: fixture.aggregateSha256, actual: aggregateSha256 });
}
assert.deepEqual(mismatches, [], `seed-1 fillChunk changed outside the approved Bedrock y=0 layer: ${JSON.stringify(mismatches)}`);
console.log(`[TERRAIN EQUIVALENCE] PASS (${fixture.coordinates.length} seed-1 chunks; y=0 Bedrock and one documented SaffronFlower addition verified; remaining voxels match pre-Stage-C aggregate ${aggregateSha256})`);
