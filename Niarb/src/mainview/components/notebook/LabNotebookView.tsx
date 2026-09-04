import type { ProvenanceSession } from '../../types/provenance';
import { markdownFor } from '../../services/provenance/recipes';

export function LabNotebookView({ session }: { session: ProvenanceSession }) {
  return (
    <div className="max-w-3xl mx-auto px-2 py-4 text-ink">
      <h1 className="text-xl font-bold">Niarb Analysis Session</h1>
      <p className="font-mono text-xs text-ink-muted mt-1">
        session {session.sessionId.slice(0, 8)} · started {session.startedAt} ·{' '}
        {session.events.length} steps
      </p>
      <p className="text-xs text-ink-muted italic mt-1">
        Illustrative reproducible record — not executed in-app.
      </p>
      <div className="mt-5 space-y-5">
        {session.events.map((e, i) => (
          <section key={e.id} className="border-b border-line-soft pb-4">
            <h2 className="text-sm font-semibold">
              Step {i + 1} — {e.title}
            </h2>
            <p className="font-mono text-[11px] text-ink-muted">{e.ts}</p>
            <p className="text-sm mt-2 leading-relaxed">{markdownFor(e)}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
