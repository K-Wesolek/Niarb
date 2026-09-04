import { useState, useCallback, useEffect, useMemo } from 'react';
import { ArrowLeft, ArrowRight, Brain, Maximize2, Minimize2, Map, Settings, Play, Pause, Activity, ChevronDown, ChevronRight, Layers, Eraser } from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { SliceViewer2D } from './SliceViewer2D';
import { NiiVueViewer } from './NiiVueViewer';
import { BrainSurfaceViewer } from './BrainSurfaceViewer';
import { BrainBrowserViewer } from './BrainBrowserViewer';
import { ViewerControls } from './ViewerControls';
import { FunctionalConnectivityPanel } from './FunctionalConnectivityPanel';
import { useAppStore } from '../../stores/appStore';
import { api } from '../../services/api';
import { extractTimeseries } from '../../services/niftiLoader';
import type { SliceAxis, BrainRegion, NiftiVolume } from '../../types';

// Inline BOLD timeseries chart using SVG
function BoldChart({
  timeseries,
  currentTimepoint,
  onTimepointChange,
}: {
  timeseries: Float32Array;
  currentTimepoint: number;
  onTimepointChange: (t: number) => void;
}) {
  if (timeseries.length < 2) return null;

  const width = 600;
  const height = 80;
  const padding = { top: 4, bottom: 4, left: 40, right: 8 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < timeseries.length; i++) {
    if (timeseries[i] < min) min = timeseries[i];
    if (timeseries[i] > max) max = timeseries[i];
  }
  const range = max - min || 1;

  // Build SVG path
  const points = [];
  for (let i = 0; i < timeseries.length; i++) {
    const x = padding.left + (i / (timeseries.length - 1)) * plotW;
    const y = padding.top + plotH - ((timeseries[i] - min) / range) * plotH;
    points.push(`${x},${y}`);
  }
  const pathD = 'M ' + points.join(' L ');

  // Current timepoint marker
  const markerX = padding.left + (currentTimepoint / (timeseries.length - 1)) * plotW;

  const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left - padding.left) / plotW;
    const t = Math.round(Math.max(0, Math.min(1, relX)) * (timeseries.length - 1));
    onTimepointChange(t);
  };

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-full cursor-pointer"
      preserveAspectRatio="none"
      onClick={handleClick}
    >
      <rect x={0} y={0} width={width} height={height} fill="#111827" rx={4} />
      {/* Y-axis labels */}
      <text x={padding.left - 4} y={padding.top + 10} textAnchor="end" fill="#9ca3af" fontSize={9}>
        {max.toFixed(0)}
      </text>
      <text x={padding.left - 4} y={height - padding.bottom} textAnchor="end" fill="#9ca3af" fontSize={9}>
        {min.toFixed(0)}
      </text>
      {/* Signal line */}
      <path d={pathD} fill="none" stroke="#60a5fa" strokeWidth={1.5} />
      {/* Current timepoint marker */}
      <line
        x1={markerX}
        y1={padding.top}
        x2={markerX}
        y2={height - padding.bottom}
        stroke="#f59e0b"
        strokeWidth={1.5}
        strokeDasharray="3,2"
      />
      {/* Mean line */}
      {(() => {
        let sum = 0;
        for (let i = 0; i < timeseries.length; i++) sum += timeseries[i];
        const mean = sum / timeseries.length;
        const meanY = padding.top + plotH - ((mean - min) / range) * plotH;
        return (
          <line
            x1={padding.left}
            y1={meanY}
            x2={width - padding.right}
            y2={meanY}
            stroke="#4ade80"
            strokeWidth={0.5}
            strokeDasharray="4,4"
            opacity={0.5}
          />
        );
      })()}
    </svg>
  );
}

export function VisualizationPage() {
  const {
    activeVolume,
    dataset,
    activeFileId,
    setActiveVolume,
    viewerState,
    updateViewerState,
    setCurrentPage,
    backendStatus,
    addNotification,
  } = useAppStore();

  const [selectedRegion, setSelectedRegion] = useState<BrainRegion | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [useNiivue, setUseNiivue] = useState(true); // NiiVue engine by default
  const [viewer3D, setViewer3D] = useState<'brainbrowser' | 'threejs'>('brainbrowser');
  const [showAtlas, setShowAtlas] = useState(false);
  const [atlasVolume, setAtlasVolume] = useState<NiftiVolume | null>(null);
  const [atlasLabels, setAtlasLabels] = useState<Record<number, string>>({});
  // WP4: atlas spatial metadata (affine + voxel size + world bbox) for
  // correct overlay registration when the subject grid differs from atlas grid.
  const [atlasSpatialMeta, setAtlasSpatialMeta] = useState<{
    affine: number[][];
    shape: number[];
    voxel_size: number[];
    sform_code: number;
    qform_code: number;
    world_bbox: { min: number[]; max: number[] };
  } | null>(null);
  const [selectedAtlas, setSelectedAtlas] = useState<string>('aal');
  const [loadingAtlas, setLoadingAtlas] = useState(false);
  const [crosshairRegion, setCrosshairRegion] = useState<string | null>(null);
  const [currentTimepoint, setCurrentTimepoint] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [boldMap, setBoldMap] = useState<Record<number, number> | undefined>(undefined);
  const [loadingBold, setLoadingBold] = useState(false);
  const [showConnectivity, setShowConnectivity] = useState(false);
  // Statistical/file overlay (F-map or a loaded NIfTI) + its display threshold.
  const [statOverlayUrl, setStatOverlayUrl] = useState<string | null>(null);
  const [statOverlayThreshold, setStatOverlayThreshold] = useState(0.3);
  // Imperative "jump crosshair to this voxel" request (n = nonce to re-fire).
  const [gotoVoxel, setGotoVoxel] = useState<{ x: number; y: number; z: number; n: number } | null>(null);

  const is4D = (activeVolume?.timepoints ?? 1) > 1;
  const totalTimepoints = activeVolume?.timepoints ?? 1;

  // Crosshair position in 3D voxel coordinates
  const [crosshairPos, setCrosshairPos] = useState<{ x: number; y: number; z: number }>({
    x: 90, y: 90, z: 90,
  });

  // Initialize crosshair to center when volume changes
  useEffect(() => {
    if (activeVolume) {
      const [sx, sy, sz] = activeVolume.shape;
      const center = { x: Math.floor(sx / 2), y: Math.floor(sy / 2), z: Math.floor(sz / 2) };
      setCrosshairPos(center);
      updateViewerState({
        sliceIndex: { axial: center.z, sagittal: center.x, coronal: center.y },
      });
      setCurrentTimepoint(0);
      setIsPlaying(false);
    }
  }, [activeVolume]);

  // Auto-play timepoints for 4D data
  useEffect(() => {
    if (!isPlaying || !is4D) return;
    const interval = setInterval(() => {
      setCurrentTimepoint((t) => {
        const next = t + 1;
        if (next >= totalTimepoints) {
          setIsPlaying(false);
          return t;
        }
        return next;
      });
    }, 200);
    return () => clearInterval(interval);
  }, [isPlaying, is4D, totalTimepoints]);

  // Keyboard shortcuts for viewer navigation
  useEffect(() => {
    if (!activeVolume) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if user is typing in an input
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      const [sx, sy, sz] = activeVolume.shape;

      switch (e.key) {
        // Slice navigation
        case 'ArrowUp':
          e.preventDefault();
          updateViewerState({ sliceIndex: { ...viewerState.sliceIndex, axial: Math.min(sz - 1, viewerState.sliceIndex.axial + 1) } });
          break;
        case 'ArrowDown':
          e.preventDefault();
          updateViewerState({ sliceIndex: { ...viewerState.sliceIndex, axial: Math.max(0, viewerState.sliceIndex.axial - 1) } });
          break;
        case 'ArrowLeft':
          e.preventDefault();
          updateViewerState({ sliceIndex: { ...viewerState.sliceIndex, coronal: Math.max(0, viewerState.sliceIndex.coronal - 1) } });
          break;
        case 'ArrowRight':
          e.preventDefault();
          updateViewerState({ sliceIndex: { ...viewerState.sliceIndex, coronal: Math.min(sy - 1, viewerState.sliceIndex.coronal + 1) } });
          break;

        // View mode switching
        case '1':
          updateViewerState({ mode: '2d' });
          break;
        case '2':
          updateViewerState({ mode: '3d' });
          break;
        case '3':
          updateViewerState({ mode: 'split' });
          break;

        // Play/pause 4D
        case ' ':
          e.preventDefault();
          if (is4D) setIsPlaying(p => !p);
          break;

        // Toggle crosshair
        case 'c':
        case 'C':
          updateViewerState({ showCrosshair: !viewerState.showCrosshair });
          break;

        // Toggle atlas
        case 'a':
        case 'A':
          setShowAtlas(s => !s);
          break;

        // Colormap cycling
        case 'm':
        case 'M': {
          const colormaps = ['grayscale', 'hot', 'cool', 'jet', 'rdbu'];
          const idx = colormaps.indexOf(viewerState.colormap);
          updateViewerState({ colormap: colormaps[(idx + 1) % colormaps.length] });
          break;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeVolume, viewerState.sliceIndex, viewerState.colormap, viewerState.showCrosshair, is4D, updateViewerState]);

  // Load atlas labels + volume data (for both NiiVue and legacy viewer)
  const loadAtlas = useCallback(async (atlasId: string) => {
    if (!backendStatus.connected) return;
    setLoadingAtlas(true);
    try {
      // Load labels (lightweight, needed for crosshair lookup)
      const labels = await api.getAtlasLabels(atlasId);
      const labelMap: Record<number, string> = {};
      labels.forEach((l) => {
        labelMap[l.index] = l.name;
      });
      setAtlasLabels(labelMap);

      // Always load atlas volume data — needed for legacy viewer overlays
      // AND as fallback for NiiVue when URL-based loading fails (e.g. webview fetch issues)
      try {
        const volData = await api.getAtlasVolume(atlasId);
        if (volData?.volume) {
          setAtlasVolume(volData.volume);
        }
      } catch (volErr) {
        console.warn('Atlas volume load failed:', volErr);
      }

      // WP4: fetch the atlas affine metadata. The on-disk NIfTI has the
      // authoritative sform already, but exposing affine/voxel-size/world-bbox
      // here makes overlay composition with the subject grid possible without
      // re-reading the file. Cheap, additive — failures are non-fatal.
      try {
        const meta = await api.getAtlasAffine(atlasId);
        setAtlasSpatialMeta(meta);
      } catch (affErr) {
        setAtlasSpatialMeta(null);
        console.warn('Atlas affine load failed:', affErr);
      }
    } catch (err) {
      console.error('Failed to load atlas:', err);
      addNotification('error', 'Failed to load atlas. Is the backend running?');
    }
    setLoadingAtlas(false);
  }, [backendStatus.connected, addNotification]);

  useEffect(() => {
    if (showAtlas) {
      loadAtlas(selectedAtlas);
    }
  }, [showAtlas, selectedAtlas, loadAtlas]);

  const atlasLookup = useCallback((value: number): string | null => {
    return atlasLabels[value] || null;
  }, [atlasLabels]);

  // Atlas NIfTI URL for NiiVue direct loading
  const atlasUrl = backendStatus.connected ? api.getAtlasNiftiUrl(selectedAtlas) : undefined;

  // Handle crosshair change with atlas value lookup
  const handleNiivueCrosshairChange = useCallback((x: number, y: number, z: number, atlasValue?: number) => {
    setCrosshairPos({ x, y, z });
    updateViewerState({
      sliceIndex: { axial: z, sagittal: x, coronal: y },
    });
    // Look up atlas region name from value
    if (atlasValue && atlasValue > 0 && atlasLabels[atlasValue]) {
      setCrosshairRegion(atlasLabels[atlasValue]);
    } else {
      setCrosshairRegion(null);
    }
  }, [updateViewerState, atlasLabels]);

  // Unified voxel click handler
  const handleVoxelClick = useCallback((x: number, y: number, z: number) => {
    if (!activeVolume) return;
    const [sx, sy, sz] = activeVolume.shape;
    const clampedX = Math.max(0, Math.min(sx - 1, Math.round(x)));
    const clampedY = Math.max(0, Math.min(sy - 1, Math.round(y)));
    const clampedZ = Math.max(0, Math.min(sz - 1, Math.round(z)));

    setCrosshairPos({ x: clampedX, y: clampedY, z: clampedZ });
    updateViewerState({
      sliceIndex: { axial: clampedZ, sagittal: clampedX, coronal: clampedY },
    });
  }, [activeVolume, updateViewerState]);

  // Jump the crosshair to a typed-in voxel: clamp, update our state AND ask the
  // NiiVue viewer to move its crosshair there (which then re-emits the region).
  const setCrosshairAt = useCallback((x: number, y: number, z: number) => {
    if (!activeVolume) return;
    const [sx, sy, sz] = activeVolume.shape;
    const cx = Math.max(0, Math.min(sx - 1, Math.round(x)));
    const cy = Math.max(0, Math.min(sy - 1, Math.round(y)));
    const cz = Math.max(0, Math.min(sz - 1, Math.round(z)));
    setCrosshairPos({ x: cx, y: cy, z: cz });
    updateViewerState({ sliceIndex: { axial: cz, sagittal: cx, coronal: cy } });
    setGotoVoxel((prev) => ({ x: cx, y: cy, z: cz, n: (prev?.n ?? 0) + 1 }));
  }, [activeVolume, updateViewerState]);

  const handleRegionClick = (region: BrainRegion | { id: number; name: string; description: string; hemisphere: string }) => {
    // Normalize region data — BrainBrowser sends partial data without abbreviation/coordinates
    const normalized: BrainRegion = {
      id: region.id ?? 0,
      name: region.name ?? 'Unknown',
      abbreviation: ('abbreviation' in region && region.abbreviation) ? region.abbreviation : region.name?.split(' ').map(w => w[0]).join('') || '?',
      coordinates: ('coordinates' in region && region.coordinates) ? region.coordinates : [0, 0, 0],
      hemisphere: (['left', 'right', 'bilateral'].includes(region.hemisphere)
        ? region.hemisphere
        : region.hemisphere === 'L/R' ? 'bilateral'
        : region.hemisphere?.includes('L') ? 'left'
        : region.hemisphere?.includes('R') ? 'right'
        : 'bilateral') as BrainRegion['hemisphere'],
      description: region.description ?? '',
    };
    setSelectedRegion(normalized);
  };

  // Extract BOLD timeseries at crosshair (memoized)
  const boldTimeseries = useMemo(() => {
    if (!activeVolume || !is4D) return null;
    return extractTimeseries(activeVolume, crosshairPos.x, crosshairPos.y, crosshairPos.z);
  }, [activeVolume, is4D, crosshairPos.x, crosshairPos.y, crosshairPos.z]);

  // Load BOLD activation map for 3D viewer
  const loadBoldActivation = useCallback(async () => {
    if (!backendStatus.connected || !dataset) return;
    const activeFile = dataset.files.find((f) => f.id === activeFileId);
    if (!activeFile?.serverPath) return;

    setLoadingBold(true);
    try {
      const result = await api.extractBOLD({
        file_path: activeFile.serverPath,
        atlas_id: selectedAtlas,
        timepoint: is4D ? currentTimepoint : undefined,
      });
      // Map backend region names to ROI_NODES indices by AAL name matching.
      // The backend returns region names from nilearn's AAL atlas.
      // We import ROI_NODES from BrainSurfaceViewer and match by AAL name.
      const map: Record<number, number> = {};

      // ROI_NODES from BrainSurfaceViewer — matched by AAL region name
      const roiNodes = [
        { id: 1,  name: 'Precentral Gyrus' },
        { id: 2,  name: 'Precentral Gyrus' },
        { id: 3,  name: 'Superior Frontal Gyrus' },
        { id: 4,  name: 'Superior Frontal Gyrus' },
        { id: 5,  name: 'Medial Prefrontal Cortex' },
        { id: 7,  name: 'Middle Frontal Gyrus' },
        { id: 9,  name: 'Inferior Frontal Gyrus' },
        { id: 15, name: 'Supplementary Motor Area' },
        { id: 81, name: 'Superior Temporal Gyrus' },
        { id: 82, name: 'Superior Temporal Gyrus' },
        { id: 85, name: 'Middle Temporal Gyrus' },
        { id: 86, name: 'Middle Temporal Gyrus' },
        { id: 55, name: 'Fusiform Gyrus' },
        { id: 87, name: 'Temporal Pole' },
        { id: 27, name: 'Superior Parietal Gyrus' },
        { id: 28, name: 'Superior Parietal Gyrus' },
        { id: 29, name: 'Inferior Parietal Lobule' },
        { id: 30, name: 'Inferior Parietal Lobule' },
        { id: 43, name: 'Calcarine Sulcus' },
        { id: 44, name: 'Calcarine Sulcus' },
        { id: 45, name: 'Cuneus' },
        { id: 49, name: 'Lingual Gyrus' },
        { id: 37, name: 'Hippocampus' },
        { id: 38, name: 'Hippocampus' },
        { id: 41, name: 'Amygdala' },
        { id: 42, name: 'Amygdala' },
        { id: 91, name: 'Anterior Cingulate' },
        { id: 93, name: 'Posterior Cingulate' },
        { id: 95, name: 'Precuneus' },
        { id: 63, name: 'Insula' },
        { id: 77, name: 'Thalamus' },
        { id: 78, name: 'Thalamus' },
        { id: 71, name: 'Caudate Nucleus' },
        { id: 72, name: 'Caudate Nucleus' },
        { id: 73, name: 'Putamen' },
        { id: 74, name: 'Putamen' },
        { id: 99, name: 'Cerebellum' },
        { id: 100, name: 'Cerebellum' },
      ];

      for (let roiIdx = 0; roiIdx < roiNodes.length; roiIdx++) {
        const node = roiNodes[roiIdx];
        // Match backend region name to our ROI node
        const match = result.regions.find((r) => {
          const backendName = r.name.toLowerCase().replace(/\s+/g, '');
          const nodeName = node.name.toLowerCase().replace(/\s+/g, '');
          return backendName === nodeName || backendName.startsWith(nodeName) || nodeName.startsWith(backendName);
        });
        if (match) {
          map[roiIdx] = match.normalized;
        }
      }

      if (Object.keys(map).length > 0) {
        setBoldMap(map);
      }
    } catch (err) {
      console.error('BOLD extraction failed:', err);
    }
    setLoadingBold(false);
  }, [backendStatus.connected, dataset, activeFileId, selectedAtlas, is4D, currentTimepoint]);

  // File selector for switching between loaded volumes
  const loadedFiles = dataset?.files.filter((f) => f.loaded && f.volume) || [];

  // Auto-select first loaded file if no active volume
  useEffect(() => {
    if (!activeVolume && loadedFiles.length > 0) {
      const first = loadedFiles[0];
      if (first.volume) {
        setActiveVolume(first.volume, first.id);
      }
    }
  }, [activeVolume, loadedFiles.length]);

  if (!activeVolume) {
    return (
      <PageLayout
        title="Brain Visualization"
        subtitle="View your brain data in 2D slices or interactive 3D"
      >
        <div className="max-w-2xl mx-auto text-center py-20">
          <Brain size={64} className="mx-auto text-ink-muted mb-6" />
          <h3 className="text-xl font-medium text-ink mb-2">No Data Loaded</h3>
          <p className="text-ink-muted mb-6">
            Upload and load a NIfTI file first to start exploring brain data.
          </p>
          <button
            onClick={() => setCurrentPage('upload')}
            className="inline-flex items-center gap-2 px-6 py-3 bg-accent text-white rounded-lg hover:bg-accent transition-colors"
          >
            <ArrowLeft size={18} />
            Go to Upload
          </button>
        </div>
      </PageLayout>
    );
  }

  const containerClass = isFullscreen
    ? 'fixed inset-0 z-50 flex flex-col bg-surface'
    : 'flex flex-col h-[calc(100vh-12rem)]';

  return (
    <PageLayout
      title="Brain Visualization"
      subtitle={isFullscreen ? undefined : 'Explore your brain data interactively'}
    >
      <div className={containerClass}>
        {/* Toolbar — inside the viewer container so it's always visible */}
        <div className="flex items-center justify-between px-4 py-2 bg-surface-2 border-b border-line flex-shrink-0">
          <div className="flex items-center gap-4 text-sm text-ink-muted">
            {/* File selector */}
            {loadedFiles.length > 1 && (
              <select
                value={activeFileId || ''}
                onChange={(e) => {
                  const file = loadedFiles.find((f) => f.id === e.target.value);
                  if (file?.volume) setActiveVolume(file.volume, file.id);
                }}
                className="px-2 py-1 text-sm border border-line rounded-lg"
              >
                {loadedFiles.map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            )}
            <span className="hidden sm:inline">
              <strong>Dims:</strong> {activeVolume.shape.join(' x ')}
              {is4D && ` x ${totalTimepoints}t`}
            </span>
            <span className="hidden md:inline">
              <strong>Voxel:</strong> {activeVolume.header.pixDims.slice(1, 4).map((d) => d.toFixed(1)).join(' x ')} mm
            </span>
            <span>
              <strong>XYZ:</strong> ({crosshairPos.x}, {crosshairPos.y}, {crosshairPos.z})
            </span>
            {showAtlas && crosshairRegion && (
              <span className="text-accent font-medium truncate max-w-[200px]" title={crosshairRegion}>
                {crosshairRegion}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Atlas toggle */}
            {showAtlas && (
              <select
                value={selectedAtlas}
                onChange={(e) => {
                  setSelectedAtlas(e.target.value);
                  setAtlasVolume(null);
                  setAtlasLabels({});
                  setAtlasSpatialMeta(null);
                }}
                className="text-xs border border-line rounded px-1 py-1"
                title={atlasSpatialMeta ? `voxel ${atlasSpatialMeta.voxel_size.map((v) => v.toFixed(1)).join('×')} mm · grid ${atlasSpatialMeta.shape.join('×')} · sform=${atlasSpatialMeta.sform_code}` : undefined}
              >
                <option value="aal">AAL (116)</option>
                <option value="aicha">AICHA (192)</option>
                <option value="natbrainlab">NatBrainLab (32)</option>
                <option value="harvard_oxford">Harvard-Oxford (48)</option>
                <option value="destrieux">Destrieux (148)</option>
              </select>
            )}
            <button
              onClick={() => setShowAtlas(!showAtlas)}
              className={`p-1.5 border rounded-lg transition-colors ${
                showAtlas
                  ? 'text-accent bg-accent-soft border-accent'
                  : 'text-ink-muted bg-surface-2 border-line hover:bg-surface-3'
              }`}
              title="Toggle atlas overlay"
            >
              <Map size={16} />
            </button>
            {loadingAtlas && <span className="text-xs text-ink-muted">loading...</span>}
            {showAtlas && !backendStatus.connected && (
              <span className="text-xs text-signal-neg">Backend needed for atlas</span>
            )}

            {/* Overlay + ROI drawing (NiiVue engine only) */}
            {(viewerState.mode === '3d' || useNiivue) && (
              <>
                <button
                  onClick={async () => {
                    const p = await api.pickFile();
                    if (p) {
                      setStatOverlayUrl(api.getFileNiftiUrl(p));
                      addNotification('success', `Overlay loaded: ${p.split('/').pop()}`);
                    }
                  }}
                  disabled={!backendStatus.connected}
                  className="p-1.5 border rounded-lg text-ink-muted bg-surface-2 border-line hover:bg-surface-3 disabled:opacity-40 transition-colors"
                  title="Load a NIfTI overlay from a file (e.g. FSL/MRIcron map)"
                >
                  <Layers size={16} />
                </button>
                {statOverlayUrl && (
                  <button
                    onClick={() => setStatOverlayUrl(null)}
                    className="p-1.5 border rounded-lg text-signal-neg bg-surface-2 border-line hover:bg-surface-3 transition-colors"
                    title="Remove overlay"
                  >
                    <Eraser size={16} />
                  </button>
                )}
              </>
            )}

            {/* NiiVue engine toggle (for 2D modes) */}
            {viewerState.mode !== '3d' && (
              <button
                onClick={() => setUseNiivue(!useNiivue)}
                className={`px-2 py-1 text-xs border rounded-lg transition-colors ${
                  useNiivue
                    ? 'text-signal-pos bg-signal-pos-soft border-signal-pos'
                    : 'text-ink-muted bg-surface-2 border-line hover:bg-surface-3'
                }`}
                title={useNiivue ? 'Using NiiVue engine (MRIcroGL)' : 'Using legacy canvas engine'}
              >
                {useNiivue ? 'NiiVue' : 'Legacy'}
              </button>
            )}

            {/* 3D engine toggle (for 3D/split modes) */}
            {(viewerState.mode === '3d' || viewerState.mode === 'split') && (
              <>
                <button
                  onClick={() => setViewer3D(viewer3D === 'brainbrowser' ? 'threejs' : 'brainbrowser')}
                  className={`px-2 py-1 text-xs border rounded-lg transition-colors ${
                    viewer3D === 'brainbrowser'
                      ? 'text-accent bg-accent-soft border-accent'
                      : 'text-signal-pos bg-signal-pos-soft border-signal-pos'
                  }`}
                  title={viewer3D === 'brainbrowser' ? 'BrainBrowser surface viewer' : 'Three.js surface viewer with labels'}
                >
                  {viewer3D === 'brainbrowser' ? 'BrainBrowser' : 'Three.js'}
                </button>
                {/* BOLD mapping button — only for Three.js viewer with backend + uploaded file */}
                {viewer3D === 'threejs' && backendStatus.connected && dataset?.files.find((f) => f.id === activeFileId)?.serverPath && (
                  <button
                    onClick={() => boldMap ? setBoldMap(undefined) : loadBoldActivation()}
                    disabled={loadingBold}
                    className={`px-2 py-1 text-xs border rounded-lg transition-colors ${
                      boldMap
                        ? 'text-signal-warn bg-signal-warn-soft border-signal-warn'
                        : 'text-ink-muted bg-surface-2 border-line hover:bg-surface-3'
                    }`}
                    title={boldMap ? 'Hide BOLD activation map' : 'Map BOLD signal onto brain regions'}
                  >
                    {loadingBold ? 'Loading...' : boldMap ? 'BOLD On' : 'BOLD Map'}
                  </button>
                )}
              </>
            )}

            <button
              onClick={() => setShowControls(!showControls)}
              className={`p-1.5 border rounded-lg transition-colors ${
                showControls
                  ? 'text-accent bg-accent-soft border-accent'
                  : 'text-ink-muted bg-surface-2 border-line hover:bg-surface-3'
              }`}
              title="Toggle controls panel"
            >
              <Settings size={16} />
            </button>

            <button
              onClick={() => setIsFullscreen(!isFullscreen)}
              className="p-1.5 text-ink-muted bg-surface-2 border border-line rounded-lg hover:bg-surface-3 transition-colors"
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            >
              {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>

            {!isFullscreen && (
              <button
                onClick={() => setCurrentPage('analysis')}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-accent text-white rounded-lg hover:bg-accent"
              >
                Analysis <ArrowRight size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Main content: viewer + sidebar */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Viewer column */}
          <div className="flex-1 flex flex-col min-h-0 min-w-0 p-3 gap-3 overflow-y-auto">
            {/* 3D mode: BrainBrowser or Three.js surface viewer */}
            {viewerState.mode === '3d' ? (
              <div className="flex-1 relative rounded-lg shadow-sm border border-line overflow-hidden min-h-[440px]">
                {viewer3D === 'brainbrowser' ? (
                  <BrainBrowserViewer onRegionClick={handleRegionClick} />
                ) : (
                  <BrainSurfaceViewer onRegionClick={handleRegionClick} boldMap={boldMap} />
                )}
              </div>
            ) : viewerState.mode === 'split' ? (
              /* Split mode: slice viewer + 3D brain surface */
              <div className="flex-1 grid grid-cols-2 gap-3 min-h-[440px]">
                <div className="bg-surface-2 rounded-lg shadow-sm border border-line overflow-hidden min-h-0">
                  {useNiivue ? (
                    <NiiVueViewer
                      volume={activeVolume}
                      fileId={activeFileId}
                      mode="multiplanar"
                      colormap={viewerState.colormap}
                      opacity={viewerState.opacity}
                      showCrosshair={viewerState.showCrosshair}
                      onCrosshairChange={handleNiivueCrosshairChange}
                      atlasVolume={atlasVolume}
                      showAtlas={showAtlas}
                      atlasUrl={atlasUrl}
                      statOverlayUrl={statOverlayUrl}
                    />
                  ) : (
                    <SliceViewer2D
                      volume={activeVolume}
                      axis={viewerState.sliceAxis}
                      sliceIndex={viewerState.sliceIndex[viewerState.sliceAxis]}
                      timepoint={currentTimepoint}
                      crosshairPos={crosshairPos}
                      onVoxelClick={handleVoxelClick}
                      showCrosshair={viewerState.showCrosshair}
                      colormap={viewerState.colormap}
                      overlayOpacity={viewerState.opacity}
                      overlayThreshold={viewerState.threshold}
                      atlasVolume={showAtlas ? atlasVolume || undefined : undefined}
                      atlasLookup={showAtlas ? atlasLookup : undefined}
                      showAtlas={showAtlas}
                    />
                  )}
                </div>
                <div className="relative rounded-lg shadow-sm border border-line overflow-hidden min-h-0">
                  {viewer3D === 'brainbrowser' ? (
                    <BrainBrowserViewer onRegionClick={handleRegionClick} />
                  ) : (
                    <BrainSurfaceViewer onRegionClick={handleRegionClick} boldMap={boldMap} />
                  )}
                </div>
              </div>
            ) : (
              /* 2D mode: NiiVue multiplanar or legacy slice viewers */
              <div className="flex-1 relative rounded-lg shadow-sm border border-line overflow-hidden min-h-[440px]">
                {useNiivue ? (
                  <NiiVueViewer
                    volume={activeVolume}
                    fileId={activeFileId}
                    mode="multiplanar"
                    colormap={viewerState.colormap}
                    opacity={viewerState.opacity}
                    showCrosshair={viewerState.showCrosshair}
                    onCrosshairChange={(x, y, z) => {
                      setCrosshairPos({ x, y, z });
                      updateViewerState({
                        sliceIndex: { axial: z, sagittal: x, coronal: y },
                      });
                    }}
                    atlasVolume={atlasVolume}
                    showAtlas={showAtlas}
                    atlasUrl={atlasUrl}
                    statOverlayUrl={statOverlayUrl}
                    statOverlayThreshold={statOverlayThreshold}
                    gotoVoxel={gotoVoxel}
                  />
                ) : (
                  <div className="h-full grid grid-cols-1 lg:grid-cols-3 gap-3">
                    {(['axial', 'sagittal', 'coronal'] as SliceAxis[]).map((axis) => (
                      <div key={axis} className="bg-surface-2 rounded-lg shadow-sm border border-line overflow-hidden min-h-0">
                        <SliceViewer2D
                          volume={activeVolume}
                          axis={axis}
                          sliceIndex={viewerState.sliceIndex[axis]}
                          timepoint={currentTimepoint}
                          crosshairPos={crosshairPos}
                          onVoxelClick={handleVoxelClick}
                          showCrosshair={viewerState.showCrosshair}
                          colormap={viewerState.colormap}
                          overlayOpacity={viewerState.opacity}
                          overlayThreshold={viewerState.threshold}
                          atlasVolume={showAtlas ? atlasVolume || undefined : undefined}
                          atlasLookup={showAtlas ? atlasLookup : undefined}
                          showAtlas={showAtlas}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* BOLD timeseries chart for 4D data */}
            {is4D && boldTimeseries && (
              <div className="flex-shrink-0 bg-surface-2 rounded-lg shadow-sm border border-line overflow-hidden">
                <div className="flex items-center gap-3 px-3 py-1.5 border-b border-line">
                  <span className="text-xs font-medium text-ink">BOLD Signal</span>
                  <span className="text-xs text-ink-muted">
                    at ({crosshairPos.x}, {crosshairPos.y}, {crosshairPos.z})
                  </span>
                  <span className="text-xs text-signal-warn font-mono">
                    t={currentTimepoint}/{totalTimepoints - 1}
                  </span>
                  <button
                    onClick={() => setIsPlaying(!isPlaying)}
                    className="p-1 text-ink-muted hover:text-accent transition-colors"
                    title={isPlaying ? 'Pause' : 'Play animation'}
                  >
                    {isPlaying ? <Pause size={12} /> : <Play size={12} />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={totalTimepoints - 1}
                    value={currentTimepoint}
                    onChange={(e) => setCurrentTimepoint(parseInt(e.target.value))}
                    className="flex-1 h-1 bg-surface-3 rounded-lg appearance-none cursor-pointer accent-signal-warn"
                  />
                </div>
                <div className="h-20">
                  <BoldChart
                    timeseries={boldTimeseries}
                    currentTimepoint={currentTimepoint}
                    onTimepointChange={setCurrentTimepoint}
                  />
                </div>
              </div>
            )}

            {/* Voxel-level functional connectivity (4D only) */}
            {is4D && dataset?.files.find((f) => f.id === activeFileId)?.serverPath && (
              <div className="flex-shrink-0 space-y-2">
                <button
                  onClick={() => setShowConnectivity((v) => !v)}
                  className="w-full flex items-center gap-2 px-3 py-2 bg-surface-2 border border-line rounded-lg text-sm font-medium text-ink hover:bg-surface-3 transition-colors"
                >
                  <Activity size={15} className="text-accent" />
                  Functional Connectivity — seed &amp; voxel-to-voxel
                  {showConnectivity ? (
                    <ChevronDown size={15} className="ml-auto text-ink-muted" />
                  ) : (
                    <ChevronRight size={15} className="ml-auto text-ink-muted" />
                  )}
                </button>
                {showConnectivity && (
                  <FunctionalConnectivityPanel
                    filePath={dataset.files.find((f) => f.id === activeFileId)!.serverPath!}
                    crosshair={crosshairPos}
                    volume={activeVolume}
                    onShowOverlay={(p, thr) => { setStatOverlayUrl(api.getFileNiftiUrl(p)); if (thr != null) setStatOverlayThreshold(thr); }}
                    onThreshold={(thr) => setStatOverlayThreshold(thr)}
                    onClearOverlay={() => setStatOverlayUrl(null)}
                    onSetCrosshair={setCrosshairAt}
                  />
                )}
              </div>
            )}
          </div>

          {/* Controls Sidebar */}
          {showControls && (
            <div className="w-64 flex-shrink-0 overflow-y-auto border-l border-line bg-surface-2 p-3 space-y-3">
              <ViewerControls />

              {showAtlas && (
                <div className="border border-line rounded-lg p-3">
                  <div className="flex items-center gap-1.5 mb-2">
                    <Map size={14} className="text-accent" />
                    <h3 className="font-semibold text-ink text-sm">Atlas region</h3>
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <p className="text-ink-muted leading-snug">
                      The colored overlay is the atlas <strong className="text-ink">parcellation</strong> — each color is
                      a distinct anatomical region the atlas segments the brain into.
                    </p>
                    <div className="bg-surface rounded border border-line-soft px-2 py-1.5">
                      <div className="text-[10px] uppercase tracking-wide text-ink-muted">At crosshair {`(${crosshairPos.x}, ${crosshairPos.y}, ${crosshairPos.z})`}</div>
                      <div className="font-medium text-ink break-words">
                        {crosshairRegion || <span className="text-ink-muted font-normal">outside any labeled region</span>}
                      </div>
                    </div>
                    <p className="text-[10px] text-ink-muted">
                      Move the crosshair over the brain to read off which region each spot belongs to.
                    </p>
                  </div>
                </div>
              )}

              {selectedRegion && (
                <div className="border border-line rounded-lg p-3">
                  <h3 className="font-semibold text-ink text-sm mb-2">Region Details</h3>
                  <div className="space-y-1 text-xs">
                    <p><strong>Name:</strong> {selectedRegion.name}</p>
                    <p><strong>Hemisphere:</strong> {selectedRegion.hemisphere}</p>
                    <p><strong>MNI:</strong> ({selectedRegion.coordinates.join(', ')})</p>
                    <p className="text-ink-muted">{selectedRegion.description}</p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </PageLayout>
  );
}
