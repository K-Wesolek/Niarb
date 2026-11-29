/**
 * Client for the wizard pipeline (`/workflow/*`, backend/api/workflow.py) and
 * the seed-map hand-off (`/analysis/seed-map`). Kept apart from api.ts, which
 * is already past the size where a file should be split.
 */
import { API_BASE } from './api';
import { ENGINE_DOWN_MESSAGE } from './engine';
import { t } from '../i18n';
import type { QcPlot } from '../types';

export type StepState =
  | 'locked' | 'ready' | 'running' | 'done' | 'failed' | 'skipped'
  | 'not_applicable' | 'stale' | 'configured';
export type Verdict = 'pass' | 'warn' | 'fail' | 'review' | 'none';
export type Lane = 'structural' | 'functional' | 'denoising';

export interface VerdictReason {
  metric: string;
  label: string;
  value: number | boolean | string;
  display: string;
  unit: string;
  expected: string;
  level: 'pass' | 'warn' | 'fail';
  source: string;
  basis: 'L' | 'H';
  cause?: string;
}

export interface QcVerdict {
  level: Verdict;
  headline: string;
  cause: string;
  reasons: VerdictReason[];
  needs_visual_check: boolean;
}

export interface WizardQc {
  status: 'ok' | 'failed' | 'skipped';
  title: string;
  what_it_checks: string;
  plots: QcPlot[];
  metrics: Record<string, unknown>;
  interpretation: string;
  code: string;
  package: string;
  references: string[];
  verdict?: QcVerdict;
  error?: string;
  outliers?: Array<Record<string, unknown>>;
}

export interface OutputFile {
  path: string;
  kind: string;
  tissue?: string;
  sha256: string | null;
}

export interface StepRecord {
  run_id: string;
  step_id: string;
  status: 'done' | 'failed' | 'skipped';
  title: string;
  input: { path: string; artifact: string | null; sha256: string | null };
  off_path: boolean;
  fallback: string | null;
  params: Record<string, unknown>;
  resolved_params: Record<string, unknown>;
  params_changed: string[];
  consumed: Record<string, string>;
  outputs: OutputFile[];
  metrics: Record<string, unknown>;
  note: string;
  limitations: string[];
  warnings: string[];
  changed?: { metric: string; value: number; identical: boolean } | null;
  qc: WizardQc | null;
  verdict: Verdict;
  needs_visual_check: boolean;
  compare: { before?: string; after?: string; reference?: string; outline?: string; error?: string; summary?: 'mean' | 'tsd' };
  computed_from?: string;
  function: string;
  software: Record<string, string>;
  started: string;
  finished: string;
  duration_s: number;
  attestation?: { answer: 'match' | 'mismatch'; note?: string; at: string };
  acknowledged?: { reason: string; at: string; verdict: Verdict };
  skip?: { reason_code: string; text: string };
  error?: string;
  outliers?: Array<Record<string, unknown>>;
  refusal?: string | null;
}

export interface Requirement {
  artifact: string;
  label: string;
  role: 'input' | 'dependency';
  hard: boolean;
  met: boolean;
  producer?: string | null;
  fallback?: string;
  why?: string;
  preferred?: string;
  preferred_met?: boolean;
}

export interface StepView {
  id: string;
  lane: Lane;
  step: string;
  title: string;
  visual: boolean;
  config_only: boolean;
  report_only: boolean;
  params: Record<string, unknown>;
  requirements: Requirement[];
  fallback: string | null;
  record: StepRecord | null;
  state: StepState;
  verdict?: Verdict;
  reason?: string;
  error?: string;
  task_id?: string;
  stale_by?: Array<{ artifact: string; label: string; step: string }>;
  blocked_by?: Requirement[];
}

export interface ArtifactView {
  path: string;
  sha256: string | null;
  run_id: string;
  step: string;
  created: string;
  label: string;
  exists: boolean;
}

export interface PipelineView {
  id: string;
  work_dir: string;
  created: string;
  subject: string;
  originals: Record<string, { path: string; sha256: string }>;
  artifacts: Record<string, ArtifactView>;
  steps: StepView[];
  next: string | null;
  progress: { done: number; total: number };
  summary: Record<string, number>;
  running: { step: string; task_id: string; started: string } | null;
  software: Record<string, string>;
  history_count: number;
  lane_complete: Record<Lane, boolean>;
  /** Methods paragraph built by the engine from what was recorded. */
  methods: string;
}

export interface ProjectSummary {
  work_dir: string;
  name: string;
  subject: string;
  created: string;
  modified: number;
  progress: { done: number; total: number };
  summary: Record<string, number>;
  has_t1: boolean;
  has_bold: boolean;
}

export interface WorkflowTask {
  status: 'running' | 'completed' | 'failed';
  progress: number;
  message: string;
  step: string;
  error?: string;
  skipped?: boolean;
}

export interface DetectPreview {
  n_volumes: number;
  tr_s: number;
  fd_available: boolean;
  fd_mm: number[];
  std_dvars: number[];
  gs_z: number[];
  thresholds: Record<string, number | null>;
  flagged: number[];
  n_flagged: number;
  pct_flagged: number;
  clean_minutes: number;
}

export interface SeedPreset {
  label: string;
  mni: [number, number, number];
  ref: string;
}

export interface SeedMapResult {
  maps: { r: string; z: string; zstat: string; zstat_fdr?: string; seed_mask: string };
  seed: { description: string; centre_mni: number[] | null; radius_mm: number; n_voxels: number };
  n_seed_voxels: number;
  seed_timeseries: number[];
  stats: {
    n_volumes: number; n_eff: number; n_brain_voxels: number; r_peak: number; r_min: number;
    peak_mni: number[]; mean_r: number; n_abs_r_ge_thr: number; r_threshold: number;
    z_p001: number; r_equiv_p001: number; n_p001: number;
    z_fdr05: number | null; r_equiv_fdr05: number | null; n_fdr05: number;
  };
  figures: Array<{ path: string; url: string; caption: string }>;
}

async function call<T>(path: string, init?: RequestInit, timeout = 60_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      const detail = body?.detail;
      const msg = typeof detail === 'string' ? detail
        : detail?.message || (detail?.missing ? t('Missing: {list}', { list: detail.missing.join(', ') }) : '')
        || t('Request failed ({status})', { status: res.status });
      throw new Error(msg);
    }
    return (await res.json()) as T;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new Error(t('The analysis engine did not answer in time.'));
    }
    if (e instanceof TypeError) {
      throw new Error(t(ENGINE_DOWN_MESSAGE));
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const post = <T,>(path: string, body: unknown, timeout?: number) =>
  call<T>(path, { method: 'POST', body: JSON.stringify(body) }, timeout);

export const workflowApi = {
  init: (body: { work_dir: string; t1_path?: string | null; bold_path?: string | null; subject?: string }) =>
    post<PipelineView>('/workflow/init', body, 300_000),
  state: (workDir: string) =>
    call<PipelineView>(`/workflow/state?work_dir=${encodeURIComponent(workDir)}`),
  recent: () => call<{ recent: string[]; projects: ProjectSummary[] }>('/workflow/recent'),
  open: (workDir: string) => post<PipelineView>('/workflow/open', { work_dir: workDir }, 120_000),
  close: () => post<{ ok: boolean }>('/workflow/close', {}),
  defaults: () => call<{ params: Record<string, Record<string, unknown>> }>('/workflow/defaults'),
  saveParams: (workDir: string, step: string, params: Record<string, unknown>) =>
    post<PipelineView>('/workflow/params', { work_dir: workDir, step, params }),
  run: (workDir: string, step: string, opts: { params?: Record<string, unknown>; input_path?: string; fallback?: string } = {}) =>
    post<{ task_id: string }>('/workflow/run', { work_dir: workDir, step, ...opts }),
  task: (taskId: string) => call<WorkflowTask>(`/workflow/task/${taskId}`, undefined, 10_000),
  skip: (workDir: string, step: string, reason_code: string, text: string) =>
    post<PipelineView>('/workflow/skip', { work_dir: workDir, step, reason_code, text }),
  attest: (workDir: string, step: string, answer: 'match' | 'mismatch', note = '') =>
    post<PipelineView>('/workflow/attest', { work_dir: workDir, step, answer, note }),
  acknowledge: (workDir: string, step: string, reason: string) =>
    post<PipelineView>('/workflow/acknowledge', { work_dir: workDir, step, reason }),
  fallback: (workDir: string, step: string, fallback: string | null) =>
    post<PipelineView>('/workflow/fallback', { work_dir: workDir, step, fallback }),
  detectPreview: (workDir: string, outliers: Record<string, unknown>) =>
    post<DetectPreview>('/workflow/detect-preview', { work_dir: workDir, outliers }, 120_000),
  imageUrl: (path: string) => `${API_BASE}/workflow/image?path=${encodeURIComponent(path)}`,
  plotUrl: (url: string) => (url.startsWith('http') ? url : `${API_BASE}${url}`),
  seedPresets: () => call<{ presets: Record<string, SeedPreset> }>('/analysis/seed-presets'),
  seedMap: (body: {
    file_path: string; seed_mni?: number[]; seed_ijk?: number[]; preset?: string; radius_mm?: number;
    r_threshold?: number; label?: string; mask_path?: string;
  }) => post<SeedMapResult>('/analysis/seed-map', body, 300_000),
};
