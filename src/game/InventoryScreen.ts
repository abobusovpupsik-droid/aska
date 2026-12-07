import { Inventory, MAX_STACK, type Slot, type SlotArea } from './Inventory';
import { getItemDef } from './items';
import { paintTile } from '../world/TextureAtlas';

/**
 * Инвентарь-UI ASKA (Подшаг Б-1):
 * - всегда видимый хотбар снизу (9 слотов, стаки, выбор 1–9 / колесо);
 * - полноэкранный экран (E): 3×9 основная сетка + хотбар;
 * - ЛКМ — взять/положить стак целиком, ПКМ — половина / по одному;
 * - курсор-«рука» следует за мышью; клик мимо сетки возвращает стак в инвентарь.
 */
export class InventoryScreen {
  readonly inventory = new Inventory();

  private hotbarRoot: HTMLElement;
  private screenRoot: HTMLElement;
  private hotbarSlots: SlotView[] = [];
  private mainSlots: SlotView[] = [];
  private heldStackEl: HTMLElement | null = null;
  private held: Slot = null;
  private isOpenFlag = false;

  /** Уведомить Game о смене состояния ('open' | 'close') */
  onToggle: ((open: boolean) => void) | null = null;

  constructor(parent: HTMLElement) {
    this.hotbarRoot = document.createElement('div');
    this.hotbarRoot.id = 'hotbar';
    parent.appendChild(this.hotbarRoot);

    // Экран инвентаря
    this.screenRoot = document.createElement('div');
    this.screenRoot.id = 'inventory-screen';
    this.screenRoot.className = 'hidden';
    this.screenRoot.innerHTML = `
      <div class="inv-panel">
        <div class="inv-title">Инвентарь</div>
        <div class="inv-hint">ЛКМ — взять/положить стак · ПКМ — половина / 1 шт · E или Esc — закрыть</div>
        <div class="inv-grid inv-grid-main" id="inv-main"></div>
        <div class="inv-grid-label">Хотбар</div>
        <div class="inv-grid inv-grid-hotbar" id="inv-hotbar"></div>
      </div>`;
    parent.appendChild(this.screenRoot);

    const mainGrid = this.screenRoot.querySelector('#inv-main')!;
    const hotbarGrid = this.screenRoot.querySelector('#inv-hotbar')!;
    for (let i = 0; i < 27; i++) {
      const view = new SlotView('main', i, (area, idx, mode) => this.handleSlotClick(area, idx, mode));
      this.mainSlots.push(view);
      mainGrid.appendChild(view.element);
    }
    for (let i = 0; i < 9; i++) {
      const view = new SlotView('hotbar', i, (area, idx, mode) => this.handleSlotClick(area, idx, mode));
      this.mainSlots.push(view); // экранный хотбар (те же слоты)
      hotbarGrid.appendChild(view.element);
      // Дублируем в постоянный хотбар — отдельный вид
      const hotbarView = new SlotView('hotbar', i, (area, idx, mode) => this.handleSlotClick(area, idx, mode), true);
      this.hotbarSlots.push(hotbarView);
      this.hotbarRoot.appendChild(hotbarView.element);
    }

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

    // Мышь: движение руки + клик мимо сетки (вернуть стак)
    window.addEventListener('mousemove', (e) => this.moveHeldStack(e));
    this.screenRoot.addEventListener('mousedown', (e) => {
      if (e.target === this.screenRoot) {
        e.preventDefault();
        this.returnHeldToInventory();
      }
    });

    this.renderAll();
  }

  get isOpen(): boolean {
    return this.isOpenFlag;
  }

  get selectedBlockId(): number | null {
    return this.inventory.getSelected()?.id ?? null;
  }

  get hasSelectedBlock(): boolean {
    return this.inventory.hasSelected();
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

  addItem(id: number, count = 1): number {
    const leftover = this.inventory.addItem(id, count);
    this.renderAll();
    return leftover;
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
    this.held = leftover > 0 && this.held ? { id: this.held.id, count: leftover } : null;
    if (this.held) {
      // Переполненный стак остаётся в руке
      this.updateHeldStackEl();
      this.renderAll();
    } else {
      this.clearHeldStackEl();
      this.renderAll();
    }
  }

  private handleSlotClick(area: SlotArea, index: number, mode: 'lmb' | 'rmb'): void {
    this.held = this.inventory.slotClick(area, index, this.held, mode);
    this.updateHeldStackEl();
    this.renderAll();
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
    el.appendChild(makeIcon(this.held.id, 48));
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

  /** Полный ререндер иконок/счётчиков (36 слотов — мгновенно) */
  renderAll(): void {
    for (const view of this.mainSlots) view.render(this.inventory);
    this.renderHotbar();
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

/** Иконка предмета: тайл атласа → canvas 48×48 */
function makeIcon(id: number, size: number): HTMLCanvasElement {
  const def = getItemDef(id);
  const icon = paintTile((def?.tile ?? 'dirt') as Parameters<typeof paintTile>[0], size);
  icon.className = 'slot-icon';
  return icon;
}

class SlotView {
  readonly element: HTMLElement;
  private iconHost: HTMLElement;
  private countEl: HTMLElement;

  constructor(
    private area: SlotArea,
    private index: number,
    private onClick: (area: SlotArea, index: number, mode: 'lmb' | 'rmb') => void,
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

    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this.onClick(this.area, this.index, e.button === 2 ? 'rmb' : 'lmb');
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    this.element = el;
  }

  setActive(active: boolean): void {
    this.element.classList.toggle('active', active);
  }

  render(inventory: Inventory): void {
    const stack: Slot = inventory.getSlot(this.area, this.index);
    this.iconHost.innerHTML = '';
    this.countEl.textContent = '';
    if (stack) {
      this.iconHost.appendChild(makeIcon(stack.id, this.isHotbar ? 40 : 40));
      if (stack.count > 1) this.countEl.textContent = String(stack.count);
      const def = getItemDef(stack.id);
      this.element.title = `${def?.ruName ?? '?'} ×${stack.count}`;
    } else {
      this.element.title = '';
    }
  }
}

export { MAX_STACK };
