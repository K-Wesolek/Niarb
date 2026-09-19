import { useEffect, useRef, useState } from 'react';
import { Sidebar } from './components/layout/Sidebar';
import { UploadPage } from './components/upload/UploadPage';
import { PreprocessingPage } from './components/preprocessing/PreprocessingPage';
import { DenoisingPage } from './components/denoising/DenoisingPage';
import { VisualizationPage } from './components/visualization/VisualizationPage';
import { ExportPage } from './components/export/ExportPage';
import { NotebookPage } from './components/notebook/NotebookPage';
import { Edu3DBrainPage } from './components/edu3d/Edu3DBrainPage';
import { ResourcesPage } from './components/resources/ResourcesPage';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { useAppStore } from './stores/appStore';
import { api } from './services/api';
import { useSessionRestore } from './services/sessionRestore';
import { applyThemeToDocument } from './theme/applyTheme';
import { X, ChevronDown, ChevronUp } from 'lucide-react';
import { StatusBar } from './components/layout/StatusBar';
import { PipelineBar } from './components/layout/PipelineBar';

const PageWrapper = ({ children }: { children: React.ReactNode }) => (
  <ErrorBoundary>{children}</ErrorBoundary>
);

function App() {
  const {
    currentPage,
    setBackendStatus,
    notifications,
    removeNotification,
    addNotification,
    theme,
  } = useAppStore();

  // Rebuild the open scans after a reload / resume from sleep.
  useSessionRestore();

  const hasWarnedRef = useRef(false);
  const [notificationsExpanded, setNotificationsExpanded] = useState(false);

  // Connect to Python backend on mount
  useEffect(() => {
    const connectBackend = async () => {
      try {
        const health = await api.checkHealth();
        setBackendStatus({
          connected: true,
          pythonVersion: health.python_version,
          fslAvailable: health.fsl_available,
          spmAvailable: health.spm_available,
          gpuAvailable: health.gpu_available,
        });
        hasWarnedRef.current = false;

        // Connect WebSocket for progress updates
        await api.connectWebSocket();
      } catch {
        setBackendStatus({ connected: false });
        // Only warn once to avoid notification spam
        if (!hasWarnedRef.current) {
          hasWarnedRef.current = true;
          addNotification(
            'warning',
            'Python backend not detected. Start the backend server for preprocessing and analysis.'
          );
        }
      }
    };

    connectBackend();

    // Retry connection every 10 seconds
    const interval = setInterval(connectBackend, 10000);
    return () => clearInterval(interval);
  }, [setBackendStatus, addNotification]);

  // Auto-dismiss notifications after 5 seconds
  useEffect(() => {
    if (notifications.length === 0) return;
    const latest = notifications[notifications.length - 1];
    const timer = setTimeout(() => removeNotification(latest.id), 5000);
    return () => clearTimeout(timer);
  }, [notifications, removeNotification]);

  // Apply the selected theme to <html> so CSS variables switch.
  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  const renderPage = () => {
    // Each page is wrapped in its own ErrorBoundary so a crash in one
    // viewer component doesn't take down the entire app.
    switch (currentPage) {
      case 'upload':
        return <PageWrapper><UploadPage /></PageWrapper>;
      case 'preprocessing':
        return <PageWrapper><PreprocessingPage /></PageWrapper>;
      case 'denoising':
        return <PageWrapper><DenoisingPage /></PageWrapper>;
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
      <Sidebar />
      <div className="flex-1 flex flex-col overflow-hidden">
        <StatusBar />
        <PipelineBar />
        <div className="flex-1 flex flex-col overflow-hidden">{renderPage()}</div>
      </div>

      {/* Compact Notification Toasts */}
      {notifications.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm">
          {/* Show latest notification always */}
          {(() => {
            const visible = notificationsExpanded ? notifications : notifications.slice(-1);
            const hiddenCount = notifications.length - 1;
            return (
              <div className="space-y-1.5">
                {hiddenCount > 0 && !notificationsExpanded && (
                  <button
                    onClick={() => setNotificationsExpanded(true)}
                    className="flex items-center gap-1 text-xs text-ink-muted bg-surface-2/90 backdrop-blur px-2 py-1 rounded shadow ml-auto"
                  >
                    <ChevronUp size={12} />
                    {hiddenCount} more
                  </button>
                )}
                {notificationsExpanded && notifications.length > 1 && (
                  <div className="flex gap-1 justify-end">
                    <button
                      onClick={() => setNotificationsExpanded(false)}
                      className="flex items-center gap-1 text-xs text-ink-muted bg-surface-2/90 backdrop-blur px-2 py-1 rounded shadow"
                    >
                      <ChevronDown size={12} />
                      Collapse
                    </button>
                    <button
                      onClick={() => { notifications.forEach(n => removeNotification(n.id)); setNotificationsExpanded(false); }}
                      className="text-xs text-ink-muted bg-surface-2/90 backdrop-blur px-2 py-1 rounded shadow"
                    >
                      Clear all
                    </button>
                  </div>
                )}
                {visible.map((notification) => (
                  <div
                    key={notification.id}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg shadow-lg text-xs ${
                      notification.type === 'success'
                        ? 'bg-signal-pos text-white'
                        : notification.type === 'error'
                        ? 'bg-signal-neg text-white'
                        : notification.type === 'warning'
                        ? 'bg-signal-warn text-white'
                        : 'bg-viewer-bg text-white'
                    }`}
                  >
                    <span className="flex-1 truncate">{notification.message}</span>
                    <button
                      onClick={() => removeNotification(notification.id)}
                      className="text-white/80 hover:text-white flex-shrink-0"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}

export default App;
