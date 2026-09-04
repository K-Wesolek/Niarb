import { Sun, Moon, Activity } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';

export function StatusBar() {
  const { backendStatus, theme, toggleTheme, dataset } = useAppStore();
  const fileCount = dataset?.files.length ?? 0;
  return (
    <div className="flex items-center justify-between px-4 py-2 bg-surface-2 border-b border-line text-ink">
      <div className="flex items-center gap-2 text-sm font-semibold tracking-wide">
        NIARB
        <span className="font-normal text-ink-muted">· neuroimaging workstation</span>
      </div>
      <div className="flex items-center gap-5">
        <span className="flex items-center gap-1.5 font-mono text-[11px] text-ink-muted">
          <Activity
            size={13}
            className={backendStatus.connected ? 'text-signal-pos' : 'text-signal-neg'}
          />
          backend {backendStatus.connected ? 'online' : 'offline'}
          {backendStatus.fslAvailable && ' · FSL'}
          {backendStatus.spmAvailable && ' · SPM'}
          {backendStatus.gpuAvailable && ' · GPU'}
        </span>
        {fileCount > 0 && (
          <span className="font-mono text-[11px] text-ink-muted">
            {dataset?.name} · {fileCount} scans
          </span>
        )}
        <button
          onClick={toggleTheme}
          className="flex items-center gap-1.5 border border-line rounded-token px-2 py-1 text-[11px] text-ink-muted hover:text-ink"
          title="Toggle light/dark"
        >
          {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </div>
    </div>
  );
}
