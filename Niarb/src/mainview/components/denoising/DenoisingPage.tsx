/**
 * Phase 2 — the Denoising tab (docs/repolish/SPEC-DENOISING.md).
 *
 * Exactly three things, in the order a student reasons about them:
 *   1. band-pass filtering (with the TR the filter needs, and the guards that
 *      stop it being meaningless);
 *   2. finding the volumes an artefact ruined;
 *   3. deciding what to do with them — and then SHOWING WHY each one went.
 *
 * Confound regression is preserved as an option, greyed out with its reason
 * when the sidecars it needs are not on disk.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ENGINE_DOWN_MESSAGE } from '../../services/engine';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  FileText,
  FolderOpen,
  Info,
  Loader2,
  Play,
  Radio,
  SlidersHorizontal,
  Waves,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { InfoCard, Tooltip } from '../common/Tooltip';
import { ParamTable } from '../common/ParamTable';
import { QcPanel, QcPlotModal } from '../preprocessing/QcPanel';
import { useAppStore } from '../../stores/appStore';
import { api, DenoisingRequestError } from '../../services/api';
import type {
  DenoisingApplicable,
  DenoisingQcResult,
  DenoisingRunConfig,
  DenoisingStatus,
  OutlierPolicy,
} from '../../types';
import { OutlierExplanations } from './OutlierExplanations';
import {
  MEASURE_COPY,
  PANEL_NOTES,
  POLICY_COPY,
  confoundAvailability,
  defaultConfig,
  describeRequest,
} from './denoisingCopy';
import { usePersistentState } from '../../stores/uiStateStore';
import { t, tb } from '../../i18n';

const POLICIES: OutlierPolicy[] = ['flag', 'censor', 'spike_regress'];

/** A labelled numeric field with an explanation and an optional unit. */
function NumberField({
  label,
  value,
  onChange,
  tooltip,
  unit,
  step = 0.01,
  min,
  max,
  disabled,
  invalid,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  tooltip: string;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  invalid?: boolean;
}) {
  return (
    <label className="flex items-center gap-2">
      <span className="text-xs text-ink-muted w-40 flex items-center gap-1">
        {label}
        <Tooltip content={tooltip} />
      </span>
      <input
        type="number"
        value={Number.isFinite(value) ? value : ''}
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`w-24 px-2 py-1 text-xs bg-surface-2 border rounded text-ink font-mono focus:outline-none focus:border-accent disabled:opacity-50 ${
          invalid ? 'border-signal-neg' : 'border-line'
        }`}
      />
      {unit && <span className="text-[11px] text-ink-muted">{unit}</span>}
    </label>
  );
}

/** A checkbox whose disabled state always carries the reason it is disabled. */
function ReasonedCheckbox({
  checked,
  onChange,
  label,
  description,
  disabled,
  reason,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  reason?: string;
}) {
  return (
    <label
      className={`flex items-start gap-2 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
      title={disabled ? reason : undefined}
    >
      <input
        type="checkbox"
        checked={checked && !disabled}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="w-4 h-4 mt-0.5 text-accent rounded"
      />
      <span className="flex-1 min-w-0">
        <span className="block text-xs font-medium text-ink">{label}</span>
        {description && (
          <span className="block text-[11px] text-ink-muted leading-relaxed mt-0.5">
            {description}
          </span>
        )}
        {disabled && reason && (
          <span className="block text-[11px] text-signal-warn italic mt-0.5">{reason}</span>
        )}
      </span>
    </label>
  );
}

function Section({
  icon: Icon,
  title,
  subtitle,
  enabled,
  onToggle,
  children,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  enabled?: boolean;
  onToggle?: (v: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <section
      className={`bg-surface-2 rounded-xl border p-4 space-y-3 transition-colors ${
        enabled === false ? 'border-line opacity-70' : 'border-line'
      }`}
    >
      <header className="flex items-start gap-3">
        {onToggle && (
          <input
            type="checkbox"
            checked={Boolean(enabled)}
            onChange={(e) => onToggle(e.target.checked)}
            className="w-4 h-4 mt-1 text-accent rounded"
          />
        )}
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
            <Icon size={15} className="text-accent" />
            {title}
          </h3>
          <p className="text-xs text-ink-muted leading-relaxed mt-0.5">{subtitle}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

export function DenoisingPage() {
  const {
    dataset,
    activeFileId,
    preprocessingResults,
    setCurrentPage,
    addNotification,
    backendStatus,
  } = useAppStore();

  const files = dataset?.files || [];
  const [selectedPath, setSelectedPath] = usePersistentState<string>('denoise.selectedPath', '');
  const [outputDir, setOutputDir] = usePersistentState('denoise.outputDir', '');
  const [config, setConfig] = usePersistentState<DenoisingRunConfig>('denoise.config', () => defaultConfig(''));
  const [probe, setProbe] = useState<DenoisingApplicable | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [manualTr, setManualTr] = usePersistentState<string>('denoise.manualTr', '');
  const [isRunning, setIsRunning] = useState(false);
  const [status, setStatus] = useState<DenoisingStatus | null>(null);
  const [qc, setQc] = useState<DenoisingQcResult | null>(null);
  const [qcZoom, setQcZoom] = useState<{ url: string; title: string; caption: string } | null>(null);
  const [requestError, setRequestError] = useState<{ code: string; message: string } | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const trInputRef = useRef<HTMLInputElement | null>(null);

  // Everything openable here: the uploaded files plus every 4D file a
  // preprocessing run wrote. Denoising comes AFTER preprocessing, so the
  // preprocessed outputs are what the user usually wants.
  const sources = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ path: string; label: string; origin: string }> = [];
    for (const f of files) {
      if (!f.serverPath || seen.has(f.serverPath)) continue;
      seen.add(f.serverPath);
      out.push({ path: f.serverPath, label: f.name, origin: 'uploaded' });
    }
    for (const r of preprocessingResults) {
      if (!r.outputPath || seen.has(r.outputPath)) continue;
      seen.add(r.outputPath);
      out.push({
        path: r.outputPath,
        label: r.outputPath.split('/').pop() || r.outputPath,
        origin: `after ${String(r.step).replace(/_/g, ' ')}`,
      });
    }
    return out;
  }, [files, preprocessingResults]);

  // Preselect the newest preprocessing output, else the active upload.
  useEffect(() => {
    if (selectedPath || sources.length === 0) return;
    const preprocessed = sources.filter((s) => s.origin !== 'uploaded');
    const active = files.find((f) => f.id === activeFileId)?.serverPath;
    setSelectedPath(
      preprocessed.length ? preprocessed[preprocessed.length - 1].path : active || sources[0].path,
    );
  }, [sources, selectedPath, activeFileId, files]);

  // Probe the chosen file: TR, run length, Nyquist, which confounds are possible.
  useEffect(() => {
    if (!selectedPath || !backendStatus.connected) {
      setProbe(null);
      return;
    }
    let cancelled = false;
    setProbeError(null);
    api
      .getDenoisingApplicable(selectedPath)
      .then((info) => {
        if (cancelled) return;
        setProbe(info);
        // Coming back to the same file (tab switch, reload) keeps every choice
        // the user made; only a different file starts from its own defaults.
        setConfig((prev) => {
          if (prev.file_path === selectedPath) return prev;
          setManualTr(info.tr_s ? String(info.tr_s) : '');
          return {
          ...defaultConfig(selectedPath),
          bandpass: { ...prev.bandpass, enabled: info.can_bandpass },
          outliers: {
            ...prev.outliers,
            policy: info.default_policy,
            fd_thresh_mm: info.fd_available ? 0.5 : null,
          },
          };
        });
      })
      .catch(() => {
        if (!cancelled) setProbeError(t('This file could not be inspected for denoising.'));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPath, backendStatus.connected]);

  useEffect(() => () => {
    if (pollRef.current) clearInterval(pollRef.current);
  }, []);

  const setBandpass = (patch: Partial<DenoisingRunConfig['bandpass']>) =>
    setConfig((c) => ({ ...c, bandpass: { ...c.bandpass, ...patch } }));
  const setOutliers = (patch: Partial<DenoisingRunConfig['outliers']>) =>
    setConfig((c) => ({ ...c, outliers: { ...c.outliers, ...patch } }));
  const setConfounds = (patch: Partial<DenoisingRunConfig['confounds']>) =>
    setConfig((c) => ({ ...c, confounds: { ...c.confounds, ...patch } }));

  const availability = confoundAvailability(probe?.available_confounds || []);
  const nyquist = probe?.nyquist_hz ?? null;
  const aboveNyquist = nyquist !== null && config.bandpass.enabled && config.bandpass.high_hz >= nyquist;
  const badBand = config.bandpass.enabled && config.bandpass.low_hz >= config.bandpass.high_hz;
  const needsTr = Boolean(probe && probe.tr_s === null);

  const runDenoising = async () => {
    if (!selectedPath) {
      addNotification('warning', t('Choose a file first.'));
      return;
    }
    setRequestError(null);
    setStatus(null);
    setQc(null);
    setIsRunning(true);

    // Only send a TR when the user genuinely supplied one. Echoing back the
    // value the header already carries would record tr_source="user" for a
    // number nobody typed — a small lie the notebook would then repeat.
    const typed = manualTr.trim() ? Number(manualTr) : null;
    const userSuppliedTr = typed !== null && typed !== probe?.tr_s ? typed : null;
    const payload: DenoisingRunConfig = {
      ...config,
      file_path: selectedPath,
      output_dir: outputDir.trim() || undefined,
      tr_s: userSuppliedTr,
    };

    try {
      const { task_id } = await api.runDenoising(payload);
      const poll = setInterval(async () => {
        try {
          const s = await api.getDenoisingStatus(task_id);
          setStatus(s);
          if (s.status === 'completed' || s.status === 'failed') {
            clearInterval(poll);
            pollRef.current = null;
            setIsRunning(false);
            if (s.status === 'completed') {
              addNotification(
                s.run_status === 'partial' ? 'warning' : 'success',
                s.run_status === 'partial'
                  ? t('Denoising finished, but Niarb refused to scrub this run — read the note.')
                  : t('Denoising complete.'),
              );
              if (s.has_qc) {
                api
                  .getDenoisingQc(task_id)
                  .then((result) => setQc(result))
                  .catch(() => addNotification('info', t('The quality check could not be loaded.')));
              }
            } else {
              addNotification('error', tb(s.message) || t('Denoising failed.'));
            }
          }
        } catch {
          clearInterval(poll);
          pollRef.current = null;
          setIsRunning(false);
          addNotification('error', t('Lost connection to the analysis engine.'));
        }
      }, 800);
      pollRef.current = poll;
    } catch (err) {
      setIsRunning(false);
      if (err instanceof DenoisingRequestError) {
        setRequestError({ code: err.code, message: err.message });
        if (err.code === 'tr_required') trInputRef.current?.focus();
      } else {
        addNotification('error', err instanceof Error ? err.message : t('Failed to start denoising.'));
      }
    }
  };

  const metrics = (status?.metrics || {}) as Record<string, unknown>;
  const metricRows = Object.fromEntries(
    Object.entries(metrics)
      .filter(([k, v]) => k !== 'tsnr_note' && k !== 'confound_columns' && v !== null && v !== undefined)
      .map(([k, v]) => [k, Array.isArray(v) ? v.join(' – ') : String(v)]),
  );

  return (
    <PageLayout
      title={t('Denoising')}
      subtitle={t('Filter the frequencies you want, find the volumes an artefact ruined, decide what to do with them')}
      actions={
        <div className="flex gap-3">
          <button
            onClick={() => setCurrentPage('preprocessing')}
            className="flex items-center gap-2 px-4 py-2 text-ink-muted bg-surface-2 border border-line rounded-lg hover:bg-surface-3"
          >
            <ArrowLeft size={16} /> {t('Preprocessing')}
          </button>
          <button
            onClick={() => setCurrentPage('visualization')}
            className="flex items-center gap-2 px-4 py-2 bg-accent text-on-accent rounded-lg hover:opacity-90"
          >
            {t('Open in the viewer')}{' '}<ArrowRight size={16} />
          </button>
        </div>
      }
    >
      <div className="max-w-4xl mx-auto space-y-4">
        {!backendStatus.connected && (
          <div className="bg-signal-neg-soft border border-signal-neg rounded-xl p-4">
            <p className="text-sm text-ink">{t(ENGINE_DOWN_MESSAGE)}</p>
          </div>
        )}

        <InfoCard
          title={t('What denoising does here')}
          description={t('Three things, and nothing else: it keeps only the frequency band resting-state connectivity uses, it finds the volumes that head motion or a scanner spike ruined, and it tells you — volume by volume — exactly why each one was thrown out.')}
        />

        {/* ---- file + output folder */}
        <div className="bg-surface-2 rounded-xl border border-line p-4 space-y-3">
          <label className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium text-ink whitespace-nowrap">{t('File:')}</span>
            {sources.length > 0 ? (
              <select
                value={selectedPath}
                onChange={(e) => setSelectedPath(e.target.value)}
                disabled={isRunning}
                className="flex-1 min-w-0 px-3 py-2 text-sm bg-surface border border-line rounded-lg text-ink focus:ring-2 focus:ring-accent"
              >
                {sources.map((s) => (
                  <option key={s.path} value={s.path}>
                    {s.label} — {s.origin}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-sm text-ink-muted">
                {t('Nothing loaded yet. Open a 4D run in Setup, or preprocess one first.')}
              </span>
            )}
          </label>

          <div className="flex gap-2">
            <input
              type="text"
              value={outputDir}
              onChange={(e) => setOutputDir(e.target.value)}
              placeholder={t('Output folder (optional — leave empty for the default managed folder)')}
              spellCheck={false}
              disabled={isRunning}
              className="flex-1 px-3 py-2 bg-surface border border-line rounded-lg text-sm text-ink font-mono placeholder:text-ink-muted focus:outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={async () => {
                const picked = await api.pickFolder();
                if (picked) setOutputDir(picked);
              }}
              disabled={isRunning}
              className="flex items-center gap-1.5 px-3 py-2 bg-surface border border-line text-ink rounded-lg hover:bg-surface-3 text-sm font-medium whitespace-nowrap"
            >
              <FolderOpen size={15} /> {t('Choose…')}
            </button>
          </div>
          <p className="text-[11px] text-ink-muted">
            {t('Your input file is never modified. The result is written as a new')}
            <code className="mx-1 text-ink">_nr.nii.gz</code>{t(' file next to the outlier report.')}
          </p>
        </div>

        {probeError && (
          <div className="bg-signal-warn-soft border border-signal-warn rounded-xl p-3 text-xs text-signal-warn">
            {probeError}
          </div>
        )}

        {/* ---- what this file is */}
        {probe && (
          <div className="bg-accent-soft border border-accent rounded-xl px-4 py-2.5 text-xs text-accent flex items-start gap-2">
            <Info size={14} className="flex-shrink-0 mt-0.5" />
            <span>
              {probe.tr_s ? (
                t('{n} volumes at TR {tr} s (from the {source}), so the run is {dur} s long and the fastest frequency it can represent is {nyq} Hz.', {
                  n: probe.n_timepoints, tr: probe.tr_s, source: t(probe.tr_source ?? ''), dur: probe.run_duration_s, nyq: probe.nyquist_hz,
                })
              ) : (
                t('{n} volumes — but the header carries no usable TR, so you must type one before filtering.', { n: probe.n_timepoints })
              )}
              {!probe.fd_available && (
                <>
                  {' '}{t('No motion file was found next to it, so framewise displacement is not part of the outlier check.')}
                </>
              )}
            </span>
          </div>
        )}

        {probe && !probe.can_bandpass && probe.bandpass_reason && (
          <div className="bg-signal-warn-soft border border-signal-warn rounded-xl p-3 flex items-start gap-2">
            <Ban size={14} className="text-signal-warn flex-shrink-0 mt-0.5" />
            <p className="text-xs text-signal-warn leading-relaxed">{tb(probe.bandpass_reason)}</p>
          </div>
        )}

        {/* ---- 1. band-pass */}
        <Section
          icon={Waves}
          title={t('Band-pass filter')}
          subtitle={PANEL_NOTES.bandpass}
          enabled={config.bandpass.enabled}
          onToggle={(v) => setBandpass({ enabled: v })}
        >
          <div className="space-y-2 pl-7">
            <NumberField
              label={t('High-pass (slow edge)')}
              value={config.bandpass.low_hz}
              onChange={(v) => setBandpass({ low_hz: v })}
              unit="Hz"
              step={0.001}
              min={0}
              disabled={!config.bandpass.enabled || isRunning}
              invalid={badBand}
              tooltip={t('Everything slower than this is scanner drift and is removed. 0.01 Hz is the standard resting-state choice.')}
            />
            <NumberField
              label={t('Low-pass (fast edge)')}
              value={config.bandpass.high_hz}
              onChange={(v) => setBandpass({ high_hz: v })}
              unit="Hz"
              step={0.005}
              min={0}
              disabled={!config.bandpass.enabled || isRunning}
              invalid={aboveNyquist || badBand}
              tooltip={t('Everything faster than this is mostly breathing and heartbeat and is removed. 0.10 Hz is the standard resting-state choice.')}
            />
            <label className="flex items-center gap-2">
              <span className="text-xs text-ink-muted w-40 flex items-center gap-1">
                TR
                <Tooltip content={t('The time between two volumes, in seconds. A band-pass filter is meaningless without it, so Niarb refuses to guess.')} />
              </span>
              <input
                ref={trInputRef}
                type="number"
                value={manualTr}
                step={0.1}
                min={0.2}
                max={10}
                disabled={isRunning}
                onChange={(e) => setManualTr(e.target.value)}
                className={`w-24 px-2 py-1 text-xs bg-surface-2 border rounded text-ink font-mono focus:outline-none focus:border-accent ${
                  needsTr && !manualTr.trim() ? 'border-signal-neg' : 'border-line'
                }`}
              />
              <span className="text-[11px] text-ink-muted">
                s{' '}
                {probe?.tr_source && probe.tr_s
                  ? t('(read from the {tr_source} — override it if your protocol says otherwise)', { tr_source: t(probe.tr_source ?? '') })
                  : t('(type the value from your scanner protocol)')}
              </span>
            </label>
            <ReasonedCheckbox
              checked={config.bandpass.detrend}
              onChange={(v) => setBandpass({ detrend: v })}
              disabled={!config.bandpass.enabled || isRunning}
              label={t('Remove the linear trend first')}
              description={t('Scanners warm up and drift. Detrending before filtering stops that ramp leaking into the band you keep.')}
            />
            {aboveNyquist && (
              <p className="text-xs text-signal-neg flex items-start gap-1.5">
                <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />
                {t('A {hi} Hz low-pass is impossible at TR {tr} s — the fastest frequency this data can represent is {nyq} Hz. Lower the cut-off.', { hi: config.bandpass.high_hz, tr: probe?.tr_s, nyq: nyquist })}
              </p>
            )}
            {badBand && (
              <p className="text-xs text-signal-neg flex items-start gap-1.5">
                <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />
                {t('The high-pass edge must be below the low-pass edge, otherwise the band keeps nothing.')}
              </p>
            )}
            {probe?.lowest_resolvable_hz != null &&
              config.bandpass.enabled &&
              config.bandpass.low_hz < probe.lowest_resolvable_hz && (
                <p className="text-xs text-signal-warn flex items-start gap-1.5">
                  <Info size={13} className="flex-shrink-0 mt-0.5" />
                  {t('This run is {dur} s long, so the lowest frequency it can resolve is {lo} Hz. A high-pass below that removes the mean and little else.', { dur: probe.run_duration_s, lo: probe.lowest_resolvable_hz })}
                </p>
              )}
          </div>
        </Section>

        {/* ---- 2. outliers */}
        <Section
          icon={Activity}
          title={t('Find the ruined volumes')}
          subtitle={PANEL_NOTES.outliers}
          enabled={config.outliers.enabled}
          onToggle={(v) => setOutliers({ enabled: v })}
        >
          <div className="space-y-2 pl-7">
            <ReasonedCheckbox
              checked={config.outliers.fd_thresh_mm !== null}
              onChange={(v) => setOutliers({ fd_thresh_mm: v ? 0.5 : null })}
              disabled={!config.outliers.enabled || isRunning || !probe?.fd_available}
              reason={t('Framewise displacement needs the motion file that Realign & unwarp writes. Run it first.')}
              label={MEASURE_COPY.fd_mm.label}
              description={MEASURE_COPY.fd_mm.what}
            />
            {config.outliers.fd_thresh_mm !== null && probe?.fd_available && (
              <div className="pl-6">
                <NumberField
                  label={t('Threshold')}
                  value={config.outliers.fd_thresh_mm}
                  onChange={(v) => setOutliers({ fd_thresh_mm: v })}
                  unit="mm"
                  step={0.05}
                  min={0}
                  disabled={!config.outliers.enabled || isRunning}
                  tooltip={t('0.5 mm is the Power et al. 2012 proposal and fMRIPrep\'s default; 0.2 mm is the stricter convention used for connectivity.')}
                />
              </div>
            )}

            <ReasonedCheckbox
              checked={config.outliers.std_dvars_thresh !== null}
              onChange={(v) => setOutliers({ std_dvars_thresh: v ? 1.5 : null })}
              disabled={!config.outliers.enabled || isRunning}
              label={MEASURE_COPY.std_dvars.label}
              description={MEASURE_COPY.std_dvars.what}
            />
            {config.outliers.std_dvars_thresh !== null && (
              <div className="pl-6">
                <NumberField
                  label={t('Threshold')}
                  value={config.outliers.std_dvars_thresh}
                  onChange={(v) => setOutliers({ std_dvars_thresh: v })}
                  step={0.1}
                  min={0}
                  disabled={!config.outliers.enabled || isRunning}
                  tooltip={t('1.5 is fMRIPrep\'s default spike threshold (Power et al. 2014).')}
                />
              </div>
            )}

            <ReasonedCheckbox
              checked={config.outliers.gs_z_thresh !== null}
              onChange={(v) => setOutliers({ gs_z_thresh: v ? 3 : null })}
              disabled={!config.outliers.enabled || isRunning}
              label={MEASURE_COPY.gs_z.label}
              description={t('{what} Off by default.', { what: MEASURE_COPY.gs_z.what })}
            />
            {config.outliers.gs_z_thresh !== null && (
              <div className="pl-6">
                <NumberField
                  label={t('Threshold')}
                  value={config.outliers.gs_z_thresh}
                  onChange={(v) => setOutliers({ gs_z_thresh: v })}
                  step={0.5}
                  min={0}
                  disabled={!config.outliers.enabled || isRunning}
                  tooltip={t('3 robust standard deviations is the usual convention.')}
                />
              </div>
            )}

            <ReasonedCheckbox
              checked={config.outliers.contiguous[1] > 0 || config.outliers.contiguous[0] > 0}
              onChange={(v) => setOutliers({ contiguous: v ? [1, 2] : [0, 0] })}
              disabled={!config.outliers.enabled || isRunning}
              label={t('Also drop the neighbouring volumes (Power et al. 2014)')}
              description={t('One volume before and two after each flagged volume. BOLD lags motion by a few seconds, so the damage does not stop at the volume where the head moved.')}
            />
          </div>
        </Section>

        {/* ---- 3. what to do with them */}
        <Section
          icon={SlidersHorizontal}
          title={t('What to do with them')}
          subtitle={t('Three honest options. Each one costs something, and the cost is written next to it.')}
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {POLICIES.map((p) => {
              const copy = POLICY_COPY[p];
              const active = config.outliers.policy === p;
              return (
                <button
                  key={p}
                  type="button"
                  disabled={!config.outliers.enabled || isRunning}
                  onClick={() => setOutliers({ policy: p })}
                  className={`text-left rounded-lg border p-3 space-y-1 transition-colors disabled:opacity-50 ${
                    active
                      ? 'border-accent bg-accent-soft'
                      : 'border-line bg-surface hover:border-accent'
                  }`}
                >
                  <span className={`block text-xs font-semibold ${active ? 'text-accent' : 'text-ink'}`}>
                    {copy.label}
                  </span>
                  <span className="block text-[11px] text-ink-muted leading-relaxed">{copy.what}</span>
                  <span className="block text-[11px] text-ink-muted leading-relaxed">
                    <strong className="text-ink">{t('Use it for:')}</strong> {copy.when}
                  </span>
                  <span className="block text-[11px] text-signal-warn leading-relaxed">
                    <strong>{t('Costs:')}</strong> {copy.cost}
                  </span>
                </button>
              );
            })}
          </div>
          {config.outliers.policy === 'censor' && (
            <p className="text-[11px] text-ink-muted leading-relaxed border-t border-line pt-2">
              {t('Censoring changes the sampling of your time series. Correlations computed afterwards are still valid; spectral measures (ALFF, coherence) are not, because those need evenly spaced data. If more than half the run would be dropped, Niarb refuses and tells you.')}
            </p>
          )}
        </Section>

        {/* ---- 4. confounds (preserved capability) */}
        <Section
          icon={Radio}
          title={t('Confound regression (optional)')}
          subtitle={PANEL_NOTES.confounds}
        >
          <div className="space-y-2 pl-7">
            <NumberField
              label={t('CompCor components')}
              value={config.confounds.compcor_n}
              onChange={(v) => setConfounds({ compcor_n: Math.max(0, Math.round(v)) })}
              step={1}
              min={0}
              max={20}
              disabled={isRunning}
              tooltip={t('Data-driven components from the highest-variance voxels (nilearn\'s high_variance_confounds). 0 switches it off; 5 was Niarb\'s previous default.')}
            />
            <ReasonedCheckbox
              checked={config.confounds.motion}
              onChange={(v) => setConfounds({ motion: v })}
              disabled={isRunning || !availability.motion.enabled}
              reason={availability.motion.reason}
              label={t('The 6 motion parameters')}
              description={t('Three translations and three rotations, straight from the realignment sidecar.')}
            />
            <ReasonedCheckbox
              checked={config.confounds.motion_derivatives}
              onChange={(v) => setConfounds({ motion_derivatives: v })}
              disabled={isRunning || !availability.motion_derivatives.enabled}
              reason={availability.motion_derivatives.reason}
              label={t('Their derivatives')}
              description={t('How fast each parameter was changing — catches the moment of a movement, not just its size.')}
            />
            <ReasonedCheckbox
              checked={config.confounds.wm_csf}
              onChange={(v) => setConfounds({ wm_csf: v })}
              disabled={isRunning || !availability.wm_csf.enabled}
              reason={availability.wm_csf.reason}
              label={t('Mean white-matter and CSF signal')}
              description={t('Signal from tissue that should carry no BOLD response — whatever is in there is noise shared with the grey matter.')}
            />
            <ReasonedCheckbox
              checked={config.confounds.global_signal}
              onChange={(v) => setConfounds({ global_signal: v })}
              disabled={isRunning}
              label={t('Global signal')}
              description={PANEL_NOTES.globalSignal}
            />
          </div>
        </Section>

        {/* ---- the request, in one honest line */}
        <div className="bg-surface-2 border border-line rounded-xl p-3 space-y-1.5">
          <p className="text-xs font-medium text-ink flex items-center gap-1.5">
            <Clock size={13} className="text-accent" /> {t('What will happen when you press Run')}
          </p>
          <p className="text-xs text-ink-muted leading-relaxed">{describeRequest(config)}</p>
          <p className="text-[11px] text-ink-muted">
            {t('All of it happens in ONE pass: detrend, interpolate over the flagged frames, filter the signal and the confounds with the same filter, censor, then regress. That order is the Power et al. (2014) recommendation and it is why Niarb does not hand-roll it.')}
          </p>
        </div>

        {requestError && (
          <div className="bg-signal-neg-soft border border-signal-neg rounded-xl p-3 space-y-1">
            <p className="text-xs font-medium text-signal-neg flex items-center gap-1.5">
              <AlertTriangle size={13} /> {t('Niarb refused to run this ({code})', { code: requestError.code })}
            </p>
            <p className="text-xs text-signal-neg leading-relaxed">{tb(requestError.message)}</p>
          </div>
        )}

        <button
          onClick={runDenoising}
          disabled={isRunning || !selectedPath || aboveNyquist || badBand || !backendStatus.connected}
          className="w-full flex items-center justify-center gap-2 px-6 py-4 bg-accent text-white rounded-xl hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-lg font-medium"
        >
          {isRunning ? <Loader2 size={22} className="animate-spin" /> : <Play size={22} />}
          {isRunning ? t('Denoising…') : t('Run denoising')}
        </button>

        {isRunning && status && (
          <div className="bg-surface-2 border border-line rounded-xl p-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-ink">{tb(status.message)}</span>
              <span className="text-ink-muted font-mono">{Math.round(status.progress * 100)}%</span>
            </div>
            <div className="h-2 bg-surface rounded-full overflow-hidden">
              <div
                className="h-full bg-accent rounded-full transition-all duration-500"
                style={{ width: `${Math.max(2, Math.round(status.progress * 100))}%` }}
              />
            </div>
          </div>
        )}

        {/* ---- results */}
        {status?.status === 'completed' && (
          <div className="space-y-3">
            {status.refusal && (
              <div className="bg-signal-warn-soft border border-signal-warn rounded-xl p-3 flex items-start gap-2">
                <Ban size={14} className="text-signal-warn flex-shrink-0 mt-0.5" />
                <p className="text-xs text-signal-warn leading-relaxed">{tb(status.refusal)}</p>
              </div>
            )}

            <div className="bg-signal-pos-soft border border-signal-pos rounded-xl p-3 space-y-1.5">
              <p className="text-xs text-signal-pos leading-relaxed">{tb(status.note)}</p>
              {status.changed && (
                <p className="text-xs text-signal-pos flex items-center gap-2 border-t border-signal-pos/30 pt-1.5">
                  <CheckCircle2 size={13} className="flex-shrink-0" />
                  {t('Data verifiably changed —')}{' '}<code>{status.changed.metric}</code> ={' '}
                  {typeof status.changed.value === 'number'
                    ? status.changed.value.toFixed(4)
                    : t('n/a')}
                </p>
              )}
            </div>

            {status.output_path && (
              <div className="bg-surface-2 border border-line rounded-xl p-3 text-xs text-ink-muted space-y-1">
                <div className="flex items-center gap-1.5 font-medium text-ink">
                  <FileText size={13} /> {t('Files written')}
                </div>
                <code className="block break-all text-ink">{status.output_path}</code>
                {status.sidecars.map((s) => (
                  <div key={s.path} className="flex items-start gap-2">
                    <span className="text-[11px] uppercase tracking-wide bg-surface-3 px-1.5 py-0.5 rounded flex-shrink-0">
                      {tb(s.kind)}
                    </span>
                    <code className="text-[11px] break-all">{s.path}</code>
                  </div>
                ))}
              </div>
            )}

            {status.warnings.length > 0 && (
              <div className="bg-surface-2 border border-line rounded-xl p-3 text-xs text-ink-muted space-y-1">
                <div className="flex items-center gap-1.5 font-medium text-ink">
                  <Info size={13} /> {t('Worth knowing about this run')}
                </div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {status.warnings.map((w) => (
                    <li key={w}>{tb(w)}</li>
                  ))}
                </ul>
              </div>
            )}

            {qc && <OutlierExplanations outliers={qc.outliers} nVolumes={Number(metrics.n_volumes)} />}

            {Object.keys(metricRows).length > 0 && (
              <ParamTable title={t('What was measured')} params={metricRows} />
            )}

            {typeof metrics.tsnr_note === 'string' && (
              <p className="text-[11px] text-ink-muted leading-relaxed">{tb(metrics.tsnr_note)}</p>
            )}

            {status.limitations.length > 0 && (
              <div className="bg-signal-warn-soft border border-signal-warn rounded-xl p-3 text-xs text-signal-warn">
                <div className="flex items-center gap-1.5 font-medium mb-1">
                  <AlertTriangle size={13} /> {t('What denoising cannot do')}
                </div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {status.limitations.map((l) => (
                    <li key={l}>{tb(l)}</li>
                  ))}
                </ul>
              </div>
            )}

            <QcPanel
              result={qc}
              loading={status.qc_status === 'pending' && !qc}
              onZoom={setQcZoom}
            />
          </div>
        )}

        {status?.status === 'failed' && (
          <div className="bg-signal-neg-soft border border-signal-neg rounded-xl p-3">
            <p className="text-xs text-signal-neg leading-relaxed">{tb(status.message)}</p>
          </div>
        )}

        {qcZoom && <QcPlotModal plot={qcZoom} onClose={() => setQcZoom(null)} />}
      </div>
    </PageLayout>
  );
}
