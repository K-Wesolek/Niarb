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
} from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { InfoCard, Tooltip } from '../common/Tooltip';
import { ParamTable } from '../common/ParamTable';
import { useAppStore } from '../../stores/appStore';
import { useProvenanceStore } from '../../stores/provenanceStore';
import { api } from '../../services/api';
import { getCachedFile } from '../../services/fileCache';
import type { PreprocessingStep, PreprocessingResult } from '../../types';

interface StepConfig {
  id: PreprocessingStep;
  name: string;
  description: string;
  /** WHY you'd want to run this step — shown in the (i) info panel */
  whyExplanation: string;
  /** WHAT happened to the data — shown after step completes */
  whatHappened: string;
  parameters: {
    key: string;
    label: string;
    type: 'number' | 'select' | 'boolean';
    default: number | string | boolean;
    options?: { value: string; label: string }[];
    min?: number;
    max?: number;
    step?: number;
    tooltip: string;
  }[];
}

const PREPROCESSING_STEPS: StepConfig[] = [
  {
    id: 'quality_check',
    name: 'Quality Check',
    description: 'Assess data quality (SNR, motion, artifacts)',
    whyExplanation: 'Why run this? Before doing anything to your data, it\'s really important to check how good it is. If the scan has too much noise or movement, your analysis results won\'t be reliable — no amount of processing can fix a fundamentally bad scan. This step tells you whether the data is worth working with. It\'s optional but highly recommended as the first step. It does NOT change your data at all.',
    whatHappened: 'We inspected your brain scan for quality issues — signal-to-noise ratio, head motion, and image artifacts. Nothing was modified. This gives you a baseline understanding of your data quality before any processing.',
    parameters: [],
  },
  {
    id: 'skull_stripping',
    name: 'Brain Extraction',
    description: 'Remove non-brain tissue (skull, scalp)',
    whyExplanation: 'Why run this? The MRI scanner captures your entire head — skull, skin, eyes, everything. But for brain analysis, all that non-brain tissue is just noise that confuses the algorithms. Removing it is almost always necessary before any further analysis. Think of it like cropping a photo to focus on the subject. If you\'re doing brain-only analysis, this is essential.',
    whatHappened: 'We removed the skull, scalp, and other non-brain tissue from your image — like peeling an egg to get to the brain inside. Now only actual brain tissue remains, which makes all further processing more accurate.',
    parameters: [],
  },
  {
    id: 'spatial_smoothing',
    name: 'Spatial Smoothing',
    description: 'Reduce noise by Gaussian blurring',
    whyExplanation: 'Why run this? Brain images are inherently noisy — each voxel\'s value bounces around randomly. Smoothing averages nearby voxels together, which dramatically reduces this random noise and makes real brain activity patterns stand out. It\'s recommended for group analyses and most fMRI studies. However, if you need maximum spatial precision (like for surgical planning), you might skip this. The FWHM parameter controls how much blurring to apply.',
    whatHappened: 'We gently blurred the image using a Gaussian filter to reduce random noise. This makes real brain patterns more visible — like cleaning the lens of a camera. You lose some tiny spatial details but gain much more reliable signal.',
    parameters: [
      {
        key: 'fwhm',
        label: 'Smoothing (mm)',
        type: 'number',
        default: 6,
        min: 1,
        max: 20,
        step: 1,
        tooltip: 'Full Width at Half Maximum of the Gaussian kernel in mm. 6mm is typical.',
      },
    ],
  },
  {
    id: 'normalization',
    name: 'Normalization to MNI',
    description: 'Align brain to standard MNI152 template space',
    whyExplanation: 'Why run this? Every person\'s brain is a slightly different shape and size. To compare brains across people — or to look up which brain region a spot belongs to — everyone\'s brain needs to be in the same coordinate system. This step warps your brain to match a standard template (MNI152). It\'s essential for group studies, atlas-based region identification, and comparing your results to published research.',
    whatHappened: 'We aligned your brain to the standard MNI152 template — like putting it on a universal map. Now any coordinate in your brain maps to the same anatomical location as in everyone else\'s brain, making comparisons and atlas lookups possible.',
    parameters: [],
  },
  {
    id: 'motion_correction',
    name: 'Motion Correction (4D)',
    description: 'Realign volumes to correct for head movement',
    whyExplanation: 'Why run this? During a brain scan (especially fMRI which takes minutes), people always move their head at least a little. Even 1-2mm of movement can seriously distort your results — a voxel that was in the motor cortex might shift to a completely different region. This step is critical for any fMRI analysis. For structural (3D) scans, it\'s automatically skipped since there\'s only one timepoint.',
    whatHappened: 'We corrected for head movements during the scan by realigning every timepoint to a reference volume. The brain now stays perfectly still throughout the entire scan, ensuring consistent measurements over time.',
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
        tooltip: 'Which volume to use as alignment reference',
      },
    ],
  },
  {
    id: 'temporal_filtering',
    name: 'Temporal Filtering (4D)',
    description: 'Remove slow drifts and high-frequency noise',
    whyExplanation: 'Why run this? The fMRI signal contains a lot of unwanted frequencies — slow drifts from scanner heating, and fast fluctuations from heartbeat and breathing. Brain activity happens at specific frequencies (around 0.01-0.1 Hz), so we filter out everything else. This is important for connectivity analysis and most fMRI studies. For structural (3D) scans, this doesn\'t apply.',
    whatHappened: 'We filtered out unwanted frequencies from the brain signal — removing slow scanner drifts and fast noise from heartbeat/breathing. Only the frequencies where real brain activity happens were kept, like tuning a radio to the right station.',
    parameters: [
      {
        key: 'highpass_cutoff',
        label: 'High-pass (s)',
        type: 'number',
        default: 128,
        min: 10,
        max: 500,
        step: 10,
        tooltip: 'High-pass filter cutoff in seconds. 128s is standard.',
      },
    ],
  },
  {
    id: 'denoising',
    name: 'Denoising (4D)',
    description: 'Remove nuisance signal via confound regression',
    whyExplanation: 'Why run this? Even after motion correction and filtering, the BOLD time series still carries "nuisance" signal — global drifts and dominant noise components that are not neural. Denoising regresses these out (linear detrend + high-variance / CompCor-style confound components), so that any connectivity or correlation you compute reflects real brain signal rather than shared noise. It\'s recommended before functional-connectivity analysis. For structural (3D) scans it\'s automatically skipped.',
    whatHappened: 'We removed nuisance variance from the BOLD time series — detrending and regressing out dominant confound components. The signal is now much "quieter" (its temporal variance drops sharply), so correlations between voxels reflect genuine co-activation instead of shared noise.',
    parameters: [
      {
        key: 'n_confounds',
        label: 'Confound components',
        type: 'number',
        default: 5,
        min: 1,
        max: 20,
        step: 1,
        tooltip: 'How many high-variance (CompCor-style) confound components to regress out. 5 is a sensible default.',
      },
    ],
  },
];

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
  const recordAction = useProvenanceStore((s) => s.recordAction);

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

  // Fetch applicability + recommended pipeline whenever the chosen file changes
  // (batch mode = use the first file as representative for the modality probe).
  const probeFile = batchMode ? files[0] : files.find((f) => f.id === effectiveFileId);
  const probePath = probeFile?.serverPath;
  useEffect(() => {
    let cancelled = false;
    if (!probePath || !backendStatus.connected) {
      setApplicableSteps({});
      setDetectedModality(null);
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
      const config = batchMode
        ? { file_paths: serverPaths, steps, parameters, output_dir: trimmedOut || undefined }
        : { file_path: serverPaths[0], steps, parameters, output_dir: trimmedOut || undefined };

      const { task_id } = await api.runPreprocessing(config);
      setCurrentTaskId(task_id);
      setPreviewByStep({});
      setPerStepStatusFlags({});

      steps.forEach((step) => {
        recordAction({
          kind: 'preprocessing_run',
          title: step.replace(/_/g, ' '),
          step,
          params: (parameters[step] ?? {}) as Record<string, string | number | boolean>,
        });
      });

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
              }))
            );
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
                    <div className="bg-signal-pos-soft border border-signal-pos p-3 rounded-lg">
                      <p className="text-xs text-signal-pos leading-relaxed">{step.whatHappened}</p>
                    </div>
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
                    <div className="mt-2 mb-2 p-3 bg-accent-soft rounded-lg">
                      <p className="text-xs text-accent leading-relaxed">{step.whyExplanation}</p>
                    </div>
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
