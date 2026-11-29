import { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { t } from '../../i18n';

interface Props {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** Red confirm button for destructive or irreversible actions. */
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** A real confirmation step before an action that cannot be undone. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = t('Keep going'),
  danger = false,
  onConfirm,
  onCancel,
}: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
    >
      <div
        className="bg-surface rounded-xl border border-line max-w-md w-full shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-5 pb-3 flex items-start gap-3">
          <AlertTriangle size={20} className={danger ? 'text-signal-neg' : 'text-signal-warn'} />
          <div className="space-y-1.5">
            <h3 id="confirm-title" className="text-base font-semibold text-ink">{title}</h3>
            <div className="text-sm text-ink leading-relaxed">{message}</div>
          </div>
        </div>
        <div className="px-5 pb-4 flex justify-end gap-2">
          <button
            onClick={onCancel}
            autoFocus
            className="px-3 py-1.5 text-sm rounded-lg border border-line bg-surface-2 text-ink hover:bg-surface-3"
          >
            {cancelLabel}
          </button>
          <button
            onClick={onConfirm}
            className={`px-3 py-1.5 text-sm rounded-lg font-medium ${
              danger ? 'bg-signal-neg text-white hover:opacity-90' : 'bg-accent text-on-accent hover:opacity-90'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
