import { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import type { ProvenanceSession } from '../../types/provenance';
import { renderNotebookCells } from '../../services/provenance/render';

export function CodeNotebookView({ session }: { session: ProvenanceSession }) {
  const cells = renderNotebookCells(session);
  const [copied, setCopied] = useState<number | null>(null);

  const copy = (n: number, code: string) => {
    navigator.clipboard?.writeText(code);
    setCopied(n);
    setTimeout(() => setCopied((c) => (c === n ? null : c)), 1200);
  };

  return (
    <div className="max-w-3xl mx-auto px-2 py-4 space-y-3">
      {cells.map((c) => (
        <div key={c.n} className="border border-line-soft rounded-token overflow-hidden">
          <div className="flex justify-between items-center bg-surface-3 px-3 py-1.5 font-mono text-[11px] text-ink-muted">
            <span>[{c.n}] · {c.label}</span>
            <button
              onClick={() => copy(c.n, c.code)}
              className="flex items-center gap-1 hover:text-ink"
            >
              {copied === c.n ? <Check size={12} /> : <Copy size={12} />}
              {copied === c.n ? 'copied' : 'copy'}
            </button>
          </div>
          <pre className="bg-surface-2 text-ink px-3 py-2.5 font-mono text-xs whitespace-pre-wrap leading-relaxed">
            {c.code}
          </pre>
        </div>
      ))}
    </div>
  );
}
