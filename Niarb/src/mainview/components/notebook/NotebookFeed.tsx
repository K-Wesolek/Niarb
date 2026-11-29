import {
  ChevronUp, ChevronDown, EyeOff, RotateCcw, Eye, FolderOpen,
  ImageOff, Terminal,
} from 'lucide-react';
import type { SessionAction, RichOutput } from '../../types';
import { qcPlotUrl, formatMetric } from '../preprocessing/QcPanel';
import { CodeBlock } from '../common/CodeBlock';
import { api } from '../../services/api';
import { openInViewer } from '../wizard/viewerBridge';
import { N_, t, tb } from '../../i18n';

export type NotebookCategory = 'setup' | 'preprocessing' | 'denoising' | 'quality' | 'analysis' | 'other';

/** Which filter a recorded step belongs to (design review D-27). */
export function categoryOf(a: SessionAction): NotebookCategory {
  const k = a.kind;
  if (k === 'qc') return 'quality';
  if (k === 'denoise') return 'denoising';
  if (k === 'preprocess' || k.startsWith('pipeline_step')) return a.label.match(/^D\d/) ? 'denoising' : 'preprocessing';
  if (k.startsWith('pipeline') || k === 'upload_file' || k === 'load_sample') return 'setup';
  if (/seed|connect|roi|tangent|bold_extract|atlas|matrix/.test(k)) return 'analysis';
  return 'other';
}

export const CATEGORY_LABEL: Record<NotebookCategory, string> = {
  setup: N_('Setup'), preprocessing: N_('Preprocessing'), denoising: N_('Denoising'), quality: N_('Quality checks'),
  analysis: N_('Analyses'), other: N_('Other'),
};

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

/**
 * The notebook feed (TASKS P3-5).
 *
 * Renders the BACKEND session -- the single source of truth -- as Jupyter-style
 * cells: what was asked for, the exact library call that ran, and the real
 * outputs it produced. Blocks are editable (reorder / hide) per CLAUDE.md §4.5,
 * but hiding never erases: the backend keeps removed blocks so the record of
 * what was actually run stays truthful.
 */

interface Props {
  events: SessionAction[];
  removed: SessionAction[];
  /** null while no edit is in flight; block id or 'reorder' while one is. */
  busy: string | null;
  onMove: (index: number, direction: -1 | 1) => void;
  onRemove: (id: string) => void;
  onRestore: (id: string) => void;
}

function OutputBlock({ out }: { out: RichOutput }) {
  if (out.type === 'image') {
    const src = out.url ? qcPlotUrl(out.url) : `file://${out.path}`;
    return (
      <figure className="mt-2">
        <img
          src={src}
          alt={tb(out.caption) || t('Result figure')}
          className="max-w-full rounded-lg border border-line bg-white"
        />
        {out.caption && (
          <figcaption className="text-xs text-ink-muted mt-1 leading-relaxed">
            {tb(out.caption)}
          </figcaption>
        )}
      </figure>
    );
  }

  if (out.type === 'table') {
    if (!out.rows?.length) return null;
    return (
      <div className="mt-2">
        {out.title && (
          <p className="text-xs font-semibold text-ink mb-1">{tb(out.title)}</p>
        )}
        <table className="w-full text-xs border border-line-soft rounded-token overflow-hidden">
          {out.columns && out.columns.length > 0 && (
            <thead>
              <tr className="bg-surface-3">
                {out.columns.map((c, j) => (
                  <th key={j} scope="col" className="px-2 py-1 text-left font-semibold text-ink-muted border-b border-line-soft">
                    {tb(c)}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {out.rows.map((row, i) => (
              <tr key={i} className={i % 2 ? 'bg-surface-2' : ''}>
                {row.map((cell, j) => (
                  <td
                    key={j}
                    className={`px-2 py-1 border-b border-line-soft ${
                      j === 0 ? 'text-ink-muted' : 'font-mono text-ink'
                    }`}
                  >
                    {j === 0 && typeof cell === 'string' ? tb(cell) : cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (out.type === 'missing') {
    // Educational honesty: say the figure is gone, never substitute a
    // placeholder that would let the notebook claim a result it cannot show.
    return (
      <div className="mt-2 flex items-start gap-2 text-[11px] text-signal-warn border border-line rounded-token px-2 py-1.5">
        <ImageOff size={12} className="mt-0.5 shrink-0" />
        <span>
          {t('This output is no longer on disk ({reason}). The step still ran — re-run it to see the figure again.', { reason: tb(out.reason) })}
          <code className="block font-mono text-ink-muted mt-0.5">{out.path}</code>
        </span>
      </div>
    );
  }

  return (
    <div className="mt-2">
      <p className="text-sm leading-relaxed text-ink">
        {out.title && <b className="font-semibold">{tb(out.title)}. </b>}
        {tb(out.body)}
      </p>
    </div>
  );
}

function Cell({
  action, index, total, busy, onMove, onRemove,
}: {
  action: SessionAction;
  index: number;
  total: number;
  busy: string | null;
  onMove: Props['onMove'];
  onRemove: Props['onRemove'];
}) {
  const metrics = Object.entries(action.metrics || {}).filter(([, v]) => typeof v !== 'object' || v === null);
  const disabled = busy !== null;
  const cat = categoryOf(action);

  return (
    <section data-testid="notebook-cell" aria-labelledby={`cell-${action.id}`}
      className="rounded-xl border border-line bg-surface-2 shadow-sm">
      <header className="flex items-start justify-between gap-3 border-b border-line-soft px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] text-ink-muted">
            <span className="font-mono">[{index + 1}]</span>
            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-accent-text">{t(CATEGORY_LABEL[cat])}</span>
            <span>{when(action.timestamp)}</span>
            {action.status !== 'ok' && <span className="rounded-full bg-signal-warn-soft px-2 py-0.5 text-ink">{t(action.status)}</span>}
          </div>
          <h3 id={`cell-${action.id}`} className="mt-0.5 text-sm font-semibold text-ink">{tb(action.label)}</h3>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button onClick={() => onMove(index, -1)} disabled={disabled || index === 0}
            className="rounded p-1 text-ink-muted hover:bg-surface-3 hover:text-ink disabled:opacity-30" aria-label={t('Move this block up')} title={t('Move up')}>
            <ChevronUp size={15} />
          </button>
          <button onClick={() => onMove(index, 1)} disabled={disabled || index === total - 1}
            className="rounded p-1 text-ink-muted hover:bg-surface-3 hover:text-ink disabled:opacity-30" aria-label={t('Move this block down')} title={t('Move down')}>
            <ChevronDown size={15} />
          </button>
          <button onClick={() => onRemove(action.id)} disabled={disabled}
            className="rounded p-1 text-ink-muted hover:bg-surface-3 hover:text-ink disabled:opacity-30" aria-label={t('Hide this block from the report')} title={t('Hide from the report (it stays in the record)')}>
            <EyeOff size={14} />
          </button>
        </div>
      </header>

      <div className="space-y-2 px-4 py-3">
        {action.why && !action.label.endsWith(action.why) && <p className="text-sm leading-relaxed text-ink">{tb(action.why)}</p>}

        {(action.outputs_rich || [])
          .filter((out) => !(out.type === 'text' && action.why && out.body === action.why))
          .map((out, i) => (
            <OutputBlock key={i} out={out} />
          ))}

        {metrics.length > 0 && (
          <details className="text-xs">
            <summary className="cursor-pointer text-ink-muted hover:text-ink">{t('Measured values ({n})', { n: metrics.length })}</summary>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
              {metrics.map(([k, v]) => (
                <span key={k} className="text-ink-muted">
                  {k.replace(/_/g, ' ')} <span className="font-mono text-ink">{formatMetric(v)}</span>
                </span>
              ))}
            </div>
          </details>
        )}

        {action.code && <CodeBlock code={action.code} />}

        {action.outputs?.length > 0 && (
          <ul className="space-y-0.5 border-t border-line-soft pt-2">
            {action.outputs.map((o) => (
              <li key={o} className="flex items-center gap-1.5 text-xs">
                <span className="text-ink-muted">→</span>
                <button onClick={() => void api.showInFolder(o)} title={t('{o} — show in folder', { o })}
                  className="min-w-0 flex-1 truncate text-left font-mono text-ink-muted hover:text-ink hover:underline">{o.split(/[\\/]/).pop()}</button>
                {/\.nii(\.gz)?$/.test(o) && (
                  <button onClick={() => void openInViewer(o, action.kind)} aria-label={t('Open in the viewer')} title={t('Open in the viewer')}
                    className="rounded p-0.5 text-ink-muted hover:text-accent-text"><Eye size={13} /></button>
                )}
                <button onClick={() => void api.showInFolder(o)} aria-label={t('Show in folder')} title={t('Show in folder')}
                  className="rounded p-0.5 text-ink-muted hover:text-ink"><FolderOpen size={13} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function NotebookFeed({
  events, removed, busy, onMove, onRemove, onRestore,
}: Props) {
  return (
    <div className="max-w-4xl mx-auto px-2 pb-8 space-y-4">
      {events.map((a, i) => (
        <Cell
          key={a.id}
          action={a}
          index={i}
          total={events.length}
          busy={busy}
          onMove={onMove}
          onRemove={onRemove}
        />
      ))}

      {removed.length > 0 && (
        <div className="mt-5 border border-line-soft rounded-token p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
            <Terminal size={12} />
            {t('Hidden from the report ({n})', { n: removed.length })}
          </p>
          <p className="text-[11px] text-ink-muted mt-1 leading-relaxed">
            {t('These steps still happened and stay in the session record — they are only kept out of the report. Put any of them back:')}
          </p>
          <ul className="mt-2 space-y-1">
            {removed.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-ink-muted truncate">{a.label}</span>
                <button
                  onClick={() => onRestore(a.id)}
                  disabled={busy !== null}
                  className="flex items-center gap-1 text-[11px] text-accent hover:underline disabled:opacity-40 shrink-0"
                >
                  <RotateCcw size={11} /> {t('restore')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
