import { ArrowLeft, ArrowRight, Eye, Loader2, Play, RotateCcw, SkipForward, Wrench } from 'lucide-react';
import type { PipelineView, StepView, WorkflowTask } from '../../services/workflowApi';
import { STEP_COPY } from './wizardCopy';
import { t } from '../../i18n';

export const ORDER = ['s0', 's1', 's2', 's3', 's4', 'f0', 'f1', 'f2', 'f3', 'f4', 'd1', 'd2', 'd3', 'report'];

export function neighbour(view: PipelineView, id: string, dir: 1 | -1): string | null {
  let i = ORDER.indexOf(id);
  while (true) {
    i += dir;
    if (i < 0 || i >= ORDER.length) return null;
    const cand = ORDER[i];
    if (cand === 'report') return cand;
    const s = view.steps.find((x) => x.id === cand);
    if (s && s.state !== 'not_applicable') return cand;
  }
}

const label = (id: string | null) =>
  !id ? '' : id === 'report' ? t('the pipeline report') : `${id.toUpperCase()} ${STEP_COPY[id]?.short ?? ''}`.trim();

interface Props {
  view: PipelineView;
  step: StepView;
  task: WorkflowTask | null;
  anotherRunning: boolean;
  /** Settings were changed since the last run. */
  dirty: boolean;
  onFocus: (id: string) => void;
  onRun: () => void;
  onSkip: () => void;
  onReview: () => void;
  onFix: () => void;
}

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40';
const primary = `${btn} bg-accent text-on-accent font-medium hover:opacity-90`;
const secondary = `${btn} border border-line text-ink hover:bg-surface-3`;

/** The installer footer: Back · secondary · primary. It always says what the next click does. */
export function ProceedBar({ view, step, task, anotherRunning, dirty, onFocus, onRun, onSkip, onReview, onFix }: Props) {
  const prev = neighbour(view, step.id, -1);
  const next = neighbour(view, step.id, 1);
  const copy = STEP_COPY[step.id];
  const lastOfLane = next && view.steps.find((s) => s.id === next)?.lane !== step.lane;
  const nextText = step.id === 's4' && next?.startsWith('f')
    ? t('Continue to the functional path')
    : step.id === 'f4' ? t('Continue to denoising')
      : next === 'report' ? t('Open the pipeline report')
        : t('Continue to {label}', { label: label(next) });
  const go = () => next && onFocus(next);
  const verdict = step.verdict ?? 'none';
  const ack = !!step.record?.acknowledged;
  const rerun = (
    <button className={dirty ? primary : secondary} onClick={onRun} disabled={anotherRunning}
      title={anotherRunning ? t('Another step is running') : t('Run this step again with the settings above')}>
      <RotateCcw size={14} /> {dirty ? t('Re-run with the new settings') : t('Re-run')}
    </button>
  );

  let main: React.ReactNode = null;
  let second: React.ReactNode = null;

  if (step.state === 'running') {
    main = (
      <button className={primary} disabled>
        <Loader2 size={15} className="animate-spin motion-reduce:animate-none" /> {t('Running…')} {task ? `${Math.round(task.progress * 100)}%` : ''}
      </button>
    );
  } else if (step.state === 'locked') {
    main = <button className={primary} onClick={onFix}><Wrench size={15} /> {t('Fix what is missing')}</button>;
    second = <button className={secondary} onClick={onSkip}><SkipForward size={14} /> {t('Skip this step…')}</button>;
  } else if (step.state === 'ready' || step.state === 'failed' || step.state === 'stale') {
    main = (
      <button className={primary} onClick={onRun} disabled={anotherRunning} title={anotherRunning ? t('Another step is running') : undefined}>
        {step.state === 'ready' ? <Play size={15} /> : <RotateCcw size={15} />}
        {step.state === 'failed' ? t('Try again') : step.state === 'stale' ? t('Re-run with the new input') : copy?.runVerb}
      </button>
    );
    second = step.state === 'stale'
      ? <button className={secondary} onClick={go}>{t('Keep the old result')}</button>
      : <button className={secondary} onClick={onSkip}><SkipForward size={14} /> {t('Skip this step…')}</button>;
  } else if (step.state === 'done') {
    if (dirty) {
      main = rerun;
      second = <button className={secondary} onClick={go}>{nextText} <ArrowRight size={14} /></button>;
    } else if (verdict === 'review') {
      main = <button className={primary} onClick={onReview}><Eye size={15} /> {t('Confirm the visual check')}</button>;
      second = rerun;
    } else if ((verdict === 'fail' || verdict === 'warn') && !ack) {
      main = rerun;
      second = <button className={secondary} onClick={onReview}>{t('Continue anyway…')}</button>;
    } else {
      main = next ? <button className={primary} onClick={go}>{nextText} <ArrowRight size={15} /></button> : null;
      second = rerun;
    }
  } else if (step.state === 'skipped' || step.state === 'not_applicable') {
    main = next ? <button className={primary} onClick={go}>{nextText} <ArrowRight size={15} /></button> : null;
    if (step.state === 'skipped') second = <button className={secondary} onClick={onRun} disabled={anotherRunning}><Play size={14} /> {t('Run it after all')}</button>;
  }

  return (
    <footer data-tour="wizard-proceed" className="flex items-center justify-between gap-3 border-t border-line bg-surface-2 px-5 py-3">
      <button className={`${btn} text-ink-muted hover:text-ink`} onClick={() => prev && onFocus(prev)} disabled={!prev}>
        <ArrowLeft size={15} /> {prev ? t('Back: {v}', { v: label(prev) }) : t('Back')}
      </button>
      <div className="flex items-center gap-2">
        {lastOfLane && step.state === 'done' && <span className="hidden lg:inline text-xs text-ink-muted">{t('End of this path')}</span>}
        {second}
        {main}
      </div>
    </footer>
  );
}
