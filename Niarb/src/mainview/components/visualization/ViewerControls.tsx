import { Crosshair, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { Tooltip } from '../common/Tooltip';
import { t } from '../../i18n';

/** How the viewer cuts through the brain. 'all' is MRIcroGL's three-up view. */
export type SliceView = 'all' | 'axial' | 'sagittal' | 'coronal';

/**
 * Controls that apply to the whole panel: how the brain is cut, and whether
 * the crosshair is drawn. 2D vs 2D + 3D lives in the viewer toolbar.
 *
 * Colormap, opacity and threshold used to live here. They are now per layer,
 * in the Layers panel, because a single global "overlay opacity" could not
 * describe a stack of an atlas over a stat map over an anatomy — and a slider
 * that changes nothing is worse than no slider.
 */
export function ViewerControls() {
  const { viewerState, updateViewerState } = useAppStore();

  return (
    <div className="bg-surface-2 border border-line rounded-xl p-3 space-y-4">
      <h3 className="font-semibold text-ink text-sm flex items-center gap-2">
        <SlidersHorizontal size={15} />
        {t('Viewer')}
      </h3>

      {/* Slice view */}
      <div>
        <label className="text-xs font-medium text-ink mb-1.5 flex items-center gap-1">
          {t('Slices')}
          <Tooltip content={t('All three at once, or a single orientation filling the panel. Axial = from above, Sagittal = from the side, Coronal = from the front.')} />
        </label>
        <div className="grid grid-cols-4 gap-1.5">
          {(
            [
              { axis: 'all', label: t('All') },
              { axis: 'axial', label: t('Ax') },
              { axis: 'sagittal', label: t('Sag') },
              { axis: 'coronal', label: t('Cor') },
            ] as Array<{ axis: SliceView; label: string }>
          ).map(({ axis, label }) => (
            <button
              key={axis}
              onClick={() => updateViewerState({ sliceView: axis })}
              className={`px-1 py-1.5 text-xs rounded-lg transition-colors ${
                (viewerState.sliceView ?? 'all') === axis
                  ? 'bg-accent text-on-accent'
                  : 'bg-surface-3 text-ink hover:bg-surface-3'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <label className="flex items-center gap-2.5 cursor-pointer">
        <input
          type="checkbox"
          checked={viewerState.showCrosshair}
          onChange={(e) => updateViewerState({ showCrosshair: e.target.checked })}
          className="w-4 h-4 text-accent rounded focus:ring-accent"
        />
        <Crosshair size={14} className="text-ink-muted" />
        <span className="text-xs text-ink">{t('Show crosshair')}</span>
      </label>

      <p className="text-[11px] text-ink-muted leading-snug">
        {t('Colour, opacity and threshold belong to each layer — open a layer in the Layers panel above to change them.')}
      </p>

      <button
        onClick={() =>
          updateViewerState({
            mode: '2d',
            sliceView: 'all',
            showCrosshair: true,
          })
        }
        className="w-full flex items-center justify-center gap-2 px-3 py-1.5 text-xs text-ink-muted bg-surface-3 rounded-lg hover:bg-surface-3 transition-colors"
      >
        <RotateCcw size={13} />
        {t('Reset')}
      </button>
    </div>
  );
}
