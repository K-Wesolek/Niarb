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

export type ViewMode = '2d' | '3d' | 'split';
export type SliceAxis = 'axial' | 'sagittal' | 'coronal';

export interface ViewerState {
  mode: ViewMode;
  sliceAxis: SliceAxis;
  sliceIndex: { axial: number; sagittal: number; coronal: number };
  opacity: number;
  threshold: number;
  colormap: string;
  showLabels: boolean;
  showCrosshair: boolean;
  activeOverlay: string | null;
  selectedRegion: BrainRegion | null;
}

// ===== App State =====

export type AppPage =
  | 'upload'
  | 'preprocessing'
  | 'visualization'
  | 'analysis'
  | 'notebook'
  | 'dashboard'
  | 'export';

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
