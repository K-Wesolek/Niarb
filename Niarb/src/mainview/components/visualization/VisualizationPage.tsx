import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Brain,
  ChevronDown,
  ChevronRight,
  Columns2,
  Link2,
  Maximize2,
  Minimize2,
  Settings,
  Square,
} from 'lucide-react';
import type { Niivue } from '@niivue/niivue';
import { PageLayout } from '../layout/PageLayout';
import { BrainSurfaceViewer } from './BrainSurfaceViewer';
import { ViewerControls } from './ViewerControls';
import { ViewerPanel } from './ViewerPanel';
import type { PanelCrosshair } from './ViewerPanel';
import { OverlayManager, useBaseLayerSync } from './OverlayManager';
import { AtlasPanel } from './AtlasPanel';
import { RoiPanel } from './RoiPanel';
import { AtlasConnectivityPanel } from './AtlasConnectivityPanel';
import { FunctionalConnectivityPanel } from './FunctionalConnectivityPanel';
import { useAppStore } from '../../stores/appStore';
import {
  defaultsForKind,
  layerNameFor,
  useOverlayStore,
} from '../../stores/overlayStore';
import type { LayerKind, PanelId } from '../../stores/overlayStore';
import { api } from '../../services/api';
import type { BrainRegion } from '../../types';

const EMPTY_CROSSHAIR: PanelCrosshair = { x: 0, y: 0, z: 0, values: {} };

const basenameOf = (path: string) => path.split(/[\\/]/).pop() || path;

/**
 * The Visualize tab — CLAUDE.md §4.3.
 *
 * Layout and cross-panel wiring only. Each panel owns its own NiiVue canvas
 * and its own layer stack (`overlayStore`); the atlas, ROI and connectivity
 * panels act on whichever panel is selected in the sidebar.
 */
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
    preprocessingResults,
  } = useAppStore();

  const panelCount = useOverlayStore((s) => s.panelCount);
  const setPanelCount = useOverlayStore((s) => s.setPanelCount);
  const linkCrosshairs = useOverlayStore((s) => s.linkCrosshairs);
  const setLinkCrosshairs = useOverlayStore((s) => s.setLinkCrosshairs);
  const addLayer = useOverlayStore((s) => s.addLayer);
  const removeLayer = useOverlayStore((s) => s.removeLayer);
  const update = useOverlayStore((s) => s.update);
  const layersA = useOverlayStore((s) => s.panels.A);
  const layersB = useOverlayStore((s) => s.panels.B);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [activePanel, setActivePanel] = useState<PanelId>('A');
  const [selectedRegion, setSelectedRegion] = useState<BrainRegion | null>(null);
  const [showConnectivity, setShowConnectivity] = useState(false);
  const [boldMap, setBoldMap] = useState<Record<number, number> | undefined>(undefined);

  const [crosshairA, setCrosshairA] = useState<PanelCrosshair>(EMPTY_CROSSHAIR);
  const [crosshairB, setCrosshairB] = useState<PanelCrosshair>(EMPTY_CROSSHAIR);
  const [gotoVoxel, setGotoVoxel] = useState<
    { x: number; y: number; z: number; n: number } | null
  >(null);


  const nvA = useRef<Niivue | null>(null);
  const nvB = useRef<Niivue | null>(null);

  const loadedFiles = useMemo(
    () => dataset?.files.filter((f) => f.loaded && f.volume) || [],
    [dataset],
  );

  const [fileIdB, setFileIdB] = useState<string | null>(null);
  const fileA = loadedFiles.find((f) => f.id === activeFileId) || null;
  const fileB = loadedFiles.find((f) => f.id === fileIdB) || null;

  useBaseLayerSync('A', fileA);
  useBaseLayerSync('B', panelCount === 2 ? fileB : null);

  // Auto-select the first loaded file if nothing is active yet.
  useEffect(() => {
    if (!activeVolume && loadedFiles.length > 0 && loadedFiles[0].volume) {
      setActiveVolume(loadedFiles[0].volume, loadedFiles[0].id);
    }
  }, [activeVolume, loadedFiles, setActiveVolume]);

  // Centre both crosshairs when the file changes.
  useEffect(() => {
    if (!activeVolume) return;
    const [sx, sy, sz] = activeVolume.shape;
    const centre = {
      x: Math.floor(sx / 2),
      y: Math.floor(sy / 2),
      z: Math.floor(sz / 2),
      values: {},
    };
    setCrosshairA(centre);
    updateViewerState({
      sliceIndex: { axial: centre.z, sagittal: centre.x, coronal: centre.y },
    });
  }, [activeVolume]);

  // Panel B follows panel A's crosshair in world space when linked. Voxel
  // indices would be wrong the moment the two scans have different grids.
  const handleCrosshairA = useCallback(
    (c: PanelCrosshair) => {
      setCrosshairA(c);
      updateViewerState({ sliceIndex: { axial: c.z, sagittal: c.x, coronal: c.y } });
      if (!linkCrosshairs || panelCount !== 2) return;
      const a = nvA.current as any;
      const b = nvB.current as any;
      if (!a || !b) return;
      try {
        const mm = a.frac2mm(a.scene.crosshairPos);
        b.scene.crosshairPos = b.mm2frac([mm[0], mm[1], mm[2]]);
        b.drawScene();
        b.createOnLocationChange();
      } catch {
        /* one of the panels has no volume yet */
      }
    },
    [linkCrosshairs, panelCount, updateViewerState],
  );

  /** The parcel under a panel's crosshair, read from the atlas layer's value. */
  const parcelAt = useCallback(
    (panel: PanelId, crosshair: PanelCrosshair) => {
      const layers = panel === 'A' ? layersA : layersB;
      const atlasLayer = layers.find((l) => l.kind === 'atlas' && l.visible);
      if (!atlasLayer) return null;
      const raw = crosshair.values[atlasLayer.name];
      const value = Number.isFinite(raw) ? Math.round(raw) : 0;
      if (!value) return { value: 0, name: null };
      const entry = atlasLayer.labels?.find((l) => l.index === value);
      return { value, name: entry?.name ?? null };
    },
    [layersA, layersB],
  );

  /** The atlas a panel is showing, read straight off its layer stack. Derived
   *  rather than mirrored into state, so removing the layer in the Layers
   *  panel cannot leave the ROI and matrix panels pointing at a ghost. */
  const atlasOf = (layers: typeof layersA) => {
    const l = layers.find((x) => x.kind === 'atlas' && x.source.type === 'atlas');
    return l && l.source.type === 'atlas'
      ? { id: l.source.atlasId, threshold: l.source.threshold ?? null }
      : { id: null as string | null, threshold: null as number | null };
  };
  const atlasA = useMemo(() => atlasOf(layersA), [layersA]);
  const atlasB = useMemo(() => atlasOf(layersB), [layersB]);

  const parcelA = parcelAt('A', crosshairA);
  const parcelB = parcelAt('B', crosshairB);

  /** Everything this session has produced that a viewer can open: the loaded
   *  scans, every preprocessing output, and the sidecars those steps wrote
   *  (brain masks, tissue segmentations). Non-NIfTI sidecars — motion
   *  parameters, confound tables — are left out because the viewer cannot
   *  draw them, and offering them would be a dead menu entry. */
  const sessionOutputs = useMemo(() => {
    const out: Array<{ path: string; label: string; kind: LayerKind }> = [];
    const seen = new Set<string>();
    const push = (path: string, label: string, kind: LayerKind) => {
      if (!path || seen.has(path) || !/\.nii(\.gz)?$/i.test(path)) return;
      seen.add(path);
      out.push({ path, label, kind });
    };
    for (const f of loadedFiles) {
      if (f.serverPath) push(f.serverPath, f.name, 'preprocessed');
    }
    for (const r of preprocessingResults || []) {
      if (r.outputPath) {
        push(r.outputPath, `${r.step}: ${basenameOf(r.outputPath)}`, 'preprocessed');
      }
      for (const side of r.sidecars || []) {
        const kind: LayerKind = side.kind.includes('mask')
          ? 'mask'
          : side.kind.includes('seg') || side.tissue
            ? 'segmentation'
            : 'preprocessed';
        push(side.path, `${side.tissue || side.kind}: ${basenameOf(side.path)}`, kind);
      }
    }
    return out;
  }, [preprocessingResults, loadedFiles]);

  /** Show a statistical map produced by the connectivity panel as a layer. */
  const showStatOverlay = useCallback(
    (serverPath: string, threshold?: number) => {
      const source = { type: 'server-path' as const, path: serverPath };
      const name = layerNameFor('statmap', source);
      const defaults = defaultsForKind('statmap');
      const existing = layersA.find((l) => l.name === name);
      if (existing) {
        update('A', existing.id, {
          visible: true,
          threshold: { min: threshold ?? defaults.threshold.min, max: defaults.threshold.max },
        });
        return;
      }
      addLayer('A', {
        kind: 'statmap',
        name,
        label: serverPath.split(/[\\/]/).pop() || 'stat map',
        source,
        visible: true,
        ...defaults,
        threshold: { min: threshold ?? defaults.threshold.min, max: defaults.threshold.max },
      });
    },
    [addLayer, update, layersA],
  );

  const setStatThreshold = useCallback(
    (threshold: number) => {
      for (const layer of layersA.filter((l) => l.kind === 'statmap')) {
        update('A', layer.id, { threshold: { ...layer.threshold, min: threshold } });
      }
    },
    [layersA, update],
  );

  const clearStatOverlay = useCallback(() => {
    for (const layer of layersA.filter((l) => l.kind === 'statmap')) {
      removeLayer('A', layer.id);
    }
  }, [layersA, removeLayer]);

  const setCrosshairAt = useCallback(
    (x: number, y: number, z: number) => {
      if (!activeVolume) return;
      const [sx, sy, sz] = activeVolume.shape;
      const cx = Math.max(0, Math.min(sx - 1, Math.round(x)));
      const cy = Math.max(0, Math.min(sy - 1, Math.round(y)));
      const cz = Math.max(0, Math.min(sz - 1, Math.round(z)));
      setCrosshairA((prev) => ({ ...prev, x: cx, y: cy, z: cz }));
      updateViewerState({ sliceIndex: { axial: cz, sagittal: cx, coronal: cy } });
      setGotoVoxel((prev) => ({ x: cx, y: cy, z: cz, n: (prev?.n ?? 0) + 1 }));
    },
    [activeVolume, updateViewerState],
  );

  const handleRegionClick = (
    region: BrainRegion | { id: number; name: string; description: string; hemisphere: string },
  ) => {
    setSelectedRegion({
      id: region.id ?? 0,
      name: region.name ?? 'Unknown',
      abbreviation:
        'abbreviation' in region && region.abbreviation
          ? region.abbreviation
          : region.name?.split(' ').map((w) => w[0]).join('') || '?',
      coordinates:
        'coordinates' in region && region.coordinates ? region.coordinates : [0, 0, 0],
      hemisphere: (['left', 'right', 'bilateral'].includes(region.hemisphere)
        ? region.hemisphere
        : region.hemisphere === 'L/R'
          ? 'bilateral'
          : region.hemisphere?.includes('L')
            ? 'left'
            : region.hemisphere?.includes('R')
              ? 'right'
              : 'bilateral') as BrainRegion['hemisphere'],
      description: region.description ?? '',
    });
  };

  // Keyboard shortcuts (unchanged behaviour, minus the retired atlas toggle).
  useEffect(() => {
    if (!activeVolume) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
        return;
      const [, sy, sz] = activeVolume.shape;
      switch (e.key) {
        case 'ArrowUp':
          e.preventDefault();
          updateViewerState({
            sliceIndex: {
              ...viewerState.sliceIndex,
              axial: Math.min(sz - 1, viewerState.sliceIndex.axial + 1),
            },
          });
          break;
        case 'ArrowDown':
          e.preventDefault();
          updateViewerState({
            sliceIndex: {
              ...viewerState.sliceIndex,
              axial: Math.max(0, viewerState.sliceIndex.axial - 1),
            },
          });
          break;
        case 'ArrowLeft':
          e.preventDefault();
          updateViewerState({
            sliceIndex: {
              ...viewerState.sliceIndex,
              coronal: Math.max(0, viewerState.sliceIndex.coronal - 1),
            },
          });
          break;
        case 'ArrowRight':
          e.preventDefault();
          updateViewerState({
            sliceIndex: {
              ...viewerState.sliceIndex,
              coronal: Math.min(sy - 1, viewerState.sliceIndex.coronal + 1),
            },
          });
          break;
        case '1':
          updateViewerState({ mode: '2d' });
          break;
        case '2':
          updateViewerState({ mode: '3d' });
          break;
        case '3':
          updateViewerState({ mode: 'split' });
          break;
        case 'c':
        case 'C':
          updateViewerState({ showCrosshair: !viewerState.showCrosshair });
          break;
        case 'b':
        case 'B':
          setPanelCount(panelCount === 1 ? 2 : 1);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeVolume, viewerState, updateViewerState, panelCount, setPanelCount]);

  // BOLD activation map for the surface view — unchanged, still AAL-driven.
  const loadBoldActivation = useCallback(async () => {
    if (!backendStatus.connected || !fileA?.serverPath) return;
    try {
      const result = await api.extractBOLD({
        file_path: fileA.serverPath,
        atlas_id: 'aal',
      });
      const roiNames = SURFACE_ROI_NAMES;
      const map: Record<number, number> = {};
      roiNames.forEach((nodeName, roiIdx) => {
        const match = result.regions.find((r) => {
          const a = r.name.toLowerCase().replace(/\s+/g, '');
          const b = nodeName.toLowerCase().replace(/\s+/g, '');
          return a === b || a.startsWith(b) || b.startsWith(a);
        });
        if (match) map[roiIdx] = match.normalized;
      });
      if (Object.keys(map).length > 0) setBoldMap(map);
    } catch (err) {
      console.error('BOLD extraction failed:', err);
    }
  }, [backendStatus.connected, fileA]);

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

  const panelCrosshair = activePanel === 'A' ? crosshairA : crosshairB;
  const panelAtlas = activePanel === 'A' ? atlasA : atlasB;
  const panelFile = activePanel === 'A' ? fileA : fileB;
  const is4D = (activeVolume.timepoints ?? 1) > 1;
  const viewerMode = viewerState.mode === '3d' ? '3d' : '2d';

  return (
    <PageLayout
      title="Brain Visualization"
      subtitle={isFullscreen ? undefined : 'Explore your brain data interactively'}
    >
      <div className={containerClass}>
        {/* Toolbar */}
        <div className="flex items-center justify-between gap-3 px-4 py-2 bg-surface-2 border-b border-line flex-shrink-0">
          <div className="flex items-center gap-4 text-sm text-ink-muted min-w-0">
            <span className="hidden sm:inline">
              <strong>Dims:</strong> {activeVolume.shape.join(' × ')}
              {is4D && ` × ${activeVolume.timepoints}t`}
            </span>
            <span className="hidden md:inline">
              <strong>Voxel:</strong>{' '}
              {activeVolume.header.pixDims.slice(1, 4).map((d) => d.toFixed(1)).join(' × ')} mm
            </span>
          </div>

          <div className="flex items-center gap-2">
            {/* One panel or two (CLAUDE.md §4.3) */}
            <div className="flex items-center rounded-lg border border-line overflow-hidden">
              <button
                onClick={() => setPanelCount(1)}
                className={`px-2 py-1.5 ${
                  panelCount === 1 ? 'bg-accent text-white' : 'bg-surface-2 text-ink-muted'
                }`}
                title="One panel"
              >
                <Square size={14} />
              </button>
              <button
                onClick={() => setPanelCount(2)}
                className={`px-2 py-1.5 ${
                  panelCount === 2 ? 'bg-accent text-white' : 'bg-surface-2 text-ink-muted'
                }`}
                title="Two panels, side by side — compare two files or two subjects"
              >
                <Columns2 size={14} />
              </button>
            </div>

            {panelCount === 2 && (
              <button
                onClick={() => setLinkCrosshairs(!linkCrosshairs)}
                className={`p-1.5 border rounded-lg transition-colors ${
                  linkCrosshairs
                    ? 'text-accent bg-accent-soft border-accent'
                    : 'text-ink-muted bg-surface-2 border-line hover:bg-surface-3'
                }`}
                title="Link the crosshairs — panel B follows panel A in MNI millimetres"
              >
                <Link2 size={14} />
              </button>
            )}

            {viewerState.mode === 'split' && backendStatus.connected && fileA?.serverPath && (
              <button
                onClick={() => (boldMap ? setBoldMap(undefined) : loadBoldActivation())}
                className={`px-2 py-1 text-xs border rounded-lg transition-colors ${
                  boldMap
                    ? 'text-signal-warn bg-signal-warn-soft border-signal-warn'
                    : 'text-ink-muted bg-surface-2 border-line hover:bg-surface-3'
                }`}
                title={boldMap ? 'Hide the BOLD map on the surface' : 'Map BOLD onto the surface'}
              >
                {boldMap ? 'BOLD On' : 'BOLD Map'}
              </button>
            )}

            <button
              onClick={() => setShowControls(!showControls)}
              className={`p-1.5 border rounded-lg transition-colors ${
                showControls
                  ? 'text-accent bg-accent-soft border-accent'
                  : 'text-ink-muted bg-surface-2 border-line hover:bg-surface-3'
              }`}
              title="Toggle the side panel"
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
                onClick={() => setCurrentPage('notebook')}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-accent text-white rounded-lg hover:bg-accent"
              >
                Notebook <ArrowRight size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Viewer + sidebar */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <div className="flex-1 flex flex-col min-h-0 min-w-0 p-3 gap-3 overflow-y-auto">
            {viewerState.mode === 'split' ? (
              <div className="flex-1 grid grid-cols-2 gap-3 min-h-[420px]">
                <ViewerPanel
                  panel="A"
                  file={fileA}
                  volume={activeVolume}
                  files={loadedFiles}
                  onSelectFile={(id) => {
                    const f = loadedFiles.find((x) => x.id === id);
                    if (f?.volume) setActiveVolume(f.volume, f.id);
                  }}
                  mode="2d"
                  sliceAxis={viewerState.sliceView ?? 'all'}
                  showCrosshair={viewerState.showCrosshair}
                  crosshair={crosshairA}
                  onCrosshair={handleCrosshairA}
                  gotoVoxel={gotoVoxel}
                  regionLabel={parcelA?.name ?? null}
                  onReady={(nv) => (nvA.current = nv)}
                />
                <div className="relative rounded-lg border border-line overflow-hidden min-h-0">
                  <BrainSurfaceViewer onRegionClick={handleRegionClick} boldMap={boldMap} />
                </div>
              </div>
            ) : (
              <div
                className={`flex-1 grid gap-3 min-h-[420px] ${
                  panelCount === 2 ? 'grid-cols-2' : 'grid-cols-1'
                }`}
              >
                <ViewerPanel
                  panel="A"
                  file={fileA}
                  volume={activeVolume}
                  files={loadedFiles}
                  onSelectFile={(id) => {
                    const f = loadedFiles.find((x) => x.id === id);
                    if (f?.volume) setActiveVolume(f.volume, f.id);
                  }}
                  mode={viewerMode}
                  sliceAxis={viewerState.sliceView ?? 'all'}
                  showCrosshair={viewerState.showCrosshair}
                  crosshair={crosshairA}
                  onCrosshair={handleCrosshairA}
                  gotoVoxel={gotoVoxel}
                  regionLabel={parcelA?.name ?? null}
                  onReady={(nv) => (nvA.current = nv)}
                  compact={panelCount === 1 && loadedFiles.length <= 1}
                />
                {panelCount === 2 && (
                  <ViewerPanel
                    panel="B"
                    file={fileB}
                    volume={fileB?.volume ?? null}
                    files={loadedFiles}
                    onSelectFile={setFileIdB}
                    mode={viewerMode}
                    sliceAxis={viewerState.sliceView ?? 'all'}
                    showCrosshair={viewerState.showCrosshair}
                    crosshair={crosshairB}
                    onCrosshair={setCrosshairB}
                    regionLabel={parcelB?.name ?? null}
                    onReady={(nv) => (nvB.current = nv)}
                  />
                )}
              </div>
            )}

            {/* Voxel-level functional connectivity (4D only) */}
            {is4D && fileA?.serverPath && (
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
                    filePath={fileA.serverPath}
                    crosshair={{ x: crosshairA.x, y: crosshairA.y, z: crosshairA.z }}
                    volume={activeVolume}
                    onShowOverlay={showStatOverlay}
                    onThreshold={setStatThreshold}
                    onClearOverlay={clearStatOverlay}
                    onSetCrosshair={setCrosshairAt}
                  />
                )}
              </div>
            )}
          </div>

          {/* Side panel */}
          {showControls && (
            <div className="w-72 flex-shrink-0 overflow-y-auto border-l border-line bg-surface-2 p-3 space-y-3">
              {panelCount === 2 && (
                <div className="flex items-center rounded-lg border border-line overflow-hidden text-xs">
                  {(['A', 'B'] as PanelId[]).map((p) => (
                    <button
                      key={p}
                      onClick={() => setActivePanel(p)}
                      className={`flex-1 px-2 py-1.5 ${
                        activePanel === p ? 'bg-accent text-white' : 'bg-surface text-ink-muted'
                      }`}
                      title={`Edit the layers of panel ${p}`}
                    >
                      Panel {p}
                    </button>
                  ))}
                </div>
              )}

              <OverlayManager panel={activePanel} sessionOutputs={sessionOutputs} />

              <AtlasPanel
                panel={activePanel}
                crosshairRegion={
                  panelAtlas.id && (activePanel === 'A' ? parcelA : parcelB)
                    ? {
                        atlasId: panelAtlas.id,
                        value: (activePanel === 'A' ? parcelA : parcelB)!.value,
                        name: (activePanel === 'A' ? parcelA : parcelB)!.name,
                      }
                    : null
                }
              />

              {panelFile?.serverPath && (
                <RoiPanel
                  panel={activePanel}
                  filePath={panelFile.serverPath}
                  crosshair={{
                    x: panelCrosshair.x,
                    y: panelCrosshair.y,
                    z: panelCrosshair.z,
                  }}
                  atlasId={panelAtlas.id}
                  crosshairParcel={activePanel === 'A' ? parcelA : parcelB}
                />
              )}

              {panelFile?.serverPath && (
                <AtlasConnectivityPanel
                  filePath={panelFile.serverPath}
                  atlasId={panelAtlas.id}
                  atlasThreshold={panelAtlas.threshold}
                />
              )}

              <ViewerControls />

              {selectedRegion && (
                <div className="border border-line rounded-lg p-3">
                  <h3 className="font-semibold text-ink text-sm mb-2">Region Details</h3>
                  <div className="space-y-1 text-xs">
                    <p>
                      <strong>Name:</strong> {selectedRegion.name}
                    </p>
                    <p>
                      <strong>Hemisphere:</strong> {selectedRegion.hemisphere}
                    </p>
                    <p>
                      <strong>MNI:</strong> ({selectedRegion.coordinates.join(', ')})
                    </p>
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

/** The AAL region names the educational surface mesh nodes correspond to, in
 *  node order. Kept here because only the BOLD-map wiring needs them. */
const SURFACE_ROI_NAMES = [
  'Precentral Gyrus', 'Precentral Gyrus', 'Superior Frontal Gyrus',
  'Superior Frontal Gyrus', 'Medial Prefrontal Cortex', 'Middle Frontal Gyrus',
  'Inferior Frontal Gyrus', 'Supplementary Motor Area', 'Superior Temporal Gyrus',
  'Superior Temporal Gyrus', 'Middle Temporal Gyrus', 'Middle Temporal Gyrus',
  'Fusiform Gyrus', 'Temporal Pole', 'Superior Parietal Gyrus',
  'Superior Parietal Gyrus', 'Inferior Parietal Lobule', 'Inferior Parietal Lobule',
  'Calcarine Sulcus', 'Calcarine Sulcus', 'Cuneus', 'Lingual Gyrus',
  'Hippocampus', 'Hippocampus', 'Amygdala', 'Amygdala', 'Anterior Cingulate',
  'Posterior Cingulate', 'Precuneus', 'Insula', 'Thalamus', 'Thalamus',
  'Caudate Nucleus', 'Caudate Nucleus', 'Putamen', 'Putamen', 'Cerebellum',
  'Cerebellum',
];
