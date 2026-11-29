/**
 * The words the Denoising tab says (docs/repolish/SPEC-DENOISING.md §7.3).
 *
 * Kept out of the component so the wording can be reviewed as prose and unit
 * tested as data. Every sentence here is educational copy the app *promises*
 * (CLAUDE.md §2.5: each step says what should have happened); none of it is
 * generated from a run, so none of it may state a result.
 */
import type { DenoisingRunConfig, OutlierPolicy } from '../../types';
import { bilingual, t } from '../../i18n';
import { MEASURE_COPY_PL, PANEL_NOTES_PL, POLICY_COPY_PL } from './denoisingCopy.pl';

export type PolicyCopy = { label: string; what: string; when: string; cost: string };
export type PanelNotes = Record<'outliers' | 'dvarsEcho' | 'bandpass' | 'confounds' | 'globalSignal', string>;

const POLICY_COPY_EN: Record<OutlierPolicy, PolicyCopy> = {
  flag: {
    label: 'Flag only',
    what: 'Nothing is removed. The bad volumes are listed and drawn, and the file keeps all of them.',
    when: 'Short runs, and the first look at a dataset you do not know yet.',
    cost: 'The artefacts are still in your data — every later correlation still sees them.',
  },
  censor: {
    label: 'Censor (scrub)',
    what: 'The flagged volumes are cut out of the time series. The written file has fewer volumes than the input.',
    when: 'The standard scrubbing recipe for resting-state connectivity.',
    cost: 'The 1:1 mapping to acquisition time breaks, so a task GLM needs the kept-frame list.',
  },
  spike_regress: {
    label: 'Spike regression',
    what: 'One regressor per flagged volume (1 at that volume, 0 elsewhere). The volume stays in the file but contributes nothing.',
    when: 'When the run must keep its length — task designs, event-related models.',
    cost: 'One degree of freedom per flagged volume.',
  },
};

export const POLICY_COPY = bilingual(POLICY_COPY_EN, POLICY_COPY_PL);

const MEASURE_COPY_EN: Record<string, { label: string; what: string }> = {
  fd_mm: {
    label: 'Framewise displacement',
    what: 'How far the head moved between one volume and the next, in millimetres (Power et al. 2012, 50 mm head radius). Needs the motion file that Realign & unwarp writes.',
  },
  std_dvars: {
    label: 'Standardised DVARS',
    what: 'How much the whole image changed from one volume to the next, divided by a typical change. 1.0 is normal; 5.0 means this volume changed five times more than usual.',
  },
  gs_z: {
    label: 'Global signal (robust z)',
    what: 'How far the whole-brain average brightness jumped from the run’s usual level, in robust standard deviations. Catches scanner glitches neither FD nor DVARS sees.',
  },
};

export const MEASURE_COPY = bilingual(MEASURE_COPY_EN, MEASURE_COPY_PL);

const PANEL_NOTES_EN: PanelNotes = {
  outliers:
    'Every volume is checked three ways: how far the head moved (FD), how much the image changed from one volume to the next (DVARS), and whether the whole brain got suddenly brighter or darker. A volume is thrown out when any of these crosses its line.',
  dvarsEcho:
    'DVARS compares volume t with volume t−1, so one bad volume always shows up as two high DVARS values — t and t+1. That is arithmetic, not two corrupted volumes.',
  bandpass:
    'The band-pass keeps only the slow fluctuations that resting-state connectivity is built on. Everything below the band is scanner drift; everything above it is mostly breathing and heartbeat, which at a typical TR are aliased and cannot be separated properly — so they are discarded rather than modelled.',
  confounds:
    'Confound regression removes signals you can measure but do not want: head-motion parameters, the mean signal in white matter and CSF, or data-driven CompCor components. They all go into ONE regression together with the filter, never a second pass.',
  globalSignal:
    'Global signal regression sharpens spatial contrast but mathematically forces some correlations negative (Murphy et al. 2009). Leave it off unless you know why you want it.',
};
export const PANEL_NOTES = bilingual(PANEL_NOTES_EN, PANEL_NOTES_PL);

/** The request the page starts from — the backend's own defaults, mirrored. */
export function defaultConfig(filePath: string): DenoisingRunConfig {
  return {
    file_path: filePath,
    bandpass: { enabled: true, low_hz: 0.01, high_hz: 0.1, detrend: true },
    outliers: {
      enabled: true,
      fd_thresh_mm: 0.5,
      std_dvars_thresh: 1.5,
      gs_z_thresh: null,
      contiguous: [0, 0],
      policy: 'flag',
      },
    confounds: {
      compcor_n: 0,
      motion: false,
      motion_derivatives: false,
      wm_csf: false,
      global_signal: false,
    },
    qc: true,
  };
}

/**
 * Which confound options this file actually has the sidecars for, and the
 * reason when it does not. A greyed-out control that explains itself teaches;
 * a greyed-out control that does not is just broken.
 */
export function confoundAvailability(available: string[]): Record<
  keyof DenoisingRunConfig['confounds'],
  { enabled: boolean; reason?: string }
> {
  const has = (k: string) => available.includes(k);
  return {
    compcor_n: { enabled: true },
    motion: has('motion')
      ? { enabled: true }
      : { enabled: false, reason: t('No <base>_mc_motion.tsv next to this file — run Realign & unwarp first.') },
    motion_derivatives: has('motion_derivatives')
      ? { enabled: true }
      : { enabled: false, reason: t('Needs the same motion file as the motion regressors.') },
    wm_csf: has('wm_csf')
      ? { enabled: true }
      : { enabled: false, reason: t('No tissue segmentation next to this file — run Tissue segmentation first.') },
    global_signal: { enabled: true },
  };
}

/** A one-line, honest summary of what the run is about to do. */
export function describeRequest(config: DenoisingRunConfig): string {
  const bits: string[] = [];
  if (config.bandpass.enabled) {
    bits.push(t('band-pass {lo}–{hi} Hz', { lo: config.bandpass.low_hz, hi: config.bandpass.high_hz }));
  } else {
    bits.push(t('no filtering'));
  }
  if (config.outliers.enabled) {
    const measures = [
      config.outliers.fd_thresh_mm !== null ? `FD > ${config.outliers.fd_thresh_mm} mm` : null,
      config.outliers.std_dvars_thresh !== null ? `std-DVARS > ${config.outliers.std_dvars_thresh}` : null,
      config.outliers.gs_z_thresh !== null ? `|GS z| > ${config.outliers.gs_z_thresh}` : null,
    ].filter(Boolean);
    bits.push(
      measures.length
        ? t('{policy} volumes where {measures}', {
            policy: POLICY_COPY[config.outliers.policy].label.toLowerCase(),
            measures: measures.join(t(' or ')),
          })
        : t('outlier detection on, but every measure switched off'),
    );
  } else {
    bits.push(t('no outlier check'));
  }
  const conf = Object.entries(config.confounds)
    .filter(([, v]) => (typeof v === 'number' ? v > 0 : Boolean(v)))
    .map(([k]) => k);
  if (conf.length) bits.push(t('regress {list}', { list: conf.join(', ') }));
  return bits.join(' · ');
}
