import { Crosshair, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { Tooltip } from '../common/Tooltip';
import type { ViewMode } from '../../types';

/** How the viewer cuts through the brain. 'all' is MRIcroGL's three-up view. */
export type SliceView = 'all' | 'axial' | 'sagittal' | 'coronal';

/**
 * Controls that apply to the whole panel: how the brain is cut, and whether
 * the crosshair is drawn.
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
        Viewer
      </h3>

      {/* View Mode */}
      <div>
        <label className="text-xs font-medium text-ink mb-1.5 block">View mode</label>
        <div className="flex gap-1.5">
          {[
            {
              mode: '2d' as ViewMode,
              label: '2D',
              hint: 'Orthogonal slices, MRIcroGL-style',
            },
            {
              mode: '3d' as ViewMode,
              label: '3D',
              hint: 'Volume rendering of your data, overlays included',
            },
            {
              mode: 'split' as ViewMode,
              label: '+ Surface',
              hint: 'Slices next to the educational surface brain',
            },
          ].map(({ mode, label, hint }) => (
            <button
              key={mode}
              title={hint}
              onClick={() => updateViewerState({ mode })}
              className={`flex-1 px-2 py-1.5 text-xs rounded-lg transition-colors ${
                viewerState.mode === mode
                  ? 'bg-accent text-white'
                  : 'bg-surface-3 text-ink hover:bg-surface-3'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Slice view */}
      {viewerState.mode !== '3d' && (
        <div>
          <label className="text-xs font-medium text-ink mb-1.5 flex items-center gap-1">
            Slices
            <Tooltip content="All three at once, or a single orientation filling the panel. Axial = from above, Sagittal = from the side, Coronal = from the front." />
          </label>
          <div className="grid grid-cols-4 gap-1.5">
            {(
              [
                { axis: 'all', label: 'All' },
                { axis: 'axial', label: 'Ax' },
                { axis: 'sagittal', label: 'Sag' },
                { axis: 'coronal', label: 'Cor' },
              ] as Array<{ axis: SliceView; label: string }>
            ).map(({ axis, label }) => (
              <button
                key={axis}
                onClick={() => updateViewerState({ sliceView: axis })}
                className={`px-1 py-1.5 text-xs rounded-lg transition-colors ${
                  (viewerState.sliceView ?? 'all') === axis
                    ? 'bg-accent text-white'
                    : 'bg-surface-3 text-ink hover:bg-surface-3'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <label className="flex items-center gap-2.5 cursor-pointer">
        <input
          type="checkbox"
          checked={viewerState.showCrosshair}
          onChange={(e) => updateViewerState({ showCrosshair: e.target.checked })}
          className="w-4 h-4 text-accent rounded focus:ring-accent"
        />
        <Crosshair size={14} className="text-ink-muted" />
        <span className="text-xs text-ink">Show crosshair</span>
      </label>

      <p className="text-[10px] text-ink-muted leading-snug">
        Colour, opacity and threshold belong to each layer — open a layer in the
        Layers panel above to change them.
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
        Reset
      </button>
    </div>
  );
}
