import {
  Eye,
  EyeOff,
  Crosshair,
  Palette,
  SlidersHorizontal,
  Tag,
  Layers,
  RotateCcw,
} from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { Tooltip } from '../common/Tooltip';
import type { ViewMode, SliceAxis } from '../../types';

const COLORMAPS = [
  { id: 'grayscale', name: 'Grayscale', colors: ['#000', '#fff'] },
  { id: 'hot', name: 'Hot', colors: ['#000', '#f00', '#ff0', '#fff'] },
  { id: 'cool', name: 'Cool', colors: ['#00f', '#0ff'] },
  { id: 'jet', name: 'Jet', colors: ['#00f', '#0ff', '#0f0', '#ff0', '#f00'] },
  { id: 'rdbu', name: 'Red-Blue', colors: ['#2166ac', '#fff', '#b2182b'] },
];

export function ViewerControls() {
  const { viewerState, updateViewerState } = useAppStore();

  return (
    <div className="bg-surface-2 border border-line rounded-xl p-4 space-y-5">
      <h3 className="font-semibold text-ink flex items-center gap-2">
        <SlidersHorizontal size={18} />
        Viewer Controls
      </h3>

      {/* View Mode */}
      <div>
        <label className="text-sm font-medium text-ink mb-2 block">
          View Mode
        </label>
        <div className="flex gap-2">
          {[
            { mode: '2d' as ViewMode, label: '2D Slices' },
            { mode: '3d' as ViewMode, label: '3D Brain' },
            { mode: 'split' as ViewMode, label: 'Split View' },
          ].map(({ mode, label }) => (
            <button
              key={mode}
              onClick={() => updateViewerState({ mode })}
              className={`flex-1 px-3 py-2 text-sm rounded-lg transition-colors ${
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

      {/* Slice Axis (for 2D) */}
      {(viewerState.mode === '2d' || viewerState.mode === 'split') && (
        <div>
          <label className="text-sm font-medium text-ink mb-2 flex items-center gap-1">
            Slice Orientation
            <Tooltip content="Choose how to cut through the brain. Axial = top view, Sagittal = side view, Coronal = front view." />
          </label>
          <div className="flex gap-2">
            {[
              { axis: 'axial' as SliceAxis, label: 'Axial' },
              { axis: 'sagittal' as SliceAxis, label: 'Sagittal' },
              { axis: 'coronal' as SliceAxis, label: 'Coronal' },
            ].map(({ axis, label }) => (
              <button
                key={axis}
                onClick={() => updateViewerState({ sliceAxis: axis })}
                className={`flex-1 px-3 py-2 text-sm rounded-lg transition-colors ${
                  viewerState.sliceAxis === axis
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

      {/* Colormap */}
      <div>
        <label className="text-sm font-medium text-ink mb-2 flex items-center gap-1">
          <Palette size={14} />
          Colormap
          <Tooltip content="The color scheme used to display intensity values. Hot/Jet are good for activation maps. Grayscale is standard for anatomical images." />
        </label>
        <div className="space-y-2">
          {COLORMAPS.map((cm) => (
            <button
              key={cm.id}
              onClick={() => updateViewerState({ colormap: cm.id })}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                viewerState.colormap === cm.id
                  ? 'bg-accent-soft border border-accent'
                  : 'hover:bg-surface-3 border border-transparent'
              }`}
            >
              <div
                className="w-20 h-4 rounded"
                style={{
                  background: `linear-gradient(to right, ${cm.colors.join(', ')})`,
                }}
              />
              <span className="text-sm text-ink">{cm.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Opacity */}
      <div>
        <label className="text-sm font-medium text-ink mb-2 flex items-center gap-1">
          <Layers size={14} />
          Overlay Opacity: {Math.round(viewerState.opacity * 100)}%
          <Tooltip content="Control the transparency of activation maps overlaid on the brain." />
        </label>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={viewerState.opacity}
          onChange={(e) => updateViewerState({ opacity: parseFloat(e.target.value) })}
          className="w-full h-2 bg-surface-3 rounded-lg appearance-none cursor-pointer accent-accent"
        />
      </div>

      {/* Threshold */}
      <div>
        <label className="text-sm font-medium text-ink mb-2 flex items-center gap-1">
          Threshold: {Math.round(viewerState.threshold * 100)}%
          <Tooltip content="Only show voxels above this intensity value. Increase to see only the strongest activations." />
        </label>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={viewerState.threshold}
          onChange={(e) => updateViewerState({ threshold: parseFloat(e.target.value) })}
          className="w-full h-2 bg-surface-3 rounded-lg appearance-none cursor-pointer accent-accent"
        />
      </div>

      {/* Toggle Options */}
      <div className="space-y-3">
        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={viewerState.showLabels}
            onChange={(e) => updateViewerState({ showLabels: e.target.checked })}
            className="w-4 h-4 text-accent rounded focus:ring-accent"
          />
          <Tag size={14} className="text-ink-muted" />
          <span className="text-sm text-ink">Show region labels</span>
        </label>
        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={viewerState.showCrosshair}
            onChange={(e) => updateViewerState({ showCrosshair: e.target.checked })}
            className="w-4 h-4 text-accent rounded focus:ring-accent"
          />
          <Crosshair size={14} className="text-ink-muted" />
          <span className="text-sm text-ink">Show crosshair</span>
        </label>
      </div>

      {/* Reset */}
      <button
        onClick={() =>
          updateViewerState({
            mode: '2d',
            sliceAxis: 'axial',
            opacity: 0.7,
            threshold: 0.5,
            colormap: 'hot',
            showLabels: true,
            showCrosshair: true,
          })
        }
        className="w-full flex items-center justify-center gap-2 px-4 py-2 text-sm text-ink-muted bg-surface-3 rounded-lg hover:bg-surface-3 transition-colors"
      >
        <RotateCcw size={14} />
        Reset Controls
      </button>
    </div>
  );
}
