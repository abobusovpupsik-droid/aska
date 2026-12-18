/**
 * ТОЧКА ВХОДА (Б-5): меню → мир → игра.
 *
 * Поток:
 *   1. Главное меню (Minecraft-стиль).
 *   2. Выбор мира / создание нового.
 *   3. Экран загрузки с РЕАЛЬНЫМ прогрессом: игра уже создана и крутит
 *      стриминг чанков, игрок видит, как мир собирается, а не пустоту.
 *   4. Игра. Esc — пауза с настройками и сохранением.
 *
 * Отладочные режимы (?record=1, ?shot=…, ?bench=…) по-прежнему запускают игру
 * напрямую, без меню: иначе скрипты съёмки и smoke-тесты сломались бы.
 */

import { Game } from './engine/Game';
import { MenuBackdrop, detectSoftwareRenderer } from './engine/MenuBackdrop';
import { InputRouter } from './engine/InputRouter';
import { Menu, type WorldEntry } from './game/Menu';
import { loadSettings, saveSettings } from './game/Settings';
import {
  listWorlds,
  persistWorld,
  loadWorld,
  loadWorldFromCode,
  deleteWorld,
} from './game/WorldStore';

const container = document.getElementById('app')!;
const params = new URLSearchParams(window.location.search);
/** Без меню: скрипты съёмки, smoke, bench, прямой отладочный запуск */
const headlessMode =
  params.has('record') || params.has('shot') || params.has('bench') || params.has('autostart');

let game: Game | null = null;
let currentWorld: WorldEntry | null = null;
let autosaveTimer: number | null = null;

/**
 * Ссылка на роутер ввода. Нужна потому, что ensureGame объявлен раньше
 * (и используется колбэками меню), а роутер создаётся позже — уже с доступом
 * к menu и setGameUiVisible.
 */
const inputRouterRef: { current: InputRouter | null } = { current: null };

/**
 * ЗАСТАВКА (фон меню): медленно вращающаяся камера над миром сида
 * 0000000001. Создаётся при главном меню и освобождается перед созданием
 * Game (два WebGL-контекста и двойная память ни к чему). После выхода из
 * уже созданной игры её собственный мир остаётся фоном меню.
 *
 * На программном рендере (SwiftShader/llvmpipe — headless-тесты, машины без
 * GPU) заставка не запускается: там даже один её кадр стоит сотни мс.
 * Отключить принудительно: ?backdrop=0.
 */
let backdrop: MenuBackdrop | null = null;
let backdropBroken = false;
function backdropAllowed(): boolean {
  const q = new URLSearchParams(window.location.search).get('backdrop');
  if (q === '0' || q === 'off') return false;
  if (q === '1' || q === 'on') return true;
  if (backdropBroken) return false;
  return detectSoftwareRenderer() === null;
}

function ensureBackdrop(): void {
  if (backdrop || headlessMode || !backdropAllowed()) return;
  const menuEl = document.querySelector('.aska-menu') as HTMLElement | null;
  if (!menuEl) return;
  try {
    backdrop = new MenuBackdrop({ container: document.body });
    // Слой заставки должен лежать ПОД меню, но НАД чёрным фоном body
    menuEl.style.zIndex = '60';
    menu.setBackdrop(true);
  } catch (err) {
    // Заставка — украшение; её падение не должно ломать меню
    console.warn('[backdrop] не запустилась:', err);
    backdropBroken = true;
    backdrop?.dispose();
    backdrop = null;
    menu.setBackdrop(false);
  }
}

function killBackdrop(): void {
  if (!backdrop) return;
  backdrop.dispose();
  backdrop = null;
  menu.setBackdrop(game !== null);
}

/** У меню полупрозрачный фон ровно тогда, когда за ним есть что показать */
function syncMenuBackdrop(): void {
  menu.setBackdrop(backdrop !== null || game !== null);
}

/** Заглушить игровые оверлеи, пока открыто меню */
function setGameUiVisible(visible: boolean): void {
  // lock-overlay тоже: при непрозрачном фоне меню его не было видно, а с
  // заставкой «кликни, чтобы играть» просвечивал сквозь главный экран.
  for (const id of ['crosshair', 'hud', 'health-hud', 'break-progress', 'lock-overlay']) {
    const el = document.getElementById(id);
    if (!el) continue;
    if (visible) el.classList.remove('hidden');
    else el.classList.add('hidden');
  }
  if (!visible) document.getElementById('help-panel')?.classList.add('hidden');
}

function ensureGame(): Game {
  if (!game) {
    // Заставка и игра не живут одновременно: освобождаем GPU/CPU заранее
    killBackdrop();
    game = new Game(container);
    // Роутер создаётся ниже, но на момент вызова он уже инициализирован:
    // ensureGame вызывается только из обработчиков меню и отложенных колбэков.
    game.inputRouter = inputRouterRef.current;
    game.start();
  }
  return game;
}

/** Автосохранение раз в N секунд — чтобы прогресс не терялся */
function startAutosave(g: Game, worldId: () => string | null): void {
  if (autosaveTimer !== null) window.clearInterval(autosaveTimer);
  autosaveTimer = window.setInterval(() => {
    const id = worldId();
    if (!id) return;
    const data = g.snapshotSave();
    void persistWorld(data, id)
      .then((entry) => {
        currentWorld = entry;
        menu.setCurrentWorld(entry);
      })
      .catch(() => {
        /* переполнение хранилища не должно ломать игру */
      });
  }, 60_000);
}

const menu = new Menu({
  loadWorlds: () => listWorlds(),
  saveWorld: (entry) => {
    // quickSave из паузы: пишем текущий снимок под тем же id
    const g = game;
    if (!g) return;
    void persistWorld(g.snapshotSave(entry.name), entry.id).then((e) => {
      currentWorld = e;
      menu.setCurrentWorld(e);
    });
  },
  deleteWorld: (id) => deleteWorld(id),
  getSettings: () => game?.settings ?? loadSettings().settings,
  autoDetect: () => loadSettings().source
    ? { tier: loadSettings().settings.tier, reason: loadSettings().source }
    : { tier: 'medium', reason: 'по умолчанию' },

  onSettingsChanged: (s) => {
    // В главном меню игры ещё нет — не создаём её ради смены настроек:
    // достаточно запомнить (следующая игра поднимется с ними), иначе из-за
    // одного клика по ползунку под меню запускался полный движок и
    // заставка гасла.
    if (!game) {
      saveSettings(s);
      return;
    }
    game.applySettings(s);
  },

  async onPlay(world, opts) {
    // ---- загрузка или создание ----
    let seed = opts.seed;
    let saveData = null as ReturnType<Game['snapshotSave']> | null;

    if (world) {
      // Мир из списка или импортированный код
      const res = world.id.startsWith('imported-')
        ? await loadWorldFromCode(world.code)
        : await loadWorld(world.id);
      if (!res.ok || !res.data) {
        menu.showError(res.error ?? 'Не удалось прочитать сохранение.');
        return;
      }
      saveData = res.data;
      seed = res.data.seed;
    }

    // Сид должен попасть в URL до создания Game (генератор читает его оттуда)
    const url = new URL(window.location.href);
    url.searchParams.set('seed', String(seed));
    window.history.replaceState(null, '', url.toString());

    menu.showLoading(saveData ? 'Загружаем мир' : 'Создаём мир');
    setGameUiVisible(false);
    // Пока идёт загрузка, Esc игнорируется (иначе пауза поверх прогресса).
    inputRouterRef.current?.beginLoading();

    // Даём браузеру отрисовать экран загрузки до тяжёлой работы
    await new Promise((r) => setTimeout(r, 50));

    const g = ensureGame();
    g.setWorldName(saveData?.name ?? opts.name);
    if (saveData) g.restoreSave(saveData);

    await g.warmupWorld((f, text) => menu.setLoading(f, text));
    menu.setLoading(1, 'Готово');

    currentWorld = saveData
      ? {
          id: world?.id ?? `w-${seed}`,
          name: saveData.name,
          seed,
          savedAt: Date.now(),
          code: world?.code ?? '',
        }
      : null;
    if (currentWorld) menu.setCurrentWorld(currentWorld);

    startAutosave(g, () => currentWorld?.id ?? null);
    // Единый переход в игру: закрывает меню, показывает HUD и ставит
    // pointer lock через rAF (Chrome не даёт брать lock из обработчика клика,
    // если перед этим был exitPointerLock).
    inputRouterRef.current?.startPlaying();
  },

  onResume: () => {
    // Тот же путь, что и Esc в паузе: иначе после «Продолжить» из меню
    // pointer lock иногда не возвращался (кнопка не считается жестом для
    // отложенного запроса, а прямой запрос отклонялся).
    inputRouterRef.current?.startPlaying();
  },

  onQuit: () => {
    const g = game;
    if (g && currentWorld) {
      void persistWorld(g.snapshotSave(), currentWorld.id).then((e) => {
        currentWorld = e;
      });
    }
    if (autosaveTimer !== null) window.clearInterval(autosaveTimer);
    autosaveTimer = null;
    inputRouterRef.current?.toMenu();
    menu.open('main');
    setGameUiVisible(false);
    // Если игра уже создана, она сама остаётся фоном под полупрозрачным меню
    // (второй WebGL-контекст ради заставки тут только съел бы память).
    // Заставка поднимается, только если игры нет вовсе.
    if (!game) ensureBackdrop();
    syncMenuBackdrop();
  },
});

/**
 * ЕДИНЫЙ АВТОМАТ ВВОДА вместо отдельного обработчика Esc.
 *
 * Здесь раньше жил собственный keydown на Escape, а второй такой же был внутри
 * Game (закрывал инвентарь). Из-за двух слушателей Esc «иногда» не открывал
 * паузу, а иногда требовал второго нажатия. Теперь одно место решает, что
 * значит Esc в каждом состоянии, и само управляет pointer lock.
 */
const inputRouter = new InputRouter({
  hasGame: () => game !== null,
  lock: () => game?.player.lock(),
  inventoryOpen: () => game?.inventoryScreen.isOpen ?? false,
  closeInventory: () => game?.inventoryScreen.close(),
  menuOpen: () => menu.isOpen,
  openMenu: (screen) => menu.open(screen),
  closeMenu: () => menu.close(),
  setGameUiVisible,
  disabled: () => headlessMode,
});
inputRouterRef.current = inputRouter;
// Стриминг спрашивает у роутера, куда движется игрок (приоритет загрузки).
(window as unknown as { __askaMotion?: () => InputRouter }).__askaMotion = () => inputRouter;
// Game узнаёт о роутере: инвентарь сообщает ему о своих переходах, а оверлей
// «кликни, чтобы играть» в обычной игре больше не нужен.

// Оверлей «кликни, чтобы играть» остаётся внутри игры: он появляется только
// когда игрок теряет pointer lock, а это нормальное состояние после загрузки.

if (headlessMode) {
  // Прямой запуск: игра как раньше, без меню
  setGameUiVisible(true);
  const g = ensureGame();
  void g;
} else {
  setGameUiVisible(false);
  menu.open('main');
  ensureBackdrop();
  syncMenuBackdrop();
}

// Экспорт для отладки из консоли и автотестов (scripts/esc-test.mjs)
const dbg = window as unknown as {
  __askaMenu?: Menu;
  __askaInput?: () => string;
  __askaGameRef?: () => Game | null;
  __askaForcePlay?: () => void;
  __askaInventory?: () => Game['inventoryScreen'];
};
dbg.__askaMenu = menu;
dbg.__askaInput = () => inputRouter.current;
(window as unknown as { __askaInputLog?: () => string[] }).__askaInputLog = () => inputRouter.log;
dbg.__askaGameRef = () => game;
dbg.__askaInventory = () => ensureGame().inventoryScreen;
// Программный вход в игру без мыши: headless-браузер не может взять
// pointer lock, а проверять переходы автомата надо.
dbg.__askaForcePlay = () => {
  ensureGame();
  inputRouter.startPlaying();
};
