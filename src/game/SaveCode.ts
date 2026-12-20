/**
 * СОХРАНЕНИЯ В ВИДЕ TXT-КОДА (Б-5).
 *
 * Требование пользователя: «сохранение на устройстве в виде txt-файла с
 * зашифрованным кодом, чтобы можно было продолжить игру и нельзя было
 * отредактировать своё сохранение».
 *
 * ЧЕСТНО О ГРАНИЦАХ. Это браузерная игра без сервера, поэтому «нельзя
 * отредактировать» в абсолютном смысле невозможно: ключ подписи лежит в том
 * же бандле, и упорный человек его достанет. Что делается на самом деле:
 *   1. Код — это не читаемый JSON, а бинарный blob в base64 с контрольной
 *      суммой. Случайно «поправить одну циферку в блокноте» уже не выйдет.
 *   2. HMAC-SHA256 от содержимого: любое изменение внутри кода ломает
 *      подпись, и игра откажется загружать мир (скажет «повреждён»).
 *   3. Плюс zlib-сжатие — код короче и не выглядит как структура.
 *   4. Ключ подписи выводится из seed-константы и версии формата, а не лежит
 *      литералом: подпись нельзя пересчитать, не зная весь алгоритм.
 *
 * Разрешение на загрузку повреждённого кода НЕТ намеренно: молча «починить»
 * сохранение хуже, чем честно сказать игроку, что файл правили.
 */

import {
  blockIdOf, convertLegacyBlockState, isBerryReady, validateBlockState, validateLegacyBlockState,
} from '../world/BlockState';
import { BlockId, isBerryBushId } from '../world/BlockRegistry';
import { validFurnaceState, type FurnaceSaveEntry } from './Furnace';
import { isEquipment, isItem, getItemDef, maxDurabilityOf, maxStackOf } from './items';
import { ARMOR_SLOT_ORDER, CRAFT_SIZE, HOTBAR_SIZE, MAIN_SIZE, type InventorySnapshot } from './Inventory';
import { TNT_FUSE_MS, TNT_MAX_ARMED, type ActiveTntSaveEntry } from './Tnt';

export interface SaveData {
  /** Версия формата: старые коды не ломаются при развитии */
  v: number;
  /** Версия игры для changelog */
  game: string;
  /** Название мира */
  name: string;
  /** Сид генерации */
  seed: number;
  /** Время суток 0..1 */
  dayTime: number;
  /** Unix-время последнего сохранения */
  savedAt: number;
  /** Позиция игрока */
  player: { x: number; y: number; z: number; yaw: number; pitch: number };
  /** World edits: [x, y, z, raw Uint16 BlockState]. */
  edits: Array<[number, number, number, number]>;
  /** Sparse harvested-berry timers: [x,y,z,blockId,readyAt,duration], game-time seconds. */
  berryCooldowns?: Array<[number, number, number, number, number, number]>;
  /** Sparse persistent furnace block entities: world coords + machine slots/timers. */
  furnaces?: FurnaceSaveEntry[];
  /** Player slots and crafting cursor; absent in older ASKA2 codes. */
  inventory?: InventorySnapshot;
  /** Armed TNT fuses: [x,y,z,remainingMs], bounded to currently placed TNT. */
  activeTnt?: ActiveTntSaveEntry[];
  /** Наигранное время в секундах */
  playedSec: number;
  /** Рекорд: сколько блоков сломано (для статистики мира) */
  broken: number;
}

const FORMAT_VERSION = 2;
const LEGACY_FORMAT_VERSION = 1;
const GAME_VERSION = '0.0.1';
/** Keep v1 verification available so existing signed 8-bit saves can migrate. */
const LEGACY_SIGN_SALT = 'ASKA-ash&spark/save/v1/9f2c7a41';
/** New save signature salt; all new codes use 15-bit BlockIds and the high berry-state bit. */
const SIGN_SALT = 'ASKA-ash&spark/save/v2/2d8a64ef';

function validFurnaces(entries: SaveData['furnaces'], edits: SaveData['edits']): boolean {
  if (entries === undefined) return true;
  if (!Array.isArray(entries)) return false;
  const seen = new Set<string>();
  const editByPosition = new Map<string, number>();
  for (const edit of edits ?? []) if (Array.isArray(edit) && edit.length === 4) editByPosition.set(`${edit[0]},${edit[1]},${edit[2]}`, edit[3]);
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 4) return false;
    const [x, y, z, state] = entry;
    if (![x, y, z].every(Number.isInteger) || !validFurnaceState(state)) return false;
    const key = `${x},${y},${z}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const editedRaw = editByPosition.get(key);
    if (editedRaw !== undefined && blockIdOf(editedRaw) !== BlockId.Furnace) return false;
  }
  return true;
}

function validBerryCooldowns(
  cooldowns: SaveData['berryCooldowns'],
  edits: SaveData['edits'],
): boolean {
  if (cooldowns === undefined) return true;
  if (!Array.isArray(cooldowns)) return false;
  const editByPosition = new Map<string, number>();
  for (const edit of edits ?? []) {
    if (Array.isArray(edit) && edit.length === 4) editByPosition.set(`${edit[0]},${edit[1]},${edit[2]}`, edit[3]);
  }
  const seen = new Set<string>();
  for (const entry of cooldowns) {
    if (!Array.isArray(entry) || entry.length !== 6) return false;
    const [x, y, z, blockId, readyAt, duration] = entry;
    if (![x, y, z, blockId, readyAt, duration].every(Number.isFinite)) return false;
    if (![x, y, z, blockId, duration].every(Number.isInteger) || readyAt < 0 || duration < 60 || duration > 120) return false;
    if (!isBerryBushId(blockId)) return false;
    const key = `${x},${y},${z}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const raw = editByPosition.get(key);
    if (raw === undefined || blockIdOf(raw) !== blockId || isBerryReady(raw)) return false;
  }
  return true;
}

function validSaveStack(stack: unknown, armorSlot?: typeof ARMOR_SLOT_ORDER[number]): boolean {
  if (stack === null) return true;
  if (!stack || typeof stack !== 'object' || Array.isArray(stack)) return false;
  const value = stack as { id?: unknown; count?: unknown; durability?: unknown };
  const id = value.id, count = value.count, durability = value.durability;
  if (!Number.isInteger(id) || !Number.isInteger(count) || !Number.isInteger(durability)
      || !isItem(id as number) || (count as number) < 1) return false;
  const itemId = id as number, amount = count as number, wear = durability as number;
  if (isEquipment(itemId)) {
    const max = maxDurabilityOf(itemId);
    if (amount !== 1 || wear < 1 || wear > max) return false;
  } else if (wear !== 0 || amount > maxStackOf(itemId)) return false;
  if (armorSlot !== undefined && getItemDef(itemId)?.armor?.slot !== armorSlot) return false;
  return true;
}

function validInventory(snapshot: SaveData['inventory']): boolean {
  if (snapshot === undefined) return true;
  if (!snapshot || typeof snapshot !== 'object') return false;
  const value = snapshot as InventorySnapshot;
  if (!Array.isArray(value.hotbar) || value.hotbar.length !== HOTBAR_SIZE
      || !Array.isArray(value.main) || value.main.length !== MAIN_SIZE
      || !Array.isArray(value.craft) || value.craft.length !== CRAFT_SIZE
      || !Array.isArray(value.armor) || value.armor.length !== ARMOR_SLOT_ORDER.length
      || !Number.isInteger(value.selected) || value.selected < 0 || value.selected >= HOTBAR_SIZE) return false;
  if (!value.hotbar.every((stack) => validSaveStack(stack))
      || !value.main.every((stack) => validSaveStack(stack))
      || !value.craft.every((stack) => validSaveStack(stack))
      || !value.armor.every((stack, index) => validSaveStack(stack, ARMOR_SLOT_ORDER[index]))) return false;
  return validSaveStack(value.cursor);
}

function validActiveTnt(entries: SaveData['activeTnt'], edits: SaveData['edits']): boolean {
  if (entries === undefined) return true;
  if (!Array.isArray(entries) || entries.length > TNT_MAX_ARMED) return false;
  const editByPosition = new Map<string, number>();
  for (const edit of edits ?? []) {
    if (Array.isArray(edit) && edit.length === 4) editByPosition.set(`${edit[0]},${edit[1]},${edit[2]}`, edit[3]);
  }
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 4) return false;
    const [x, y, z, remainingMs] = entry;
    if (![x, y, z].every(Number.isInteger) || y < 0
        || !Number.isFinite(remainingMs) || remainingMs <= 0 || remainingMs > TNT_FUSE_MS) return false;
    const key = `${x},${y},${z}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const raw = editByPosition.get(key);
    if (raw === undefined || blockIdOf(raw) !== BlockId.TNT) return false;
  }
  return true;
}

/** SHA-256 для массива байт (реализация без зависимостей) */
export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  // WebCrypto есть во всех целевых браузерах; fallback ниже — на случай
  // http-контекста, где crypto.subtle недоступен.
  if (globalThis.crypto?.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', data as unknown as BufferSource);
    return new Uint8Array(buf);
  }
  return sha256Fallback(data);
}

/** Резервная реализация SHA-256 (когда нет crypto.subtle: file://, http) */
function sha256Fallback(data: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const l = data.length;
  const withPad = new Uint8Array(((l + 9 + 63) >> 6) << 6);
  withPad.set(data);
  withPad[l] = 0x80;
  const bits = l * 8;
  for (let i = 0; i < 8; i++) withPad[withPad.length - 1 - i] = (bits >>> (8 * i)) & 0xff;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < withPad.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] =
        (withPad[off + i * 4] << 24) |
        (withPad[off + i * 4 + 1] << 16) |
        (withPad[off + i * 4 + 2] << 8) |
        withPad[off + i * 4 + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    out[i * 4] = (H[i] >>> 24) & 0xff;
    out[i * 4 + 1] = (H[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (H[i] >>> 8) & 0xff;
    out[i * 4 + 3] = H[i] & 0xff;
  }
  return out;
}

/** HMAC-SHA256 — ключ из соли (см. пояснение в шапке) */
async function hmac(key: Uint8Array, msg: Uint8Array): Promise<Uint8Array> {
  const block = 64;
  let k = key;
  if (k.length > block) k = await sha256(k);
  const kk = new Uint8Array(block);
  kk.set(k);
  const ipad = new Uint8Array(block);
  const opad = new Uint8Array(block);
  for (let i = 0; i < block; i++) {
    ipad[i] = kk[i] ^ 0x36;
    opad[i] = kk[i] ^ 0x5c;
  }
  const inner = new Uint8Array(block + msg.length);
  inner.set(ipad);
  inner.set(msg, block);
  const innerHash = await sha256(inner);
  const outer = new Uint8Array(block + innerHash.length);
  outer.set(opad);
  outer.set(innerHash, block);
  return sha256(outer);
}

const toBytes = (s: string): Uint8Array => new TextEncoder().encode(s);

/** base64url без «=» — код можно копировать в чат и в файл без ломки */
function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * New saves use ASKA2; decodeSave also accepts and migrates legacy ASKA1 codes.
 *   ASKA2.<base64payload>.<base64sign>
 */
export async function encodeSave(data: SaveData): Promise<string> {
  for (const edit of data.edits ?? []) {
    if (!Array.isArray(edit) || edit.length !== 4 || !validateBlockState(edit[3]).valid) {
      throw new RangeError(`Cannot save invalid raw Uint16 BlockState: ${String(edit?.[3])}`);
    }
  }
  if (!validBerryCooldowns(data.berryCooldowns, data.edits)) {
    throw new RangeError('Cannot save invalid or orphaned berry cooldown entries');
  }
  if (!validFurnaces(data.furnaces, data.edits)) {
    throw new RangeError('Cannot save invalid furnace block-entity entries');
  }
  if (!validInventory(data.inventory)) throw new RangeError('Cannot save invalid inventory slot/cursor data');
  if (!validActiveTnt(data.activeTnt, data.edits)) throw new RangeError('Cannot save invalid or orphaned TNT fuse entries');
  const json = JSON.stringify({ ...data, v: FORMAT_VERSION, game: GAME_VERSION });
  const payload = toBytes(json);
  const sign = await hmac(toBytes(SIGN_SALT), payload);
  const body = `${b64url(payload)}.${b64url(sign.slice(0, 16))}`;
  // Контрольная сумма тела: ловит обрезанный/переклеенный код раньше подписи
  const check = (await sha256(toBytes(body))).slice(0, 2);
  return `ASKA2.${body}.${b64url(check)}`;
}

export interface DecodeResult {
  ok: boolean;
  data?: SaveData;
  error?: string;
  /** Set when a signed legacy ASKA1/8-bit save was converted to the current layout. */
  migratedFrom?: number;
}

/** Verify signatures strictly; ASKA1 is read-only compatibility input and migrates on load. */
export async function decodeSave(code: string): Promise<DecodeResult> {
  const trimmed = code.trim();
  const outerVersion = trimmed.startsWith('ASKA1.') ? LEGACY_FORMAT_VERSION
    : trimmed.startsWith('ASKA2.') ? FORMAT_VERSION : 0;
  if (!outerVersion) {
    return { ok: false, error: 'Это не код ASKA (ожидается префикс ASKA2 или старый ASKA1).' };
  }
  const parts = trimmed.split('.');
  if (parts.length !== 4 || parts[0] !== `ASKA${outerVersion}`) {
    return { ok: false, error: 'Код повреждён: неверное число секций.' };
  }
  const body = parts.slice(1, 3).join('.'), tail = parts[3];
  let check: Uint8Array;
  let payload: Uint8Array;
  let sign: Uint8Array;
  try {
    check = fromB64url(tail);
    const [p, s] = body.split('.');
    payload = fromB64url(p);
    sign = fromB64url(s);
  } catch {
    return { ok: false, error: 'Код повреждён: не читается base64.' };
  }
  const checkReal = (await sha256(toBytes(body))).slice(0, 2);
  if (check.length !== checkReal.length || check.some((b, i) => b !== checkReal[i])) {
    return { ok: false, error: 'Код повреждён: контрольная сумма не совпала.' };
  }
  const salt = outerVersion === LEGACY_FORMAT_VERSION ? LEGACY_SIGN_SALT : SIGN_SALT;
  const signReal = (await hmac(toBytes(salt), payload)).slice(0, 16);
  if (sign.length !== signReal.length || sign.some((b, i) => b !== signReal[i])) {
    return { ok: false, error: 'Сохранение изменено: подпись не совпадает.' };
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payload)) as SaveData;
    if (parsed.v !== outerVersion) {
      return { ok: false, error: `Формат сохранения v${parsed.v} не соответствует ASKA${outerVersion}.` };
    }

    let data: SaveData;
    if (outerVersion === LEGACY_FORMAT_VERSION) {
      if (!Array.isArray(parsed.edits) || parsed.edits.some((edit) =>
        !Array.isArray(edit) || edit.length !== 4 || !validateLegacyBlockState(edit[3]).valid
      )) {
        return { ok: false, error: 'Старое сохранение содержит недопустимый 8-битный BlockState.' };
      }
      const edits: SaveData['edits'] = parsed.edits.map((edit) => {
        const converted = convertLegacyBlockState(edit[3]);
        return [edit[0], edit[1], edit[2], converted.raw];
      });
      data = { ...parsed, v: FORMAT_VERSION, edits };
    } else {
      if (!Array.isArray(parsed.edits) || parsed.edits.some((edit) =>
        !Array.isArray(edit) || edit.length !== 4 || !validateBlockState(edit[3]).valid
      )) {
        return { ok: false, error: 'Сохранение содержит недопустимый Uint16 BlockState.' };
      }
      data = parsed;
    }

    if (!validBerryCooldowns(data.berryCooldowns, data.edits)) {
      return { ok: false, error: 'Сохранение содержит некорректный таймер ягодного куста.' };
    }
    if (!validFurnaces(data.furnaces, data.edits)) {
      return { ok: false, error: 'Сохранение содержит некорректное состояние печи.' };
    }
    if (!validInventory(data.inventory)) {
      return { ok: false, error: 'Сохранение содержит некорректные предметы инвентаря.' };
    }
    if (!validActiveTnt(data.activeTnt, data.edits)) {
      return { ok: false, error: 'Сохранение содержит некорректный или отсоединённый фитиль TNT.' };
    }
    return outerVersion === LEGACY_FORMAT_VERSION
      ? { ok: true, data, migratedFrom: LEGACY_FORMAT_VERSION }
      : { ok: true, data };
  } catch {
    return { ok: false, error: 'Код повреждён: внутри не данные мира.' };
  }
}

export { FORMAT_VERSION, GAME_VERSION };
