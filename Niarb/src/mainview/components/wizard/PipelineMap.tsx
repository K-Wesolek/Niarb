import { useRef, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Circle,
  CircleDot,
  Eye,
  FileBarChart2,
  GitBranch,
  Loader2,
  Lock,
  RotateCcw,
  Settings2,
  SkipForward,
  XCircle,
} from 'lucide-react';
import type { PipelineView, StepView } from '../../services/workflowApi';
import { LANE_LABEL, STATE_LABEL, STEP_COPY, VERDICT_COPY } from './wizardCopy';
import { N_, t } from '../../i18n';

/** Where the two paths meet (spec §2.2): the artifact that crosses, and to where. */
const MEETINGS: Array<{ after: string; artifact: string; label: string; to: string }> = [
  { after: 's2', artifact: 't1_brain', label: N_('brain-extracted T1'), to: 'F2' },
  { after: 's3', artifact: 'seg_wm', label: N_('WM / CSF maps'), to: 'D1' },
  { after: 's4', artifact: 'xfm_t1_mni', label: N_('T1→MNI transform'), to: 'F3' },
  { after: 'f1', artifact: 'motion_tsv', label: N_('motion parameters'), to: 'D1 · D3' },
];

export function nodeTone(s: StepView): { icon: typeof Circle; cls: string; text: string } {
  const verdict = s.verdict ?? 'none';
  switch (s.state) {
    case 'running':
      return { icon: Loader2, cls: 'text-accent animate-spin motion-reduce:animate-none', text: t('running') };
    case 'done':
      if (verdict === 'pass') return { icon: CheckCircle2, cls: 'text-signal-pos', text: t('done · pass') };
      if (verdict === 'warn') return { icon: AlertTriangle, cls: 'text-signal-warn', text: t('done · warning') };
      if (verdict === 'fail') return { icon: XCircle, cls: 'text-signal-neg', text: t('done · fail') };
      if (verdict === 'review') return { icon: Eye, cls: 'text-accent', text: t('check the overlay') };
      return { icon: CheckCircle2, cls: 'text-ink-muted', text: t('done') };
    case 'failed':
      return { icon: XCircle, cls: 'text-signal-neg', text: t('error') };
    case 'skipped':
      return { icon: SkipForward, cls: 'text-ink-muted', text: t('skipped') };
    case 'not_applicable':
      return { icon: Ban, cls: 'text-ink-muted/60', text: t('not applicable') };
    case 'stale':
      return { icon: RotateCcw, cls: 'text-signal-warn', text: t('stale') };
    case 'locked':
      return { icon: Lock, cls: 'text-ink-muted', text: t('needs an earlier step') };
    case 'configured':
      return { icon: Settings2, cls: 'text-accent', text: t('configured') };
    default:
      return { icon: Circle, cls: 'text-ink-muted', text: t('ready') };
  }
}

function segmentClass(s: StepView): string {
  if (s.state !== 'done') return 'bg-line';
  if (s.verdict === 'pass') return 'bg-signal-pos';
  if (s.verdict === 'warn') return 'bg-signal-warn';
  if (s.verdict === 'review') return 'bg-accent/50';
  return 'bg-line';
}

interface Props {
  view: PipelineView;
  focus: string | null;
  onFocus: (id: string) => void;
  /** Which tab this map is in: its own lanes in full, the other tab as one link. */
  segment: 'preprocessing' | 'denoising';
}

export function PipelineMap({ view, focus, onFocus, segment }: Props) {
  const listRef = useRef<HTMLOListElement>(null);
  const lanes: Array<'structural' | 'functional' | 'denoising'> =
    segment === 'denoising' ? ['denoising'] : ['structural', 'functional'];
  const own = view.steps.filter((s) => lanes.includes(s.lane));
  const other = view.steps.filter((s) => !lanes.includes(s.lane) && s.state !== 'not_applicable' && !s.report_only);
  const order = [...own.map((s) => s.id), 'report'];
  const ownCount = own.filter((s) => s.state !== 'not_applicable' && !s.report_only);
  const ownDone = ownCount.filter((s) => s.state === 'done' || s.state === 'skipped').length;
  const otherDone = other.filter((s) => s.state === 'done' || s.state === 'skipped').length;
  const otherFirst = other.find((s) => ['ready', 'stale', 'failed', 'locked'].includes(s.state)) ?? other[0];

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = Math.max(0, order.indexOf(focus ?? order[0]));
    const next = order[Math.min(order.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    onFocus(next);
    const btn = listRef.current?.querySelector<HTMLButtonElement>(`[data-step="${next}"]`);
    btn?.focus();
  };

  const art = view.artifacts;

  return (
    <nav aria-label={t('Pipeline')} className="h-full overflow-y-auto py-4 pl-4 pr-3" onKeyDown={onKey}>
      <div className="mb-4 px-1">
        <div className="flex items-baseline justify-between">
          <span className="text-[11px] uppercase tracking-wider text-ink-muted font-semibold">{segment === 'denoising' ? t('Denoising') : t('Preprocessing')}</span>
          <span className="text-xs tabular-nums text-ink-muted">
            {ownDone}/{ownCount.length} {t('steps')}
          </span>
        </div>
        <div className="mt-2 h-1.5 rounded-full bg-line overflow-hidden" aria-hidden>
          <div
            className="h-full bg-accent motion-safe:transition-all motion-safe:duration-500"
            style={{ width: `${ownCount.length ? (100 * ownDone) / ownCount.length : 0}%` }}
          />
        </div>
      </div>
      <ol ref={listRef} className="space-y-5">
        {lanes.map((lane) => {
          const steps = view.steps.filter((s) => s.lane === lane);
          const na = steps.every((s) => s.state === 'not_applicable');
          const complete = view.lane_complete[lane];
          return (
            <li key={lane}>
              <div className="flex items-center justify-between px-1 mb-1.5">
                <span className={`text-[11px] uppercase tracking-wider font-semibold ${na ? 'text-ink-muted/60' : 'text-ink-muted'}`}>
                  {LANE_LABEL[lane]}
                </span>
                {complete && (
                  <span className="text-[11px] px-1.5 py-0.5 rounded-token bg-signal-pos-soft text-ink">{t('complete')}</span>
                )}
              </div>
              <ol className="relative">
                {steps.map((s, i) => {
                  const tone = nodeTone(s);
                  const Icon = tone.icon;
                  const isFocus = focus === s.id;
                  const isNext = view.next === s.id;
                  const meeting = MEETINGS.find((m) => m.after === s.id);
                  const offPath = !!s.record?.off_path;
                  const verdictText = s.state === 'done' && s.verdict ? VERDICT_COPY[s.verdict].label : STATE_LABEL[s.state];
                  return (
                    <li key={s.id} className="relative">
                      {i < steps.length - 1 && (
                        <span
                          aria-hidden
                          className={`absolute left-[15px] top-8 w-0.5 h-[calc(100%-18px)] rounded ${segmentClass(s)} motion-safe:transition-colors motion-safe:duration-500`}
                        />
                      )}
                      <button
                        data-step={s.id}
                        onClick={() => onFocus(s.id)}
                        aria-current={isFocus ? 'step' : undefined}
                        aria-label={`${STEP_COPY[s.id]?.short ?? s.title}, ${verdictText}`}
                        className={`relative w-full flex items-start gap-2.5 rounded-lg px-1.5 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          isFocus ? 'bg-accent-soft' : 'hover:bg-surface-3'
                        } ${s.state === 'not_applicable' ? 'opacity-60' : ''}`}
                      >
                        <span
                          className={`relative z-10 mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 border ${
                            isFocus ? 'border-accent' : s.state === 'stale' ? 'border-dashed border-signal-warn' : s.state === 'locked' ? 'border-dashed border-line' : 'border-line'
                          } ${isNext && !isFocus ? 'ring-2 ring-accent/40' : ''}`}
                        >
                          {isFocus && s.state === 'ready' ? (
                            <CircleDot size={14} className="text-accent" />
                          ) : (
                            <Icon size={14} className={tone.cls} />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="text-[11px] font-mono text-ink-muted">{s.id.toUpperCase()}</span>
                            <span className={`text-sm truncate ${isFocus ? 'text-accent-text font-medium' : 'text-ink'}`}>
                              {STEP_COPY[s.id]?.short ?? s.title}
                            </span>
                            {offPath && <GitBranch size={11} className="text-ink-muted" aria-label={t('off-path run exists')} />}
                          </span>
                          <span className="block text-[11px] text-ink-muted truncate">{tone.text}</span>
                        </span>
                      </button>
                      {meeting && s.state !== 'not_applicable' && (
                        <div
                          className={`ml-9 mb-1 mt-0.5 inline-flex items-center gap-1 rounded-token px-1.5 py-0.5 text-[11px] border motion-safe:transition-colors motion-safe:duration-500 ${
                            art[meeting.artifact]?.exists
                              ? 'border-accent/50 bg-accent-soft text-accent-text'
                              : 'border-dashed border-line text-ink-muted'
                          }`}
                          title={t('{label} → used by {to}', { label: t(meeting.label), to: meeting.to })}
                        >
                          {t(meeting.label)} → {meeting.to}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </li>
          );
        })}
        {other.length > 0 && otherFirst && (
          <li>
            <button onClick={() => onFocus(otherFirst.id)}
              className="w-full rounded-lg border border-dashed border-line px-2 py-2 text-left hover:bg-surface-3">
              <span className="block text-[11px] uppercase tracking-wider font-semibold text-ink-muted">
                {segment === 'denoising' ? t('Preprocessing') : t('Denoising')} · {otherDone}/{other.length}
              </span>
              <span className="block text-xs text-accent-text">{segment === 'denoising' ? t('Open in Preprocessing') : t('Open in Denoising')} →</span>
            </button>
          </li>
        )}
        <li>
          <button
            data-step="report"
            onClick={() => onFocus('report')}
            aria-current={focus === 'report' ? 'step' : undefined}
            className={`w-full flex items-center gap-2.5 rounded-lg px-1.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              focus === 'report' ? 'bg-accent-soft' : 'hover:bg-surface-3'
            }`}
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full border border-line bg-surface-2">
              <FileBarChart2 size={14} className="text-accent" />
            </span>
            <span>
              <span className="block text-sm text-ink">{t('Pipeline report')}</span>
              <span className="block text-[11px] text-ink-muted">
                {t('{pass} pass · {warn} warn · {fail} fail', { pass: view.summary.pass ?? 0, warn: view.summary.warn ?? 0, fail: view.summary.fail ?? 0 })}
              </span>
            </span>
          </button>
        </li>
      </ol>
    </nav>
  );
}
