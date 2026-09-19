// ===== Core Data Types =====

export interface NiftiHeader {
  dims: number[];
  pixDims: number[];
  datatypeCode: number;
  description: string;
  affine: number[][];
  voxOffset: number;
}

export interface NiftiVolume {
  header: NiftiHeader;
  data: Float32Array;
  shape: [number, number, number]; // x, y, z
  timepoints: number; // 1 for 3D, >1 for 4D fMRI
  min: number;
  max: number;
}

export interface BrainRegion {
  id: number;
  name: string;
  abbreviation: string;
  coordinates: [number, number, number]; // MNI coordinates
  hemisphere: 'left' | 'right' | 'bilateral';
  description: string;
}

export interface Atlas {
  id: string;
  name: string;
  description: string;
  regions: BrainRegion[];
  volumePath: string;
}

// ===== Upload & Data =====

export interface DatasetFile {
  id: string;
  name: string;
  path: string;
  size: number;
  format: 'nifti' | 'dicom';
  loaded: boolean;
  volume?: NiftiVolume;
  group?: string;
  label?: string;
  /** Server-side file path after uploading to backend */
  serverPath?: string;
  /** Where the file came from. Preprocessing outputs are added to the session
   *  automatically so they can be picked as the next input or viewed. */
  origin?: 'upload' | 'sample' | 'preprocessed';
  /** For preprocessing outputs: the step that wrote it and the file it came from. */
  sourceStep?: string;
  derivedFromId?: string;
  /** Set when rebuilding the in-browser volume from the backend failed
   *  (file deleted, backend gone) — the UI stops waiting for it. Not persisted. */
  restoreFailed?: boolean;
}

export interface Dataset {
  id: string;
  name: string;
  files: DatasetFile[];
  groups: string[];
  createdAt: string;
}

// ===== Preprocessing =====

export type PreprocessingStep =
  | 'quality_check'
  | 'motion_correction'
  | 'slice_timing'
  | 'distortion_correction'
  | 'spatial_smoothing'
  | 'temporal_filtering'
  | 'denoising'
  | 'normalization'
  // MRI-specific steps
  | 'bias_field_correction'
  | 'skull_stripping'
  | 'tissue_segmentation'
  | 'coregistration'
  /** Retired: replaced by 'coregistration' + 'normalization'. Kept so old
   * recorded sessions still deserialize; the backend gates it as skipped. */
  | 'registration';

export interface PreprocessingConfig {
  steps: PreprocessingStep[];
  parameters: Record<PreprocessingStep, Record<string, number | string | boolean>>;
}

export interface PreprocessingResult {
  step: PreprocessingStep;
  /** WP3: 'skipped' is reported for steps the backend determined are not
   * applicable to the current modality (e.g. motion correction on a 3D scan). */
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  progress: number;
  message: string;
  outputPath?: string;
  metrics?: Record<string, number>;
  beforeImage?: string; // base64
  afterImage?: string; // base64
  /** WP3: present when the backend generated a before/after preview. */
  hasPreview?: boolean;
  /** WP3: reason a step was reported as skipped (e.g. "step requires 4D input"). */
  skipReason?: string;
  /** Phase 1a: extra artefacts this step wrote (masks, tissue maps, motion params). */
  sidecars?: Array<{ kind: string; path: string; tissue?: string }>;
  /** Phase 1a: machine-checkable proof the step actually changed the data. */
  changed?: { metric: string; value: number | null; identical: boolean } | null;
  /** Phase 1a: plain-language note of what the step actually did. */
  note?: string;
  /** Phase 1a: what this step genuinely cannot do. */
  limitations?: string[];
  /** Phase 1a: true for report-only steps (quality_check) that write no file. */
  reportOnly?: boolean;
  /** Phase 1b: this step has a quality check available at all. */
  hasQc?: boolean;
  /** Phase 1b: state of the quality check the user asked for. */
  qcStatus?: 'pending' | 'ok' | 'failed' | 'skipped';
}

// ===== Quality checks (Phase 1b, docs/repolish/SPEC-QC.md §2) =====

export interface QcPlot {
  name: string;
  title: string;
  /** Served by GET /plots/{task_id}/{filename}. */
  url: string;
  caption: string;
  width: number;
  height: number;
  size_bytes?: number;
}

export interface QcResult {
  step: string;
  status: 'ok' | 'failed' | 'skipped';
  title: string;
  what_it_checks: string;
  plots: QcPlot[];
  metrics: Record<string, unknown>;
  /** Plain-language reading of the measured numbers — including bad news. */
  interpretation: string;
  /** The exact snippet that reproduces these plots/metrics from files on disk. */
  code: string;
  /** Libraries and versions actually used, e.g. "nilearn 0.12.1, numpy 2.2.6". */
  package: string;
  references: string[];
  elapsed_s: number;
  error?: string;
}

// ===== Denoising (Phase 2, docs/repolish/SPEC-DENOISING.md) =====

/** Which frame-removal policy the run should use. */
export type OutlierPolicy = 'flag' | 'censor' | 'spike_regress';

export interface DenoisingApplicable {
  path: string;
  modality: string;
  is_4d: boolean;
  n_timepoints: number;
  /** null when the header carries no usable TR — the UI must then ask for one. */
  tr_s: number | null;
  tr_source: 'user' | 'header' | 'pixdim' | null;
  tr_error: string | null;
  min_timepoints_for_bandpass: number;
  can_bandpass: boolean;
  bandpass_reason: string | null;
  nyquist_hz: number | null;
  run_duration_s: number | null;
  lowest_resolvable_hz: number | null;
  motion_tsv: string | null;
  fd_available: boolean;
  segmentation: Record<string, string | null> | null;
  brain_mask: string | null;
  available_confounds: string[];
  default_policy: OutlierPolicy;
}

export interface DenoisingRunConfig {
  file_path: string;
  output_dir?: string;
  tr_s?: number | null;
  bandpass: { enabled: boolean; low_hz: number; high_hz: number; detrend: boolean };
  outliers: {
    enabled: boolean;
    fd_thresh_mm: number | null;
    std_dvars_thresh: number | null;
    gs_z_thresh: number | null;
    contiguous: [number, number];
    policy: OutlierPolicy;
  };
  confounds: {
    compcor_n: number;
    motion: boolean;
    motion_derivatives: boolean;
    wm_csf: boolean;
    global_signal: boolean;
  };
  qc: boolean;
}

export interface DenoisingStatus {
  status: 'running' | 'completed' | 'failed';
  progress: number;
  message: string;
  error?: { error: string; message: string } | null;
  /** "partial" when Niarb refused to censor a run it would have destroyed. */
  run_status?: 'ok' | 'partial' | null;
  output_path?: string | null;
  sidecars: Array<{ kind: string; path: string }>;
  metrics: Record<string, unknown>;
  changed?: { metric: string; value: number | null; identical: boolean } | null;
  note: string;
  limitations: string[];
  warnings: string[];
  refusal?: string | null;
  n_outliers: number;
  kept_frames?: number[] | null;
  has_qc: boolean;
  qc_status: 'pending' | 'ok' | 'failed' | 'skipped';
}

/** One measure's verdict for one volume. */
export interface OutlierMeasure {
  value: number;
  threshold: number | null;
  enabled: boolean;
  crossed: boolean;
  over_by_pct: number | null;
}

export interface OutlierFrame {
  volume: number;
  t_seconds: number;
  measures: Record<'fd_mm' | 'std_dvars' | 'gs_z', OutlierMeasure>;
  primary: string | null;
  /** Templated over the measured numbers — never free text invented per run. */
  explanation: string;
  action: string;
}

/** The standard QCResult with the per-frame explanations attached. */
export interface DenoisingQcResult extends QcResult {
  outliers: OutlierFrame[];
}

// ===== Analysis / ML =====

export type AnalysisGoal = 'compare_groups' | 'predict_outcome' | 'find_regions';

export type MLAlgorithm =
  | 'svm'
  | 'random_forest'
  | 'logistic_regression'
  | 'cnn'
  | 'kmeans'
  | 'hierarchical'
  | 'pca'
  | 'ica'
  | 'tsne'
  | 'correlation'
  | 'graph_measures'
  // Advanced
  | 'mvpa_searchlight'
  | 'rsa'
  | 'nbs'
  | 'permutation_test'
  | 'bayesian_classification'
  | 'roi_analysis';

export interface AnalysisConfig {
  goal: AnalysisGoal;
  algorithm: MLAlgorithm;
  parameters: Record<string, number | string | boolean>;
  datasetId: string;
  groups?: [string, string];
  targetVariable?: string;
  customConfig?: boolean;
}

export interface AnalysisResult {
  id: string;
  config: AnalysisConfig;
  status: 'pending' | 'running' | 'completed' | 'failed';
  progress: number;
  message: string;
  metrics?: {
    accuracy?: number;
    precision?: number;
    recall?: number;
    f1Score?: number;
    aucRoc?: number;
    silhouetteScore?: number;
    explainedVariance?: number;
  };
  confusionMatrix?: number[][];
  rocCurve?: { fpr: number[]; tpr: number[]; thresholds: number[] };
  featureImportance?: { region: string; importance: number }[];
  significantRegions?: {
    regionId: number;
    regionName: string;
    pValue: number;
    effectSize: number;
    direction: 'increase' | 'decrease';
    description: string;
  }[];
  activationMap?: string; // path to NIfTI result
  connectivityMatrix?: number[][];
  clusterLabels?: number[];
  reducedDimensions?: number[][]; // for PCA/t-SNE
  cvScores?: number[]; // cross-validation per-fold scores
  explainedVarianceRatio?: number[]; // PCA variance per component
  plots?: Record<string, string>; // base64 data URI plots from backend
  summary?: string; // plain language summary
}

// ===== Visualization =====

/** '2d' = slices only; '2d3d' = slices plus a 3D render of the same layers. */
export type ViewMode = '2d' | '2d3d';
export type SliceAxis = 'axial' | 'sagittal' | 'coronal';
/** 'all' is the three-up multiplanar view; the rest fill the panel. */
export type SliceView = 'all' | SliceAxis;

export interface ViewerState {
  mode: ViewMode;
  /** Which slice(s) the 2D viewer shows. */
  sliceView: SliceView;
  sliceAxis: SliceAxis;
  sliceIndex: { axial: number; sagittal: number; coronal: number };
  /** Per-layer display is owned by `overlayStore`; these remain for the
   *  surface viewer and for state persisted by older versions. */
  opacity: number;
  threshold: number;
  colormap: string;
  showLabels: boolean;
  showCrosshair: boolean;
  activeOverlay: string | null;
  selectedRegion: BrainRegion | null;
}

// ===== Edu 3D Brain — surface labels (TASKS P5-1) =====

/** One entry of an atlas's own colour table. */
export interface SurfaceLutEntry {
  index: number;
  name: string;
  /** 0-255 RGB. */
  color: number[];
}

/** A parcel's centre of mass, computed per hemisphere so it is not on the midline. */
export interface SurfaceNode {
  key: string;
  index: number;
  name: string;
  hemi: string;
  /** MNI millimetres. */
  coordinates: number[];
  color: number[];
}

/** `GET /surface/labels` — measured per-vertex atlas values on fsaverage5. */
export interface SurfaceLabels {
  atlas: string;
  atlas_name: string;
  hemi: string;
  mesh: string;
  hemi_order: string[];
  n_vertices: number;
  labels: number[];
  lut: SurfaceLutEntry[];
  nodes: SurfaceNode[];
  centroids: Record<string, number[]>;
  regions_on_surface: number[];
  n_regions_on_surface: number;
  unlabelled_vertices: number;
  unlabelled_pct: number;
  sampling: {
    method: string;
    interpolation: string;
    radius_mm: number;
    n_samples: number;
  };
  caveat: string;
}

// ===== App State =====

export type AppPage =
  | 'upload'
  | 'preprocessing'
  | 'denoising'
  | 'visualization'
  | 'notebook'
  | 'export'
  | 'edu3d'
  | 'resources';

export interface BackendStatus {
  connected: boolean;
  pythonVersion?: string;
  fslAvailable?: boolean;
  spmAvailable?: boolean;
  gpuAvailable?: boolean;
}

// ===== Export =====

export interface ExportConfig {
  format: 'pdf' | 'html' | 'csv' | 'nifti';
  includeVisualizations: boolean;
  include3DSnapshots: boolean;
  includeStatistics: boolean;
  includeSummary: boolean;
}

// ===== Recorded session (Phase 3, docs/repolish/TASKS.md P3-1/P3-5) =====
// The backend session is the SINGLE source of truth for the notebook. These
// mirror `reproducibility/session.py::Action` and `reproducibility/outputs.py`.

/** One rendered result of a recorded operation, ready to print in a cell. */
export type RichOutput =
  | { type: 'image'; path: string; url?: string; caption?: string }
  | { type: 'text'; title?: string; body: string }
  | { type: 'table'; title?: string; rows: string[][] }
  | { type: 'missing'; path: string; reason: string };

export interface SessionAction {
  id: string;
  ordinal: number;
  timestamp: string;
  kind: string;
  /** "data_op" gets reproduction code; "ui" is narrative only. */
  category: 'data_op' | 'ui';
  label: string;
  why?: string | null;
  params: Record<string, unknown>;
  inputs: string[];
  outputs: string[];
  metrics: Record<string, unknown>;
  status: string;
  /** The real results — figures, measured values, printed lines. */
  outputs_rich: RichOutput[];
  /** The exact library call that produced this action. */
  code: string;
}
