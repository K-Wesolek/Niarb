import { useState } from 'react';
import { Lock, Play, RotateCcw, Shuffle } from 'lucide-react';
import type { PipelineView, StepView } from '../../services/workflowApi';
import { SKIP_REASONS, STEP_COPY } from './wizardCopy';
import { N_, t, tb } from '../../i18n';

const FALLBACK_COPY: Record<string, { label: string; warn: string }> = {
  template: {
    label: N_('Align to the MNI template instead'),
    warn: N_('Less accurate: aligns to an average brain, not this participant. Normalisation then becomes a plain reslice.'),
  },
  reslice: {
    label: N_('Reslice onto the MNI grid without a transform'),
    warn: N_('Only correct if the run’s header is already in MNI space — otherwise atlases will land in the wrong place.'),
  },
};

/** A step that cannot run yet says what it needs, which step makes it, and offers to make it. */
export function BlockedPanel({ step, view, onRunProducer, onFallback, busy }: {
  step: StepView;
  view: PipelineView;
  onRunProducer: (id: string) => void;
  onFallback: (fb: string) => void;
  busy: boolean;
}) {
  const blocked = step.blocked_by ?? [];
  if (!blocked.length) return null;
  return (
    <div className="rounded-xl border border-dashed border-line bg-surface-3 p-4">
      {blocked.map((b) => {
        const producer = b.producer && b.producer !== 'start' ? view.steps.find((s) => s.id === b.producer) : null;
        const fb = b.fallback ? FALLBACK_COPY[b.fallback] : null;
        return (
          <div key={b.artifact} className="space-y-2">
            <p className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Lock size={14} className="text-ink-muted" /> {t('{name} needs the {label}', { name: STEP_COPY[step.id]?.short ?? tb(step.title), label: tb(b.label) })}
            </p>
            {b.why && <p className="text-sm text-ink-muted">{tb(b.why)}</p>}
            <div className="flex flex-wrap gap-2">
              {producer && (
                <button
                  disabled={busy || producer.state === 'locked' || producer.state === 'not_applicable'}
                  onClick={() => onRunProducer(producer.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm text-on-accent hover:opacity-90 disabled:opacity-40"
                >
                  <Play size={13} /> {producer.state === 'locked' ? t('Open {v} (it needs an earlier step too)', { v: producer.id.toUpperCase() }) : t('Run {v} {v1} now', { v: producer.id.toUpperCase(), v1: STEP_COPY[producer.id]?.short ?? '' })}
                </button>
              )}
              {producer && producer.state === 'locked' && (
                <button onClick={() => onRunProducer(producer.id)} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface-2">
                  {t('Go to {id}', { id: producer.id.toUpperCase() })}
                </button>
              )}
              {fb && (
                <button onClick={() => onFallback(b.fallback!)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface-2">
                  <Shuffle size={13} /> {t(fb.label)}
                </button>
              )}
            </div>
            {fb && <p className="text-xs text-ink-muted">{t(fb.warn)}</p>}
          </div>
        );
      })}
    </div>
  );
}

export function StaleBanner({ step, onRerun }: { step: StepView; onRerun: () => void }) {
  if (step.state !== 'stale') return null;
  const by = step.stale_by ?? [];
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-signal-warn bg-signal-warn-soft p-3 text-sm text-ink">
      <RotateCcw size={15} className="text-signal-warn" />
      <span className="flex-1">
        {by.map((b) => t('{step} made a new {label}', { step: b.step.toUpperCase(), label: tb(b.label) })).join('; ')}. {t('This result was made from the previous one. Nothing was deleted — the old output stays on disk and in the notebook.')}
      </span>
      <button onClick={onRerun} className="rounded-lg bg-accent px-3 py-1.5 text-on-accent">{t('Re-run with the new input')}</button>
    </div>
  );
}

export function SkipDialog({ step, open, onCancel, onSkip }: {
  step: StepView;
  open: boolean;
  onCancel: () => void;
  onSkip: (code: string, text: string) => void;
}) {
  const [code, setCode] = useState('not_needed');
  const [text, setText] = useState('');
  if (!open) return null;
  const preset = SKIP_REASONS.find((r) => r.code === code);
  const body = code === 'other' ? text.trim() : `${preset?.label}${text.trim() ? ` — ${text.trim()}` : ''}`;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="skip-title"
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <div className="w-full max-w-md rounded-xl border border-line bg-surface-2 p-5 shadow-xl">
        <h3 id="skip-title" className="text-base font-semibold text-ink">{t('Skip {name}?', { name: STEP_COPY[step.id]?.short ?? tb(step.title) })}</h3>
        <p className="mt-1 text-sm text-ink-muted">{t('The reason goes into your notebook, so a reader of your methods knows this step was left out on purpose.')}</p>
        <div className="mt-3 space-y-1">
          {SKIP_REASONS.map((r) => (
            <label key={r.code} className="flex items-center gap-2 text-sm text-ink">
              <input type="radio" name="skip" checked={code === r.code} onChange={() => setCode(r.code)} className="accent-accent" />
              {r.label}
            </label>
          ))}
        </div>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} autoFocus
          placeholder={code === 'other' ? t('Why? (required)') : t('Details (optional)')}
          className="mt-3 w-full rounded-token border border-line bg-surface px-2 py-1.5 text-sm text-ink placeholder:text-ink-muted" />
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface-3">{t('Keep the step')}</button>
          <button disabled={!body} onClick={() => onSkip(code, body)} className="rounded-lg bg-accent px-3 py-1.5 text-sm text-on-accent disabled:opacity-40">{t('Skip and record why')}</button>
        </div>
      </div>
    </div>
  );
}
