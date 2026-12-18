import assert from 'node:assert/strict';
import { BlockId, MAX_BLOCK_ID } from '../src/world/BlockRegistry.ts';
import {
  blockIdOf, metadataOf, encodeBlockState, isBerryReady, normalizeBlockState,
  validateBlockState, validateLegacyBlockState, convertLegacyBlockState,
  RAW_BLOCK_ID_MASK, STATE_BERRY_READY, LEGACY_RAW_BLOCK_ID_MASK,
  LEGACY_STATE_BERRY_READY,
} from '../src/world/BlockState.ts';
import { Chunk } from '../src/world/Chunk.ts';

const ids = [...new Set(Object.values(BlockId))];
assert.ok(ids.every((id) => Number.isInteger(id) && id <= RAW_BLOCK_ID_MASK), 'all BlockIds must fit in the low 15 state bits');
assert.equal(MAX_BLOCK_ID, RAW_BLOCK_ID_MASK);
let assertions = 2;
for (const id of ids) {
  const raw = encodeBlockState(id);
  assert.equal(blockIdOf(raw), id);
  assert.equal(metadataOf(raw), 0);
  assert.equal(validateBlockState(raw).valid, true);
  assertions += 3;
}
for (const id of [BlockId.BerryLingonberry, BlockId.BerryStrawberry, BlockId.BerrySeaBuckthorn]) {
  const raw = encodeBlockState(id, STATE_BERRY_READY);
  assert.equal(raw, id | 0x8000);
  assert.equal(blockIdOf(raw), id);
  assert.equal(metadataOf(raw), STATE_BERRY_READY);
  assert.equal(isBerryReady(raw), true);
  assert.equal(validateBlockState(raw).valid, true);
  assertions += 5;
}
assert.equal(RAW_BLOCK_ID_MASK, 0x7fff);
assert.equal(STATE_BERRY_READY, 0x8000);
assert.equal(LEGACY_RAW_BLOCK_ID_MASK, 0x7f);
assert.equal(LEGACY_STATE_BERRY_READY, 0x80);
assert.equal(isBerryReady(BlockId.BerryLingonberry), false);
assert.equal(isBerryReady(BlockId.Stone | STATE_BERRY_READY), false);
assert.equal(validateBlockState(BlockId.Stone | STATE_BERRY_READY).valid, false);
assert.equal(normalizeBlockState(BlockId.Stone | STATE_BERRY_READY), BlockId.Stone);
assert.equal(validateBlockState(0x7f).valid, false, 'unregistered base ID must be rejected');
assert.equal(normalizeBlockState(0x7f), BlockId.Air);
const legacyReadyByte = BlockId.BerryStrawberry | LEGACY_STATE_BERRY_READY;
assert.equal(validateLegacyBlockState(legacyReadyByte).valid, true);
assert.equal(convertLegacyBlockState(legacyReadyByte).raw, encodeBlockState(BlockId.BerryStrawberry, STATE_BERRY_READY));
assert.equal(convertLegacyBlockState(BlockId.Stone | LEGACY_STATE_BERRY_READY).valid, false, 'legacy ready flag is only valid for berries');
const chunk = new Chunk(0, 0, 0);
assert.ok(chunk.voxels instanceof Uint16Array, 'chunk voxel storage is Uint16Array');
assert.equal(chunk.voxels.byteLength, 32 * 32 * 32 * 2, 'chunk voxel storage is 64 KiB');
const ripeChunkState = encodeBlockState(BlockId.BerryStrawberry, STATE_BERRY_READY);
chunk.setBlock(3, 4, 5, ripeChunkState);
assert.equal(chunk.getBlock(3, 4, 5), ripeChunkState, 'Chunk preserves raw 16-bit berry state');
chunk.setBlock(4, 4, 5, BlockId.Stone | STATE_BERRY_READY);
assert.equal(chunk.getBlock(4, 4, 5), BlockId.Stone, 'Chunk sanitizes invalid state on ordinary block');
assert.equal(encodeBlockState(BlockId.Stone), BlockId.Stone, 'base IDs remain numerically unchanged');
assert.throws(() => encodeBlockState(BlockId.Stone, STATE_BERRY_READY));
assert.throws(() => encodeBlockState(0x80));
assert.throws(() => encodeBlockState(BlockId.BerryStrawberry, 0x40));
assert.throws(() => encodeBlockState(BlockId.BerryStrawberry, 0x180));
assertions += 22;
console.log(`BlockState tests: ${assertions} passed; ${ids.length} registered BlockIds fit in 15 ID bits`);
