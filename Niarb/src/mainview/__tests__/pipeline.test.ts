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
  it('returns six ordered stages', () => {
    const s = derivePipelineState(base);
    expect(s.map((x) => x.id)).toEqual([
      'upload', 'preprocessing', 'visualization', 'analysis', 'notebook', 'export',
    ]);
  });

  it('marks the current page active', () => {
    const s = derivePipelineState({ ...base, currentPage: 'analysis' });
    expect(s.find((x) => x.id === 'analysis')!.status).toBe('active');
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
