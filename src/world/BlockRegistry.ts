/**
 * Реестр блоков: текстурные роли граней + эмиссия света.
 * Hotbar использует HOTBAR_ORDER. Raw voxel state reserves bit 15; BlockIds fit in the low 15 bits.
 */
import type { TileName } from './TextureAtlas';

export const BlockId = {
  Air: 0,
  Grass: 1,
  Dirt: 2,
  Stone: 3,
  Sand: 4,
  Log: 5,
  Leaves: 6,
  Planks: 7,
  Cobble: 8, // остался типом, вне хотбара
  Brick: 9,
  Gravel: 10,
  Glowrock: 11, // Светящийся камень — единственный источник света
  Water: 12,   // Вода: океаны/озёра/реки (Подшаг Б-3). Непрозрачна для света нет — sky проходит
  LeavesSakura: 13, // Розовая листва сакуры (Б-3.5)
  // --- Б-4: кора и листва по породам ---
  // Кора: Log остаётся «дубовым» для обратной совместимости хотбара и правок.
  BarkMaple: 20,
  BarkAsh: 21,
  BarkBirch: 22,
  BarkLinden: 23,
  BarkPine: 24,
  LeavesOak: 14,
  LeavesMaple: 15,
  LeavesAsh: 16,
  LeavesBirch: 17,
  LeavesLinden: 18,
  LeavesPine: 19,
  // --- Ф5-1/5.2: ресурсы и 11 видов подземной руды ---
  // Генерация: TerrainGenerator + конфигурация oreDefinitions.ts.
  CoalOre: 30,
  IronOre: 31,
  // Факел — источник света, ставится из предмета «Факел» (крафт: уголь + палка).
  Torch: 32,
  CopperOre: 33,
  TinOre: 34,
  GoldOre: 35,
  NiterOre: 36,
  SulfurOre: 37,
  RedstoneOre: 38,
  LapisOre: 39,
  DiamondOre: 40,
  EmeraldOre: 41,
  BerryLingonberry: 42,
  BerryStrawberry: 43,
  BerrySeaBuckthorn: 44,
  TallGrass: 45,
  FlowerPoppy: 46,
  FlowerDandelion: 47,
  FlowerCornflower: 48,
  FlowerChamomile: 49,
  MushroomRed: 50,
  MushroomBrown: 51,
  Reed: 52,
  Clay: 53,
  // Подшаг 5: append-only station blocks; every base ID stays below the 15-bit state boundary.
  Workbench: 54,
  Furnace: 55,
  // Phase 5.3 append-only IDs (56–82); BlockState reserves bit 15.
  LogSpruce: 56,
  LeavesSpruce: 57,
  LogCedar: 58,
  LeavesCedar: 59,
  LogFir: 60,
  LeavesFir: 61,
  LogLarch: 62,
  LeavesLarch: 63,
  LeavesPineSnow: 64,
  LeavesSpruceSnow: 65,
  LeavesCedarSnow: 66,
  LeavesFirSnow: 67,
  LeavesLarchSnow: 68,
  LogBaobab: 69,
  LeavesBaobab: 70,
  LogSaxaul: 71,
  LogPalm: 72,
  LeavesPalm: 73,
  Yucca: 74,
  Snow: 75,
  SnowGrass: 76,
  Ice: 77,
  Sandstone: 78,
  Cactus: 79,
  DryGrass: 80,
  DeadBush: 81,
  Lichen: 82,
  // Phase 5.4 append-only IDs (83–85); BlockState reserves bit 15.
  // Glass (стекло, transparent block) — отложен до 5.5: в pipeline нет
  // transparent render-pass для alpha-blend, отдельный рефакторинг рискует
  // FSR/SSGI/сортировкой; не заменяем cutout-заглушкой.
  ResinTorch: 83, // смоляной факел — свет 15 (Torch=14, +1), блок+предмет
  HayBlock: 84,   // сноп сена — блок-декор (4 сена → 1 сноп)
  PalmRoof: 85,   // пальмовая кровля — блок-декор (4 листья пальмы → 1 кровля)
  // Phase 5.4.5 append-only IDs; 86 remains reserved for Glass.
  LogMagnolia: 87,
  LeavesMagnolia: 88,
  TeaBush: 89,
  LogSequoia: 90,
  LeavesSequoia: 91,
  LogRainbow: 92,
  LeavesRainbow: 93,
  // Phase 5.4.5 visual follow-up: region-exclusive crossed ground flora.
  AsianIris: 94,
  AsianFern: 95,
  RainbowBloom: 96,
  PrismGrass: 97,
  // Phase 5.4.6 append-only ledger; Glass=86 remains reserved.
  TNT: 98,
  Bedrock: 99,
  SakuraScreen: 100,
  PrismDecor: 101,
  SakuraFloor: 102,
  PrismTile: 103,
  TeaCrate: 104,
  PineCrate: 105,
  PalmMat: 106,
  BaobabTotem: 107,
  ClayPot: 108,
  SakuraLantern: 109,
  PrismLamp: 110,
  BlueberryBush: 111,
  MintPatch: 112,
  AloeVera: 113,
  SaffronFlower: 114,
} as const;

export type BlockIdValue = (typeof BlockId)[keyof typeof BlockId];

interface BlockDef {
  name: string;
  ruName: string;
  /** Тайлы для ролей граней. top = +Y, bottom = -Y, side = остальные */
  tiles: { top: TileName; side: TileName; bottom: TileName };
  opaque: boolean;
  /** Яркость собственного света (0–15). Только Glowrock пока. */
  light: number;
  /**
   * Cutout-листва (Б-4): рисуется отдельным материалом с alphaTest.
   * Не непрозрачна (иначе дырок нет), но и не блендинг (иначе сортировка).
   */
  cutout?: boolean;
  /** Тинтуется цветом биома (трава, листва). Ground-тайлы уже grayscale. */
  tintable?: boolean;
  /** Свой GLSL-вес ветра: 1 — листва (качается), 0 — не качается */
  wind?: number;
  /** Resource plants use two crossed, alpha-tested quads instead of cube faces. */
  crossed?: boolean;
  /** Berry shrubs select this tile set when STATE_BERRY_READY is set. */
  ripeTiles?: { top: TileName; side: TileName; bottom: TileName };
}

const T = (top: TileName, side: TileName, bottom?: TileName) => ({
  top,
  side,
  bottom: bottom ?? side,
});

const BLOCKS: Record<number, BlockDef> = {
  [BlockId.Air]: { name: 'Air', ruName: 'Воздух', tiles: T('dirt', 'dirt'), opaque: false, light: 0 },
  [BlockId.Grass]: { name: 'Grass', ruName: 'Трава', tiles: T('grass_top', 'grass_side', 'dirt'), opaque: true, light: 0, tintable: true },
  [BlockId.Dirt]: { name: 'Dirt', ruName: 'Земля', tiles: T('dirt', 'dirt'), opaque: true, light: 0 },
  [BlockId.Stone]: { name: 'Stone', ruName: 'Камень', tiles: T('stone', 'stone'), opaque: true, light: 0 },
  [BlockId.Sand]: { name: 'Sand', ruName: 'Песок', tiles: T('sand', 'sand'), opaque: true, light: 0 },
  [BlockId.Clay]: { name: 'Clay', ruName: 'Глина', tiles: T('clay', 'clay'), opaque: true, light: 0 },
  [BlockId.Workbench]: { name: 'Workbench', ruName: 'Верстак', tiles: { top: 'workbench_top', side: 'workbench_side', bottom: 'workbench_top' }, opaque: true, light: 0 },
  [BlockId.Furnace]: { name: 'Furnace', ruName: 'Печь', tiles: T('furnace', 'furnace'), opaque: true, light: 0 },
  [BlockId.LogSpruce]: { name: 'LogSpruce', ruName: 'Бревно ели', tiles: T('log_top', 'bark_spruce'), opaque: true, light: 0 },
  [BlockId.LeavesSpruce]: { name: 'LeavesSpruce', ruName: 'Хвоя ели', tiles: T('leaves_spruce', 'leaves_spruce'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LogCedar]: { name: 'LogCedar', ruName: 'Бревно кедра', tiles: T('log_top', 'bark_cedar'), opaque: true, light: 0 },
  [BlockId.LeavesCedar]: { name: 'LeavesCedar', ruName: 'Хвоя кедра', tiles: T('leaves_cedar', 'leaves_cedar'), opaque: false, light: 0, cutout: true, tintable: true, wind: 0.8 },
  [BlockId.LogFir]: { name: 'LogFir', ruName: 'Бревно пихты', tiles: T('log_top', 'bark_fir'), opaque: true, light: 0 },
  [BlockId.LeavesFir]: { name: 'LeavesFir', ruName: 'Хвоя пихты', tiles: T('leaves_fir', 'leaves_fir'), opaque: false, light: 0, cutout: true, tintable: true, wind: 0.9 },
  [BlockId.LogLarch]: { name: 'LogLarch', ruName: 'Бревно лиственницы', tiles: T('log_top', 'bark_larch'), opaque: true, light: 0 },
  [BlockId.LeavesLarch]: { name: 'LeavesLarch', ruName: 'Хвоя лиственницы', tiles: T('leaves_larch', 'leaves_larch'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LeavesPineSnow]: { name: 'LeavesPineSnow', ruName: 'Заснеженная хвоя сосны', tiles: T('leaves_pine_snow_top', 'leaves_pine_snow'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LeavesSpruceSnow]: { name: 'LeavesSpruceSnow', ruName: 'Заснеженная хвоя ели', tiles: T('leaves_spruce_snow_top', 'leaves_spruce_snow'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LeavesCedarSnow]: { name: 'LeavesCedarSnow', ruName: 'Заснеженная хвоя кедра', tiles: T('leaves_cedar_snow_top', 'leaves_cedar_snow'), opaque: false, light: 0, cutout: true, tintable: true, wind: 0.8 },
  [BlockId.LeavesFirSnow]: { name: 'LeavesFirSnow', ruName: 'Заснеженная хвоя пихты', tiles: T('leaves_fir_snow_top', 'leaves_fir_snow'), opaque: false, light: 0, cutout: true, tintable: true, wind: 0.9 },
  [BlockId.LeavesLarchSnow]: { name: 'LeavesLarchSnow', ruName: 'Заснеженная хвоя лиственницы', tiles: T('leaves_larch_snow_top', 'leaves_larch_snow'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LogBaobab]: { name: 'LogBaobab', ruName: 'Бревно баобаба', tiles: T('log_top', 'bark_baobab'), opaque: true, light: 0 },
  [BlockId.LeavesBaobab]: { name: 'LeavesBaobab', ruName: 'Листва баобаба', tiles: T('leaves_baobab', 'leaves_baobab'), opaque: false, light: 0, cutout: true, tintable: true, wind: 0.55 },
  [BlockId.LogSaxaul]: { name: 'LogSaxaul', ruName: 'Ствол саксаула', tiles: T('log_top', 'bark_saxaul'), opaque: true, light: 0 },
  [BlockId.LogPalm]: { name: 'LogPalm', ruName: 'Ствол пальмы', tiles: T('log_top', 'bark_palm'), opaque: true, light: 0 },
  [BlockId.LeavesPalm]: { name: 'LeavesPalm', ruName: 'Листья пальмы', tiles: T('palm_fronds', 'palm_fronds'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.Yucca]: { name: 'Yucca', ruName: 'Юкка коротколиственная', tiles: T('yucca', 'yucca'), opaque: false, light: 0, cutout: true, crossed: true, wind: 1 },
  [BlockId.Snow]: { name: 'Snow', ruName: 'Снег', tiles: T('snow', 'snow'), opaque: true, light: 0 },
  [BlockId.SnowGrass]: { name: 'SnowGrass', ruName: 'Снежная трава', tiles: { top: 'snow', side: 'snow_grass_side', bottom: 'dirt' }, opaque: true, light: 0 },
  [BlockId.Ice]: { name: 'Ice', ruName: 'Лёд', tiles: T('ice', 'ice'), opaque: true, light: 0 },
  [BlockId.Sandstone]: { name: 'Sandstone', ruName: 'Песчаник', tiles: T('sandstone', 'sandstone'), opaque: true, light: 0 },
  [BlockId.Cactus]: { name: 'Cactus', ruName: 'Кактус', tiles: T('cactus_top', 'cactus_side'), opaque: true, light: 0 },
  [BlockId.DryGrass]: { name: 'DryGrass', ruName: 'Сухая трава', tiles: T('dry_grass', 'dry_grass'), opaque: false, light: 0, cutout: true, crossed: true, wind: 0.55 },
  [BlockId.DeadBush]: { name: 'DeadBush', ruName: 'Мёртвый куст', tiles: T('dead_bush', 'dead_bush'), opaque: false, light: 0, cutout: true, crossed: true, wind: 0.2 },
  [BlockId.Lichen]: { name: 'Lichen', ruName: 'Лишайник', tiles: T('lichen', 'lichen'), opaque: false, light: 0, cutout: true, crossed: true, wind: 0.15 },
  // Phase 5.4 blocks
  [BlockId.ResinTorch]: { name: 'ResinTorch', ruName: 'Смоляной факел', tiles: T('torch', 'torch'), opaque: true, light: 15 },
  [BlockId.HayBlock]: { name: 'HayBlock', ruName: 'Сноп сена', tiles: T('dry_grass', 'dry_grass'), opaque: true, light: 0 },
  [BlockId.PalmRoof]: { name: 'PalmRoof', ruName: 'Пальмовая кровля', tiles: T('palm_fronds', 'palm_fronds'), opaque: true, light: 0 },
  [BlockId.LogMagnolia]: { name: 'LogMagnolia', ruName: 'Бревно магнолии', tiles: T('log_top', 'bark_magnolia'), opaque: true, light: 0 },
  [BlockId.LeavesMagnolia]: { name: 'LeavesMagnolia', ruName: 'Листва магнолии', tiles: T('leaves_magnolia', 'leaves_magnolia'), opaque: false, light: 0, cutout: true, tintable: true, wind: 0.72 },
  [BlockId.TeaBush]: { name: 'TeaBush', ruName: 'Чайный куст', tiles: T('tea_bush', 'tea_bush'), opaque: false, light: 0, cutout: true, tintable: true, crossed: true, wind: 0.32 },
  [BlockId.LogSequoia]: { name: 'LogSequoia', ruName: 'Бревно секвойи', tiles: T('log_top', 'bark_sequoia'), opaque: true, light: 0 },
  [BlockId.LeavesSequoia]: { name: 'LeavesSequoia', ruName: 'Хвоя секвойи', tiles: T('leaves_sequoia', 'leaves_sequoia'), opaque: false, light: 0, cutout: true, tintable: true, wind: 0.3 },
  [BlockId.LogRainbow]: { name: 'LogRainbow', ruName: 'Белый ствол Радужного дерева', tiles: T('log_top', 'bark_rainbow'), opaque: true, light: 0 },
  [BlockId.LeavesRainbow]: { name: 'LeavesRainbow', ruName: 'Радужная листва', tiles: T('leaves_rainbow', 'leaves_rainbow'), opaque: false, light: 0, cutout: true, tintable: true, wind: 0.68 },
  [BlockId.AsianIris]: { name: 'AsianIris', ruName: 'Азиатский ирис', tiles: T('plant_asian_iris', 'plant_asian_iris'), opaque: false, light: 0, cutout: true, crossed: true, wind: 0.28 },
  [BlockId.AsianFern]: { name: 'AsianFern', ruName: 'Азиатский папоротник', tiles: T('plant_asian_fern', 'plant_asian_fern'), opaque: false, light: 0, cutout: true, crossed: true, wind: 0.42 },
  [BlockId.RainbowBloom]: { name: 'RainbowBloom', ruName: 'Радужный цветок', tiles: T('plant_rainbow_bloom', 'plant_rainbow_bloom'), opaque: false, light: 2, cutout: true, crossed: true, wind: 0.22 },
  [BlockId.PrismGrass]: { name: 'PrismGrass', ruName: 'Призматическая трава', tiles: T('plant_prism_grass', 'plant_prism_grass'), opaque: false, light: 1, cutout: true, crossed: true, wind: 0.52 },
  // Phase 5.4.6 solid blocks: no transparent render path is introduced.
  [BlockId.TNT]: { name: 'TNT', ruName: 'Динамит', tiles: T('tnt', 'tnt'), opaque: true, light: 0 },
  [BlockId.Bedrock]: { name: 'Bedrock', ruName: 'Коренная порода', tiles: T('bedrock', 'bedrock'), opaque: true, light: 0 },
  [BlockId.SakuraScreen]: { name: 'SakuraScreen', ruName: 'Ширма сакуры', tiles: T('sakura_screen', 'sakura_screen'), opaque: true, light: 0 },
  [BlockId.PrismDecor]: { name: 'PrismDecor', ruName: 'Призматический декор', tiles: T('prism_decor', 'prism_decor'), opaque: true, light: 0 },
  [BlockId.SakuraFloor]: { name: 'SakuraFloor', ruName: 'Паркет сакуры', tiles: T('sakura_floor', 'sakura_floor'), opaque: true, light: 0 },
  [BlockId.PrismTile]: { name: 'PrismTile', ruName: 'Призматическая плитка', tiles: T('prism_tile', 'prism_tile'), opaque: true, light: 0 },
  [BlockId.TeaCrate]: { name: 'TeaCrate', ruName: 'Чайный ящик', tiles: T('tea_crate', 'tea_crate'), opaque: true, light: 0 },
  [BlockId.PineCrate]: { name: 'PineCrate', ruName: 'Хвойный ящик', tiles: T('pine_crate', 'pine_crate'), opaque: true, light: 0 },
  [BlockId.PalmMat]: { name: 'PalmMat', ruName: 'Циновка из пальмовых листьев', tiles: T('palm_mat', 'palm_mat'), opaque: true, light: 0 },
  [BlockId.BaobabTotem]: { name: 'BaobabTotem', ruName: 'Баобабовый тотем', tiles: T('baobab_totem', 'baobab_totem'), opaque: true, light: 0 },
  [BlockId.ClayPot]: { name: 'ClayPot', ruName: 'Глиняный горшок', tiles: T('clay_pot', 'clay_pot'), opaque: true, light: 0 },
  [BlockId.SakuraLantern]: { name: 'SakuraLantern', ruName: 'Фонарь сакуры', tiles: T('sakura_lantern', 'sakura_lantern'), opaque: true, light: 14 },
  [BlockId.PrismLamp]: { name: 'PrismLamp', ruName: 'Призматический светильник', tiles: T('prism_lamp', 'prism_lamp'), opaque: true, light: 15 },
  [BlockId.BlueberryBush]: { name: 'BlueberryBush', ruName: 'Черничный куст', tiles: T('plant_blueberry', 'plant_blueberry'), opaque: false, light: 0, cutout: true, crossed: true, wind: 0.6 },
  [BlockId.MintPatch]: { name: 'MintPatch', ruName: 'Мятная трава', tiles: T('plant_mint', 'plant_mint'), opaque: false, light: 0, cutout: true, crossed: true, wind: 0.45 },
  [BlockId.AloeVera]: { name: 'AloeVera', ruName: 'Алоэ', tiles: T('plant_aloe', 'plant_aloe'), opaque: false, light: 0, cutout: true, crossed: true, wind: 0.2 },
  [BlockId.SaffronFlower]: { name: 'SaffronFlower', ruName: 'Шафрановый цветок', tiles: T('plant_saffron', 'plant_saffron'), opaque: false, light: 0, cutout: true, crossed: true, wind: 0.3 },
  [BlockId.Log]: { name: 'Log', ruName: 'Брёвна', tiles: T('log_top', 'log_side'), opaque: true, light: 0 },
  [BlockId.Leaves]: { name: 'Leaves', ruName: 'Листва', tiles: T('leaves_oak', 'leaves_oak'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.Planks]: { name: 'Planks', ruName: 'Доски', tiles: T('planks', 'planks'), opaque: true, light: 0 },
  [BlockId.Cobble]: { name: 'Cobblestone', ruName: 'Булыжник', tiles: T('cobble', 'cobble'), opaque: true, light: 0 },
  [BlockId.Brick]: { name: 'Brick', ruName: 'Кирпич', tiles: T('brick', 'brick'), opaque: true, light: 0 },
  [BlockId.Gravel]: { name: 'Gravel', ruName: 'Гравий', tiles: T('gravel', 'gravel'), opaque: true, light: 0 },
  [BlockId.Glowrock]: { name: 'Glowrock', ruName: 'Светящийся камень', tiles: T('glowrock', 'glowrock'), opaque: true, light: 15 },
  [BlockId.Water]: { name: 'Water', ruName: 'Вода', tiles: T('water', 'water'), opaque: false, light: 0 },
  [BlockId.LeavesSakura]: { name: 'LeavesSakura', ruName: 'Листва сакуры', tiles: T('leaves_sakura', 'leaves_sakura'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  // --- Б-4 ---
  [BlockId.BarkMaple]: { name: 'BarkMaple', ruName: 'Клён', tiles: T('log_top', 'bark_maple'), opaque: true, light: 0 },
  [BlockId.BarkAsh]: { name: 'BarkAsh', ruName: 'Ясень', tiles: T('log_top', 'bark_ash'), opaque: true, light: 0 },
  [BlockId.BarkBirch]: { name: 'BarkBirch', ruName: 'Берёза', tiles: T('log_top', 'bark_birch'), opaque: true, light: 0 },
  [BlockId.BarkLinden]: { name: 'BarkLinden', ruName: 'Липа', tiles: T('log_top', 'bark_linden'), opaque: true, light: 0 },
  [BlockId.BarkPine]: { name: 'BarkPine', ruName: 'Сосна', tiles: T('log_top', 'bark_pine'), opaque: true, light: 0 },
  [BlockId.LeavesOak]: { name: 'LeavesOak', ruName: 'Листва дуба', tiles: T('leaves_oak', 'leaves_oak'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LeavesMaple]: { name: 'LeavesMaple', ruName: 'Листва клёна', tiles: T('leaves_maple', 'leaves_maple'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LeavesAsh]: { name: 'LeavesAsh', ruName: 'Листва ясеня', tiles: T('leaves_ash', 'leaves_ash'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LeavesBirch]: { name: 'LeavesBirch', ruName: 'Листва берёзы', tiles: T('leaves_birch', 'leaves_birch'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.LeavesLinden]: { name: 'LeavesLinden', ruName: 'Листва липы', tiles: T('leaves_linden', 'leaves_linden'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
  [BlockId.CoalOre]: { name: 'CoalOre', ruName: 'Угольная руда', tiles: T('coal_ore', 'coal_ore'), opaque: true, light: 0 },
  [BlockId.IronOre]: { name: 'IronOre', ruName: 'Железная руда', tiles: T('iron_ore', 'iron_ore'), opaque: true, light: 0 },
  [BlockId.CopperOre]: { name: 'CopperOre', ruName: 'Медная руда', tiles: T('copper_ore', 'copper_ore'), opaque: true, light: 0 },
  [BlockId.TinOre]: { name: 'TinOre', ruName: 'Оловянная руда', tiles: T('tin_ore', 'tin_ore'), opaque: true, light: 0 },
  [BlockId.GoldOre]: { name: 'GoldOre', ruName: 'Золотая руда', tiles: T('gold_ore', 'gold_ore'), opaque: true, light: 0 },
  [BlockId.NiterOre]: { name: 'NiterOre', ruName: 'Селитровая руда', tiles: T('niter_ore', 'niter_ore'), opaque: true, light: 0 },
  [BlockId.SulfurOre]: { name: 'SulfurOre', ruName: 'Серная руда', tiles: T('sulfur_ore', 'sulfur_ore'), opaque: true, light: 0 },
  [BlockId.RedstoneOre]: { name: 'RedstoneOre', ruName: 'Руда красного камня', tiles: T('redstone_ore', 'redstone_ore'), opaque: true, light: 0 },
  [BlockId.LapisOre]: { name: 'LapisOre', ruName: 'Лазуритовая руда', tiles: T('lapis_ore', 'lapis_ore'), opaque: true, light: 0 },
  [BlockId.DiamondOre]: { name: 'DiamondOre', ruName: 'Алмазная руда', tiles: T('diamond_ore', 'diamond_ore'), opaque: true, light: 0 },
  [BlockId.EmeraldOre]: { name: 'EmeraldOre', ruName: 'Изумрудная руда', tiles: T('emerald_ore', 'emerald_ore'), opaque: true, light: 0 },
  [BlockId.BerryLingonberry]: { name: 'BerryLingonberry', ruName: 'Куст брусники', tiles: T('plant_berry_lingonberry', 'plant_berry_lingonberry'), ripeTiles: T('plant_berry_lingonberry_ripe', 'plant_berry_lingonberry_ripe'), opaque: false, light: 0, cutout: true, crossed: true },
  [BlockId.BerryStrawberry]: { name: 'BerryStrawberry', ruName: 'Куст земляники', tiles: T('plant_berry_strawberry', 'plant_berry_strawberry'), ripeTiles: T('plant_berry_strawberry_ripe', 'plant_berry_strawberry_ripe'), opaque: false, light: 0, cutout: true, crossed: true },
  [BlockId.BerrySeaBuckthorn]: { name: 'BerrySeaBuckthorn', ruName: 'Куст облепихи', tiles: T('plant_berry_seabuckthorn', 'plant_berry_seabuckthorn'), ripeTiles: T('plant_berry_seabuckthorn_ripe', 'plant_berry_seabuckthorn_ripe'), opaque: false, light: 0, cutout: true, crossed: true },
  [BlockId.TallGrass]: { name: 'TallGrass', ruName: 'Высокая трава', tiles: T('plant_tall_grass', 'plant_tall_grass'), opaque: false, light: 0, cutout: true, crossed: true },
  [BlockId.FlowerPoppy]: { name: 'FlowerPoppy', ruName: 'Мак', tiles: T('plant_flower_poppy', 'plant_flower_poppy'), opaque: false, light: 0, cutout: true, crossed: true },
  [BlockId.FlowerDandelion]: { name: 'FlowerDandelion', ruName: 'Одуванчик', tiles: T('plant_flower_dandelion', 'plant_flower_dandelion'), opaque: false, light: 0, cutout: true, crossed: true },
  [BlockId.FlowerCornflower]: { name: 'FlowerCornflower', ruName: 'Василёк', tiles: T('plant_flower_cornflower', 'plant_flower_cornflower'), opaque: false, light: 0, cutout: true, crossed: true },
  [BlockId.FlowerChamomile]: { name: 'FlowerChamomile', ruName: 'Ромашка', tiles: T('plant_flower_chamomile', 'plant_flower_chamomile'), opaque: false, light: 0, cutout: true, crossed: true },
  [BlockId.MushroomRed]: { name: 'MushroomRed', ruName: 'Красный гриб', tiles: T('plant_mushroom_red', 'plant_mushroom_red'), opaque: false, light: 0, cutout: true, crossed: true },
  [BlockId.MushroomBrown]: { name: 'MushroomBrown', ruName: 'Коричневый гриб', tiles: T('plant_mushroom_brown', 'plant_mushroom_brown'), opaque: false, light: 0, cutout: true, crossed: true },
  [BlockId.Reed]: { name: 'Reed', ruName: 'Тростник', tiles: T('plant_reed', 'plant_reed'), opaque: false, light: 0, cutout: true, crossed: true },
  // Факел: непрозрачный для мешера (иначе нужен отдельный cutout-проход),
  // но со светом 14 — ровно как в каноне.
  [BlockId.Torch]: { name: 'Torch', ruName: 'Факел', tiles: T('torch', 'torch'), opaque: true, light: 14 },
  [BlockId.LeavesPine]: { name: 'LeavesPine', ruName: 'Хвоя сосны', tiles: T('leaves_pine', 'leaves_pine'), opaque: false, light: 0, cutout: true, tintable: true, wind: 1 },
};

/** Exclusive high-state-bit boundary; every base BlockId must fit in 15 bits. */
export const MAX_BLOCK_ID = 0x7fff;
/** Хотбар: слот 8 — Светящийся камень вместо Булыжника */
export const HOTBAR_ORDER: number[] = [
  BlockId.Grass,
  BlockId.Dirt,
  BlockId.Stone,
  BlockId.Sand,
  BlockId.Log,
  BlockId.Leaves,
  BlockId.Planks,
  BlockId.Glowrock,
  BlockId.Brick,
];

export const BERRY_BUSH_IDS: ReadonlySet<number> = new Set([
  BlockId.BerryLingonberry, BlockId.BerryStrawberry, BlockId.BerrySeaBuckthorn,
]);

export const RESOURCE_PLANT_IDS: ReadonlySet<number> = new Set([
  ...BERRY_BUSH_IDS, BlockId.TallGrass, BlockId.FlowerPoppy, BlockId.FlowerDandelion,
  BlockId.FlowerCornflower, BlockId.FlowerChamomile, BlockId.MushroomRed, BlockId.MushroomBrown, BlockId.Reed,
  BlockId.TeaBush, BlockId.AsianIris, BlockId.AsianFern, BlockId.RainbowBloom, BlockId.PrismGrass,
  BlockId.BlueberryBush, BlockId.MintPatch, BlockId.AloeVera, BlockId.SaffronFlower,
]);

export function isBerryBushId(id: number): boolean { return BERRY_BUSH_IDS.has(id); }
export function isKnownBlockId(id: number): boolean { return Object.prototype.hasOwnProperty.call(BLOCKS, id); }

/** Blocks the explosion planner must never edit, regardless of radius or water. */
export function isBlastProtected(id: number): boolean { return id === BlockId.Bedrock; }

export function getBlockDef(id: number): BlockDef {
  return BLOCKS[id] ?? BLOCKS[BlockId.Air];
}

export function isOpaque(id: number): boolean {
  return getBlockDef(id).opaque;
}

const LEAF_IDS = new Set<number>([
  BlockId.Leaves,
  BlockId.LeavesSakura,
  BlockId.LeavesOak,
  BlockId.LeavesMaple,
  BlockId.LeavesAsh,
  BlockId.LeavesBirch,
  BlockId.LeavesLinden,
  BlockId.LeavesPine, BlockId.LeavesSpruce, BlockId.LeavesCedar, BlockId.LeavesFir,
  BlockId.LeavesLarch, BlockId.LeavesPineSnow, BlockId.LeavesSpruceSnow, BlockId.LeavesCedarSnow,
  BlockId.LeavesFirSnow, BlockId.LeavesLarchSnow, BlockId.LeavesBaobab, BlockId.LeavesPalm,
  BlockId.LeavesMagnolia, BlockId.LeavesSequoia, BlockId.LeavesRainbow,
]);

export function isLeaves(id: number): boolean {
  return LEAF_IDS.has(id);
}

/** Блок — cutout (рисуется материалом листвы с alphaTest) */
export function isCutout(id: number): boolean {
  return getBlockDef(id).cutout === true;
}

export function isCrossedPlant(id: number): boolean {
  return getBlockDef(id).crossed === true;
}

/** World collision excludes fluid and crossed resource plants from solid voxels. */
export function isSolidForCollision(id: number): boolean {
  return id !== BlockId.Air && id !== BlockId.Water && !isCrossedPlant(id);
}

/** Блок тинтуется цветом биома */
export function isTintable(id: number): boolean {
  return getBlockDef(id).tintable === true;
}

/** Блок качается на ветру (вес 0..1) */
export function windWeight(id: number): number {
  return getBlockDef(id).wind ?? 0;
}

/** Блок — ствол любой породы */
export function isBark(id: number): boolean {
  return (
    id === BlockId.Log ||
    id === BlockId.BarkMaple ||
    id === BlockId.BarkAsh ||
    id === BlockId.BarkBirch ||
    id === BlockId.BarkLinden ||
    id === BlockId.BarkPine ||
    id === BlockId.LogSpruce || id === BlockId.LogCedar || id === BlockId.LogFir || id === BlockId.LogLarch ||
    id === BlockId.LogBaobab || id === BlockId.LogSaxaul || id === BlockId.LogPalm ||
    id === BlockId.LogMagnolia || id === BlockId.LogSequoia || id === BlockId.LogRainbow
  );
}

/** Собственная яркость света блока (seed для flood-fill) */
export function blockLightValue(id: number): number {
  return getBlockDef(id).light;
}

export function tileForFace(id: number, faceDirY: number | null, berryReady = false): TileName {
  const def = getBlockDef(id);
  const tiles = berryReady && def.ripeTiles ? def.ripeTiles : def.tiles;
  if (faceDirY === 1) return tiles.top;
  if (faceDirY === -1) return tiles.bottom;
  return tiles.side;
}

export function getBlockColor(id: number): number {
  // Финальный цвет даёт текстура; вершинный цвет хранит AO × направленное затенение
  void id;
  return 0xffffff;
}
