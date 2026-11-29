import { useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, List, X } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { api } from '../../services/api';
import { workflowApi, type DetectPreview, type StepView } from '../../services/workflowApi';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { useWorkflow } from './useWorkflow';
import { PipelineMap } from './PipelineMap';
import { StepPanel } from './StepPanel';
import { ProceedBar } from './ProceedBar';
import { SkipDialog } from './StepDialogs';
import { StartScreen } from './StartScreen';
import { PipelineReport } from './PipelineReport';
import { basename } from './wizardCopy';
import { t as tr } from '../../i18n';

type Segment = 'preprocessing' | 'denoising';
type Params = Record<string, unknown>;

/** The settings a step's last run actually used, in the shape of its form. */
function lastRunParams(step: StepView): Params | null {
  const rp = step.record?.resolved_params as Params | undefined;
  if (!rp || step.record?.status !== 'done') return null;
  if (step.id === 'd1') return (rp.confounds as Params) ?? null;
  if (step.id === 'd2') return (rp.bandpass as Params) ?? null;
  if (step.id === 'd3') return (rp.outliers as Params) ?? null;
  return rp;
}

/** Did the user change a setting since the last run? Only keys the form edits count. */
function isDirty(step: StepView, draft: Params | undefined, defaults: Params): boolean {
  const ran = lastRunParams(step);
  if (!ran || !draft) return false;
  return Object.keys(draft).some((k) => {
    if (k.endsWith('_path') || k === 'seg_paths') return false;
    const was = k in ran ? ran[k] : defaults[k];
    return draft[k] !== undefined && JSON.stringify(draft[k]) !== JSON.stringify(was);
  });
}

/**
 * The installer-style wizard (docs/wizard/WIZARD-UX-SPEC.md): the pipeline map,
 * one step at a time, and a footer that always says what the next click does.
 * Preprocessing and Denoising each show their own segment of the same map.
 */
export function WizardShell({ segment, onClassic }: { segment: Segment; onClassic: () => void }) {
  const wf = useWorkflow();
  const { view, focus, setFocus } = wf;
  const setCurrentPage = useAppStore((s) => s.setCurrentPage);
  const addNotification = useAppStore((s) => s.addNotification);
  const [defaults, setDefaults] = useState<Record<string, Params>>({});
  const [drafts, setDrafts] = useState<Record<string, Params>>({});
  const [skipOpen, setSkipOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [preview, setPreview] = useState<DetectPreview | null>(null);
  const saveTimers = useRef<Record<string, number>>({});
  const mainRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    workflowApi.defaults().then((d) => setDefaults(d.params || {})).catch(() => undefined);
  }, []);

  // Drafts start from what the manifest holds (defaults + saved settings).
  useEffect(() => {
    if (!view) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const s of view.steps) if (!next[s.id]) next[s.id] = { ...s.params };
      return next;
    });
  }, [view]);
  useEffect(() => setDrafts({}), [wf.workDir]);
  useEffect(() => () => Object.values(saveTimers.current).forEach((t) => window.clearTimeout(t)), []);

  const inSegment = (id: string) => (segment === 'denoising' ? id.startsWith('d') : !id.startsWith('d'));

  // Each tab opens on its own segment: the next step to do there, else the first.
  useEffect(() => {
    if (!view) return;
    if (focus && (focus === 'report' || inSegment(focus))) return;
    const own = view.steps.filter((s) => inSegment(s.id) && s.state !== 'not_applicable');
    const nxt = own.find((s) => ['ready', 'stale', 'locked', 'failed'].includes(s.state));
    setFocus((nxt ?? own[0])?.id ?? 'report');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segment, view?.id]);

  useEffect(() => { mainRef.current?.scrollTo({ top: 0 }); }, [focus]);

  const step = view?.steps.find((s) => s.id === focus) ?? null;
  const dirty = useMemo(() => (step ? isDirty(step, drafts[step.id], defaults[step.id] ?? {}) : false), [step, drafts, defaults]);

  if (!wf.workDir || !view) {
    return (
      <div className="flex-1 overflow-auto bg-surface px-6">
        <div className="flex justify-end pt-3">
          <button data-tour="wizard-classic" onClick={onClassic} className="inline-flex items-center gap-1 text-xs text-ink-muted hover:text-ink"><List size={13} /> {tr('Classic step list (any file, any order)')}</button>
        </div>
        {wf.workDir && wf.loading ? <p className="py-10 text-center text-sm text-ink-muted">{tr('Opening the project…')}</p> : <StartScreen />}
        {wf.workDir && !wf.loading && wf.error && (
          <p className="text-center text-sm text-signal-neg">{wf.error} <button className="underline" onClick={() => void wf.close()}>{tr('Close this project')}</button></p>
        )}
      </div>
    );
  }

  const anotherRunning = !!view.running;

  const onDraft = (sid: string, patch: Params) => {
    const next = { ...(drafts[sid] || {}), ...patch };
    setDrafts((prev) => ({ ...prev, [sid]: next }));
    window.clearTimeout(saveTimers.current[sid]);
    saveTimers.current[sid] = window.setTimeout(() => { void wf.saveParams(sid, next); }, 600);
  };

  const runStep = async (sid: string, fallback?: string) => {
    await wf.run(sid, { params: drafts[sid], ...(fallback ? { fallback } : {}) });
  };

  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });

  // Steps of the other tab's segment are reached by an explicit link on the
  // map ("Open in Denoising →"), never by switching pages behind the user's back.
  const onFocus = (id: string) => {
    if (id !== 'report' && !inSegment(id)) {
      setFocus(id);
      setCurrentPage(id.startsWith('d') ? 'denoising' : 'preprocessing');
      return;
    }
    setFocus(id);
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-surface">
      <header className="flex items-center justify-between gap-4 border-b border-line bg-surface-2 px-5 py-2.5">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-ink">{segment === 'denoising' ? tr('Denoising') : tr('Preprocessing')}</h1>
          <p className="truncate text-xs text-ink-muted" title={view.work_dir}>
            {tr('Project')}{' '}<b className="font-medium text-ink">{basename(view.work_dir)}</b> {tr('· originals untouched in input/')}
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <button onClick={() => void api.showInFolder(view.work_dir)} className="inline-flex items-center gap-1 text-ink-muted hover:text-ink"><FolderOpen size={13} /> {tr('Show in folder')}</button>
          <button data-tour="wizard-classic" onClick={onClassic} title={tr('Run any step on any file, in any order — without guidance')} className="inline-flex items-center gap-1 text-ink-muted hover:text-ink"><List size={13} /> {tr('Classic mode')}</button>
          <button onClick={() => setCloseOpen(true)} className="inline-flex items-center gap-1 text-ink-muted hover:text-ink"><X size={13} /> {tr('Close project…')}</button>
        </div>
      </header>
      {wf.error && <p className="border-b border-signal-neg bg-signal-neg-soft px-5 py-1.5 text-sm text-ink" role="alert">{wf.error}</p>}
      <div className="flex min-h-0 flex-1">
        <aside data-tour="wizard-map" className="w-[260px] shrink-0 border-r border-line bg-surface-2 max-lg:w-[210px]">
          <PipelineMap view={view} focus={focus} onFocus={onFocus} segment={segment} />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={mainRef} data-tour="wizard-step" className="flex-1 overflow-y-auto px-6 py-5">
            {focus === 'report' || !step ? (
              <PipelineReport view={view} onFocus={onFocus} />
            ) : (
              <StepPanel
                view={view}
                step={step}
                draft={drafts[step.id] ?? step.params}
                defaults={defaults[step.id] ?? {}}
                drafts={{ d1: drafts.d1 ?? {}, d2: drafts.d2 ?? {}, d3: drafts.d3 ?? {} }}
                onDraft={(p) => onDraft(step.id, p)}
                task={wf.task}
                busy={step.state === 'running'}
                dirty={dirty}
                anotherRunning={anotherRunning && step.state !== 'running'}
                workDir={view.work_dir}
                onFocus={onFocus}
                onRun={(id) => runStep(id)}
                onFallback={async (id, fb) => { await wf.fallback(id, fb); }}
                onAttest={(a) => wf.attest(step.id, a)}
                onAcknowledge={(r) => wf.acknowledge(step.id, r)}
                preview={preview}
                onPreview={setPreview}
                onNotify={(m) => addNotification('error', m)}
              />
            )}
          </div>
          {step && focus !== 'report' && (
            <ProceedBar
              view={view}
              step={step}
              task={wf.task}
              dirty={dirty}
              anotherRunning={anotherRunning && step.state !== 'running'}
              onFocus={onFocus}
              onRun={() => runStep(step.id)}
              onSkip={() => setSkipOpen(true)}
              onReview={() => scrollTo('sec-Quality')}
              onFix={() => {
                const b = step.blocked_by?.[0];
                const prod = b?.producer && view.steps.find((s) => s.id === b.producer);
                if (prod && prod.state !== 'locked' && prod.state !== 'not_applicable') runStep(prod.id);
                else if (prod) onFocus(prod.id);
              }}
            />
          )}
        </div>
      </div>
      {step && (
        <SkipDialog step={step} open={skipOpen} onCancel={() => setSkipOpen(false)}
          onSkip={async (code, text) => { setSkipOpen(false); await wf.skip(step.id, code, text); }} />
      )}
      <ConfirmDialog
        open={closeOpen}
        title={tr('Close “{v}”?', { v: basename(view.work_dir) })}
        message={tr('Everything stays in the project folder — scans, outputs, notebook and report. Reopen it from Setup at any time. To start a new pipeline, create a new project in Setup.')}
        confirmLabel={tr('Close project')}
        cancelLabel={tr('Keep working')}
        onCancel={() => setCloseOpen(false)}
        onConfirm={() => { setCloseOpen(false); void wf.close().then(() => setCurrentPage('upload')); }}
      />
      <div className="sr-only" aria-live="polite">{wf.announce}</div>
    </div>
  );
}
