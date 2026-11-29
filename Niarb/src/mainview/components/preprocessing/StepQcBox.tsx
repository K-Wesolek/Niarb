import { ChevronDown, ChevronRight, Info, Microscope } from 'lucide-react';
import type { QcResult } from '../../types';
import { usePersistentState } from '../../stores/uiStateStore';
import { QcPanel, type QcMeta } from './QcPanel';
import { QC_METRICS_BY_STEP, QC_METRIC_GLOSSARY, QC_PLOT_GLOSSARY, metricLabel } from './qcGlossary';
import { t, tb } from '../../i18n';

interface Props {
  stepId: string;
  meta?: QcMeta;
  checked: boolean;
  disabled?: boolean;
  disabledReason?: string;
  onChange: (next: boolean) => void;
  /** The finished check for this step, once it ran. */
  result?: QcResult | null;
  loading?: boolean;
  onZoom: (plot: { url: string; title: string; caption: string }) => void;
}

/**
 * The quality-check box that sits under every preprocessing step — visible
 * without opening anything. The opt-in lives on the box itself; its own info
 * page explains what the check looks at and, parameter by parameter, what
 * every reported number means and how to read it.
 */
export function StepQcBox({
  stepId,
  meta,
  checked,
  disabled,
  disabledReason,
  onChange,
  result,
  loading,
  onZoom,
}: Props) {
  const [infoOpen, setInfoOpen] = usePersistentState(`prep.qcInfo.${stepId}`, false);
  const [openMetric, setOpenMetric] = usePersistentState<string | null>(`prep.qcMetric.${stepId}`, null);

  if (!meta) return null;

  if (!meta.has_qc) {
    return (
      <div className="mx-3 mb-2 px-3 py-2 rounded-lg border border-dashed border-line bg-surface text-[11px] text-ink-muted flex items-start gap-2">
        <Microscope size={13} className="mt-0.5 flex-shrink-0" />
        <span>
          <span className="font-medium text-ink">{t('No quality check for this step.')}</span> {tb(meta.reason)}
        </span>
      </div>
    );
  }

  const metrics = QC_METRICS_BY_STEP[stepId] ?? [];

  return (
    <div
      className={`mx-3 mb-2 rounded-lg border ${
        checked && !disabled ? 'border-accent bg-accent-soft' : 'border-line bg-surface'
      }`}
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <label
          className={`flex items-center gap-2 flex-1 min-w-0 ${
            disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
          }`}
          title={disabled ? disabledReason : undefined}
        >
          <input
            type="checkbox"
            checked={checked && !disabled}
            disabled={disabled}
            onChange={(e) => onChange(e.target.checked)}
            className="w-4 h-4 text-accent rounded"
          />
          <Microscope size={13} className="text-accent flex-shrink-0" />
          <span className="text-xs text-ink truncate">
            <span className="font-medium">{t('Quality check')}</span>
            <span className="text-ink-muted"> — {meta.title}</span>
          </span>
        </label>
        {result?.status === 'ok' && (
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-signal-pos-soft text-signal-pos">{t('done')}</span>
        )}
        {loading && (
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-surface text-accent">{t('running…')}</span>
        )}
        <button
          onClick={() => setInfoOpen(!infoOpen)}
          className={`p-1 rounded ${infoOpen ? 'text-accent' : 'text-ink-muted hover:text-ink'}`}
          title={t('What this quality check looks at')}
        >
          <Info size={14} />
        </button>
      </div>

      {infoOpen && (
        <div className="px-3 pb-3 space-y-2.5 border-t border-line-soft pt-2">
          <p className="text-xs text-ink leading-relaxed">{meta.what_it_checks}</p>
          {disabled && disabledReason && (
            <p className="text-[11px] text-ink-muted italic">{disabledReason}</p>
          )}

          {meta.plots && meta.plots.length > 0 && (
            <div>
              <div className="text-[11px] uppercase tracking-wide text-ink-muted mb-1">{t('Plots it draws')}</div>
              <ul className="space-y-0.5">
                {meta.plots.map((p) => (
                  <li key={p} className="text-[11px] text-ink-muted">
                    <span className="text-ink font-medium">{p.replace(/_/g, ' ')}</span>
                    {QC_PLOT_GLOSSARY[p] ? ` — ${QC_PLOT_GLOSSARY[p]}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {metrics.length > 0 && (
            <div>
              <div className="text-[11px] uppercase tracking-wide text-ink-muted mb-1">
                {t('Parameters it reports — click one for what it means')}
              </div>
              <div className="rounded-lg border border-line-soft divide-y divide-line-soft bg-surface">
                {metrics.map((key) => {
                  const entry = QC_METRIC_GLOSSARY[key];
                  const open = openMetric === key;
                  const measured = result?.metrics?.[key];
                  return (
                    <div key={key}>
                      <button
                        onClick={() => setOpenMetric(open ? null : key)}
                        className="w-full flex items-center gap-1.5 px-2 py-1.5 text-left hover:bg-surface-3"
                      >
                        {open ? (
                          <ChevronDown size={12} className="text-ink-muted" />
                        ) : (
                          <ChevronRight size={12} className="text-ink-muted" />
                        )}
                        <span className="text-[11px] text-ink flex-1">{metricLabel(key)}</span>
                        {measured !== undefined && measured !== null && typeof measured !== 'object' && (
                          <span className="text-[11px] font-mono text-accent">
                            {typeof measured === 'number'
                              ? Number.isInteger(measured)
                                ? measured
                                : measured.toFixed(3)
                              : String(measured)}
                          </span>
                        )}
                        <code className="text-[11px] text-ink-muted">{key}</code>
                      </button>
                      {open && (
                        <div className="px-6 pb-2 space-y-1">
                          <p className="text-[11px] text-ink-muted leading-relaxed">
                            {entry?.meaning ?? t('Reported by the check as measured.')}
                          </p>
                          {entry?.reading && (
                            <p className="text-[11px] text-accent leading-relaxed">
                              <strong>{t('How to read it:')}</strong> {entry.reading}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {(loading || result) && (
        <div className="px-3 pb-3">
          <QcPanel result={result} loading={loading} onZoom={onZoom} />
        </div>
      )}
    </div>
  );
}
