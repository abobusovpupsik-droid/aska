import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { BlockId } from '../src/world/BlockRegistry.ts';
import { encodeBlockState, STATE_BERRY_READY } from '../src/world/BlockState.ts';
import { decodeSave, encodeSave, FORMAT_VERSION, GAME_VERSION } from '../src/game/SaveCode.ts';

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

const current = {
  v: FORMAT_VERSION,
  game: GAME_VERSION,
  name: 'uint16 round trip',
  seed: 1337,
  dayTime: 0.75,
  savedAt: 5678,
  player: { x: -2.5, y: 24, z: 9.5, yaw: 0, pitch: 0 },
  edits: [[-4, 20, 9, encodeBlockState(BlockId.BerryStrawberry, STATE_BERRY_READY)]],
  playedSec: 100,
  broken: 3,
};
const currentCode = await encodeSave(current);
assert.ok(currentCode.startsWith('ASKA2.'), 'new saves must use ASKA2');
const roundTrip = await decodeSave(currentCode);
assert.equal(roundTrip.ok, true, roundTrip.error);
assert.equal(roundTrip.data.edits[0][3], current.edits[0][3]);
assert.equal(roundTrip.migratedFrom, undefined);
console.log('SaveCode migration tests: legacy ASKA1 8-bit -> Uint16 PASS; new ASKA2 Uint16 round-trip PASS');
