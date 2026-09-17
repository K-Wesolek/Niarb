/**
 * Block reordering for the notebook feed (TASKS P3-5).
 *
 * Kept pure and separate from the hook: the backend rejects anything that is
 * not a full permutation of the visible blocks (a partial list would silently
 * drop steps from the record), so this is the piece that has to be right.
 */

/** Move the block at `index` one slot in `direction`, returning the new id order.
 *  Returns null when the move would fall off either end. */
export function swapAt(
  ids: string[],
  index: number,
  direction: -1 | 1,
): string[] | null {
  const target = index + direction;
  if (index < 0 || index >= ids.length) return null;
  if (target < 0 || target >= ids.length) return null;
  const next = [...ids];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** True when `next` reorders `ids` without adding or losing any block. */
export function isPermutationOf(next: string[], ids: string[]): boolean {
  if (next.length !== ids.length) return false;
  const a = [...next].sort();
  const b = [...ids].sort();
  return a.every((v, i) => v === b[i]);
}
