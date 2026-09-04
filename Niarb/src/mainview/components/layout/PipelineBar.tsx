import { useAppStore } from '../../stores/appStore';
import { useProvenanceStore } from '../../stores/provenanceStore';
import { derivePipelineState } from '../../services/pipeline';
import type { AppPage } from '../../types';

export function PipelineBar() {
  const { currentPage, setCurrentPage, dataset, activeVolume, preprocessingResults, analysisResults } =
    useAppStore();
  const events = useProvenanceStore((s) => s.events);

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
