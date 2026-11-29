import { useId, useState } from 'react';
import { GLOSSARY } from '../../copy/glossary';

/**
 * A glossary term in running text: dotted underline, definition on hover AND
 * on keyboard focus (design review §3.3 — the app's teaching lives in these).
 */
export function Term({ id, children }: { id: string; children?: React.ReactNode }) {
  const entry = GLOSSARY[id];
  const [open, setOpen] = useState(false);
  const tipId = useId();
  if (!entry) return <>{children}</>;
  return (
    <span className="relative inline">
      <span
        tabIndex={0}
        role="button"
        aria-describedby={open ? tipId : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        className="cursor-help underline decoration-dotted decoration-ink-muted underline-offset-2"
      >
        {children ?? entry.term}
      </span>
      {open && (
        <span
          id={tipId}
          role="tooltip"
          className="absolute left-0 top-full z-50 mt-1 block w-72 rounded-lg border border-line bg-surface-2 p-3 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-ink shadow-xl"
        >
          <span className="block font-semibold text-ink">{entry.term}</span>
          <span className="mt-0.5 block text-ink">{entry.definition}</span>
          {entry.source && <span className="mt-1 block text-ink-muted">{entry.source}</span>}
        </span>
      )}
    </span>
  );
}
