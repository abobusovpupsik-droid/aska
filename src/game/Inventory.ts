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
import { getItemDef, isEquipment, isTool, maxDurabilityOf, maxStackOf, type ArmorSlot } from './items';

export interface ItemStack {
  id: number;
  count: number;
  /** Только для инструментов: остаток прочности. 0 — у обычных предметов */
  durability: number;
}

export type Slot = ItemStack | null;
export type SlotArea = 'hotbar' | 'main' | 'armor';
export interface InventorySnapshot {
  hotbar: Slot[];
  main: Slot[];
  craft: Slot[];
  armor: Slot[];
  selected: number;
  cursor: Slot;
}
export const ARMOR_SLOT_ORDER: readonly ArmorSlot[] = ['head', 'chest', 'legs', 'feet'];

export const HOTBAR_SIZE = 9;
export const MAIN_SIZE = 27;
export const CRAFT_SIZE = 9;
export const MAX_STACK = 64;

export function makeStack(id: number, count = 1): ItemStack {
  const def = getItemDef(id);
  const equipment = isEquipment(id);
  return {
    id,
    count: equipment ? 1 : count,
    durability: equipment ? maxDurabilityOf(id) : 0,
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
  const equipment = isEquipment(s.id);
  if (equipment) {
    const maxDurability = maxDurabilityOf(s.id);
    if (s.count !== 1) return `${where}: экипировка с count=${s.count}`;
    if (!Number.isInteger(s.durability)) return `${where}: прочность не целая: ${s.durability}`;
    if (s.durability < 1) return `${where}: экипировка с прочностью ${s.durability} (должна исчезнуть)`;
    if (s.durability > maxDurability) return `${where}: прочность ${s.durability} > max ${maxDurability}`;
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
  readonly armor: Slot[] = new Array(ARMOR_SLOT_ORDER.length).fill(null);
  selected = 0;

  snapshot(cursor: Slot = null): InventorySnapshot {
    const copy = (slots: readonly Slot[]): Slot[] => slots.map(cloneStack);
    return {
      hotbar: copy(this.hotbar), main: copy(this.main), craft: copy(this.craft), armor: copy(this.armor),
      selected: this.selected, cursor: cloneStack(cursor),
    };
  }

  restore(snapshot?: InventorySnapshot): Slot {
    const restoreArea = (target: Slot[], source: readonly Slot[] | undefined): void => {
      target.fill(null);
      if (!Array.isArray(source)) return;
      for (let i = 0; i < Math.min(target.length, source.length); i++) target[i] = cloneStack(source[i]);
    };
    restoreArea(this.hotbar, snapshot?.hotbar);
    restoreArea(this.main, snapshot?.main);
    restoreArea(this.craft, snapshot?.craft);
    restoreArea(this.armor, snapshot?.armor);
    this.setSelected(snapshot && Number.isInteger(snapshot.selected) ? snapshot.selected : 0);
    return cloneStack(snapshot?.cursor ?? null);
  }

  getSlot(area: SlotArea, index: number): Slot {
    const slots = area === 'hotbar' ? this.hotbar : area === 'armor' ? this.armor : this.main;
    return slots[index] ?? null;
  }

  setSlot(area: SlotArea, index: number, stack: Slot): void {
    const slots = area === 'hotbar' ? this.hotbar : area === 'armor' ? this.armor : this.main;
    slots[index] = stack;
  }

  getArmorDefense(): number {
    return this.armor.reduce((sum, stack) => sum + (stack ? getItemDef(stack.id)?.armor?.defense ?? 0 : 0), 0);
  }

  /** Wear all currently equipped pieces once after a positive hit; broken pieces vanish. */
  damageArmor(amount = 1): number {
    let broken = 0;
    for (let i = 0; i < this.armor.length; i++) {
      const stack = this.armor[i];
      if (!stack) continue;
      stack.durability -= amount;
      if (stack.durability <= 0) { this.armor[i] = null; broken++; }
    }
    return broken;
  }

  countOwned(id: number): number {
    let n = 0;
    for (const slots of [this.hotbar, this.main]) for (const stack of slots) if (stack?.id === id) n += stack.count;
    return n;
  }

  consumeItem(id: number, count = 1): boolean {
    if (this.countOwned(id) < count) return false;
    let remaining = count;
    for (const slots of [this.hotbar, this.main]) for (let i = 0; i < slots.length && remaining > 0; i++) {
      const stack = slots[i];
      if (!stack || stack.id !== id) continue;
      const take = Math.min(stack.count, remaining);
      stack.count -= take; remaining -= take;
      if (stack.count <= 0) slots[i] = null;
    }
    return remaining === 0;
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
    for (const arr of [this.hotbar, this.main, this.craft, this.armor]) {
      for (const s of arr) if (s?.id === id) n += s.count;
    }
    return n;
  }

  /** Atomically check whether the whole result stack can fit without mutation. */
  canFitItem(id: number, count: number): boolean {
    if (!Number.isInteger(count) || count < 0 || !getItemDef(id)) return false;
    if (count === 0) return true;
    const areas: Slot[][] = [this.hotbar, this.main];
    if (isEquipment(id)) {
      return areas.reduce((n, area) => n + area.filter((slot) => slot === null).length, 0) >= count;
    }
    const max = maxStackOf(id);
    let capacity = 0;
    for (const area of areas) for (const slot of area) {
      if (slot === null) capacity += max;
      else if (slot.id === id) capacity += Math.max(0, max - slot.count);
      if (capacity >= count) return true;
    }
    return false;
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

    // Любая экипировка (tool/weapon/armor) — поштучно, durability сохраняется.
    if (isEquipment(id)) {
      const dur = durability ?? maxDurabilityOf(id);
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
  damageSelectedEquipment(amount = 1): boolean {
    const s = this.hotbar[this.selected];
    if (!s || !isEquipment(s.id)) return false;
    s.durability -= amount;
    if (s.durability <= 0) {
      this.hotbar[this.selected] = null;
      return true;
    }
    return false;
  }

  damageSelectedTool(amount = 1): boolean {
    if (!isTool(this.hotbar[this.selected]?.id ?? -1)) return false;
    return this.damageSelectedEquipment(amount);
  }

  /**
   * Щелчок по слоту в режиме «взять/положить».
   * Перегрузки для клетки крафта нет — сетка крафта обрабатывается отдельно (Crafting.ts).
   * mode 'lmb' — стак целиком; 'rmb' — половина/по одному.
   */
  slotClick(area: SlotArea, index: number, cursor: Slot, mode: 'lmb' | 'rmb'): Slot {
    const slot = this.getSlot(area, index);
    if (area === 'armor') {
      const expected = ARMOR_SLOT_ORDER[index];
      const incoming = cursor ? getItemDef(cursor.id)?.armor : undefined;
      if (!cursor) {
        if (!slot) return null;
        this.setSlot(area, index, null);
        return slot;
      }
      if (!incoming || incoming.slot !== expected) return cursor;
      if (!slot) { this.setSlot(area, index, cursor); return null; }
      const current = getItemDef(slot.id)?.armor;
      if (current?.slot === expected) { this.setSlot(area, index, cursor); return slot; }
      return cursor;
    }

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
      if (slot.id === cursor.id && !isEquipment(slot.id)) {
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
      if (isEquipment(slot.id)) {
        this.setSlot(area, index, null);
        return slot;
      }
      const half = Math.ceil(slot.count / 2);
      slot.count -= half;
      if (slot.count <= 0) this.setSlot(area, index, null);
      return { ...slot, count: half };
    }
    if (isEquipment(cursor.id)) {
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
