import { Image as ImageIcon, Loader2, X } from 'lucide-react';
import { t } from '../../i18n';

export type PreviewPayload = {
  before_png: string;
  after_png: string;
  slice_axis: string;
  slice_index: number;
  metrics_delta: Record<string, number>;
};

/** Before / after of one executed step, with the metric changes that prove it. */
export function BeforeAfterModal({
  stepLabel,
  loading,
  payload,
  onClose,
}: {
  stepLabel: string;
  loading: boolean;
  payload?: PreviewPayload;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-surface rounded-xl border border-line max-w-5xl w-full max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3 border-b border-line flex items-center justify-between">
          <h3 className="font-semibold text-ink text-sm flex items-center gap-2">
            <ImageIcon size={16} className="text-accent" />
            {t('Before / After')} — {stepLabel}
          </h3>
          <button onClick={onClose} className="p-1 text-ink-muted hover:text-ink rounded">
            <X size={16} />
          </button>
        </div>
        <div className="p-5 space-y-4">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 size={24} className="animate-spin text-accent" />
            </div>
          ) : payload ? (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(['before', 'after'] as const).map((k) => (
                  <div key={k}>
                    <p className="text-xs font-medium text-ink-muted mb-2 uppercase tracking-wide">{k}</p>
                    <img
                      src={k === 'before' ? payload.before_png : payload.after_png}
                      alt={k === 'before' ? t('before') : t('after')}
                      className="w-full bg-black rounded border border-line"
                    />
                  </div>
                ))}
              </div>
              <div className="text-xs text-ink-muted">
                {t('Slice:')}{' '}{payload.slice_axis} #{payload.slice_index}
              </div>
              {Object.keys(payload.metrics_delta || {}).length > 0 && (
                <div className="bg-surface-2 border border-line rounded p-3">
                  <p className="text-xs font-medium text-ink mb-2">{t('Metric changes')}</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    {Object.entries(payload.metrics_delta).map(([k, v]) => (
                      <div key={k} className="bg-surface px-2 py-1.5 rounded border border-line-soft">
                        <div className="text-ink-muted text-[11px] uppercase tracking-wide">{k}</div>
                        <div className="font-mono text-ink">{typeof v === 'number' ? v.toFixed(4) : String(v)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-ink-muted text-center py-8">{t('No preview data.')}</p>
          )}
        </div>
      </div>
    </div>
  );
}
