import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { usePersistentState } from '../../stores/uiStateStore';

interface Props {
  icon: ReactNode;
  title: string;
  /** Rendered in the header, right of the title — a count, a spinner, a badge. */
  meta?: ReactNode;
  /** Rendered at the far right of the header; clicks do not toggle the section. */
  actions?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}

/**
 * One collapsible card in the Visualize sidebar.
 *
 * The sidebar holds Layers, Atlas, ROI and the connectivity matrix at once.
 * Shown all-expanded that is a wall; collapsed by default it is a menu. The
 * header stays readable either way, so nothing is hidden — only folded.
 */
export function PanelSection({
  icon,
  title,
  meta,
  actions,
  defaultOpen = true,
  children,
}: Props) {
  // Remembered, so a section the user opened is still open after a tab switch.
  const [open, setOpen] = usePersistentState(`viz.section.${title}`, defaultOpen);

  return (
    <div className="border border-line rounded-lg bg-surface-2">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-line">
        <button
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 flex-1 min-w-0 text-left"
          aria-expanded={open}
        >
          {open ? (
            <ChevronDown size={13} className="text-ink-muted flex-shrink-0" />
          ) : (
            <ChevronRight size={13} className="text-ink-muted flex-shrink-0" />
          )}
          {icon}
          <h3 className="text-sm font-semibold text-ink truncate">{title}</h3>
          {meta}
        </button>
        {actions}
      </div>
      {open && children}
    </div>
  );
}
