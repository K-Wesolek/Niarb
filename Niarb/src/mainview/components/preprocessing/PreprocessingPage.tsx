import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckSquare,
  Clock,
  FolderOpen,
  Info,
  Loader2,
  Play,
  Square,
  Trash2,
  X,
  XSquare,
} from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { InfoCard } from '../common/Tooltip';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { useAppStore } from '../../stores/appStore';
import { usePersistentState } from '../../stores/uiStateStore';
import { api } from '../../services/api';
import { getCachedFile } from '../../services/fileCache';
import { ensureVolume } from '../../services/sessionRestore';
import type { PreprocessingResult, PreprocessingStep, QcResult } from '../../types';
import { PREPROCESSING_STEPS } from './stepCatalog';
import { QcPlotModal, type QcMeta } from './QcPanel';
import { StepCard, type StepInfo } from './StepCard';
import { InputPanel } from './InputPanel';
import { BeforeAfterModal, type PreviewPayload } from './BeforeAfterModal';

/** Format a duration in seconds as "Ss" or "Mm Ss" for compact ETA display. */
function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

const basename = (p: string) => p.split(/[\\/]/).pop() || p;
const stepIdOf = (key: string) => key.split(' [')[0];

function defaultParams(): Record<string, Record<string, unknown>> {
  const defaults: Record<string, Record<string, unknown>> = {};
  PREPROCESSING_STEPS.forEach((step) => {
    defaults[step.id] = {};
    step.parameters.forEach((p) => {
      defaults[step.id][p.key] = p.default;
    });
  });
  return defaults;
}

/**
 * Preprocessing — CLAUDE.md §4.2.
 *
 * Every choice here (input, ticked steps, parameters, quality checks, output
 * folder, "feed the output forward") is persisted, and a running task is
 * re-attached after a tab switch or reload: leaving the page never resets it.
 */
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
    ensureServerFile,
    setActiveVolume,
  } = useAppStore();
  const files = dataset?.files || [];

  // ===== Persisted choices =====
  const [batchMode, setBatchMode] = usePersistentState('prep.batchMode', false);
  const [selectedFileId, setSelectedFileId] = usePersistentState<string | null>('prep.inputFileId', null);
  /** null = the user has not touched the selection yet → follow the recommendation. */
  const [stepChoice, setStepChoice] = usePersistentState<string[] | null>('prep.selectedSteps', null);
  const [stepParams, setStepParams] = usePersistentState('prep.stepParams', defaultParams);
  const [qcChoice, setQcChoice] = usePersistentState<string[]>('prep.qcSteps', []);
  const [outputDir, setOutputDir] = usePersistentState('prep.outputDir', '');
  const [feedOutput, setFeedOutput] = usePersistentState('prep.feedOutput', true);
  const [expandedStep, setExpandedStep] = usePersistentState<string | null>('prep.expandedStep', null);
  const [runningTaskId, setRunningTaskId] = usePersistentState<string | null>('prep.runningTaskId', null);
  const [currentTaskId, setCurrentTaskId] = usePersistentState<string | null>('prep.lastTaskId', null);
  const [runInputFileId, setRunInputFileId] = usePersistentState<string | null>('prep.runInputFileId', null);
  const [runStartedAt, setRunStartedAt] = usePersistentState<number | null>('prep.runStartedAt', null);

  const isRunning = runningTaskId !== null;
  const effectiveFileId =
    selectedFileId && files.some((f) => f.id === selectedFileId)
      ? selectedFileId
      : activeFileId && files.some((f) => f.id === activeFileId)
        ? activeFileId
        : files[0]?.id ?? null;
  const inputFile = files.find((f) => f.id === effectiveFileId) || null;
  const batchFiles = files.filter((f) => f.origin !== 'preprocessed');

  // ===== Transient UI state =====
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{ overall: number; elapsedSec: number; etaSec: number | null } | null>(null);
  const [applicableSteps, setApplicableSteps] = useState<Record<string, StepInfo>>({});
  const [detectedModality, setDetectedModality] = useState<string | null>(null);
  const [detectedTimepoints, setDetectedTimepoints] = useState<number | null>(null);
  const [applicabilityLoading, setApplicabilityLoading] = useState(false);
  const [recommendedPipeline, setRecommendedPipeline] = useState<string[] | null>(null);
  const [previewByStep, setPreviewByStep] = useState<Record<string, PreviewPayload>>({});
  const [previewModal, setPreviewModal] = useState<{ stepId: string; stepLabel: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [qcMeta, setQcMeta] = useState<Record<string, QcMeta>>({});
  const [qcByStep, setQcByStep] = useState<Record<string, QcResult>>({});
  const [qcZoom, setQcZoom] = useState<{ url: string; title: string; caption: string } | null>(null);
  const qcFetchedRef = useRef<Set<string>>(new Set());

  const selectedSteps = useMemo(
    () => new Set<string>(stepChoice ?? recommendedPipeline ?? []),
    [stepChoice, recommendedPipeline],
  );
  const qcSteps = useMemo(() => new Set(qcChoice), [qcChoice]);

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
      .catch(() => {/* offline — the QC boxes simply do not appear */});
    return () => { cancelled = true; };
  }, [backendStatus.connected]);

  // Applicability + recommendation for the chosen input. It only ever FILLS
  // gaps: it never ticks or unticks a step the user chose, and never
  // overwrites a parameter the user set.
  const probeFile = batchMode ? batchFiles[0] : inputFile;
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
        setRecommendedPipeline(
          info.recommended_pipeline.filter((id) => PREPROCESSING_STEPS.some((s) => s.id === id)),
        );
        setStepParams((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [stepId, meta] of Object.entries(byId)) {
            const current = { ...(next[stepId] || {}) };
            for (const [k, v] of Object.entries(meta.default_params || {})) {
              if (current[k] === undefined) {
                current[k] = v;
                changed = true;
              }
            }
            next[stepId] = current;
          }
          return changed ? next : prev;
        });
      })
      .catch(() => {/* offline / unsupported path */})
      .finally(() => { if (!cancelled) setApplicabilityLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probePath, backendStatus.connected]);

  const isNotApplicable = (stepId: string) => applicableSteps[stepId]?.status === 'not_applicable';

  // Recommended first, then the rest, then what cannot run on this data.
  const orderedSteps = useMemo(() => {
    const rank = (id: string) => {
      const status = applicableSteps[id]?.status;
      return status === 'recommended' ? 0 : status === 'not_applicable' ? 2 : 1;
    };
    return [...PREPROCESSING_STEPS].sort((a, b) => rank(a.id) - rank(b.id));
  }, [applicableSteps]);

  const toggleStep = (stepId: PreprocessingStep) => {
    if (isNotApplicable(stepId)) {
      addNotification('warning', `"${stepId}" cannot run on this modality: ${applicableSteps[stepId]?.reason || ''}`);
      return;
    }
    const next = new Set(selectedSteps);
    if (next.has(stepId)) next.delete(stepId);
    else next.add(stepId);
    setStepChoice([...next]);
  };

  const selectAll = () =>
    setStepChoice(PREPROCESSING_STEPS.filter((s) => !isNotApplicable(s.id)).map((s) => s.id));
  const uncheckAll = () => setStepChoice([]);

  const toggleQcStep = (stepId: string, next: boolean) => {
    const s = new Set(qcChoice);
    if (next) s.add(stepId);
    else s.delete(stepId);
    setQcChoice([...s]);
  };

  const patchParams = (stepId: string, patch: Record<string, unknown>) =>
    setStepParams((prev) => ({ ...prev, [stepId]: { ...(prev[stepId] || {}), ...patch } }));

  // ===== Output registration: every output becomes a session file =====
  const registerOutput = (outputPath: string, stepKey: string, derivedFromId: string | null) =>
    ensureServerFile({
      name: basename(outputPath),
      path: basename(outputPath),
      size: 0,
      format: 'nifti',
      serverPath: outputPath,
      origin: 'preprocessed',
      sourceStep: stepIdOf(stepKey),
      derivedFromId: derivedFromId ?? undefined,
    });

  const addToVisualization = async (outputPath: string, stepKey: string) => {
    const id = registerOutput(outputPath, stepKey, runInputFileId);
    const volume = await ensureVolume(id);
    if (!volume) {
      addNotification('error', 'The output could not be opened — is the backend running?');
      return;
    }
    setActiveVolume(volume, id);
    setCurrentPage('visualization');
  };

  // ===== Polling — keyed by the persisted task id, so it survives leaving the page =====
  const feedRef = useRef({ feedOutput, batchMode, runInputFileId, runStartedAt });
  feedRef.current = { feedOutput, batchMode, runInputFileId, runStartedAt };

  useEffect(() => {
    if (!runningTaskId) return;
    let stopped = false;
    let busy = false;
    let failures = 0;

    const tick = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const status = await api.getPreprocessingStatus(runningTaskId);
        failures = 0;
        const steps = status.steps || [];
        if (steps.length > 0) {
          const overall = steps.reduce((a, s) => a + (Number(s.progress) || 0), 0) / steps.length;
          const started = feedRef.current.runStartedAt;
          const elapsedSec = started ? (Date.now() - started) / 1000 : 0;
          const etaSec = overall > 0.02 && overall < 1 ? (elapsedSec * (1 - overall)) / overall : null;
          setProgressInfo({ overall, elapsedSec, etaSec });

          setPreprocessingResults(
            steps.map((s) => ({
              step: s.step as PreprocessingStep,
              status: s.status as PreprocessingResult['status'],
              progress: s.progress,
              message: s.message,
              outputPath: s.output_path,
              metrics: s.metrics,
              hasPreview: Boolean(s.has_preview),
              skipReason: s.skip_reason,
              sidecars: s.sidecars,
              changed: s.changed ?? null,
              note: s.note,
              limitations: s.limitations,
              reportOnly: Boolean(s.report_only),
              hasQc: Boolean(s.has_qc),
              qcStatus: s.qc_status,
            })),
          );

          // Every new output is part of the session from now on.
          for (const s of steps) {
            if (s.status === 'completed' && s.output_path) {
              registerOutput(
                s.output_path,
                s.step,
                feedRef.current.batchMode ? null : feedRef.current.runInputFileId,
              );
            }
          }
        }

        if (status.status === 'completed' || status.status === 'failed' || status.status === 'cancelled') {
          stopped = true;
          setRunningTaskId(null);
          setProgressInfo(null);
          if (status.status === 'completed') addNotification('success', 'Preprocessing completed!');
          else if (status.status === 'cancelled') addNotification('info', 'Preprocessing cancelled — later steps were not run.');
          else addNotification('error', 'Preprocessing had errors. Check step details.');

          const { feedOutput: feed, batchMode: batch, runInputFileId: from } = feedRef.current;
          if (feed && !batch) {
            const last = [...steps].reverse().find((s) => s.status === 'completed' && s.output_path);
            if (last?.output_path) {
              const id = registerOutput(last.output_path, last.step, from);
              setSelectedFileId(id);
              addNotification('info', `Next input: ${basename(last.output_path)}`);
            }
          }
        }
      } catch {
        failures += 1;
        if (failures >= 3) {
          stopped = true;
          setRunningTaskId(null);
          setProgressInfo(null);
          addNotification('error', 'Lost track of the run — the backend is unreachable or was restarted.');
        }
      } finally {
        busy = false;
      }
    };

    void tick();
    const id = setInterval(tick, 1000);
    return () => {
      stopped = true;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningTaskId]);

  // Pull each finished quality check once (also after coming back to the page).
  useEffect(() => {
    if (!currentTaskId) return;
    for (const r of preprocessingResults) {
      const key = String(r.step);
      const fetchKey = `${currentTaskId}:${key}`;
      const done = r.qcStatus === 'ok' || r.qcStatus === 'failed';
      if (!done || qcByStep[key] || qcFetchedRef.current.has(fetchKey)) continue;
      qcFetchedRef.current.add(fetchKey);
      api
        .getPreprocessingQc(currentTaskId, key)
        .then((qc) => { if (qc) setQcByStep((prev) => ({ ...prev, [key]: qc })); })
        .catch(() => {/* task gone after a backend restart — nothing to show */});
    }
  }, [currentTaskId, preprocessingResults, qcByStep]);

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

  const confirmCancel = async () => {
    setShowCancelConfirm(false);
    if (!runningTaskId) return;
    try {
      await api.cancelPreprocessing(runningTaskId);
      addNotification('info', 'Stopping after the step that is running now…');
    } catch {
      // Backend unreachable: nothing more will report progress anyway.
      setRunningTaskId(null);
      setProgressInfo(null);
      addNotification('warning', 'Could not reach the backend; stopped tracking the run.');
    }
  };

  const openOutputFolder = async () => {
    const outputPath = preprocessingResults.find((r) => r.outputPath)?.outputPath;
    if (!outputPath) {
      addNotification('info', 'No output files yet. Run preprocessing first.');
      return;
    }
    const dir = outputPath.substring(0, outputPath.lastIndexOf('/'));
    try {
      const res = await fetch('http://localhost:8645/open-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: dir }),
      });
      const data = res.ok ? await res.json() : null;
      if (data?.opened) {
        addNotification('success', `Opened folder: ${data.path}`);
      } else {
        await navigator.clipboard.writeText(dir);
        addNotification('info', `Could not open folder. Path copied to clipboard: ${dir}`);
      }
    } catch {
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

  const runPreprocessing = async () => {
    if (!dataset) {
      addNotification('warning', 'Please load files first.');
      return;
    }
    try {
      await api.checkHealth();
    } catch {
      addNotification('error', 'Python backend is not running. Start Niarb with ./niarb');
      return;
    }

    const steps = PREPROCESSING_STEPS.filter((s) => selectedSteps.has(s.id) && !isNotApplicable(s.id)).map((s) => s.id);
    if (steps.length === 0) {
      addNotification('warning', 'Select at least one step.');
      return;
    }
    const filesToProcess = batchMode ? batchFiles : files.filter((f) => f.id === effectiveFileId);
    if (filesToProcess.length === 0) {
      addNotification('warning', 'No input file selected.');
      return;
    }

    setPreprocessingResults(
      filesToProcess.flatMap((f) =>
        steps.map((step) => ({
          step: (filesToProcess.length === 1 ? step : `${step} [${f.name}]`) as PreprocessingStep,
          status: 'pending' as const,
          progress: 0,
          message: 'Waiting...',
        })),
      ),
    );

    const parameters: Record<string, Record<string, unknown>> = {};
    steps.forEach((step) => {
      parameters[step] = stepParams[step] || {};
    });

    try {
      const serverPaths: string[] = [];
      for (const f of filesToProcess) {
        if (f.serverPath) {
          serverPaths.push(f.serverPath);
        } else {
          const cachedFile = getCachedFile(f.id);
          if (!cachedFile) throw new Error(`File "${f.name}" is not available. Re-load it on the Setup page.`);
          addNotification('info', `Uploading ${f.name}...`);
          const uploadResult = await api.uploadFile(cachedFile);
          serverPaths.push(uploadResult.path);
          updateFile(f.id, { serverPath: uploadResult.path });
        }
      }

      const trimmedOut = outputDir.trim();
      const requestedQc = steps.filter((s) => qcSteps.has(s) && qcMeta[s]?.has_qc);
      const config = batchMode
        ? { file_paths: serverPaths, steps, parameters, output_dir: trimmedOut || undefined, qc_steps: requestedQc }
        : { file_path: serverPaths[0], steps, parameters, output_dir: trimmedOut || undefined, qc_steps: requestedQc };

      const { task_id } = await api.runPreprocessing(config);
      setPreviewByStep({});
      setQcByStep({});
      setRunInputFileId(batchMode ? null : effectiveFileId);
      setRunStartedAt(Date.now());
      setProgressInfo({ overall: 0, elapsedSec: 0, etaSec: null });
      setCurrentTaskId(task_id);
      setRunningTaskId(task_id);
    } catch (err) {
      addNotification('error', `Failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  };

  const resultFor = (stepId: string): PreprocessingResult | undefined =>
    preprocessingResults.find((r) => r.step === stepId);

  const completedCount = preprocessingResults.filter((r) => r.status === 'completed').length;
  const failedCount = preprocessingResults.filter((r) => r.status === 'failed').length;
  const skippedCount = preprocessingResults.filter((r) => r.status === 'skipped').length;
  const totalCount = preprocessingResults.length;
  const doneCount = completedCount + failedCount + skippedCount;
  const runningProgress = preprocessingResults
    .filter((r) => r.status === 'running')
    .reduce((sum, r) => sum + (r.progress || 0), 0);
  const overallProgress = totalCount > 0 ? (doneCount + runningProgress) / totalCount : 0;
  const runnableSelected = PREPROCESSING_STEPS.filter((s) => selectedSteps.has(s.id) && !isNotApplicable(s.id));

  const groupTitle = (status?: StepInfo['status']) =>
    status === 'recommended'
      ? `Recommended for ${detectedModality ? detectedModality.replace('_', ' ') : 'this data'}`
      : status === 'not_applicable'
        ? 'Not available for this data'
        : 'Also available';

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
            Visualization <ArrowRight size={16} />
          </button>
        </div>
      }
    >
      <div className="max-w-4xl mx-auto space-y-4">
        {!backendStatus.connected && (
          <div className="bg-signal-neg-soft border border-signal-neg rounded-xl p-4 flex items-start gap-3">
            <div className="w-2 h-2 rounded-full bg-signal-neg mt-1.5 flex-shrink-0 animate-pulse" />
            <div className="flex-1">
              <p className="text-sm font-medium text-signal-neg">Python backend is not running</p>
              <p className="text-xs text-signal-neg mt-1">Preprocessing requires the backend. Start Niarb with <code>./niarb</code>.</p>
            </div>
          </div>
        )}

        <InfoCard
          title="Preprocessing"
          description="Pick an input, tick the steps, run. Steps in one run are chained (each step's output feeds the next), and every output is saved as a new file — your original is never touched."
        />

        <InputPanel
          files={files}
          batchFiles={batchFiles}
          batchMode={batchMode}
          effectiveFileId={effectiveFileId}
          disabled={isRunning}
          onSelectFile={(id) => {
            setBatchMode(false);
            setSelectedFileId(id);
          }}
          onBatch={() => setBatchMode(true)}
          outputDir={outputDir}
          onOutputDir={setOutputDir}
          onPickFolder={async () => {
            const picked = await api.pickFolder();
            if (picked) setOutputDir(picked);
            else addNotification('info', 'No folder chosen. You can also type the path manually.');
          }}
          feedOutput={feedOutput}
          onFeedOutput={setFeedOutput}
        />

        {/* Overall progress */}
        {preprocessingResults.length > 0 && (
          <div className="bg-surface-2 rounded-xl border border-line p-4 space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-ink">
                {doneCount === totalCount && failedCount === 0
                  ? skippedCount > 0 ? `Done — ${skippedCount} step(s) skipped` : 'All steps completed!'
                  : doneCount === totalCount
                    ? `Done with ${failedCount} error(s)`
                    : `Processing step ${Math.min(doneCount + 1, totalCount)} of ${totalCount}...`}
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

        {/* Step list header */}
        <div className="flex items-center gap-2 flex-wrap">
          {detectedModality ? (
            <span className="flex items-center gap-1.5 text-xs text-accent">
              <Info size={13} />
              Detected: <strong>{detectedModality.replace('_', ' ')}</strong>
              {applicabilityLoading && <Loader2 size={12} className="animate-spin" />}
            </span>
          ) : (
            <span className="text-xs text-ink-muted">Steps</span>
          )}
          <span className="text-xs text-ink-muted">· {runnableSelected.length} selected</span>
          <div className="ml-auto flex gap-1.5">
            <button
              onClick={selectAll}
              disabled={isRunning}
              className="flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-line bg-surface-2 text-ink hover:bg-surface-3 disabled:opacity-40"
              title="Tick every step that can run on this data"
            >
              <CheckSquare size={13} /> Select all
            </button>
            <button
              onClick={uncheckAll}
              disabled={isRunning}
              className="flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-line bg-surface-2 text-ink hover:bg-surface-3 disabled:opacity-40"
            >
              <XSquare size={13} /> Uncheck all
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {orderedSteps.map((step, i) => {
            const info = applicableSteps[step.id];
            const prevInfo = i > 0 ? applicableSteps[orderedSteps[i - 1].id] : undefined;
            const showHeader =
              Object.keys(applicableSteps).length > 0 &&
              (i === 0 || (prevInfo?.status === 'recommended') !== (info?.status === 'recommended') ||
                (prevInfo?.status === 'not_applicable') !== (info?.status === 'not_applicable'));
            const result = resultFor(step.id);
            return (
              <div key={step.id} className="space-y-2">
                {showHeader && (
                  <h4 className="pt-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                    {groupTitle(info?.status)}
                  </h4>
                )}
                <StepCard
                  step={step}
                  info={info}
                  selected={selectedSteps.has(step.id)}
                  onToggle={() => toggleStep(step.id)}
                  result={result}
                  isRunning={isRunning}
                  expanded={expandedStep === step.id}
                  onExpand={() => setExpandedStep(expandedStep === step.id ? null : step.id)}
                  params={stepParams[step.id] || {}}
                  onParams={(patch) => patchParams(step.id, patch)}
                  qcMeta={qcMeta[step.id]}
                  qcChecked={qcSteps.has(step.id)}
                  onQcChange={(next) => toggleQcStep(step.id, next)}
                  qcResult={result ? qcByStep[String(result.step)] : undefined}
                  onZoom={setQcZoom}
                  onPreview={currentTaskId ? () => void openPreviewModal(step.id, step.name) : undefined}
                  onAddToVisualization={(path) => void addToVisualization(path, step.id)}
                  inputPath={batchMode ? batchFiles[0]?.serverPath ?? null : inputFile?.serverPath ?? null}
                />
              </div>
            );
          })}
        </div>

        {/* What happened, in order — once a run is finished */}
        {totalCount > 0 && doneCount === totalCount && completedCount > 0 && (
          <div className="bg-surface-2 rounded-xl border border-signal-pos p-5 space-y-3">
            <h3 className="text-sm font-semibold text-signal-pos">What we did to your data</h3>
            <div className="space-y-2">
              {PREPROCESSING_STEPS.filter((s) => resultFor(s.id)?.status === 'completed').map((step, idx) => (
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
              Every output was added to this session — pick it as the next input above, or open it with “Add to visualisation”.
            </p>
          </div>
        )}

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

        {!isRunning && runnableSelected.length > 0 && (
          <div className="bg-surface-2 border border-line rounded-xl p-3 space-y-1.5">
            <p className="text-xs font-medium text-ink flex items-center gap-1.5">
              <Clock size={13} className="text-accent" /> How long this will take
            </p>
            {runnableSelected.filter((s) => s.timeNote).map((s) => (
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

        <div className="flex gap-2">
          {isRunning ? (
            <button
              onClick={() => setShowCancelConfirm(true)}
              className="flex-1 flex items-center justify-center gap-2 px-6 py-4 bg-signal-neg text-white rounded-xl hover:bg-signal-neg transition-colors text-lg font-medium"
            >
              <Square size={22} /> Cancel Preprocessing
            </button>
          ) : (
            <button
              onClick={runPreprocessing}
              disabled={runnableSelected.length === 0 || (!batchMode && !inputFile)}
              className="flex-1 flex items-center justify-center gap-2 px-6 py-4 bg-accent text-white rounded-xl hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-lg font-medium"
            >
              <Play size={22} /> Run {runnableSelected.length} step{runnableSelected.length === 1 ? '' : 's'} on{' '}
              {batchMode ? `${batchFiles.length} files` : inputFile ? basename(inputFile.name) : '—'}
            </button>
          )}
        </div>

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
                <button onClick={clearCache} className="px-3 py-1 bg-signal-neg text-white text-xs rounded-lg hover:bg-signal-neg">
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

        <ConfirmDialog
          open={showCancelConfirm}
          title="Cancel preprocessing?"
          message={
            <>
              The step that is running now will finish (it cannot be stopped halfway without
              leaving a broken file), and <strong>no later step will run</strong>. Outputs that are
              already written are kept.
            </>
          }
          confirmLabel="Yes, cancel the run"
          cancelLabel="Keep running"
          danger
          onConfirm={() => void confirmCancel()}
          onCancel={() => setShowCancelConfirm(false)}
        />

        {qcZoom && <QcPlotModal plot={qcZoom} onClose={() => setQcZoom(null)} />}

        {previewModal && (
          <BeforeAfterModal
            stepLabel={previewModal.stepLabel}
            loading={previewLoading}
            payload={previewByStep[previewModal.stepId]}
            onClose={() => setPreviewModal(null)}
          />
        )}
      </div>
    </PageLayout>
  );
}
