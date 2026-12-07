/**
 * Инвентарь ASKA (Подшаг Б-1) — чистая модель без DOM.
 * 9 слотов хотбара + 27 слотов основного инвентаря (3×9).
 * Стак = 64. Подбор — сначала существующие стаки (хотбар → основной),
 * затем пустые слоты (хотбар → основной). Ничего не дублируется:
 * addItem всегда учитывает реальные остатки.
 */
export interface ItemStack {
  id: number;
  count: number;
}

export type Slot = ItemStack | null;
export type SlotArea = 'hotbar' | 'main';

export const HOTBAR_SIZE = 9;
export const MAIN_SIZE = 27;
export const MAX_STACK = 64;

/** Клонирование стака (модель владеет объектами, UI их не мутирует) */
export function cloneStack(s: Slot): Slot {
  return s ? { id: s.id, count: s.count } : null;
}

export class Inventory {
  readonly hotbar: Slot[] = new Array(HOTBAR_SIZE).fill(null);
  readonly main: Slot[] = new Array(MAIN_SIZE).fill(null);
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

  /** Сколько всего предметов с таким id */
  totalCount(id: number): number {
    let n = 0;
    for (const s of this.hotbar) if (s?.id === id) n += s.count;
    for (const s of this.main) if (s?.id === id) n += s.count;
    return n;
  }

  /**
   * Добавить предмет. Возвращает остаток, который не влез (0 = всё влезло).
   * Порядок: существующие стаки (хотбар → основной), потом пустые слоты (хотбар → основной).
   */
  addItem(id: number, count: number): number {
    let rest = count;
    const areas: Slot[][] = [this.hotbar, this.main];

    // Проход 1: дополняем существующие стаки
    for (const area of areas) {
      for (const s of area) {
        if (rest <= 0) return 0;
        if (s && s.id === id && s.count < MAX_STACK) {
          const add = Math.min(MAX_STACK - s.count, rest);
          s.count += add;
          rest -= add;
        }
      }
    }
    // Проход 2: пустые слоты
    for (const area of areas) {
      for (let i = 0; i < area.length && rest > 0; i++) {
        if (area[i] === null) {
          const add = Math.min(MAX_STACK, rest);
          area[i] = { id, count: add };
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

  /** Есть ли хотя бы один предмет выбранного слота (для «можно поставить») */
  hasSelected(): boolean {
    return (this.hotbar[this.selected]?.count ?? 0) > 0;
  }

  /**
   * Щелчок по слоту в режиме «взять/положить».
   * Курсор (то, что «в руке» у UI) передаётся по ссылке: { stack } — либо null-слот.
   * mode 'lmb' — стак целиком; 'rmb' — половина/по одному.
   * Возвращает обновлённый курсорный стак (или null).
   */
  slotClick(area: SlotArea, index: number, cursor: Slot, mode: 'lmb' | 'rmb'): Slot {
    const slot = this.getSlot(area, index);

    if (mode === 'lmb') {
      // Пустая рука → берём весь стак / меняем местами
      if (!cursor) {
        if (!slot) return null;
        this.setSlot(area, index, null);
        return slot;
      }
      // Рука + пустой слот → кладём всё
      if (!slot) {
        this.setSlot(area, index, cursor);
        return null;
      }
      // Рука + тот же тип → дополняем
      if (slot.id === cursor.id) {
        const add = Math.min(MAX_STACK - slot.count, cursor.count);
        slot.count += add;
        const left = cursor.count - add;
        return left > 0 ? { id: cursor.id, count: left } : null;
      }
      // Иначе — обмен
      this.setSlot(area, index, cursor);
      return slot;
    }

    // --- RMB ---
    if (!cursor) {
      // Пустая рука → берём половину (округление вверх)
      if (!slot) return null;
      const half = Math.ceil(slot.count / 2);
      slot.count -= half;
      if (slot.count <= 0) this.setSlot(area, index, null);
      return { id: slot.id, count: half };
    }
    // Рука + пустой слот / тот же тип → кладём по одному
    if (!slot) {
      this.setSlot(area, index, { id: cursor.id, count: 1 });
      return cursor.count > 1 ? { id: cursor.id, count: cursor.count - 1 } : null;
    }
    if (slot.id === cursor.id && slot.count < MAX_STACK) {
      slot.count += 1;
      return cursor.count > 1 ? { id: cursor.id, count: cursor.count - 1 } : null;
    }
    return cursor; // разные типы — ничего не делаем
  }

  /** Вернуть курсорный стак в инвентарь (клик мимо сетки). */
  returnToInventory(cursor: Slot): number {
    if (!cursor) return 0;
    return this.addItem(cursor.id, cursor.count);
  }
}
