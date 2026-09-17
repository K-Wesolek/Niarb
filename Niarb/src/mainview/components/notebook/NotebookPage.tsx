import { useState } from 'react';
import { Download, Trash2, ScrollText, Server, AlertTriangle, FlaskConical } from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { useAppStore } from '../../stores/appStore';
import { NotebookFeed } from './NotebookFeed';
import { AnalysisRunnerPanel } from './AnalysisRunnerPanel';
import { useSessionFeed } from './useSessionFeed';
import { api } from '../../services/api';

/**
 * The Notebook (TASKS P3-4 … P3-7).
 *
 * This page absorbed the old Analysis and Dashboard tabs. It is both the place
 * where first-level analyses are launched and the reproducible record of
 * everything that has been run -- preprocessing, denoising, QC, atlases, ROIs
 * and connectivity -- printed step by step with its real outputs and the exact
 * library call behind each one.
 *
 * The Edu 3D Brain is deliberately absent: browsing an educational brain is not
 * a data operation and never enters this record.
 */
export function NotebookPage() {
  const { backendStatus, addNotification } = useAppStore();
  const connected = backendStatus.connected;
  const feed = useSessionFeed(connected);
  const [view, setView] = useState<'report' | 'run'>('report');

  const empty = feed.events.length === 0;

  const download = async (
    kind: 'log.md' | 'notebook.ipynb' | 'script.py' | 'script.sh',
    filename: string,
  ) => {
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
      addNotification('error', `Could not export ${filename} — is the backend running?`);
    }
  };

  const handleClear = async () => {
    if (!confirm('Clear the recorded session? This cannot be undone.')) return;
    try {
      await api.sessionReset();
      await feed.refresh();
    } catch {
      addNotification('error', 'Could not reset the session.');
    }
  };

  const dlBtn = (label: string, onClick: () => void) => (
    <button
      onClick={onClick}
      className="flex items-center gap-1 text-xs text-ink-muted hover:text-ink border border-line rounded-token px-2 py-1"
    >
      <Download size={12} />
      {label}
    </button>
  );

  const tab = (id: 'report' | 'run', label: string, Icon: typeof ScrollText) => (
    <button
      onClick={() => setView(id)}
      className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-token ${
        view === id ? 'bg-accent text-white' : 'text-ink-muted hover:bg-surface-3'
      }`}
    >
      <Icon size={14} />
      {label}
    </button>
  );

  return (
    <PageLayout
      title="Notebook"
      subtitle="Run first-level analyses — and keep the reproducible record of every step"
      actions={
        !empty && connected ? (
          <div className="flex items-center gap-2">
            {dlBtn('.md', () => download('log.md', 'niarb-session.md'))}
            {dlBtn('.py', () => download('script.py', 'niarb-session.py'))}
            {dlBtn('.ipynb', () => download('notebook.ipynb', 'niarb-session.ipynb'))}
            {dlBtn('.sh', () => download('script.sh', 'niarb-session.sh'))}
            <button
              onClick={handleClear}
              className="flex items-center gap-1 text-xs text-signal-neg border border-line rounded-token px-2 py-1"
            >
              <Trash2 size={12} /> Clear
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="flex items-center gap-2 mb-3">
        {tab('report', 'Report', ScrollText)}
        {tab('run', 'Run analysis', FlaskConical)}
      </div>

      {!connected && (
        <div className="mb-3 flex items-start gap-2 text-xs text-signal-warn border border-line rounded-token px-3 py-2">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span>
            The backend is not running, so there is nothing to show. The session
            record lives in the backend — that is what makes the exported
            notebook runnable. Start it and this page fills itself in.
          </span>
        </div>
      )}

      {feed.error && connected && (
        <div className="mb-3 flex items-start gap-2 text-xs text-signal-neg border border-line rounded-token px-3 py-2">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span>{feed.error}</span>
        </div>
      )}

      {view === 'run' ? (
        <AnalysisRunnerPanel onRecorded={feed.refresh} />
      ) : connected && !empty ? (
        <>
          <div className="mb-3 flex items-center gap-2 text-xs text-ink-muted bg-accent-soft border border-accent rounded-token px-3 py-2">
            <Server size={12} className="text-accent" />
            <span>
              {feed.events.length} step{feed.events.length === 1 ? '' : 's'} recorded.
              Every cell below shows the real output and the exact library call that
              produced it — the downloads are generated from this same record.
            </span>
          </div>
          <NotebookFeed
            events={feed.events}
            removed={feed.removed}
            busy={feed.busy}
            onMove={feed.move}
            onRemove={feed.remove}
            onRestore={feed.restore}
          />
        </>
      ) : connected && !feed.loading ? (
        <div className="flex flex-col items-center justify-center h-full text-center text-ink-muted">
          <ScrollText size={40} className="text-accent mb-3" />
          <p className="text-sm max-w-md">
            This notebook fills itself as you work. Load data, run preprocessing or
            denoising, activate an atlas, or run an analysis — each scientific step
            is recorded here with its real outputs and the code that produced it.
          </p>
        </div>
      ) : null}
    </PageLayout>
  );
}
