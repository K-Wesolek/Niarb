import { useState } from 'react';
import {
  ChevronUp, ChevronDown, Trash2, RotateCcw, Copy, Check,
  ImageOff, Terminal,
} from 'lucide-react';
import type { SessionAction, RichOutput } from '../../types';
import { qcPlotUrl, formatMetric } from '../preprocessing/QcPanel';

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

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard?.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
      className="flex items-center gap-1 text-[11px] text-ink-muted hover:text-ink"
      title="Copy this cell"
    >
      {done ? <Check size={12} /> : <Copy size={12} />}
      {done ? 'copied' : 'copy'}
    </button>
  );
}

function OutputBlock({ out }: { out: RichOutput }) {
  if (out.type === 'image') {
    const src = out.url ? qcPlotUrl(out.url) : `file://${out.path}`;
    return (
      <figure className="mt-2">
        <img
          src={src}
          alt={out.caption || 'Result figure'}
          className="max-w-full rounded-token border border-line-soft"
        />
        {out.caption && (
          <figcaption className="text-[11px] text-ink-muted mt-1 leading-relaxed">
            {out.caption}
          </figcaption>
        )}
      </figure>
    );
  }

  if (out.type === 'table') {
    return (
      <div className="mt-2">
        {out.title && (
          <p className="text-[11px] font-semibold text-ink-muted mb-1">{out.title}</p>
        )}
        <table className="text-xs border border-line-soft rounded-token overflow-hidden">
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
                    {cell}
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
          This output is no longer on disk ({out.reason}). The step still ran —
          re-run it to see the figure again.
          <code className="block font-mono text-ink-muted mt-0.5">{out.path}</code>
        </span>
      </div>
    );
  }

  return (
    <div className="mt-2">
      {out.title && (
        <p className="text-[11px] font-semibold text-ink-muted mb-1">{out.title}</p>
      )}
      <pre className="bg-surface-2 text-ink px-2.5 py-2 rounded-token font-mono text-[11px] whitespace-pre-wrap leading-relaxed">
        {out.body}
      </pre>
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
  const metrics = Object.entries(action.metrics || {});
  const isUi = action.category === 'ui';
  const disabled = busy !== null;

  return (
    <section
      data-testid="notebook-cell"
      className="border border-line-soft rounded-token overflow-hidden bg-surface"
    >
      <header className="flex items-center justify-between gap-2 bg-surface-3 px-3 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-[11px] text-ink-muted shrink-0">
            [{index + 1}]
          </span>
          <span className="text-xs font-semibold text-ink truncate">{action.label}</span>
          {isUi && (
            <span className="text-[10px] text-ink-muted border border-line rounded-token px-1 shrink-0">
              note
            </span>
          )}
          {action.status !== 'ok' && (
            <span className="text-[10px] text-signal-warn border border-line rounded-token px-1 shrink-0">
              {action.status}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {action.code && <CopyButton text={action.code} />}
          <button
            onClick={() => onMove(index, -1)}
            disabled={disabled || index === 0}
            className="text-ink-muted hover:text-ink disabled:opacity-30"
            title="Move this block up"
          >
            <ChevronUp size={14} />
          </button>
          <button
            onClick={() => onMove(index, 1)}
            disabled={disabled || index === total - 1}
            className="text-ink-muted hover:text-ink disabled:opacity-30"
            title="Move this block down"
          >
            <ChevronDown size={14} />
          </button>
          <button
            onClick={() => onRemove(action.id)}
            disabled={disabled}
            className="text-ink-muted hover:text-signal-neg disabled:opacity-30"
            title="Hide this block (recoverable)"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </header>

      <div className="px-3 py-2.5">
        <p className="font-mono text-[10px] text-ink-muted">{action.timestamp}</p>
        {action.why && (
          <p className="text-xs text-ink mt-1.5 leading-relaxed">{action.why}</p>
        )}

        {action.code && (
          <pre className="mt-2 bg-surface-2 text-ink px-2.5 py-2 rounded-token font-mono text-[11px] whitespace-pre-wrap leading-relaxed overflow-x-auto">
            {action.code}
          </pre>
        )}

        {metrics.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {metrics.map(([k, v]) => (
              <span key={k} className="text-[11px] text-ink-muted">
                {k.replace(/_/g, ' ')}{' '}
                <span className="font-mono text-ink">{formatMetric(v)}</span>
              </span>
            ))}
          </div>
        )}

        {(action.outputs_rich || []).map((out, i) => (
          <OutputBlock key={i} out={out} />
        ))}

        {action.outputs?.length > 0 && (
          <ul className="mt-2 space-y-0.5">
            {action.outputs.map((o) => (
              <li key={o} className="font-mono text-[10px] text-ink-muted truncate" title={o}>
                → {o}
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
    <div className="max-w-3xl mx-auto px-2 pb-8 space-y-3">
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
            Hidden from the report ({removed.length})
          </p>
          <p className="text-[11px] text-ink-muted mt-1 leading-relaxed">
            These steps still happened and stay in the session record — they are
            only kept out of the report. Put any of them back:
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
                  <RotateCcw size={11} /> restore
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
