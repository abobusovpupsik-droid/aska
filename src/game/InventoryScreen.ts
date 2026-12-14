import { Inventory, MAX_STACK, type Slot, type SlotArea } from './Inventory';
import { getItemDef, isTool } from './items';
import { makeItemIcon } from './ItemIcons';
import { matchRecipe, consumeGrid, type Recipe } from './Crafting';

/**
 * ИНВЕНТАРЬ-UI ASKA (Ф5-1):
 * - постоянный хотбар снизу (9 слотов, стаки, полоска прочности инструмента);
 * - экран (E): 27 основных слотов + сетка крафта 3×3 + слот результата;
 * - drag-and-drop: ЛКМ — взять/положить стак, ПКМ — половина/по одному;
 *   отпускание над слотом = нормальный «перетащил», клик = тоже работает;
 * - результат крафта забирается кликом (ЛКМ — всё, ПКМ — по одному).
 */
export class InventoryScreen {
  readonly inventory = new Inventory();

  private hotbarRoot: HTMLElement;
  private screenRoot: HTMLElement;
  private hotbarSlots: SlotView[] = [];
  private mainSlots: SlotView[] = [];
  private craftSlots: SlotView[] = [];
  private resultSlot: SlotView | null = null;
  private heldStackEl: HTMLElement | null = null;
  private held: Slot = null;
  private isOpenFlag = false;
  private currentRecipe: Recipe | null = null;
  private dragged = false;
  /** Слот, в котором нажали мышь (для drag-and-drop) */
  private pressSlot: { area: string; index: number } | null = null;

  /** Уведомить Game о смене состояния ('open' | 'close') */
  onToggle: ((open: boolean) => void) | null = null;
  /** Звук крафта/сломанного инструмента — подключает Game */
  onCraft: ((recipe: Recipe) => void) | null = null;

  constructor(parent: HTMLElement) {
    this.hotbarRoot = document.createElement('div');
    this.hotbarRoot.id = 'hotbar';
    parent.appendChild(this.hotbarRoot);

    this.screenRoot = document.createElement('div');
    this.screenRoot.id = 'inventory-screen';
    this.screenRoot.className = 'hidden';
    this.screenRoot.innerHTML = `
      <div class="inv-panel">
        <div class="inv-title">Инвентарь и крафт</div>
        <div class="inv-hint">ЛКМ — взять/положить · ПКМ — половина / 1 шт · E или Esc — закрыть</div>
        <div class="inv-body">
          <div class="inv-left">
            <div class="inv-grid inv-grid-main" id="inv-main"></div>
            <div class="inv-grid-label">Хотбар</div>
            <div class="inv-grid inv-grid-hotbar" id="inv-hotbar"></div>
          </div>
          <div class="inv-craft">
            <div class="inv-grid-label">Крафт 3×3</div>
            <div class="inv-grid inv-grid-craft" id="inv-craft"></div>
            <div class="inv-arrow">→</div>
            <div class="inv-grid inv-grid-result" id="inv-result"></div>
            <div class="inv-recipe" id="inv-recipe">—</div>
          </div>
        </div>
      </div>`;
    parent.appendChild(this.screenRoot);

    const mainGrid = this.screenRoot.querySelector('#inv-main')!;
    const hotbarGrid = this.screenRoot.querySelector('#inv-hotbar')!;
    const craftGrid = this.screenRoot.querySelector('#inv-craft')!;
    const resultGrid = this.screenRoot.querySelector('#inv-result')!;

    for (let i = 0; i < 27; i++) {
      const view = new SlotView('main', i, (area, idx, mode) => this.handleSlotClick(area, idx, mode));
      this.mainSlots.push(view);
      mainGrid.appendChild(view.element);
    }
    for (let i = 0; i < 9; i++) {
      const view = new SlotView('hotbar', i, (area, idx, mode) => this.handleSlotClick(area, idx, mode));
      this.mainSlots.push(view); // экранный хотбар (те же слоты)
      hotbarGrid.appendChild(view.element);
      const hotbarView = new SlotView('hotbar', i, (area, idx, mode) => this.handleSlotClick(area, idx, mode), true);
      this.hotbarSlots.push(hotbarView);
      this.hotbarRoot.appendChild(hotbarView.element);
    }
    for (let i = 0; i < 9; i++) {
      const view = new SlotView('craft' as SlotArea, i, (_a, idx, mode) => this.handleCraftSlot(idx, mode));
      this.craftSlots.push(view);
      craftGrid.appendChild(view.element);
    }
    this.resultSlot = new SlotView('result' as SlotArea, 0, (_a, _i, mode, shift) =>
      this.handleResultClick(mode, shift),
    );
    this.resultSlot.element.classList.add('result-slot');
    resultGrid.appendChild(this.resultSlot.element);

    // Выбор слота 1–9 + колесо (когда инвентарь закрыт)
    window.addEventListener('keydown', (e) => {
      const n = Number(e.key);
      if (n >= 1 && n <= 9 && !this.isOpenFlag) this.setSelected(n - 1);
    });
    window.addEventListener('wheel', (e) => {
      if (document.pointerLockElement == null || this.isOpenFlag) return;
      const dir = e.deltaY > 0 ? 1 : -1;
      this.setSelected((this.inventory.selected + dir + 9) % 9);
    }, { passive: true });

    // Мышь: «рука» следует за курсором; drag реализован на mousedown/mouseup слотов
    window.addEventListener('mousemove', (e) => this.moveHeldStack(e));
    this.screenRoot.addEventListener('mousedown', (e) => {
      if (e.target === this.screenRoot) {
        e.preventDefault();
        this.dragged = true;
        this.returnHeldToInventory();
      }
    });
    // НАСТОЯЩИЙ drag-and-drop: взяли стак нажатием в одном слоте и отпустили
    // кнопку над другим — это и есть «перетащил». Клик (нажал-отпустил в том же
    // слоте) обрабатывается на mousedown, поэтому здесь его не дублируем.
    this.screenRoot.addEventListener('mouseup', (e) => {
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-slot-area]') as HTMLElement | null;
      if (!target) {
        this.pressSlot = null;
        return;
      }
      const area = target.dataset.slotArea as SlotArea | 'craft' | 'result';
      const index = Number(target.dataset.slotIndex);
      const press = this.pressSlot;
      this.pressSlot = null;
      if (!press || (press.area === area && press.index === index)) return; // обычный клик
      if (area === 'result') {
        this.handleResultClick('lmb', e.shiftKey);
      } else if (area === 'craft') {
        this.handleCraftSlot(index, 'lmb');
      } else {
        this.handleSlotClick(area, index, 'lmb');
      }
    });
    window.addEventListener('mouseup', () => {
      this.dragged = false;
      // отпустили вне панели — сбрасываем «нажатую клетку»
      setTimeout(() => {
        this.pressSlot = null;
      }, 0);
    });

    this.renderAll();
  }

  get isOpen(): boolean {
    return this.isOpenFlag;
  }

  get isDragging(): boolean {
    return this.dragged;
  }

  /** Что в руке (для отладки/скриншотов) */
  get heldStack(): Slot {
    return this.held;
  }

  /** Источник для постановки блока: только блоки, не инструменты */
  get selectedBlockId(): number | null {
    const s = this.inventory.getSelected();
    if (!s) return null;
    const def = getItemDef(s.id);
    return def?.blockId ?? null;
  }

  get hasSelectedBlock(): boolean {
    return this.selectedBlockId !== null && this.inventory.hasSelected();
  }

  /** Расход одного блока выбранного стака (ПКМ-постановка) */
  consumeSelected(count = 1): boolean {
    const ok = this.inventory.consumeFromSelected(count);
    if (ok) this.renderAll();
    return ok;
  }

  setSelected(index: number): void {
    this.inventory.setSelected(index);
    this.renderHotbar();
  }

  addItem(id: number, count = 1, durability?: number): number {
    const leftover = this.inventory.addItem(id, count, durability);
    this.renderAll();
    return leftover;
  }

  /** Износ инструмента в руке. true — инструмент сломался */
  damageSelectedTool(): boolean {
    const broke = this.inventory.damageSelectedTool(1);
    this.renderHotbar();
    return broke;
  }

  toggle(): void {
    if (this.isOpenFlag) this.close();
    else this.open();
  }

  open(): void {
    this.isOpenFlag = true;
    this.screenRoot.classList.remove('hidden');
    this.onToggle?.(true);
    this.renderAll();
  }

  close(): void {
    this.isOpenFlag = false;
    this.returnHeldToInventory();
    this.screenRoot.classList.add('hidden');
    this.onToggle?.(false);
    this.renderAll();
  }

  private returnHeldToInventory(): void {
    if (!this.held) return;
    const leftover = this.inventory.returnToInventory(this.held);
    this.held =
      leftover > 0 && this.held
        ? { id: this.held.id, count: leftover, durability: this.held.durability }
        : null;
    if (this.held) this.updateHeldStackEl();
    else this.clearHeldStackEl();
    this.renderAll();
  }

  private handleSlotClick(area: SlotArea, index: number, mode: 'lmb' | 'rmb'): void {
    this.dragged = true;
    this.pressSlot = { area, index };
    this.held = this.inventory.slotClick(area, index, this.held, mode);
    this.updateHeldStackEl();
    this.renderAll();
  }

  /**
   * Клетка сетки крафта (drag-and-drop, но семантика клика та же):
   * взял → положил. При «положил» старая сетка результата пересчитывается.
   */
  private handleCraftSlot(index: number, mode: 'lmb' | 'rmb'): void {
    this.dragged = true;
    this.pressSlot = { area: 'craft', index };
    const slot = this.inventory.craft[index];
    if (!this.held) {
      if (!slot) return;
      if (isTool(slot.id)) {
        this.inventory.craft[index] = null;
        this.held = slot;
      } else {
        const take = mode === 'rmb' ? Math.ceil(slot.count / 2) : slot.count;
        this.held = { id: slot.id, count: take, durability: 0 };
        slot.count -= take;
        if (slot.count <= 0) this.inventory.craft[index] = null;
      }
    } else if (!slot) {
      const put = mode === 'rmb' || isTool(this.held.id) ? 1 : this.held.count;
      this.inventory.craft[index] = { id: this.held.id, count: Math.min(put, this.held.count), durability: this.held.durability };
      this.held = this.held.count > put ? { ...this.held, count: this.held.count - put } : null;
    } else if (slot.id === this.held.id && !isTool(slot.id)) {
      // докупить по одному/всё
      const max = 64;
      const add = Math.min(max - slot.count, mode === 'rmb' ? 1 : this.held.count);
      slot.count += add;
      this.held = this.held.count > add ? { ...this.held, count: this.held.count - add } : null;
    } else {
      // обмен
      this.inventory.craft[index] = this.held;
      this.held = slot;
    }
    this.updateHeldStackEl();
    this.refreshRecipe();
    this.renderAll();
  }

  /** Клик по слоту результата: забрать результат (сколько влезет) */
  private handleResultClick(mode: 'lmb' | 'rmb', all = false): void {
    this.dragged = true;
    const recipe = this.currentRecipe;
    if (!recipe) return;
    const grid = this.inventory.craft;
    // Канон: обычный клик — один крафт, Shift+клик — «сколько влезет» (до 64 раз)
    let times = 1;
    if (all) {
      times = 64;
      for (const s of grid) if (s) times = Math.min(times, s.count);
      times = Math.max(1, Math.floor(times));
    }
    let made = 0;
    for (let t = 0; t < times; t++) {
      const add = this.inventory.addItem(recipe.out.id, recipe.out.count);
      if (add === recipe.out.count) break; // не влезло вообще — выходим
      made += recipe.out.count - add;
      this.inventory.craft.length = 9;
      const consumed = consumeGrid(grid, 1);
      for (let i = 0; i < 9; i++) grid[i] = consumed[i];
      if (!matchRecipe(grid)) break;
    }
    if (made > 0) this.onCraft?.(recipe);
    this.refreshRecipe();
    this.updateHeldStackEl();
    this.renderAll();
  }

  /** Пересчитать «текущий рецепт» и обновить слот результата */
  refreshRecipe(): void {
    this.currentRecipe = matchRecipe(this.inventory.craft);
    this.resultSlot?.renderRecipe(this.currentRecipe?.out ?? null);
    const label = this.screenRoot.querySelector('#inv-recipe');
    if (label) {
      const def = this.currentRecipe ? getItemDef(this.currentRecipe.out.id) : null;
      label.textContent = def
        ? `${def.ruName}${this.currentRecipe!.out.count > 1 ? ` ×${this.currentRecipe!.out.count}` : ''}`
        : '—';
    }
  }

  private ensureHeldStackEl(): HTMLElement {
    if (!this.heldStackEl) {
      const el = document.createElement('div');
      el.id = 'inv-held-stack';
      this.screenRoot.appendChild(el);
      this.heldStackEl = el;
    }
    return this.heldStackEl;
  }

  private clearHeldStackEl(): void {
    this.heldStackEl?.remove();
    this.heldStackEl = null;
  }

  private updateHeldStackEl(): void {
    if (!this.held) {
      this.clearHeldStackEl();
      return;
    }
    const el = this.ensureHeldStackEl();
    el.innerHTML = '';
    el.appendChild(makeItemIcon(this.held.id, 40));
    if (this.held.count > 1) {
      const badge = document.createElement('span');
      badge.className = 'stack-count';
      badge.textContent = String(this.held.count);
      el.appendChild(badge);
    }
  }

  private moveHeldStack(e: MouseEvent): void {
    if (!this.heldStackEl) return;
    this.heldStackEl.style.left = `${e.clientX}px`;
    this.heldStackEl.style.top = `${e.clientY}px`;
  }

  /** Полный ререндер иконок/счётчиков (36 + 9 + 1 слотов — мгновенно) */
  renderAll(): void {
    for (const view of this.mainSlots) view.render(this.inventory);
    this.renderHotbar();
    for (const view of this.craftSlots) view.render(this.inventory);
    this.resultSlot?.renderRecipe(this.currentRecipe?.out ?? null);
  }

  private renderHotbar(): void {
    for (const view of this.hotbarSlots) view.render(this.inventory);
    this.hotbarSlots.forEach((view, i) => view.setActive(i === this.inventory.selected));
  }

  dispose(): void {
    this.hotbarRoot.remove();
    this.screenRoot.remove();
  }
}

class SlotView {
  readonly element: HTMLElement;
  private iconHost: HTMLElement;
  private countEl: HTMLElement;
  private durTrack: HTMLElement;
  private durFill: HTMLElement;

  constructor(
    private area: SlotArea | 'craft' | 'result',
    private index: number,
    private onClick: (area: SlotArea, index: number, mode: 'lmb' | 'rmb', shift: boolean) => void,
    private isHotbar = false,
  ) {
    const el = document.createElement('div');
    el.className = this.isHotbar ? 'hotbar-slot' : 'inv-slot';

    const num = document.createElement('span');
    num.className = this.isHotbar ? 'hotbar-num' : 'inv-slot-num';
    num.textContent = String(index + 1);
    if (this.isHotbar) el.appendChild(num);

    this.iconHost = document.createElement('div');
    this.iconHost.className = 'slot-icon-host';
    el.appendChild(this.iconHost);

    this.countEl = document.createElement('span');
    this.countEl.className = 'stack-count';
    el.appendChild(this.countEl);

    // Полоска прочности инструмента (видна только когда durability < max)
    this.durTrack = document.createElement('div');
    this.durTrack.className = 'dur-track';
    this.durFill = document.createElement('div');
    this.durFill.className = 'dur-fill';
    this.durTrack.appendChild(this.durFill);
    el.appendChild(this.durTrack);

    el.dataset.slotArea = String(this.area);
    el.dataset.slotIndex = String(this.index);

    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onClick(this.area as SlotArea, this.index, e.button === 2 ? 'rmb' : 'lmb', e.shiftKey);
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    this.element = el;
  }

  setActive(active: boolean): void {
    this.element.classList.toggle('active', active);
  }

  /** Слот результата крафта: показываем «превью» без реального стака */
  renderRecipe(out: { id: number; count: number } | null): void {
    this.iconHost.innerHTML = '';
    this.countEl.textContent = '';
    this.durTrack.classList.add('hidden');
    if (!out) {
      this.element.classList.remove('has-result');
      return;
    }
    this.element.classList.add('has-result');
    this.iconHost.appendChild(makeItemIcon(out.id, 40));
    if (out.count > 1) this.countEl.textContent = String(out.count);
    this.element.title = getItemDef(out.id)?.ruName ?? '';
  }

  render(inventory: Inventory): void {
    const stack: Slot | null =
      this.area === 'craft'
        ? inventory.craft[this.index]
        : inventory.getSlot(this.area as SlotArea, this.index);
    this.iconHost.innerHTML = '';
    this.countEl.textContent = '';
    this.durTrack.classList.add('hidden');
    if (stack) {
      this.iconHost.appendChild(makeItemIcon(stack.id, this.isHotbar ? 40 : 40));
      if (stack.count > 1) this.countEl.textContent = String(stack.count);
      const def = getItemDef(stack.id);
      this.element.title = `${def?.ruName ?? '?'} ×${stack.count}`;
      if (def?.tool && stack.durability < def.tool.maxDurability) {
        const f = Math.max(0, stack.durability / def.tool.maxDurability);
        this.durTrack.classList.remove('hidden');
        this.durFill.style.width = `${(f * 100).toFixed(1)}%`;
        // зелёный → жёлтый → красный
        const hue = 120 * f;
        this.durFill.style.background = `hsl(${hue.toFixed(0)}, 85%, 46%)`;
      }
    } else {
      this.element.title = '';
    }
  }
}

export { MAX_STACK };
