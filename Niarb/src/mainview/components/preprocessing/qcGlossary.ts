/**
 * Plain-language meaning of every number and plot a quality check can report
 * (backend/qc/steps.py). Shown in each step's quality-check box, so a student
 * never has to guess what "nmi_gain_pct" or "std DVARS" is.
 */
import { bilingual } from '../../i18n';
import { QC_METRIC_GLOSSARY_PL, QC_PLOT_GLOSSARY_PL } from './qcGlossary.pl';

export interface GlossaryEntry {
  label: string;
  meaning: string;
  /** How to read it: what is good, what is worrying. */
  reading?: string;
}

const QC_METRIC_GLOSSARY_EN: Record<string, GlossaryEntry> = {
  snr: {
    label: 'SNR',
    meaning: 'Signal-to-noise ratio: mean brain intensity divided by the spread of the background.',
    reading: 'Higher is better. A structural scan is usually well above 20; single digits mean a noisy acquisition.',
  },
  tsnr_median: {
    label: 'Median tSNR',
    meaning: 'Temporal SNR: each voxel’s mean over time divided by its standard deviation over time, median across the brain.',
    reading: 'Around 40–100 is typical at 3 T. Low tSNR means small BOLD effects will be lost in noise.',
  },
  dvars_median: {
    label: 'Median DVARS',
    meaning: 'How much the whole-brain image changes from one volume to the next (root-mean-square of the frame difference).',
    reading: 'A flat, low trace is good; isolated spikes point at motion or scanner artefacts.',
  },
  max_std_dvars: {
    label: 'Max standardised DVARS',
    meaning: 'The largest frame-to-frame change, scaled so ~1 is what the noise alone would produce.',
    reading: 'Values above ~1.5 flag volumes worth inspecting or censoring.',
  },
  n_vols_global_outlier: {
    label: 'Global-signal outliers',
    meaning: 'Volumes whose average brain intensity departs sharply from the rest of the run.',
    reading: '0 is ideal. Several usually means motion, a spike or a dropped slice.',
  },
  n_volumes: { label: 'Volumes', meaning: 'Number of time points (3D volumes) in the run.' },
  n_timepoints: { label: 'Time points', meaning: 'Number of volumes the check used.' },
  n_timepoints_in: { label: 'Volumes in', meaning: 'Volumes before the step.' },
  n_timepoints_out: {
    label: 'Volumes out',
    meaning: 'Volumes after the step.',
    reading: 'Should equal “volumes in” unless the step deliberately removed volumes.',
  },
  tr_s: { label: 'TR (s)', meaning: 'Repetition time: seconds between the starts of two volumes.' },
  voxel_size_mm: { label: 'Voxel size (mm)', meaning: 'The size of one voxel along x, y and z.' },
  cv_in_mask_before: {
    label: 'Brightness variation before',
    meaning: 'Coefficient of variation (std / mean) of intensity inside the brain before correction.',
  },
  cv_in_mask_after: {
    label: 'Brightness variation after',
    meaning: 'The same measure after correction.',
    reading: 'Should be lower than before: the same tissue now has more similar brightness everywhere.',
  },
  uniformity_gain_pct: {
    label: 'Uniformity gain (%)',
    meaning: 'How much the variation inside the brain dropped.',
    reading: 'A few percent to ~20 % is typical. Negative means the correction made things worse.',
  },
  field_min: { label: 'Field minimum', meaning: 'Smallest value of the estimated shading field (1 = no change).' },
  field_max: {
    label: 'Field maximum',
    meaning: 'Largest value of the estimated shading field.',
    reading: 'A range far from 1 (e.g. 0.5–1.5) means strong coil shading was present.',
  },
  mask_voxels: { label: 'Mask voxels', meaning: 'How many voxels the brain mask keeps.' },
  brain_volume_ml: {
    label: 'Brain volume (ml)',
    meaning: 'Mask size converted to millilitres.',
    reading: 'An adult brain is roughly 1100–1700 ml. Far above: skull or neck left in. Far below: brain cut away.',
  },
  brain_fraction: {
    label: 'Brain fraction',
    meaning: 'Share of the whole image inside the mask.',
    reading: 'Depends on the field of view; compare against the mask outline, not a fixed number.',
  },
  voxels_zeroed: { label: 'Voxels zeroed', meaning: 'Non-zero voxels outside the mask that were set to zero.' },
  n_slices: { label: 'Slices', meaning: 'Number of slices acquired per volume.' },
  slice_order: { label: 'Slice order', meaning: 'The order the slices were acquired in (ascending, descending, interleaved).' },
  ref_time_s: { label: 'Reference time (s)', meaning: 'The moment inside each TR every slice was shifted to.' },
  max_shift_s: {
    label: 'Largest shift (s)',
    meaning: 'How far in time the most-shifted slice was moved.',
    reading: 'Close to one TR for the slice acquired furthest from the reference.',
  },
  example_voxel: { label: 'Example voxel', meaning: 'The voxel whose time course is plotted before and after.' },
  mean_fd_mm: {
    label: 'Mean FD (mm)',
    meaning: 'Framewise displacement: how far the head moved between consecutive volumes, averaged over the run.',
    reading: 'Below ~0.2 mm is good; above ~0.5 mm the run is heavily contaminated by motion.',
  },
  max_fd_mm: { label: 'Max FD (mm)', meaning: 'The single largest head movement between two volumes.' },
  n_vols_fd_gt_0p2: { label: 'Volumes FD > 0.2 mm', meaning: 'Volumes that moved more than the strict (Power et al.) cut-off.' },
  n_vols_fd_gt_0p5: { label: 'Volumes FD > 0.5 mm', meaning: 'Volumes that moved more than the lenient cut-off — strong candidates for censoring.' },
  max_translation_mm: { label: 'Max translation (mm)', meaning: 'Largest shift of the head along x, y or z relative to the reference volume.' },
  max_rotation_deg: { label: 'Max rotation (°)', meaning: 'Largest rotation of the head relative to the reference volume.' },
  translation_mm: { label: 'Translation (mm)', meaning: 'Estimated shift along x, y and z.' },
  rotation_deg: { label: 'Rotation (°)', meaning: 'Estimated rotation about x, y and z.' },
  nmi_before: {
    label: 'NMI before',
    meaning: 'Normalised mutual information between this image and the reference before alignment — how predictable one image’s intensities are from the other’s.',
  },
  nmi_after: {
    label: 'NMI after',
    meaning: 'The same measure after alignment.',
    reading: 'Should be higher than before: the images now overlap better.',
  },
  nmi_gain_pct: { label: 'NMI gain (%)', meaning: 'Relative improvement in mutual information. Near 0 or negative means the alignment did not help.' },
  fixed_image: { label: 'Reference image', meaning: 'The image this scan was aligned to.' },
  resampled_to_fixed_grid: { label: 'Resampled to reference grid', meaning: 'Whether the output now has the reference image’s voxel grid.' },
  corr_with_template_before: { label: 'Template correlation before', meaning: 'Voxel-wise correlation with the MNI152 template before normalisation.' },
  corr_with_template_after: {
    label: 'Template correlation after',
    meaning: 'The same after normalisation.',
    reading: 'Should rise clearly (e.g. from ~0.3 to above ~0.8).',
  },
  nmi_with_template_before: { label: 'Template NMI before', meaning: 'Mutual information with the template before normalisation.' },
  nmi_with_template_after: { label: 'Template NMI after', meaning: 'Mutual information with the template after normalisation; should be higher.' },
  target_resolution_mm: { label: 'Target resolution (mm)', meaning: 'Voxel size of the standard-space output.' },
  output_mb: { label: 'Output size (MB)', meaning: 'Size of the written file.' },
  labelled_voxels: { label: 'Labelled voxels', meaning: 'Voxels assigned to one of the tissue classes.' },
  csf_ml: { label: 'CSF (ml)', meaning: 'Volume classified as cerebrospinal fluid.' },
  gm_ml: { label: 'Grey matter (ml)', meaning: 'Volume classified as grey matter.' },
  wm_ml: { label: 'White matter (ml)', meaning: 'Volume classified as white matter.' },
  gm_fraction: {
    label: 'Grey-matter fraction',
    meaning: 'Grey matter as a share of all tissue.',
    reading: 'Roughly 0.4–0.6 in adults; far outside suggests the classes were mixed up.',
  },
  class_means: { label: 'Class mean intensities', meaning: 'Average intensity of each tissue class; on a T1 they should rise CSF < GM < WM.' },
  class_assignment_rule: { label: 'Class assignment rule', meaning: 'How clusters were matched to tissue names.' },
  fwhm_mm: { label: 'Kernel FWHM (mm)', meaning: 'Width of the Gaussian smoothing kernel at half its height.' },
  intensity_std_before: { label: 'Intensity spread before', meaning: 'Standard deviation of intensity inside the brain before smoothing.' },
  intensity_std_after: { label: 'Intensity spread after', meaning: 'The same after smoothing; should be lower.' },
  edge_energy_drop_pct: {
    label: 'Edge detail lost (%)',
    meaning: 'How much sharp spatial detail (edge strength) the kernel removed.',
    reading: 'The price of smoothing: more blur means more lost anatomy.',
  },
  mean_abs_change: { label: 'Mean absolute change', meaning: 'Average absolute difference between input and output voxels.' },
  mean_abs_diff: { label: 'Mean absolute difference', meaning: 'Average absolute difference between input and output voxels.' },
  n_flagged: { label: 'Flagged volumes', meaning: 'Volumes the outlier detectors marked as corrupted.' },
  pct_flagged: {
    label: 'Flagged (%)',
    meaning: 'Share of volumes flagged.',
    reading: 'Above ~20 % the run may not have enough clean data left for connectivity.',
  },
  pct_vols_flagged: { label: 'Flagged (%)', meaning: 'Share of volumes flagged.' },
  policy: { label: 'Outlier policy', meaning: 'What was done with flagged volumes (removed, interpolated or regressed out).' },
  mode: { label: 'Mode', meaning: 'Which variant of the step ran.' },
  volumes_from: { label: 'Volumes from', meaning: 'Which file the volume count was read from.' },
  variance_reduction_pct: {
    label: 'Variance removed (%)',
    meaning: 'Share of the signal variance the denoising removed.',
    reading: 'Tens of percent is normal; close to 100 % means real signal was probably removed too.',
  },
  source: { label: 'Source', meaning: 'Where the numbers come from — recomputed by the check itself, independent of the step.' },
};

export const QC_METRIC_GLOSSARY = bilingual(QC_METRIC_GLOSSARY_EN, QC_METRIC_GLOSSARY_PL);

const QC_PLOT_GLOSSARY_EN: Record<string, string> = {
  mean_volume: 'The average of all volumes — the anatomy you are working with.',
  tsnr_map: 'tSNR per voxel: bright = stable signal, dark = noisy.',
  global_signal: 'Mean brain intensity over time; jumps mark bad volumes.',
  intensity_histogram: 'Distribution of voxel intensities.',
  bias_field: 'The estimated smooth shading that was divided out.',
  hist_before_after: 'Intensity distributions before vs after — the change the step made.',
  mask_contour: 'The brain-mask outline on the anatomy: it should hug the brain, not the skull.',
  before_after: 'The same slice before and after the step.',
  voxel_timecourse: 'One voxel’s time course before and after the timing shift.',
  slice_offsets: 'When each slice was acquired inside the TR.',
  fd_trace: 'Framewise displacement per volume with the 0.2 / 0.5 mm cut-offs.',
  translations: 'Head shift along x, y, z over time.',
  rotations: 'Head rotation about x, y, z over time.',
  mean_before_after: 'Mean image before and after realignment — should get sharper.',
  edge_overlay: 'Edges of the reference drawn on this image — they should line up.',
  checkerboard: 'Alternating tiles of the two images — edges should continue across tiles.',
  seg_overlay: 'Tissue classes coloured on the anatomy.',
  tissue_volumes: 'How much CSF, grey and white matter was found.',
  intensity_hist: 'Intensity histogram split by tissue class.',
  template_edges: 'MNI152 template edges over the normalised image.',
  ortho_side_by_side: 'Normalised image next to the template.',
  slice_before_after: 'The same slice before and after smoothing.',
  outlier_traces: 'Outlier detector traces with their thresholds — why each volume was kept or dropped.',
  carpet_before_after: 'Carpet plot (every voxel over time) before and after denoising — stripes are artefacts.',
  power_spectrum: 'Frequency content before and after the band-pass filter.',
  variance_explained: 'How much variance each removed component accounted for.',
};
export const QC_PLOT_GLOSSARY = bilingual(QC_PLOT_GLOSSARY_EN, QC_PLOT_GLOSSARY_PL);

/** Fallback label for a metric the glossary does not know yet. */
export function metricLabel(key: string): string {
  return QC_METRIC_GLOSSARY[key]?.label ?? key.replace(/_/g, ' ');
}

/** The numbers each step's quality check reports (mirrors backend/qc/steps.py). */
export const QC_METRICS_BY_STEP: Record<string, string[]> = {
  quality_check: ['snr', 'tsnr_median', 'dvars_median', 'n_vols_global_outlier', 'n_timepoints', 'tr_s', 'voxel_size_mm', 'mask_voxels'],
  bias_field_correction: ['cv_in_mask_before', 'cv_in_mask_after', 'uniformity_gain_pct', 'field_min', 'field_max', 'mask_voxels'],
  skull_stripping: ['brain_volume_ml', 'brain_fraction', 'mask_voxels', 'voxels_zeroed', 'voxel_size_mm'],
  slice_timing: ['max_shift_s', 'tr_s', 'n_slices', 'slice_order', 'ref_time_s', 'mean_abs_change', 'example_voxel'],
  motion_correction: ['n_volumes', 'mean_fd_mm', 'max_fd_mm', 'n_vols_fd_gt_0p2', 'n_vols_fd_gt_0p5', 'pct_vols_flagged', 'max_translation_mm', 'max_rotation_deg'],
  coregistration: ['fixed_image', 'nmi_before', 'nmi_after', 'nmi_gain_pct', 'translation_mm', 'rotation_deg', 'resampled_to_fixed_grid'],
  tissue_segmentation: ['csf_ml', 'gm_ml', 'wm_ml', 'gm_fraction', 'class_means', 'class_assignment_rule', 'labelled_voxels', 'volumes_from'],
  normalization: ['mode', 'target_resolution_mm', 'corr_with_template_before', 'corr_with_template_after', 'nmi_with_template_before', 'nmi_with_template_after', 'n_timepoints_in', 'n_timepoints_out', 'output_mb'],
  spatial_smoothing: ['fwhm_mm', 'intensity_std_before', 'intensity_std_after', 'mean_abs_diff', 'edge_energy_drop_pct', 'voxel_size_mm'],
  denoising: ['n_volumes', 'n_flagged', 'pct_flagged', 'mean_fd_mm', 'max_fd_mm', 'max_std_dvars', 'policy', 'tr_s', 'source'],
};
