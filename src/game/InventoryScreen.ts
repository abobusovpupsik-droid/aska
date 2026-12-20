import { Inventory, MAX_STACK, ARMOR_SLOT_ORDER, type InventorySnapshot, type Slot, type SlotArea } from './Inventory';
import { getItemDef, isEquipment, maxDurabilityOf } from './items';
import { makeItemIcon } from './ItemIcons';
import { matchRecipe, countCraftable, craftIntoInventory, returnGridItems, type CraftGrid, type Recipe } from './Crafting';
import { burnSeconds, type FurnaceState } from './Furnace';
import { findSmeltRecipe } from './Crafting';
import {
  categoryEntries,
  groupRecipeBookEntries,
  ingredientAvailability,
  isRecipeIngredientMatch,
  recipeCategory,
  recipeCategoryLabel,
  recipeIngredients,
  recipeLocationAvailable,
  recipeSearchMatches,
  recipeStationLabel,
  type RecipeBookEntry,
  type RecipeCategory,
  type RecipeBookStation,
} from './RecipeBook';

/**
 * ИНВЕНТАРЬ-UI ASKA (Ф5-1):
 * - постоянный хотбар снизу (9 слотов, стаки, полоска прочности инструмента);
 * - экран (E): 27 основных слотов + сетка крафта 3×3 + слот результата;
 * - drag-and-drop: ЛКМ — взять/положить стак, ПКМ — половина/по одному;
 *   отпускание над слотом = нормальный «перетащил», клик = тоже работает;
 * - результат крафта забирается кликом (ЛКМ — всё, ПКМ — по одному).
 */
type ScreenMode = 'hand' | 'workbench' | 'furnace';
type UiSlotArea = SlotArea | 'craft' | 'result' | 'furnaceInput' | 'furnaceFuel' | 'furnaceOutput';
const ARMOR_LABEL_RU = ['Голова', 'Грудь', 'Ноги', 'Ступни'] as const;

export class InventoryScreen {
  readonly inventory = new Inventory();
  private mode: ScreenMode = 'hand';
  private furnaceState: FurnaceState | null = null;
  private rightPanel!: HTMLElement;
  private craftPanel!: HTMLElement;
  private furnacePanel!: HTMLElement;
  private titleEl!: HTMLElement;
  private craftLabelEl!: HTMLElement;
  private furnaceInputView!: SlotView;
  private furnaceFuelView!: SlotView;
  private furnaceOutputView!: SlotView;
  private furnaceProgressFill!: HTMLElement;
  private furnaceFuelFill!: HTMLElement;
  private recipeBookToggle!: HTMLButtonElement;
  private recipeBookPanel!: HTMLElement;
  private recipeBookSearch!: HTMLInputElement;
  private recipeBookIngredient!: HTMLInputElement;
  private recipeBookStation!: HTMLSelectElement;
  private recipeBookAvailableOnly!: HTMLInputElement;
  private recipeBookCategories!: HTMLElement;
  private recipeBookList!: HTMLElement;
  private recipeBookDetails!: HTMLElement;
  private recipeBookOpen = false;
  private recipeBookCategory: RecipeCategory = 'all';
  private recipeBookLocationFilter: 'current' | 'all' | RecipeBookStation = 'current';
  private recipeBookSelectedKey: string | null = null;
  private lastRecipeBookFurnaceStateKey = '';
  private readonly recipeBookEntries = groupRecipeBookEntries();

  private hotbarRoot: HTMLElement;
  private screenRoot: HTMLElement;
  private hotbarSlots: SlotView[] = [];
  private inventoryHotbarSlots: SlotView[] = [];
  private mainSlots: SlotView[] = [];
  private craftSlots: SlotView[] = [];
  private armorSlots: SlotView[] = [];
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
  /** Overflow when returning cursor/crafting-grid items; Game turns it into world pickups. */
  onOverflow: ((id: number, count: number, durability: number) => void) | null = null;

  constructor(parent: HTMLElement) {
    this.hotbarRoot = document.createElement('div');
    this.hotbarRoot.id = 'hotbar';
    parent.appendChild(this.hotbarRoot);

    this.screenRoot = document.createElement('div');
    this.screenRoot.id = 'inventory-screen';
    this.screenRoot.className = 'hidden';
    this.screenRoot.innerHTML = `
      <div class="inv-panel">
        <div class="inv-title" id="inv-title">Инвентарь и крафт</div>
        <div class="inv-hint">ЛКМ — взять/положить · ПКМ — половина / 1 шт · E или Esc — закрыть</div>
        <div class="inv-body">
          <div class="inv-left">
            <div class="inv-grid-label">Экипировка · голова / грудь / ноги / ступни</div>
            <div class="inv-armor-grid" id="inv-armor"></div>
            <div class="inv-grid-label">Предметы</div>
            <div class="inv-grid inv-grid-main" id="inv-main"></div>
            <div class="inv-grid-label">Хотбар</div>
            <div class="inv-grid inv-grid-hotbar" id="inv-hotbar"></div>
          </div>
          <div class="inv-craft" id="inv-right">
            <div class="inv-right-actions">
              <button class="recipe-book-toggle" id="recipe-book-toggle" type="button" aria-expanded="false" aria-controls="recipe-book-panel">Книга рецептов</button>
            </div>
            <div id="craft-panel">
              <div class="inv-grid-label" id="craft-label">Крафт 2×2</div>
              <div class="inv-grid inv-grid-craft" id="inv-craft"></div>
              <div class="inv-arrow">→</div>
              <div class="inv-grid inv-grid-result" id="inv-result"></div>
              <div class="inv-recipe" id="inv-recipe">—</div>
            </div>
            <div id="furnace-panel" class="hidden">
              <div class="inv-grid-label">Печь · вход / топливо / выход</div>
              <div class="furnace-slots">
                <div><div class="furnace-caption">Вход</div><div id="furnace-input"></div></div>
                <div class="furnace-arrow">→</div>
                <div><div class="furnace-caption">Выход</div><div id="furnace-output"></div></div>
                <div><div class="furnace-caption">Топливо</div><div id="furnace-fuel"></div></div>
              </div>
              <div class="furnace-meter" aria-label="Прогресс плавки"><div id="furnace-progress-fill"></div></div>
              <div class="furnace-meter furnace-fuel-meter" aria-label="Остаток топлива"><div id="furnace-fuel-fill"></div></div>
              <div class="inv-recipe" id="furnace-status">Положите сырьё и топливо</div>
            </div>
            <section class="recipe-book-panel hidden" id="recipe-book-panel" role="region" aria-labelledby="recipe-book-title">
              <div class="recipe-book-head">
                <h2 id="recipe-book-title">Книга рецептов</h2>
                <button class="recipe-book-close" id="recipe-book-close" type="button">Назад</button>
              </div>
              <div class="recipe-book-filters">
                <label>Поиск по рецепту
                  <input id="recipe-book-search" type="search" autocomplete="off" placeholder="Например, кирка или чай" />
                </label>
                <label>Фильтр по ингредиенту
                  <input id="recipe-book-ingredient" type="search" autocomplete="off" placeholder="Например, палка или волокно" />
                </label>
                <label>Станция
                  <select id="recipe-book-station">
                    <option value="current">Эта станция</option>
                    <option value="all">Все станции</option>
                    <option value="hand">Инвентарь · 2×2</option>
                    <option value="workbench">Верстак · 3×3</option>
                    <option value="furnace">Печь · плавка</option>
                  </select>
                </label>
                <label class="recipe-book-available-filter">
                  <input id="recipe-book-available" type="checkbox" /> Только доступные
                </label>
              </div>
              <div class="recipe-book-categories" id="recipe-book-categories" role="group" aria-label="Категория рецепта"></div>
              <div class="recipe-book-list" id="recipe-book-list" role="list" aria-label="Список рецептов"></div>
              <div class="recipe-book-details" id="recipe-book-details" aria-live="polite"></div>
            </section>
          </div>
        </div>
      </div>`;
    parent.appendChild(this.screenRoot);

    const armorGrid = this.screenRoot.querySelector('#inv-armor')!;
    const mainGrid = this.screenRoot.querySelector('#inv-main')!;
    const hotbarGrid = this.screenRoot.querySelector('#inv-hotbar')!;
    const craftGrid = this.screenRoot.querySelector('#inv-craft')!;
    const resultGrid = this.screenRoot.querySelector('#inv-result')!;
    this.titleEl = this.screenRoot.querySelector('#inv-title')!;
    this.craftLabelEl = this.screenRoot.querySelector('#craft-label')!;
    this.rightPanel = this.screenRoot.querySelector('#inv-right')!;
    this.craftPanel = this.screenRoot.querySelector('#craft-panel')!;
    this.furnacePanel = this.screenRoot.querySelector('#furnace-panel')!;
    this.furnaceProgressFill = this.screenRoot.querySelector('#furnace-progress-fill')!;
    this.furnaceFuelFill = this.screenRoot.querySelector('#furnace-fuel-fill')!;
    this.recipeBookToggle = this.screenRoot.querySelector('#recipe-book-toggle')!;
    this.recipeBookPanel = this.screenRoot.querySelector('#recipe-book-panel')!;
    this.recipeBookSearch = this.screenRoot.querySelector('#recipe-book-search')!;
    this.recipeBookIngredient = this.screenRoot.querySelector('#recipe-book-ingredient')!;
    this.recipeBookStation = this.screenRoot.querySelector('#recipe-book-station')!;
    this.recipeBookAvailableOnly = this.screenRoot.querySelector('#recipe-book-available')!;
    this.recipeBookCategories = this.screenRoot.querySelector('#recipe-book-categories')!;
    this.recipeBookList = this.screenRoot.querySelector('#recipe-book-list')!;
    this.recipeBookDetails = this.screenRoot.querySelector('#recipe-book-details')!;

    for (let i = 0; i < ARMOR_SLOT_ORDER.length; i++) {
      const view = new SlotView('armor', i, (area, idx, mode) => this.handleSlotClick(area as SlotArea, idx, mode));
      view.element.dataset.armorSlot = ARMOR_SLOT_ORDER[i];
      view.element.dataset.armorSlotLabel = ARMOR_LABEL_RU[i];
      view.element.title = `Слот брони: ${ARMOR_LABEL_RU[i]}`;
      view.element.setAttribute('aria-label', `Броня: ${ARMOR_LABEL_RU[i]}, пусто`);
      this.armorSlots.push(view);
      armorGrid.appendChild(view.element);
    }
    for (let i = 0; i < 27; i++) {
      const view = new SlotView('main', i, (area, idx, mode) => this.handleSlotClick(area as SlotArea, idx, mode));
      this.mainSlots.push(view);
      mainGrid.appendChild(view.element);
    }
    for (let i = 0; i < 9; i++) {
      const view = new SlotView('hotbar', i, (area, idx, mode) => this.handleSlotClick(area as SlotArea, idx, mode));
      this.mainSlots.push(view); // экранный хотбар (те же слоты)
      this.inventoryHotbarSlots.push(view);
      hotbarGrid.appendChild(view.element);
      const hotbarView = new SlotView('hotbar', i, (area, idx, mode) => this.handleSlotClick(area as SlotArea, idx, mode), true);
      this.hotbarSlots.push(hotbarView);
      this.hotbarRoot.appendChild(hotbarView.element);
    }
    for (let i = 0; i < 9; i++) {
      const view = new SlotView('craft', i, (_a, idx, mode) => this.handleCraftSlot(idx, mode));
      this.craftSlots.push(view);
      craftGrid.appendChild(view.element);
    }
    this.resultSlot = new SlotView('result', 0, (_a, _i, mode, shift) =>
      this.handleResultClick(mode, shift),
    );
    this.resultSlot.element.classList.add('result-slot');
    resultGrid.appendChild(this.resultSlot.element);
    this.furnaceInputView = new SlotView('furnaceInput', 0, (_a, _idx, mode) => this.handleFurnaceSlot('input', mode));
    this.furnaceFuelView = new SlotView('furnaceFuel', 0, (_a, _idx, mode) => this.handleFurnaceSlot('fuel', mode));
    this.furnaceOutputView = new SlotView('furnaceOutput', 0, (_a, _idx, mode) => this.handleFurnaceSlot('output', mode));
    this.screenRoot.querySelector('#furnace-input')!.appendChild(this.furnaceInputView.element);
    this.screenRoot.querySelector('#furnace-fuel')!.appendChild(this.furnaceFuelView.element);
    this.screenRoot.querySelector('#furnace-output')!.appendChild(this.furnaceOutputView.element);
    this.buildRecipeBookCategories();
    this.recipeBookToggle.addEventListener('click', () => this.setRecipeBookOpen(!this.recipeBookOpen));
    this.recipeBookPanel.querySelector('#recipe-book-close')!.addEventListener('click', () => this.setRecipeBookOpen(false));
    this.recipeBookSearch.addEventListener('input', () => this.renderRecipeBook());
    this.recipeBookIngredient.addEventListener('input', () => this.renderRecipeBook());
    this.recipeBookStation.addEventListener('change', () => {
      this.recipeBookLocationFilter = this.recipeBookStation.value as 'current' | 'all' | RecipeBookStation;
      this.renderRecipeBook();
    });
    this.recipeBookAvailableOnly.addEventListener('change', () => this.renderRecipeBook());
    this.recipeBookList.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-recipe-key]') : null;
      if (!target) return;
      this.recipeBookSelectedKey = target.dataset.recipeKey ?? null;
      this.renderRecipeBook();
    });
    this.recipeBookDetails.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-recipe-autofill]') : null;
      if (target) this.autofillSelectedRecipe();
    });
    this.screenRoot.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.recipeBookOpen) {
        event.preventDefault();
        event.stopPropagation();
        this.setRecipeBookOpen(false);
      }
    });
    this.setMode('hand');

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
      const area = target.dataset.slotArea as UiSlotArea;
      const index = Number(target.dataset.slotIndex);
      const press = this.pressSlot;
      this.pressSlot = null;
      if (!press || (press.area === area && press.index === index)) return; // обычный клик
      if (area === 'result') {
        this.handleResultClick('lmb', e.shiftKey);
      } else if (area === 'craft') {
        this.handleCraftSlot(index, 'lmb');
      } else if (area === 'furnaceInput' || area === 'furnaceFuel' || area === 'furnaceOutput') {
        this.handleFurnaceSlot(area === 'furnaceInput' ? 'input' : area === 'furnaceFuel' ? 'fuel' : 'output', 'lmb');
      } else {
        this.handleSlotClick(area as SlotArea, index, 'lmb');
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

  snapshotState(): InventorySnapshot { return this.inventory.snapshot(this.held); }

  restoreState(snapshot?: InventorySnapshot): void {
    this.held = this.inventory.restore(snapshot);
    this.updateHeldStackEl();
    this.renderAll();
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

  /** Wear held equipment (tool, sword, or firearm). true means the item broke. */
  damageSelectedEquipment(): boolean {
    const broke = this.inventory.damageSelectedEquipment(1);
    this.renderAll();
    return broke;
  }

  /** Compatibility helper for mining code. */
  damageSelectedTool(): boolean { return this.damageSelectedEquipment(); }

  toggle(): void {
    if (this.isOpenFlag) this.close();
    else this.open();
  }

  open(): void { this.setMode('hand'); this.show(); }

  openWorkbench(): void { this.setMode('workbench'); this.show(); }

  openFurnace(state: FurnaceState): void {
    this.furnaceState = state;
    this.setMode('furnace');
    this.show();
  }

  private show(): void {
    this.isOpenFlag = true;
    this.screenRoot.classList.remove('hidden');
    this.onToggle?.(true);
    this.renderAll();
  }

  private setMode(mode: ScreenMode): void {
    this.mode = mode;
    this.craftPanel.classList.toggle('hidden', mode === 'furnace' || this.recipeBookOpen);
    this.furnacePanel.classList.toggle('hidden', mode !== 'furnace' || this.recipeBookOpen);
    this.titleEl.textContent = mode === 'workbench' ? 'Верстак · крафт' : mode === 'furnace' ? 'Печь' : 'Инвентарь и крафт';
    this.craftLabelEl.textContent = mode === 'workbench' ? 'Крафт 3×3' : 'Крафт 2×2';
    this.rightPanel.classList.toggle('furnace-mode', mode === 'furnace');
    const handIndices = [0, 1, 3, 4];
    this.craftSlots.forEach((view, i) => {
      if (mode === 'hand') {
        view.setIndex(handIndices[i] ?? i);
        view.element.classList.toggle('hidden', i >= 4);
      } else {
        view.setIndex(i);
        view.element.classList.remove('hidden');
      }
    });
    this.screenRoot.dataset.mode = mode;
    const craftGrid = this.screenRoot.querySelector('#inv-craft') as HTMLElement;
    craftGrid.dataset.gridSize = mode === 'workbench' ? '3x3' : '2x2';
    craftGrid.classList.toggle('craft-grid-2x2', mode === 'hand');
    this.refreshRecipe();
  }

  close(): void {
    if (this.recipeBookOpen) this.setRecipeBookOpen(false, false);
    this.returnCraftToInventory();
    this.isOpenFlag = false;
    this.returnHeldToInventory();
    this.screenRoot.classList.add('hidden');
    this.furnaceState = null;
    this.mode = 'hand';
    this.onToggle?.(false);
    this.renderAll();
  }

  private returnCraftToInventory(): void {
    const leftovers = returnGridItems(this.inventory, this.inventory.craft);
    for (let i = 0; i < leftovers.length; i++) {
      const remaining = leftovers[i];
      if (remaining && this.onOverflow) {
        this.onOverflow(remaining.id, remaining.count, remaining.durability);
        this.inventory.craft[i] = null;
      } else this.inventory.craft[i] = remaining;
    }
    this.refreshRecipe();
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
      if (isEquipment(slot.id)) {
        this.inventory.craft[index] = null;
        this.held = slot;
      } else {
        const take = mode === 'rmb' ? Math.ceil(slot.count / 2) : slot.count;
        this.held = { id: slot.id, count: take, durability: 0 };
        slot.count -= take;
        if (slot.count <= 0) this.inventory.craft[index] = null;
      }
    } else if (!slot) {
      const put = mode === 'rmb' || isEquipment(this.held.id) ? 1 : this.held.count;
      this.inventory.craft[index] = { id: this.held.id, count: Math.min(put, this.held.count), durability: this.held.durability };
      this.held = this.held.count > put ? { ...this.held, count: this.held.count - put } : null;
    } else if (slot.id === this.held.id && !isEquipment(slot.id)) {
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

  private handleFurnaceSlot(kind: 'input' | 'fuel' | 'output', mode: 'lmb' | 'rmb'): void {
    const state = this.furnaceState;
    if (!state) return;
    this.dragged = true;
    this.pressSlot = { area: kind === 'input' ? 'furnaceInput' : kind === 'fuel' ? 'furnaceFuel' : 'furnaceOutput', index: 0 };
    const slotKey = kind;
    const slot = state[slotKey];
    if (kind === 'output') {
      if (this.held || !slot) return;
      state.output = null;
      this.held = slot;
    } else if (!this.held) {
      if (!slot) return;
      state[slotKey] = null;
      this.held = slot;
    } else {
      const valid = kind === 'input'
        ? !!findSmeltRecipe(this.held)
        : burnSeconds(this.held.id) > 0;
      if (!valid) return;
      if (!slot) {
        state[slotKey] = this.takeFromHeld(mode);
      } else if (slot.id === this.held.id && !isEquipment(slot.id)) {
        const add = Math.min(MAX_STACK - slot.count, mode === 'rmb' ? 1 : this.held.count);
        if (add <= 0) return;
        slot.count += add;
        this.held = this.held.count > add ? { ...this.held, count: this.held.count - add } : null;
      } else {
        // Swap only if the item being moved back to cursor is legal in that slot.
        const slotValid = kind === 'input' ? !!findSmeltRecipe(slot) : burnSeconds(slot.id) > 0;
        if (!slotValid) return;
        state[slotKey] = this.takeFromHeld(mode);
        this.held = slot;
      }
    }
    this.updateHeldStackEl();
    this.renderFurnaceSlots();
  }

  private takeFromHeld(mode: 'lmb' | 'rmb'): Slot {
    if (!this.held) return null;
    const amount = mode === 'rmb' && !isEquipment(this.held.id) ? 1 : this.held.count;
    const placed = { ...this.held, count: amount };
    this.held = this.held.count > amount ? { ...this.held, count: this.held.count - amount } : null;
    return placed;
  }

  private activeCraftGrid(): CraftGrid {
    if (this.mode === 'workbench') return { width: 3, height: 3, slots: this.inventory.craft.slice(0, 9), station: 'workbench' };
    const indices = [0, 1, 3, 4];
    return { width: 2, height: 2, slots: indices.map((i) => this.inventory.craft[i]), station: 'hand' };
  }

  /** Клик результата: обычный крафт — один раз, Shift — максимум доступного. */
  private handleResultClick(_mode: 'lmb' | 'rmb', all = false): void {
    this.dragged = true;
    const first = this.currentRecipe;
    if (!first) return;
    let grid = this.activeCraftGrid();
    let maxTimes = countCraftable(grid, first);
    while (maxTimes > 0 && !this.inventory.canFitItem(first.out.id, first.out.count * maxTimes)) maxTimes--;
    const times = all ? maxTimes : Math.min(1, maxTimes);
    let made = 0;
    for (let i = 0; i < times; i++) {
      const recipe = matchRecipe(grid);
      if (!recipe || recipe.key !== first.key || !this.inventory.canFitItem(recipe.out.id, recipe.out.count)) break;
      const committed = craftIntoInventory(this.inventory, grid, recipe, 1);
      if (!committed) break;
      const next = committed.slots;
      if (this.mode === 'workbench') {
        for (let s = 0; s < 9; s++) this.inventory.craft[s] = next[s];
      } else {
        [0, 1, 3, 4].forEach((target, s) => { this.inventory.craft[target] = next[s]; });
      }
      grid = { ...grid, slots: next };
      made++;
    }
    if (made > 0) this.onCraft?.(first);
    this.refreshRecipe();
    this.updateHeldStackEl();
    this.renderAll();
  }

  /** Re-evaluate preview using the active grid dimensions and station. */
  refreshRecipe(): void {
    this.currentRecipe = matchRecipe(this.activeCraftGrid());
    this.resultSlot?.renderRecipe(this.currentRecipe?.out ?? null);
    const label = this.screenRoot.querySelector('#inv-recipe');
    if (label) {
      const def = this.currentRecipe ? getItemDef(this.currentRecipe.out.id) : null;
      label.textContent = def
        ? `${def.ruName}${this.currentRecipe!.out.count > 1 ? ` ×${this.currentRecipe!.out.count}` : ''}`
        : '—';
    }
  }

  private buildRecipeBookCategories(): void {
    const categories: RecipeCategory[] = ['all', 'materials', 'blocks', 'functional', 'decor', 'tools', 'weapons', 'armor', 'food', 'furnace'];
    for (const category of categories) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'recipe-book-category';
      button.dataset.recipeCategory = category;
      button.textContent = recipeCategoryLabel(category);
      button.setAttribute('aria-pressed', String(category === this.recipeBookCategory));
      button.addEventListener('click', () => {
        this.recipeBookCategory = category;
        this.renderRecipeBook();
      });
      this.recipeBookCategories.appendChild(button);
    }
  }

  private setRecipeBookOpen(open: boolean, restoreFocus = true): void {
    this.recipeBookOpen = open;
    this.recipeBookToggle.setAttribute('aria-expanded', String(open));
    this.recipeBookToggle.textContent = open ? 'Скрыть книгу' : 'Книга рецептов';
    this.recipeBookPanel.classList.toggle('hidden', !open);
    this.rightPanel.classList.toggle('recipe-book-open', open);
    this.screenRoot.querySelector('.inv-panel')?.classList.toggle('recipe-book-open', open);
    this.craftPanel.classList.toggle('hidden', open || this.mode === 'furnace');
    this.furnacePanel.classList.toggle('hidden', open || this.mode !== 'furnace');
    if (open) {
      this.renderRecipeBook();
      requestAnimationFrame(() => this.recipeBookSearch.focus());
    } else if (restoreFocus && this.isOpenFlag) {
      this.recipeBookToggle.focus();
    }
  }

  private currentRecipeBookStation(): RecipeBookStation {
    return this.mode === 'furnace' ? 'furnace' : this.mode;
  }

  private currentCraftGridOptions(): { width: number; height: number; gridIndices: number[] } {
    return this.mode === 'workbench'
      ? { width: 3, height: 3, gridIndices: [0, 1, 2, 3, 4, 5, 6, 7, 8] }
      : { width: 2, height: 2, gridIndices: [0, 1, 3, 4] };
  }

  private recipeBookFurnaceStateKey(): string {
    const state = this.furnaceState;
    const part = (slot: Slot) => slot ? `${slot.id}:${slot.count}` : '-';
    return state ? [part(state.input), part(state.fuel), part(state.output)].join('|') : 'none';
  }

  private matchesRecipeBookLocation(entry: RecipeBookEntry): boolean {
    if (this.recipeBookLocationFilter === 'all') return true;
    if (this.recipeBookLocationFilter === 'current') return recipeLocationAvailable(entry, this.currentRecipeBookStation());
    if (this.recipeBookLocationFilter === 'hand') return entry.station === 'hand';
    if (this.recipeBookLocationFilter === 'workbench') return entry.station !== 'furnace';
    return entry.station === 'furnace';
  }

  private recipeBookAvailability(entry: RecipeBookEntry) {
    return ingredientAvailability(
      this.inventory,
      entry,
      this.currentRecipeBookStation(),
      this.currentCraftGridOptions(),
      this.furnaceState,
    );
  }

  private renderRecipeBook(): void {
    if (!this.recipeBookOpen) return;
    this.lastRecipeBookFurnaceStateKey = this.recipeBookFurnaceStateKey();
    const categoryFiltered = categoryEntries(this.recipeBookEntries, this.recipeBookCategory);
    const search = this.recipeBookSearch.value;
    const ingredient = this.recipeBookIngredient.value;
    const availability = new Map<string, ReturnType<InventoryScreen['recipeBookAvailability']>>();
    const filtered = categoryFiltered.filter((entry) => {
      if (!this.matchesRecipeBookLocation(entry)) return false;
      if (!recipeSearchMatches(entry, search) || !isRecipeIngredientMatch(entry, ingredient)) return false;
      const state = this.recipeBookAvailability(entry);
      availability.set(entry.key, state);
      return !this.recipeBookAvailableOnly.checked || !!state.craftPlan || !!state.furnacePlan;
    });

    if (!filtered.some((entry) => entry.key === this.recipeBookSelectedKey)) {
      this.recipeBookSelectedKey = filtered[0]?.key ?? null;
    }
    for (const button of this.recipeBookCategories.querySelectorAll<HTMLButtonElement>('[data-recipe-category]')) {
      button.setAttribute('aria-pressed', String(button.dataset.recipeCategory === this.recipeBookCategory));
    }
    this.recipeBookList.replaceChildren();
    for (const entry of filtered) {
      const state = availability.get(entry.key) ?? this.recipeBookAvailability(entry);
      const item = document.createElement('div');
      item.className = 'recipe-book-row-wrap';
      item.setAttribute('role', 'listitem');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'recipe-book-row';
      button.dataset.recipeKey = entry.key;
      button.setAttribute('aria-pressed', String(entry.key === this.recipeBookSelectedKey));
      const icon = makeItemIcon(entry.out.id, 32);
      icon.classList.add('recipe-book-icon');
      icon.setAttribute('aria-hidden', 'true');
      button.appendChild(icon);
      const copy = document.createElement('span');
      copy.className = 'recipe-book-row-copy';
      const name = document.createElement('span');
      name.className = 'recipe-book-row-name';
      const outputName = getItemDef(entry.out.id)?.ruName ?? `Предмет ${entry.out.id}`;
      name.textContent = `${outputName}${entry.out.count > 1 ? ` ×${entry.out.count}` : ''}`;
      const meta = document.createElement('span');
      meta.className = 'recipe-book-row-meta';
      const availabilityLabel = state.craftPlan || state.furnacePlan
        ? entry.kind === 'smelt' ? state.reason : `Доступно · ${state.craftCount} крафт.`
        : state.reason;
      meta.textContent = `${recipeStationLabel(entry.station)} · ${recipeCategoryLabel(recipeCategory(entry))} · ${availabilityLabel}`;
      copy.append(name, meta);
      button.appendChild(copy);
      item.appendChild(button);
      this.recipeBookList.appendChild(item);
    }
    this.renderRecipeBookDetails(filtered, availability);
  }

  private renderRecipeBookDetails(
    visible: readonly RecipeBookEntry[],
    availability: ReadonlyMap<string, ReturnType<InventoryScreen['recipeBookAvailability']>>,
  ): void {
    this.recipeBookDetails.replaceChildren();
    const entry = visible.find((item) => item.key === this.recipeBookSelectedKey);
    if (!entry) {
      const empty = document.createElement('p');
      empty.className = 'recipe-book-empty';
      empty.textContent = 'Рецепты не найдены. Измените поиск или фильтр.';
      this.recipeBookDetails.appendChild(empty);
      return;
    }
    const state = availability.get(entry.key) ?? this.recipeBookAvailability(entry);
    const heading = document.createElement('div');
    heading.className = 'recipe-book-detail-heading';
    const outputIcon = makeItemIcon(entry.out.id, 40);
    outputIcon.classList.add('recipe-book-output-icon');
    outputIcon.setAttribute('aria-hidden', 'true');
    heading.appendChild(outputIcon);
    const title = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = getItemDef(entry.out.id)?.ruName ?? `Предмет ${entry.out.id}`;
    const output = document.createElement('span');
    output.textContent = `Результат: ${entry.out.count} шт.`;
    title.append(name, output);
    heading.appendChild(title);
    this.recipeBookDetails.appendChild(heading);

    const station = document.createElement('p');
    station.textContent = `Станция: ${recipeStationLabel(entry.station)}${entry.station === 'hand' && this.mode === 'workbench' ? ' · доступен и у верстака' : ''}`;
    const ingredients = document.createElement('p');
    const inputNames = recipeIngredients(entry);
    const inputSummary = entry.variants.length > 1
      ? `любой вариант: ${inputNames.slice(0, 3).join(' · ')}${inputNames.length > 3 ? ` и ещё ${inputNames.length - 3}` : ''}`
      : inputNames.join(' + ');
    ingredients.textContent = `Ингредиенты: ${inputSummary}`;
    const status = document.createElement('p');
    status.className = 'recipe-book-availability';
    status.setAttribute('role', 'status');
    status.textContent = state.craftPlan || state.furnacePlan
      ? entry.kind === 'smelt' ? `Доступно: ${state.reason}` : `Доступно: до ${state.craftCount} крафтов · ${state.reason}`
      : `Недоступно: ${state.reason}`;
    this.recipeBookDetails.append(station, ingredients, status);

    const autofill = document.createElement('button');
    autofill.type = 'button';
    autofill.className = 'recipe-book-autofill';
    autofill.dataset.recipeAutofill = 'true';
    autofill.textContent = entry.kind === 'smelt' ? 'Выложить в печь' : 'Выложить в сетку';
    autofill.disabled = !state.craftPlan && !state.furnacePlan;
    autofill.setAttribute('aria-label', `${autofill.textContent}: ${name.textContent}`);
    this.recipeBookDetails.appendChild(autofill);
  }

  private autofillSelectedRecipe(): void {
    const entry = this.recipeBookEntries.find((item) => item.key === this.recipeBookSelectedKey);
    if (!entry) return;
    const assessment = this.recipeBookAvailability(entry);
    if (entry.kind === 'craft' && assessment.craftPlan) {
      this.inventory.restore(assessment.craftPlan.snapshot);
      this.refreshRecipe();
      this.setRecipeBookOpen(false);
      this.renderAll();
      return;
    }
    if (entry.kind === 'smelt' && assessment.furnacePlan && this.furnaceState) {
      this.inventory.restore(assessment.furnacePlan.snapshot);
      Object.assign(this.furnaceState, assessment.furnacePlan.state);
      this.setRecipeBookOpen(false);
      this.renderAll();
      return;
    }
    // Inventory/furnace state may change between rendering and activation.
    // Re-render the availability message without mutating any items.
    this.renderRecipeBook();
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
    el.appendChild(makeItemIcon(this.held.id));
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
    for (const view of this.armorSlots) view.render(this.inventory);
    this.resultSlot?.renderRecipe(this.currentRecipe?.out ?? null);
    this.renderFurnaceSlots();
    if (this.recipeBookOpen) this.renderRecipeBook();
  }

  private renderFurnaceSlots(): void {
    const state = this.furnaceState;
    this.furnaceInputView?.render(this.inventory, state?.input ?? null);
    this.furnaceFuelView?.render(this.inventory, state?.fuel ?? null);
    this.furnaceOutputView?.render(this.inventory, state?.output ?? null);
    this.renderFurnaceProgress();
  }

  renderFurnaceProgress(): void {
    const state = this.furnaceState;
    if (!state) return;
    this.furnaceProgressFill.style.width = `${Math.round(state.progress * 100)}%`;
    this.furnaceFuelFill.style.width = `${state.burnDuration > 0 ? Math.round(state.burnTime / state.burnDuration * 100) : 0}%`;
    const status = this.screenRoot.querySelector('#furnace-status');
    if (!status) return;
    const recipe = findSmeltRecipe(state.input);
    if (!state.input) status.textContent = 'Положите сырьё';
    else if (!recipe) status.textContent = 'Это сырьё нельзя переплавить';
    else if (state.output && state.output.id !== recipe.out.id) status.textContent = 'Освободите слот результата';
    else if (state.burnTime <= 0 && (!state.fuel || burnSeconds(state.fuel.id) <= 0)) status.textContent = 'Нет топлива';
    else status.textContent = `Плавка · ${Math.round(state.progress * 100)}% · топливо ${state.burnTime.toFixed(1)} с`;
    if (this.recipeBookOpen && this.recipeBookFurnaceStateKey() !== this.lastRecipeBookFurnaceStateKey) this.renderRecipeBook();
  }

  private renderHotbar(): void {
    for (const view of this.hotbarSlots) view.render(this.inventory);
    this.hotbarSlots.forEach((view, i) => view.setActive(i === this.inventory.selected));
    this.inventoryHotbarSlots.forEach((view, i) => view.setActive(i === this.inventory.selected));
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
    private area: UiSlotArea,
    private index: number,
    private onClick: (area: UiSlotArea, index: number, mode: 'lmb' | 'rmb', shift: boolean) => void,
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
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `${this.slotLabel()}: пусто`);
    if (this.area === 'hotbar') {
      el.setAttribute('aria-pressed', 'false');
      el.setAttribute('aria-keyshortcuts', String(this.index + 1));
    }
    el.tabIndex = 0;

    const activate = (mode: 'lmb' | 'rmb', shift: boolean): void => {
      if (el.getAttribute('aria-disabled') === 'true') return;
      this.onClick(this.area, this.index, mode, shift);
    };
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!e.repeat) activate('lmb', e.shiftKey);
      } else if (e.key === ' ') {
        // Match native button behavior: Space activates on keyup, once.
        e.preventDefault();
      } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        e.preventDefault();
        if (!e.repeat) activate('rmb', e.shiftKey);
      }
    });
    el.addEventListener('keyup', (e) => {
      if (e.key === ' ') {
        e.preventDefault();
        activate('lmb', e.shiftKey);
      }
    });
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onClick(this.area, this.index, e.button === 2 ? 'rmb' : 'lmb', e.shiftKey);
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    this.element = el;
  }

  private slotLabel(): string {
    if (this.isHotbar) return `Хотбар, слот ${this.index + 1}`;
    switch (this.area) {
      case 'armor': return `Броня: ${ARMOR_LABEL_RU[this.index] ?? `слот ${this.index + 1}`}`;
      case 'main': return `Инвентарь, слот ${this.index + 1}`;
      case 'hotbar': return `Хотбар, слот ${this.index + 1}`;
      case 'craft': return `Сетка крафта, слот ${this.index + 1}`;
      case 'result': return 'Результат крафта';
      case 'furnaceInput': return 'Вход печи';
      case 'furnaceFuel': return 'Топливо печи';
      case 'furnaceOutput': return 'Выход печи';
    }
  }

  private describeStack(stack: Slot): string {
    if (!stack) return `${this.slotLabel()}: пусто`;
    const name = getItemDef(stack.id)?.ruName ?? 'Предмет';
    return `${this.slotLabel()}: ${name}, количество ${stack.count}`;
  }

  setIndex(index: number): void {
    this.index = index;
    this.element.dataset.slotIndex = String(index);
    this.element.setAttribute('aria-label', `${this.slotLabel()}: пусто`);
    if (this.area === 'hotbar') this.element.setAttribute('aria-keyshortcuts', String(index + 1));
  }

  setActive(active: boolean): void {
    this.element.classList.toggle('active', active);
    if (this.area === 'hotbar') this.element.setAttribute('aria-pressed', String(active));
  }

  /** Слот результата крафта: показываем «превью» без реального стака */
  renderRecipe(out: { id: number; count: number } | null): void {
    this.iconHost.innerHTML = '';
    this.countEl.textContent = '';
    this.durTrack.classList.add('hidden');
    if (!out) {
      this.element.classList.remove('has-result');
      this.element.setAttribute('aria-disabled', 'true');
      this.element.setAttribute('aria-label', `${this.slotLabel()}: рецепт недоступен`);
      delete this.element.dataset.tooltip;
      delete this.element.dataset.resultItemId;
      delete this.element.dataset.resultCount;
      this.element.title = '';
      return;
    }
    this.element.classList.add('has-result');
    this.element.setAttribute('aria-disabled', 'false');
    this.element.dataset.resultItemId = String(out.id);
    this.element.dataset.resultCount = String(out.count);
    this.iconHost.appendChild(makeItemIcon(out.id));
    if (out.count > 1) this.countEl.textContent = String(out.count);
    const itemName = getItemDef(out.id)?.ruName ?? 'Предмет';
    this.element.title = `${itemName} ×${out.count}`;
    this.element.dataset.tooltip = `${itemName} ×${out.count}`;
    this.element.setAttribute('aria-label', `${this.slotLabel()}: ${itemName}, количество ${out.count}`);
  }

  render(inventory: Inventory, stackOverride?: Slot): void {
    const stack: Slot | null = stackOverride !== undefined
      ? stackOverride
      : this.area === 'craft'
        ? inventory.craft[this.index]
        : inventory.getSlot(this.area as SlotArea, this.index);
    this.iconHost.innerHTML = '';
    this.countEl.textContent = '';
    this.durTrack.classList.add('hidden');
    if (stack) {
      this.iconHost.appendChild(makeItemIcon(stack.id));
      if (stack.count > 1) this.countEl.textContent = String(stack.count);
      const def = getItemDef(stack.id);
      const itemName = def?.ruName ?? 'Предмет';
      const tooltip = `${itemName} ×${stack.count}`;
      this.element.title = tooltip;
      this.element.dataset.tooltip = tooltip;
      this.element.removeAttribute('aria-disabled');
      this.element.setAttribute('aria-label', this.describeStack(stack));
      const maxDurability = maxDurabilityOf(stack.id);
      if (isEquipment(stack.id) && maxDurability > 0 && stack.durability < maxDurability) {
        const f = Math.max(0, stack.durability / maxDurability);
        this.durTrack.classList.remove('hidden');
        this.durFill.style.width = `${(f * 100).toFixed(1)}%`;
        this.element.setAttribute('aria-label', `${this.describeStack(stack)}, прочность ${stack.durability} из ${maxDurability}`);
        // зелёный → жёлтый → красный
        const hue = 120 * f;
        this.durFill.style.setProperty('--ui-durability-hue', hue.toFixed(0));
      }
    } else {
      this.element.title = '';
      delete this.element.dataset.tooltip;
      this.element.setAttribute('aria-label', this.describeStack(null));
      if (this.area === 'result') this.element.setAttribute('aria-disabled', 'true');
      else this.element.removeAttribute('aria-disabled');
    }
  }
}

export { MAX_STACK };
