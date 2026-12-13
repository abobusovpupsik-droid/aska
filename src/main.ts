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
import { Menu, type WorldEntry } from './game/Menu';
import { loadSettings } from './game/Settings';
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

/** Заглушить игровые оверлеи, пока открыто меню */
function setGameUiVisible(visible: boolean): void {
  for (const id of ['crosshair', 'hud', 'break-progress']) {
    const el = document.getElementById(id);
    if (!el) continue;
    if (visible) el.classList.remove('hidden');
    else el.classList.add('hidden');
  }
}

function ensureGame(): Game {
  if (!game) {
    game = new Game(container);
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
    const g = ensureGame();
    g.applySettings(s);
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

    menu.close();
    setGameUiVisible(true);
    startAutosave(g, () => currentWorld?.id ?? null);
  },

  onResume: () => {
    menu.close();
    setGameUiVisible(true);
    game?.player.lock();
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
    menu.open('main');
    setGameUiVisible(false);
  },
});

// ---- Esc: пауза. В отладочных режимах Esc не перехватываем ----
window.addEventListener('keydown', (e) => {
  if (headlessMode || !game) return;
  if (e.code === 'Escape' && !menu.isOpen) {
    // Не открываем паузу, пока открыт инвентарь
    if (document.pointerLockElement) document.exitPointerLock();
    e.preventDefault();
    menu.open('pause');
    setGameUiVisible(false);
  }
});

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
}

// Экспорт для отладки из консоли
(window as unknown as { __askaMenu?: Menu }).__askaMenu = menu;
