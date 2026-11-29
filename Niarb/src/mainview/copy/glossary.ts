/**
 * Niarb's glossary — one definition per concept, shown under a dotted
 * underline wherever the term appears (<Term id="fd" />), on hover and on
 * keyboard focus.
 *
 * In scientific software every word is a claim (design review §3.1): one
 * canonical name per concept, a plain-language definition a first-year
 * student can follow, and where the definition comes from.
 */
import { bilingual } from '../i18n';
import { GLOSSARY_PL } from './glossary.pl';

export interface GlossaryTerm {
  term: string;
  definition: string;
  source?: string;
}

const GLOSSARY_EN: Record<string, GlossaryTerm> = {
  bold: {
    term: 'BOLD',
    definition: 'Blood-oxygen-level-dependent signal: what fMRI measures. Active neurons draw oxygenated blood, which changes the MRI signal a few seconds later.',
    source: 'Ogawa et al., 1990',
  },
  volume: {
    term: 'volume',
    definition: 'One 3D image of the whole brain. A functional run is a series of volumes, one every TR.',
  },
  tr: {
    term: 'TR',
    definition: 'Repetition time: the seconds between the starts of two volumes. It sets the fastest rhythm the data can show (Nyquist = 0.5 / TR).',
  },
  voxel: {
    term: 'voxel',
    definition: 'A 3D pixel — the smallest box of the image, typically 1 mm (anatomy) or 2–3 mm (fMRI) on a side.',
  },
  mni: {
    term: 'MNI space',
    definition: 'A standard brain shape (MNI152, the average of 152 adults). Bringing a brain into it lets atlases and published coordinates point at the same place.',
    source: 'Fonov et al., 2011',
  },
  bias_field: {
    term: 'bias field',
    definition: 'A slow, smooth brightness shading caused by the scanner coil, not by tissue. It makes the same tissue look brighter in one place than another.',
    source: 'Zhang et al., 2001',
  },
  brain_extraction: {
    term: 'brain extraction',
    definition: 'Removing skull, scalp, eyes and neck so only brain tissue is left (also called skull stripping).',
  },
  segmentation: {
    term: 'tissue segmentation',
    definition: 'Sorting every voxel into grey matter, white matter or CSF, with a probability for each.',
  },
  normalisation: {
    term: 'normalisation',
    definition: 'Warping a brain into MNI space. Niarb uses a 12-parameter affine transform (shift, rotate, scale, shear).',
  },
  realignment: {
    term: 'realignment',
    definition: 'Head-motion correction: every volume is moved back onto a reference with six numbers (3 shifts, 3 rotations), which are kept as the motion parameters.',
    source: 'Jenkinson et al., 2002',
  },
  coregistration: {
    term: 'coregistration',
    definition: 'Aligning the functional run with the same person’s anatomical scan, so activity can be placed on anatomy.',
  },
  bbr: {
    term: 'boundary-based registration (BBR)',
    definition: 'Coregistration that lines up the grey/white-matter boundary of the functional image with the white-matter surface of the T1. Lower cost = better fit; above 0.6 deserves a look.',
    source: 'Greve & Fischl, 2009',
  },
  smoothing: {
    term: 'smoothing',
    definition: 'Averaging each voxel with its neighbours using a Gaussian kernel. Its width is given as FWHM in millimetres.',
  },
  fwhm: {
    term: 'FWHM',
    definition: 'Full width at half maximum: how wide a smoothing kernel is. A common choice is 2–3× the voxel size.',
  },
  fd: {
    term: 'framewise displacement (FD)',
    definition: 'How far the head moved between two consecutive volumes, in millimetres (rotations converted at a 50 mm radius).',
    source: 'Power et al., 2012',
  },
  dvars: {
    term: 'DVARS',
    definition: 'How much the whole image changed from one volume to the next. Standardised DVARS ≈ 1 is a normal change; spikes mark sudden artefacts.',
    source: 'Power et al., 2012; Afyouni & Nichols, 2018',
  },
  tsnr: {
    term: 'tSNR',
    definition: 'Temporal signal-to-noise ratio: a voxel’s mean over time divided by its standard deviation over time. Higher = steadier signal.',
  },
  carpet: {
    term: 'carpet plot',
    definition: 'Every brain voxel as one row, every volume as one column. A moment when the whole brain changed at once shows as a vertical stripe.',
    source: 'Power, 2017',
  },
  confounds: {
    term: 'confound regression',
    definition: 'Removing from every voxel the part of its signal explained by known noise — head motion, white matter, CSF.',
    source: 'Behzadi et al., 2007',
  },
  bandpass: {
    term: 'band-pass filter',
    definition: 'Keeping only a range of frequencies — for resting-state connectivity usually 0.01–0.1 Hz — and discarding slower drift and faster physiological rhythms.',
  },
  scrubbing: {
    term: 'scrubbing',
    definition: 'Finding volumes ruined by sudden movement and removing them (censoring) instead of trying to repair them.',
    source: 'Power et al., 2012; 2014',
  },
  tdof: {
    term: 'temporal degrees of freedom',
    definition: 'How many independent samples are left after filtering, regressors and scrubbing. Fewer than ~50 makes correlations unstable.',
    source: 'Pruim et al., 2015',
  },
  dice: {
    term: 'Dice coefficient',
    definition: 'Overlap of two masks: 2 × shared voxels ÷ (voxels in A + voxels in B). 1 = identical, 0 = no overlap.',
  },
  nmi: {
    term: 'normalised mutual information',
    definition: 'How well the intensities of one image predict those of another — works across contrasts (T1 vs fMRI). Higher = better match.',
    source: 'Studholme et al., 1999',
  },
  pearson_r: {
    term: 'Pearson r',
    definition: 'Correlation between two time series, from −1 (opposite) through 0 (unrelated) to +1 (rise and fall together). Correlation is not causation.',
  },
  seed_map: {
    term: 'seed correlation map',
    definition: 'The time series of one region (the seed) correlated with every voxel. Descriptive: it shows similarity, not statistical significance on its own.',
    source: 'Biswal et al., 1995',
  },
  threshold: {
    term: 'threshold',
    definition: 'A display rule: voxels with |r| below it are hidden. Moving it changes the picture, not the data — always report it with the map.',
  },
  fdr: {
    term: 'FDR',
    definition: 'False discovery rate: a correction for testing many voxels at once. q < 0.05 means at most 5 % of the voxels called significant are expected to be false.',
    source: 'Benjamini & Hochberg, 1995',
  },
  atlas: {
    term: 'atlas',
    definition: 'A labelled map of brain regions in MNI space (e.g. Harvard-Oxford for anatomy, Yeo for networks).',
  },
  probability_threshold: {
    term: 'probability threshold',
    definition: 'For a probabilistic atlas: the minimum probability (%) for a voxel to be drawn as part of a region. Higher = smaller, more certain regions.',
  },
  working_folder: {
    term: 'project folder',
    definition: 'The folder that holds one pipeline: input/ (read-only copies of your scans), output/ (every step’s file), report/ (notebook, script, HTML report) and the manifest that records every run.',
  },
  analysis_engine: {
    term: 'analysis engine',
    definition: 'The part of Niarb that does the computing. It runs on this computer — no data ever leaves it.',
  },
};
export const GLOSSARY = bilingual(GLOSSARY_EN, GLOSSARY_PL);

/** Words that must not appear in the UI (glossary §3.1); checked by a test. */
export const FORBIDDEN_COPY = [
  'Upload Data',
  'F-map',
  'Python backend',
  './run_backend.sh',
  'python3 server.py',
  'FSL available',
  '& ML',
];
