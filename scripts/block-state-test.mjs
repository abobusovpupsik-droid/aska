import assert from 'node:assert/strict';
import { BlockId, MAX_BLOCK_ID } from '../src/world/BlockRegistry.ts';
import { blockIdOf, metadataOf, encodeBlockState, isBerryReady, normalizeBlockState, validateBlockState, RAW_BLOCK_ID_MASK, STATE_BERRY_READY } from '../src/world/BlockState.ts';
import { Chunk } from '../src/world/Chunk.ts';

const ids = [...new Set(Object.values(BlockId))];
assert.ok(ids.every((id) => Number.isInteger(id) && id <= 0x7f), 'all BlockIds must fit under the state bit');
assert.equal(MAX_BLOCK_ID, 0x7f);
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
  assert.equal(raw, id | 0x80);
  assert.equal(blockIdOf(raw), id);
  assert.equal(metadataOf(raw), STATE_BERRY_READY);
  assert.equal(isBerryReady(raw), true);
  assert.equal(validateBlockState(raw).valid, true);
  assertions += 5;
}
assert.equal(RAW_BLOCK_ID_MASK, 0x7f);
assert.equal(isBerryReady(BlockId.BerryLingonberry), false);
assert.equal(isBerryReady(BlockId.Stone | 0x80), false);
assert.equal(validateBlockState(BlockId.Stone | 0x80).valid, false);
assert.equal(normalizeBlockState(BlockId.Stone | 0x80), BlockId.Stone);
assert.equal(validateBlockState(0x7f).valid, false, 'unregistered base ID must be rejected');
assert.equal(normalizeBlockState(0x7f), BlockId.Air);
const chunk = new Chunk(0, 0, 0);
const ripeChunkByte = encodeBlockState(BlockId.BerryStrawberry, STATE_BERRY_READY);
chunk.setBlock(3, 4, 5, ripeChunkByte);
assert.equal(chunk.getBlock(3, 4, 5), ripeChunkByte, 'Chunk preserves raw berry state byte');
chunk.setBlock(4, 4, 5, BlockId.Stone | STATE_BERRY_READY);
assert.equal(chunk.getBlock(4, 4, 5), BlockId.Stone, 'Chunk sanitizes invalid state on ordinary block');
assert.equal(encodeBlockState(BlockId.Stone), BlockId.Stone, 'legacy byte IDs remain compatible');
assert.throws(() => encodeBlockState(BlockId.Stone, STATE_BERRY_READY));
assert.throws(() => encodeBlockState(0x80));
assert.throws(() => encodeBlockState(BlockId.BerryStrawberry, 0x40));
assert.throws(() => encodeBlockState(BlockId.BerryStrawberry, 0x180));
assertions += 14;
console.log(`BlockState tests: ${assertions} passed; ${ids.length} registered BlockIds ≤ 0x7f`);
