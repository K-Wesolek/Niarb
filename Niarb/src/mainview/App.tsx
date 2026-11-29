import { Fragment, useEffect, useRef, useState } from 'react';
import { Sidebar, WORKFLOW_NAV } from './components/layout/Sidebar';
import { UploadPage } from './components/upload/UploadPage';
import { PreprocessingWizardPage, DenoisingWizardPage } from './components/wizard/WizardPages';
import { VisualizationPage } from './components/visualization/VisualizationPage';
import { ExportPage } from './components/export/ExportPage';
import { NotebookPage } from './components/notebook/NotebookPage';
import { Edu3DBrainPage } from './components/edu3d/Edu3DBrainPage';
import { ResourcesPage } from './components/resources/ResourcesPage';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { Tour } from './components/common/Tour';
import { useAppStore } from './stores/appStore';
import { useWorkflowStore, useWorkflowSync } from './stores/workflowStore';
import { api } from './services/api';
import { ENGINE_DOWN_MESSAGE } from './services/engine';
import { useSessionRestore } from './services/sessionRestore';
import { applyThemeToDocument } from './theme/applyTheme';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Copy, Info, X, XCircle } from 'lucide-react';
import { N_, t as tr, useLang } from './i18n';

const PageWrapper = ({ children }: { children: React.ReactNode }) => (
  <ErrorBoundary>{children}</ErrorBoundary>
);

const PAGE_TITLE: Record<string, string> = {
  ...Object.fromEntries(WORKFLOW_NAV.map((n) => [n.page, n.label])),
  edu3d: N_('Edu 3D Brain'),
  resources: N_('Resources'),
};

const TOAST = {
  success: { box: 'border-signal-pos bg-signal-pos-soft', icon: CheckCircle2, ic: 'text-signal-pos' },
  error: { box: 'border-signal-neg bg-signal-neg-soft', icon: XCircle, ic: 'text-signal-neg' },
  warning: { box: 'border-signal-warn bg-signal-warn-soft', icon: AlertTriangle, ic: 'text-signal-warn' },
  info: { box: 'border-line bg-surface-2', icon: Info, ic: 'text-accent' },
} as const;

function App() {
  const {
    currentPage,
    setBackendStatus,
    backendStatus,
    notifications,
    removeNotification,
    addNotification,
    theme,
  } = useAppStore();
  const workDir = useWorkflowStore((s) => s.workDir);
  const lang = useLang();

  // Rebuild the open scans after a reload / resume from sleep.
  useSessionRestore();
  // The open project and any running step — followed once, for every page.
  useWorkflowSync(backendStatus.connected);

  const hasWarnedRef = useRef(false);
  const [notificationsExpanded, setNotificationsExpanded] = useState(false);

  // Is the analysis engine up? (It is started by the app shell before the
  // window opens; this only notices if it stops answering later.)
  useEffect(() => {
    const check = async () => {
      try {
        const health = await api.checkHealth();
        setBackendStatus({ connected: true, pythonVersion: health.python_version });
        hasWarnedRef.current = false;
      } catch {
        setBackendStatus({ connected: false });
        if (!hasWarnedRef.current) {
          hasWarnedRef.current = true;
          addNotification('error', tr(ENGINE_DOWN_MESSAGE));
        }
      }
    };
    check();
    const interval = setInterval(check, 10000);
    return () => clearInterval(interval);
  }, [setBackendStatus, addNotification]);

  // Successes and infos fade; warnings and errors stay until dismissed (D-6).
  useEffect(() => {
    const latest = notifications[notifications.length - 1];
    if (!latest || latest.type === 'error' || latest.type === 'warning') return;
    const timer = setTimeout(() => removeNotification(latest.id), 6000);
    return () => clearTimeout(timer);
  }, [notifications, removeNotification]);

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  // Window title with context: "Niarb — sub-01 · Denoising" (A-6).
  useEffect(() => {
    const project = workDir ? workDir.split(/[\\/]/).filter(Boolean).pop() : null;
    const page = tr(PAGE_TITLE[currentPage] ?? '');
    document.title = ['Niarb', [project, page].filter(Boolean).join(' · ')].filter(Boolean).join(' — ');
  }, [workDir, currentPage, lang]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const renderPage = () => {
    switch (currentPage) {
      case 'upload':
        return <PageWrapper><UploadPage /></PageWrapper>;
      case 'preprocessing':
        return <PageWrapper><PreprocessingWizardPage /></PageWrapper>;
      case 'denoising':
        return <PageWrapper><DenoisingWizardPage /></PageWrapper>;
      case 'visualization':
        return <PageWrapper><VisualizationPage /></PageWrapper>;
      case 'export':
        return <PageWrapper><ExportPage /></PageWrapper>;
      case 'notebook':
        return <PageWrapper><NotebookPage /></PageWrapper>;
      case 'edu3d':
        return <PageWrapper><Edu3DBrainPage /></PageWrapper>;
      case 'resources':
        return <PageWrapper><ResourcesPage /></PageWrapper>;
      default:
        return <PageWrapper><UploadPage /></PageWrapper>;
    }
  };

  return (
    <div className="flex h-screen bg-surface overflow-hidden">
      {/* Keyed by language: switching PL/EN re-renders every page in the new
          language (the stores keep all state). */}
      <Fragment key={lang}>
        <Sidebar />
        {/* Keyed by page: a page that crashed must not keep its error screen
            when the user moves on to another one. */}
        <main key={currentPage} className="flex-1 flex flex-col overflow-hidden">{renderPage()}</main>
        <Tour />
      </Fragment>

      {notifications.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 w-[22rem] max-w-[calc(100vw-2rem)]" aria-live="polite">
          {(() => {
            const visible = notificationsExpanded ? notifications : notifications.slice(-1);
            const hiddenCount = notifications.length - 1;
            return (
              <div className="space-y-1.5">
                {hiddenCount > 0 && (
                  <div className="flex justify-end gap-1">
                    <button
                      onClick={() => setNotificationsExpanded(!notificationsExpanded)}
                      className="flex items-center gap-1 rounded border border-line bg-surface-2 px-2 py-1 text-xs text-ink shadow"
                    >
                      {notificationsExpanded ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                      {notificationsExpanded ? tr('Show only the latest') : tr('{n} more', { n: hiddenCount })}
                    </button>
                    <button
                      onClick={() => { notifications.forEach((n) => removeNotification(n.id)); setNotificationsExpanded(false); }}
                      className="rounded border border-line bg-surface-2 px-2 py-1 text-xs text-ink shadow"
                    >
                      {tr('Dismiss all')}
                    </button>
                  </div>
                )}
                {visible.map((n) => {
                  const t = TOAST[n.type];
                  const Icon = t.icon;
                  return (
                    <div key={n.id} role={n.type === 'error' ? 'alert' : 'status'}
                      className={`flex items-start gap-2 rounded-lg border-l-4 border px-3 py-2 text-sm text-ink shadow-lg ${t.box}`}>
                      <Icon size={16} className={`mt-0.5 shrink-0 ${t.ic}`} aria-hidden />
                      <span className="flex-1 break-words line-clamp-4">{tr(n.message)}</span>
                      {n.type === 'error' && (
                        <button onClick={() => navigator.clipboard?.writeText(n.message)} aria-label={tr('Copy the message')}
                          className="shrink-0 text-ink-muted hover:text-ink"><Copy size={13} /></button>
                      )}
                      <button onClick={() => removeNotification(n.id)} aria-label={tr('Dismiss')}
                        className="shrink-0 text-ink-muted hover:text-ink"><X size={14} /></button>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}

export default App;
