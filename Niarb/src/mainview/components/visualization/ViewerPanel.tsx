import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { Niivue } from '@niivue/niivue';
import { NiiVueViewer } from './NiiVueViewer';
import type { CrosshairReading } from './NiiVueViewer';
import { BoldChart } from './BoldChart';
import { useOverlayStore } from '../../stores/overlayStore';
import type { PanelId } from '../../stores/overlayStore';
import { extractTimeseries } from '../../services/niftiLoader';
import type { DatasetFile, NiftiVolume } from '../../types';
import { t as tr } from '../../i18n';

export interface PanelCrosshair {
  x: number;
  y: number;
  z: number;
  /** The value each visible layer holds here, keyed by layer name. */
  values: Record<string, number>;
}

interface Props {
  panel: PanelId;
  file: DatasetFile | null;
  volume: NiftiVolume | null;
  files: DatasetFile[];
  onSelectFile: (fileId: string) => void;
  mode: '2d' | '2d3d';
  sliceAxis?: 'axial' | 'sagittal' | 'coronal' | 'all';
  showCrosshair: boolean;
  crosshair: PanelCrosshair;
  onCrosshair: (c: PanelCrosshair) => void;
  gotoVoxel?: { x: number; y: number; z: number; n: number } | null;
  /** Name of the region under the crosshair, resolved by the page. */
  regionLabel?: string | null;
  onReady?: (nv: Niivue) => void;
  /** Show the file selector; hidden when the panel has only one candidate. */
  compact?: boolean;
}

/**
 * One viewer panel: its own NiiVue canvas, its own layer stack, its own
 * crosshair. Two of these side by side is CLAUDE.md §4.3's two-participant
 * comparison — nothing is shared between them except the link toggle.
 */
export function ViewerPanel({
  panel,
  file,
  volume,
  files,
  onSelectFile,
  mode,
  sliceAxis = 'all',
  showCrosshair,
  crosshair,
  onCrosshair,
  gotoVoxel,
  regionLabel,
  onReady,
  compact = false,
}: Props) {
  const layers = useOverlayStore((s) => s.panels[panel]);
  const [timepoint, setTimepoint] = useState(0);
  const [playing, setPlaying] = useState(false);

  const is4D = (volume?.timepoints ?? 1) > 1;
  const totalTimepoints = volume?.timepoints ?? 1;

  useEffect(() => {
    setTimepoint(0);
    setPlaying(false);
  }, [file?.id]);

  useEffect(() => {
    if (!playing || !is4D) return;
    const id = setInterval(() => {
      setTimepoint((t) => {
        if (t + 1 >= totalTimepoints) {
          setPlaying(false);
          return t;
        }
        return t + 1;
      });
    }, 200);
    return () => clearInterval(id);
  }, [playing, is4D, totalTimepoints]);

  const handleCrosshair = useCallback(
    (reading: CrosshairReading) => {
      onCrosshair({ ...reading.vox, values: reading.values });
    },
    [onCrosshair],
  );

  const boldTimeseries = useMemo(() => {
    if (!volume || !is4D) return null;
    return extractTimeseries(volume, crosshair.x, crosshair.y, crosshair.z);
  }, [volume, is4D, crosshair.x, crosshair.y, crosshair.z]);

  return (
    <div className="flex flex-col min-h-0 gap-2">
      <div className="flex items-center gap-2 px-2 py-1 bg-surface-2 border border-line rounded-lg text-[11px] text-ink-muted flex-shrink-0">
        <span className="font-semibold text-ink">{tr('Panel {p}', { p: panel })}</span>
        {!compact && files.length > 0 && (
          <select
            value={file?.id || ''}
            onChange={(e) => onSelectFile(e.target.value)}
            className="min-w-0 flex-1 text-[11px] border border-line rounded px-1 py-0.5 bg-surface text-ink"
          >
            <option value="">{tr('— choose a file —')}</option>
            {files.filter((f) => f.origin !== 'preprocessed').map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
            {files.some((f) => f.origin === 'preprocessed') && (
              <optgroup label={tr('Preprocessed outputs')}>
                {files.filter((f) => f.origin === 'preprocessed').map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}
        <span className="ml-auto tabular-nums" title={tr('Crosshair position in the file\'s voxel indices')}>
          {tr('vox')} ({crosshair.x}, {crosshair.y}, {crosshair.z})
        </span>
        {regionLabel && (
          <span className="text-accent font-medium truncate max-w-[160px]" title={regionLabel}>
            {regionLabel}
          </span>
        )}
      </div>

      <div className="flex-1 relative rounded-lg border border-line overflow-hidden min-h-[320px] bg-black">
        {layers.length === 0 ? (
          <div className="w-full h-full flex items-center justify-center text-xs text-ink-muted px-6 text-center">
            {tr('Nothing loaded in this panel. Pick a file above, or add a layer.')}
          </div>
        ) : (
          <NiiVueViewer
            layers={layers}
            fallbackVolume={volume}
            mode={mode}
            sliceAxis={sliceAxis}
            showCrosshair={showCrosshair}
            onCrosshairChange={handleCrosshair}
            gotoVoxel={gotoVoxel}
            timepoint={is4D ? timepoint : undefined}
            onReady={onReady}
          />
        )}
      </div>

      {is4D && boldTimeseries && (
        <div className="flex-shrink-0 bg-surface-2 rounded-lg border border-line overflow-hidden">
          <div className="flex items-center gap-2 px-2 py-1 border-b border-line">
            <span className="text-[11px] font-medium text-ink">BOLD</span>
            <span className="text-[11px] text-ink-muted">
              {tr('vox')} ({crosshair.x}, {crosshair.y}, {crosshair.z})
            </span>
            <span className="text-[11px] text-signal-warn font-mono">
              t={timepoint}/{totalTimepoints - 1}
            </span>
            <button
              onClick={() => setPlaying((p) => !p)}
              className="p-0.5 text-ink-muted hover:text-accent"
              title={playing ? tr('Pause') : tr('Play through the volumes')} aria-label={playing ? tr('Pause') : tr('Play through the volumes')}
            >
              {playing ? <Pause size={11} /> : <Play size={11} />}
            </button>
            <input
              type="range"
              min={0}
              max={totalTimepoints - 1}
              value={timepoint}
              onChange={(e) => setTimepoint(parseInt(e.target.value, 10))}
              className="flex-1 h-1 accent-signal-warn"
            />
          </div>
          <div className="h-16">
            <BoldChart
              timeseries={boldTimeseries}
              currentTimepoint={timepoint}
              onTimepointChange={setTimepoint}
            />
          </div>
        </div>
      )}
    </div>
  );
}
