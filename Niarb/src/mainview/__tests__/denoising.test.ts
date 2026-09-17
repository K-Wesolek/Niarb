import { describe, it, expect } from 'vitest';
import {
  MEASURE_COPY,
  POLICY_COPY,
  confoundAvailability,
  defaultConfig,
  describeRequest,
} from '../components/denoising/denoisingCopy';
import { DenoisingRequestError } from '../services/api';

describe('denoising defaults', () => {
  it('mirrors the backend defaults (SPEC-DENOISING §3.3 / §4)', () => {
    const c = defaultConfig('/tmp/sub_mc.nii.gz');
    expect(c.file_path).toBe('/tmp/sub_mc.nii.gz');
    expect(c.bandpass).toEqual({ enabled: true, low_hz: 0.01, high_hz: 0.1, detrend: true });
    expect(c.outliers.fd_thresh_mm).toBe(0.5);
    expect(c.outliers.std_dvars_thresh).toBe(1.5);
    // Global-signal outlier detection and every confound are OFF by default.
    expect(c.outliers.gs_z_thresh).toBeNull();
    expect(c.confounds).toEqual({
      compcor_n: 0,
      motion: false,
      motion_derivatives: false,
      wm_csf: false,
      global_signal: false,
    });
    expect(c.qc).toBe(true);
  });
});

describe('confound availability', () => {
  it('explains every option it greys out instead of just disabling it', () => {
    const a = confoundAvailability(['compcor', 'global_signal']);
    expect(a.compcor_n.enabled).toBe(true);
    expect(a.global_signal.enabled).toBe(true);
    for (const key of ['motion', 'motion_derivatives', 'wm_csf'] as const) {
      expect(a[key].enabled).toBe(false);
      expect(a[key].reason).toBeTruthy();
    }
    expect(a.motion.reason).toContain('_mc_motion.tsv');
    expect(a.wm_csf.reason).toContain('Tissue segmentation');
  });

  it('enables what the sidecars support', () => {
    const a = confoundAvailability([
      'compcor', 'motion', 'motion_derivatives', 'wm_csf', 'global_signal',
    ]);
    expect(a.motion.enabled).toBe(true);
    expect(a.wm_csf.enabled).toBe(true);
  });
});

describe('the run summary shown before the user commits', () => {
  it('names the band, the thresholds and the policy', () => {
    const c = defaultConfig('/tmp/x.nii.gz');
    const text = describeRequest(c);
    expect(text).toContain('band-pass 0.01–0.1 Hz');
    expect(text).toContain('FD > 0.5 mm');
    expect(text).toContain('std-DVARS > 1.5');
    expect(text).toContain('flag only');
  });

  it('says plainly when nothing will be filtered or checked', () => {
    const c = defaultConfig('/tmp/x.nii.gz');
    c.bandpass.enabled = false;
    c.outliers.enabled = false;
    expect(describeRequest(c)).toBe('no filtering · no outlier check');
  });

  it('lists the confounds that were switched on', () => {
    const c = defaultConfig('/tmp/x.nii.gz');
    c.confounds.compcor_n = 5;
    c.confounds.motion = true;
    expect(describeRequest(c)).toContain('regress compcor_n, motion');
  });
});

describe('educational copy', () => {
  it('gives every removal policy a use AND a cost — never a free lunch', () => {
    for (const key of ['flag', 'censor', 'spike_regress'] as const) {
      const c = POLICY_COPY[key];
      expect(c.label).toBeTruthy();
      expect(c.what).toBeTruthy();
      expect(c.when).toBeTruthy();
      expect(c.cost).toBeTruthy();
    }
    expect(POLICY_COPY.censor.what).toContain('fewer volumes');
    expect(POLICY_COPY.flag.cost).toContain('still in your data');
  });

  it('explains each detector in plain language', () => {
    for (const key of ['fd_mm', 'std_dvars', 'gs_z'] as const) {
      expect(MEASURE_COPY[key].label).toBeTruthy();
      expect(MEASURE_COPY[key].what.length).toBeGreaterThan(40);
    }
  });
});

describe('DenoisingRequestError', () => {
  it('carries the backend reason code so the UI can focus the right field', () => {
    const err = new DenoisingRequestError('tr_required', 'This file has no usable TR.');
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('tr_required');
    expect(err.message).toContain('no usable TR');
  });
});
