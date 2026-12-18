/**
 * ХРАНИЛИЩЕ МИРОВ (Б-5).
 *
 * Два уровня:
 *  1. localStorage — быстрый список миров для меню (имя, сид, дата, код).
 *  2. .txt-файл — «переносимый» код ASKA2.…; старые подписанные ASKA1-коды
 *     тоже читаются и автоматически мигрируют при загрузке.
 *
 * Почему localStorage, а не IndexedDB: список миров маленький (килобайты),
 * читать его надо синхронно при отрисовке меню, а IndexedDB асинхронный и
 * даёт лишний код. Сами правки мира тоже укладываются: журнал правок
 * сжимается в код, 10 000 правок ≈ 60–90 КБ base64 — предел localStorage
 * около 5 МБ, то есть десятки миров.
 */

import { decodeSave, encodeSave, type SaveData } from './SaveCode';
import type { WorldEntry } from './Menu';

const KEY = 'aska.worlds.v1';

interface StoredWorld extends WorldEntry {
  data: SaveData;
}

function readAll(): StoredWorld[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as StoredWorld[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeAll(list: StoredWorld[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Переполнение: честно сообщаем наверх, а не глотаем
    throw new Error('Хранилище переполнено — удалите старые миры.');
  }
}

/** Список миров для меню (без тяжёлых данных) */
export function listWorlds(): WorldEntry[] {
  return readAll()
    .map(({ id, name, seed, savedAt, code }) => ({ id, name, seed, savedAt, code }))
    .sort((a, b) => b.savedAt - a.savedAt);
}

/** Сохранить мир: сериализует данные в код и пишет в список */
export async function persistWorld(data: SaveData, id?: string): Promise<WorldEntry> {
  const code = await encodeSave(data);
  const list = readAll();
  const worldId = id ?? `w-${data.seed}-${data.savedAt}`;
  const entry: StoredWorld = {
    id: worldId,
    name: data.name,
    seed: data.seed,
    savedAt: data.savedAt,
    code,
    data,
  };
  const idx = list.findIndex((w) => w.id === worldId);
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);
  writeAll(list);
  return { id: entry.id, name: entry.name, seed: entry.seed, savedAt: entry.savedAt, code };
}

/** Загрузить мир по id: декодирует код и проверяет подпись */
export async function loadWorld(id: string): Promise<{ ok: boolean; data?: SaveData; error?: string }> {
  const w = readAll().find((x) => x.id === id);
  if (!w) return { ok: false, error: 'Мир не найден в хранилище.' };
  return decodeSave(w.code);
}

/** Загрузить мир из произвольного кода (импорт .txt) */
export async function loadWorldFromCode(code: string): Promise<{ ok: boolean; data?: SaveData; error?: string }> {
  return decodeSave(code);
}

export function deleteWorld(id: string): void {
  writeAll(readAll().filter((w) => w.id !== id));
}

/** Есть ли сохранённый мир (для пункта «Продолжить») */
export function hasAnyWorld(): boolean {
  return readAll().length > 0;
}
