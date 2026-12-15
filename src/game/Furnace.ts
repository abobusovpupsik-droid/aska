import { checkStack, type ItemStack, type Slot } from './Inventory';
import { BlockId, isBark } from '../world/BlockRegistry';
import { getItemDef, MaterialItemId } from './items';
import { findSmeltRecipe } from './Crafting';

export interface FurnaceState {
  input: Slot;
  fuel: Slot;
  output: Slot;
  /** Fraction complete for current input, clamped to [0, 1]. */
  progress: number;
  /** Remaining seconds on the currently burning fuel. */
  burnTime: number;
  /** Full burn duration, used to render the fuel gauge. */
  burnDuration: number;
}
export type FurnaceSaveEntry = [number, number, number, FurnaceState];

export const createFurnaceState = (): FurnaceState => ({
  input: null, fuel: null, output: null, progress: 0, burnTime: 0, burnDuration: 0,
});

export function cloneFurnaceState(state: FurnaceState): FurnaceState {
  return {
    input: state.input ? { ...state.input } : null,
    fuel: state.fuel ? { ...state.fuel } : null,
    output: state.output ? { ...state.output } : null,
    progress: state.progress,
    burnTime: state.burnTime,
    burnDuration: state.burnDuration,
  };
}

/** Fuel is data-backed by the shared `fuel` tag; durations are explicit and stable. */
export function burnSeconds(itemId: number): number {
  if (!getItemDef(itemId)?.tags?.includes('fuel')) return 0;
  if (itemId === MaterialItemId.Coal) return 8;
  if (itemId === MaterialItemId.Stick) return 0.75;
  // Logs and planks are both fuel, but a log lasts longer than a single plank.
  if (isBark(itemId)) return 4;
  if (itemId === BlockId.Planks) return 2;
  return 0;
}

export function validFurnaceState(state: unknown): state is FurnaceState {
  if (!state || typeof state !== 'object') return false;
  const s = state as FurnaceState;
  const validSlot = (slot: Slot): boolean => slot === null || (!!slot && checkStack(slot as ItemStack) === null);
  return validSlot(s.input) && validSlot(s.fuel) && validSlot(s.output) &&
    Number.isFinite(s.progress) && s.progress >= 0 && s.progress <= 1 &&
    Number.isFinite(s.burnTime) && s.burnTime >= 0 && s.burnTime <= 60 &&
    Number.isFinite(s.burnDuration) && s.burnDuration >= 0 && s.burnDuration <= 60 &&
    (s.burnTime === 0 || s.burnDuration >= s.burnTime) &&
    (!s.fuel || burnSeconds(s.fuel.id) > 0) &&
    (!s.input || !!findSmeltRecipe(s.input));
}

function outputFits(state: FurnaceState, id: number, count: number): boolean {
  if (!state.output) return true;
  if (state.output.id !== id) return false;
  return state.output.count + count <= (getItemDef(id)?.maxStack ?? 64);
}

/** Advance one machine deterministically. Fuel is only consumed if a valid smelt can proceed. */
export function tickFurnace(state: FurnaceState, dt: number): boolean {
  if (!Number.isFinite(dt) || dt <= 0) return false;
  const before = JSON.stringify(state);
  let remaining = Math.min(dt, 10);
  let safety = 0;
  while (remaining > 1e-8 && safety++ < 32) {
    const recipe = findSmeltRecipe(state.input);
    if (!recipe || !outputFits(state, recipe.out.id, recipe.out.count)) {
      if (!recipe) state.progress = 0;
      break;
    }
    if (state.burnTime <= 1e-8) {
      const fuelStack = state.fuel;
      const duration = fuelStack ? burnSeconds(fuelStack.id) : 0;
      if (duration <= 0) break;
      fuelStack!.count -= 1;
      if (fuelStack!.count <= 0) state.fuel = null;
      state.burnTime = duration;
      state.burnDuration = duration;
    }
    const timeToCook = (1 - state.progress) * recipe.seconds;
    const step = Math.min(remaining, state.burnTime, timeToCook);
    if (step <= 1e-8) break;
    state.burnTime = Math.max(0, state.burnTime - step);
    state.progress = Math.min(1, state.progress + step / recipe.seconds);
    remaining -= step;
    if (state.progress >= 1 - 1e-8) {
      state.progress = 0;
      if (state.input) {
        state.input.count -= 1;
        if (state.input.count <= 0) state.input = null;
      }
      if (state.output) state.output.count += recipe.out.count;
      else state.output = { id: recipe.out.id, count: recipe.out.count, durability: 0 };
    }
    // Avoid repeatedly entering an empty input slot at the end of an exact tick.
    if (!state.input) break;
  }
  state.progress = Math.max(0, Math.min(1, state.progress));
  state.burnTime = Math.max(0, state.burnTime);
  return before !== JSON.stringify(state);
}

/** Sparse coordinate-keyed storage; chunk eviction does not own machine state. */
export class FurnaceSystem {
  private states = new Map<string, FurnaceState>();
  static key(x: number, y: number, z: number): string { return `${x},${y},${z}`; }
  get(x: number, y: number, z: number): FurnaceState | null {
    return this.states.get(FurnaceSystem.key(x, y, z)) ?? null;
  }
  getOrCreate(x: number, y: number, z: number): FurnaceState {
    const key = FurnaceSystem.key(x, y, z);
    let state = this.states.get(key);
    if (!state) { state = createFurnaceState(); this.states.set(key, state); }
    return state;
  }
  remove(x: number, y: number, z: number): FurnaceState | null {
    const key = FurnaceSystem.key(x, y, z);
    const state = this.states.get(key);
    if (state) this.states.delete(key);
    return state ?? null;
  }
  update(dt: number): void {
    for (const state of this.states.values()) tickFurnace(state, dt);
  }
  snapshot(): FurnaceSaveEntry[] {
    const result: FurnaceSaveEntry[] = [];
    for (const [key, state] of [...this.states.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const [x, y, z] = key.split(',').map(Number);
      result.push([x, y, z, cloneFurnaceState(state)]);
    }
    return result;
  }
  restore(entries: readonly FurnaceSaveEntry[] | undefined): void {
    this.states.clear();
    if (!entries) return;
    for (const [x, y, z, state] of entries) {
      if (![x, y, z].every(Number.isInteger) || !validFurnaceState(state)) continue;
      this.states.set(FurnaceSystem.key(x, y, z), cloneFurnaceState(state));
    }
  }
}
