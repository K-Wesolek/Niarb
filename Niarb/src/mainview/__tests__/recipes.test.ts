import { describe, it, expect } from 'vitest';
import { markdownFor, pythonFor, importsFor } from '../services/provenance/recipes';
import type { ProvenanceEvent } from '../types/provenance';

const ev = <T extends ProvenanceEvent>(e: T): T => e;

describe('recipes', () => {
  it('dataset_loaded → markdown + python', () => {
    const e = ev({ id: '1', ts: 't', title: 'Dataset loaded', kind: 'dataset_loaded', fileCount: 24, formats: ['nifti'] });
    expect(markdownFor(e)).toContain('24');
    expect(pythonFor(e)).toContain('nib.load');
  });

  it('preprocessing_run smoothing emits nilearn smooth_img', () => {
    const e = ev({ id: '2', ts: 't', title: 'Spatial smoothing', kind: 'preprocessing_run', step: 'spatial_smoothing', params: { fwhm: 6 } });
    const py = pythonFor(e);
    expect(py).toContain('smooth_img');
    expect(py).toContain('fwhm=6');
    expect(markdownFor(e)).toContain('Spatial smoothing');
  });

  it('analysis_run emits a scikit-learn style snippet', () => {
    const e = ev({ id: '3', ts: 't', title: 'Group comparison', kind: 'analysis_run', goal: 'compare_groups', algorithm: 'svm', params: { C: 1 } });
    expect(pythonFor(e)).toContain('svm');
    expect(markdownFor(e)).toContain('compare_groups');
  });

  it('importsFor returns the union of needed imports, deduped + sorted', () => {
    const evs: ProvenanceEvent[] = [
      ev({ id: 'a', ts: 't', title: 'x', kind: 'dataset_loaded', fileCount: 1, formats: ['nifti'] }),
      ev({ id: 'b', ts: 't', title: 'y', kind: 'analysis_run', goal: 'g', algorithm: 'svm', params: {} }),
    ];
    const imports = importsFor(evs);
    expect(imports).toContain('import nibabel as nib');
    expect(imports.some((l) => l.includes('sklearn'))).toBe(true);
    expect(new Set(imports).size).toBe(imports.length);
  });

  it('analysis_run python reflects the chosen algorithm (not always SVC)', () => {
    const rf = ev({ id: '4', ts: 't', title: 'Predict', kind: 'analysis_run', goal: 'predict_outcome', algorithm: 'random_forest', params: { n_estimators: 200 } });
    const py = pythonFor(rf);
    expect(py).toContain('RandomForestClassifier(n_estimators=200)');
    expect(py).not.toContain('SVC(');
  });

  it('every kind has a recipe', () => {
    const kinds: ProvenanceEvent['kind'][] = ['dataset_loaded','groups_assigned','preprocessing_run','analysis_run','export'];
    for (const k of kinds) {
      const e = ev({ id: 'k', ts: 't', title: 't', kind: k, fileCount: 1, formats: [], groups: [], step: 's', params: {}, goal: 'g', algorithm: 'a', format: 'pdf', options: {} } as unknown as ProvenanceEvent);
      expect(typeof markdownFor(e)).toBe('string');
      expect(typeof pythonFor(e)).toBe('string');
    }
  });

  it('analysis_run unsupervised algorithms do not emit cross_val_score', () => {
    const km = ev({ id: '5', ts: 't', title: 'Cluster', kind: 'analysis_run', goal: 'find_regions', algorithm: 'kmeans', params: { n_clusters: 3 } });
    expect(pythonFor(km)).toContain('KMeans(n_clusters=3)');
    expect(pythonFor(km)).toContain('fit_predict');
    expect(pythonFor(km)).not.toContain('cross_val_score');
    const pca = ev({ id: '6', ts: 't', title: 'Reduce', kind: 'analysis_run', goal: 'find_regions', algorithm: 'pca', params: { n_components: 5 } });
    expect(pythonFor(pca)).toContain('PCA(n_components=5)');
    expect(pythonFor(pca)).toContain('fit_transform');
    expect(pythonFor(pca)).not.toContain('cross_val_score');
  });

  it('analysis_run generic branch emits valid python comments (no // )', () => {
    const e = ev({ id: '7', ts: 't', title: 'Custom', kind: 'analysis_run', goal: 'find_regions', algorithm: 'graph_measures', params: {} });
    const py = pythonFor(e);
    expect(py).not.toContain('//');
    expect(py).toContain("# algorithm: graph_measures");
  });
});
