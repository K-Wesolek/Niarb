/**
 * Python Backend API Client
 * Communicates with the local analysis engine (FastAPI) over HTTP.
 */

import { ENGINE_DOWN_MESSAGE } from './engine';
import { t } from '../i18n';
import type {
  DenoisingApplicable,
  DenoisingQcResult,
  DenoisingRunConfig,
  DenoisingStatus,
  QcResult,
  SessionAction,
  SurfaceLabels,
} from '../types';

/**
 * A denoising request the backend refused, carrying the reason code so the UI
 * can focus the field that needs fixing (SPEC-DENOISING §3.2).
 */
export class DenoisingRequestError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'DenoisingRequestError';
  }
}

export interface SampleMeta {
  id: string;
  name: string;
  modality: string;
  path: string;
  description: string;
  /** Real datasets shown on the Setup page; synthetic ones stay for tests. */
  featured?: boolean;
  stage?: 'raw' | 'clean' | 'synthetic';
  use_for?: 'preprocessing' | 'visualization' | 'overlay' | 'testing';
}

export interface BrainMaskPreview {
  png: string;
  brain_fraction: number;
  brain_volume_ml: number;
  mask_voxels: number;
  mask_estimator: string;
  shape: number[];
  /** Where each slice sits in the PNG, for drawing the box with the mouse. */
  panels?: MaskPanel[];
  bounds?: number[];
}

export interface MaskPanel {
  name: 'Sagittal' | 'Coronal' | 'Axial';
  /** [left, top, right, bottom] as fractions of the PNG. */
  box: [number, number, number, number];
  /** Slice size in voxels [width, height]. */
  size: [number, number];
  /** Which of the six bounds [x0,x1,y0,y1,z0,z1] the horizontal / vertical axis sets. */
  h_bounds: [number, number];
  v_bounds: [number, number];
}

/**
 * Backend base URL. Three ways this UI gets loaded, one resolution order:
 *
 *  1. bundled run (AppImage): the backend serves this page itself and injects
 *     `window.__NIARB_API_BASE__` into index.html. The port is picked at launch
 *     (the fixed one may be taken), so it can never be hardcoded here.
 *  2. Electrobun window (views://) and the Vite dev server: the backend is the
 *     one run.sh started on the fixed dev port below.
 */
declare global {
  interface Window {
    __NIARB_API_BASE__?: string;
  }
}

function resolveApiBase(): string {
  const injected = typeof window !== 'undefined' ? window.__NIARB_API_BASE__ : undefined;
  if (typeof injected === 'string' && injected) return injected.replace(/\/+$/, '');
  return 'http://localhost:8645';
}

export const API_BASE = resolveApiBase();

const DEFAULT_TIMEOUT = 30_000; // 30s for normal requests
const LONG_TIMEOUT = 300_000;   // 5min for analysis/preprocessing

/** Wrap fetch with timeout, retry, and better error messages */
async function fetchWithTimeout(
  input: RequestInfo,
  init?: RequestInit & { timeout?: number; retries?: number },
): Promise<Response> {
  const timeout = init?.timeout ?? DEFAULT_TIMEOUT;
  const maxRetries = init?.retries ?? 1;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const res = await fetch(input, { ...init, signal: controller.signal });
      clearTimeout(timer);
      return res;
    } catch (err: any) {
      clearTimeout(timer);
      lastError = err;

      if (err.name === 'AbortError') {
        throw new Error(
          t('Request timed out after {s} s.', { s: timeout / 1000 }) +
          ` URL: ${typeof input === 'string' ? input : (input as Request).url}`
        );
      }

      // On network error, retry once before giving up
      if (attempt < maxRetries) {
        console.warn(`Fetch failed (attempt ${attempt + 1}/${maxRetries + 1}), retrying...`, err.message);
        await new Promise(r => setTimeout(r, 500)); // brief delay before retry
        continue;
      }

      // Final attempt failed
      const url = typeof input === 'string' ? input : (input as Request).url;
      if (err.message?.includes('Failed to fetch') || err.message?.includes('NetworkError')) {
        throw new Error(
          `${t(ENGINE_DOWN_MESSAGE)} (${url})`
        );
      }
      throw err;
    }
  }
  throw lastError || new Error(t('Fetch failed'));
}

class BackendAPI {
  // ===== Connection =====

  async checkHealth(): Promise<{
    status: string;
    python_version: string;
    version?: string;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/health`, { timeout: 5_000 });
    if (!res.ok) throw new Error(t('Backend not available'));
    return res.json();
  }

  // ===== File Operations =====

  async uploadFile(file: File): Promise<{ id: string; path: string; format: string }> {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetchWithTimeout(`${API_BASE}/upload`, { method: 'POST', body: formData, timeout: LONG_TIMEOUT });
    if (!res.ok) throw new Error(t('The file could not be copied into the workspace.'));
    return res.json();
  }

  async getFileInfo(filePath: string): Promise<{
    format: string;
    shape: number[];
    voxel_size: number[];
    description: string;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/file/info?path=${encodeURIComponent(filePath)}`);
    if (!res.ok) throw new Error(t('Failed to get file info'));
    return res.json();
  }

  // ===== Preprocessing =====

  async runPreprocessing(config: {
    file_path?: string;
    file_paths?: string[];
    steps: string[];
    parameters: Record<string, Record<string, unknown>>;
    output_dir?: string;
    /** Phase 1b: steps the user ticked "run quality check after this step". */
    qc_steps?: string[];
  }): Promise<{ task_id: string }> {
    const res = await fetchWithTimeout(`${API_BASE}/preprocessing/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) throw new Error(t('Preprocessing request failed'));
    return res.json();
  }

  /** Ask the backend to stop a run. The step already executing finishes (it
   *  cannot be interrupted mid-computation); every later step is skipped. */
  async cancelPreprocessing(taskId: string): Promise<{ cancelled: boolean }> {
    const res = await fetchWithTimeout(`${API_BASE}/preprocessing/cancel/${taskId}`, { method: 'POST' });
    if (!res.ok) throw new Error(t('Cancel request failed'));
    return res.json();
  }

  /** Estimate a brain mask WITHOUT writing anything, so the user can adjust
   *  it before brain extraction is applied. */
  async previewBrainMask(body: {
    file_path: string;
    parameters: Record<string, number | string | boolean | number[]>;
  }): Promise<BrainMaskPreview> {
    const res = await fetchWithTimeout(`${API_BASE}/preprocessing/mask-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      throw new Error(detail?.detail || t('Mask preview failed'));
    }
    return res.json();
  }

  /** Open a native folder picker (desktop). Returns the chosen absolute path,
   *  or null if unavailable / cancelled (UI falls back to the text field). */
  async pickFolder(): Promise<string | null> {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/pick-folder`, {
        method: 'POST',
        timeout: 300000,
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.picked ? (data.path as string) : null;
    } catch {
      return null;
    }
  }

  /** Native multi-file picker: the scans are opened where they are (no copy).
   *  Returns [] when cancelled or when no native dialog is available. */
  async pickFiles(): Promise<string[]> {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/pick-files`, { method: 'POST', timeout: 300000 });
      if (!res.ok) return [];
      const data = await res.json();
      return data.picked ? (data.paths as string[]) : [];
    } catch {
      return [];
    }
  }

  /** Open a report Niarb wrote with the system's default app (browser for HTML). */
  async openFile(path: string): Promise<boolean> {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/open-file`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }), timeout: 10000,
      });
      return res.ok && !!(await res.json()).opened;
    } catch {
      return false;
    }
  }

  /** Write the results report, notebook, script and log into the project's report/ folder. */
  async writeReport(sections: string[]): Promise<{ folder: string; files: Record<string, { path: string; size: number }> }> {
    const res = await fetchWithTimeout(`${API_BASE}/session/report/write`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sections: sections.join(',') }), timeout: 300000, retries: 0,
    });
    if (!res.ok) throw new Error(t('The report could not be written ({status}).', { status: res.status }));
    return res.json();
  }

  /** Show a folder — or a file, selected — in the system file manager. */
  async showInFolder(path: string): Promise<boolean> {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/open-folder`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }), timeout: 10000,
      });
      if (!res.ok) return false;
      return !!(await res.json()).opened;
    } catch {
      return false;
    }
  }

  /** Open a native file picker (desktop) for a NIfTI overlay. Returns the
   *  chosen absolute path, or null if unavailable / cancelled. */
  async pickFile(): Promise<string | null> {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/pick-file`, {
        method: 'POST',
        timeout: 300000,
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.picked ? (data.path as string) : null;
    } catch {
      return null;
    }
  }

  /** URL that serves any allowed NIfTI file directly (for NiiVue overlays). */
  getFileNiftiUrl(path: string): string {
    return `${API_BASE}/file/nifti?path=${encodeURIComponent(path)}`;
  }

  async getPreprocessingStatus(taskId: string): Promise<{
    status: string;
    steps: Array<{
      step: string;
      status: string;
      progress: number;
      message: string;
      output_path?: string;
      metrics?: Record<string, number>;
      /** Phase 1a extended contract (SPEC-PREPROCESSING §2.0). */
      sidecars?: Array<{ kind: string; path: string; tissue?: string }>;
      changed?: { metric: string; value: number | null; identical: boolean } | null;
      note?: string;
      limitations?: string[];
      report_only?: boolean;
      has_preview?: boolean;
      skip_reason?: string;
      /** Phase 1b quality check (SPEC-QC §6). */
      has_qc?: boolean;
      qc_status?: 'pending' | 'ok' | 'failed' | 'skipped';
    }>;
    modalities?: Record<string, unknown>;
    sidecars?: Array<{ kind: string; path: string; step: string; file?: string; size_bytes?: number }>;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/preprocessing/status/${taskId}`);
    if (!res.ok) throw new Error(t('Failed to get preprocessing status'));
    return res.json();
  }

  async getQualityReport(filePath: string): Promise<{
    motion_params: number[];
    snr: number;
    artifacts: string[];
    recommendations: string[];
    plots: Record<string, string>; // base64 encoded images
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/preprocessing/quality?path=${encodeURIComponent(filePath)}`, { timeout: LONG_TIMEOUT });
    if (!res.ok) throw new Error(t('Quality check failed'));
    return res.json();
  }

  // ===== Analysis =====

  async runAnalysis(config: {
    goal: string;
    algorithm: string;
    parameters: Record<string, number | string | boolean>;
    dataset_files: string[];
    groups?: [string, string];
    target_variable?: string;
  }): Promise<{ task_id: string }> {
    const res = await fetchWithTimeout(`${API_BASE}/analysis/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) throw new Error(t('Analysis request failed'));
    return res.json();
  }

  async getAnalysisStatus(taskId: string): Promise<{
    status: string;
    progress: number;
    message: string;
    results?: Record<string, unknown>;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/analysis/status/${taskId}`, {
      retries: 2,
    });
    if (!res.ok) throw new Error(t('Failed to get analysis status'));
    return res.json();
  }

  async getAnalysisResults(taskId: string): Promise<Record<string, unknown>> {
    const res = await fetchWithTimeout(`${API_BASE}/analysis/results/${taskId}`, {
      timeout: LONG_TIMEOUT,
      retries: 3,
    });
    if (!res.ok) throw new Error(t('Failed to get analysis results'));
    return res.json();
  }

  // ===== Atlas =====

  async getAvailableAtlases(): Promise<
    Array<{ id: string; name: string; description: string; region_count: number }>
  > {
    const res = await fetchWithTimeout(`${API_BASE}/atlas/list`);
    if (!res.ok) throw new Error(t('Failed to get atlases'));
    return res.json();
  }

  async getAtlasRegions(atlasId: string): Promise<
    Array<{
      id: number;
      name: string;
      abbreviation: string;
      coordinates: [number, number, number];
      hemisphere: string;
      description: string;
    }>
  > {
    const res = await fetchWithTimeout(`${API_BASE}/atlas/${atlasId}/regions`);
    if (!res.ok) throw new Error(t('Failed to get atlas regions'));
    return res.json();
  }

  async getRegionAtCoordinate(
    atlasId: string,
    x: number,
    y: number,
    z: number
  ): Promise<{
    region_id: number;
    region_name: string;
    description: string;
  } | null> {
    const res = await fetchWithTimeout(
      `${API_BASE}/atlas/${atlasId}/region?x=${x}&y=${y}&z=${z}`
    );
    if (!res.ok) return null;
    return res.json();
  }

  getAtlasNiftiUrl(atlasId: string, threshold?: number | null): string {
    const q = threshold != null ? `?threshold=${Math.round(threshold)}` : '';
    return `${API_BASE}/atlas/${atlasId}/nifti${q}`;
  }

  /** Whether this atlas can be re-segmented at a user-chosen threshold, and
   *  how many of its regions still have voxels there. Passing `threshold`
   *  measures it for that value — at 75 % eleven Harvard-Oxford regions are
   *  gone, and the slider has to say so. */
  async getAtlasThresholdInfo(
    atlasId: string,
    threshold?: number | null,
  ): Promise<{
    atlas_id: string;
    supports_threshold: boolean;
    threshold: number | null;
    n_regions_total: number | null;
    n_regions_present: number | null;
    missing_regions: string[];
    default_threshold: number | null;
    min_threshold: number | null;
    max_threshold: number | null;
    reason: string | null;
  }> {
    const q = threshold != null ? `?threshold=${Math.round(threshold)}` : '';
    const res = await fetchWithTimeout(
      `${API_BASE}/atlas/${encodeURIComponent(atlasId)}/threshold-info${q}`,
      { timeout: LONG_TIMEOUT },
    );
    if (!res.ok) throw new Error(t('Failed to get atlas threshold info'));
    return res.json();
  }

  async getAtlasLabels(
    atlasId: string,
  ): Promise<Array<{ index: number; name: string; color: [number, number, number] }>> {
    const res = await fetchWithTimeout(`${API_BASE}/atlas/${atlasId}/labels`);
    if (!res.ok) throw new Error(t('Failed to get atlas labels'));
    return res.json();
  }

  /* NOTE: getAtlasVolume() is gone (TASKS P4b-7). It fetched the whole
     parcellation as a JSON int array for the retired canvas viewer; NiiVue
     loads getAtlasNiftiUrl() natively and getAtlasAffine() carries the
     geometry, so nothing needs the megabytes of JSON any more. */

  async getBrainMesh(atlasId?: string): Promise<{
    vertices: number[];
    faces: number[];
    vertex_regions: number[];
    regions: Array<{ id: number; name: string; description: string; hemisphere: string }>;
  }> {
    const url = atlasId
      ? `${API_BASE}/brain-mesh?atlas=${atlasId}`
      : `${API_BASE}/brain-mesh`;
    const res = await fetchWithTimeout(url, { timeout: LONG_TIMEOUT });
    if (!res.ok) throw new Error(t('Failed to get brain mesh'));
    return res.json();
  }

  /**
   * Per-vertex atlas labels on the bundled fsaverage5 surface (TASKS P5-1).
   *
   * `hemi=both` concatenates left then right, which is exactly the vertex
   * order `getBrainMesh()` returns — so the 2.1 MB geometry is fetched once
   * and switching atlas costs ~30 KB of labels.
   */
  async getSurfaceLabels(
    atlasId: string,
    hemi: 'left' | 'right' | 'both' = 'both',
  ): Promise<SurfaceLabels> {
    const res = await fetchWithTimeout(
      `${API_BASE}/surface/labels?atlas=${encodeURIComponent(atlasId)}&hemi=${hemi}`,
      { timeout: LONG_TIMEOUT },
    );
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      throw new Error(
        (detail && (detail.detail as string)) ||
          t('Could not label the surface with “{atlas}”', { atlas: atlasId }),
      );
    }
    return res.json();
  }

  /**
   * Hand an allow-listed documentation link to the user's own browser.
   *
   * Niarb never fetches it — the backend spawns the platform opener and the
   * host must be on the backend's allow-list, so this cannot become an
   * arbitrary-URL launcher.
   */
  async openUrl(url: string): Promise<{ opened: boolean; url: string; message?: string }> {
    const res = await fetchWithTimeout(`${API_BASE}/open-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      throw new Error((detail && (detail.detail as string)) || t('Could not open that link'));
    }
    return res.json();
  }

  // ===== BOLD Extraction =====

  async extractBOLD(config: {
    file_path: string;
    atlas_id?: string;
    timepoint?: number;
  }): Promise<{
    regions: Array<{
      index: number;
      name: string;
      value: number;
      normalized: number;
      timeseries?: number[];
    }>;
    summary: string;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/bold/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) throw new Error(t('BOLD extraction failed'));
    return res.json();
  }

  // ===== Voxel-level connectivity (single 4D scan) =====

  /** Seed→voxel correlation ("F") map. Returns the saved map path + stats. */
  async seedCorrelation(config: {
    file_path: string;
    seed: [number, number, number];
    threshold?: number;
  }): Promise<{
    output_path: string;
    seed: [number, number, number];
    threshold: number;
    n_timepoints: number;
    n_voxels_suprathreshold: number;
    r_max: number;
    r_min: number;
    r_peak_excluding_seed: number;
    f_peak: number;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/analysis/seed-correlation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || t('Seed correlation failed'));
    return res.json();
  }

  /** BOLD time series for one or more voxels (for voxel-vs-voxel / intensity charts). */
  async voxelTimeseries(config: {
    file_path: string;
    voxels: Array<[number, number, number]>;
  }): Promise<{
    n_timepoints: number;
    tr_s: number | null;
    series: Array<{ voxel: [number, number, number]; values: number[] }>;
    pairwise_r: number | null;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/analysis/voxel-timeseries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || t('Voxel timeseries failed'));
    return res.json();
  }

  // ===== Export =====

  async exportReport(config: {
    format: string;
    analysis_ids: string[];
    include_visualizations: boolean;
    include_3d_snapshots: boolean;
    include_statistics: boolean;
    include_summary: boolean;
  }): Promise<{ download_url: string; filename: string }> {
    const res = await fetchWithTimeout(`${API_BASE}/export/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) throw new Error(t('Export failed'));
    return res.json();
  }

  async downloadFile(url: string): Promise<Blob> {
    const res = await fetchWithTimeout(`${API_BASE}${url}`, { timeout: LONG_TIMEOUT });
    if (!res.ok) throw new Error(t('Download failed'));
    return res.blob();
  }

  // ===== Samples (WP1) =====

  async listSamples(): Promise<SampleMeta[]> {
    const res = await fetchWithTimeout(`${API_BASE}/samples/list`);
    if (!res.ok) throw new Error(t('Failed to list samples'));
    return res.json();
  }

  /** Load a bundled sample into the backend uploads area. Mirrors `/upload`. */
  async loadSample(sampleId: string): Promise<{ id: string; path: string; format: 'nifti' }> {
    const res = await fetchWithTimeout(`${API_BASE}/samples/load/${encodeURIComponent(sampleId)}`, {
      method: 'POST',
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) throw new Error(t('Failed to load sample'));
    return res.json();
  }

  /** Download a NIfTI the backend may serve, as raw bytes — used to rebuild
   *  in-browser volumes after the window was reloaded (e.g. resume from sleep). */
  async fetchNiftiBuffer(path: string): Promise<ArrayBuffer> {
    const res = await fetchWithTimeout(this.getFileNiftiUrl(path), { timeout: LONG_TIMEOUT });
    if (!res.ok) throw new Error(t('Could not read {path} ({status})', { path, status: res.status }));
    return res.arrayBuffer();
  }

  // ===== Preprocessing applicability + preview (WP3) =====

  async getPreprocessingApplicable(filePath: string): Promise<{
    modality: 'structural' | 'fmri_4d' | 'unknown' | string;
    detection: Record<string, unknown>;
    steps: Array<{
      id: string;
      label: string;
      status: 'recommended' | 'allowed' | 'not_applicable';
      reason?: string;
      default_params: Record<string, number | string | boolean>;
      why?: string;
      order_hint?: number;
      /** Non-empty when the step has been relocated (e.g. "denoising_tab"). */
      moved_to?: string;
      /** True for retired ids kept only so old sessions replay honestly. */
      hidden?: boolean;
    }>;
    recommended_pipeline: string[];
  }> {
    const res = await fetchWithTimeout(
      `${API_BASE}/preprocessing/applicable?path=${encodeURIComponent(filePath)}`,
    );
    if (!res.ok) throw new Error(t('Failed to query step applicability'));
    return res.json();
  }

  /**
   * Phase 1a: the extra artefacts a preprocessing run produced (brain masks,
   * bias fields, tissue probability maps, motion parameters, transforms).
   */
  async getPreprocessingSidecars(taskId: string): Promise<{
    files: Array<{ kind: string; path: string; step: string; file?: string; size_bytes?: number; tissue?: string }>;
  }> {
    const res = await fetchWithTimeout(
      `${API_BASE}/preprocessing/sidecars/${encodeURIComponent(taskId)}`,
    );
    if (!res.ok) throw new Error(t('Failed to fetch preprocessing sidecars'));
    return res.json();
  }

  async getPreprocessingPreview(taskId: string, stepId: string): Promise<{
    before_png: string;
    after_png: string;
    slice_axis: string;
    slice_index: number;
    metrics_delta: Record<string, number>;
  } | null> {
    const res = await fetchWithTimeout(
      `${API_BASE}/preprocessing/preview/${encodeURIComponent(taskId)}/${encodeURIComponent(stepId)}`,
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(t('Failed to fetch preview'));
    return res.json();
  }

  // ===== Quality checks (Phase 1b, SPEC-QC) =====

  /** Which steps have a genuinely meaningful quality check, and why not when they don't. */
  async getQcApplicable(): Promise<{
    steps: Array<{
      step: string;
      has_qc: boolean;
      title?: string;
      what_it_checks?: string;
      plots?: string[];
      reason?: string;
    }>;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/qc/applicable`);
    if (!res.ok) throw new Error(t('Failed to query quality-check applicability'));
    return res.json();
  }

  /** The QCResult for one executed step; null when no QC was run for it. */
  async getPreprocessingQc(taskId: string, stepId: string): Promise<QcResult | null> {
    const res = await fetchWithTimeout(
      `${API_BASE}/preprocessing/qc/${encodeURIComponent(taskId)}/${encodeURIComponent(stepId)}`,
      { timeout: LONG_TIMEOUT },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(t('Failed to fetch the quality check'));
    return res.json();
  }

  // ===== Denoising (Phase 2, docs/repolish/SPEC-DENOISING.md §8) =====

  /** What the Denoising tab may offer for this file, and why not when it may not. */
  async getDenoisingApplicable(filePath: string): Promise<DenoisingApplicable> {
    const res = await fetchWithTimeout(
      `${API_BASE}/denoising/applicable?path=${encodeURIComponent(filePath)}`,
    );
    if (!res.ok) throw new Error(t('Failed to inspect this file for denoising'));
    return res.json();
  }

  /**
   * Start a denoising run.
   *
   * The backend answers 422 with a machine-readable code (`tr_required`,
   * `too_short`, `nyquist`, `band_order`, `not_4d`) plus a plain-language
   * message when the request cannot be honoured — that is the whole point of
   * the guards, so it is surfaced as a typed rejection rather than swallowed.
   */
  async runDenoising(config: DenoisingRunConfig): Promise<{ task_id: string }> {
    const res = await fetchWithTimeout(`${API_BASE}/denoising/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      timeout: LONG_TIMEOUT,
    });
    if (res.status === 422) {
      const body = await res.json().catch(() => ({}));
      const detail = (body?.detail ?? {}) as { error?: string; message?: string };
      throw new DenoisingRequestError(
        detail.error || 'invalid_request',
        detail.message || t('This denoising request cannot be run on this file.'),
      );
    }
    if (!res.ok) throw new Error(t('Failed to start denoising'));
    return res.json();
  }

  async getDenoisingStatus(taskId: string): Promise<DenoisingStatus> {
    const res = await fetchWithTimeout(
      `${API_BASE}/denoising/status/${encodeURIComponent(taskId)}`,
    );
    if (!res.ok) throw new Error(t('Failed to fetch denoising status'));
    return res.json();
  }

  /** The QCResult plus the per-frame "why was this thrown out" explanations. */
  async getDenoisingQc(taskId: string): Promise<DenoisingQcResult | null> {
    const res = await fetchWithTimeout(
      `${API_BASE}/denoising/qc/${encodeURIComponent(taskId)}`,
      { timeout: LONG_TIMEOUT },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(t('Failed to fetch the denoising quality check'));
    return res.json();
  }

  // ===== Session / reproducibility (WP2) =====

  async sessionRecordAction(input: {
    kind: string;
    label: string;
    params?: Record<string, unknown>;
    why?: string;
  }): Promise<{ ok: boolean; ordinal: number }> {
    const res = await fetchWithTimeout(`${API_BASE}/session/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      timeout: 5_000,
    });
    if (!res.ok) throw new Error(t('Failed to record UI action'));
    return res.json();
  }

  async sessionCurrent(): Promise<{
    session_id: string;
    started_at: string;
    action_count: number;
    data_op_count: number;
    ui_count: number;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/session/current`, { timeout: 5_000 });
    if (!res.ok) throw new Error(t('Failed to fetch current session'));
    return res.json();
  }

  async sessionEvents(): Promise<SessionAction[]> {
    const res = await fetchWithTimeout(`${API_BASE}/session/events`, { timeout: 5_000 });
    if (!res.ok) throw new Error(t('Failed to fetch session events'));
    return res.json();
  }

  /** Blocks the user hid. Kept server-side so the record is never falsified. */
  async sessionRemovedEvents(): Promise<SessionAction[]> {
    const res = await fetchWithTimeout(`${API_BASE}/session/events/removed`, { timeout: 5_000 });
    if (!res.ok) throw new Error(t('Failed to fetch hidden session events'));
    return res.json();
  }

  /** Hide one block (P3-5). It is recoverable via sessionRestoreEvent. */
  async sessionDeleteEvent(actionId: string): Promise<{ ok: boolean; action_count: number; removed_count: number }> {
    const res = await fetchWithTimeout(
      `${API_BASE}/session/events/${encodeURIComponent(actionId)}`,
      { method: 'DELETE' },
    );
    if (!res.ok) throw new Error(t('Failed to remove the block'));
    return res.json();
  }

  async sessionRestoreEvent(actionId: string): Promise<{ ok: boolean; action_count: number; removed_count: number }> {
    const res = await fetchWithTimeout(
      `${API_BASE}/session/events/${encodeURIComponent(actionId)}/restore`,
      { method: 'POST' },
    );
    if (!res.ok) throw new Error(t('Failed to restore the block'));
    return res.json();
  }

  /** Reorder blocks. `ids` must be a permutation of every visible block --
   *  the backend rejects a partial list rather than dropping the rest. */
  async sessionReorderEvents(ids: string[]): Promise<{ ok: boolean; order: string[] }> {
    const res = await fetchWithTimeout(`${API_BASE}/session/events/reorder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      throw new Error(detail?.detail || t('Failed to reorder the notebook'));
    }
    return res.json();
  }

  async sessionReset(): Promise<{ session_id: string; started_at: string }> {
    const res = await fetchWithTimeout(`${API_BASE}/session/reset`, { method: 'POST' });
    if (!res.ok) throw new Error(t('Failed to reset session'));
    return res.json();
  }

  sessionDownloadUrl(kind: 'log.md' | 'notebook.ipynb' | 'script.py' | 'script.sh'): string {
    return `${API_BASE}/session/${kind}`;
  }

  // ===== Bundled MNI152 template (TASKS P4b-6) =====

  /** URL of the bundled MNI152 2 mm anatomy, for NiiVue to load directly. */
  getTemplateUrl(): string {
    return `${API_BASE}/template/mni152`;
  }

  /** What the bundled template is — shape, voxel size, and the honest caveat. */
  async getTemplateInfo(): Promise<{
    id: string;
    name: string;
    path: string;
    shape: number[];
    voxel_size: number[];
    space: string;
    note: string;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/template/mni152/info`);
    if (!res.ok) throw new Error(t('MNI152 template is not bundled with this build'));
    return res.json();
  }

  // ===== Region x region connectivity over an atlas (TASKS P4b-5) =====

  async atlasConnectivity(config: {
    file_path: string;
    atlas_id: string;
    threshold?: number | null;
    kind?: string;
    split_hemispheres?: boolean;
    resampling_target?: 'data' | 'labels';
    confounds_tsv?: string | null;
    edge_threshold?: number;
  }): Promise<AtlasConnectivityResult> {
    const res = await fetchWithTimeout(`${API_BASE}/analysis/atlas-connectivity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      throw new Error(detail?.detail || t('Region x region connectivity failed'));
    }
    return res.json();
  }

  // ===== ROI definition (sphere / atlas parcel) =====

  async defineRoi(config: {
    file_path: string;
    source: 'sphere' | 'atlas';
    name?: string;
    center_ijk?: [number, number, number];
    center_mni?: [number, number, number];
    radius_mm?: number;
    atlas_id?: string;
    label_value?: number;
    region_name?: string;
  }): Promise<RoiDefinition> {
    const res = await fetchWithTimeout(`${API_BASE}/analysis/roi/define`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      throw new Error(detail?.detail || t('ROI definition failed'));
    }
    return res.json();
  }

  async roiToRoi(config: {
    file_path: string;
    rois: Array<{ name: string; mask_path: string }>;
  }): Promise<{
    names: string[];
    matrix: number[][];
    pairs: Array<{ a: string; b: string; r: number }>;
    n_timepoints: number;
    tr_s: number | null;
    warnings?: string[];
    plots?: Record<string, string>;
    task_id?: string;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/analysis/roi-to-roi`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      throw new Error(detail?.detail || t('ROI-to-ROI correlation failed'));
    }
    return res.json();
  }

  // ===== Atlas affine (WP4) =====

  async getAtlasAffine(atlasId: string): Promise<{
    affine: number[][];
    shape: number[];
    voxel_size: number[];
    sform_code: number;
    qform_code: number;
    world_bbox: { min: number[]; max: number[] };
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/atlas/${encodeURIComponent(atlasId)}/affine`);
    if (!res.ok) throw new Error(t('Failed to get atlas affine'));
    return res.json();
  }
}

/** What POST /analysis/atlas-connectivity returns. `n_regions_retained` is
 *  never cosmetic: NiftiLabelsMasker drops parcels that fall outside the
 *  functional grid, and the user has to be told which ones. */
export interface AtlasConnectivityResult {
  atlas_id: string;
  atlas_name: string;
  kind: string;
  labels: string[];
  label_values: number[];
  matrix: number[][];
  n_regions_total: number;
  n_regions_retained: number;
  dropped_regions: string[];
  n_timepoints: number;
  split_hemispheres: boolean;
  resampling_target: string;
  centroids: Record<string, [number, number, number]>;
  task_id: string;
  plot_url: string;
  csv_url: string;
  note: string;
  edge_threshold: number;
  threshold: number | null;
}

/** What POST /analysis/roi/define returns. */
export interface RoiDefinition {
  name: string;
  source: string;
  mask_path: string;
  n_voxels: number;
  volume_mm3: number;
  center_ijk: [number, number, number];
  center_mni: [number, number, number];
  radius_mm: number | null;
  atlas_id: string | null;
  label_value: number | null;
  region_name: string | null;
  note: string;
  n_flat_voxels?: number;
  timeseries_variance?: number;
}

export const api = new BackendAPI();
