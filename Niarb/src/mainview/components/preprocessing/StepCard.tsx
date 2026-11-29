import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  Image as ImageIcon,
  Info,
  Loader2,
  SkipForward,
  XCircle,
} from 'lucide-react';
import { Tooltip } from '../common/Tooltip';
import { ParamTable } from '../common/ParamTable';
import type { PreprocessingResult, QcResult } from '../../types';
import type { StepConfig } from './stepCatalog';
import type { QcMeta } from './QcPanel';
import { StepQcBox } from './StepQcBox';
import { BrainMaskEditor } from './BrainMaskEditor';
import { t, tb } from '../../i18n';

export type StepInfo = {
  id: string;
  label: string;
  status: 'recommended' | 'allowed' | 'not_applicable';
  reason?: string;
  default_params: Record<string, number | string | boolean>;
  why?: string;
};

interface Props {
  step: StepConfig;
  info?: StepInfo;
  selected: boolean;
  onToggle: () => void;
  result?: PreprocessingResult;
  isRunning: boolean;
  expanded: boolean;
  onExpand: () => void;
  params: Record<string, unknown>;
  onParams: (patch: Record<string, unknown>) => void;
  qcMeta?: QcMeta;
  qcChecked: boolean;
  onQcChange: (next: boolean) => void;
  qcResult?: QcResult;
  onZoom: (plot: { url: string; title: string; caption: string }) => void;
  onPreview?: () => void;
  onAddToVisualization?: (outputPath: string) => void;
  /** Server path of the current input — the brain-mask editor previews on it. */
  inputPath: string | null;
}

function statusIcon(status?: PreprocessingResult['status']) {
  switch (status) {
    case 'completed':
      return <CheckCircle2 size={18} className="text-signal-pos" />;
    case 'failed':
      return <XCircle size={18} className="text-signal-neg" />;
    case 'running':
      return <Loader2 size={18} className="text-accent animate-spin" />;
    case 'skipped':
      return <SkipForward size={18} className="text-signal-warn" />;
    default:
      return null;
  }
}

/** One preprocessing step: choose it, tune it, check it, see what it did. */
export function StepCard({
  step,
  info,
  selected,
  onToggle,
  result,
  isRunning,
  expanded,
  onExpand,
  params,
  onParams,
  qcMeta,
  qcChecked,
  onQcChange,
  qcResult,
  onZoom,
  onPreview,
  onAddToVisualization,
  inputPath,
}: Props) {
  const notApplicable = info?.status === 'not_applicable';
  const isRecommended = info?.status === 'recommended';

  return (
    <div
      className={`bg-surface-2 rounded-xl border transition-all ${
        notApplicable ? 'border-line opacity-60' : selected ? 'border-accent shadow-sm' : 'border-line'
      }`}
    >
      <div className="flex items-center gap-3 p-3">
        <label
          className={`flex items-center gap-3 flex-1 ${notApplicable ? 'cursor-not-allowed' : 'cursor-pointer'}`}
        >
          <input
            type="checkbox"
            checked={selected && !notApplicable}
            onChange={onToggle}
            disabled={isRunning || notApplicable}
            className="w-4 h-4 text-accent rounded"
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-medium text-ink text-sm">{step.name}</span>
              {statusIcon(result?.status)}
              {isRecommended && !result && (
                <span className="text-[11px] bg-accent-soft text-accent border border-accent rounded px-1.5 py-0.5 font-medium uppercase tracking-wide">
                  {t('Recommended')}
                </span>
              )}
              {notApplicable && (
                <span
                  className="text-[11px] bg-surface-3 text-ink-muted border border-line rounded px-1.5 py-0.5 inline-flex items-center gap-1"
                  title={info?.reason}
                >
                  <Ban size={10} /> {t('N/A for this data')}
                </span>
              )}
            </div>
            <p className="text-xs text-ink-muted">{step.description}</p>
            {notApplicable && info?.reason && (
              <p className="text-[11px] text-ink-muted italic mt-0.5">{info.reason}</p>
            )}
          </div>
        </label>
        {result?.status === 'completed' && result.hasPreview && onPreview && (
          <button
            onClick={onPreview}
            className="p-1.5 text-ink-muted hover:text-accent hover:bg-accent-soft rounded-lg"
            title={t('Show before/after preview')}
          >
            <ImageIcon size={16} />
          </button>
        )}
        <button
          onClick={onExpand}
          className={`p-1.5 rounded-lg ${expanded ? 'text-accent' : 'text-ink-muted hover:text-ink'}`}
          title={t('Why run this step, and its parameters')}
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
          <p className="text-xs text-ink-muted mt-1">{tb(result.message)}</p>
        </div>
      )}

      {result?.status === 'completed' && (
        <div className="px-3 pb-2 space-y-2">
          <div className="bg-signal-pos-soft border border-signal-pos p-3 rounded-lg space-y-1.5">
            <p className="text-xs text-signal-pos leading-relaxed">{step.whatHappened}</p>
            {result.note && (
              <p className="text-xs text-signal-pos leading-relaxed opacity-90 border-t border-signal-pos/30 pt-1.5">
                {tb(result.note)}
              </p>
            )}
          </div>
          {result.changed && (
            <div className="bg-surface p-2 rounded text-xs text-ink-muted flex items-center gap-2">
              <CheckCircle2 size={13} className="text-signal-pos flex-shrink-0" />
              <span>
                {t('Data verifiably changed —')}{' '}<code className="text-ink">{result.changed.metric}</code> ={' '}
                {typeof result.changed.value === 'number' ? result.changed.value.toFixed(4) : t('n/a')}
              </span>
            </div>
          )}
          {result.reportOnly && (
            <div className="bg-surface p-2 rounded text-xs text-ink-muted">
              {t('Report only — this step measured your data and wrote no new file.')}
            </div>
          )}
          {result.sidecars && result.sidecars.length > 0 && (
            <div className="bg-surface p-2 rounded text-xs text-ink-muted space-y-1">
              <div className="flex items-center gap-1.5 font-medium text-ink">
                <FileText size={13} /> {t('Extra files written')}
              </div>
              {result.sidecars.map((sc) => (
                <div key={sc.path} className="flex items-center gap-2">
                  <span className="text-[11px] uppercase tracking-wide bg-surface-3 px-1.5 py-0.5 rounded">
                    {sc.tissue ? `${tb(sc.kind)} · ${sc.tissue}` : tb(sc.kind)}
                  </span>
                  <code className="text-[11px] break-all text-ink-muted">{sc.path}</code>
                </div>
              ))}
            </div>
          )}
          {result.limitations && result.limitations.length > 0 && (
            <div className="bg-signal-warn-soft border border-signal-warn p-2 rounded text-xs text-signal-warn">
              <div className="flex items-center gap-1.5 font-medium mb-1">
                <AlertTriangle size={13} /> {t('What this step cannot do')}
              </div>
              <ul className="list-disc pl-4 space-y-0.5">
                {result.limitations.map((l) => (
                  <li key={l}>{tb(l)}</li>
                ))}
              </ul>
            </div>
          )}
          {result.metrics && (
            <div className="bg-signal-pos-soft p-2 rounded text-xs text-signal-pos">
              {Object.entries(result.metrics).map(([key, value]) => (
                <span key={key} className="mr-3">
                  <strong>{key}:</strong>{' '}
                  {typeof value === 'number'
                    ? value.toFixed(3)
                    : typeof value === 'object'
                      ? JSON.stringify(value)
                      : String(value)}
                </span>
              ))}
            </div>
          )}
          {result.outputPath && (
            <div className="bg-surface p-2 rounded text-xs text-ink-muted flex items-center gap-2 flex-wrap">
              <strong>{t('Saved to:')}</strong>
              <code className="text-ink bg-surface-3 px-1.5 py-0.5 rounded text-[11px] break-all flex-1 min-w-0">
                {result.outputPath}
              </code>
              {onAddToVisualization && (
                <button
                  onClick={() => onAddToVisualization(result.outputPath!)}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-accent text-on-accent text-xs font-medium hover:opacity-90 whitespace-nowrap"
                  title={t('Open this output in the viewer right away')}
                >
                  <Eye size={13} /> {t('Add to visualisation')}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {result?.status === 'failed' && (
        <div className="px-3 pb-2">
          <div className="bg-signal-neg-soft p-2 rounded text-xs text-signal-neg">{tb(result.message)}</div>
        </div>
      )}

      {result?.status === 'skipped' && (
        <div className="px-3 pb-2">
          <div className="bg-signal-warn-soft border border-signal-warn p-2 rounded text-xs text-signal-warn flex items-start gap-2">
            <SkipForward size={14} className="flex-shrink-0 mt-0.5" />
            <div>
              <strong>{t('Skipped.')}</strong>{' '}
              {tb(result.skipReason) ||
                t('This step does not apply to the current data type — the pipeline continued with the remaining steps.')}
            </div>
          </div>
        </div>
      )}

      {/* The quality check sits under every step, visible without opening anything. */}
      <StepQcBox
        stepId={step.id}
        meta={qcMeta}
        checked={qcChecked}
        disabled={isRunning || notApplicable}
        disabledReason={
          notApplicable ? t('This step cannot run on the current data, so there is nothing to check.') : undefined
        }
        onChange={onQcChange}
        result={qcResult}
        loading={result?.qcStatus === 'pending' && !qcResult}
        onZoom={onZoom}
      />

      {step.id === 'skull_stripping' && selected && !notApplicable && (
        <div className="px-3 pb-3">
          <BrainMaskEditor
            filePath={inputPath}
            params={params}
            onParams={onParams}
            disabled={isRunning}
          />
        </div>
      )}

      {expanded && (
        <div className="px-3 pb-3 border-t border-line">
          <div className="mt-2 mb-2 p-3 bg-accent-soft rounded-lg space-y-2">
            <p className="text-xs text-accent leading-relaxed">{step.whyExplanation}</p>
            {step.timeNote && (
              <p className="text-xs text-accent flex items-center gap-1.5">
                <Clock size={12} /> <strong>{t('How long it takes:')}</strong> {step.timeNote}
              </p>
            )}
          </div>
          {step.limitations && step.limitations.length > 0 && (
            <div className="mb-2 p-3 bg-surface rounded-lg border border-line">
              <p className="text-xs font-medium text-ink mb-1 flex items-center gap-1.5">
                <AlertTriangle size={12} className="text-signal-warn" /> {t('Honest limits of this step')}
              </p>
              <ul className="list-disc pl-4 space-y-0.5 text-xs text-ink-muted">
                {step.limitations.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          )}
          {step.parameters.length > 0 && (
            <div className="space-y-2">
              {step.parameters.map((param) => (
                <div key={param.key} className="flex items-center gap-2">
                  <label className="text-xs text-ink-muted w-32 flex items-center gap-1">
                    {param.label}
                    <Tooltip content={param.tooltip} />
                  </label>
                  {param.type === 'select' && (
                    <select
                      value={String(params[param.key] ?? param.default)}
                      onChange={(e) => onParams({ [param.key]: e.target.value })}
                      disabled={isRunning}
                      className="flex-1 px-2 py-1 text-xs border border-line rounded bg-surface text-ink"
                    >
                      {param.options?.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  )}
                  {param.type === 'number' && (
                    <input
                      type="number"
                      value={Number(params[param.key] ?? param.default)}
                      min={param.min}
                      max={param.max}
                      step={param.step}
                      onChange={(e) => onParams({ [param.key]: Number(e.target.value) })}
                      disabled={isRunning}
                      className="w-20 px-2 py-1 text-xs border border-line rounded bg-surface text-ink"
                    />
                  )}
                  {param.type === 'text' && (
                    <input
                      type="text"
                      spellCheck={false}
                      value={String(params[param.key] ?? param.default)}
                      onChange={(e) => onParams({ [param.key]: e.target.value })}
                      disabled={isRunning}
                      className="flex-1 px-2 py-1 text-xs border border-line rounded font-mono bg-surface text-ink"
                    />
                  )}
                  {param.type === 'boolean' && (
                    <input
                      type="checkbox"
                      checked={Boolean(params[param.key] ?? param.default)}
                      onChange={(e) => onParams({ [param.key]: e.target.checked })}
                      disabled={isRunning}
                      className="w-4 h-4 text-accent rounded"
                    />
                  )}
                </div>
              ))}
              <ParamTable
                title={t('Parameters')}
                params={Object.fromEntries(
                  Object.entries(params).map(([k, v]) => [
                    k,
                    Array.isArray(v) ? v.join(', ') : (v as string | number | boolean),
                  ]),
                )}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
