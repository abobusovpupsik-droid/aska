/**
 * ИНВЕНТАРЬ ASKA (Ф5-1): чистая модель без DOM.
 *
 * 9 слотов хотбара + 27 основного + сетка крафта 3×3 и слот результата.
 *
 * ИНВАРИАНТЫ ItemStack (проверяются normalize/assertInvariants, тест — scripts/inv-test.ts):
 *   1) count ≥ 1 (пустой слот — это null, а не {count: 0});
 *   2) инструмент ⇒ count === 1 и 1 ≤ durability ≤ maxDurability;
 *   3) не-инструмент ⇒ durability === 0;
 *   4) count ≤ maxStack (инструменты maxStack = 1).
 */
import { getItemDef, isTool, maxStackOf } from './items';

export interface ItemStack {
  id: number;
  count: number;
  /** Только для инструментов: остаток прочности. 0 — у обычных предметов */
  durability: number;
}

export type Slot = ItemStack | null;
export type SlotArea = 'hotbar' | 'main';

export const HOTBAR_SIZE = 9;
export const MAIN_SIZE = 27;
export const CRAFT_SIZE = 9;
export const MAX_STACK = 64;

export function makeStack(id: number, count = 1): ItemStack {
  const def = getItemDef(id);
  const tool = def?.tool;
  return {
    id,
    count: tool ? 1 : count,
    durability: tool ? tool.maxDurability : 0,
  };
}

/** Клон стака (модель владеет объектами, UI их не мутирует) */
export function cloneStack(s: Slot): Slot {
  return s ? { id: s.id, count: s.count, durability: s.durability } : null;
}

/** Полная проверка инвариантов стака. Возвращает описание нарушения или null. */
export function checkStack(s: ItemStack | null, where = 'stack'): string | null {
  if (s === null) return null;
  if (!Number.isInteger(s.id) || s.id <= 0) return `${where}: id=${s.id} не целое > 0`;
  if (getItemDef(s.id) === undefined) return `${where}: неизвестный id=${s.id}`;
  if (!Number.isInteger(s.count) || s.count < 1) return `${where}: count=${s.count} < 1`;
  const tool = getItemDef(s.id)!.tool;
  if (tool) {
    if (s.count !== 1) return `${where}: инструмент с count=${s.count}`;
    if (!Number.isInteger(s.durability)) return `${where}: прочность не целая: ${s.durability}`;
    if (s.durability < 1) return `${where}: инструмент с прочностью ${s.durability} (должен быть удалён)`;
    if (s.durability > tool.maxDurability) return `${where}: прочность ${s.durability} > max ${tool.maxDurability}`;
  } else {
    if (s.durability !== 0) return `${where}: у не-инструмента durability=${s.durability}`;
    if (s.count > maxStackOf(s.id)) return `${where}: count=${s.count} > maxStack=${maxStackOf(s.id)}`;
  }
  return null;
}

export class Inventory {
  readonly hotbar: Slot[] = new Array(HOTBAR_SIZE).fill(null);
  readonly main: Slot[] = new Array(MAIN_SIZE).fill(null);
  /** Сетка крафта 3×3 (9 слотов) */
  readonly craft: Slot[] = new Array(CRAFT_SIZE).fill(null);
  selected = 0;

  getSlot(area: SlotArea, index: number): Slot {
    return (area === 'hotbar' ? this.hotbar : this.main)[index] ?? null;
  }

  setSlot(area: SlotArea, index: number, stack: Slot): void {
    (area === 'hotbar' ? this.hotbar : this.main)[index] = stack;
  }

  getSelected(): Slot {
    return this.hotbar[this.selected] ?? null;
  }

  setSelected(index: number): void {
    this.selected = Math.max(0, Math.min(HOTBAR_SIZE - 1, index));
  }

  /** Сколько всего предметов с таким id (во всех слотах, включая сетку крафта) */
  totalCount(id: number): number {
    let n = 0;
    for (const arr of [this.hotbar, this.main, this.craft]) {
      for (const s of arr) if (s?.id === id) n += s.count;
    }
    return n;
  }

  /**
   * Добавить предмет. Возвращает остаток, который не влез (0 = всё влезло).
   * Порядок: существующие стаки (хотбар → основной), потом пустые слоты.
   * Инструменты не стакаются: каждый занимает свой слот целиком.
   */
  addItem(id: number, count: number, durability?: number): number {
    const def = getItemDef(id);
    if (!def) return count;
    const max = maxStackOf(id);
    let rest = count;
    const areas: Slot[][] = [this.hotbar, this.main];

    // Инструмент — только в пустой слот и поштучно
    if (def.tool) {
      const dur = durability ?? def.tool.maxDurability;
      for (const area of areas) {
        for (let i = 0; i < area.length && rest > 0; i++) {
          if (area[i] === null) {
            area[i] = { id, count: 1, durability: Math.max(1, dur) };
            rest--;
          }
        }
      }
      return rest;
    }

    // Проход 1: дополняем существующие стаки
    for (const area of areas) {
      for (const s of area) {
        if (rest <= 0) return 0;
        if (s && s.id === id && s.count < max) {
          const add = Math.min(max - s.count, rest);
          s.count += add;
          rest -= add;
        }
      }
    }
    // Проход 2: пустые слоты
    for (const area of areas) {
      for (let i = 0; i < area.length && rest > 0; i++) {
        if (area[i] === null) {
          const add = Math.min(max, rest);
          area[i] = { id, count: add, durability: 0 };
          rest -= add;
        }
      }
    }
    return rest;
  }

  /** Списать `count` предметов с выбранного слота хотбара. true — если хватило. */
  consumeFromSelected(count = 1): boolean {
    const s = this.hotbar[this.selected];
    if (!s || s.count < count) return false;
    s.count -= count;
    if (s.count <= 0) this.hotbar[this.selected] = null;
    return true;
  }

  hasSelected(): boolean {
    return (this.hotbar[this.selected]?.count ?? 0) > 0;
  }

  /**
   * ИЗНОС ИНСТРУМЕНТА в руке: −1 прочности за сломанный блок.
   * Возвращает true, если инструмент сломался прямо сейчас (слот уже очищен).
   */
  damageSelectedTool(amount = 1): boolean {
    const s = this.hotbar[this.selected];
    if (!s || !isTool(s.id)) return false;
    s.durability -= amount;
    if (s.durability <= 0) {
      this.hotbar[this.selected] = null;
      return true;
    }
    return false;
  }

  /**
   * Щелчок по слоту в режиме «взять/положить».
   * Перегрузки для клетки крафта нет — сетка крафта обрабатывается отдельно (Crafting.ts).
   * mode 'lmb' — стак целиком; 'rmb' — половина/по одному.
   */
  slotClick(area: SlotArea, index: number, cursor: Slot, mode: 'lmb' | 'rmb'): Slot {
    const slot = this.getSlot(area, index);

    if (mode === 'lmb') {
      if (!cursor) {
        if (!slot) return null;
        this.setSlot(area, index, null);
        return slot;
      }
      if (!slot) {
        this.setSlot(area, index, cursor);
        return null;
      }
      if (slot.id === cursor.id && !isTool(slot.id)) {
        const max = maxStackOf(slot.id);
        const add = Math.min(max - slot.count, cursor.count);
        slot.count += add;
        const left = cursor.count - add;
        return left > 0 ? { ...cursor, count: left } : null;
      }
      this.setSlot(area, index, cursor);
      return slot;
    }

    // --- RMB ---
    if (!cursor) {
      if (!slot) return null;
      if (isTool(slot.id)) {
        this.setSlot(area, index, null);
        return slot;
      }
      const half = Math.ceil(slot.count / 2);
      slot.count -= half;
      if (slot.count <= 0) this.setSlot(area, index, null);
      return { ...slot, count: half };
    }
    if (isTool(cursor.id)) {
      if (!slot) {
        this.setSlot(area, index, cursor);
        return null;
      }
      this.setSlot(area, index, cursor);
      return slot;
    }
    if (!slot) {
      this.setSlot(area, index, { ...cursor, count: 1 });
      return cursor.count > 1 ? { ...cursor, count: cursor.count - 1 } : null;
    }
    if (slot.id === cursor.id && slot.count < maxStackOf(slot.id)) {
      slot.count += 1;
      return cursor.count > 1 ? { ...cursor, count: cursor.count - 1 } : null;
    }
    return cursor;
  }

  /** Вернуть курсорный стак в инвентарь (клик мимо сетки). */
  returnToInventory(cursor: Slot): number {
    if (!cursor) return 0;
    return this.addItem(cursor.id, cursor.count, cursor.durability);
  }

  /** Проверка всех инвариантов по всем слотам. Пустой массив = всё в порядке. */
  validate(): string[] {
    const errs: string[] = [];
    const check = (s: Slot, where: string) => {
      const e = checkStack(s, where);
      if (e) errs.push(e);
    };
    this.hotbar.forEach((s, i) => check(s, `hotbar[${i}]`));
    this.main.forEach((s, i) => check(s, `main[${i}]`));
    this.craft.forEach((s, i) => check(s, `craft[${i}]`));
    return errs;
  }
}
