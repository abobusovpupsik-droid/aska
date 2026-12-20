import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UI_BIOME_COLORS, UI_LOADING_COLORS, UI_THEME_CSS } from '../src/game/uiTheme.ts';

const files = [
  'index.html', 'src/game/Menu.ts', 'src/game/LoadingSand.ts', 'src/engine/Game.ts',
  'src/game/InventoryScreen.ts', 'src/game/RecipeBook.ts',
];
// ItemIcons.ts is procedural item artwork (not UI chrome); MenuBackdrop and
// world/rendering shaders are 3D content rather than themed screen surfaces.
const definitions = new Set([...UI_THEME_CSS.matchAll(/(--ui-[\w-]+)\s*:/g)].map((match) => match[1]));
const references = new Set();
const hardcodedColors = [];
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(/var\((--ui-[\w-]+)/g)) references.add(match[1]);
  for (const match of text.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) hardcodedColors.push(`${file}: ${match[0]}`);
  for (const match of text.matchAll(/\b(?:rgba?|hsla?)\s*\(([^)]*)\)/gi)) {
    if (!/var\(\s*--ui-/.test(match[1])) hardcodedColors.push(`${file}: ${match[0]}`);
  }
}
const unresolved = [...references].filter((reference) => !definitions.has(reference)).sort();
const missingBiomeTokens = Object.keys(UI_BIOME_COLORS).map((key) => `--ui-biome-${key}`).filter((key) => !definitions.has(key));
assert.deepEqual(unresolved, [], `all UI var() references must resolve: ${unresolved.join(', ')}`);
assert.deepEqual(hardcodedColors, [], `UI surfaces must consume shared theme colors: ${hardcodedColors.join(', ')}`);
assert.deepEqual(missingBiomeTokens, [], `biome UI palette must be exposed as theme tokens: ${missingBiomeTokens.join(', ')}`);
for (const value of Object.values(UI_LOADING_COLORS)) assert.ok(UI_THEME_CSS.includes(value), `loading palette token is mirrored in theme: ${value}`);
console.log(`UI token audit PASS: ${references.size} resolved references; ${definitions.size} tokens; ${files.length} UI sources have no ad hoc color literals; biome/loading palettes share theme constants.`);
