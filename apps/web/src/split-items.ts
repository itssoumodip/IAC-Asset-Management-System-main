/** Same limit as the API: a larger batch stays one record. */
export const MAX_SPLIT = 100;

export type SplitItem = { id: string; assetCode: string; version: number };

// The units the database counts as single items (migration 067); metres, litres… are measured.
const COUNTED = new Set([
  '', 'pc', 'pcs', 'piece', 'pieces', 'no', 'nos', 'number', 'numbers', 'unit', 'units', 'set', 'sets', 'ea', 'each',
]);

/** Whether a quantity is several countable items that can each have their own record. */
export function canSplit(quantity: unknown, unit: string | null | undefined) {
  const n = Number(quantity);
  return Number.isInteger(n) && n > 1 && n <= MAX_SPLIT && COUNTED.has((unit ?? '').trim().toLowerCase());
}
