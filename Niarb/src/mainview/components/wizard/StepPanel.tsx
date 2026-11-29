import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Columns2, Copy, Eye, FileText, FolderOpen, GitBranch, Loader2, RotateCcw } from 'lucide-react';
import type { DetectPreview, PipelineView, StepView, WorkflowTask } from '../../services/workflowApi';
import { api } from '../../services/api';
import { Term } from '../common/Term';
import { LANE_LABEL, STATE_LABEL, STEP_COPY, basename } from './wizardCopy';
import { ParamsForm } from './ParamsForm';
import { MaskEditor } from './MaskEditor';
import { OutputCompare } from './OutputCompare';
import { QcSection } from './QcSection';
import { BlockedPanel, StaleBanner } from './StepDialogs';
import { BandInfo, DofSummary, ScrubPreview, ScrubReview } from './DenoisePanels';
import { compareInViewer, openInViewer } from './viewerBridge';
import { nodeTone } from './PipelineMap';
import { t, tb } from '../../i18n';

export const SECTIONS = ['About', 'Settings', 'Input', 'Result', 'Quality'] as const;

function Section({ id, title, children, action }: { id: string; title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-16">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 id={`${id}-h`} className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Eye = open in the viewer; folder = show in the file manager. */
function FileActions({ path, onOpen }: { path: string; onOpen?: () => void }) {
  return (
    <span className="flex items-center gap-0.5">
      {onOpen && path.endsWith('.nii.gz') && (
        <button onClick={onOpen} aria-label={t('Open {v} in the viewer', { v: basename(path) })} title={t('Open in the viewer')}
          className="rounded p-1 text-ink-muted hover:bg-accent-soft hover:text-accent-text"><Eye size={14} /></button>
      )}
      <button onClick={() => void api.showInFolder(path)} aria-label={t('Show {v} in its folder', { v: basename(path) })} title={t('Show in folder')}
        className="rounded p-1 text-ink-muted hover:bg-surface-3 hover:text-ink"><FolderOpen size={14} /></button>
      <button onClick={() => navigator.clipboard?.writeText(path)} aria-label={t('Copy the path')} title={t('Copy the path')}
        className="rounded p-1 text-ink-muted hover:bg-surface-3 hover:text-ink"><Copy size={13} /></button>
    </span>
  );
}

interface Props {
  view: PipelineView;
  step: StepView;
  draft: Record<string, unknown>;
  defaults: Record<string, unknown>;
  drafts: Record<string, Record<string, unknown>>;
  onDraft: (patch: Record<string, unknown>) => void;
  task: WorkflowTask | null;
  busy: boolean;
  dirty: boolean;
  anotherRunning: boolean;
  workDir: string;
  onFocus: (id: string) => void;
  onRun: (id: string, fallback?: string) => void;
  onFallback: (id: string, fb: string) => void;
  onAttest: (answer: 'match' | 'mismatch') => void;
  onAcknowledge: (reason: string) => void;
  preview: DetectPreview | null;
  onPreview: (p: DetectPreview | null) => void;
  onNotify: (msg: string) => void;
}

export function StepPanel(props: Props) {
  const { view, step, draft, defaults, drafts, onDraft, task, busy, workDir } = props;
  const copy = STEP_COPY[step.id];
  const rec = step.record;
  const headRef = useRef<HTMLHeadingElement>(null);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const laneSteps = view.steps.filter((s) => s.lane === step.lane);
  const position = laneSteps.findIndex((s) => s.id === step.id) + 1;
  const tone = nodeTone(step);
  const inputReq = step.requirements.find((r) => r.role === 'input');
  const inputArt = inputReq && view.artifacts[inputReq.artifact];
  const isDenoise = step.lane === 'denoising';
  const done = !!rec && rec.status === 'done';
  const mainOut = done ? rec!.outputs.find((o) => o.kind === 'main') : undefined;

  useEffect(() => {
    headRef.current?.focus();
    setLimitsOpen(false);
  }, [step.id]);

  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });

  const open = async (path: string, overlays: Parameters<typeof openInViewer>[2] = []) => {
    const ok = await openInViewer(path, step.id, overlays);
    if (!ok) props.onNotify(t('The file could not be opened — the analysis engine may not be responding.'));
  };
  const compare = async () => {
    if (!rec || !mainOut) return;
    const ok = await compareInViewer(rec.input.path, mainOut.path, step.id);
    if (!ok) props.onNotify(t('The files could not be opened — the analysis engine may not be responding.'));
  };

  const settings = (() => {
    if (step.id === 's2') {
      return <MaskEditor filePath={inputArt?.path ?? null} params={draft} onParams={onDraft} disabled={busy} />;
    }
    return (
      <div className="space-y-3">
        <ParamsForm specs={copy?.params ?? []} values={draft} defaults={defaults} onChange={onDraft} disabled={busy} />
        {step.id === 'd1' && !view.artifacts.motion_tsv?.exists && (
          <p className="text-xs text-signal-warn">{t('No motion parameters yet —')}{' '}<button className="underline" onClick={() => props.onFocus('f1')}>{t('run F1 Realignment')}</button>{t(' to use motion regressors.')}</p>
        )}
        {step.id === 'd1' && !view.artifacts.seg_wm_mni?.exists && (
          <p className="text-xs text-ink-muted">{t('White-matter and CSF signals need S3 Segmentation and S4 Normalisation, with the run in MNI space (F3).')}</p>
        )}
        {step.id === 'd2' && <BandInfo d2={draft} tr={props.preview?.tr_s ?? null} n={props.preview?.n_volumes ?? null} />}
        {step.id === 'd3' && <ScrubPreview workDir={workDir} d3={draft} onPreview={props.onPreview} />}
        {isDenoise && <DofSummary view={view} d1={drafts.d1} d2={drafts.d2} d3={drafts.d3} preview={props.preview} upTo={step.id} />}
      </div>
    );
  })();

  const running = step.state === 'running';
  const rerunButton = done && !step.report_only ? (
    <button onClick={() => props.onRun(step.id)} disabled={busy || props.anotherRunning}
      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium disabled:opacity-40 ${props.dirty ? 'bg-accent text-on-accent' : 'border border-line text-ink hover:bg-surface-3'}`}>
      <RotateCcw size={12} /> {props.dirty ? t('Re-run with these settings') : t('Re-run')}
    </button>
  ) : null;

  return (
    <article className="mx-auto max-w-5xl space-y-6 pb-8">
      {/* ---- header */}
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
          <span>{LANE_LABEL[step.lane]} · {t('step {i} of {n}', { i: position, n: laneSteps.length })}</span>
          <span aria-hidden>·</span>
          <span>{copy?.timeNote}</span>
          {rec?.off_path && <span className="inline-flex items-center gap-1"><GitBranch size={11} /> {t('off-path run')}</span>}
          {rec?.fallback && <span className="rounded-token bg-signal-warn-soft px-1.5 text-ink">{t('fallback:')}{' '}{rec.fallback}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <h2 ref={headRef} tabIndex={-1} className="text-xl font-semibold text-ink focus:outline-none">
            <span className="mr-2 font-mono text-sm text-ink-muted">{step.id.toUpperCase()}</span>{tb(step.title)}
          </h2>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-xs text-ink">
            <tone.icon size={12} className={tone.cls} /> {step.state === 'done' ? tone.text : STATE_LABEL[step.state]}
          </span>
        </div>
        <nav aria-label={t('Sections of this step')} className="sticky top-0 z-10 -mx-1 flex gap-1 bg-surface/95 py-1.5 backdrop-blur">
          {SECTIONS.filter((s) => !(step.report_only && s === 'Settings')).map((s, i) => {
            const locked = (s === 'Result' || s === 'Quality') && !done;
            return (
              <button key={s} onClick={() => scrollTo(`sec-${s}`)} disabled={locked}
                className="rounded-token px-2 py-1 text-xs text-ink-muted hover:bg-surface-3 hover:text-ink disabled:opacity-40">
                {i + 1} {t(s)}
              </button>
            );
          })}
        </nav>
      </header>

      <StaleBanner step={step} onRerun={() => props.onRun(step.id)} />
      {step.state === 'not_applicable' && <p className="rounded-lg border border-line bg-surface-3 p-3 text-sm text-ink">{tb(step.reason)}</p>}
      {step.state === 'failed' && (
        <p className="rounded-lg border border-signal-neg bg-signal-neg-soft p-3 text-sm text-ink" role="alert">
          {t('{name} stopped: {error}', { name: copy?.short ?? step.id, error: tb(step.error) })}
        </p>
      )}
      {step.state === 'skipped' && <p className="rounded-lg border border-line bg-surface-3 p-3 text-sm text-ink">{t('Skipped:')}{' '}{tb(step.reason || rec?.skip?.text)}</p>}

      {/* ---- 1 about */}
      <Section id="sec-About" title={t('About')}>
        <p className="text-[15px] leading-relaxed text-ink">
          {copy?.term && <><Term id={copy.term} />{' — '}</>}{copy?.about}
        </p>
        <p className="mt-1.5 text-sm text-ink"><b>{t('What should happen:')}</b> {copy?.shouldHappen}</p>
        <p className="mt-1 text-xs text-ink-muted">
          {copy?.cite}
          {rec?.limitations && rec.limitations.length > 0 && (
            <>
              {' · '}
              <button onClick={() => setLimitsOpen(!limitsOpen)} className="text-accent-text hover:underline" aria-expanded={limitsOpen}>
                {limitsOpen ? t('hide') : t('limits of this step')}
              </button>
            </>
          )}
        </p>
        {limitsOpen && <ul className="mt-1 list-disc pl-5 text-sm text-ink-muted">{rec!.limitations.map((l) => <li key={l}>{tb(l)}</li>)}</ul>}
      </Section>

      {step.state === 'locked' && (
        <BlockedPanel step={step} view={view} busy={busy}
          onRunProducer={(id) => {
            const p = view.steps.find((s) => s.id === id);
            if (p && p.state !== 'locked') props.onRun(id);
            else props.onFocus(id);
          }}
          onFallback={(fb) => props.onFallback(step.id, fb)} />
      )}

      {/* ---- 2 settings */}
      {!step.report_only && (
        <Section id="sec-Settings" title={step.id === 's2' ? t('Settings — check the mask before it is applied') : t('Settings')} action={rerunButton}>
          {settings}
        </Section>
      )}

      {/* ---- 3 input */}
      <Section id="sec-Input" title={t('Input')}>
        {inputArt ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface-2 px-3 py-2">
            <FileText size={16} className="text-accent" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-sm text-ink" title={inputArt.path}>{basename(inputArt.path)}</div>
              <div className="text-xs text-ink-muted">
                {tb(inputArt.label)} ← {inputArt.step === 'start' ? t('your original (copied to input/)') : `${inputArt.step.toUpperCase()} ${STEP_COPY[inputArt.step]?.short ?? ''}`}
              </div>
            </div>
            <FileActions path={inputArt.path} onOpen={() => open(inputArt.path)} />
          </div>
        ) : (
          <p className="text-sm text-ink-muted">{t('No input yet — see above for what this step needs.')}</p>
        )}
        {inputReq && inputReq.met && inputReq.preferred_met === false && (
          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-ink">
            <AlertTriangle size={12} className="text-signal-warn" />
            {t('The preferred input does not exist yet, so this runs on the {label}.', { label: tb(inputArt?.label) })}
            {step.id === 's2' && t(' Without bias correction the automatic mask may have holes in darker regions.')}
            {step.id === 'f4' && t(' The kernel is then defined in native, not template, space.')}
          </p>
        )}
        {running && task && (
          <div className="mt-3" aria-live="polite">
            <div className="flex items-center justify-between text-xs text-ink-muted">
              <span className="flex items-center gap-1.5"><Loader2 size={12} className="animate-spin motion-reduce:animate-none" />{tb(task.message)}</span>
              <span className="tabular-nums">{Math.round(task.progress * 100)}%</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line">
              <div className="h-full bg-accent motion-safe:transition-all" style={{ width: `${task.progress * 100}%` }} />
            </div>
          </div>
        )}
      </Section>

      {/* ---- 4 result */}
      {done && (
        <Section id="sec-Result" title={t('Result — input vs output')}>
          {mainOut && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <button onClick={() => open(mainOut.path)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-on-accent hover:opacity-90">
                <Eye size={14} /> {t('Open the output in the viewer')}
              </button>
              <button onClick={compare}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface-3">
                <Columns2 size={14} /> {t('Compare input and output in the viewer')}
              </button>
            </div>
          )}
          {!step.report_only && (
            <OutputCompare record={rec!} alignment={['f2', 'f3', 's4'].includes(step.id)}
              referenceLabel={step.id === 'f2' ? t('brain-extracted T1') : t('MNI152 template')} />
          )}
          {step.id === 'd3' && <div className="mt-3"><ScrubReview record={rec!} /></div>}
          <div className="mt-3 space-y-1.5 text-sm">
            {rec!.note && <p className="text-ink">{tb(rec!.note)}</p>}
            {rec!.changed && (
              <p className="text-xs text-ink-muted">
                {t('Proof the data changed:')}{' '}<span className="font-mono">{rec!.changed.metric} = {Number(rec!.changed.value).toPrecision(4)}</span>
              </p>
            )}
            {rec!.warnings?.map((w) => <p key={w} className="text-xs text-ink-muted">• {tb(w)}</p>)}
          </div>
          {rec!.outputs.length > 0 && (
            <ul className="mt-3 divide-y divide-line-soft rounded-lg border border-line bg-surface-2 text-xs">
              {rec!.outputs.map((o) => (
                <li key={o.path} className="flex flex-wrap items-center gap-2 px-3 py-1">
                  <span className="w-28 shrink-0 text-ink-muted">{o.kind === 'main' ? t('output') : tb(o.kind.replace(/_/g, ' '))}{o.tissue ? ` · ${o.tissue}` : ''}</span>
                  <button onClick={() => void api.showInFolder(o.path)} className="min-w-0 flex-1 truncate text-left font-mono text-ink hover:underline" title={t('{path} — show in folder', { path: o.path })}>
                    {basename(o.path)}
                  </button>
                  <FileActions path={o.path} onOpen={() => (o.kind === 'main'
                    ? open(o.path)
                    : open(rec!.input.path, [{ path: o.path, kind: o.kind.includes('mask') ? 'mask' : 'statmap', label: basename(o.path) }]))} />
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1.5 text-[11px] text-ink-muted">
            {rec!.function} · {t('{s} s · recorded in the notebook', { s: rec!.duration_s })}
          </p>
        </Section>
      )}

      {/* ---- 5 quality */}
      {done && (
        <Section id="sec-Quality" title={t('Quality')}>
          <QcSection step={step} onAttest={props.onAttest} onAcknowledge={props.onAcknowledge}
            onAdjust={() => scrollTo(step.report_only ? 'sec-About' : 'sec-Settings')} />
        </Section>
      )}
    </article>
  );
}
