import { describe, it, expect } from 'vitest';
import { swapAt, isPermutationOf } from '../components/notebook/notebookOrder';
import { ANALYSES } from '../components/notebook/analysisCatalog';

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

describe('analysis catalog honesty', () => {
  /** The dispatcher in backend/api/analysis.py accepts exactly these two and
   *  raises "Unknown algorithm" for anything else. Offering more would be
   *  offering buttons that cannot work. */
  const BACKEND_SUPPORTED = ['correlation', 'graph_measures'];

  it('offers only algorithms the backend can actually run', () => {
    for (const a of ANALYSES) {
      expect(BACKEND_SUPPORTED).toContain(a.id);
    }
  });

  it('offers every algorithm the backend supports', () => {
    expect(ANALYSES.map((a) => a.id).sort()).toEqual([...BACKEND_SUPPORTED].sort());
  });

  it('lists no machine-learning algorithm — ML was removed from the product', () => {
    const dead = ['svm', 'random_forest', 'logistic_regression', 'cnn', 'kmeans',
      'pca', 'ica', 'tsne', 'hierarchical', 'mvpa_searchlight', 'rsa', 'nbs',
      'permutation_test', 'bayesian_classification'];
    const offered = ANALYSES.map((a) => a.id as string);
    for (const d of dead) expect(offered).not.toContain(d);
  });

  it('explains each mode in plain language and states its limits', () => {
    for (const a of ANALYSES) {
      expect(a.whatItIs.length).toBeGreaterThan(40);
      expect(a.limitations.length).toBeGreaterThan(0);
      expect(a.packageNote).toBeTruthy();
    }
  });

  it('every correlation measure it offers is one the backend implements', () => {
    const backendMethods = ['correlation', 'partial_correlation', 'covariance'];
    const spec = ANALYSES.find((a) => a.id === 'correlation')!;
    const methods = spec.params.find((p) => p.key === 'method')!.options!;
    for (const m of methods) expect(backendMethods).toContain(m.value);
  });
});
