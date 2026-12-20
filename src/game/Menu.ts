/**
 * МЕНЮ (Б-5): главное, выбор/создание мира, загрузка, пауза, настройки.
 *
 * Стиль: Minecraft — тёмные панели, пиксельный шрифт (Press Start 2P, OFL,
 * лежит в public/fonts — не с CDN, чтобы работало офлайн), каменные кнопки
 * с фаской, неоновый акцент ASKA.
 *
 * Почему DOM, а не WebGL-меню: меню — это интерфейс, а не сцена. DOM даёт
 * бесплатную доступность, масштабирование под DPI и не тратит ни одного
 * кадра рендера. Игровой WebGL-канвас просто остаётся под ним.
 */

import { PRESETS, TIER_LABEL, type GraphicsSettings, type QualityTier } from './Settings';
import { installUiTheme } from './uiTheme';
import { LOADING_TIPS, type LoadingProgressSnapshot } from './loadingProgress';
import { LoadingSandAnimation } from './LoadingSand';

export interface WorldEntry {
  /** Идентификатор файла сохранения */
  id: string;
  name: string;
  seed: number;
  /** Unix-время последнего сохранения */
  savedAt: number;
  /** Код сохранения (ASKA2....; ASKA1 принимается для старых миров) */
  code: string;
}

export type MenuScreen =
  | 'main'
  | 'worlds'
  | 'create'
  | 'loading'
  | 'pause'
  | 'settings'
  | 'controls';

export interface MenuCallbacks {
  onPlay(world: WorldEntry | null, opts: { newWorld: boolean; name: string; seed: number }): void;
  onSettingsChanged(s: GraphicsSettings): void;
  onResume(): void;
  onQuit(): void;
  loadWorlds(): WorldEntry[];
  saveWorld(entry: WorldEntry): void;
  deleteWorld(id: string): void;
  /** Текущие настройки (источник истины в движке) */
  getSettings(): GraphicsSettings;
  /** Диагностика для экрана настроек: автоопределение */
  autoDetect(): { tier: QualityTier; reason: string };
}

const css = /* css */ `
/* Font-face declarations and shared palette tokens live in uiTheme.ts. */
.aska-menu {
  position: fixed; inset: 0; z-index: 60;
  display: none; flex-direction: column;
  font-family: var(--ui-font-body);
  font-weight: 600;
  /* Handjet рисует глиф заметно ниже кегля: 15px читается как 8px.
     Базовый размер задан с поправкой. */
  font-size: 18px;
  color: var(--ui-text); letter-spacing: 0.5px;
  /* ПРОСЬБА: единый полупрозрачный цвет без градиентной заливки.
     За главным экраном, выбором/созданием мира и настройками видна
     3D-заставка; кнопки сохраняют собственные градиенты. */
  background: var(--ui-menu-scrim);
  overflow: hidden;
  image-rendering: pixelated;
}
/* Пауза и загрузка идут ПОВЕРХ игры/без заставки — им нужен плотный фон */
.aska-menu--solid { background: var(--ui-bg); }
.aska-menu.open { display: flex; }
/* Декоративный CSS-горизонт отключён: подложка остаётся однотонной. */
.aska-menu::before { content: none; }
.aska-menu__inner {
  position: relative; z-index: 1;
  flex: 1; display: flex; flex-direction: column; align-items: center;
  /* safe center: обычный center при содержимом выше контейнера
     выталкивает верх НАРУЖУ и обрезает его — заголовок «Настройки графики»
     уезжал за верхний край и до него было не доскроллить. */
  justify-content: safe center; padding: 24px; overflow-y: auto;
}
.aska-title {
  font-family: var(--ui-font-display);
  font-size: clamp(25px, 5vw, 55px); line-height: 1.1; margin: 0 0 6px;
  color: var(--ui-accent); text-shadow: 4px 4px 0 var(--ui-title-shadow), 0 0 30px var(--ui-title-glow);
  letter-spacing: 3px;
}
.aska-sub { font-family: var(--ui-font-display); color: var(--ui-text-subtle); font-size: clamp(14px, 1.4vw, 14px); margin-bottom: 30px; letter-spacing: 4px; }
.aska-btns { display: flex; flex-direction: column; gap: 12px; width: min(420px, 88vw); }
.aska-btns--wide { width: min(560px, 92vw); }
/* Настройки: ряды прокручиваются, кнопки навигации всегда на виду */
.aska-panel--tall {
  display: flex; flex-direction: column;
  max-height: calc(100vh - 48px); box-sizing: border-box;
}
.aska-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding-right: 6px; }
.aska-scroll::-webkit-scrollbar { width: 10px; }
.aska-scroll::-webkit-scrollbar-thumb { background: var(--ui-border); }
.aska-btns--sticky { position: sticky; bottom: 0; background: linear-gradient(180deg, transparent, var(--ui-surface) 30%); padding-top: 10px; }
/* Внутри панели кнопки идут во всю её ширину: иначе зелёная кнопка
   заканчивалась там, где начинались поля, и блок читался как лестница. */
.aska-panel .aska-btns { width: 100%; }
.aska-world__actions .aska-btn { width: auto; }
/* Подвал главного меню: приглушённая техническая строка, читаемая */
.aska-footer {
  position: absolute; left: 0; right: 0; bottom: 16px;
  display: flex; justify-content: center; align-items: baseline; gap: 4px;
  font-size: clamp(14px, 1.2vw, 15px); color: var(--ui-text-muted); letter-spacing: 1px;
  pointer-events: none;
}
.aska-footer__tier { color: var(--ui-accent); }
/* ВЕРСИЯ В УГЛУ. Просьба: в нижнем углу — версия, текущая «B-5».
   Отдельный абсолютный элемент, чтобы не ломал центрированный подвал. */
.aska-version {
  position: fixed; right: 14px; bottom: 10px; z-index: 2;
  font-family: var(--ui-font-body);
  font-size: clamp(14px, 1.2vw, 16px); letter-spacing: 1px;
  color: var(--ui-text); text-shadow: 0 1px 3px var(--ui-color-black), 0 0 8px var(--ui-shadow);
  pointer-events: none; user-select: none;
}
.aska-version b { color: var(--ui-accent); font-weight: 700; }
/* Тот же угол для оверлея «кликни, чтобы играть» (без меню) */
#lock-overlay .version {
  position: fixed; right: 14px; bottom: 10px;
  font-family: var(--ui-font-numeric); font-size: 14px;
  letter-spacing: 0.08em; color: var(--ui-text); opacity: 0.9;
  text-shadow: 0 1px 3px var(--ui-color-black); pointer-events: none; user-select: none;
}
#lock-overlay .version b { color: var(--ui-accent-bright); }
.aska-btn:focus-visible, .aska-seg button:focus-visible, .aska-input:focus-visible {
  outline: var(--ui-focus-ring); outline-offset: var(--ui-focus-offset);
}
.aska-btn {
  /* Все кнопки одной ширины даже внутри flex-строки: иначе «СОЗДАТЬ И ИГРАТЬ»
     и «НАЗАД» выходили разной длины и блок выглядел ступенькой. */
  width: 100%; box-sizing: border-box;
  font-family: inherit; font-size: clamp(15px, 1.6vw, 17px);
  padding: 15px 18px; cursor: pointer; color: var(--ui-text);
  background: linear-gradient(180deg, var(--ui-button-blue-start) 0%, var(--ui-button-blue-mid) 55%, var(--ui-button-blue-end) 100%);
  border: var(--ui-border-pixel) solid var(--ui-border-strong); border-radius: var(--ui-radius-none);
  box-shadow: inset var(--ui-border-pixel) var(--ui-border-pixel) 0 var(--ui-button-inset), inset calc(-1 * var(--ui-border-pixel)) calc(-1 * var(--ui-border-pixel)) 0 var(--ui-button-inset-dark), 0 4px 0 var(--ui-button-shadow);
  text-shadow: var(--ui-text-shadow);
  transition: transform 0.05s, filter 0.1s;
  text-align: center;
  image-rendering: pixelated;
}
.aska-btn:hover { filter: brightness(1.18); }
.aska-btn:active { transform: translateY(3px); box-shadow: inset var(--ui-border-pixel) var(--ui-border-pixel) 0 var(--ui-button-inset), 0 1px 0 var(--ui-button-shadow); }
.aska-btn--primary { background: linear-gradient(180deg, var(--ui-button-green-start) 0%, var(--ui-button-green-mid) 55%, var(--ui-button-green-end) 100%); }
.aska-btn--danger { background: linear-gradient(180deg, var(--ui-button-red-start) 0%, var(--ui-button-red-mid) 55%, var(--ui-button-red-end) 100%); }
.aska-btn--ghost { background: linear-gradient(180deg, var(--ui-button-ghost-start), var(--ui-button-ghost-end)); }
.aska-btn:disabled { opacity: 0.45; cursor: not-allowed; filter: grayscale(0.6); }
.aska-panel {
  width: min(760px, 94vw); background: var(--ui-surface);
  border: var(--ui-border-pixel) solid var(--ui-border); box-shadow: 0 0 0 var(--ui-border-pixel) var(--ui-border-strong), 0 20px 60px var(--ui-shadow);
  padding: 22px 26px 26px;
}
.aska-panel h2 { font-size: clamp(15px, 2vw, 19px); color: var(--ui-accent-blue); margin: 0 0 18px; letter-spacing: 2px; }
.aska-row {
  display: flex; align-items: center; justify-content: space-between;
  gap: 14px; padding: 11px 0; border-bottom: 1px dashed var(--ui-row-divider);
  font-size: clamp(14px, 1.3vw, 16px);
}
.aska-row:last-child { border-bottom: none; }
.aska-row label { color: var(--ui-text); }
.aska-row .val { color: var(--ui-accent); min-width: 74px; text-align: right; }
/* Кнопки-сегменты настроек тоже не должны ужиматься до 7px */
.aska-seg button { min-height: 34px; }
/* Заголовки панелей не обрезаем: держим их в потоке с отступом */
.aska-panel h2 { position: static; }
input[type=range].aska-range {
  -webkit-appearance: none; width: 200px; height: 12px; background: var(--ui-slider-track);
  border: var(--ui-border-pixel) solid var(--ui-border-strong); cursor: pointer;
}
input[type=range].aska-range::-webkit-slider-thumb {
  -webkit-appearance: none; width: 16px; height: 22px; background: var(--ui-slider-thumb);
  border: var(--ui-border-pixel) solid var(--ui-border-strong); cursor: pointer;
}
.aska-seg { display: flex; gap: 6px; }
.aska-seg button {
  font-family: inherit; font-size: clamp(13px, 1.1vw, 14px); padding: 8px 12px; cursor: pointer;
  background: var(--ui-surface-raised); color: var(--ui-text-muted); border: var(--ui-border-pixel) solid var(--ui-border-strong);
  box-shadow: inset 1px 1px 0 var(--ui-button-inset-soft);
}
.aska-seg button.on, .aska-seg button[aria-pressed='true'] { background: var(--ui-selected); color: var(--ui-text); }
.aska-seg button:disabled { opacity: 0.45; color: var(--ui-disabled); cursor: not-allowed; filter: grayscale(0.6); }
.aska-form {
  display: grid; grid-template-columns: 120px 1fr; gap: 14px 18px;
  align-items: center;
}
.aska-label { color: var(--ui-text); font-size: clamp(14px, 1.3vw, 16px); }
.aska-field { display: flex; gap: 10px; align-items: stretch; min-width: 0; }
.aska-field .aska-input { min-width: 0; }
.aska-field--seed .aska-input { flex: 1 1 160px; }
.aska-dice { width: auto; flex: 0 0 auto; padding: 12px 16px; font-size: clamp(14px, 1.2vw, 15px); }
@media (max-width: 640px) {
  .aska-form { grid-template-columns: 1fr; gap: 6px 0; }
  .aska-label { margin-top: 8px; }
}
.aska-worlds { display: flex; flex-direction: column; gap: 10px; max-height: 46vh; overflow-y: auto; }
.aska-world {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 13px 15px; background: var(--ui-surface-raised); border: var(--ui-border-pixel) solid var(--ui-border);
  font-size: clamp(14px, 1.2vw, 16px);
}
.aska-world:hover, .aska-world:focus-within { border-color: var(--ui-accent-blue); }
.aska-world__meta { color: var(--ui-text-subtle); font-size: 0.85em; margin-top: 6px; }
.aska-world__actions { display: flex; gap: 6px; flex-shrink: 0; z-index: 2; }
.aska-world__actions button { padding: 8px 11px; }
.aska-input {
  /* line-height: normal обрезал текст внутри поля (17 > 12) — поле ввода
     выглядело «срезанным» и сверху, и снизу. */
  line-height: 1.5;
  font-family: inherit; font-size: clamp(14px, 1.3vw, 16px);
  background: var(--ui-surface-input); color: var(--ui-text); border: 2px solid var(--ui-border); padding: 12px;
  width: 100%; box-sizing: border-box;
}
.aska-hint { color: var(--ui-text-muted); font-size: clamp(14px, 1.1vw, 15px); line-height: 1.9; margin-top: 16px; }
.aska-loadbar {
  width: min(560px, 86vw); height: 22px; background: var(--ui-surface-input); border: var(--ui-border-pixel) solid var(--ui-border);
  margin: 22px 0 10px; box-shadow: inset 0 0 0 var(--ui-border-pixel) var(--ui-loadbar-bg-shadow);
}
.aska-loadbar > i { display: block; height: 100%; width: 0%; background: linear-gradient(90deg, var(--ui-loadbar-fill-start), var(--ui-loadbar-fill-end)); transition: width 0.2s; }
.aska-loadtext { color: var(--ui-accent-blue); font-size: clamp(14px, 1.3vw, 16px); }
.aska-tip { color: var(--ui-text-muted); font-size: clamp(14px, 1.1vw, 15px); margin-top: 18px; text-align: center; line-height: 2; }
.aska-loading-layout {
  width: min(1320px, 96vw); display: grid;
  grid-template-columns: minmax(310px, .82fr) minmax(340px, 1.18fr);
  align-items: center; gap: clamp(22px, 4vw, 64px); box-sizing: border-box;
  padding: clamp(16px, 3vw, 40px); border: 1px solid var(--ui-loading-panel-border);
  background: var(--ui-loading-panel-bg); box-shadow: 0 18px 64px var(--ui-loading-panel-shadow);
}
.aska-loading-copy { min-width: 0; display: flex; flex-direction: column; align-items: stretch; }
.aska-loading-copy .aska-title { text-align: left; margin-bottom: 10px; }
.aska-loading-subtitle { color: var(--ui-text-muted); font-size: clamp(14px, 1.1vw, 16px); line-height: 1.5; }
.aska-loading-progress-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin-top: 28px; }
.aska-loading-percent { color: var(--ui-accent); font: 20px var(--ui-font-numeric); white-space: nowrap; }
.aska-loading-copy .aska-loadbar { width: 100%; box-sizing: border-box; margin: 8px 0 12px; }
.aska-loading-stage { min-height: 3em; color: var(--ui-accent-blue); font-size: clamp(15px, 1.3vw, 18px); line-height: 1.5; }
.aska-loading-counters { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 6px 14px; margin-top: 12px; }
.aska-loading-counter { display: flex; justify-content: space-between; gap: 8px; padding: 5px 7px; border-bottom: 1px solid var(--ui-loading-counter-border); color: var(--ui-text-muted); font-size: clamp(13px, 1vw, 15px); }
.aska-loading-counter b { color: var(--ui-text-strong); font-family: var(--ui-font-numeric); font-weight: 500; }
.aska-loading-tip { display: flex; align-items: center; min-height: 3.2em; margin-top: 16px; color: var(--ui-text); font-size: clamp(14px, 1.1vw, 16px); line-height: 1.55; }
.aska-loading-hotkeys { color: var(--ui-text-muted); font-size: clamp(12px, .95vw, 14px); line-height: 1.8; }
.aska-loading-map-card { min-width: 0; padding: clamp(14px, 2vw, 24px); border: 1px solid var(--ui-loading-map-border); background: var(--ui-loading-map-bg); }
.aska-loading-map-title { margin: 0 0 6px; color: var(--ui-text-strong); font-size: clamp(15px, 1.2vw, 18px); letter-spacing: 1px; }
.aska-loading-map-caption { min-height: 2.8em; color: var(--ui-text-muted); font-size: clamp(12px, .9vw, 14px); line-height: 1.4; }
.aska-loading-sand {
  display: block; width: min(100%, 560px); aspect-ratio: 1.28 / 1;
  margin: 12px auto 16px; border: 1px solid var(--ui-loading-canvas-border);
  background: var(--ui-loading-canvas); image-rendering: pixelated; image-rendering: crisp-edges;
}
.aska-loading-sand:focus-visible { outline: var(--ui-focus-ring); outline-offset: 3px; }
.aska-loading-legend { display: flex; flex-wrap: wrap; gap: 7px 13px; color: var(--ui-text-muted); font-size: clamp(11px, .82vw, 13px); }
.aska-loading-legend span { display: inline-flex; align-items: center; gap: 6px; }
.aska-loading-legend i { width: 10px; height: 10px; box-sizing: border-box; border: 1px solid var(--ui-loading-legend-border); display: inline-block; flex: 0 0 auto; }
.aska-loading-biome-legend { margin: 0 0 10px; }
.aska-loading-biome-legend i { background: var(--legend-biome); }
.aska-loading-state-legend { padding-top: 8px; border-top: 1px solid var(--ui-loading-divider); }
.aska-loading-state-legend .legend-pending { background: transparent; border-style: dashed; border-color: var(--ui-loading-state-pending); }
.aska-loading-state-legend .legend-generating { background: var(--ui-biome-desert); border-color: var(--ui-accent); box-shadow: 0 0 6px var(--ui-biome-desert); }
.aska-loading-state-legend .legend-mesh-ready { background: transparent; border: 2px solid var(--ui-accent); }
.aska-loading-state-legend .legend-applied { background: var(--ui-loading-state-applied-bg); border-color: var(--ui-loading-state-applied-border); position: relative; }
.aska-loading-state-legend .legend-applied::after { content: '✓'; position: absolute; top: -3px; left: 0; color: var(--ui-loading-state-applied-text); font: 8px/1 sans-serif; }
.aska-loading-state-legend .legend-failed { background: repeating-linear-gradient(135deg, var(--ui-loading-state-failed-bg) 0 2px, var(--ui-loading-state-failed-base) 2px 4px); border-color: var(--ui-loading-state-failed-border); }
.aska-loading-error { max-width: 800px; color: var(--ui-danger); margin-top: 10px; line-height: 1.6; }
@media (max-width: 820px) {
  .aska-loading-layout { grid-template-columns: 1fr; width: min(700px, 96vw); gap: 18px; padding: 16px; }
  .aska-loading-map-card { padding: 12px; }
  .aska-loading-sand { width: min(100%, 560px); }
}
@media (max-width: 480px) {
  .aska-loading-layout { padding: 12px; gap: 12px; }
  .aska-loading-copy .aska-title { font-size: 28px; }
  .aska-loading-counters { gap: 4px; }
  .aska-loading-map-card { padding: 9px; }
}
@media (prefers-reduced-motion: reduce) {
  .aska-loadbar > i { transition: none; }
}
.aska-close { position: absolute; top: 18px; right: 18px; }
/* Пиксельная «иконка» блока для списка миров */
.aska-blockicon { width: 34px; height: 34px; flex-shrink: 0; image-rendering: pixelated; border: var(--ui-border-pixel) solid var(--ui-border-strong); }
`;

let menuControlId = 0;

function setSegmentState(button: HTMLButtonElement, pressed: boolean): void {
  button.type = 'button';
  button.setAttribute('aria-pressed', String(pressed));
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class Menu {
  private root: HTMLDivElement;
  private inner: HTMLDivElement;
  private cb: MenuCallbacks;
  private screen: MenuScreen = 'main';
  private loaded = false;
  /** Открыто из паузы? Тогда «Настройки» возвращаются в паузу и фон плотный. */
  private fromPause = false;
  /** Заставка (MenuBackdrop) сейчас видна за меню? */
  private backdropOn = false;
  private versionEl: HTMLElement | null = null;
  /** Elements on the live loading screen; all updates are event/snapshot driven. */
  private loadBar: HTMLElement | null = null;
  private loadBarFill: HTMLElement | null = null;
  private loadText: HTMLElement | null = null;
  private loadingPercent: HTMLElement | null = null;
  private loadingTip: HTMLElement | null = null;
  private loadingSandCanvas: HTMLCanvasElement | null = null;
  private loadingSand: LoadingSandAnimation | null = null;
  private loadingCounters = new Map<string, HTMLElement>();
  private lastLoadingTip = '';
  private loadingTitle = 'Создаём мир';

  constructor(cb: MenuCallbacks) {
    this.cb = cb;
    installUiTheme(document);
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);

    this.root = document.createElement('div');
    this.root.className = 'aska-menu';
    this.inner = el('div', 'aska-menu__inner');
    this.root.appendChild(this.inner);
    // Версия — в правом нижнем углу, на всех экранах меню (кроме загрузки:
    // там своя строка прогресса и версия просто мешает)
    const ver = el('div', 'aska-version');
    ver.innerHTML = 'ASKA <b>0.0.0.6</b>';
    this.versionEl = ver;
    this.root.appendChild(ver);
    document.body.appendChild(this.root);
  }

  get isOpen(): boolean {
    return this.root.classList.contains('open');
  }

  open(screen: MenuScreen = 'main'): void {
    this.root.classList.add('open');
    this.show(screen);
  }

  close(): void {
    this.root.classList.remove('open');
    this.setBackdrop(false);
    if (this.screen === 'loading') this.clear(); // drop the loading DOM/map when play begins
  }

  /**
   * Сообщить меню, крутится ли за ним 3D-заставка. true — экраны main/
   * worlds/create/controls/settings получают полупрозрачный фон (заставку
   * видно), false — плотный фон (поверх игры или когда заставки нет).
   */
  setBackdrop(on: boolean): void {
    this.backdropOn = on;
    this.applyBackdropClass();
  }

  private applyBackdropClass(): void {
    // Пауза всегда поверх игры: заставки там нет, фон обязан быть плотным.
    const solid = this.screen === 'pause' || this.screen === 'loading' || !this.backdropOn;
    this.root.classList.toggle('aska-menu--solid', solid);
    if (this.versionEl) this.versionEl.style.display = this.screen === 'loading' ? 'none' : '';
  }

  /** Show the animated loading layout before any asynchronous storage work. */
  showLoading(title = 'Создаём мир'): void {
    this.loadingTitle = title;
    this.open('loading');
    this.root.dataset.loadingPhase = 'reading';
    if (this.loadText) this.loadText.textContent = 'Подготовка мира · чтение сохранения';
    if (this.loadingPercent) this.loadingPercent.textContent = '0%';
  }

  /** Update counters and the biome-sand visual from real ChunkManager snapshots. */
  updateLoading(snapshot: LoadingProgressSnapshot): void {
    if (!this.loadBar || !this.loadBarFill || !this.loadText || !this.loadingPercent) return;
    this.loadingSand?.update(snapshot);
    this.root.dataset.loadingPhase = snapshot.phase;
    this.loadText.textContent = snapshot.phaseLabel;
    this.loadingPercent.textContent = `${snapshot.percent}%`;
    this.loadBarFill.style.width = `${snapshot.percent}%`;
    this.loadBar.setAttribute('aria-valuenow', String(snapshot.percent));
    this.loadBar.setAttribute('aria-valuetext', `${snapshot.percent}% · ${snapshot.phaseLabel}`);

    const values: Record<string, string> = {
      planned: snapshot.planned ? String(snapshot.planned) : '—',
      pending: String(snapshot.pending),
      inflight: String(snapshot.inflight),
      workerCompleted: String(snapshot.workerCompleted),
      applied: `${snapshot.applied}/${snapshot.planned || 0}`,
      failed: String(snapshot.failed),
      retries: String(snapshot.retries),
      safe: `${snapshot.safeApplied}/${snapshot.safePlanned || 0}`,
    };
    for (const [key, value] of Object.entries(values)) {
      const target = this.loadingCounters.get(key);
      if (target) target.textContent = value;
    }
    if (this.loadingTip && snapshot.tip && snapshot.tip !== this.lastLoadingTip) {
      this.lastLoadingTip = snapshot.tip;
      this.loadingTip.textContent = snapshot.tip;
    }
  }

  /** Legacy convenience retained for small callers that only have a fraction. */
  setLoading(fraction: number, text?: string, tip?: string): void {
    const percent = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
    if (this.loadBar && this.loadBarFill) {
      this.loadBarFill.style.width = `${percent}%`;
      this.loadBar.setAttribute('aria-valuenow', String(percent));
    }
    if (this.loadText && text) this.loadText.textContent = text;
    if (this.loadingTip && tip) this.loadingTip.textContent = tip;
  }

  private clear(): void {
    const sandCanvas = this.loadingSandCanvas;
    this.loadingSand?.dispose();
    this.loadingSand = null;
    if (sandCanvas) {
      sandCanvas.dataset.sandOwnerCleared = 'true';
      this.root.dataset.loadingSandDisposed = sandCanvas.dataset.sandDisposed ?? 'false';
      this.root.dataset.loadingSandRunning = sandCanvas.dataset.sandRunning ?? 'false';
      this.root.dataset.loadingSandOwnerCleared = sandCanvas.dataset.sandOwnerCleared;
    }
    this.loadingSandCanvas = null;
    this.inner.innerHTML = '';
    // Сброс прокрутки: при переходе с длинного экрана (настройки) новый
    // экран открывался уже прокрученным, и его заголовок был за кадром.
    this.inner.scrollTop = 0;
    this.loadBar = null;
    this.loadBarFill = null;
    this.loadText = null;
    this.loadingPercent = null;
    this.loadingTip = null;
    this.loadingCounters.clear();
    this.lastLoadingTip = '';
  }

  private show(screen: MenuScreen): void {
    if (screen === 'pause') this.fromPause = true;
    else if (screen === 'main' || screen === 'worlds' || screen === 'create') this.fromPause = false;
    this.screen = screen;
    this.applyBackdropClass();
    this.clear();
    if (screen === 'main') this.renderMain();
    else if (screen === 'worlds') this.renderWorlds();
    else if (screen === 'create') this.renderCreate();
    else if (screen === 'loading') this.renderLoading();
    else if (screen === 'pause') this.renderPause();
    else if (screen === 'settings') this.renderSettings();
    else if (screen === 'controls') this.renderControls();
  }

  // ---------------------------------------------------------------- главное
  private renderMain(): void {
    const title = el('h1', 'aska-title', 'ASKA');
    const sub = el('div', 'aska-sub', 'ASH & SPARK');
    const btns = el('div', 'aska-btns');

    const play = el('button', 'aska-btn aska-btn--primary', 'ИГРАТЬ');
    play.onclick = () => this.show('worlds');
    const settings = el('button', 'aska-btn', 'НАСТРОЙКИ');
    settings.onclick = () => this.show('settings');
    const controls = el('button', 'aska-btn', 'УПРАВЛЕНИЕ');
    controls.onclick = () => this.show('controls');
    const quit = el('button', 'aska-btn aska-btn--ghost', 'ВЫЙТИ');
    quit.onclick = () => {
      // В браузере «выйти» = закрыть вкладку; честно сообщаем
      this.close();
      window.close();
      document.getElementById('app')?.classList.add('hidden');
    };

    btns.append(play, settings, controls, quit);
    this.inner.append(title, sub, btns);
    this.inner.append(this.graphicsFooter());
  }

  /**
   * Подвал главного меню: одной строкой — что сейчас за графика.
   * Было: «Определено: Низкое (browser WARP…)» — сырой текст драйвера на
   * пол-экрана, который ничего не говорит игроку. Стало: пресет + разрешение
   * сцены относительно экрана + апскейлер, то есть ровно те три вещи,
   * которые влияют на картинку и FPS.
   */
  private graphicsFooter(): HTMLElement {
    const wrap = el('div', 'aska-footer');
    const s = this.cb.getSettings();
    const tier = TIER_LABEL[s.tier] ?? s.tier;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const upK = s.upscaler === 'off' ? 1 : s.upscaleRatio;
    const w = Math.round(window.innerWidth * dpr * s.renderScale * upK);
    const h = Math.round(window.innerHeight * dpr * s.renderScale * upK);
    const outW = Math.round(window.innerWidth * dpr);
    const outH = Math.round(window.innerHeight * dpr);
    const scale =
      s.upscaler === 'off'
        ? `нативно ${outW}×${outH}`
        : `${s.upscaler === 'fsr3' ? 'FSR 3.1' : 'FSR 1'} ${w}×${h} → ${outW}×${outH}`;
    wrap.append(el('span', 'aska-footer__tier', tier), el('span', undefined, ` · ${scale}`));
    return wrap;
  }

  // ---------------------------------------------------------------- миры
  private renderWorlds(): void {
    const panel = el('div', 'aska-panel');
    panel.append(el('h2', undefined, 'ВЫБОР МИРА'));

    const list = el('div', 'aska-worlds');
    const worlds = this.cb.loadWorlds();
    if (worlds.length === 0) {
      list.append(el('div', 'aska-hint', 'Сохранённых миров нет. Создайте новый.'));
    }
    for (const w of worlds) {
      const row = el('div', 'aska-world');
      const left = el('div');
      const name = el('div', undefined, w.name);
      const date = new Date(w.savedAt).toLocaleString('ru-RU');
      const meta = el('div', 'aska-world__meta', `сид ${w.seed} · ${date}`);
      left.append(name, meta);

      const actions = el('div', 'aska-world__actions');
      const play = el('button', 'aska-btn aska-btn--primary', 'ИГРАТЬ');
      play.style.padding = '8px 12px';
      play.onclick = () =>
        this.cb.onPlay(w, { newWorld: false, name: w.name, seed: w.seed });
      const del = el('button', 'aska-btn aska-btn--danger', 'УДАЛИТЬ');
      del.style.padding = '8px 12px';
      del.onclick = () => {
        if (!confirm(`Удалить мир «${w.name}»? Это навсегда.`)) return;
        this.cb.deleteWorld(w.id);
        this.show('worlds');
      };
      actions.append(play, del);
      row.append(left, actions);
      list.append(row);
    }
    panel.append(list);

    const btns = el('div', 'aska-btns');
    btns.style.marginTop = '18px';
    const create = el('button', 'aska-btn aska-btn--primary', 'СОЗДАТЬ НОВЫЙ МИР');
    create.onclick = () => this.show('create');
    const importBtn = el('button', 'aska-btn aska-btn--ghost', 'ЗАГРУЗИТЬ КОД СОХРАНЕНИЯ');
    importBtn.onclick = () => this.importCode();
    const back = el('button', 'aska-btn aska-btn--ghost', 'НАЗАД');
    back.onclick = () => this.show('main');
    btns.append(create, importBtn, back);
    panel.append(btns);
    this.inner.append(panel);
  }

  /** Импорт кода сохранения из файла .txt или буфера обмена */
  private importCode(): void {
    const panel = el('div', 'aska-panel');
    panel.append(el('h2', undefined, 'ЗАГРУЗИТЬ МИР ПО КОДУ'));
    const ta = el('textarea', 'aska-input') as HTMLTextAreaElement;
    ta.rows = 7;
    ta.placeholder = 'ASKA2.… (старые ASKA1 тоже поддерживаются)';
    panel.append(ta);
    const btns = el('div', 'aska-btns');
    btns.style.marginTop = '14px';
    const go = el('button', 'aska-btn aska-btn--primary', 'ЗАГРУЗИТЬ');
    go.onclick = () => {
      const code = ta.value.trim();
      if (!code) return;
      this.cb.onPlay(
        { id: `imported-${Date.now()}`, name: 'Импортированный мир', seed: 0, savedAt: Date.now(), code },
        { newWorld: false, name: 'Импорт', seed: 0 },
      );
    };
    const file = el('button', 'aska-btn aska-btn--ghost', 'ВЫБРАТЬ ФАЙЛ .TXT');
    file.onclick = () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.txt,text/plain';
      input.onchange = async () => {
        const f = input.files?.[0];
        if (!f) return;
        ta.value = (await f.text()).trim();
      };
      input.click();
    };
    const back = el('button', 'aska-btn aska-btn--ghost', 'НАЗАД');
    back.onclick = () => this.show('worlds');
    btns.append(go, file, back);
    panel.append(btns);
    this.clear();
    this.inner.append(panel);
  }

  // ---------------------------------------------------------------- создание
  private renderCreate(): void {
    const panel = el('div', 'aska-panel');
    panel.append(el('h2', undefined, 'НОВЫЙ МИР'));

    // Поле и подпись — по одной сетке: подписи слева одной колонкой, поля
    // справа одной ширины. Раньше «Название» было 320 px, «Сид» 220 px, а
    // кнопки — во всю панель, и блок читался как лестница.
    const grid = el('div', 'aska-form');
    const nameInput = el('input', 'aska-input') as HTMLInputElement;
    nameInput.value = `Мир ${new Date().toLocaleDateString('ru-RU')}`;
    nameInput.maxLength = 40;
    const seedInput = el('input', 'aska-input') as HTMLInputElement;
    seedInput.value = String(Math.floor(Math.random() * 1e6));
    seedInput.inputMode = 'numeric';
    const reroll = el('button', 'aska-btn aska-btn--ghost aska-dice', 'СЛУЧАЙНЫЙ');
    reroll.title = 'Сгенерировать новый сид';
    reroll.onclick = () => {
      seedInput.value = String(Math.floor(Math.random() * 1e6));
      seedInput.focus();
    };
    const nameField = el('div', 'aska-field');
    nameField.append(nameInput);
    const seedField = el('div', 'aska-field aska-field--seed');
    seedField.append(seedInput, reroll);
    const nameLabel = el('label', 'aska-label', 'Название');
    nameLabel.htmlFor = 'aska-world-name';
    nameInput.id = 'aska-world-name';
    const seedLabel = el('label', 'aska-label', 'Сид');
    seedLabel.htmlFor = 'aska-world-seed';
    seedInput.id = 'aska-world-seed';
    grid.append(nameLabel, nameField, seedLabel, seedField);
    panel.append(grid);

    const btns = el('div', 'aska-btns');
    btns.style.marginTop = '18px';
    const create = el('button', 'aska-btn aska-btn--primary', 'СОЗДАТЬ И ИГРАТЬ');
    create.onclick = () => {
      const seed = Number(seedInput.value) || Math.floor(Math.random() * 1e6);
      this.cb.onPlay(null, {
        newWorld: true,
        name: nameInput.value.trim() || 'Новый мир',
        seed,
      });
    };
    const back = el('button', 'aska-btn aska-btn--ghost', 'НАЗАД');
    back.onclick = () => this.show('worlds');
    btns.append(create, back);
    panel.append(btns);
    this.inner.append(panel);
  }

  // ---------------------------------------------------------------- загрузка
  private renderLoading(): void {
    delete this.root.dataset.loadingSandDisposed;
    delete this.root.dataset.loadingSandRunning;
    delete this.root.dataset.loadingSandOwnerCleared;
    const layout = el('section', 'aska-loading-layout');
    const copy = el('div', 'aska-loading-copy');
    copy.append(el('h1', 'aska-title', 'ASKA'));
    copy.append(el('div', 'aska-loading-subtitle', this.loadingTitle));

    const progressHead = el('div', 'aska-loading-progress-head');
    const barLabel = el('span', 'aska-loading-subtitle', 'Оценка подготовки начальной области');
    const percent = el('span', 'aska-loading-percent', '0%');
    this.loadingPercent = percent;
    progressHead.append(barLabel, percent);
    const bar = el('div', 'aska-loadbar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', 'Подготовка мира');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-valuenow', '0');
    const fill = el('i');
    fill.setAttribute('aria-hidden', 'true');
    bar.append(fill);
    this.loadBar = bar;
    this.loadBarFill = fill;
    const stage = el('div', 'aska-loading-stage', 'Подготовка мира · чтение сохранения');
    stage.setAttribute('role', 'status');
    stage.setAttribute('aria-live', 'polite');
    this.loadText = stage;
    const counters = el('div', 'aska-loading-counters');
    const counterDefs: Array<[string, string]> = [
      ['planned', 'Целевые колонки'],
      ['pending', 'В очереди'],
      ['inflight', 'В worker'],
      ['workerCompleted', 'Mesh готов'],
      ['applied', 'Применено'],
      ['failed', 'Ошибки'],
      ['retries', 'Повторы'],
      ['safe', 'Безопасная зона'],
    ];
    for (const [key, label] of counterDefs) {
      const row = el('div', 'aska-loading-counter');
      row.dataset.loadingCounter = key;
      row.append(el('span', undefined, label));
      const value = el('b', undefined, key === 'planned' || key === 'applied' || key === 'safe' ? '—' : '0');
      row.append(value);
      this.loadingCounters.set(key, value);
      counters.append(row);
    }
    const tip = el('div', 'aska-loading-tip', LOADING_TIPS[0]);
    this.loadingTip = tip;
    const hotkeys = el(
      'div',
      'aska-loading-hotkeys',
      'WASD — движение · Space — прыжок · Ctrl — бег · F — полёт\nE — инвентарь · ЛКМ/ПКМ — добыча/использование · 1–9/колесо — слот\nEsc — пауза · H — справка',
    );
    hotkeys.style.whiteSpace = 'pre-line';
    hotkeys.setAttribute('aria-label', 'Игровые клавиши и управление');
    copy.append(progressHead, bar, stage, counters, tip, hotkeys);

    const mapCard = el('div', 'aska-loading-map-card');
    mapCard.append(el('h2', 'aska-loading-map-title', 'ПЕСОК МИРА'));
    mapCard.append(el('div', 'aska-loading-map-caption', 'Потоки показывают реальные состояния worker и mesh-ready; постоянная куча растёт только по колонкам, фактически применённым в мир. Проценты и счётчики не выводятся из анимации.'));
    const sand = el('canvas', 'aska-loading-sand') as HTMLCanvasElement;
    sand.setAttribute('role', 'img');
    sand.setAttribute('aria-label', 'Песчаная анимация загрузки. Ожидание реальных статусов колонок.');
    sand.dataset.sandDisposed = 'false';
    this.loadingSandCanvas = sand;
    const biomeLegend = el('div', 'aska-loading-legend aska-loading-biome-legend');
    const biomeDefs: Array<[string, string]> = [
      ['var(--ui-biome-temperate)', 'трава / лес'],
      ['var(--ui-biome-taiga)', 'тайга'],
      ['var(--ui-biome-desert)', 'пустыня'],
      ['var(--ui-biome-savanna)', 'саванна'],
      ['var(--ui-biome-asian)', 'азиатский край'],
      ['var(--ui-biome-rainbow)', 'радужный край'],
      ['var(--ui-biome-stone)', 'камень'],
      ['var(--ui-biome-snow)', 'снег'],
      ['var(--ui-biome-sand)', 'песок'],
      ['var(--ui-biome-water)', 'вода'],
    ];
    for (const [color, label] of biomeDefs) {
      const item = el('span');
      const swatch = el('i');
      swatch.style.setProperty('--legend-biome', color);
      item.append(swatch, el('span', undefined, label));
      biomeLegend.append(item);
    }
    const stateLegend = el('div', 'aska-loading-legend aska-loading-state-legend');
    for (const [cls, label] of [
      ['legend-pending', 'в очереди'],
      ['legend-generating', 'поток worker'],
      ['legend-mesh-ready', 'mesh готов'],
      ['legend-applied', 'слой applied'],
      ['legend-failed', 'ошибка'],
    ] as const) {
      const item = el('span');
      item.append(el('i', cls), el('span', undefined, label));
      stateLegend.append(item);
    }
    mapCard.append(sand, biomeLegend, stateLegend);
    layout.append(copy, mapCard);
    this.inner.append(layout);
    this.loadingSand = new LoadingSandAnimation(sand);
  }

  // ---------------------------------------------------------------- пауза
  private renderPause(): void {
    const panel = el('div', 'aska-panel');
    panel.style.width = 'min(420px, 92vw)';
    panel.append(el('h2', undefined, 'ПАУЗА'));
    const btns = el('div', 'aska-btns');
    const resume = el('button', 'aska-btn aska-btn--primary', 'ПРОДОЛЖИТЬ');
    resume.onclick = () => this.cb.onResume();
    const settings = el('button', 'aska-btn', 'НАСТРОЙКИ');
    settings.onclick = () => this.show('settings');
    const save = el('button', 'aska-btn', 'СОХРАНИТЬ МИР');
    const saveLabel = 'СОХРАНИТЬ МИР';
    save.onclick = () => {
      this.quickSave();
      // Отклик обязателен: без него игрок жмёт ещё раз и не понимает,
      // сохранилось ли вообще (в браузере файл мог уйти в «Загрузки» молча).
      save.textContent = 'СОХРАНЕНО ✓';
      save.disabled = true;
      setTimeout(() => {
        save.textContent = saveLabel;
        save.disabled = false;
      }, 1400);
    };
    const quit = el('button', 'aska-btn aska-btn--danger', 'ВЫЙТИ В МЕНЮ');
    quit.onclick = () => this.cb.onQuit();
    btns.append(resume, settings, save, quit);
    panel.append(btns);
    this.inner.append(panel);
    // Фокус на «Продолжить»: Enter после Esc возвращает в игру, как в MC.
    requestAnimationFrame(() => resume.focus());
  }

  /** Быстрое сохранение: пишет код в файл и в список миров */
  private quickSave(): void {
    const w = (this as unknown as { currentWorld?: WorldEntry }).currentWorld;
    if (!w) return;
    this.cb.saveWorld(w);
    // Скачать .txt — требование «сохранение файлом»
    const blob = new Blob([`# ASKA save code. Не редактировать вручную.\n${w.code}\n`], {
      type: 'text/plain',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${w.name.replace(/[^\wа-яА-Я -]/g, '') || 'aska'}.aska.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  setCurrentWorld(w: WorldEntry): void {
    (this as unknown as { currentWorld?: WorldEntry }).currentWorld = w;
  }

  // ---------------------------------------------------------------- настройки
  private renderSettings(): void {
    const s = this.cb.getSettings();
    const panel = el('div', 'aska-panel aska-panel--tall');
    panel.append(el('h2', undefined, 'НАСТРОЙКИ ГРАФИКИ'));
    // Ряды — в прокручиваемой области: экран настроек длиннее любого
    // разумного окна, а кнопка «НАЗАД» должна остаться доступной.
    const scrollBox = el('div', 'aska-scroll');

    // --- пресет ---
    const tierRow = el('div', 'aska-row');
    tierRow.append(el('label', undefined, 'Пресет'));
    const seg = el('div', 'aska-seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Пресет графики');
    (['low', 'medium', 'high', 'ultra'] as QualityTier[]).forEach((t) => {
      const b = el('button', s.tier === t ? 'on' : '', TIER_LABEL[t]);
      setSegmentState(b, s.tier === t);
      b.onclick = () => {
        const ns = { ...s, ...PRESETS[t], tier: t, upscaler: s.upscaler };
        this.cb.onSettingsChanged(ns);
        this.show('settings');
      };
      seg.append(b);
    });
    tierRow.append(seg);
    scrollBox.append(tierRow);

    // --- дальность ---
    scrollBox.append(
      this.slider('Дальность прорисовки', s.renderDistance, 2, 10, 1, (v) => {
        this.cb.onSettingsChanged({ ...s, renderDistance: v });
      }, (v) => `${v} чанк.`),
    );

    // --- разрешение рендера ---
    scrollBox.append(
      this.slider('Разрешение рендера', Math.round(s.renderScale * 100), 50, 100, 5, (v) => {
        this.cb.onSettingsChanged({ ...s, renderScale: v / 100 });
      }, (v) => `${v}%`),
    );

    // --- SSGI ---
    const giRow = el('div', 'aska-row');
    giRow.append(el('label', undefined, 'Непрямой свет (SSGI)'));
    const giSeg = el('div', 'aska-seg');
    giSeg.setAttribute('role', 'group');
    giSeg.setAttribute('aria-label', 'Качество непрямого света');
    (['off', 'low', 'medium', 'high'] as const).forEach((k) => {
      const b = el('button', s.ssgi === k ? 'on' : '', k === 'off' ? 'ВЫКЛ' : k.toUpperCase());
      setSegmentState(b, s.ssgi === k);
      b.onclick = () => {
        this.cb.onSettingsChanged({ ...s, ssgi: k });
        this.show('settings');
      };
      giSeg.append(b);
    });
    giRow.append(giSeg);
    scrollBox.append(giRow);

    // --- тумблеры ---
    scrollBox.append(this.toggle('Сглаживание (SMAA)', s.smaa, (v) => ({ ...s, smaa: v })));
    scrollBox.append(this.toggle('Отражения воды', s.waterReflections, (v) => ({ ...s, waterReflections: v })));
    scrollBox.append(this.toggle('Преломление воды', s.waterRefraction, (v) => ({ ...s, waterRefraction: v })));
    scrollBox.append(this.toggle('Облака', s.clouds, (v) => ({ ...s, clouds: v })));
    scrollBox.append(this.toggle('HDR-буферы', s.hdr, (v) => ({ ...s, hdr: v })));
    scrollBox.append(this.toggle('SSAO (контактные тени)', s.ssao, (v) => ({ ...s, ssao: v })));

    // --- тени ---
    scrollBox.append(
      this.slider('Разрешение теней', s.shadowMapSize, 1024, 4096, 1024, (v) => {
        this.cb.onSettingsChanged({ ...s, shadowMapSize: v as 1024 | 2048 | 4096 });
      }, (v) => `${v}px`),
    );

    // --- флора ---
    scrollBox.append(
      this.slider('Плотность травы', Math.round(s.floraDensity * 100), 0, 100, 5, (v) => {
        this.cb.onSettingsChanged({ ...s, floraDensity: v / 100 });
      }, (v) => `${v}%`),
    );

    // --- апскейлер ---
    const upRow = el('div', 'aska-row');
    upRow.append(el('label', undefined, 'Апскейлер'));
    const upSeg = el('div', 'aska-seg');
    upSeg.setAttribute('role', 'group');
    upSeg.setAttribute('aria-label', 'Апскейлер');
    (
      // FSR 3.1 из меню убран: апскейлер не окупался (рендер 0.5 → мыло по траве
      // и листве), а честный рендер 1:1 + SMAA даёт более чистую картинку.
      // Код FSR 3.1 остался для стенда scripts/fsr3-test.mjs (?upscaler=fsr3).
      [
        ['off', 'ВЫКЛ'],
        ['fsr1', 'FSR 1'],
      ] as const
    ).forEach(([k, label]) => {
      const b = el('button', s.upscaler === k ? 'on' : '', label);
      setSegmentState(b, s.upscaler === k);
      b.onclick = () => {
        this.cb.onSettingsChanged({ ...s, upscaler: k });
        this.show('settings');
      };
      upSeg.append(b);
    });
    upRow.append(upSeg);
    scrollBox.append(upRow);
    scrollBox.append(
      el(
        'div',
        'aska-hint',
        'Рендер идёт 1:1 с экраном + SMAA: без апскейла картинка резче. FSR 1 оставлен как запасной путь для слабых GPU (рендерит в пониженном разрешении).',
      ),
    );

    // Настройки длиннее экрана: ряды живут в своей прокручиваемой области, а
    // «НАЗАД» ЗАКРЕПЛЁН ВНИЗУ ПАНЕЛИ. Иначе на 800×600 кнопка выхода
    // оказывалась за кадром, и до неё было не доскроллить (аудит ловил это
    // как «за экраном: НАЗАД»).
    panel.append(scrollBox);
    const btns = el('div', 'aska-btns aska-btns--sticky');
    btns.style.marginTop = '18px';
    const back = el('button', 'aska-btn', 'НАЗАД');
    back.onclick = () => {
      if (this.cb.getSettings() && this.screen === 'settings') {
        // Возврат туда, откуда пришли: в паузу, если настройки открыты из паузы
        this.show(this.fromPause ? 'pause' : 'main');
      }
    };
    btns.append(back);
    panel.append(btns);
    this.inner.append(panel);
  }

  private slider(
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void,
    fmt: (v: number) => string,
  ): HTMLElement {
    const row = el('div', 'aska-row');
    const labelElement = el('label', undefined, label);
    const wrap = el('div');
    wrap.style.display = 'flex';
    wrap.style.alignItems = 'center';
    wrap.style.gap = '10px';
    const input = el('input', 'aska-range') as HTMLInputElement;
    input.type = 'range';
    input.id = `aska-range-${++menuControlId}`;
    labelElement.htmlFor = input.id;
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.setAttribute('aria-valuetext', fmt(value));
    const val = el('span', 'val', fmt(value));
    input.oninput = () => {
      const formatted = fmt(Number(input.value));
      val.textContent = formatted;
      input.setAttribute('aria-valuetext', formatted);
    };
    input.onchange = () => onChange(Number(input.value));
    wrap.append(input, val);
    row.append(labelElement, wrap);
    return row;
  }

  private toggle(
    label: string,
    value: boolean,
    build: (v: boolean) => GraphicsSettings,
  ): HTMLElement {
    const row = el('div', 'aska-row');
    row.append(el('label', undefined, label));
    const seg = el('div', 'aska-seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', label);
    const on = el('button', value ? 'on' : '', 'ВКЛ');
    setSegmentState(on, value);
    on.onclick = () => {
      this.cb.onSettingsChanged(build(true));
      this.show('settings');
    };
    const off = el('button', value ? '' : 'on', 'ВЫКЛ');
    setSegmentState(off, !value);
    off.onclick = () => {
      this.cb.onSettingsChanged(build(false));
      this.show('settings');
    };
    seg.append(on, off);
    row.append(seg);
    return row;
  }

  // ---------------------------------------------------------------- управление
  private renderControls(): void {
    const panel = el('div', 'aska-panel');
    panel.append(el('h2', undefined, 'УПРАВЛЕНИЕ'));
    const rows: Array<[string, string]> = [
      ['WASD', 'движение'],
      ['Мышь', 'обзор'],
      ['Пробел', 'прыжок / всплыть в воде'],
      ['Shift', 'бег (Ctrl) / вниз в полёте'],
      ['F', 'полёт вкл/выкл'],
      ['ЛКМ (держать)', 'ломать блок'],
      ['ПКМ', 'поставить блок'],
      ['E', 'инвентарь'],
      ['1–9 / колесо', 'выбор слота'],
      ['F3', 'показать/скрыть FPS'],
      ['Esc', 'пауза'],
    ];
    for (const [k, v] of rows) {
      const row = el('div', 'aska-row');
      row.append(el('label', undefined, k));
      const val = el('span', 'val', v);
      val.style.textAlign = 'left';
      val.style.minWidth = '240px';
      row.append(val);
      panel.append(row);
    }
    const btns = el('div', 'aska-btns');
    btns.style.marginTop = '18px';
    const back = el('button', 'aska-btn', 'НАЗАД');
    back.onclick = () => this.show('main');
    btns.append(back);
    panel.append(btns);
    this.inner.append(panel);
  }

  /** Диалог подтверждения выхода в меню из паузы */
  confirmQuit(): boolean {
    return confirm('Выйти в меню? Несохранённый прогресс потеряется.');
  }

  /** Recoverable loading failure; callers own retry/back state transitions. */
  showLoadingError(message: string, retry: () => void, back: () => void): void {
    this.clear();
    const panel = el('div', 'aska-panel');
    panel.style.width = 'min(620px, 92vw)';
    panel.append(el('h2', undefined, 'НЕ УДАЛОСЬ ПОДГОТОВИТЬ МИР'));
    const detail = el('div', 'aska-loading-error', message);
    detail.setAttribute('role', 'alert');
    panel.append(detail);
    const btns = el('div', 'aska-btns');
    btns.style.marginTop = '18px';
    const retryBtn = el('button', 'aska-btn aska-btn--primary', 'ПОВТОРИТЬ ЗАГРУЗКУ');
    retryBtn.onclick = retry;
    const backBtn = el('button', 'aska-btn aska-btn--ghost', 'В ГЛАВНОЕ МЕНЮ');
    backBtn.onclick = back;
    btns.append(retryBtn, backBtn);
    panel.append(btns);
    this.inner.append(panel);
    requestAnimationFrame(() => retryBtn.focus());
  }

  /** Показать ошибку загрузки сохранения */
  showError(message: string): void {
    const panel = el('div', 'aska-panel');
    panel.style.width = 'min(520px, 92vw)';
    panel.append(el('h2', undefined, 'НЕ УДАЛОСЬ ЗАГРУЗИТЬ'));
    panel.append(el('div', 'aska-hint', message));
    const btns = el('div', 'aska-btns');
    btns.style.marginTop = '16px';
    const ok = el('button', 'aska-btn', 'ПОНЯТНО');
    ok.onclick = () => this.show('worlds');
    btns.append(ok);
    panel.append(btns);
    this.clear();
    this.inner.append(panel);
  }
}
