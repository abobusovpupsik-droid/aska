import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { BlockId } from '../src/world/BlockRegistry.ts';
import { encodeBlockState, STATE_BERRY_READY } from '../src/world/BlockState.ts';
import { decodeSave, encodeSave, FORMAT_VERSION, GAME_VERSION } from '../src/game/SaveCode.ts';
import { Inventory } from '../src/game/Inventory.ts';
import { EquipmentItemId, MaterialItemId } from '../src/game/items.ts';

const legacySalt = 'ASKA-ash&spark/save/v1/9f2c7a41';
function makeLegacyCode(edits) {
  const payload = Buffer.from(JSON.stringify({
    v: 1,
    game: '0.0.1',
    name: 'legacy migration fixture',
    seed: 1337,
    dayTime: 0.25,
    savedAt: 1234,
    player: { x: 1.5, y: 22, z: -3.5, yaw: 0.2, pitch: -0.1 },
    edits,
    playedSec: 42,
    broken: 2,
  }), 'utf8');
  const signature = createHmac('sha256', legacySalt).update(payload).digest().subarray(0, 16);
  const body = `${payload.toString('base64url')}.${signature.toString('base64url')}`;
  const check = createHash('sha256').update(body).digest().subarray(0, 2);
  return `ASKA1.${body}.${check.toString('base64url')}`;
}

const berry = BlockId.BerryLingonberry;
const legacyCode = makeLegacyCode([
  [5, 18, -3, berry | 0x80], // old high byte bit = berry-ready
  [6, 17, -3, BlockId.Stone],
]);
const migrated = await decodeSave(legacyCode);
assert.equal(migrated.ok, true, migrated.error);
assert.equal(migrated.migratedFrom, 1);
assert.equal(migrated.data.v, FORMAT_VERSION);
assert.equal(migrated.data.edits[0][3], encodeBlockState(berry, STATE_BERRY_READY));
assert.equal(migrated.data.edits[1][3], BlockId.Stone);

const invalidLegacy = await decodeSave(makeLegacyCode([[1, 2, 3, BlockId.Stone | 0x80]]));
assert.equal(invalidLegacy.ok, false, 'legacy ready bit on a non-berry block must be rejected');

const inventory = new Inventory();
inventory.hotbar[0] = { id: BlockId.Torch, count: 1, durability: 0 };
inventory.main[0] = { id: MaterialItemId.GreenTea, count: 2, durability: 0 };
for (let id = 335; id <= 346; id++) inventory.main[id - 334] = { id, count: 1, durability: 0 };
for (let slot = 0; slot < 4; slot++) inventory.armor[slot] = { id: EquipmentItemId.BronzeHelmet + slot, count: 1, durability: 1 };
const current = {
  v: FORMAT_VERSION,
  game: GAME_VERSION,
  name: 'uint16 + F/G state round trip',
  seed: 1337,
  dayTime: 0.75,
  savedAt: 5678,
  player: { x: -2.5, y: 24, z: 9.5, yaw: 0, pitch: 0 },
  edits: [
    [-4, 20, 9, encodeBlockState(BlockId.BerryStrawberry, STATE_BERRY_READY)],
    [10, 12, -8, encodeBlockState(BlockId.TNT)],
    ...Array.from({ length: BlockId.SaffronFlower - BlockId.TNT + 1 }, (_, offset) => {
      const id = BlockId.TNT + offset;
      return [500 + offset, id === BlockId.Bedrock ? 0 : 40, -500, encodeBlockState(id)];
    }),
  ],
  inventory: inventory.snapshot({ id: MaterialItemId.GreenTea, count: 1, durability: 0 }),
  activeTnt: [[10, 12, -8, 2750.75]],
  playedSec: 100,
  broken: 3,
};
const currentCode = await encodeSave(current);
assert.ok(currentCode.startsWith('ASKA2.'), 'new saves must use ASKA2');
const roundTrip = await decodeSave(currentCode);
assert.equal(roundTrip.ok, true, roundTrip.error);
assert.equal(roundTrip.data.edits[0][3], current.edits[0][3]);
assert.equal(roundTrip.migratedFrom, undefined);
assert.deepEqual(roundTrip.data.activeTnt, current.activeTnt, 'bounded live TNT fuse must round-trip with fractional millisecond precision');
assert.deepEqual(roundTrip.data.edits, current.edits, 'all new Phase 5.4.6 block IDs 98–114, including Bedrock, must round-trip');
assert.deepEqual(roundTrip.data.inventory, current.inventory, 'hotbar, main, armor, craft, cursor and selected slot must round-trip');
const roundTripItemIds = new Set([
  ...roundTrip.data.inventory.hotbar,
  ...roundTrip.data.inventory.main,
  ...roundTrip.data.inventory.armor,
].filter(Boolean).map((stack) => stack.id));
for (let id = 334; id <= 346; id++) assert(roundTripItemIds.has(id), `new item ${id} must survive save round-trip`);
for (let id = 350; id <= 353; id++) assert(roundTripItemIds.has(id), `new armor ${id} must survive save round-trip`);

const currentSalt = 'ASKA-ash&spark/save/v2/2d8a64ef';
function makeSignedCurrentCode(data) {
  const payload = Buffer.from(JSON.stringify(data), 'utf8');
  const signature = createHmac('sha256', currentSalt).update(payload).digest().subarray(0, 16);
  const body = `${payload.toString('base64url')}.${signature.toString('base64url')}`;
  const check = createHash('sha256').update(body).digest().subarray(0, 2);
  return `ASKA2.${body}.${check.toString('base64url')}`;
}

for (const [label, badSave] of [
  ['expired fuse', { ...current, activeTnt: [[10, 12, -8, 0]] }],
  ['orphan fuse', { ...current, activeTnt: [[999, 12, -8, 1000]] }],
  ['duplicate coordinates', { ...current, activeTnt: [[10, 12, -8, 1000], [10, 12, -8, 2000]] }],
  ['negative y', { ...current, edits: [...current.edits, [-5, -1, -8, encodeBlockState(BlockId.TNT)]], activeTnt: [[-5, -1, -8, 1000]] }],
]) {
  const decoded = await decodeSave(makeSignedCurrentCode(badSave));
  assert.equal(decoded.ok, false, `${label} must be rejected even with a valid ASKA2 signature`);
}

const oversizedActiveTnt = Array.from({ length: 9 }, (_, i) => [100 + i, 12, -8, 1500]);
const oversizedEdits = [...current.edits, ...oversizedActiveTnt.map(([x, y, z]) => [x, y, z, encodeBlockState(BlockId.TNT)])];
assert.equal((await decodeSave(makeSignedCurrentCode({ ...current, edits: oversizedEdits, activeTnt: oversizedActiveTnt }))).ok, false,
  'more than eight armed TNT fuses must be rejected');
await assert.rejects(encodeSave({ ...current, edits: oversizedEdits, activeTnt: oversizedActiveTnt }), /TNT fuse entries/);

const invalidInventory = structuredClone(current);
invalidInventory.inventory.hotbar[0].count = 65;
assert.equal((await decodeSave(makeSignedCurrentCode(invalidInventory))).ok, false, 'oversized inventory stacks must be rejected');
await assert.rejects(encodeSave(invalidInventory), /inventory slot\/cursor/);

console.log('SaveCode tests: legacy ASKA1 migration PASS; ASKA2 round-trip preserves Phase 5.4.6 blocks 98–114 and items 334–346/350–353; inventory + bounded activeTnt validation/rejection PASS');
