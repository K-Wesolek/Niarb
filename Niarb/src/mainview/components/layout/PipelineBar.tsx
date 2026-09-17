import { useEffect, useState } from 'react';
import { useAppStore } from '../../stores/appStore';
import { derivePipelineState } from '../../services/pipeline';
import { api } from '../../services/api';
import type { AppPage, SessionAction } from '../../types';

export function PipelineBar() {
  const { currentPage, setCurrentPage, dataset, activeVolume, preprocessingResults,
    analysisResults, backendStatus } = useAppStore();

  // The recorded session lives in the backend (TASKS P3-6) -- there is no local
  // mirror to read any more, so the bar asks the real record.
  const [events, setEvents] = useState<SessionAction[]>([]);
  useEffect(() => {
    if (!backendStatus.connected) { setEvents([]); return; }
    let cancelled = false;
    const tick = () => api.sessionEvents()
      .then((e) => { if (!cancelled) setEvents(e); })
      .catch(() => { if (!cancelled) setEvents([]); });
    tick();
    const id = setInterval(tick, 5000);
    return () => { cancelled = true; clearInterval(id); };
  }, [backendStatus.connected]);

  const stages = derivePipelineState({
    currentPage,
    hasDataset: !!dataset && dataset.files.length > 0,
    preprocessingDone: preprocessingResults.some((r) => r.status === 'completed'),
    hasActiveVolume: !!activeVolume,
    analysisDone: analysisResults.some((r) => r.status === 'completed'),
    hasProvenance: events.length > 0,
    exported: events.some((e) => e.kind === 'export'),
  });

  return (
    <div className="flex items-center gap-1.5 px-4 py-2 bg-surface-3 border-b border-line-soft overflow-x-auto">
      {stages.map((s, i) => (
        <button
          key={s.id}
          // 'notebook' is added to AppPage + routed in Task 8; cast keeps this compiling until then
          onClick={() => setCurrentPage(s.id as AppPage)}
          aria-current={s.status === 'active' ? 'step' : undefined}
          className={`flex items-center gap-1.5 whitespace-nowrap rounded-token px-2.5 py-1 text-[11px] font-medium transition-colors ${
            s.status === 'active'
              ? 'bg-accent text-white'
              : s.status === 'done'
              ? 'bg-accent-soft text-accent-text'
              : 'text-ink-muted hover:bg-surface-2'
          }`}
          title={`${s.label} — ${s.status}`}
        >
          <span className="font-mono opacity-70">{i + 1}</span>
          {s.label}
          {s.status === 'done' && <span aria-hidden>✓</span>}
        </button>
      ))}
    </div>
  );
}
