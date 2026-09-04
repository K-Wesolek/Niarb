import { useState, useEffect } from 'react';
import { FileText, Code2, Download, Trash2, ScrollText, Server } from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { useProvenanceStore } from '../../stores/provenanceStore';
import { useAppStore } from '../../stores/appStore';
import { LabNotebookView } from './LabNotebookView';
import { CodeNotebookView } from './CodeNotebookView';
import { isNotebookEmpty } from './notebookState';
import { renderMarkdown, renderPython, renderIpynb } from '../../services/provenance/render';
import { downloadText } from '../../services/provenance/download';
import { api } from '../../services/api';

export function NotebookPage() {
  const { sessionId, startedAt, events, clearSession } = useProvenanceStore();
  const { backendStatus, addNotification } = useAppStore();
  const [view, setView] = useState<'lab' | 'code'>('lab');
  const session = { sessionId, startedAt, events };
  const empty = isNotebookEmpty(events);

  // Poll the backend session summary so the user can see that the *real*
  // reproducible record (what makes /session/script.py runnable) is live.
  const [backendSummary, setBackendSummary] = useState<{
    session_id: string;
    started_at: string;
    action_count: number;
    data_op_count: number;
    ui_count: number;
  } | null>(null);
  useEffect(() => {
    if (!backendStatus.connected) { setBackendSummary(null); return; }
    let cancelled = false;
    const tick = () => api.sessionCurrent()
      .then((s) => { if (!cancelled) setBackendSummary(s); })
      .catch(() => { if (!cancelled) setBackendSummary(null); });
    tick();
    const id = setInterval(tick, 5000);
    return () => { cancelled = true; clearInterval(id); };
  }, [backendStatus.connected]);

  /** Download from the backend (authoritative, runnable artifacts).
   *  Fall back to the local renderer if offline. */
  const backendDownload = async (
    kind: 'log.md' | 'notebook.ipynb' | 'script.py' | 'script.sh',
    fallbackFilename: string,
    fallbackMime: string,
    fallbackText: () => string,
  ) => {
    if (!backendStatus.connected) {
      downloadText(fallbackFilename, fallbackMime, fallbackText());
      return;
    }
    try {
      const blob = await api.downloadFile(`/session/${kind}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fallbackFilename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      addNotification('warning', 'Backend export failed — saving local copy instead.');
      downloadText(fallbackFilename, fallbackMime, fallbackText());
    }
  };

  const handleClear = async () => {
    if (!confirm('Clear the recorded session?')) return;
    clearSession();
    if (backendStatus.connected) {
      try { await api.sessionReset(); } catch {/* non-fatal */}
    }
  };

  const tab = (id: 'lab' | 'code', label: string, Icon: typeof FileText) => (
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

  const dlBtn = (label: string, onClick: () => void) => (
    <button
      onClick={onClick}
      className="flex items-center gap-1 text-xs text-ink-muted hover:text-ink border border-line rounded-token px-2 py-1"
    >
      <Download size={12} />
      {label}
    </button>
  );

  return (
    <PageLayout
      title="Notebook"
      subtitle="Reproducible record of every scientific step you take"
      actions={
        !empty && (
          <div className="flex items-center gap-2">
            {dlBtn('.md', () => backendDownload('log.md', 'niarb-session.md', 'text/markdown', () => renderMarkdown(session)))}
            {dlBtn('.py', () => backendDownload('script.py', 'niarb-session.py', 'text/x-python', () => renderPython(session)))}
            {dlBtn('.ipynb', () => backendDownload('notebook.ipynb', 'niarb-session.ipynb', 'application/json', () => renderIpynb(session)))}
            {dlBtn('.sh', () => backendDownload('script.sh', 'niarb-session.sh', 'application/x-sh', () => '#!/usr/bin/env bash\n# Backend offline — run the .py file directly.\n'))}
            <button
              onClick={handleClear}
              className="flex items-center gap-1 text-xs text-signal-neg border border-line rounded-token px-2 py-1"
            >
              <Trash2 size={12} /> Clear
            </button>
          </div>
        )
      }
    >
      {backendSummary && !empty && (
        <div className="mb-3 flex items-center gap-2 text-xs text-ink-muted bg-accent-soft border border-accent rounded-token px-3 py-2">
          <Server size={12} className="text-accent" />
          <span>
            Backend session{' '}
            <code className="font-mono text-accent">{backendSummary.session_id.slice(0, 8)}</code>{' '}
            recorded {backendSummary.data_op_count} data op{backendSummary.data_op_count === 1 ? '' : 's'}
            {' '}and {backendSummary.ui_count} UI event{backendSummary.ui_count === 1 ? '' : 's'} — downloads come from the real reproducible artifact.
          </span>
        </div>
      )}
      {empty ? (
        <div className="flex flex-col items-center justify-center h-full text-center text-ink-muted">
          <ScrollText size={40} className="text-accent mb-3" />
          <p className="text-sm max-w-md">
            This notebook fills itself as you work. Load data, run preprocessing,
            run an analysis, or export — each scientific step is recorded here as a
            readable lab note and an illustrative Python cell (not executed in-app).
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 mb-3">
            {tab('lab', 'Lab Notebook', FileText)}
            {tab('code', 'Code (Python)', Code2)}
          </div>
          {view === 'lab' ? (
            <LabNotebookView session={session} />
          ) : (
            <CodeNotebookView session={session} />
          )}
        </>
      )}
    </PageLayout>
  );
}
