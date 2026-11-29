import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Brain, FolderOpen, FolderPlus, History, Loader2, Play, Waves, X } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { api } from '../../services/api';
import { workflowApi, type ProjectSummary } from '../../services/workflowApi';
import { usePersistentState } from '../../stores/uiStateStore';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { Term } from '../common/Term';
import { useWorkflow } from '../wizard/useWorkflow';
import { describe, useScanInfo } from './scanInfo';
import type { DatasetFile } from '../../types';
import { t, tn } from '../../i18n';

const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;
const NONE = '__none__';

/** A name for the project folder, from the scans' BIDS subject if there is one. */
function suggestName(paths: string[]): string {
  for (const p of paths) {
    const m = base(p).match(/sub-[A-Za-z0-9]+/);
    if (m) return m[0];
  }
  const d = new Date();
  return `project-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function ago(ts: number): string {
  const s = Date.now() / 1000 - ts;
  if (s < 3600) return t('{n} min ago', { n: Math.max(1, Math.round(s / 60)) });
  if (s < 86400) return t('{n} h ago', { n: Math.round(s / 3600) });
  return t('{n} d ago', { n: Math.round(s / 86400) });
}

export function OpenProjectCard() {
  const wf = useWorkflow();
  const setCurrentPage = useAppStore((s) => s.setCurrentPage);
  const [confirm, setConfirm] = useState(false);
  if (!wf.workDir) return null;
  const v = wf.view;
  return (
    <section aria-labelledby="proj-h" className="rounded-xl border border-accent bg-accent-soft p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-accent-text">{t('Open project')}</p>
          <h3 id="proj-h" className="truncate text-lg font-semibold text-ink">{base(wf.workDir)}</h3>
          <p className="truncate font-mono text-xs text-ink-muted" title={wf.workDir}>{wf.workDir}</p>
          {v && (
            <p className="mt-1 text-sm text-ink">
              {t('{done} of {total} steps done', { done: v.progress.done, total: v.progress.total })}
              {v.summary.warn ? ` · ${tn(v.summary.warn, ['{n} warning', '{n} warnings'], ['{n} ostrzeżenie', '{n} ostrzeżenia', '{n} ostrzeżeń'])}` : ''}
              {v.summary.fail ? ` · ${tn(v.summary.fail, ['{n} failed check', '{n} failed checks'], ['{n} niezaliczona kontrola', '{n} niezaliczone kontrole', '{n} niezaliczonych kontroli'])}` : ''}
              {' · '}T1 {v.artifacts.t1 ? base(v.artifacts.t1.path) : t('none')} · BOLD {v.artifacts.bold ? base(v.artifacts.bold.path) : t('none')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => void api.showInFolder(wf.workDir!)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-sm text-ink hover:bg-surface-3">
            <FolderOpen size={14} /> {t('Show in folder')}
          </button>
          <button onClick={() => setConfirm(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-sm text-ink hover:bg-surface-3">
            <X size={14} /> {t('Close project')}
          </button>
          <button onClick={() => setCurrentPage(v?.next?.startsWith('d') ? 'denoising' : 'preprocessing')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-on-accent hover:opacity-90">
            {t('Continue')}{' '}<ArrowRight size={14} />
          </button>
        </div>
      </div>
      <ConfirmDialog
        open={confirm}
        title={t('Close “{v}”?', { v: base(wf.workDir) })}
        message={t('Everything stays in its folder — scans, outputs, notebook and report. You can open it again from Setup at any time.')}
        confirmLabel={t('Close project')}
        cancelLabel={t('Keep it open')}
        onCancel={() => setConfirm(false)}
        onConfirm={() => { setConfirm(false); void wf.close(); }}
      />
    </section>
  );
}

export function RecentProjects() {
  const wf = useWorkflow();
  const setCurrentPage = useAppStore((s) => s.setCurrentPage);
  const connected = useAppStore((s) => s.backendStatus.connected);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  useEffect(() => {
    if (!connected) return;
    workflowApi.recent().then((r) => setProjects(r.projects ?? [])).catch(() => setProjects([]));
  }, [connected, wf.workDir]);

  const openDir = async (dir: string) => {
    const v = await wf.open(dir);
    if (v) setCurrentPage(v.next?.startsWith('d') ? 'denoising' : 'preprocessing');
  };
  const browse = async () => {
    const dir = await api.pickFolder();
    if (dir) await openDir(dir);
  };

  return (
    <section aria-labelledby="recent-h" className="rounded-xl border border-line bg-surface-2">
      <header className="flex items-center justify-between gap-2 border-b border-line px-5 py-3">
        <h3 id="recent-h" className="flex items-center gap-2 text-sm font-semibold text-ink"><History size={15} className="text-accent" /> {t('Open a project')}</h3>
        <button onClick={browse} disabled={!connected} className="text-xs text-accent-text hover:underline disabled:opacity-50">{t('Open a folder…')}</button>
      </header>
      {projects.length === 0 ? (
        <p className="px-5 py-4 text-sm text-ink-muted">{t('No projects yet. A project is a folder Niarb creates for one pipeline run.')}</p>
      ) : (
        <ul className="divide-y divide-line-soft">
          {projects.slice(0, 6).map((p) => (
            <li key={p.work_dir}>
              <button onClick={() => void openDir(p.work_dir)} disabled={wf.loading || p.work_dir === wf.workDir}
                className="flex w-full items-center gap-3 px-5 py-2.5 text-left hover:bg-surface-3 disabled:opacity-60">
                <FolderOpen size={16} className="shrink-0 text-accent" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{p.name}{p.work_dir === wf.workDir ? t(' (open)') : ''}</span>
                  <span className="block truncate text-xs text-ink-muted">
                    {p.progress.done}/{p.progress.total} {t('steps')} · {[p.has_t1 && 'T1', p.has_bold && 'BOLD'].filter(Boolean).join(' + ')} · {ago(p.modified)}
                  </span>
                </span>
                <ArrowRight size={14} className="text-ink-muted" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// A stable empty list: a selector returning a fresh [] re-renders forever (React #185).
const NO_FILES: DatasetFile[] = [];

/** Steps 2–3 of Setup: which scan plays which role, and where the project lives. */
export function NewProjectForm({ preset }: { preset: { t1: string | null; bold: string | null; n: number } }) {
  const wf = useWorkflow();
  const files = useAppStore((s) => s.dataset?.files) ?? NO_FILES;
  const setCurrentPage = useAppStore((s) => s.setCurrentPage);
  const paths = files.filter((f) => f.serverPath).map((f) => f.serverPath!);
  const infos = useScanInfo(paths);
  // null = the user has not chosen yet (auto-pick allowed); NONE = chose "none".
  const [t1, setT1] = usePersistentState<string | null>('setup.t1', null);
  const [bold, setBold] = usePersistentState<string | null>('setup.bold', null);
  const [name, setName] = usePersistentState<string>('setup.name', '');
  const [parent, setParent] = usePersistentState<string>('setup.parent', '~/niarb-output/projects');

  const t1s = paths.filter((p) => infos[p]?.kind === 't1');
  const bolds = paths.filter((p) => infos[p]?.kind === 'bold');

  // A role pointing at a scan that is no longer in the list is cleared (CR-8).
  useEffect(() => {
    if (t1 && t1 !== NONE && !paths.includes(t1)) setT1(null);
    if (bold && bold !== NONE && !paths.includes(bold)) setBold(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paths.join('\n')]);
  // Auto-pick only while the user has made no choice.
  useEffect(() => {
    if (t1 === null && t1s.length) setT1(t1s[0]);
    if (bold === null && bolds.length) setBold(bolds[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t1s.join('\n'), bolds.join('\n')]);
  // The sample button decides for the user — it is what they asked for.
  useEffect(() => {
    if (!preset.n) return;
    if (preset.t1) setT1(preset.t1);
    if (preset.bold) setBold(preset.bold);
    setName('ds000003-sub-01');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset.n]);

  const chosenT1 = t1 && t1 !== NONE ? t1 : null;
  const chosenBold = bold && bold !== NONE ? bold : null;
  const suggested = useMemo(() => suggestName([chosenBold, chosenT1].filter(Boolean) as string[]), [chosenBold, chosenT1]);
  const projectName = (name || suggested).replace(/[^A-Za-z0-9._-]+/g, '-');
  const folder = `${parent.replace(/[\\/]+$/, '')}/${projectName}`;

  const create = async () => {
    const v = await wf.init({ work_dir: folder, t1_path: chosenT1, bold_path: chosenBold, subject: projectName });
    if (v) setCurrentPage('preprocessing');
  };

  const role = (kind: 't1' | 'bold', value: string | null, set: (v: string) => void, list: string[], title: string, help: string, Icon: typeof Brain) => (
    <fieldset className="rounded-lg border border-line p-3">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-medium text-ink"><Icon size={14} className="text-accent" /> {title}</legend>
      <p className="mb-1.5 text-xs text-ink-muted">{help}</p>
      {list.map((p) => (
        <label key={p} className={`flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 ${value === p ? 'bg-accent-soft' : 'hover:bg-surface-3'}`}>
          <input type="radio" name={kind} checked={value === p} onChange={() => set(p)} className="mt-1 accent-accent" />
          <span className="min-w-0">
            <span className="block truncate text-sm text-ink">{base(p)}</span>
            {infos[p] && <span className="block text-[11px] text-ink-muted">{describe(infos[p]!)}</span>}
          </span>
        </label>
      ))}
      <label className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 ${value === NONE ? 'bg-accent-soft' : 'hover:bg-surface-3'}`}>
        <input type="radio" name={kind} checked={value === NONE} onChange={() => set(NONE)} className="accent-accent" />
        <span className="text-sm text-ink-muted">{kind === 't1' ? t('None — functional path only') : t('None — structural path only')}</span>
      </label>
    </fieldset>
  );

  return (
    <section aria-labelledby="new-h" className="rounded-xl border border-line bg-surface-2">
      <header className="border-b border-line px-5 py-3">
        <h3 id="new-h" className="flex items-center gap-2 text-sm font-semibold text-ink"><FolderPlus size={15} className="text-accent" /> {t('New project')}</h3>
        <p className="text-xs text-ink-muted">{t('One')}{' '}<Term id="working_folder">{t('project folder')}</Term>{' '}{t('per participant and run. Roles are detected from each scan’s header.')}</p>
      </header>
      <div className="space-y-4 p-5">
        {paths.length === 0 ? (
          <p className="text-sm text-ink-muted">{t('Open a T1 and a functional run above — or try the sample — to start a project.')}</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {role('t1', t1, setT1, t1s, t('Anatomical scan (T1)'), t('A 3D T1-weighted image of the same person.'), Brain)}
            {role('bold', bold, setBold, bolds, t('Functional run (BOLD)'), t('A 4D resting-state or task run.'), Waves)}
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_2fr]">
          <label className="block text-sm text-ink">{t('Project name')}
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={suggested}
              className="mt-1 w-full rounded-token border border-line bg-surface px-2 py-1.5 text-sm" />
          </label>
          <label className="block text-sm text-ink">{t('Location')}
            <span className="mt-1 flex gap-2">
              <input value={parent} onChange={(e) => setParent(e.target.value)} aria-label={t('Folder the project is created in')}
                className="min-w-0 flex-1 rounded-token border border-line bg-surface px-2 py-1.5 font-mono text-sm" />
              <button type="button" onClick={async () => { const p = await api.pickFolder(); if (p) setParent(p); }}
                className="rounded-lg border border-line px-3 text-sm text-ink hover:bg-surface-3">{t('Choose…')}</button>
            </span>
          </label>
        </div>
        <p className="font-mono text-xs text-ink-muted">{folder}/ — input/ · output/ · report/</p>
        {wf.error && <p className="text-sm text-signal-neg" role="alert">{wf.error}</p>}
        <div className="flex justify-end">
          <button onClick={create} disabled={wf.loading || (!chosenT1 && !chosenBold)}
            className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-40">
            {wf.loading ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
            {t('Create the project and start')}
          </button>
        </div>
      </div>
    </section>
  );
}
