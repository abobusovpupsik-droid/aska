/**
 * Чистая арифметика расположения тайлов в атласе.
 * Используется и main thread (TextureAtlas), и Web Worker (UV без DOM),
 * и Node-утилита генерации превью (scripts/gen-atlas-preview.mjs).
 */

export const TILE = 32;
export const GAP = 4; // мипы усредняют пиксели — зазор должен быть шире, иначе тайлы «перетекают»
export const ATLAS_SIZE = 512;
export const INSET_PX = 0.75;
export const INSET_UV = INSET_PX / ATLAS_SIZE;

export type TileName =
  | 'grass_top'
  | 'grass_side'
  | 'dirt'
  | 'stone'
  | 'sand'
  | 'planks'
  | 'log_side'
  | 'log_top'
  | 'leaves'
  | 'cobble'
  | 'brick'
  | 'gravel'
  | 'glowrock'
  | 'water'
  | 'leaves_sakura'
  // --- Б-4: кора по породам + листва по породам (cutout) ---
  | 'bark_oak'
  | 'bark_maple'
  | 'bark_ash'
  | 'bark_birch'
  | 'bark_linden'
  | 'bark_pine'
  | 'leaves_oak'
  | 'leaves_maple'
  | 'leaves_ash'
  | 'leaves_birch'
  | 'leaves_linden'
  | 'leaves_pine'
  // --- Ф5-1: руды и факел ---
  | 'coal_ore'
  | 'iron_ore'
  | 'torch'
  | 'copper_ore' | 'tin_ore' | 'gold_ore' | 'niter_ore' | 'sulfur_ore'
  | 'redstone_ore' | 'lapis_ore' | 'diamond_ore' | 'emerald_ore'
  // Ф5-2 targetable resource plants (separate from decorative flora instances)
  | 'plant_berry_lingonberry' | 'plant_berry_lingonberry_ripe'
  | 'plant_berry_strawberry' | 'plant_berry_strawberry_ripe'
  | 'plant_berry_seabuckthorn' | 'plant_berry_seabuckthorn_ripe'
  | 'plant_tall_grass' | 'plant_flower_poppy' | 'plant_flower_dandelion'
  | 'plant_flower_cornflower' | 'plant_flower_chamomile'
  | 'plant_mushroom_red' | 'plant_mushroom_brown' | 'plant_reed'
  | 'clay'
  // Подшаг 5 station block art (append-only atlas entries).
  | 'workbench_top' | 'workbench_side' | 'furnace'
  // Phase 5.3 biome surfaces, species and snow variants (append-only).
  | 'bark_spruce' | 'leaves_spruce' | 'bark_cedar' | 'leaves_cedar'
  | 'bark_fir' | 'leaves_fir' | 'bark_larch' | 'leaves_larch'
  | 'leaves_pine_snow' | 'leaves_pine_snow_top'
  | 'leaves_spruce_snow' | 'leaves_spruce_snow_top'
  | 'leaves_cedar_snow' | 'leaves_cedar_snow_top'
  | 'leaves_fir_snow' | 'leaves_fir_snow_top'
  | 'leaves_larch_snow' | 'leaves_larch_snow_top'
  | 'bark_baobab' | 'leaves_baobab' | 'bark_saxaul' | 'bark_palm' | 'palm_fronds'
  | 'yucca' | 'snow' | 'snow_grass_side' | 'ice' | 'sandstone'
  | 'cactus_top' | 'cactus_side' | 'dry_grass' | 'dead_bush' | 'lichen'
  // Phase 5.4.5 append-only art: seven new block tiles plus TeaLeaf icon.
  | 'bark_magnolia' | 'leaves_magnolia' | 'tea_bush' | 'tea_leaf'
  | 'bark_sequoia' | 'leaves_sequoia' | 'bark_rainbow' | 'leaves_rainbow'
  | 'plant_asian_iris' | 'plant_asian_fern' | 'plant_rainbow_bloom' | 'plant_prism_grass'
  // Phase 5.4.6 append-only block and material art.
  | 'tnt' | 'bedrock' | 'sakura_screen' | 'prism_decor'
  | 'green_tea' | 'sakura_petal' | 'prism_pollen'
  // Phase 5.4.6 content expansion: decor, lights, regional plants, materials, food and bronze armor.
  | 'sakura_floor' | 'prism_tile' | 'tea_crate' | 'pine_crate' | 'palm_mat'
  | 'baobab_totem' | 'clay_pot' | 'sakura_lantern' | 'prism_lamp'
  | 'plant_blueberry' | 'plant_mint' | 'plant_aloe' | 'plant_saffron'
  | 'blueberry' | 'mint_leaf' | 'aloe_gel' | 'saffron' | 'pine_pitch'
  | 'blueberry_jam' | 'mint_tea' | 'aloe_drink' | 'saffron_stew' | 'prism_candy'
  | 'bronze_helmet' | 'bronze_chestplate' | 'bronze_leggings' | 'bronze_boots';

export const TILE_ORDER: TileName[] = [
  'grass_top',
  'grass_side',
  'dirt',
  'stone',
  'sand',
  'planks',
  'log_side',
  'log_top',
  'leaves',
  'cobble',
  'brick',
  'gravel',
  'glowrock', // новый тайл ВСЕГДА добавляем в конец — UV ранее созданных не сдвигаются
  'water',    // (жидкости, Подшаг Б-3)
  'leaves_sakura', // (сакура, Б-3.5)
  // Б-4: сначала все коры, потом вся листва — так проще сверять глазами
  'bark_oak', 'bark_maple', 'bark_ash', 'bark_birch', 'bark_linden', 'bark_pine',
  'leaves_oak', 'leaves_maple', 'leaves_ash', 'leaves_birch', 'leaves_linden', 'leaves_pine',
  // Ф5-1: руды и факел — только в конец, UV прежних тайлов не сдвигаются
  'coal_ore', 'iron_ore', 'torch',
  'copper_ore', 'tin_ore', 'gold_ore', 'niter_ore', 'sulfur_ore',
  'redstone_ore', 'lapis_ore', 'diamond_ore', 'emerald_ore',
  // Append-only resource-plant art tiles.
  'plant_berry_lingonberry', 'plant_berry_lingonberry_ripe',
  'plant_berry_strawberry', 'plant_berry_strawberry_ripe',
  'plant_berry_seabuckthorn', 'plant_berry_seabuckthorn_ripe',
  'plant_tall_grass', 'plant_flower_poppy', 'plant_flower_dandelion',
  'plant_flower_cornflower', 'plant_flower_chamomile',
  'plant_mushroom_red', 'plant_mushroom_brown', 'plant_reed',
  'clay',
  'workbench_top', 'workbench_side', 'furnace',
  'bark_spruce', 'leaves_spruce', 'bark_cedar', 'leaves_cedar',
  'bark_fir', 'leaves_fir', 'bark_larch', 'leaves_larch',
  'leaves_pine_snow', 'leaves_pine_snow_top', 'leaves_spruce_snow', 'leaves_spruce_snow_top',
  'leaves_cedar_snow', 'leaves_cedar_snow_top', 'leaves_fir_snow', 'leaves_fir_snow_top',
  'leaves_larch_snow', 'leaves_larch_snow_top',
  'bark_baobab', 'leaves_baobab', 'bark_saxaul', 'bark_palm', 'palm_fronds',
  'yucca', 'snow', 'snow_grass_side', 'ice', 'sandstone',
  'cactus_top', 'cactus_side', 'dry_grass', 'dead_bush', 'lichen',
  // Phase 5.4.5: append-only; prior UV entries remain unchanged.
  'bark_magnolia', 'leaves_magnolia', 'tea_bush', 'tea_leaf',
  'bark_sequoia', 'leaves_sequoia', 'bark_rainbow', 'leaves_rainbow',
  // Phase 5.4.5 follow-up: Asian/Rainbow ground-flora cutouts, append-only.
  'plant_asian_iris', 'plant_asian_fern', 'plant_rainbow_bloom', 'plant_prism_grass',
  // Phase 5.4.6: TNT, protected stone, opaque decor and resource icons.
  'tnt', 'bedrock', 'sakura_screen', 'prism_decor', 'green_tea', 'sakura_petal', 'prism_pollen',
  // Phase 5.4.6 content expansion; append-only preserves every UV above.
  'sakura_floor', 'prism_tile', 'tea_crate', 'pine_crate', 'palm_mat',
  'baobab_totem', 'clay_pot', 'sakura_lantern', 'prism_lamp',
  'plant_blueberry', 'plant_mint', 'plant_aloe', 'plant_saffron',
  'blueberry', 'mint_leaf', 'aloe_gel', 'saffron', 'pine_pitch',
  'blueberry_jam', 'mint_tea', 'aloe_drink', 'saffron_stew', 'prism_candy',
  'bronze_helmet', 'bronze_chestplate', 'bronze_leggings', 'bronze_boots',
];

export interface TileRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/** Детерминированные UV-rect всех тайлов ([0,1], v=0 — верх canvas) */
export function computeTileRects(): Map<TileName, TileRect> {
  const cols = Math.floor(ATLAS_SIZE / (TILE + GAP));
  const rects = new Map<TileName, TileRect>();
  TILE_ORDER.forEach((name, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const ox = col * (TILE + GAP);
    const oy = row * (TILE + GAP);
    rects.set(name, {
      u0: (ox + INSET_PX) / ATLAS_SIZE,
      v0: (oy + INSET_PX) / ATLAS_SIZE,
      u1: (ox + TILE - INSET_PX) / ATLAS_SIZE,
      v1: (oy + TILE - INSET_PX) / ATLAS_SIZE,
    });
  });
  return rects;
}

export function tileUv(name: TileName): TileRect {
  const rects = computeTileRects();
  const r = rects.get(name);
  if (!r) throw new Error(`Tile not in atlas: ${name}`);
  return r;
}
