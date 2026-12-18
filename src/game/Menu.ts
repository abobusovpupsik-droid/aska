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
/* ПИКСЕЛЬНЫЙ ШРИФТ С КИРИЛЛИЦЕЙ.
   Press Start 2P (латиница) пробовали первым — русский текст падал в
   системный моноширинный и меню выглядело «двумя шрифтами». Handjet — тоже
   пиксельный, но с полной кириллицей (OFL, лежит локально в public/fonts).
   Press Start 2P оставлен для латинского логотипа ASKA. */
@font-face {
  font-family: 'Handjet';
  src: url('/fonts/handjet.ttf') format('truetype');
  font-display: swap;
  font-weight: 100 900;
}
@font-face {
  font-family: 'PS2P';
  src: url('/fonts/press-start-2p.ttf') format('truetype');
  font-display: swap;
}
.aska-menu {
  position: fixed; inset: 0; z-index: 60;
  display: none; flex-direction: column;
  font-family: 'Handjet', ui-monospace, monospace;
  font-weight: 600;
  /* Handjet рисует глиф заметно ниже кегля: 15px читается как 8px.
     Базовый размер задан с поправкой. */
  font-size: 18px;
  color: #e8eef5; letter-spacing: 0.5px;
  /* ПРОСЬБА: единый полупрозрачный цвет без градиентной заливки.
     За главным экраном, выбором/созданием мира и настройками видна
     3D-заставка; кнопки сохраняют собственные градиенты. */
  background: rgba(8, 11, 16, 0.64);
  overflow: hidden;
  image-rendering: pixelated;
}
/* Пауза и загрузка идут ПОВЕРХ игры/без заставки — им нужен плотный фон */
.aska-menu--solid { background: #0a0e13; }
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
  font-family: 'PS2P', 'Handjet', monospace;
  font-size: clamp(25px, 5vw, 55px); line-height: 1.1; margin: 0 0 6px;
  color: #f2d97b; text-shadow: 4px 4px 0 #1b1206, 0 0 30px rgba(242,217,123,0.25);
  letter-spacing: 3px;
}
.aska-sub { font-family: 'PS2P', 'Handjet', monospace; color: #7f93a8; font-size: clamp(14px, 1.4vw, 14px); margin-bottom: 30px; letter-spacing: 4px; }
.aska-btns { display: flex; flex-direction: column; gap: 12px; width: min(420px, 88vw); }
.aska-btns--wide { width: min(560px, 92vw); }
/* Настройки: ряды прокручиваются, кнопки навигации всегда на виду */
.aska-panel--tall {
  display: flex; flex-direction: column;
  max-height: calc(100vh - 48px); box-sizing: border-box;
}
.aska-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding-right: 6px; }
.aska-scroll::-webkit-scrollbar { width: 10px; }
.aska-scroll::-webkit-scrollbar-thumb { background: #2b3746; }
.aska-btns--sticky { position: sticky; bottom: 0; background: linear-gradient(180deg, transparent, rgba(12,17,23,0.98) 30%); padding-top: 10px; }
/* Внутри панели кнопки идут во всю её ширину: иначе зелёная кнопка
   заканчивалась там, где начинались поля, и блок читался как лестница. */
.aska-panel .aska-btns { width: 100%; }
.aska-world__actions .aska-btn { width: auto; }
/* Подвал главного меню: приглушённая техническая строка, читаемая */
.aska-footer {
  position: absolute; left: 0; right: 0; bottom: 16px;
  display: flex; justify-content: center; align-items: baseline; gap: 4px;
  font-size: clamp(14px, 1.2vw, 15px); color: #8ea3b8; letter-spacing: 1px;
  pointer-events: none;
}
.aska-footer__tier { color: #f2d97b; }
/* ВЕРСИЯ В УГЛУ. Просьба: в нижнем углу — версия, текущая «B-5».
   Отдельный абсолютный элемент, чтобы не ломал центрированный подвал. */
.aska-version {
  position: fixed; right: 14px; bottom: 10px; z-index: 2;
  font-family: 'Handjet', ui-monospace, monospace;
  font-size: clamp(14px, 1.2vw, 16px); letter-spacing: 1px;
  color: #c9d6e4; text-shadow: 0 1px 3px #000, 0 0 8px rgba(0,0,0,0.6);
  pointer-events: none; user-select: none;
}
.aska-version b { color: #f2d97b; font-weight: 700; }
/* Тот же угол для оверлея «кликни, чтобы играть» (без меню) */
#lock-overlay .version {
  position: fixed; right: 14px; bottom: 10px;
  font-family: Consolas, 'SFMono-Regular', monospace; font-size: 14px;
  letter-spacing: 0.08em; color: #cfd8e3; opacity: 0.9;
  text-shadow: 0 1px 3px #000; pointer-events: none; user-select: none;
}
#lock-overlay .version b { color: #ffd75e; }
.aska-btn:focus-visible, .aska-seg button:focus-visible, .aska-input:focus-visible {
  outline: 3px solid #9fd4ff; outline-offset: 2px;
}
.aska-btn {
  /* Все кнопки одной ширины даже внутри flex-строки: иначе «СОЗДАТЬ И ИГРАТЬ»
     и «НАЗАД» выходили разной длины и блок выглядел ступенькой. */
  width: 100%; box-sizing: border-box;
  font-family: inherit; font-size: clamp(15px, 1.6vw, 17px);
  padding: 15px 18px; cursor: pointer; color: #eaf2fa;
  background: linear-gradient(180deg, #3b6f8f 0%, #2c5470 55%, #234460 100%);
  border: 2px solid #0b1118; border-radius: 0;
  box-shadow: inset 2px 2px 0 rgba(255,255,255,0.22), inset -2px -2px 0 rgba(0,0,0,0.35), 0 4px 0 #0b1118;
  text-shadow: 2px 2px 0 rgba(0,0,0,0.4);
  transition: transform 0.05s, filter 0.1s;
  text-align: center;
  image-rendering: pixelated;
}
.aska-btn:hover { filter: brightness(1.18); }
.aska-btn:active { transform: translateY(3px); box-shadow: inset 2px 2px 0 rgba(255,255,255,0.18), 0 1px 0 #0b1118; }
.aska-btn--primary { background: linear-gradient(180deg, #4f8f46 0%, #3a7233 55%, #2c5a27 100%); }
.aska-btn--danger { background: linear-gradient(180deg, #8f4746 0%, #70332f 55%, #5a2724 100%); }
.aska-btn--ghost { background: linear-gradient(180deg, #2a3440, #1e2630); }
.aska-btn:disabled { opacity: 0.45; cursor: not-allowed; filter: grayscale(0.6); }
.aska-panel {
  width: min(760px, 94vw); background: rgba(12,17,23,0.92);
  border: 2px solid #2b3746; box-shadow: 0 0 0 2px #070a0e, 0 20px 60px rgba(0,0,0,0.6);
  padding: 22px 26px 26px;
}
.aska-panel h2 { font-size: clamp(15px, 2vw, 19px); color: #9fd4ff; margin: 0 0 18px; letter-spacing: 2px; }
.aska-row {
  display: flex; align-items: center; justify-content: space-between;
  gap: 14px; padding: 11px 0; border-bottom: 1px dashed rgba(120,150,180,0.18);
  font-size: clamp(14px, 1.3vw, 16px);
}
.aska-row:last-child { border-bottom: none; }
.aska-row label { color: #b9c7d6; }
.aska-row .val { color: #f2d97b; min-width: 74px; text-align: right; }
/* Кнопки-сегменты настроек тоже не должны ужиматься до 7px */
.aska-seg button { min-height: 34px; }
/* Заголовки панелей не обрезаем: держим их в потоке с отступом */
.aska-panel h2 { position: static; }
input[type=range].aska-range {
  -webkit-appearance: none; width: 200px; height: 12px; background: #1b232c;
  border: 2px solid #0b1118; cursor: pointer;
}
input[type=range].aska-range::-webkit-slider-thumb {
  -webkit-appearance: none; width: 16px; height: 22px; background: #7fb3d5;
  border: 2px solid #0b1118; cursor: pointer;
}
.aska-seg { display: flex; gap: 6px; }
.aska-seg button {
  font-family: inherit; font-size: clamp(13px, 1.1vw, 14px); padding: 8px 12px; cursor: pointer;
  background: #1a222b; color: #93a4b6; border: 2px solid #0b1118;
  box-shadow: inset 1px 1px 0 rgba(255,255,255,0.1);
}
.aska-seg button.on { background: #3b6f8f; color: #fff; }
.aska-form {
  display: grid; grid-template-columns: 120px 1fr; gap: 14px 18px;
  align-items: center;
}
.aska-label { color: #c6d3e0; font-size: clamp(14px, 1.3vw, 16px); }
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
  padding: 13px 15px; background: #141b23; border: 2px solid #232f3c;
  font-size: clamp(14px, 1.2vw, 16px);
}
.aska-world:hover { border-color: #4f8f8f; }
.aska-world__meta { color: #7f93a8; font-size: 0.85em; margin-top: 6px; }
.aska-world__actions { display: flex; gap: 6px; flex-shrink: 0; z-index: 2; }
.aska-world__actions button { padding: 8px 11px; }
.aska-input {
  /* line-height: normal обрезал текст внутри поля (17 > 12) — поле ввода
     выглядело «срезанным» и сверху, и снизу. */
  line-height: 1.5;
  font-family: inherit; font-size: clamp(14px, 1.3vw, 16px);
  background: #0b1016; color: #eaf2fa; border: 2px solid #2b3746; padding: 12px;
  width: 100%; box-sizing: border-box;
}
.aska-hint { color: #8ea3b8; font-size: clamp(14px, 1.1vw, 15px); line-height: 1.9; margin-top: 16px; }
.aska-loadbar {
  width: min(560px, 86vw); height: 22px; background: #0b1016; border: 2px solid #2b3746;
  margin: 22px 0 10px; box-shadow: inset 0 0 0 2px #070a0e;
}
.aska-loadbar > i { display: block; height: 100%; width: 0%; background: linear-gradient(90deg, #4f8f46, #7fd07b); transition: width 0.2s; }
.aska-loadtext { color: #9fd4ff; font-size: clamp(14px, 1.3vw, 16px); }
.aska-tip { color: #8ea3b8; font-size: clamp(14px, 1.1vw, 15px); margin-top: 18px; text-align: center; line-height: 2; }
.aska-close { position: absolute; top: 18px; right: 18px; }
/* Пиксельная «иконка» блока для списка миров */
.aska-blockicon { width: 34px; height: 34px; flex-shrink: 0; image-rendering: pixelated; border: 2px solid #0b1118; }
`;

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
  /** Элементы экрана загрузки, чтобы обновлять прогресс */
  private loadBar: HTMLElement | null = null;
  private loadText: HTMLElement | null = null;

  constructor(cb: MenuCallbacks) {
    this.cb = cb;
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
    ver.innerHTML = 'ASKA <b>0.0.0.5-7</b>';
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

  /** Показать экран загрузки с прогрессом */
  showLoading(title = 'Создаём мир'): void {
    this.open('loading');
    this.setLoading(0, title, 'генерация рельефа');
  }

  setLoading(fraction: number, text?: string, tip?: string): void {
    if (this.loadBar) this.loadBar.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
    if (this.loadText && text) this.loadText.textContent = text;
    const tipEl = this.inner.querySelector('.aska-tip');
    if (tipEl && tip) tipEl.textContent = tip;
  }

  private clear(): void {
    this.inner.innerHTML = '';
    // Сброс прокрутки: при переходе с длинного экрана (настройки) новый
    // экран открывался уже прокрученным, и его заголовок был за кадром.
    this.inner.scrollTop = 0;
    this.loadBar = null;
    this.loadText = null;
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
    this.inner.append(el('h1', 'aska-title', 'ASKA'));
    const bar = el('div', 'aska-loadbar');
    const fill = el('i');
    bar.append(fill);
    this.loadBar = fill;
    const text = el('div', 'aska-loadtext', 'Подготовка…');
    this.loadText = text;
    this.inner.append(bar, text);
    this.inner.append(
      el(
        'div',
        'aska-tip',
        'WASD — движение · Пробел — прыжок · F — полёт · E — инвентарь\nЛКМ — ломать · ПКМ — поставить · Esc — пауза',
      ),
    );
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
    (['low', 'medium', 'high', 'ultra'] as QualityTier[]).forEach((t) => {
      const b = el('button', s.tier === t ? 'on' : '', TIER_LABEL[t]);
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
    (['off', 'low', 'medium', 'high'] as const).forEach((k) => {
      const b = el('button', s.ssgi === k ? 'on' : '', k === 'off' ? 'ВЫКЛ' : k.toUpperCase());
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
    row.append(el('label', undefined, label));
    const wrap = el('div');
    wrap.style.display = 'flex';
    wrap.style.alignItems = 'center';
    wrap.style.gap = '10px';
    const input = el('input', 'aska-range') as HTMLInputElement;
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    const val = el('span', 'val', fmt(value));
    input.oninput = () => {
      val.textContent = fmt(Number(input.value));
    };
    input.onchange = () => onChange(Number(input.value));
    wrap.append(input, val);
    row.append(wrap);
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
    const on = el('button', value ? 'on' : '', 'ВКЛ');
    on.onclick = () => {
      this.cb.onSettingsChanged(build(true));
      this.show('settings');
    };
    const off = el('button', value ? '' : 'on', 'ВЫКЛ');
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
