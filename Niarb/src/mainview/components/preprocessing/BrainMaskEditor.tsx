import { useState } from 'react';
import { Crop, Eye, Loader2, RotateCcw } from 'lucide-react';
import { api } from '../../services/api';
import type { BrainMaskPreview } from '../../services/api';
import { usePersistentState } from '../../stores/uiStateStore';
import { N_, t } from '../../i18n';

type Params = Record<string, unknown>;

interface Props {
  /** Server path of the scan brain extraction will run on. */
  filePath: string | null;
  params: Params;
  onParams: (patch: Params) => void;
  disabled?: boolean;
}

const FULL: number[] = [0, 1, 0, 1, 0, 1];

const AXES: Array<{ label: string; lo: string; hi: string; i: number }> = [
  { label: N_('Left ↔ right'), lo: N_('left edge'), hi: N_('right edge'), i: 0 },
  { label: N_('Back ↔ front'), lo: N_('back edge'), hi: N_('front edge'), i: 2 },
  { label: N_('Bottom ↔ top'), lo: N_('bottom edge'), hi: N_('top edge'), i: 4 },
];

/**
 * "Look before you strip." Brain extraction on a raw scan can cut brain away
 * or keep neck and eyes. This panel renders the mask the step WOULD apply —
 * same backend code, same parameters — and lets the user draw a box around
 * the brain (or switch to a fully manual box + intensity mask) before any
 * file is written. Whatever is set here is exactly what Run applies.
 */
export function BrainMaskEditor({ filePath, params, onParams, disabled }: Props) {
  const [open, setOpen] = usePersistentState('prep.bet.editorOpen', false);
  const [preview, setPreview] = useState<BrainMaskPreview | null>(null);
  const [previewFor, setPreviewFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bounds = Array.isArray(params.bounds) && params.bounds.length === 6
    ? (params.bounds as number[])
    : FULL;
  const manual = params.mask_type === 'manual';
  const intensity = Number(params.intensity_pct ?? 35);
  const ellipsoid = params.ellipsoid !== false;

  const setBound = (index: number, value: number) => {
    const next = [...bounds];
    next[index] = value;
    // keep lo < hi with a minimal gap
    const pairLo = index % 2 === 0 ? index : index - 1;
    if (next[pairLo + 1] - next[pairLo] < 0.05) {
      if (index === pairLo) next[pairLo] = Math.max(0, next[pairLo + 1] - 0.05);
      else next[pairLo + 1] = Math.min(1, next[pairLo] + 0.05);
    }
    onParams({ bounds: next.map((v) => Math.round(v * 100) / 100) });
  };

  const runPreview = async () => {
    if (!filePath) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.previewBrainMask({
        file_path: filePath,
        parameters: {
          ...(params as Record<string, number | string | boolean>),
          bounds,
        },
      });
      setPreview(res);
      setPreviewFor(filePath);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Preview failed'));
    } finally {
      setBusy(false);
    }
  };

  const isDefault = !manual && bounds.every((v, i) => v === FULL[i]);

  return (
    <div className="mt-2 rounded-lg border border-line bg-surface">
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-2 px-3 py-2 text-left"
      >
        <Crop size={14} className="text-accent" />
        <span className="text-xs font-medium text-ink flex-1">
          {t('Check & adjust the brain mask before it is applied')}
        </span>
        {!isDefault && (
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-accent-soft text-accent">
            {manual ? t('manual mask') : t('custom box')}
          </span>
        )}
      </button>

      {open && (
        <div className="px-3 pb-3 space-y-3 border-t border-line-soft pt-2.5">
          <p className="text-[11px] text-ink-muted leading-relaxed">
            {t('Preview the mask on your scan. If it cuts brain away or keeps the skull, neck or eyes, draw a box around the brain with the sliders — everything outside the box is removed. If the automatic estimate fails completely, switch to a manual mask: bright tissue inside the box becomes the brain.')}
          </p>

          <div className="flex items-center gap-1 rounded-lg border border-line overflow-hidden text-[11px] w-fit">
            <button
              onClick={() => onParams({ mask_type: params.mask_type === 'manual' ? '' : params.mask_type })}
              disabled={disabled}
              className={`px-2.5 py-1 ${!manual ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-muted'}`}
            >
              {t('Automatic + box')}
            </button>
            <button
              onClick={() => onParams({ mask_type: 'manual' })}
              disabled={disabled}
              className={`px-2.5 py-1 ${manual ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-muted'}`}
            >
              {t('Manual box mask')}
            </button>
          </div>

          <div className="space-y-2">
            {AXES.map((axis) => (
              <div key={axis.label} className="space-y-0.5">
                <div className="flex items-center justify-between text-[11px] text-ink-muted">
                  <span className="font-medium text-ink">{t(axis.label)}</span>
                  <span className="tabular-nums">
                    {Math.round(bounds[axis.i] * 100)}% – {Math.round(bounds[axis.i + 1] * 100)}%
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={bounds[axis.i]}
                    disabled={disabled}
                    onChange={(e) => setBound(axis.i, parseFloat(e.target.value))}
                    className="accent-accent"
                    aria-label={t(axis.lo)}
                    title={t(axis.lo)}
                  />
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={bounds[axis.i + 1]}
                    disabled={disabled}
                    onChange={(e) => setBound(axis.i + 1, parseFloat(e.target.value))}
                    className="accent-accent"
                    aria-label={t(axis.hi)}
                    title={t(axis.hi)}
                  />
                </div>
              </div>
            ))}
          </div>

          {manual && (
            <div className="space-y-2 rounded-lg bg-surface-2 p-2">
              <label className="block text-[11px] text-ink-muted">
                <span className="font-medium text-ink">{t('Intensity cut-off: {n}th percentile', { n: intensity })}</span>
                <input
                  type="range"
                  min={5}
                  max={80}
                  step={1}
                  value={intensity}
                  disabled={disabled}
                  onChange={(e) => onParams({ intensity_pct: Number(e.target.value) })}
                  className="w-full accent-accent"
                />
                {t('Voxels inside the box brighter than this are kept. Raise it if skull or dura survive, lower it if brain tissue disappears.')}
              </label>
              <label className="flex items-center gap-2 text-[11px] text-ink">
                <input
                  type="checkbox"
                  checked={ellipsoid}
                  disabled={disabled}
                  onChange={(e) => onParams({ ellipsoid: e.target.checked })}
                  className="w-3.5 h-3.5"
                />
                {t('Round the box into an ellipsoid (follows the shape of the head)')}
              </label>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              onClick={runPreview}
              disabled={busy || !filePath}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg bg-accent text-on-accent disabled:opacity-50"
              title={filePath ? t('Estimate the mask with these settings — nothing is written') : t('Pick an input file first')}
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />}
              {t('Preview mask')}
            </button>
            <button
              onClick={() => onParams({ bounds: FULL, mask_type: '', intensity_pct: 35, ellipsoid: true })}
              disabled={disabled || isDefault}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg border border-line text-ink-muted hover:bg-surface-3 disabled:opacity-40"
            >
              <RotateCcw size={12} /> {t('Reset')}
            </button>
          </div>

          {error && <p className="text-[11px] text-signal-neg">{error}</p>}

          {preview && previewFor === filePath && (
            <figure className="space-y-1">
              <img src={preview.png} alt={t('Brain mask preview')} className="w-full rounded border border-line bg-black" />
              <figcaption className="text-[11px] text-ink-muted leading-relaxed">
                {t('Red = kept as brain, dashed blue = your box. Mask {ml} ml ({pct}% of the image), estimator', { ml: preview.brain_volume_ml, pct: (preview.brain_fraction * 100).toFixed(1) })}{' '}
                <code>{preview.mask_estimator}</code>. {t('An adult brain is roughly 1100–1700 ml. Nothing has been written yet — press Run to apply exactly this mask.')}
              </figcaption>
            </figure>
          )}
        </div>
      )}
    </div>
  );
}
