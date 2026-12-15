import { BlockId } from '../world/BlockRegistry';

export type StationType = 'workbench' | 'furnace';
/** Only the front-most raycast target is passed here; unrelated blocks pass through. */
export function stationTypeForBlock(blockId: number): StationType | null {
  if (blockId === BlockId.Workbench) return 'workbench';
  if (blockId === BlockId.Furnace) return 'furnace';
  return null;
}
