import type { PreprocessingStep } from '../../types';
import { bilingual } from '../../i18n';
import { PREPROCESSING_STEPS_PL } from './stepCatalog.pl';

export interface StepParamConfig {
  key: string;
  label: string;
  type: 'number' | 'select' | 'boolean' | 'text';
  default: number | string | boolean;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  tooltip: string;
}

export interface StepConfig {
  id: PreprocessingStep;
  name: string;
  description: string;
  /** WHY you'd want to run this step — shown in the (i) info panel */
  whyExplanation: string;
  /** WHAT happened to the data — shown after step completes */
  whatHappened: string;
  /**
   * Honest, measured runtime promise. Shown before the user commits, so a
   * multi-minute step never looks like a freeze. Numbers come from
   * docs/repolish/SPEC-PREPROCESSING.md §7 and the Phase 1a measurements on
   * the bundled samples.
   */
  timeNote?: string;
  /** What this step genuinely cannot do — never hidden from the student. */
  limitations?: string[];
  parameters: StepParamConfig[];
}

/**
 * The step catalogue rendered by PreprocessingPage.
 *
 * Order mirrors the backend registry's `order_hint`, i.e. the order a standard
 * pipeline runs in. Steps the backend marks `not_applicable` for the detected
 * modality are disabled in the UI with the backend's own reason.
 *
 * NOT listed here on purpose: `registration` (retired — replaced by
 * Coregistration + Normalization, and gated to `not_applicable` in the
 * registry so old sessions replay as an honest skip).
 */
const PREPROCESSING_STEPS_EN: StepConfig[] = [
  {
    id: 'quality_check',
    name: 'Quality Check',
    description: 'Assess data quality (SNR, tSNR, DVARS, artifacts)',
    whyExplanation:
      "Why run this? Before doing anything to your data, it's really important to check how good it is. If the scan has too much noise or movement, your analysis results won't be reliable — no amount of processing can fix a fundamentally bad scan. This step tells you whether the data is worth working with. It's optional but highly recommended as the first step. It does NOT change your data at all and writes no new file.",
    whatHappened:
      'We measured your scan — signal-to-noise ratio, temporal SNR, DVARS, and how many volumes have an unusual global signal. Nothing was modified and no file was written. This is your baseline before any processing.',
    timeNote: 'Instant on a structural scan; a few seconds on a long fMRI run.',
    limitations: [
      'The SNR reported here is a rough inside/outside-the-brain proxy, not an fBIRN SNR.',
    ],
    parameters: [],
  },
  {
    id: 'bias_field_correction',
    name: 'Bias Field Correction',
    description: 'Remove smooth intensity shading across the image',
    whyExplanation:
      "Why run this? MRI receiver coils are closer to some parts of the head than others, so the same tissue can look bright on one side of the image and dim on the other. That smooth shading confuses every intensity-based step that follows — brain extraction, tissue segmentation, registration. This step estimates the shading inside the brain and divides it out. Most impactful on structural scans; it also works on fMRI (the field is estimated on the mean volume and applied to every frame).",
    whatHappened:
      'We estimated the smooth multiplicative shading inside the brain and divided it out, so the same tissue now has the same intensity everywhere. The reported "uniformity gain" is the drop in the coefficient of variation inside the brain mask. The estimated field was saved next to the output so you can look at it.',
    timeNote: 'A few seconds on a structural scan; about 20 s on a 200-volume fMRI run.',
    limitations: [
      'This is a low-pass (N3-style) approximation, not ITK N4.',
      'It removes smooth shading only — it cannot fix sharp intensity artifacts.',
    ],
    parameters: [
      {
        key: 'sigma_mm',
        label: 'Field smoothness (mm)',
        type: 'number',
        default: 40,
        min: 20,
        max: 60,
        step: 5,
        tooltip:
          'How smooth the bias field is assumed to be. Larger = smoother field, less risk of flattening real anatomy. 40 mm is the default.',
      },
    ],
  },
  {
    id: 'slice_timing',
    name: 'Slice Timing Correction (4D)',
    description: 'Align slices acquired at different moments within each TR',
    whyExplanation:
      "Why run this? An fMRI volume is not photographed all at once — the scanner collects one slice at a time, so the bottom and top of the brain are sampled up to a whole TR apart. If you don't correct for that, an event looks like it happened at slightly different times depending on where in the brain you look. This step shifts every slice's time series onto one common instant. It only applies to 4D fMRI; structural scans skip it automatically.",
    whatHappened:
      'Each slice\'s time series was phase-shifted (in the Fourier domain, with mirror padding so the ends of the run stay clean) onto a single reference instant within the TR. Every voxel in the volume now represents the same moment in time.',
    timeNote: 'Under a second on the bundled sample; about 17 s for a 64×64×36×200 run (measured), most of it writing the new file.',
    limitations: [
      'Niarb cannot read the true slice timing from a bare NIfTI, so it trusts the slice order you pick.',
      'If your acquisition was multiband or used a non-standard order, this step will move your data the WRONG way — check with your scanner protocol first.',
    ],
    parameters: [
      {
        key: 'slice_order',
        label: 'Slice order',
        type: 'select',
        default: 'interleaved',
        options: [
          { value: 'interleaved', label: 'Interleaved (odd first, ascending)' },
          { value: 'interleaved_down', label: 'Interleaved descending' },
          { value: 'sequential_up', label: 'Sequential ascending' },
          { value: 'sequential_down', label: 'Sequential descending' },
        ],
        tooltip:
          'The order the scanner acquired slices in. Getting this wrong is worse than not running the step at all.',
      },
      {
        key: 'ref_slice',
        label: 'Reference',
        type: 'select',
        default: 'middle',
        options: [
          { value: 'middle', label: 'Middle of the TR' },
          { value: 'first', label: 'First acquired slice' },
        ],
        tooltip: 'Which instant within the TR all slices are shifted onto.',
      },
    ],
  },
  {
    id: 'motion_correction',
    name: 'Realign & Unwarp — head motion (4D)',
    description: 'Rigid-body realignment + motion parameters and framewise displacement',
    whyExplanation:
      "Why run this? During an fMRI run people always move their head a little. Even 1–2 mm shifts a voxel from one region into another, which shows up as fake activation. This step estimates six rigid-body parameters (three translations in mm, three rotations) for every volume and resamples each volume back onto a common reference. It also writes those parameters and the framewise displacement to a file, which is what later lets you flag and remove bad volumes. Critical for any fMRI analysis; automatically skipped on structural scans.",
    whatHappened:
      'Every volume was realigned onto a reference volume with a 6-parameter rigid-body transform, so the brain now sits still across the whole run. The motion parameters and framewise displacement were saved alongside the output as a .tsv you can plot or reuse.',
    timeNote:
      'Measured at 0.06 s per volume on the bundled sample and 0.34 s per volume on a 64×64×36 run — so 200 volumes take a bit over a minute. Progress is reported per volume, so you can watch it work.',
    limitations: [
      'Niarb\'s "realign & unwarp" does the realign half only. True unwarping removes the movement-by-susceptibility interaction, and that needs a fieldmap (or a reverse-phase-encode pair) to know how the EPI is distorted. Without one, no tool — Niarb, SPM or FSL — can unwarp your data.',
      'SPM\'s Unwarp additionally estimates a movement-related distortion model that Niarb does not implement.',
      'What you get is 6-parameter rigid-body realignment plus the motion parameters and framewise displacement that let you judge how much motion there was.',
    ],
    parameters: [
      {
        key: 'reference_volume',
        label: 'Reference',
        type: 'select',
        default: 'mean',
        options: [
          { value: 'mean', label: 'Mean volume' },
          { value: 'first', label: 'First volume' },
          { value: 'middle', label: 'Middle volume' },
        ],
        tooltip: 'Which volume every other volume is aligned onto.',
      },
      {
        key: 'interpolation_order',
        label: 'Interpolation',
        type: 'select',
        default: 3,
        options: [
          { value: '1', label: 'Linear (faster)' },
          { value: '3', label: 'Cubic spline (default)' },
        ],
        tooltip:
          'How the corrected volumes are resampled. Cubic spline is more accurate; linear is quicker on very long runs.',
      },
    ],
  },
  {
    id: 'skull_stripping',
    name: 'Brain Extraction',
    description: 'Remove non-brain tissue and save the brain mask',
    whyExplanation:
      "Why run this? The scanner captures your entire head — skull, scalp, eyes, neck. For brain analysis all of that is noise that confuses the algorithms, and registration in particular fails badly when one image has a skull and the other doesn't. This step estimates which voxels are brain, zeroes everything else, and saves the mask as a separate file so the viewer, the denoising step and every quality check use exactly the same definition of 'brain'.",
    whatHappened:
      'We estimated a brain mask and set everything outside it to zero — like peeling an egg to get to the brain inside. The mask itself was written next to the output (…_bet_mask.nii.gz) and can be loaded as an overlay.',
    timeNote: 'Well under a second on a structural scan; about 10 s on a 200-volume fMRI run.',
    limitations: [
      "nilearn's mask is a threshold-plus-morphology estimate, not FSL BET's deformable surface model.",
      'Expect some dura or neck to survive on a full-head T1 — look at the mask outline before trusting downstream volumes.',
    ],
    parameters: [
      {
        key: 'mask_type',
        label: 'Mask estimator',
        type: 'select',
        default: '',
        options: [
          { value: '', label: 'Automatic (from modality)' },
          { value: 'whole-brain', label: 'Whole brain (structural)' },
          { value: 'epi', label: 'EPI (functional)' },
          { value: 'gm', label: 'Grey matter only' },
          { value: 'manual', label: 'Manual box (set in the mask editor below)' },
        ],
        tooltip:
          'Automatic picks the EPI estimator for 4D runs and the T1 estimator for structural scans.',
      },
      {
        key: 'dilate_voxels',
        label: 'Dilate (voxels)',
        type: 'number',
        default: 0,
        min: 0,
        max: 5,
        step: 1,
        tooltip: 'Grow the mask outward by this many voxels if it clips the cortex.',
      },
    ],
  },
  {
    id: 'temporal_filtering',
    name: 'Temporal Filtering (4D)',
    description: 'Remove slow scanner drift from the BOLD time series',
    whyExplanation:
      "Why run this? The fMRI signal drifts slowly over a run as the scanner warms up, and that drift is far stronger than any brain response. Filtering it out is standard before connectivity analysis. Brain activity of interest sits around 0.01–0.1 Hz, so a 128 s high-pass keeps it and removes the rest. Does not apply to structural scans. (This step will move into the dedicated Denoising tab.)",
    whatHappened:
      'Slow drift below the cutoff frequency was removed from every voxel time series with a zero-phase Butterworth high-pass filter — like tuning out a station that was drowning out the signal.',
    timeNote: 'Under a second on the sample; about 20 s on a 200-volume run.',
    limitations: [
      'High-pass only — physiological noise above the BOLD band is not touched here.',
      'Filtering after confound regression can reintroduce noise; keep the order of your steps in mind.',
    ],
    parameters: [
      {
        key: 'highpass_cutoff',
        label: 'High-pass (s)',
        type: 'number',
        default: 128,
        min: 10,
        max: 500,
        step: 10,
        tooltip: 'High-pass filter cutoff in seconds. 128 s is the SPM/FSL standard.',
      },
    ],
  },
  {
    id: 'denoising',
    name: 'Denoising (4D)',
    description: 'Remove nuisance signal via confound regression',
    whyExplanation:
      "Why run this? Even after motion correction and filtering, the BOLD time series still carries nuisance signal — global drifts and dominant noise components that are not neural. Denoising regresses these out (linear detrend + high-variance / CompCor-style confound components), so that any connectivity or correlation you compute reflects real brain signal rather than shared noise. Recommended before functional-connectivity analysis; skipped on structural scans. (This step will move into the dedicated Denoising tab.)",
    whatHappened:
      'We removed nuisance variance from the BOLD time series — detrending and regressing out the dominant confound components. The temporal variance drops sharply, so correlations between voxels now reflect genuine co-activation instead of shared noise.',
    timeNote: 'About a second on the sample; about 20 s on a 200-volume run.',
    limitations: [
      'Data-driven confounds only — no motion regressors, WM/CSF signals or ICA classification yet.',
    ],
    parameters: [
      {
        key: 'n_confounds',
        label: 'Confound components',
        type: 'number',
        default: 5,
        min: 1,
        max: 20,
        step: 1,
        tooltip:
          'How many high-variance (CompCor-style) confound components to regress out. 5 is a sensible default.',
      },
    ],
  },
  {
    id: 'tissue_segmentation',
    name: 'Tissue Segmentation (CSF / GM / WM)',
    description: 'Split the brain into CSF, grey matter and white matter',
    whyExplanation:
      "Why run this? Knowing which voxels are grey matter, white matter or CSF is useful twice over: you can load the grey-matter map as an overlay to see exactly what the algorithm thinks is cortex, and you can use the white-matter and CSF maps as nuisance regressors when denoising. This step fits a three-component Gaussian mixture to the in-brain intensities and names the classes using bundled MNI tissue priors. Works best on a bias-corrected structural scan; on a 4D run it segments the mean volume.",
    whatHappened:
      'The brain was split into three tissue classes. You get a label map (1 = CSF, 2 = GM, 3 = WM) plus three probability maps saved as separate files — …_seg_gm.nii.gz, …_seg_wm.nii.gz and …_seg_csf.nii.gz — each of which you can load as an overlay in the viewer.',
    timeNote: 'Under a second on the bundled sample; about 15 s on a full-resolution 1 mm T1 (measured).',
    limitations: [
      'Intensity-only clustering, with a template prior used only to name the classes.',
      'No spatial smoothness term and no bias-field model of its own — run bias-field correction first.',
      "Noisier than SPM's unified segmentation or FSL FAST. Good for WM/CSF regressors and for seeing the tissue classes, not for morphometry.",
    ],
    parameters: [
      {
        key: 'mask_percentile',
        label: 'Brain threshold (%)',
        type: 'number',
        default: 5,
        min: 0,
        max: 40,
        step: 1,
        tooltip:
          'Voxels below this intensity percentile are treated as background and left unlabelled.',
      },
    ],
  },
  {
    id: 'distortion_correction',
    name: 'Distortion Correction',
    description: 'Correct EPI geometric distortion (needs a fieldmap)',
    whyExplanation:
      "Why run this? EPI images are stretched and squashed where the magnetic field is inhomogeneous — typically the orbitofrontal cortex and temporal poles get badly warped. Correcting it needs a measurement of the field, either a fieldmap scan or a pair of images with opposite phase-encode directions. Niarb keeps this step visible so you know it exists and matters, but it will refuse to run without that measurement rather than pretend to fix your data.",
    whatHappened:
      'Nothing — this step cannot run without a fieldmap and said so instead of silently copying your data.',
    timeNote: 'Instant (it refuses without a fieldmap).',
    limitations: [
      'Fieldmap-based unwarping is not implemented in Niarb. Use FSL topup/fugue or SPM FieldMap for real distortion correction.',
    ],
    parameters: [],
  },
  {
    id: 'coregistration',
    name: 'Coregistration',
    description: "Align this image to the participant's structural scan (or the template)",
    whyExplanation:
      "Why run this? Your functional run is low-resolution and blurry; your structural scan is sharp but has no signal over time. To put results on anatomy — and to get from your run to a standard atlas — the two have to be in the same space. This step finds the 6-parameter rigid-body transform that best matches them, using mutual information so it works even though the two images have completely different contrast. By default it only updates the image header (the way SPM does), so no voxels are resampled and nothing is blurred.",
    whatHappened:
      'We found the rigid-body rotation and translation that best lines this image up with the reference and applied it. The 4×4 transform matrix was saved next to the output (…_coreg_xfm.txt), and the mutual-information gain tells you how much the match improved.',
    timeNote: 'About 5–30 seconds depending on how far apart the two images start.',
    limitations: [
      'Rigid 6-parameter alignment corrects position and orientation only.',
      'It does not correct EPI distortion.',
      'It will fail if the two images are of different brains, or if one has its skull and the other does not — extract the brain from both first.',
    ],
    parameters: [
      {
        key: 'fixed_path',
        label: 'Align to',
        type: 'text',
        default: 'template',
        tooltip:
          'Absolute path to the reference image (usually the participant\'s own structural scan), or the word "template" to use the bundled MNI152 template.',
      },
      {
        key: 'resample_output',
        label: 'Reslice voxels',
        type: 'boolean',
        default: false,
        tooltip:
          'Off (default): only the header is updated, no resampling, nothing is blurred. On: the image is physically resampled onto the reference grid.',
      },
    ],
  },
  {
    id: 'normalization',
    name: 'Normalization to MNI',
    description: 'Put the brain into standard MNI152 space',
    whyExplanation:
      "Why run this? Every brain is a different shape and size. To compare people, to look up which region a coordinate belongs to, or to compare your results with published work, everyone has to be in the same coordinate system. Structural scans default to estimating a 12-parameter affine fit to the MNI152 template; 4D runs default to a pure reslice onto the MNI grid, which keeps the entire time series intact. Essential for group studies and atlas lookups.",
    whatHappened:
      'Your image is now on the MNI152 grid, so any coordinate maps to the same anatomical location as in everyone else\'s brain. For 4D runs every timepoint was carried through — the time series was not collapsed.',
    timeNote:
      'Measured: a 4D reslice is ~2 s on the sample and ~15 s for a 200-volume run; the structural affine fit is ~20 s on the sample and ~35 s on a 1 mm T1.',
    limitations: [
      'Niarb normalises with a linear (at most 12-parameter affine) transform only.',
      'Real pipelines (SPM unified segmentation, FSL FNIRT, ANTs SyN) also warp the brain non-linearly, which is what makes small structures line up across people. Niarb cannot do that without shipping ANTs.',
      'Use these normalised images for atlas lookups and teaching, not for publication-grade group statistics.',
    ],
    parameters: [
      {
        key: 'mode',
        label: 'Mode',
        type: 'select',
        default: '',
        options: [
          { value: '', label: 'Automatic (affine for 3D, reslice for 4D)' },
          { value: 'reslice', label: 'Reslice only (keeps the time series)' },
          { value: 'affine', label: 'Estimate a 12-parameter affine' },
        ],
        tooltip:
          'Reslice only changes the sampling grid. Affine additionally fits the brain to the template — slower, and worth it for structural scans.',
      },
      {
        key: 'target_resolution_mm',
        label: 'Output resolution (mm)',
        type: 'select',
        default: 0,
        options: [
          { value: '0', label: 'Automatic (3 mm for fMRI, 2 mm for structural)' },
          { value: '2', label: '2 mm — largest files' },
          { value: '3', label: '3 mm' },
          { value: '4', label: '4 mm — smallest files' },
        ],
        tooltip:
          'Output voxel size on the MNI grid. Smaller voxels mean much bigger files — halving the voxel size multiplies the file size by about 8. The exact size of what was written is reported as output_mb after the step runs.',
      },
    ],
  },
  {
    id: 'spatial_smoothing',
    name: 'Spatial Smoothing',
    description: 'Reduce noise by Gaussian blurring',
    whyExplanation:
      "Why run this? Brain images are noisy — each voxel's value bounces around randomly. Smoothing averages nearby voxels together, which reduces that random noise and makes real activation patterns stand out. It also helps different people's brains overlap in group analyses. Standard for fMRI; skip it if you need maximum spatial precision. It normally runs last, after normalization, so the kernel size is defined in template space.",
    whatHappened:
      'We blurred the image with a Gaussian kernel, so random noise averaged out and real patterns became clearer. The intensity standard deviation dropped — that is the noise going away. You lose some fine spatial detail in exchange.',
    timeNote: 'Under a second on the sample; about 10 s on a 200-volume run.',
    limitations: [
      'Smoothing trades spatial resolution for signal-to-noise.',
      'Smoothing more than about twice your voxel size starts to merge neighbouring regions together.',
    ],
    parameters: [
      {
        key: 'fwhm',
        label: 'Smoothing (mm)',
        type: 'number',
        default: 6,
        min: 1,
        max: 20,
        step: 1,
        tooltip: 'Full Width at Half Maximum of the Gaussian kernel in mm. 6 mm is typical.',
      },
    ],
  },
];

export const PREPROCESSING_STEPS = bilingual(PREPROCESSING_STEPS_EN, PREPROCESSING_STEPS_PL);
