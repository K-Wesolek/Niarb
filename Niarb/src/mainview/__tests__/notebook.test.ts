import { describe, it, expect } from 'vitest';
import { swapAt, isPermutationOf } from '../components/notebook/notebookOrder';

/**
 * Phase 3 — the Notebook absorbed Analysis and Dashboard (TASKS P3-4/P3-5).
 */

describe('notebook block reordering', () => {
  const ids = ['a', 'b', 'c', 'd'];

  it('moves a block up', () => {
    expect(swapAt(ids, 2, -1)).toEqual(['a', 'c', 'b', 'd']);
  });

  it('moves a block down', () => {
    expect(swapAt(ids, 0, 1)).toEqual(['b', 'a', 'c', 'd']);
  });

  it('refuses to move past either end instead of dropping a block', () => {
    expect(swapAt(ids, 0, -1)).toBeNull();
    expect(swapAt(ids, 3, 1)).toBeNull();
  });

  it('always returns a full permutation — the backend rejects anything less', () => {
    for (let i = 0; i < ids.length; i++) {
      for (const dir of [-1, 1] as const) {
        const next = swapAt(ids, i, dir);
        if (next) expect(isPermutationOf(next, ids)).toBe(true);
      }
    }
  });

  it('spots a list that lost or gained a block', () => {
    expect(isPermutationOf(['a', 'b', 'c'], ids)).toBe(false);
    expect(isPermutationOf(['a', 'b', 'c', 'e'], ids)).toBe(false);
  });
});
