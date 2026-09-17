import { describe, it, expect } from 'vitest';
import { formatMetric, qcPlotUrl } from '../components/preprocessing/QcPanel';

describe('quality-check panel helpers', () => {
  it('turns a backend plot path into an absolute backend URL', () => {
    expect(qcPlotUrl('/plots/abc/qc_motion_correction_fd_trace.png')).toBe(
      'http://localhost:8645/plots/abc/qc_motion_correction_fd_trace.png',
    );
    expect(qcPlotUrl('http://elsewhere/x.png')).toBe('http://elsewhere/x.png');
  });

  it('formats metrics without lying about precision', () => {
    expect(formatMetric(36)).toBe('36');
    expect(formatMetric(0.2414)).toBe('0.241');
    expect(formatMetric(0.00001234)).toBe('1.23e-5');
    expect(formatMetric(null)).toBe('—');
    expect(formatMetric([6, 6, 6])).toBe('6, 6, 6');
    expect(formatMetric({ CSF: 572.4 })).toBe('CSF: 572.400');
    expect(formatMetric('mni_priors')).toBe('mni_priors');
  });
});
