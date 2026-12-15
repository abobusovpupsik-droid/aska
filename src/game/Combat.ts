import type { ItemDef } from './items';

export const PLAYER_MAX_HEALTH = 20;
export const ARMOR_REDUCTION_PER_POINT = 0.04;
export const ARMOR_REDUCTION_CAP = 0.8;

export function mitigateDamage(raw: number, defense: number): number {
  const safeRaw = Number.isFinite(raw) ? Math.max(0, raw) : 0;
  const safeDefense = Number.isFinite(defense) ? Math.max(0, defense) : 0;
  const reduction = Math.min(ARMOR_REDUCTION_CAP, safeDefense * ARMOR_REDUCTION_PER_POINT);
  return safeRaw * (1 - reduction);
}

export function healHealth(current: number, maximum: number, amount: number): number {
  const hp = Number.isFinite(current) ? current : 0;
  const max = Number.isFinite(maximum) ? Math.max(0, maximum) : 0;
  const heal = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  return Math.max(0, Math.min(max, hp + heal));
}

export interface RangedUseState {
  readyAt: number;
  shotsFired: number;
}
export interface RangedUseResult { fired: boolean; state: RangedUseState; ammoItemId: number | null; damage: number }

/** Pure musket gate: one ammo per shot, then wait the weapon's reload interval. */
export function tryFireRangedWeapon(
  weapon: ItemDef['weapon'],
  state: RangedUseState,
  now: number,
  availableAmmo: (ammoId: number) => boolean,
): RangedUseResult {
  const ranged = weapon?.ranged;
  if (!ranged || now < state.readyAt || !availableAmmo(ranged.ammoItemId)) {
    return { fired: false, state, ammoItemId: null, damage: 0 };
  }
  return {
    fired: true,
    state: { readyAt: now + Math.max(0, ranged.reloadSeconds), shotsFired: state.shotsFired + 1 },
    ammoItemId: ranged.ammoItemId,
    damage: Math.max(0, ranged.damage),
  };
}
