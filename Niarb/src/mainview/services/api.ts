/**
 * Python Backend API Client
 * Communicates with FastAPI server via HTTP REST + WebSocket
 */

const API_BASE = 'http://localhost:8645';
const WS_BASE = 'ws://localhost:8645';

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
          `Request timed out after ${timeout / 1000}s. ` +
          `URL: ${typeof input === 'string' ? input : (input as Request).url}`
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
          `Network error reaching ${url}. ` +
          'Check that the Python backend is running: cd backend && python3 server.py'
        );
      }
      throw err;
    }
  }
  throw lastError || new Error('Fetch failed');
}

type ProgressCallback = (data: { step: string; progress: number; message: string }) => void;

class BackendAPI {
  private ws: WebSocket | null = null;
  private progressListeners: Map<string, ProgressCallback> = new Map();

  // ===== Connection =====

  async checkHealth(): Promise<{
    status: string;
    python_version: string;
    fsl_available: boolean;
    spm_available: boolean;
    gpu_available: boolean;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/health`, { timeout: 5_000 });
    if (!res.ok) throw new Error('Backend not available');
    return res.json();
  }

  connectWebSocket(): Promise<void> {
    // Close existing socket before opening a new one
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }

    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`${WS_BASE}/ws`);
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error('WebSocket connection failed'));
      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'progress' && data.taskId) {
            const listener = this.progressListeners.get(data.taskId);
            if (listener) listener(data);
          }
        } catch {
          // Ignore malformed WebSocket frames
        }
      };
      this.ws.onclose = () => {
        this.ws = null;
        // Auto-reconnect after 3s if the backend is still reachable
        this._scheduleReconnect();
      };
    });
  }

  private _reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private _scheduleReconnect() {
    if (this._reconnectTimer) return; // already scheduled
    this._reconnectTimer = setTimeout(async () => {
      this._reconnectTimer = null;
      try {
        await this.connectWebSocket();
        console.log('WebSocket reconnected');
      } catch {
        // Backend may be down — don't schedule another reconnect.
        // The health check in App.tsx will trigger a new connectWebSocket()
        // when the backend comes back online.
      }
    }, 3000);
  }

  onProgress(taskId: string, callback: ProgressCallback): () => void {
    this.progressListeners.set(taskId, callback);
    return () => this.progressListeners.delete(taskId);
  }

  // ===== File Operations =====

  async uploadFile(file: File): Promise<{ id: string; path: string; format: string }> {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetchWithTimeout(`${API_BASE}/upload`, { method: 'POST', body: formData, timeout: LONG_TIMEOUT });
    if (!res.ok) throw new Error('Upload failed');
    return res.json();
  }

  async getFileInfo(filePath: string): Promise<{
    format: string;
    shape: number[];
    voxel_size: number[];
    description: string;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/file/info?path=${encodeURIComponent(filePath)}`);
    if (!res.ok) throw new Error('Failed to get file info');
    return res.json();
  }

  // ===== Preprocessing =====

  async runPreprocessing(config: {
    file_path?: string;
    file_paths?: string[];
    steps: string[];
    parameters: Record<string, Record<string, number | string | boolean>>;
    output_dir?: string;
  }): Promise<{ task_id: string }> {
    const res = await fetchWithTimeout(`${API_BASE}/preprocessing/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) throw new Error('Preprocessing request failed');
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
    }>;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/preprocessing/status/${taskId}`);
    if (!res.ok) throw new Error('Failed to get preprocessing status');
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
    if (!res.ok) throw new Error('Quality check failed');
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
    if (!res.ok) throw new Error('Analysis request failed');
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
    if (!res.ok) throw new Error('Failed to get analysis status');
    return res.json();
  }

  async getAnalysisResults(taskId: string): Promise<Record<string, unknown>> {
    const res = await fetchWithTimeout(`${API_BASE}/analysis/results/${taskId}`, {
      timeout: LONG_TIMEOUT,
      retries: 3,
    });
    if (!res.ok) throw new Error('Failed to get analysis results');
    return res.json();
  }

  // ===== Atlas =====

  async getAvailableAtlases(): Promise<
    Array<{ id: string; name: string; description: string; region_count: number }>
  > {
    const res = await fetchWithTimeout(`${API_BASE}/atlas/list`);
    if (!res.ok) throw new Error('Failed to get atlases');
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
    if (!res.ok) throw new Error('Failed to get atlas regions');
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

  getAtlasNiftiUrl(atlasId: string): string {
    return `${API_BASE}/atlas/${atlasId}/nifti`;
  }

  async getAtlasLabels(atlasId: string): Promise<Array<{ index: number; name: string }>> {
    const res = await fetchWithTimeout(`${API_BASE}/atlas/${atlasId}/labels`);
    if (!res.ok) throw new Error('Failed to get atlas labels');
    return res.json();
  }

  async getAtlasVolume(atlasId: string): Promise<{
    volume: import('../types').NiftiVolume | null;
    labels: Array<{ index: number; name: string }>;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/atlas/${atlasId}/volume`, { timeout: LONG_TIMEOUT });
    if (!res.ok) throw new Error('Failed to get atlas volume');
    const result = await res.json();
    // Convert plain JSON array to Float32Array (JSON parse produces regular arrays)
    if (result.volume?.data && !(result.volume.data instanceof Float32Array)) {
      result.volume.data = new Float32Array(result.volume.data);
    }
    // Ensure affine is a proper 2D array
    if (result.volume?.header?.affine && !Array.isArray(result.volume.header.affine[0])) {
      // Flatten 1D affine to 4x4
      const flat = result.volume.header.affine;
      result.volume.header.affine = [
        flat.slice(0, 4), flat.slice(4, 8), flat.slice(8, 12), flat.slice(12, 16),
      ];
    }
    return result;
  }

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
    if (!res.ok) throw new Error('Failed to get brain mesh');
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
    if (!res.ok) throw new Error('BOLD extraction failed');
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
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || 'Seed correlation failed');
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
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || 'Voxel timeseries failed');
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
    if (!res.ok) throw new Error('Export failed');
    return res.json();
  }

  async downloadFile(url: string): Promise<Blob> {
    const res = await fetchWithTimeout(`${API_BASE}${url}`, { timeout: LONG_TIMEOUT });
    if (!res.ok) throw new Error('Download failed');
    return res.blob();
  }

  // ===== Samples (WP1) =====

  async listSamples(): Promise<
    Array<{ id: string; name: string; modality: string; path: string; description: string }>
  > {
    const res = await fetchWithTimeout(`${API_BASE}/samples/list`);
    if (!res.ok) throw new Error('Failed to list samples');
    return res.json();
  }

  /**
   * Load a bundled sample into the backend uploads area.
   * Mirrors `/upload`: returns `{id, path, format}` for single-file samples or
   * `{id, format:'group', files, groups}` for the multi-subject group sample.
   */
  async loadSample(sampleId: string): Promise<
    | { id: string; path: string; format: 'nifti' }
    | {
        id: string;
        format: 'group';
        files: Array<{ id: string; path: string; label: number }>;
        groups: string[];
      }
  > {
    const res = await fetchWithTimeout(`${API_BASE}/samples/load/${encodeURIComponent(sampleId)}`, {
      method: 'POST',
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) throw new Error('Failed to load sample');
    return res.json();
  }

  /** OPTIONAL: pull a richer dataset via nilearn. Returns `status:'unavailable'` if offline. */
  async fetchRicherSamples(nSubjects: number = 5): Promise<{
    status: 'ok' | 'unavailable';
    n_subjects?: number;
    files?: string[];
    reason?: string;
    message?: string;
  }> {
    const res = await fetchWithTimeout(`${API_BASE}/samples/fetch-richer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ n_subjects: nSubjects }),
      timeout: LONG_TIMEOUT,
    });
    if (!res.ok) throw new Error('Failed to fetch richer samples');
    return res.json();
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
    }>;
    recommended_pipeline: string[];
  }> {
    const res = await fetchWithTimeout(
      `${API_BASE}/preprocessing/applicable?path=${encodeURIComponent(filePath)}`,
    );
    if (!res.ok) throw new Error('Failed to query step applicability');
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
    if (!res.ok) throw new Error('Failed to fetch preview');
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
    if (!res.ok) throw new Error('Failed to record UI action');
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
    if (!res.ok) throw new Error('Failed to fetch current session');
    return res.json();
  }

  async sessionEvents(): Promise<Array<Record<string, unknown>>> {
    const res = await fetchWithTimeout(`${API_BASE}/session/events`, { timeout: 5_000 });
    if (!res.ok) throw new Error('Failed to fetch session events');
    return res.json();
  }

  async sessionReset(): Promise<{ session_id: string; started_at: string }> {
    const res = await fetchWithTimeout(`${API_BASE}/session/reset`, { method: 'POST' });
    if (!res.ok) throw new Error('Failed to reset session');
    return res.json();
  }

  sessionDownloadUrl(kind: 'log.md' | 'notebook.ipynb' | 'script.py' | 'script.sh'): string {
    return `${API_BASE}/session/${kind}`;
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
    if (!res.ok) throw new Error('Failed to get atlas affine');
    return res.json();
  }
}

export const api = new BackendAPI();
