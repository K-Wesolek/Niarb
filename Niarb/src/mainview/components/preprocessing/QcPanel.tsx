/**
 * Phase 1b — the quality-check UI for a preprocessing step (SPEC-QC §7).
 *
 * Two pieces, both deliberately small:
 *   <QcToggle/>  the opt-in checkbox — rendered ONLY where a quality check is
 *                genuinely meaningful; elsewhere it shows the reason instead of
 *                a dead control.
 *   <QcPanel/>   the result: plots first (this is a visual check), then the
 *                numbers, then a plain-language reading of them, then the exact
 *                library call that produced it.
 */
import { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Code2,
  Loader2,
  Microscope,
  X,
} from 'lucide-react';
import { ParamTable } from '../common/ParamTable';
import type { QcResult } from '../../types';
import { API_BASE } from '../../services/api';
import { t, tb } from '../../i18n';


export interface QcMeta {
  step: string;
  has_qc: boolean;
  title?: string;
  what_it_checks?: string;
  plots?: string[];
  reason?: string;
}

/** Absolute URL for a plot the backend served under /plots/<task>/<file>.png. */
export function qcPlotUrl(url: string): string {
  return url.startsWith('http') ? url : `${API_BASE}${url}`;
}

export function formatMetric(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return String(value);
    return Math.abs(value) >= 0.001 ? value.toFixed(3) : value.toExponential(2);
  }
  if (Array.isArray(value)) return value.map((v) => formatMetric(v)).join(', ');
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${formatMetric(v)}`)
      .join(' · ');
  }
  return String(value);
}

/** The per-step opt-in. Rendered only where a QC exists; otherwise the reason. */
export function QcToggle({
  meta,
  checked,
  disabled,
  disabledReason,
  onChange,
}: {
  meta?: QcMeta;
  checked: boolean;
  disabled?: boolean;
  disabledReason?: string;
  onChange: (next: boolean) => void;
}) {
  if (!meta) return null;

  if (!meta.has_qc) {
    return (
      <div className="mb-2 p-3 bg-surface rounded-lg border border-line">
        <p className="text-xs font-medium text-ink mb-1 flex items-center gap-1.5">
          <Microscope size={12} className="text-ink-muted" /> {t('No quality check for this step')}
        </p>
        <p className="text-xs text-ink-muted leading-relaxed">{meta.reason}</p>
      </div>
    );
  }

  return (
    <div className="mb-2 p-3 bg-surface rounded-lg border border-line">
      <label
        className={`flex items-start gap-2 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
        title={disabled ? disabledReason : undefined}
      >
        <input
          type="checkbox"
          checked={checked && !disabled}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="w-4 h-4 mt-0.5 text-accent rounded"
        />
        <span className="flex-1">
          <span className="text-xs font-medium text-ink flex items-center gap-1.5">
            <Microscope size={12} className="text-accent" /> {t('Run quality check after this step')}
          </span>
          <span className="block text-xs text-ink-muted leading-relaxed mt-0.5">
            {meta.what_it_checks}
          </span>
          {disabled && disabledReason && (
            <span className="block text-[11px] text-ink-muted italic mt-0.5">{disabledReason}</span>
          )}
        </span>
      </label>
    </div>
  );
}

/** The finished quality check: plots, numbers, reading, and the code behind it. */
export function QcPanel({
  result,
  loading,
  onZoom,
}: {
  result?: QcResult | null;
  loading?: boolean;
  onZoom: (plot: { url: string; title: string; caption: string }) => void;
}) {
  const [showCode, setShowCode] = useState(false);

  if (loading) {
    return (
      <div className="bg-surface border border-line rounded-lg p-3 flex items-center gap-2 text-xs text-ink-muted">
        <Loader2 size={14} className="animate-spin text-accent" /> {t('Running the quality check…')}
      </div>
    );
  }
  if (!result) return null;

  if (result.status === 'failed') {
    return (
      <div className="bg-signal-warn-soft border border-signal-warn rounded-lg p-3 space-y-1">
        <p className="text-xs font-medium text-signal-warn flex items-center gap-1.5">
          <AlertTriangle size={13} /> {t('The quality check failed')}
        </p>
        <p className="text-xs text-signal-warn leading-relaxed">{result.error}</p>
        <p className="text-xs text-ink-muted leading-relaxed">
          {t('The preprocessing step itself succeeded — only the quality check failed, so the output file is fine.')}
        </p>
      </div>
    );
  }

  if (result.status === 'skipped') {
    return (
      <div className="bg-surface border border-line rounded-lg p-3">
        <p className="text-xs text-ink-muted leading-relaxed">{result.interpretation}</p>
      </div>
    );
  }

  const metrics = Object.fromEntries(
    Object.entries(result.metrics || {}).map(([k, v]) => [k, formatMetric(v)]),
  );

  return (
    <div className="bg-surface border border-line rounded-lg p-3 space-y-3">
      <div>
        <p className="text-xs font-semibold text-ink flex items-center gap-1.5">
          <Microscope size={13} className="text-accent" /> {t('Quality check')} — {tb(result.title)}
        </p>
        <p className="text-xs text-ink-muted leading-relaxed mt-0.5">{tb(result.what_it_checks)}</p>
      </div>

      {result.plots.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {result.plots.map((plot) => (
            <figure key={plot.name} className="space-y-1">
              <button
                type="button"
                onClick={() =>
                  onZoom({ url: qcPlotUrl(plot.url), title: plot.title, caption: plot.caption })
                }
                className="block w-full rounded border border-line hover:border-accent transition-colors overflow-hidden"
                title={t('Click to enlarge')}
              >
                <img
                  src={qcPlotUrl(plot.url)}
                  alt={plot.title}
                  loading="lazy"
                  className="w-full bg-surface-2"
                />
              </button>
              <figcaption className="text-[11px] text-ink-muted leading-relaxed">
                <span className="text-ink font-medium">{tb(plot.title)}.</span> {tb(plot.caption)}
              </figcaption>
            </figure>
          ))}
        </div>
      )}

      {Object.keys(metrics).length > 0 && (
        <ParamTable title={t('What was measured')} params={metrics} />
      )}

      {result.interpretation && (
        <div className="bg-accent-soft border border-accent rounded-lg p-3">
          <p className="text-xs text-accent leading-relaxed">{tb(result.interpretation)}</p>
        </div>
      )}

      {result.references && result.references.length > 0 && (
        <p className="text-[11px] text-ink-muted">
          {t('Reference:')}{' '}{result.references.join(' · ')}
        </p>
      )}

      {result.code && (
        <div>
          <button
            type="button"
            onClick={() => setShowCode((v) => !v)}
            className="text-xs text-ink-muted hover:text-ink flex items-center gap-1.5"
          >
            {showCode ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <Code2 size={13} /> {t('Show the code that made this')}
          </button>
          {showCode && (
            <div className="mt-2 space-y-1">
              <pre className="bg-surface-2 border border-line rounded p-2 text-[11px] text-ink overflow-x-auto whitespace-pre">
                {result.code}
              </pre>
              <p className="text-[11px] text-ink-muted">
                {t('Ran with {pkg} · {s} s. The same snippet appears in your reproducible notebook.', { pkg: result.package, s: result.elapsed_s })}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Full-size view of one QC plot. */
export function QcPlotModal({
  plot,
  onClose,
}: {
  plot: { url: string; title: string; caption: string };
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-surface rounded-xl border border-line max-w-5xl w-full max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3 border-b border-line flex items-center justify-between">
          <h3 className="font-semibold text-ink text-sm">{plot.title}</h3>
          <button onClick={onClose} className="p-1 text-ink-muted hover:text-ink rounded">
            <X size={16} />
          </button>
        </div>
        <div className="p-5 space-y-3">
          <img src={plot.url} alt={plot.title} className="w-full bg-surface-2 rounded border border-line" />
          <p className="text-xs text-ink-muted leading-relaxed">{plot.caption}</p>
        </div>
      </div>
    </div>
  );
}
