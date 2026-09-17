import { describe, it, expect } from 'vitest';
import { derivePipelineState } from '../services/pipeline';

const base = {
  currentPage: 'upload',
  hasDataset: false,
  preprocessingDone: false,
  hasActiveVolume: false,
  analysisDone: false,
  hasProvenance: false,
  exported: false,
};

describe('derivePipelineState', () => {
  it('returns five ordered stages -- Analysis folded into Notebook', () => {
    const s = derivePipelineState(base);
    expect(s.map((x) => x.id)).toEqual([
      'upload', 'preprocessing', 'visualization', 'notebook', 'export',
    ]);
  });

  it('marks the current page active', () => {
    const s = derivePipelineState({ ...base, currentPage: 'notebook' });
    expect(s.find((x) => x.id === 'notebook')!.status).toBe('active');
  });

  it('a completed analysis marks the Notebook stage done', () => {
    // Analysis is no longer its own stage (TASKS P3-4), so a finished analysis
    // has to land somewhere -- it counts towards the Notebook.
    const s = derivePipelineState({ ...base, analysisDone: true });
    expect(s.find((x) => x.id === 'notebook')!.status).toBe('done');
  });

  it('marks completed stages done', () => {
    const s = derivePipelineState({
      ...base, currentPage: 'visualization', hasDataset: true,
      preprocessingDone: true, hasProvenance: true,
    });
    expect(s.find((x) => x.id === 'upload')!.status).toBe('done');
    expect(s.find((x) => x.id === 'preprocessing')!.status).toBe('done');
    expect(s.find((x) => x.id === 'notebook')!.status).toBe('done');
    expect(s.find((x) => x.id === 'export')!.status).toBe('pending');
  });

  it('active wins over done for the current page', () => {
    const s = derivePipelineState({ ...base, currentPage: 'upload', hasDataset: true });
    expect(s.find((x) => x.id === 'upload')!.status).toBe('active');
  });
});
