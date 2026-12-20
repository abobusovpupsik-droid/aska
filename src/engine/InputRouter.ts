/**
 * ЕДИНЫЙ АВТОМАТ ВВОДА: клавиатура → Pointer Lock → пауза → инвентарь.
 *
 * ЗАЧЕМ ОТДЕЛЬНЫЙ МОДУЛЬ.
 * Раньше Esc обрабатывали ДВА независимых слушателя: один в Game.ts (закрывал
 * инвентарь), второй в main.ts (открывал паузу). Кто сработает первым — зависело
 * от того, что открыто, и от порядка регистрации. Плюс браузер сам снимает
 * pointer lock по Esc, а событие pointerlockchange приходит АСИНХРОННО — иногда
 * уже после menu.open('pause'), иногда вместо него. Отсюда «Esc не открывается с
 * первого раза» и «нужно нажать дважды».
 *
 * Здесь одно место, которое знает про все состояния:
 *
 *     MENU ──onPlay──▶ LOADING ──ready──▶ PLAYING ⇄ PAUSE
 *                                           │  ▲
 *                                     E     ▼  │ Esc / resume
 *                                        INVENTORY
 *
 * ЧЕГО СТОИЛО ЭТО ПОВЕДЕНИЕ (всё это ловил scripts/esc-test.mjs):
 *   1. Chrome СНИМАЕТ lock по Esc сам и присылает pointerlockchange с null,
 *      даже если захвата в этой сессии не было вовсе. Раньше такой «ложный
 *      unlock» немедленно открывал паузу прямо на старте игры.
 *      → Теперь unlock учитывается, только если захват реально был и держался
 *        дольше STABLE_LOCK_MS.
 *   2. После exitPointerLock у Chrome есть «остывание» (~1.25 с): следующий
 *      requestPointerLock отклоняется, а браузер может прислать ещё один
 *      pointerlockchange. Одиночный запрос после Esc в паузе из-за этого
 *      «не срабатывал с первого раза».
 *      → Теперь запрос lock — это повторяющаяся попытка (rAF + таймер) до
 *        успеха или до лимита, и она не считается «игрок вышел».
 *   3. requestPointerLock из обработчика keydown Chrome отклоняет как
 *      не-жест. → Все запросы идут из requestAnimationFrame.
 *   4. PointerLockControls обновляет свой isLocked СВОИМ слушателем, который
 *      может ещё не сработать, когда наш уже вызван. → Источник истины здесь
 *      document.pointerLockElement, а не кэш контрола.
 */

export type InputState = 'MENU' | 'LOADING' | 'PLAYING' | 'PAUSE' | 'INVENTORY';

/** Сколько должен продержаться захват, чтобы считаться настоящим */
const STABLE_LOCK_MS = 250;
/** Пауза между попытками захвата: перекрывает «остывание» Chrome */
const RETRY_MS = 220;
const MAX_LOCK_ATTEMPTS = 10;

export interface InputRouterDeps {
  /** Игра создана (можно запрашивать pointer lock) */
  hasGame(): boolean;
  /** Request mouse capture; Promise resolves false when the browser rejects it. */
  lock(): void | Promise<boolean>;
  /** Инвентарь открыт? */
  inventoryOpen(): boolean;
  closeInventory(): void;
  /** Меню открыто */
  menuOpen(): boolean;
  openMenu(screen: 'pause'): void;
  closeMenu(): void;
  /** Игровые оверлеи (HUD) — гасим в меню, показываем в игре */
  setGameUiVisible(visible: boolean): void;
  /** Non-modal click-to-capture hint for browsers that reject pointer lock. */
  setPointerHint(visible: boolean): void;
  /** Отладочные режимы (?autostart, ?shot…) — маршрутизация выключена */
  disabled(): boolean;
}

export class InputRouter {
  private state: InputState = 'MENU';
  /** Мы сами снимаем lock — следующий unlock не считается «игрок вышел» */
  private expectingUnlock = false;
  /** Хотим захват (и добиваемся его повторами) */
  private wantLock = false;
  private lockAttempts = 0;
  private retryTimer: number | null = null;
  private pointerHintTimer: number | null = null;
  /** Когда захват был реально получен */
  private lockAcquiredAt = 0;
  private loading = false;

  /** Последняя известная позиция и направление взгляда игрока */
  lastPos: [number, number, number] = [0, 0, 0];
  lookDir: [number, number] = [0, 0];

  /** Журнал переходов — для автотестов и разбора «почему не открылось» */
  readonly log: string[] = [];

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onLockChange: () => void;

  constructor(private readonly deps: InputRouterDeps) {
    this.onKeyDown = (e: KeyboardEvent) => this.handleKey(e);
    this.onLockChange = () => this.handleLockChange();
    // capture: мы должны видеть Esc раньше игровых обработчиков
    window.addEventListener('keydown', this.onKeyDown, true);
    document.addEventListener('pointerlockchange', this.onLockChange);
  }

  get current(): InputState {
    return this.state;
  }

  /** Обновляет данные движения для приоритета стриминга */
  notePlayerMotion(x: number, y: number, z: number, yaw: number): void {
    this.lastPos = [x, y, z];
    // Взгляд «вперёд» по YXZ-камере: yaw = 0 смотрит в −Z
    this.lookDir = [-Math.sin(yaw), -Math.cos(yaw)];
  }

  /** Перевод в игру после загрузки мира */
  startPlaying(): void {
    this.loading = false;
    this.state = 'PLAYING';
    this.deps.setPointerHint(false);
    this.deps.setGameUiVisible(true);
    if (this.deps.menuOpen()) this.deps.closeMenu();
    this.requestLock();
  }

  /** Enter LOADING; preserve a lock requested synchronously by the Play gesture. */
  beginLoading(preservePointerLock = false): void {
    this.loading = true;
    this.state = 'LOADING';
    this.deps.setPointerHint(false);
    this.stopLockAttempts();
    if (!preservePointerLock) this.releaseLock();
  }

  /** Вернулись в главное меню */
  toMenu(): void {
    this.loading = false;
    this.state = 'MENU';
    this.stopLockAttempts();
    this.releaseLock();
    this.deps.setPointerHint(false);
    this.deps.setGameUiVisible(false);
  }

  /**
   * Инвентарь открылся/закрылся НЕ через Esc (клавиша E, клик по сетке).
   * Роутер должен знать состояние, иначе следующий Esc «съест» нажатие.
   */
  noteInventoryChange(open: boolean): void {
    if (this.deps.disabled() || this.loading) return;
    if (open) {
      this.state = 'INVENTORY';
      this.deps.setPointerHint(false);
      this.stopLockAttempts();
      this.releaseLock();
    } else if (this.state === 'INVENTORY') {
      this.state = 'PLAYING';
      this.requestLock();
    }
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown, true);
    document.removeEventListener('pointerlockchange', this.onLockChange);
    this.stopLockAttempts();
  }

  // ---------------------------------------------------------------- внутреннее

  private note(msg: string): void {
    this.log.push(`${performance.now().toFixed(0)} ${msg}`);
    if (this.log.length > 60) this.log.shift();
  }

  /** Источник истины — сам документ, а не кэш PointerLockControls */
  private lockedNow(): boolean {
    return document.pointerLockElement !== null;
  }

  private releaseLock(): void {
    this.wantLock = false;
    if (this.lockedNow()) {
      this.expectingUnlock = true;
      document.exitPointerLock();
    }
  }

  private clearPointerHintTimer(): void {
    if (this.pointerHintTimer !== null) {
      window.clearTimeout(this.pointerHintTimer);
      this.pointerHintTimer = null;
    }
  }

  private schedulePointerHint(): void {
    this.clearPointerHintTimer();
    this.pointerHintTimer = window.setTimeout(() => {
      this.pointerHintTimer = null;
      if (this.wantLock && this.state === 'PLAYING' && !this.lockedNow()) this.deps.setPointerHint(true);
    }, 900);
  }

  private stopLockAttempts(): void {
    this.wantLock = false;
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.clearPointerHintTimer();
  }

  /**
   * Добиваемся захвата мыши. Попытки повторяются, потому что сразу после
   * exitPointerLock браузер их отклоняет, а ошибку не всегда сообщает.
   */
  private requestLock(): void {
    if (this.deps.disabled() || !this.deps.hasGame()) return;
    this.clearPointerHintTimer();
    this.deps.setPointerHint(false);
    if (this.lockedNow()) return;
    this.wantLock = true;
    this.lockAttempts = 0;
    this.schedulePointerHint();
    this.tryLock();
  }

  private tryLock(): void {
    if (!this.wantLock) return;
    if (this.lockedNow()) {
      this.wantLock = false;
      this.clearPointerHintTimer();
      this.deps.setPointerHint(false);
      return;
    }
    if (this.lockAttempts >= MAX_LOCK_ATTEMPTS) {
      this.note('lock: попытки исчерпаны');
      this.wantLock = false;
      this.clearPointerHintTimer();
      if (this.state === 'PLAYING') this.deps.setPointerHint(true);
      return;
    }
    this.lockAttempts++;
    // Через rAF: Chrome не даёт брать lock из обработчика клавиши, а двойной
    // кадр гарантирует, что жест «остыл» после закрытия меню.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!this.wantLock || this.lockedNow()) return;
        let request: void | Promise<boolean>;
        try {
          request = this.deps.lock();
        } catch {
          request = undefined;
        }
        this.schedulePointerHint();
        if (request && typeof request.then === 'function') {
          void request.then((locked) => {
            if (locked || this.lockedNow()) {
              this.deps.setPointerHint(false);
              return;
            }
            if (this.wantLock && this.state === 'PLAYING') this.deps.setPointerHint(true);
          }).catch(() => {
            if (this.wantLock && this.state === 'PLAYING' && !this.lockedNow()) this.deps.setPointerHint(true);
          });
        } else {
          // Older Pointer Lock implementations return void. A hint is cheap and
          // non-modal; a later pointerlockchange hides it if capture succeeds.
          window.setTimeout(() => {
            if (this.wantLock && this.state === 'PLAYING' && !this.lockedNow()) this.deps.setPointerHint(true);
          }, 800);
        }
        if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
        this.retryTimer = window.setTimeout(() => {
          this.retryTimer = null;
          this.tryLock();
        }, RETRY_MS);
      });
    });
  }

  private enterPause(): void {
    if (this.state === 'PAUSE') return;
    this.note('enterPause');
    this.state = 'PAUSE';
    this.deps.setPointerHint(false);
    this.stopLockAttempts();
    this.releaseLock();
    if (!this.deps.menuOpen()) this.deps.openMenu('pause');
    this.deps.setGameUiVisible(false);
  }

  private enterPlaying(): void {
    if (!this.deps.hasGame()) return;
    this.note('enterPlaying');
    this.state = 'PLAYING';
    this.deps.setPointerHint(false);
    if (this.deps.menuOpen()) this.deps.closeMenu();
    this.deps.setGameUiVisible(true);
    this.requestLock();
  }

  private handleKey(e: KeyboardEvent): void {
    if (e.code !== 'Escape') return;
    this.note(`key state=${this.state} loading=${this.loading} disabled=${this.deps.disabled()}`);
    if (this.deps.disabled()) return;
    // Единственный владелец Esc: гасим всплытие, чтобы игровые обработчики
    // (инвентарь, отладка) не перехватили клавишу вторыми.
    e.preventDefault();
    e.stopPropagation();

    if (this.loading) return;

    if (this.state === 'INVENTORY') {
      this.deps.closeInventory();
      this.state = 'PLAYING';
      this.deps.setGameUiVisible(true);
      this.requestLock();
      return;
    }
    if (this.state === 'PLAYING') {
      this.enterPause();
      return;
    }
    if (this.state === 'PAUSE') this.enterPlaying();
  }

  private handleLockChange(): void {
    const locked = this.lockedNow();
    this.note(
      `lockchange locked=${locked} state=${this.state} want=${this.wantLock} expecting=${this.expectingUnlock}`,
    );
    if (this.deps.disabled() || this.loading) return;

    if (locked) {
      this.clearPointerHintTimer();
      this.deps.setPointerHint(false);
      this.lockAcquiredAt = performance.now();
      this.expectingUnlock = false;
      this.wantLock = false;
      if (this.retryTimer !== null) {
        window.clearTimeout(this.retryTimer);
        this.retryTimer = null;
      }
      // Захват получен — если мы в паузе по ошибке, состояние не меняем:
      // пусть решает меню (игрок мог просто кликнуть по канвасу).
      return;
    }

    // Lock потерян.
    const stable = this.lockAcquiredAt > 0 && performance.now() - this.lockAcquiredAt > STABLE_LOCK_MS;
    if (this.expectingUnlock) {
      this.expectingUnlock = false;
      this.lockAcquiredAt = 0;
      return;
    }
    if (!stable) {
      // Захват не держался: это не «игрок вышел», а неудачная попытка
      // (в том числе после «остывания» Chrome). Продолжаем добиваться.
      this.lockAcquiredAt = 0;
      if (this.state === 'PLAYING' && !this.wantLock) this.requestLock();
      return;
    }
    this.lockAcquiredAt = 0;
    if (this.deps.inventoryOpen()) {
      this.state = 'INVENTORY';
      return;
    }
    if (this.state === 'PLAYING') this.enterPause();
  }
}
