import { useState, useRef, useEffect } from 'react';
import {
  Play,
  CheckCircle2,
  XCircle,
  Loader2,
  ArrowRight,
  ArrowLeft,
  Info,
  Square,
  FolderOpen,
  Trash2,
  Image as ImageIcon,
  SkipForward,
  Ban,
  X,
  Clock,
  AlertTriangle,
  FileText,
} from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { InfoCard, Tooltip } from '../common/Tooltip';
import { ParamTable } from '../common/ParamTable';
import { useAppStore } from '../../stores/appStore';
import { api } from '../../services/api';
import { getCachedFile } from '../../services/fileCache';
import type { PreprocessingStep, PreprocessingResult, QcResult } from '../../types';
import { PREPROCESSING_STEPS } from './stepCatalog';
import { QcPanel, QcPlotModal, QcToggle, type QcMeta } from './QcPanel';

/** Format a duration in seconds as "Ss" or "Mm Ss" for compact ETA display. */
function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

export function PreprocessingPage() {
  const {
    dataset,
    activeFileId,
    preprocessingResults,
    setPreprocessingResults,
    setCurrentPage,
    addNotification,
    backendStatus,
    updateFile,
  } = useAppStore();

  const [batchMode, setBatchMode] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const files = dataset?.files || [];
  const effectiveFileId = selectedFileId || activeFileId || (files.length > 0 ? files[0].id : null);

  const [selectedSteps, setSelectedSteps] = useState<Set<PreprocessingStep>>(
    new Set(['quality_check', 'spatial_smoothing', 'normalization'])
  );
  const [stepParams, setStepParams] = useState<Record<string, Record<string, unknown>>>(() => {
    const defaults: Record<string, Record<string, unknown>> = {};
    PREPROCESSING_STEPS.forEach((step) => {
      defaults[step.id] = {};
      step.parameters.forEach((p) => {
        defaults[step.id][p.key] = p.default;
      });
    });
    return defaults;
  });
  const [expandedStep, setExpandedStep] = useState<PreprocessingStep | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  // A3: optional user-chosen output folder. Empty = default managed folder.
  const [outputDir, setOutputDir] = useState('');
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Prevents overlapping status polls from piling up when the backend is busy.
  const pollBusyRef = useRef(false);
  // Wall-clock start of the current run, for elapsed/ETA estimation.
  const runStartRef = useRef<number | null>(null);
  const [progressInfo, setProgressInfo] = useState<{ overall: number; elapsedSec: number; etaSec: number | null } | null>(null);

  // ===== WP3: modality-aware applicability + step previews =====
  type StepInfo = {
    id: string;
    label: string;
    status: 'recommended' | 'allowed' | 'not_applicable';
    reason?: string;
    default_params: Record<string, number | string | boolean>;
    why?: string;
  };
  const [applicableSteps, setApplicableSteps] = useState<Record<string, StepInfo>>({});
  const [detectedModality, setDetectedModality] = useState<string | null>(null);
  const [detectedTimepoints, setDetectedTimepoints] = useState<number | null>(null);
  const [applicabilityLoading, setApplicabilityLoading] = useState(false);
  const [recommendedPipeline, setRecommendedPipeline] = useState<string[] | null>(null);
  const [currentTaskId, setCurrentTaskId] = useState<string | null>(null);
  type PreviewPayload = {
    before_png: string;
    after_png: string;
    slice_axis: string;
    slice_index: number;
    metrics_delta: Record<string, number>;
  };
  const [previewByStep, setPreviewByStep] = useState<Record<string, PreviewPayload>>({});
  const [previewModal, setPreviewModal] = useState<{ stepId: string; stepLabel: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [perStepStatusFlags, setPerStepStatusFlags] = useState<Record<string, { has_preview?: boolean; skip_reason?: string }>>({});

  // ===== Phase 1b: opt-in quality checks (SPEC-QC) =====
  const [qcMeta, setQcMeta] = useState<Record<string, QcMeta>>({});
  const [qcSteps, setQcSteps] = useState<Set<string>>(new Set());
  const [qcByStep, setQcByStep] = useState<Record<string, QcResult>>({});
  const [qcZoom, setQcZoom] = useState<{ url: string; title: string; caption: string } | null>(null);
  const qcFetchedRef = useRef<Set<string>>(new Set());

  // Which steps can be quality-checked at all, and why not when they cannot.
  useEffect(() => {
    if (!backendStatus.connected) return;
    let cancelled = false;
    api
      .getQcApplicable()
      .then((info) => {
        if (cancelled) return;
        const byId: Record<string, QcMeta> = {};
        for (const m of info.steps) byId[m.step] = m;
        setQcMeta(byId);
      })
      .catch(() => {/* offline — the checkbox simply does not appear */});
    return () => { cancelled = true; };
  }, [backendStatus.connected]);

  const toggleQcStep = (stepId: string, next: boolean) => {
    setQcSteps((prev) => {
      const s = new Set(prev);
      if (next) s.add(stepId);
      else s.delete(stepId);
      return s;
    });
  };

  // Fetch applicability + recommended pipeline whenever the chosen file changes
  // (batch mode = use the first file as representative for the modality probe).
  const probeFile = batchMode ? files[0] : files.find((f) => f.id === effectiveFileId);
  const probePath = probeFile?.serverPath;
  useEffect(() => {
    let cancelled = false;
    if (!probePath || !backendStatus.connected) {
      setApplicableSteps({});
      setDetectedModality(null);
      setDetectedTimepoints(null);
      setRecommendedPipeline(null);
      return;
    }
    setApplicabilityLoading(true);
    api
      .getPreprocessingApplicable(probePath)
      .then((info) => {
        if (cancelled) return;
        const byId: Record<string, StepInfo> = {};
        for (const s of info.steps) byId[s.id] = s;
        setApplicableSteps(byId);
        setDetectedModality(info.modality);
        const nt = Number((info.detection as Record<string, unknown>)?.n_timepoints);
        setDetectedTimepoints(Number.isFinite(nt) && nt > 0 ? nt : null);
        setRecommendedPipeline(info.recommended_pipeline);

        // Auto-prefill: switch selection to recommended_pipeline; carry over
        // user choices for steps that are still allowed/recommended.
        setSelectedSteps((prev) => {
          const next = new Set<PreprocessingStep>();
          for (const id of info.recommended_pipeline) {
            if (PREPROCESSING_STEPS.some((s) => s.id === id)) next.add(id as PreprocessingStep);
          }
          for (const id of prev) {
            const info_ = byId[id];
            if (info_ && info_.status !== 'not_applicable') next.add(id);
          }
          return next;
        });
        // Prefill default params for steps where user hasn't overridden them.
        setStepParams((prev) => {
          const next = { ...prev };
          for (const [stepId, meta] of Object.entries(byId)) {
            if (!next[stepId]) next[stepId] = {};
            for (const [k, v] of Object.entries(meta.default_params || {})) {
              if (next[stepId][k] === undefined) next[stepId][k] = v;
            }
          }
          return next;
        });
      })
      .catch(() => {/* offline / unsupported path — leave the legacy behaviour intact */})
      .finally(() => { if (!cancelled) setApplicabilityLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probePath, backendStatus.connected]);

  const isNotApplicable = (stepId: string) => applicableSteps[stepId]?.status === 'not_applicable';
  const notApplicableReason = (stepId: string) => applicableSteps[stepId]?.reason || '';

  const openPreviewModal = async (stepId: string, stepLabel: string) => {
    if (!currentTaskId) return;
    setPreviewModal({ stepId, stepLabel });
    if (previewByStep[stepId]) return;
    setPreviewLoading(true);
    try {
      const payload = await api.getPreprocessingPreview(currentTaskId, stepId);
      if (payload) setPreviewByStep((prev) => ({ ...prev, [stepId]: payload }));
      else addNotification('info', 'No preview is available for this step.');
    } catch {
      addNotification('error', 'Failed to load preview.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const cancelPreprocessing = () => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
    pollBusyRef.current = false;
    setProgressInfo(null);
    setIsRunning(false);
    addNotification('info', 'Preprocessing cancelled.');
    // Mark any running steps as failed
    setPreprocessingResults(
      preprocessingResults.map((r) =>
        r.status === 'running' || r.status === 'pending'
          ? { ...r, status: 'failed' as const, message: 'Cancelled by user' }
          : r
      )
    );
  };

  const openOutputFolder = async () => {
    // Find the first output path from completed steps
    const outputPath = preprocessingResults.find((r) => r.outputPath)?.outputPath;
    if (!outputPath) {
      addNotification('info', 'No output files yet. Run preprocessing first.');
      return;
    }
    // Extract directory from file path
    const dir = outputPath.substring(0, outputPath.lastIndexOf('/'));

    try {
      const res = await fetch('http://localhost:8645/open-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: dir }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.opened) {
          addNotification('success', `Opened folder: ${data.path}`);
        } else {
          // Fallback: copy path to clipboard
          await navigator.clipboard.writeText(dir);
          addNotification('info', `Could not open folder. Path copied to clipboard: ${dir}`);
        }
      } else {
        await navigator.clipboard.writeText(dir);
        addNotification('info', `Path copied to clipboard: ${dir}`);
      }
    } catch {
      // Backend unavailable — copy path to clipboard as fallback
      try {
        await navigator.clipboard.writeText(dir);
        addNotification('info', `Backend unavailable. Path copied to clipboard: ${dir}`);
      } catch {
        addNotification('info', `Output folder: ${dir}`);
      }
    }
  };

  const clearCache = async () => {
    if (!backendStatus.connected) {
      addNotification('error', 'Backend is not connected. Cannot clear cache.');
      setShowClearConfirm(false);
      return;
    }
    try {
      const res = await fetch('http://localhost:8645/preprocessing/clear-cache', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        addNotification('success', `Cleared ${data.deleted_count ?? 0} cached files (${data.freed_mb ?? 0} MB freed).`);
        setPreprocessingResults([]);
      } else {
        addNotification('error', 'Failed to clear cache.');
      }
    } catch {
      addNotification('error', 'Could not connect to backend to clear cache.');
    }
    setShowClearConfirm(false);
  };

  const toggleStep = (stepId: PreprocessingStep) => {
    if (isNotApplicable(stepId)) {
      addNotification('warning', `"${stepId}" cannot run on this modality: ${notApplicableReason(stepId)}`);
      return;
    }
    setSelectedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      return next;
    });
  };

  const runPreprocessing = async () => {
    if (!dataset) {
      addNotification('warning', 'Please upload files first.');
      return;
    }

    // Always do a fresh health check before running
    try {
      await api.checkHealth();
    } catch {
      addNotification('error', 'Python backend is not running. Start it with: cd backend && python3 server.py');
      return;
    }

    const steps = PREPROCESSING_STEPS.filter((s) => selectedSteps.has(s.id)).map((s) => s.id);
    if (steps.length === 0) {
      addNotification('warning', 'Select at least one step.');
      return;
    }

    // Determine which files to process
    const filesToProcess = batchMode
      ? files
      : files.filter((f) => f.id === effectiveFileId);

    if (filesToProcess.length === 0) {
      addNotification('warning', 'No files selected.');
      return;
    }

    setIsRunning(true);
    runStartRef.current = Date.now();
    setProgressInfo({ overall: 0, elapsedSec: 0, etaSec: null });

    // Build initial results for display
    const initialResults: PreprocessingResult[] = [];
    for (const f of filesToProcess) {
      for (const step of steps) {
        initialResults.push({
          step: filesToProcess.length === 1 ? step : `${step} [${f.name}]` as any,
          status: 'pending',
          progress: 0,
          message: 'Waiting...',
        });
      }
    }
    setPreprocessingResults(initialResults);

    const parameters: Record<string, Record<string, number | string | boolean>> = {};
    steps.forEach((step) => {
      parameters[step] = stepParams[step] as Record<string, number | string | boolean>;
    });

    try {
      // Upload all files first
      const serverPaths: string[] = [];
      for (const f of filesToProcess) {
        if (f.serverPath) {
          serverPaths.push(f.serverPath);
        } else {
          const cachedFile = getCachedFile(f.id);
          if (cachedFile) {
            addNotification('info', `Uploading ${f.name}...`);
            const uploadResult = await api.uploadFile(cachedFile);
            serverPaths.push(uploadResult.path);
            updateFile(f.id, { serverPath: uploadResult.path } as any);
          } else {
            throw new Error(`File "${f.name}" not available. Re-upload from the Upload page.`);
          }
        }
      }

      const trimmedOut = outputDir.trim();
      const requestedQc = steps.filter((s) => qcSteps.has(s) && qcMeta[s]?.has_qc);
      const config = batchMode
        ? { file_paths: serverPaths, steps, parameters, output_dir: trimmedOut || undefined, qc_steps: requestedQc }
        : { file_path: serverPaths[0], steps, parameters, output_dir: trimmedOut || undefined, qc_steps: requestedQc };

      const { task_id } = await api.runPreprocessing(config);
      setCurrentTaskId(task_id);
      setPreviewByStep({});
      setPerStepStatusFlags({});
      setQcByStep({});
      qcFetchedRef.current = new Set();

      // Poll for progress. A re-entrancy guard skips a tick if the previous
      // request is still in flight, so slow responses (busy backend) never
      // pile up into a burst of overlapping GETs.
      const pollInterval = setInterval(async () => {
        if (pollBusyRef.current) return;
        pollBusyRef.current = true;
        try {
          const status = await api.getPreprocessingStatus(task_id);
          if (status.steps && status.steps.length > 0) {
            // Overall progress + ETA from elapsed wall-clock time.
            const steps = status.steps as Array<{ progress?: number }>;
            const overall = steps.reduce((a, s) => a + (Number(s.progress) || 0), 0) / steps.length;
            const elapsedSec = runStartRef.current ? (Date.now() - runStartRef.current) / 1000 : 0;
            const etaSec = overall > 0.02 && overall < 1 ? (elapsedSec * (1 - overall)) / overall : null;
            setProgressInfo({ overall, elapsedSec, etaSec });
            // Capture WP3 additive fields (skip_reason, has_preview) per step.
            const flags: Record<string, { has_preview?: boolean; skip_reason?: string }> = {};
            for (const s of status.steps as Array<Record<string, unknown>>) {
              const key = String(s.step);
              flags[key] = {
                has_preview: Boolean(s.has_preview),
                skip_reason: (s.skip_reason as string | undefined) || undefined,
              };
            }
            setPerStepStatusFlags(flags);
            setPreprocessingResults(
              status.steps.map((s) => ({
                step: s.step as PreprocessingStep,
                status: s.status as PreprocessingResult['status'],
                progress: s.progress,
                message: s.message,
                outputPath: s.output_path,
                metrics: s.metrics,
                hasPreview: Boolean((s as unknown as Record<string, unknown>).has_preview),
                skipReason: (s as unknown as Record<string, unknown>).skip_reason as string | undefined,
                // Phase 1a extended contract.
                sidecars: s.sidecars,
                changed: s.changed ?? null,
                note: s.note,
                limitations: s.limitations,
                reportOnly: Boolean(s.report_only),
                hasQc: Boolean(s.has_qc),
                qcStatus: s.qc_status,
              }))
            );

            // Phase 1b: pull each finished quality check exactly once.
            for (const s of status.steps) {
              const key = String(s.step);
              const done = s.qc_status === 'ok' || s.qc_status === 'failed';
              if (!done || qcFetchedRef.current.has(key)) continue;
              qcFetchedRef.current.add(key);
              api
                .getPreprocessingQc(task_id, key)
                .then((qc) => { if (qc) setQcByStep((prev) => ({ ...prev, [key]: qc })); })
                .catch(() => { qcFetchedRef.current.delete(key); });
            }
          }

          if (status.status === 'completed' || status.status === 'failed') {
            clearInterval(pollInterval);
            pollIntervalRef.current = null;
            setIsRunning(false);
            setProgressInfo(null);
            if (status.status === 'completed') {
              addNotification('success', 'Preprocessing completed!');
            } else {
              addNotification('error', 'Preprocessing had errors. Check step details.');
            }
          }
        } catch {
          clearInterval(pollInterval);
          pollIntervalRef.current = null;
          setIsRunning(false);
          setProgressInfo(null);
          addNotification('error', 'Lost connection to backend.');
        } finally {
          pollBusyRef.current = false;
        }
      }, 1000);
      pollIntervalRef.current = pollInterval;
    } catch (err) {
      setIsRunning(false);
      addNotification('error', `Failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  };

  const getStepStatus = (stepId: PreprocessingStep): PreprocessingResult | undefined => {
    return preprocessingResults.find((r) => r.step === stepId);
  };

  const getStatusIcon = (status?: PreprocessingResult['status']) => {
    switch (status) {
      case 'completed': return <CheckCircle2 size={18} className="text-signal-pos" />;
      case 'failed': return <XCircle size={18} className="text-signal-neg" />;
      case 'running': return <Loader2 size={18} className="text-accent animate-spin" />;
      case 'skipped': return <SkipForward size={18} className="text-signal-warn" />;
      default: return null;
    }
  };

  // Overall progress — includes fractional progress from running steps
  const completedCount = preprocessingResults.filter((r) => r.status === 'completed').length;
  const failedCount = preprocessingResults.filter((r) => r.status === 'failed').length;
  const totalCount = preprocessingResults.length;
  const doneCount = completedCount + failedCount;
  const runningProgress = preprocessingResults
    .filter((r) => r.status === 'running')
    .reduce((sum, r) => sum + (r.progress || 0), 0);
  const overallProgress = totalCount > 0 ? (doneCount + runningProgress) / totalCount : 0;

  return (
    <PageLayout
      title="Preprocessing"
      subtitle="Prepare your data for analysis"
      actions={
        <div className="flex gap-3">
          <button onClick={() => setCurrentPage('upload')} className="flex items-center gap-2 px-4 py-2 text-ink-muted bg-surface-2 border border-line rounded-lg hover:bg-surface-3">
            <ArrowLeft size={16} /> Back
          </button>
          <button onClick={() => setCurrentPage('visualization')} className="flex items-center gap-2 px-4 py-2 bg-accent text-white rounded-lg hover:bg-accent">
            Skip to Visualization <ArrowRight size={16} />
          </button>
        </div>
      }
    >
      <div className="max-w-4xl mx-auto space-y-4">
        {/* Backend status banner */}
        {!backendStatus.connected && (
          <div className="bg-signal-neg-soft border border-signal-neg rounded-xl p-4 flex items-start gap-3">
            <div className="w-2 h-2 rounded-full bg-signal-neg mt-1.5 flex-shrink-0 animate-pulse" />
            <div className="flex-1">
              <p className="text-sm font-medium text-signal-neg">Python backend is not running</p>
              <p className="text-xs text-signal-neg mt-1">
                Preprocessing requires the backend. Start it in a terminal:
              </p>
              <code className="block mt-2 px-3 py-1.5 bg-signal-neg-soft text-signal-neg text-xs rounded font-mono">
                cd backend && python3 server.py
              </code>
            </div>
          </div>
        )}

        <InfoCard
          title="Preprocessing"
          description="Select steps to clean your brain data. Steps are chained: each step's output feeds into the next."
        />

        {/* File Selection + Batch Toggle */}
        <div className="bg-surface-2 rounded-xl border border-line p-4 flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <span className="text-sm font-medium text-ink whitespace-nowrap">File:</span>
            {files.length > 0 ? (
              <select
                value={batchMode ? '__all__' : (effectiveFileId || '')}
                onChange={(e) => {
                  if (e.target.value === '__all__') {
                    setBatchMode(true);
                  } else {
                    setBatchMode(false);
                    setSelectedFileId(e.target.value);
                  }
                }}
                disabled={isRunning}
                className="flex-1 px-3 py-2 text-sm border border-line rounded-lg focus:ring-2 focus:ring-accent min-w-0"
              >
                <option value="__all__">All files ({files.length})</option>
                {files.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({(f.size / 1024 / 1024).toFixed(1)} MB)
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-sm text-ink-muted">No files uploaded</span>
            )}
          </div>
          {batchMode && (
            <span className="text-xs bg-accent-soft text-accent px-2 py-1 rounded">
              Batch: {files.length} files
            </span>
          )}
        </div>

        {/* Overall Progress Bar */}
        {preprocessingResults.length > 0 && (
          <div className="bg-surface-2 rounded-xl border border-line p-4 space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-ink">
                {doneCount === totalCount && failedCount === 0
                  ? 'All steps completed!'
                  : doneCount === totalCount
                  ? `Done with ${failedCount} error(s)`
                  : `Processing step ${doneCount + 1} of ${totalCount}...`}
              </span>
              <div className="flex items-center gap-2">
                <span className="text-ink-muted">{completedCount}/{totalCount} done</span>
                {!isRunning && (
                  <button
                    onClick={() => { setPreprocessingResults([]); setProgressInfo(null); }}
                    className="p-1 text-ink-muted hover:text-ink rounded transition-colors"
                    title="Dismiss"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
            </div>
            <div className="w-full bg-surface-3 rounded-full h-3 overflow-hidden">
              <div
                className={`h-3 rounded-full transition-all duration-500 ${
                  failedCount > 0
                    ? 'bg-gradient-to-r from-accent to-signal-neg'
                    : doneCount === totalCount
                    ? 'bg-gradient-to-r from-signal-pos to-signal-pos'
                    : 'bg-gradient-to-r from-accent to-accent'
                }`}
                style={{ width: `${overallProgress * 100}%` }}
              />
            </div>
            {isRunning && (
              <div className="flex items-center gap-2">
                <div className="animate-pulse h-2 w-2 rounded-full bg-accent" />
                <p className="text-xs text-ink-muted">
                  {preprocessingResults.find((r) => r.status === 'running')?.message || 'Processing...'}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Modality banner (WP3) */}
        {detectedModality && (
          <div className="bg-accent-soft border border-accent rounded-xl px-4 py-2.5 text-xs text-accent flex items-center gap-2">
            <Info size={14} />
            <span>
              Detected modality: <strong className="font-semibold">{detectedModality.replace('_', ' ')}</strong>.
              {' '}Steps that don't apply to this data type are disabled — the rest are pre-selected based on the recommended pipeline.
            </span>
            {applicabilityLoading && <Loader2 size={12} className="animate-spin ml-auto" />}
          </div>
        )}

        {/* Step List */}
        <div className="space-y-2">
          {PREPROCESSING_STEPS.map((step) => {
            const isSelected = selectedSteps.has(step.id);
            const result = getStepStatus(step.id);
            const isExpanded = expandedStep === step.id;
            const stepInfo = applicableSteps[step.id];
            const notApplicable = stepInfo?.status === 'not_applicable';
            const isRecommended = stepInfo?.status === 'recommended';

            return (
              <div
                key={step.id}
                className={`bg-surface-2 rounded-xl border transition-all ${
                  notApplicable
                    ? 'border-line opacity-50'
                    : isSelected ? 'border-accent shadow-sm' : 'border-line'
                }`}
              >
                <div className="flex items-center gap-3 p-3">
                  <label className={`flex items-center gap-3 flex-1 ${notApplicable ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      checked={isSelected && !notApplicable}
                      onChange={() => toggleStep(step.id)}
                      disabled={isRunning || notApplicable}
                      className="w-4 h-4 text-accent rounded"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-ink text-sm">{step.name}</span>
                        {getStatusIcon(result?.status)}
                        {result?.status === 'running' && (
                          <Loader2 size={14} className="text-accent animate-spin" />
                        )}
                        {isRecommended && !result && (
                          <span className="text-[10px] bg-accent-soft text-accent border border-accent rounded px-1.5 py-0.5 font-medium uppercase tracking-wide">
                            Recommended
                          </span>
                        )}
                        {notApplicable && (
                          <span
                            className="text-[10px] bg-surface-3 text-ink-muted border border-line rounded px-1.5 py-0.5 inline-flex items-center gap-1"
                            title={notApplicableReason(step.id)}
                          >
                            <Ban size={10} /> N/A for this data
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-ink-muted">{step.description}</p>
                      {notApplicable && stepInfo?.reason && (
                        <p className="text-[11px] text-ink-muted italic mt-0.5">{stepInfo.reason}</p>
                      )}
                    </div>
                  </label>
                  {result?.status === 'completed' && result.hasPreview && currentTaskId && (
                    <button
                      onClick={() => openPreviewModal(step.id, step.name)}
                      className="p-1.5 text-ink-muted hover:text-accent hover:bg-accent-soft rounded-lg"
                      title="Show before/after preview"
                    >
                      <ImageIcon size={16} />
                    </button>
                  )}
                  <button
                    onClick={() => setExpandedStep(isExpanded ? null : step.id)}
                    className="p-1.5 text-ink-muted hover:text-ink rounded-lg"
                  >
                    <Info size={16} />
                  </button>
                </div>

                {/* Per-step progress */}
                {result?.status === 'running' && (
                  <div className="px-3 pb-2">
                    <div className="w-full bg-surface-3 rounded-full h-1.5">
                      <div
                        className="bg-accent h-1.5 rounded-full transition-all duration-700"
                        style={{ width: `${Math.max(5, (result.progress || 0) * 100)}%` }}
                      />
                    </div>
                    <p className="text-xs text-ink-muted mt-1">{result.message}</p>
                  </div>
                )}

                {result?.status === 'completed' && (
                  <div className="px-3 pb-2 space-y-2">
                    {/* Student-friendly explanation of what happened to the data */}
                    <div className="bg-signal-pos-soft border border-signal-pos p-3 rounded-lg space-y-1.5">
                      <p className="text-xs text-signal-pos leading-relaxed">{step.whatHappened}</p>
                      {result.note && (
                        <p className="text-xs text-signal-pos leading-relaxed opacity-90 border-t border-signal-pos/30 pt-1.5">
                          {result.note}
                        </p>
                      )}
                    </div>
                    {/* Proof the step was not a silent no-op. */}
                    {result.changed && (
                      <div className="bg-surface p-2 rounded text-xs text-ink-muted flex items-center gap-2">
                        <CheckCircle2 size={13} className="text-signal-pos flex-shrink-0" />
                        <span>
                          Data verifiably changed &mdash;{' '}
                          <code className="text-ink">{result.changed.metric}</code>{' '}
                          = {typeof result.changed.value === 'number' ? result.changed.value.toFixed(4) : 'n/a'}
                        </span>
                      </div>
                    )}
                    {result.reportOnly && (
                      <div className="bg-surface p-2 rounded text-xs text-ink-muted">
                        Report only &mdash; this step measured your data and wrote no new file.
                      </div>
                    )}
                    {result.sidecars && result.sidecars.length > 0 && (
                      <div className="bg-surface p-2 rounded text-xs text-ink-muted space-y-1">
                        <div className="flex items-center gap-1.5 font-medium text-ink">
                          <FileText size={13} /> Extra files written
                        </div>
                        {result.sidecars.map((sc) => (
                          <div key={sc.path} className="flex items-center gap-2">
                            <span className="text-[10px] uppercase tracking-wide bg-surface-3 px-1.5 py-0.5 rounded">
                              {sc.tissue ? `${sc.kind} · ${sc.tissue}` : sc.kind}
                            </span>
                            <code className="text-[11px] break-all text-ink-muted">{sc.path}</code>
                          </div>
                        ))}
                      </div>
                    )}
                    {result.limitations && result.limitations.length > 0 && (
                      <div className="bg-signal-warn-soft border border-signal-warn p-2 rounded text-xs text-signal-warn">
                        <div className="flex items-center gap-1.5 font-medium mb-1">
                          <AlertTriangle size={13} /> What this step cannot do
                        </div>
                        <ul className="list-disc pl-4 space-y-0.5">
                          {result.limitations.map((l) => (
                            <li key={l}>{l}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {result.metrics && (
                      <div className="bg-signal-pos-soft p-2 rounded text-xs text-signal-pos">
                        {Object.entries(result.metrics).map(([key, value]) => (
                          <span key={key} className="mr-3">
                            <strong>{key}:</strong> {typeof value === 'number' ? value.toFixed(3) : typeof value === 'object' ? JSON.stringify(value) : String(value)}
                          </span>
                        ))}
                      </div>
                    )}
                    {result.outputPath && (
                      <div className="bg-surface p-2 rounded text-xs text-ink-muted flex items-center gap-2">
                        <strong>Saved to:</strong>
                        <code className="text-ink bg-surface-3 px-1.5 py-0.5 rounded text-[11px] break-all">
                          {result.outputPath}
                        </code>
                      </div>
                    )}
                    {(result.qcStatus === 'pending' || qcByStep[result.step]) && (
                      <QcPanel
                        result={qcByStep[result.step]}
                        loading={result.qcStatus === 'pending' && !qcByStep[result.step]}
                        onZoom={setQcZoom}
                      />
                    )}
                  </div>
                )}

                {result?.status === 'failed' && (
                  <div className="px-3 pb-2">
                    <div className="bg-signal-neg-soft p-2 rounded text-xs text-signal-neg">{result.message}</div>
                  </div>
                )}

                {result?.status === 'skipped' && (
                  <div className="px-3 pb-2">
                    <div className="bg-signal-warn-soft border border-signal-warn p-2 rounded text-xs text-signal-warn flex items-start gap-2">
                      <SkipForward size={14} className="flex-shrink-0 mt-0.5" />
                      <div>
                        <strong>Skipped.</strong>{' '}
                        {result.skipReason || perStepStatusFlags[result.step]?.skip_reason || 'This step does not apply to the current data type — the pipeline continued with the remaining steps.'}
                      </div>
                    </div>
                  </div>
                )}

                {isExpanded && (
                  <div className="px-3 pb-3 border-t border-line">
                    <div className="mt-2 mb-2 p-3 bg-accent-soft rounded-lg space-y-2">
                      <p className="text-xs text-accent leading-relaxed">{step.whyExplanation}</p>
                      {step.timeNote && (
                        <p className="text-xs text-accent flex items-center gap-1.5">
                          <Clock size={12} /> <strong>How long it takes:</strong> {step.timeNote}
                        </p>
                      )}
                    </div>
                    {step.limitations && step.limitations.length > 0 && (
                      <div className="mb-2 p-3 bg-surface rounded-lg border border-line">
                        <p className="text-xs font-medium text-ink mb-1 flex items-center gap-1.5">
                          <AlertTriangle size={12} className="text-signal-warn" /> Honest limits of this step
                        </p>
                        <ul className="list-disc pl-4 space-y-0.5 text-xs text-ink-muted">
                          {step.limitations.map((l) => (
                            <li key={l}>{l}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <QcToggle
                      meta={qcMeta[step.id]}
                      checked={qcSteps.has(step.id)}
                      disabled={isRunning || notApplicable}
                      disabledReason={
                        notApplicable
                          ? 'This step cannot run on the current data, so there is nothing to check.'
                          : undefined
                      }
                      onChange={(next) => toggleQcStep(step.id, next)}
                    />
                    {isSelected && step.parameters.length > 0 && (
                      <div className="space-y-2">
                        {step.parameters.map((param) => (
                          <div key={param.key} className="flex items-center gap-2">
                            <label className="text-xs text-ink-muted w-32 flex items-center gap-1">
                              {param.label}
                              <Tooltip content={param.tooltip} />
                            </label>
                            {param.type === 'select' && (
                              <select
                                value={String(stepParams[step.id]?.[param.key] ?? param.default)}
                                onChange={(e) => setStepParams((prev) => ({ ...prev, [step.id]: { ...prev[step.id], [param.key]: e.target.value } }))}
                                disabled={isRunning}
                                className="flex-1 px-2 py-1 text-xs border border-line rounded"
                              >
                                {param.options?.map((opt) => (
                                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                              </select>
                            )}
                            {param.type === 'number' && (
                              <input
                                type="number"
                                value={Number(stepParams[step.id]?.[param.key] ?? param.default)}
                                min={param.min} max={param.max} step={param.step}
                                onChange={(e) => setStepParams((prev) => ({ ...prev, [step.id]: { ...prev[step.id], [param.key]: Number(e.target.value) } }))}
                                disabled={isRunning}
                                className="w-20 px-2 py-1 text-xs border border-line rounded"
                              />
                            )}
                            {param.type === 'text' && (
                              <input
                                type="text"
                                spellCheck={false}
                                value={String(stepParams[step.id]?.[param.key] ?? param.default)}
                                onChange={(e) => setStepParams((prev) => ({ ...prev, [step.id]: { ...prev[step.id], [param.key]: e.target.value } }))}
                                disabled={isRunning}
                                className="flex-1 px-2 py-1 text-xs border border-line rounded font-mono"
                              />
                            )}
                            {param.type === 'boolean' && (
                              <input
                                type="checkbox"
                                checked={Boolean(stepParams[step.id]?.[param.key] ?? param.default)}
                                onChange={(e) => setStepParams((prev) => ({ ...prev, [step.id]: { ...prev[step.id], [param.key]: e.target.checked } }))}
                                disabled={isRunning}
                                className="w-4 h-4 text-accent rounded"
                              />
                            )}
                          </div>
                        ))}
                        {/* ParamTable: show current param values for this selected step */}
                        <ParamTable
                          title="Parameters"
                          params={stepParams[step.id] as Record<string, string | number | boolean>}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Cumulative Summary — shown after all steps complete */}
        {totalCount > 0 && doneCount === totalCount && completedCount > 0 && (
          <div className="bg-surface-2 rounded-xl border border-signal-pos p-5 space-y-3">
            <h3 className="text-sm font-semibold text-signal-pos">What we did to your data</h3>
            <div className="space-y-2">
              {PREPROCESSING_STEPS.filter((s) => {
                const r = getStepStatus(s.id);
                return r?.status === 'completed';
              }).map((step, idx) => (
                <div key={step.id} className="flex gap-3 items-start">
                  <div className="w-5 h-5 rounded-full bg-signal-pos-soft text-signal-pos flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5">
                    {idx + 1}
                  </div>
                  <div>
                    <p className="text-xs font-medium text-ink">{step.name}</p>
                    <p className="text-xs text-ink-muted leading-relaxed mt-0.5">{step.whatHappened}</p>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-xs text-ink-muted pt-2 border-t border-line">
              Your preprocessed data has been saved. You can now proceed to visualization or analysis with cleaner, more reliable brain data.
            </p>
          </div>
        )}

        {/* Output folder (optional) — where preprocessed files are saved */}
        {!isRunning && (
          <div className="flex flex-col gap-1">
            <label htmlFor="output-dir" className="text-xs font-medium text-ink-muted">
              Output folder <span className="text-ink-muted">(optional — leave empty for the default managed folder)</span>
            </label>
            <div className="flex gap-2">
              <input
                id="output-dir"
                type="text"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="/absolute/path/to/save/preprocessed/files"
                spellCheck={false}
                className="flex-1 px-3 py-2 bg-surface-2 border border-line rounded-lg text-sm text-ink font-mono placeholder:text-ink-muted focus:outline-none focus:border-accent"
              />
              <button
                type="button"
                onClick={async () => {
                  const picked = await api.pickFolder();
                  if (picked) {
                    setOutputDir(picked);
                  } else {
                    addNotification('info', 'No folder chosen. You can also type the path manually.');
                  }
                }}
                className="flex items-center gap-1.5 px-3 py-2 bg-surface-2 border border-line text-ink rounded-lg hover:bg-surface-3 transition-colors text-sm font-medium whitespace-nowrap"
              >
                <FolderOpen size={15} /> Choose…
              </button>
            </div>
          </div>
        )}

        {/* Live progress + ETA while running */}
        {isRunning && progressInfo && (
          <div className="flex flex-col gap-1.5 bg-surface-2 border border-line rounded-xl p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink">{Math.round(progressInfo.overall * 100)}% complete</span>
              <span className="text-ink-muted font-mono">
                {fmtDuration(progressInfo.elapsedSec)} elapsed
                {progressInfo.etaSec != null && ` · ~${fmtDuration(progressInfo.etaSec)} left`}
              </span>
            </div>
            <div className="h-2 bg-surface rounded-full overflow-hidden">
              <div
                className="h-full bg-accent rounded-full transition-all duration-500"
                style={{ width: `${Math.max(2, Math.round(progressInfo.overall * 100))}%` }}
              />
            </div>
          </div>
        )}

        {/* Honest, measured duration promise before the user commits. A step
            that takes minutes must never look like a freeze. */}
        {!isRunning && selectedSteps.size > 0 && (
          <div className="bg-surface-2 border border-line rounded-xl p-3 space-y-1.5">
            <p className="text-xs font-medium text-ink flex items-center gap-1.5">
              <Clock size={13} className="text-accent" /> How long this will take
            </p>
            {PREPROCESSING_STEPS.filter((s) => selectedSteps.has(s.id) && !isNotApplicable(s.id) && s.timeNote).map((s) => (
              <p key={s.id} className="text-xs text-ink-muted">
                <span className="text-ink">{s.name}:</span> {s.timeNote}
                {s.id === 'motion_correction' && detectedTimepoints && detectedTimepoints > 1 && (
                  <> This run has {detectedTimepoints} volumes, so expect roughly{' '}
                    {fmtDuration(detectedTimepoints * 0.06)}–{fmtDuration(detectedTimepoints * 0.4)};
                    progress is reported per volume.</>
                )}
              </p>
            ))}
          </div>
        )}

        {/* Run / Cancel Button + Actions */}
        <div className="flex gap-2">
          {isRunning ? (
            <button
              onClick={cancelPreprocessing}
              className="flex-1 flex items-center justify-center gap-2 px-6 py-4 bg-signal-neg text-white rounded-xl hover:bg-signal-neg transition-colors text-lg font-medium"
            >
              <Square size={22} /> Cancel Preprocessing
            </button>
          ) : (
            <button
              onClick={runPreprocessing}
              disabled={selectedSteps.size === 0}
              className="flex-1 flex items-center justify-center gap-2 px-6 py-4 bg-accent text-white rounded-xl hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-lg font-medium"
            >
              <Play size={22} /> Run {selectedSteps.size} steps on {batchMode ? `${files.length} files` : '1 file'}
            </button>
          )}
        </div>

        {/* Full-size quality-check plot (Phase 1b) */}
        {qcZoom && <QcPlotModal plot={qcZoom} onClose={() => setQcZoom(null)} />}

        {/* Before/After preview modal (WP3) */}
        {previewModal && (
          <div
            className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
            onClick={() => setPreviewModal(null)}
          >
            <div
              className="bg-surface rounded-xl border border-line max-w-5xl w-full max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3 border-b border-line flex items-center justify-between">
                <h3 className="font-semibold text-ink text-sm flex items-center gap-2">
                  <ImageIcon size={16} className="text-accent" />
                  Before / After — {previewModal.stepLabel}
                </h3>
                <button onClick={() => setPreviewModal(null)} className="p-1 text-ink-muted hover:text-ink rounded">
                  <X size={16} />
                </button>
              </div>
              <div className="p-5 space-y-4">
                {previewLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 size={24} className="animate-spin text-accent" />
                  </div>
                ) : previewByStep[previewModal.stepId] ? (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <p className="text-xs font-medium text-ink-muted mb-2 uppercase tracking-wide">Before</p>
                        <img
                          src={previewByStep[previewModal.stepId].before_png}
                          alt="Before"
                          className="w-full bg-black rounded border border-line"
                        />
                      </div>
                      <div>
                        <p className="text-xs font-medium text-ink-muted mb-2 uppercase tracking-wide">After</p>
                        <img
                          src={previewByStep[previewModal.stepId].after_png}
                          alt="After"
                          className="w-full bg-black rounded border border-line"
                        />
                      </div>
                    </div>
                    <div className="text-xs text-ink-muted">
                      Slice: {previewByStep[previewModal.stepId].slice_axis} #{previewByStep[previewModal.stepId].slice_index}
                    </div>
                    {Object.keys(previewByStep[previewModal.stepId].metrics_delta || {}).length > 0 && (
                      <div className="bg-surface-2 border border-line rounded p-3">
                        <p className="text-xs font-medium text-ink mb-2">Metric changes</p>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                          {Object.entries(previewByStep[previewModal.stepId].metrics_delta).map(([k, v]) => (
                            <div key={k} className="bg-surface px-2 py-1.5 rounded border border-line-soft">
                              <div className="text-ink-muted text-[10px] uppercase tracking-wide">{k}</div>
                              <div className="font-mono text-ink">{typeof v === 'number' ? v.toFixed(4) : String(v)}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-ink-muted text-center py-8">No preview data.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Post-processing actions: Open folder + Clear cache */}
        {preprocessingResults.length > 0 && !isRunning && (
          <div className="flex gap-2">
            <button
              onClick={openOutputFolder}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-surface-2 border border-line text-ink rounded-xl hover:bg-surface-3 transition-colors text-sm font-medium"
            >
              <FolderOpen size={16} /> Open Output Folder
            </button>
            {!showClearConfirm ? (
              <button
                onClick={() => setShowClearConfirm(true)}
                className="flex items-center justify-center gap-2 px-4 py-2.5 bg-surface-2 border border-signal-neg text-signal-neg rounded-xl hover:bg-signal-neg-soft transition-colors text-sm font-medium"
              >
                <Trash2 size={16} /> Clear Cache
              </button>
            ) : (
              <div className="flex items-center gap-2 bg-signal-neg-soft border border-signal-neg rounded-xl px-4 py-2.5">
                <span className="text-xs text-signal-neg font-medium">Delete all preprocessed files?</span>
                <button
                  onClick={clearCache}
                  className="px-3 py-1 bg-signal-neg text-white text-xs rounded-lg hover:bg-signal-neg"
                >
                  Yes, clear
                </button>
                <button
                  onClick={() => setShowClearConfirm(false)}
                  className="px-3 py-1 bg-surface-2 text-ink-muted text-xs rounded-lg border border-line hover:bg-surface-3"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </PageLayout>
  );
}
