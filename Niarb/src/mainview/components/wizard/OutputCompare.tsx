import { useEffect, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { workflowApi, type StepRecord } from '../../services/workflowApi';
import { t as tr, tb } from '../../i18n';

type Mode = 'side' | 'flicker' | 'outline';

interface Props {
  record: StepRecord;
  /** For alignment steps flicker runs output ↔ reference; otherwise input ↔ output. */
  alignment: boolean;
  referenceLabel?: string;
}

/**
 * Input vs output, on one grid with one set of cuts (backend/workflow/compare.py),
 * so flicking between them is a real alignment check.
 */
export function OutputCompare({ record, alignment, referenceLabel = tr('reference') }: Props) {
  const c = record.compare || {};
  const hasRef = !!c.reference;
  const [mode, setMode] = useState<Mode>(alignment && c.outline ? 'flicker' : 'side');
  const [frame, setFrame] = useState(0);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(600);

  const flickA = alignment && hasRef ? c.after : c.before;
  const flickB = alignment && hasRef ? c.reference : c.after;
  const flickLabels = alignment && hasRef ? [tr('your output'), referenceLabel] : [tr('before (input)'), tr('after (output)')];

  useEffect(() => {
    if (mode !== 'flicker' || paused) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    const t = window.setInterval(() => setFrame((f) => 1 - f), speed);
    return () => window.clearInterval(t);
  }, [mode, paused, speed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'f' || e.key === 'F') setMode((m) => (m === 'flicker' ? 'side' : 'flicker'));
      if (e.key === '1') { setMode('flicker'); setPaused(true); setFrame(0); }
      if (e.key === '2') { setMode('flicker'); setPaused(true); setFrame(1); }
      if (e.key === ' ' && mode === 'flicker') { e.preventDefault(); setFrame((f) => 1 - f); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  if (c.error || (!c.before && !c.after)) {
    return (
      <p className="text-sm text-ink-muted">
        {c.error ? tr('The comparison images could not be drawn: {error}', { error: tb(c.error) }) : tr('This step writes no image, so there is nothing to compare.')}
      </p>
    );
  }

  const img = (path: string | undefined, alt: string) =>
    path ? (
      <img src={workflowApi.imageUrl(path)} alt={alt} className="w-full rounded-lg bg-viewer-bg" draggable={false} />
    ) : (
      <div className="aspect-[3/1] rounded-lg bg-viewer-bg" />
    );

  const modes: Array<[Mode, string, boolean]> = [
    ['side', tr('Side by side'), true],
    ['flicker', tr('Flicker'), !!(flickA && flickB)],
    ['outline', alignment ? tr('Outline') : tr('Mask / classes'), !!c.outline],
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div role="tablist" aria-label={tr('Comparison view')} className="inline-flex rounded-lg border border-line overflow-hidden text-xs">
          {modes.filter(([, , ok]) => ok).map(([m, label]) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={`px-3 py-1.5 ${mode === m ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-muted hover:text-ink'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {mode === 'flicker' && (
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <button
              onClick={() => setPaused(!paused)}
              className="inline-flex items-center gap-1 rounded-token border border-line px-2 py-1 hover:text-ink"
              aria-label={paused ? tr('Resume flicker') : tr('Pause flicker')}
            >
              {paused ? <Play size={12} /> : <Pause size={12} />} {paused ? tr('play') : tr('pause')}
            </button>
            <label className="flex items-center gap-1">
              {tr('speed')}
              <input type="range" min={300} max={1200} step={100} value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))} className="w-20 accent-accent" aria-label={tr('Flicker interval')} />
            </label>
            <span className="hidden md:inline">{tr('keys: F, 1 / 2, space')}</span>
          </div>
        )}
      </div>

      {mode === 'side' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          <figure>
            {img(c.before ?? c.after, tr('Input'))}
            <figcaption className="mt-1 text-xs text-ink-muted">{tr('Before — the step\'s input')}</figcaption>
          </figure>
          <figure>
            {img(c.after, tr('Output'))}
            <figcaption className="mt-1 text-xs text-ink-muted">{tr('After — the step\'s output')}</figcaption>
          </figure>
          {hasRef && (
            <figure className="xl:col-span-2 xl:w-1/2">
              {img(c.reference, tr('Reference'))}
              <figcaption className="mt-1 text-xs text-ink-muted">{tr('Reference')} — {referenceLabel}</figcaption>
            </figure>
          )}
        </div>
      )}

      {mode === 'flicker' && (
        <figure
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          tabIndex={0}
          className="relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
        >
          {img(frame === 0 ? flickA : flickB, flickLabels[frame])}
          <span className="absolute top-2 left-2 rounded-token bg-viewer-overlay px-2 py-0.5 text-xs text-viewer-text">
            {flickLabels[frame]}
          </span>
          <figcaption className="mt-1 text-xs text-ink-muted">
            {tr('The two images alternate on the same grid and the same cuts. Structures that stay put are aligned; anything that jumps is not. Hover to pause.')}
          </figcaption>
        </figure>
      )}

      {mode === 'outline' && (
        <figure>
          {img(c.outline, tr('Outline'))}
          <figcaption className="mt-1 text-xs text-ink-muted">
            {alignment
              ? tr('Cyan = edges of the {referenceLabel} drawn over your output. The brain edge and the ventricles should follow them.', { referenceLabel })
              : record.step_id === 's3'
                ? tr('Blue = CSF, red = grey matter, green = white matter, drawn over the input.')
                : tr('Red = the brain mask, drawn over the input.')}
          </figcaption>
        </figure>
      )}
    </div>
  );
}
