/**
 * Every word the wizard says, as data (WIZARD-UX-SPEC §9).
 *
 * Voice: a careful senior lab colleague. Short: one or two sentences of
 * "about", one line of "what should happen". Numbers carry units; thresholds
 * name their source. Sentence case, verbs on buttons, no exclamation marks.
 */
import { bilingual } from '../../i18n';
import {
  LANE_LABEL_PL,
  SKIP_REASONS_PL,
  STATE_LABEL_PL,
  STEP_COPY_PL,
  VERDICT_COPY_PL,
} from './wizardCopy.pl';

export type ParamType = 'number' | 'select' | 'boolean';

export interface ParamSpec {
  key: string;
  label: string;
  type: ParamType;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string | number; label: string }[];
  /** What changing it does — the consequence, not the definition. */
  help: string;
  advanced?: boolean;
  nullable?: boolean;
}

export interface StepCopy {
  short: string;          // map label
  about: string;          // 1–2 sentences, plain language
  cite: string;           // one citation
  shouldHappen: string;   // what the Result should show
  runVerb: string;        // "Run brain extraction"
  attest?: string;        // visual-check question
  /** Glossary id for the step's key concept (dotted underline in About). */
  term?: string;
  params: ParamSpec[];
  timeNote: string;
}

export type Lane = 'structural' | 'functional' | 'denoising';
export type VerdictKey = 'pass' | 'warn' | 'fail' | 'review' | 'none';
export type VerdictCopy = Record<VerdictKey, { label: string; tone: 'signal-pos' | 'signal-warn' | 'signal-neg' | 'accent' | 'ink-muted' }>;
export type SkipReason = { code: string; label: string };

const LANE_LABEL_EN: Record<Lane, string> = {
  structural: 'Structural path',
  functional: 'Functional path',
  denoising: 'Denoising',
};
export const LANE_LABEL = bilingual(LANE_LABEL_EN, LANE_LABEL_PL);

const STEP_COPY_EN: Record<string, StepCopy> = {
  s0: {
    short: 'Check the T1',
    about: 'Measures the raw anatomical scan and writes nothing — the baseline every later step is compared with.',
    cite: 'Esteban et al., 2017 (MRIQC)',
    shouldHappen: 'Nothing changes; you get the numbers and pictures of the raw scan.',
    runVerb: 'Check the T1',
    params: [],
    timeNote: '~5 s',
  },
  s1: {
    short: 'Bias field',
    about: 'Removes the scanner’s slow brightness shading, so the same tissue has the same brightness everywhere. Tissue is sorted by brightness later, so this comes first.',
    cite: 'Zhang et al., 2001 (FAST)',
    shouldHappen: 'The image looks almost the same, but white matter is equally bright front to back. The field map is smooth, with no anatomy in it.',
    runVerb: 'Correct the bias field',
    term: 'bias_field',
    params: [
      {
        key: 'sigma_mm', label: 'Field smoothness', type: 'number', unit: 'mm', min: 10, max: 60, step: 5,
        help: 'Smaller follows sharper shading but can flatten real anatomy; larger removes only gentle gradients.',
      },
    ],
    timeNote: '~20 s',
  },
  s2: {
    short: 'Brain extraction',
    about: 'Keeps the brain and removes skull, scalp, eyes and neck. Errors here carry into every later step, so check the mask before it is applied.',
    cite: 'Poldrack et al., 2011',
    shouldHappen: 'Everything outside the brain is black; the cortex at the top and the cerebellum are kept.',
    runVerb: 'Extract the brain with this mask',
    attest: 'Does the red outline hug the brain, with no cortex cut away and no skull kept?',
    term: 'brain_extraction',
    params: [],
    timeNote: '~15 s',
  },
  s3: {
    short: 'Segmentation',
    about: 'Gives every voxel a probability of grey matter, white matter or CSF. Denoising takes its noise signals from the white-matter and CSF maps.',
    cite: 'Zhang et al., 2001; Ashburner & Friston, 2005',
    shouldHappen: 'Green white-matter core, red grey-matter ribbon, blue CSF in the ventricles.',
    runVerb: 'Segment the tissue',
    attest: 'Do the colours follow the anatomy?',
    term: 'segmentation',
    params: [
      {
        key: 'use_priors', label: 'Use MNI tissue priors', type: 'boolean', advanced: true,
        help: 'On: the template’s tissue maps guide each voxel (SPM’s approach). Off: brightness alone decides — noisier.',
      },
    ],
    timeNote: '~10 s',
  },
  s4: {
    short: 'Normalise T1',
    about: 'Brings the brain into MNI space, so atlases and published coordinates point at the right place. Linear (12 parameters): fine for atlases and teaching.',
    cite: 'Whitfield-Gabrieli & Nieto-Castanon, 2012',
    shouldHappen: 'Flicking against the template, the outer edge and the ventricles stay put.',
    runVerb: 'Normalise the T1',
    attest: 'Flick between your brain and the template. Do the ventricles and the outer edge stay in place?',
    term: 'normalisation',
    params: [
      {
        key: 'target_resolution_mm', label: 'Output voxel size', type: 'select', unit: 'mm',
        options: [{ value: 1, label: '1 mm' }, { value: 2, label: '2 mm' }, { value: 3, label: '3 mm' }],
        help: '2 mm matches the bundled atlases; 1 mm is sharper but 8× larger.',
      },
    ],
    timeNote: '~30 s',
  },
  f0: {
    short: 'Check the BOLD',
    about: 'Measures the raw functional run and writes nothing: signal stability, broken volumes, and the carpet plot that denoising is judged against.',
    cite: 'Esteban et al., 2017; Power, 2017',
    shouldHappen: 'Nothing changes; you get tSNR, a carpet plot and the global signal.',
    runVerb: 'Check the run',
    term: 'carpet',
    params: [],
    timeNote: '~10 s',
  },
  f1: {
    short: 'Realignment',
    about: 'Moves every volume back onto a reference to undo head motion. The six motion numbers per volume are kept for the motion check and for denoising.',
    cite: 'Jenkinson et al., 2002; Power et al., 2012',
    shouldHappen: 'The noise map (temporal SD) loses its bright rim at the brain edge; the motion traces show when the head moved.',
    runVerb: 'Realign the run',
    term: 'realignment',
    params: [
      {
        key: 'reference_volume', label: 'Align every volume to', type: 'select',
        options: [{ value: 'mean', label: 'the mean volume' }, { value: 'first', label: 'the first volume' }, { value: 'middle', label: 'the middle volume' }],
        help: 'The mean is the steadiest target; FSL MCFLIRT uses the middle volume.',
      },
      {
        key: 'interpolation_order', label: 'Interpolation', type: 'select', advanced: true,
        options: [{ value: 1, label: 'linear' }, { value: 3, label: 'cubic spline' }],
        help: 'Cubic keeps more detail; linear is faster and slightly blurrier.',
      },
    ],
    timeNote: '~1 min for 300 volumes',
  },
  f2: {
    short: 'Coregistration',
    about: 'Aligns the run with the same person’s T1. It is refined on the grey/white-matter boundary (BBR) when the T1 has been segmented.',
    cite: 'Greve & Fischl, 2009',
    shouldHappen: 'The cyan T1 edges sit on the brain edge and the ventricles of the run.',
    runVerb: 'Align the run to the T1',
    attest: 'Do the ventricles and the brain edge line up between the two images?',
    term: 'coregistration',
    params: [
      {
        key: 'bins', label: 'Histogram bins (mutual information)', type: 'number', min: 16, max: 64, step: 8, advanced: true,
        help: 'More bins describe the intensities more finely but make the first fit noisier.',
      },
      {
        key: 'resample_output', label: 'Resample voxels onto the T1 grid', type: 'boolean', advanced: true,
        help: 'Off (default): only the header changes, no voxel is interpolated.',
      },
    ],
    timeNote: '~40 s',
  },
  f3: {
    short: 'Normalise BOLD',
    about: 'Carries the run into MNI space with the transform already estimated for the T1 — no new estimate.',
    cite: 'Whitfield-Gabrieli & Nieto-Castanon, 2012',
    shouldHappen: 'The mean of the run sits inside the MNI outline; all volumes survive.',
    runVerb: 'Bring the run into MNI space',
    attest: 'Does the run sit inside the MNI outline?',
    term: 'mni',
    params: [
      {
        key: 'target_resolution_mm', label: 'Output voxel size', type: 'select', unit: 'mm',
        options: [{ value: 2, label: '2 mm' }, { value: 3, label: '3 mm' }, { value: 4, label: '4 mm' }],
        help: '3 mm is close to the acquired resolution; smaller voxels invent detail and make files larger.',
      },
    ],
    timeNote: '~30 s',
  },
  f4: {
    short: 'Smoothing',
    about: 'Averages each voxel with its neighbours. Raises signal-to-noise; too wide a kernel blurs small regions together.',
    cite: 'Poldrack et al., 2011',
    shouldHappen: 'The image looks softer; measured smoothness rises by about the kernel width.',
    runVerb: 'Smooth the run',
    term: 'fwhm',
    params: [
      {
        key: 'fwhm', label: 'Kernel width (FWHM)', type: 'number', unit: 'mm', min: 2, max: 12, step: 1,
        help: 'Common choice: 2–3× the voxel size.',
      },
    ],
    timeNote: '~30 s',
  },
  d1: {
    short: 'Confounds',
    about: 'Removes from every voxel the signal explained by head motion and by white matter and CSF, where no neural signal of interest is expected.',
    cite: 'Behzadi et al., 2007; Friston et al., 1996',
    shouldHappen: 'The noise map darkens and voxel-to-voxel correlations move towards zero.',
    runVerb: 'Regress out confounds',
    term: 'confounds',
    params: [
      { key: 'motion', label: '6 motion parameters', type: 'boolean', help: 'Translations and rotations from realignment.' },
      { key: 'motion_derivatives', label: 'Their derivatives (+6)', type: 'boolean', help: 'How fast the head moved; costs 6 more degrees of freedom.' },
      { key: 'wm_csf', label: 'White-matter + CSF signals', type: 'boolean', help: 'Physiological noise from tissue without neural signal of interest.' },
      { key: 'compcor_n', label: 'CompCor components', type: 'number', min: 0, max: 10, step: 1, advanced: true, help: 'Data-driven noise components. Powerful, can remove signal.' },
      { key: 'global_signal', label: 'Global signal regression', type: 'boolean', advanced: true, help: 'Removes the whole-brain mean; forces some correlations negative (Murphy et al., 2009).' },
    ],
    timeNote: '~40 s',
  },
  d2: {
    short: 'Band-pass',
    about: 'Keeps the slow fluctuations resting-state connectivity lives in (usually 0.01–0.1 Hz); removes scanner drift and faster rhythms.',
    cite: 'Biswal et al., 1995; Lindquist et al., 2019',
    shouldHappen: 'The power spectrum after is flat outside the shaded band.',
    runVerb: 'Band-pass the run',
    term: 'bandpass',
    params: [
      { key: 'enabled', label: 'Apply a band-pass filter', type: 'boolean', help: 'Off leaves every frequency in.' },
      { key: 'low_hz', label: 'High-pass (lowest kept)', type: 'number', unit: 'Hz', min: 0.001, max: 0.05, step: 0.001, help: 'Below this is drift. 0.01 Hz = one cycle per 100 s.' },
      { key: 'high_hz', label: 'Low-pass (highest kept)', type: 'number', unit: 'Hz', min: 0.05, max: 0.25, step: 0.01, help: 'Above this is mostly aliased breathing and heartbeat. Must stay below 0.5 / TR.' },
      { key: 'detrend', label: 'Remove linear trend', type: 'boolean', advanced: true, help: 'Takes out slow linear drift first.' },
    ],
    timeNote: '~40 s',
  },
  d3: {
    short: 'Scrubbing',
    about: 'Removes volumes ruined by sudden movement — like discarding blurred frames instead of sharpening them.',
    cite: 'Power et al., 2012; 2014',
    shouldHappen: 'The flagged volumes are the peaks of the motion traces; their stripes leave the carpet plot.',
    runVerb: 'Scrub the run',
    term: 'scrubbing',
    params: [
      { key: 'fd_thresh_mm', label: 'Framewise displacement limit', type: 'number', unit: 'mm', min: 0.1, max: 2, step: 0.05, nullable: true, help: 'Lenient 0.5 mm, strict 0.2 mm (Power et al., 2012; 2014).' },
      { key: 'std_dvars_thresh', label: 'std-DVARS limit', type: 'number', min: 1.1, max: 3, step: 0.1, nullable: true, help: 'How much larger than a typical volume-to-volume change a change may be.' },
      { key: 'gs_z_thresh', label: 'Global-signal z limit', type: 'number', min: 2, max: 6, step: 0.5, nullable: true, advanced: true, help: 'Catches sudden whole-brain brightness jumps. Off by default.' },
      {
        key: 'policy', label: 'Flagged volumes', type: 'select',
        options: [{ value: 'censor', label: 'Remove them (censor)' }, { value: 'spike_regress', label: 'One regressor each' }],
        help: 'Censoring drops volumes; one regressor each keeps the run length.',
      },
    ],
    timeNote: '~40 s',
  },
};
export const STEP_COPY = bilingual(STEP_COPY_EN, STEP_COPY_PL);

const SKIP_REASONS_EN: SkipReason[] = [
  { code: 'done_elsewhere', label: 'Already done in another tool' },
  { code: 'not_needed', label: 'Not needed for my question' },
  { code: 'already_in_data', label: 'The data already has this (e.g. BIDS derivatives)' },
  { code: 'exploring', label: 'Testing / exploring' },
  { code: 'other', label: 'Other' },
];
export const SKIP_REASONS = bilingual(SKIP_REASONS_EN, SKIP_REASONS_PL);

const VERDICT_COPY_EN: VerdictCopy = {
  pass: { label: 'Pass', tone: 'signal-pos' },
  warn: { label: 'Warning — look closer', tone: 'signal-warn' },
  fail: { label: 'Fail', tone: 'signal-neg' },
  review: { label: 'Check the overlay', tone: 'accent' },
  none: { label: 'No verdict', tone: 'ink-muted' },
};
export const VERDICT_COPY = bilingual(VERDICT_COPY_EN, VERDICT_COPY_PL);

const STATE_LABEL_EN: Record<string, string> = {
  locked: 'needs an earlier step',
  ready: 'ready',
  running: 'running',
  done: 'done',
  failed: 'error',
  skipped: 'skipped',
  not_applicable: 'not applicable',
  stale: 'made from an older input',
  configured: 'configured',
};
export const STATE_LABEL = bilingual(STATE_LABEL_EN, STATE_LABEL_PL);

export const basename = (p?: string | null) => (p ? p.split(/[\\/]/).pop() || p : '');
