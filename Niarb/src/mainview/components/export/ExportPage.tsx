import { useState } from 'react';
import { Eye, FileCode2, FileText, FolderOpen, Loader2, Package, Terminal } from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { useAppStore } from '../../stores/appStore';
import { useWorkflowStore } from '../../stores/workflowStore';
import { api } from '../../services/api';
import { ENGINE_DOWN_MESSAGE } from '../../services/engine';
import { openInViewer } from '../wizard/viewerBridge';
import { N_, t } from '../../i18n';

const SECTIONS = [
  { id: 'pipeline', label: N_('Pipeline summary and methods'), help: N_('Every step with its quality verdict, the methods paragraph, the original files and software versions.') },
  { id: 'record', label: N_('Record of every step'), help: N_('Each step with its figures, tables and notes, in the order it ran.') },
  { id: 'code', label: N_('The code behind each step'), help: N_('Collapsed under each step; for readers who want to rerun it.') },
] as const;

const NAMES: Record<string, { title: string; icon: typeof FileText; what: string }> = {
  report: { title: N_('Results report'), icon: FileText, what: N_('HTML — open in any browser, print to PDF') },
  notebook: { title: N_('Jupyter notebook'), icon: FileCode2, what: N_('rerun cell by cell') },
  script: { title: N_('Python script'), icon: FileCode2, what: N_('rerun the whole session') },
  log: { title: N_('Readable log'), icon: Terminal, what: 'Markdown' },
};

const mb = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);
const base = (p: string) => p.split(/[\\/]/).pop() || p;

/**
 * Export: the project's results report (one self-contained HTML file built
 * from the notebook and the pipeline manifest), the notebook and scripts, and
 * the maps the pipeline wrote (code review CR-5, design D-29/D-30).
 */
export function ExportPage() {
  const { backendStatus, addNotification } = useAppStore();
  const workDir = useWorkflowStore((s) => s.workDir);
  const view = useWorkflowStore((s) => s.view);
  const [sections, setSections] = useState<string[]>(['pipeline', 'record', 'code']);
  const [busy, setBusy] = useState(false);
  const [written, setWritten] = useState<{ folder: string; files: Record<string, { path: string; size: number }> } | null>(null);

  const write = async () => {
    setBusy(true);
    try {
      setWritten(await api.writeReport(sections));
    } catch (e) {
      addNotification('error', e instanceof Error ? e.message : t(ENGINE_DOWN_MESSAGE));
    } finally {
      setBusy(false);
    }
  };

  const maps = Object.entries(view?.artifacts ?? {}).filter(([k, a]) => a.exists && a.step !== 'start' && k !== 'bold_nr');

  return (
    <PageLayout title={t('Export')} subtitle={workDir ? t('Everything goes into the project folder: {workDir}', { workDir }) : t('Write the results report and the reproducible notebook.')}>
      <div className="mx-auto max-w-4xl space-y-5">
        {!backendStatus.connected && (
          <p className="rounded-lg border border-signal-warn bg-signal-warn-soft px-4 py-2 text-sm text-ink">{t(ENGINE_DOWN_MESSAGE)}</p>
        )}

        <section aria-labelledby="rep-h" className="rounded-xl border border-line bg-surface-2">
          <header className="border-b border-line px-5 py-3">
            <h3 id="rep-h" className="flex items-center gap-2 text-sm font-semibold text-ink"><FileText size={15} className="text-accent" /> {t('Results report')}</h3>
            <p className="text-xs text-ink-muted">
              {t('One HTML file with every step, figure and verdict — readable offline, ready to send or print to PDF. Written with the notebook, the Python script and a readable log')}{workDir ? t(' into the project’s report/ folder') : ''}.
            </p>
          </header>
          <div className="space-y-3 p-5">
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm text-ink">{t('Include')}</legend>
              {SECTIONS.map((s) => (
                <label key={s.id} className="flex cursor-pointer items-start gap-2">
                  <input type="checkbox" className="mt-1 accent-accent" checked={sections.includes(s.id)}
                    onChange={(e) => setSections(e.target.checked ? [...sections, s.id] : sections.filter((x) => x !== s.id))} />
                  <span>
                    <span className="block text-sm text-ink">{t(s.label)}</span>
                    <span className="block text-xs text-ink-muted">{t(s.help)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {!workDir && (
              <p className="text-xs text-ink-muted">{t('No project is open, so the files go to Niarb’s exports folder.')}</p>
            )}
            <button onClick={() => void write()} disabled={busy || !backendStatus.connected || sections.length === 0}
              className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-40">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <FileText size={15} />} {t('Write the report')}
            </button>

            {written && (
              <div className="rounded-lg border border-signal-pos bg-signal-pos-soft p-3" role="status">
                <p className="text-sm text-ink">
                  {t('Written to')}{' '}<span className="font-mono">{written.folder}</span>
                </p>
                <ul className="mt-2 divide-y divide-line-soft rounded-lg border border-line bg-surface-2">
                  {Object.entries(written.files).map(([k, f]) => {
                    const n = NAMES[k] ?? { title: k, icon: FileText, what: '' };
                    return (
                      <li key={k} className="flex items-center gap-3 px-3 py-2">
                        <n.icon size={15} className="shrink-0 text-accent" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm text-ink">{t(n.title)} <span className="text-xs text-ink-muted">· {t(n.what)}</span></span>
                          <span className="block truncate font-mono text-xs text-ink-muted">{base(f.path)} · {mb(f.size)}</span>
                        </span>
                        {k === 'report' && (
                          <button onClick={() => void api.openFile(f.path)}
                            className="rounded-lg bg-accent px-2.5 py-1 text-xs font-medium text-on-accent">{t('Open')}</button>
                        )}
                        <button onClick={() => void api.showInFolder(f.path)}
                          className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs text-ink hover:bg-surface-3">
                          <FolderOpen size={12} /> {t('Show in folder')}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </section>

        <section aria-labelledby="maps-h" className="rounded-xl border border-line bg-surface-2">
          <header className="flex items-center justify-between gap-2 border-b border-line px-5 py-3">
            <div>
              <h3 id="maps-h" className="flex items-center gap-2 text-sm font-semibold text-ink"><Package size={15} className="text-accent" /> {t('Maps and files')}</h3>
              <p className="text-xs text-ink-muted">{t('NIfTI and TSV files the pipeline wrote — usable in FSL, SPM, nilearn or any NIfTI viewer.')}</p>
            </div>
            {workDir && (
              <button onClick={() => void api.showInFolder(`${workDir}/output`)}
                className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface-3"><FolderOpen size={14} /> {t('output/')}</button>
            )}
          </header>
          {maps.length === 0 ? (
            <p className="px-5 py-4 text-sm text-ink-muted">{workDir ? t('No step has written a file yet.') : t('Open a project in Setup to list its files here.')}</p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {maps.map(([k, a]) => (
                <li key={k} className="flex items-center gap-3 px-5 py-2">
                  <span className="w-48 shrink-0 text-xs text-ink-muted">{a.label}</span>
                  <button onClick={() => void api.showInFolder(a.path)} className="min-w-0 flex-1 truncate text-left font-mono text-xs text-ink hover:underline" title={a.path}>
                    {base(a.path)}
                  </button>
                  {a.path.endsWith('.nii.gz') && (
                    <button onClick={() => void openInViewer(a.path, a.step)} aria-label={t('Open {v} in the viewer', { v: base(a.path) })}
                      className="rounded p-1 text-ink-muted hover:text-accent-text"><Eye size={14} /></button>
                  )}
                  <button onClick={() => void api.showInFolder(a.path)} aria-label={t('Show {v} in its folder', { v: base(a.path) })}
                    className="rounded p-1 text-ink-muted hover:text-ink"><FolderOpen size={14} /></button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </PageLayout>
  );
}
