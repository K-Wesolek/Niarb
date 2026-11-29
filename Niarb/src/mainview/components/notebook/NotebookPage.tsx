import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, Download, FileCode2, FileText, FolderOpen, Loader2, MoreHorizontal, ScrollText, Terminal, Trash2 } from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { useAppStore } from '../../stores/appStore';
import { useWorkflowStore } from '../../stores/workflowStore';
import { CATEGORY_LABEL, NotebookFeed, categoryOf, type NotebookCategory } from './NotebookFeed';
import { useSessionFeed } from './useSessionFeed';
import { api } from '../../services/api';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { ENGINE_DOWN_MESSAGE } from '../../services/engine';
import { N_, t } from '../../i18n';

type Kind = 'notebook.ipynb' | 'script.py' | 'script.sh' | 'log.md' | 'report.html';

/** Every download, with what it is for (design review D-25). */
const DOWNLOADS: Array<{ kind: Kind; file: string; title: string; what: string; icon: typeof FileText }> = [
  { kind: 'report.html', file: 'niarb-report.html', title: N_('Results report (HTML)'), what: N_('One self-contained page with every step, figure and verdict — opens offline, prints to PDF.'), icon: FileText },
  { kind: 'notebook.ipynb', file: 'niarb-notebook.ipynb', title: N_('Jupyter notebook'), what: N_('Re-run cell by cell; each cell shows its original output.'), icon: FileCode2 },
  { kind: 'script.py', file: 'niarb-script.py', title: N_('Python script'), what: N_('The whole session as one runnable script.'), icon: FileCode2 },
  { kind: 'script.sh', file: 'niarb-run.sh', title: N_('Shell script'), what: N_('Runs the Python script with Niarb’s own Python.'), icon: Terminal },
  { kind: 'log.md', file: 'niarb-log.md', title: N_('Readable log (Markdown)'), what: N_('Plain text for a lab notebook or a supervisor.'), icon: FileText },
];

const FILTERS: Array<NotebookCategory | 'all'> = ['all', 'setup', 'preprocessing', 'denoising', 'quality', 'analysis'];

function useClickOutside(ref: React.RefObject<HTMLElement>, onOut: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onOut(); };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onOut();
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [ref, onOut, active]);
}

/**
 * The Notebook: the reproducible record of every step that changed or
 * analysed the data, printed with its real outputs and the exact library
 * call behind it. One notebook per project — it lives in the project folder.
 */
export function NotebookPage() {
  const { backendStatus, addNotification } = useAppStore();
  const workDir = useWorkflowStore((s) => s.workDir);
  const connected = backendStatus.connected;
  const feed = useSessionFeed(connected);
  const [filter, setFilter] = useState<NotebookCategory | 'all'>('all');
  const [dlOpen, setDlOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const dlRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  useClickOutside(dlRef, () => setDlOpen(false), dlOpen);
  useClickOutside(moreRef, () => setMoreOpen(false), moreOpen);

  const empty = feed.events.length === 0;
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: feed.events.length };
    for (const e of feed.events) c[categoryOf(e)] = (c[categoryOf(e)] ?? 0) + 1;
    return c;
  }, [feed.events]);
  const shown = filter === 'all' ? feed.events : feed.events.filter((e) => categoryOf(e) === filter);

  const download = async (kind: Kind, filename: string) => {
    setDlOpen(false);
    try {
      const blob = await api.downloadFile(`/session/${kind}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      addNotification('error', `${t('{name} could not be written.', { name: filename })} ${t(ENGINE_DOWN_MESSAGE)}`);
    }
  };

  const clear = async () => {
    setConfirmClear(false);
    try {
      await api.sessionReset();
      await feed.refresh();
      addNotification('info', t('The notebook was cleared. The old one is archived in report/archive/.'));
    } catch {
      addNotification('error', t('The notebook could not be cleared.'));
    }
  };

  // Move/hide act on the full list, so map the filtered index back.
  const onMove = (i: number, dir: -1 | 1) => {
    if (filter === 'all') return feed.move(i, dir);
    const a = shown[i];
    const b = shown[i + dir];
    if (!a || !b) return;
    const ia = feed.events.findIndex((e) => e.id === a.id);
    return feed.move(ia, dir);
  };

  return (
    <PageLayout
      title={t('Notebook')}
      subtitle={workDir ? t('Reproducible record of every step · project {v}', { v: workDir.split(/[\\/]/).filter(Boolean).pop() }) : t('Reproducible record of every step')}
      actions={
        !empty && connected ? (
          <div className="flex items-center gap-2">
            {workDir && (
              <button onClick={() => void api.showInFolder(`${workDir}/report`)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface-3"
                title={t('The notebook, script and report are kept up to date in the project\'s report/ folder')}>
                <FolderOpen size={14} /> {t('report/ folder')}
              </button>
            )}
            <div ref={dlRef} data-tour="nb-download" className="relative">
              <button onClick={() => setDlOpen(!dlOpen)} aria-haspopup="menu" aria-expanded={dlOpen}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-on-accent hover:opacity-90">
                <Download size={14} /> {t('Download')}{' '}<ChevronDown size={13} />
              </button>
              {dlOpen && (
                <div role="menu" className="absolute right-0 z-30 mt-1 w-80 rounded-xl border border-line bg-surface-2 p-1 shadow-xl">
                  {DOWNLOADS.map((d) => (
                    <button key={d.kind} role="menuitem" onClick={() => void download(d.kind, d.file)}
                      className="flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left hover:bg-surface-3">
                      <d.icon size={15} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                      <span>
                        <span className="block text-sm text-ink">{t(d.title)}</span>
                        <span className="block text-xs text-ink-muted">{t(d.what)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div ref={moreRef} className="relative">
              <button onClick={() => setMoreOpen(!moreOpen)} aria-haspopup="menu" aria-expanded={moreOpen} aria-label={t('More actions')}
                className="rounded-lg border border-line p-1.5 text-ink hover:bg-surface-3"><MoreHorizontal size={16} /></button>
              {moreOpen && (
                <div role="menu" className="absolute right-0 z-30 mt-1 w-56 rounded-xl border border-line bg-surface-2 p-1 shadow-xl">
                  <button role="menuitem" onClick={() => { setMoreOpen(false); setConfirmClear(true); }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-signal-neg hover:bg-signal-neg-soft">
                    <Trash2 size={14} /> {t('Clear the notebook…')}
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : undefined
      }
    >
      {!connected && (
        <div className="mx-auto mb-3 flex max-w-4xl items-start gap-2 rounded-lg border border-signal-warn bg-signal-warn-soft px-3 py-2 text-sm text-ink">
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-signal-warn" />
          <span>{t(ENGINE_DOWN_MESSAGE)} {t('The record lives in the engine — this page fills in as soon as it answers.')}</span>
        </div>
      )}

      {feed.error && connected && (
        <div className="mx-auto mb-3 flex max-w-4xl items-start gap-2 rounded-lg border border-signal-neg bg-signal-neg-soft px-3 py-2 text-sm text-ink">
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-signal-neg" />
          <span>{feed.error}</span>
        </div>
      )}

      {connected && feed.loading && empty && (
        <p className="flex items-center justify-center gap-2 py-10 text-sm text-ink-muted"><Loader2 size={15} className="animate-spin" /> {t('Reading the record…')}</p>
      )}

      {connected && !empty && (
        <>
          <div className="mx-auto mb-4 flex max-w-4xl flex-wrap items-center gap-1.5" role="tablist" aria-label={t('Filter the notebook')}>
            {FILTERS.filter((f) => f === 'all' || counts[f]).map((f) => (
              <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
                className={`rounded-full border px-3 py-1 text-xs ${filter === f ? 'border-accent bg-accent-soft text-accent-text' : 'border-line text-ink hover:bg-surface-3'}`}>
                {f === 'all' ? t('All') : t(CATEGORY_LABEL[f])} <span className="tabular-nums text-ink-muted">{counts[f] ?? 0}</span>
              </button>
            ))}
            <span className="ml-auto text-xs text-ink-muted">{t('Figures and tables are the real outputs; the code below each step reproduces it.')}</span>
          </div>
          <NotebookFeed
            events={shown}
            removed={feed.removed}
            busy={feed.busy}
            onMove={onMove}
            onRemove={feed.remove}
            onRestore={feed.restore}
          />
        </>
      )}

      {connected && !feed.loading && empty && (
        <div className="flex h-full flex-col items-center justify-center text-center text-ink-muted">
          <ScrollText size={40} className="mb-3 text-accent" />
          <p className="max-w-md text-sm">
            {t('This notebook fills itself as you work: every preprocessing and denoising step, every quality check, and every map or matrix you compute in the viewer — with its real outputs and the code that produced it.')}
          </p>
        </div>
      )}

      <ConfirmDialog
        open={confirmClear}
        title={t('Clear the notebook?')}
        message={<>{t('The current notebook is archived')}{workDir ? t(' in report/archive/ of this project') : ''}{t(' and a new, empty one starts. Download it first if you want a copy elsewhere.')}</>}
        confirmLabel={t('Clear the notebook')}
        cancelLabel={t('Keep it')}
        danger
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => void clear()}
      />
    </PageLayout>
  );
}
