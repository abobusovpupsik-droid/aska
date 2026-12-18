import { BlockId, isBerryBushId, isKnownBlockId } from './BlockRegistry';

/** Raw voxel-state contract: low 15 bits are BlockId, bit 15 is berry-ready. */
export const RAW_BLOCK_ID_MASK = 0x7fff;
export const STATE_BERRY_READY = 0x8000;
export const RAW_BLOCK_STATE_MASK = 0xffff;

/** Legacy 8-bit save contract: low 7 bits are BlockId, bit 7 was berry-ready. */
export const LEGACY_RAW_BLOCK_ID_MASK = 0x7f;
export const LEGACY_STATE_BERRY_READY = 0x80;
export const LEGACY_RAW_BLOCK_STATE_MASK = 0xff;

export interface BlockStateValidation {
  valid: boolean;
  raw: number;
  error?: string;
}

export function blockIdOf(raw: number): number {
  return raw & RAW_BLOCK_ID_MASK;
}

export function metadataOf(raw: number): number {
  return raw & RAW_BLOCK_STATE_MASK & ~RAW_BLOCK_ID_MASK;
}

export function isBerryReady(raw: number): boolean {
  return isBerryBushId(blockIdOf(raw)) && (metadataOf(raw) & STATE_BERRY_READY) !== 0;
}

export function encodeBlockState(id: number, flags = 0): number {
  if (!Number.isInteger(id) || id < 0 || id > RAW_BLOCK_ID_MASK || !isKnownBlockId(id)) {
    throw new RangeError(`Invalid base BlockId ${id}; expected registered ID 0..0x7fff`);
  }
  if (!Number.isInteger(flags) || flags < 0 || (flags & ~STATE_BERRY_READY) !== 0) {
    throw new RangeError(`Unsupported BlockState flags 0x${Number(flags).toString(16)}`);
  }
  if (flags !== 0 && !isBerryBushId(id)) {
    throw new RangeError(`State bit 0x8000 is only valid for berry bushes (BlockId ${id})`);
  }
  return id | flags;
}

/** Strict boundary validator: malformed values are rejected rather than hidden. */
export function validateBlockState(raw: number): BlockStateValidation {
  if (!Number.isInteger(raw) || raw < 0 || raw > RAW_BLOCK_STATE_MASK) {
    return { valid: false, raw: BlockId.Air, error: `raw Uint16 state out of range: ${raw}` };
  }
  const id = blockIdOf(raw);
  if (!isKnownBlockId(id)) {
    return { valid: false, raw: BlockId.Air, error: `unknown BlockId ${id}` };
  }
  const flags = metadataOf(raw);
  if (flags !== 0 && !isBerryBushId(id)) {
    return { valid: false, raw: id, error: `state flags 0x${flags.toString(16)} are invalid for BlockId ${id}` };
  }
  return { valid: true, raw };
}

/** Validate the former byte layout before migration; never infer a new ID from bit 7. */
export function validateLegacyBlockState(raw: number): BlockStateValidation {
  if (!Number.isInteger(raw) || raw < 0 || raw > LEGACY_RAW_BLOCK_STATE_MASK) {
    return { valid: false, raw: BlockId.Air, error: `legacy raw byte out of range: ${raw}` };
  }
  const id = raw & LEGACY_RAW_BLOCK_ID_MASK;
  if (!isKnownBlockId(id)) {
    return { valid: false, raw: BlockId.Air, error: `unknown legacy BlockId ${id}` };
  }
  if ((raw & LEGACY_STATE_BERRY_READY) !== 0 && !isBerryBushId(id)) {
    return { valid: false, raw: id, error: `legacy ready flag is invalid for BlockId ${id}` };
  }
  return { valid: true, raw };
}

/** Convert a validated legacy raw byte to the current 15-bit-ID/berry-state layout. */
export function convertLegacyBlockState(raw: number): BlockStateValidation {
  const legacy = validateLegacyBlockState(raw);
  if (!legacy.valid) return { valid: false, raw: BlockId.Air, error: legacy.error };
  const id = raw & LEGACY_RAW_BLOCK_ID_MASK;
  const flags = (raw & LEGACY_STATE_BERRY_READY) !== 0 ? STATE_BERRY_READY : 0;
  return { valid: true, raw: id | flags };
}

/**
 * Sanitize values entering typed-array/world boundaries: malformed state on
 * ordinary blocks resets to their base block; unknown IDs become Air.
 */
export function normalizeBlockState(raw: number): number {
  return validateBlockState(raw).raw;
}
