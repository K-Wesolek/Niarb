import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Brain,
  Box,
  Columns2,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Settings,
  Square,
} from 'lucide-react';
import type { Niivue } from '@niivue/niivue';
import { ViewerControls } from './ViewerControls';
import { ViewerPanel } from './ViewerPanel';
import type { PanelCrosshair } from './ViewerPanel';
import { OverlayManager, useBaseLayerSync } from './OverlayManager';
import { AtlasPanel } from './AtlasPanel';
import { RoiPanel } from './RoiPanel';
import { AtlasConnectivityPanel } from './AtlasConnectivityPanel';
import { FunctionalConnectivityPanel } from './FunctionalConnectivityPanel';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { useAppStore } from '../../stores/appStore';
import { usePersistentState } from '../../stores/uiStateStore';
import {
  defaultsForKind,
  layerNameFor,
  useOverlayStore,
} from '../../stores/overlayStore';
import type { LayerKind, PanelId } from '../../stores/overlayStore';
import { ensureVolume } from '../../services/sessionRestore';

const EMPTY_CROSSHAIR: PanelCrosshair = { x: 0, y: 0, z: 0, values: {} };

const basenameOf = (path: string) => path.split(/[\\/]/).pop() || path;

/**
 * The Visualize tab — CLAUDE.md §4.3.
 *
 * Layout and cross-panel wiring only. Each panel owns its own NiiVue canvas
 * and its own layer stack (`overlayStore`); the atlas, ROI and connectivity
 * panels act on whichever panel is selected in the sidebar. No page header:
 * every pixel of height goes to the brain.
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
    addNotification,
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
  const [showControls, setShowControls] = usePersistentState('viz.showControls', true);
  const [activePanel, setActivePanel] = usePersistentState<PanelId>('viz.activePanel', 'A');
  const [showConnectivity, setShowConnectivity] = usePersistentState('viz.showConnectivity', false);
  const [fileIdB, setFileIdB] = usePersistentState<string | null>('viz.fileIdB', null);
  const [openingFile, setOpeningFile] = useState<string | null>(null);

  const [crosshairA, setCrosshairA] = useState<PanelCrosshair>(EMPTY_CROSSHAIR);
  const [crosshairB, setCrosshairB] = useState<PanelCrosshair>(EMPTY_CROSSHAIR);
  const [gotoVoxel, setGotoVoxel] = useState<
    { x: number; y: number; z: number; n: number } | null
  >(null);

  const nvA = useRef<Niivue | null>(null);
  const nvB = useRef<Niivue | null>(null);

  /** Every file a panel can open: loaded scans plus anything the backend
   *  holds (preprocessing outputs, restored uploads) — parsed on demand. */
  const sessionFiles = useMemo(
    () => dataset?.files.filter((f) => (f.loaded && f.volume) || f.serverPath) || [],
    [dataset],
  );
  const restoring =
    !activeVolume &&
    backendStatus.connected &&
    (dataset?.files ?? []).some(
      (f) =>
        f.serverPath &&
        !f.loaded &&
        !f.restoreFailed &&
        (f.id === activeFileId || f.origin !== 'preprocessed'),
    );

  const fileA = sessionFiles.find((f) => f.id === activeFileId) || null;
  const fileB = sessionFiles.find((f) => f.id === fileIdB) || null;

  useBaseLayerSync('A', fileA);
  useBaseLayerSync('B', panelCount === 2 ? fileB : null);

  // Auto-select the first loaded file if nothing is active yet.
  useEffect(() => {
    if (activeVolume) return;
    const first = sessionFiles.find((f) => f.loaded && f.volume && f.volume.data.length > 0);
    if (first?.volume) setActiveVolume(first.volume, first.id);
  }, [activeVolume, sessionFiles, setActiveVolume]);

  // Panel B needs its parsed volume for the BOLD chart.
  useEffect(() => {
    if (fileIdB && fileB && !fileB.loaded) void ensureVolume(fileIdB);
  }, [fileIdB, fileB]);

  const openInPanelA = useCallback(
    async (id: string) => {
      setOpeningFile(id);
      const volume = await ensureVolume(id);
      setOpeningFile(null);
      if (volume) setActiveVolume(volume, id);
      else addNotification('error', 'That file could not be opened — is the backend running?');
    },
    [setActiveVolume, addNotification],
  );

  // Centre the crosshair when the file changes.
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  /** The atlas a panel is showing, read straight off its layer stack. */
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

  /** Everything this session has produced that a viewer can open as a layer. */
  const sessionOutputs = useMemo(() => {
    const out: Array<{ path: string; label: string; kind: LayerKind }> = [];
    const seen = new Set<string>();
    const push = (path: string, label: string, kind: LayerKind) => {
      if (!path || seen.has(path) || !/\.nii(\.gz)?$/i.test(path)) return;
      seen.add(path);
      out.push({ path, label, kind });
    };
    for (const f of sessionFiles) {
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
  }, [preprocessingResults, sessionFiles]);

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
        label: basenameOf(serverPath) || 'stat map',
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

  // Keyboard shortcuts.
  useEffect(() => {
    if (!activeVolume) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      switch (e.key) {
        case '1':
          updateViewerState({ mode: '2d' });
          break;
        case '2':
          updateViewerState({ mode: '2d3d' });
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

  if (!activeVolume) {
    return (
      <div className="flex-1 flex items-center justify-center bg-surface">
        <div className="max-w-md text-center px-6">
          {restoring ? (
            <>
              <Loader2 size={40} className="mx-auto text-accent mb-4 animate-spin" />
              <h3 className="text-lg font-medium text-ink mb-1">Restoring your session…</h3>
              <p className="text-sm text-ink-muted">
                Re-opening the scans you had loaded from the backend.
              </p>
            </>
          ) : (
            <>
              <Brain size={56} className="mx-auto text-ink-muted mb-5" />
              <h3 className="text-xl font-medium text-ink mb-2">No data loaded</h3>
              <p className="text-ink-muted mb-6">
                Load a scan or a bundled dataset on the Setup page to start exploring.
              </p>
              <button
                onClick={() => setCurrentPage('upload')}
                className="inline-flex items-center gap-2 px-6 py-3 bg-accent text-white rounded-lg hover:bg-accent transition-colors"
              >
                <ArrowLeft size={18} />
                Go to Setup
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const containerClass = isFullscreen
    ? 'fixed inset-0 z-50 flex flex-col bg-surface'
    : 'flex-1 flex flex-col min-h-0 bg-surface';

  const panelCrosshair = activePanel === 'A' ? crosshairA : crosshairB;
  const panelAtlas = activePanel === 'A' ? atlasA : atlasB;
  const panelFile = activePanel === 'A' ? fileA : fileB;
  const is4D = (activeVolume.timepoints ?? 1) > 1;
  const viewerMode = viewerState.mode === '2d3d' ? '2d3d' : '2d';
  const canConnect = is4D && Boolean(fileA?.serverPath);
  const connectivityOpen = showConnectivity && canConnect;

  const modeButton = (mode: '2d' | '2d3d', label: string, hint: string, icon?: React.ReactNode) => (
    <button
      onClick={() => updateViewerState({ mode })}
      title={hint}
      className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium ${
        viewerMode === mode ? 'bg-accent text-white' : 'bg-surface-2 text-ink-muted hover:bg-surface-3'
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className={containerClass}>
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2 bg-surface-2 border-b border-line flex-shrink-0">
        <div className="flex items-center gap-4 text-xs text-ink-muted min-w-0">
          <span className="font-medium text-ink truncate max-w-[260px]" title={fileA?.name}>
            {fileA?.name}
          </span>
          <span className="hidden md:inline">
            {activeVolume.shape.join(' × ')}
            {is4D && ` × ${activeVolume.timepoints}t`}
          </span>
          <span className="hidden lg:inline">
            {activeVolume.header.pixDims.slice(1, 4).map((d) => d.toFixed(1)).join(' × ')} mm
          </span>
          {openingFile && <Loader2 size={13} className="animate-spin text-accent" />}
        </div>

        <div className="flex items-center gap-2">
          {/* 2D, or 2D plus a 3D render (CLAUDE.md §4.3) */}
          <div className="flex items-center rounded-lg border border-line overflow-hidden">
            {modeButton('2d', '2D', 'Orthogonal slices only (key 1)')}
            {modeButton('2d3d', '2D + 3D', 'Slices plus a 3D render of the same layers (key 2)', <Box size={12} />)}
          </div>

          {/* One panel or two */}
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

          <button
            onClick={() => setShowConnectivity(!showConnectivity)}
            disabled={!canConnect}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-lg transition-colors disabled:opacity-40 ${
              connectivityOpen
                ? 'text-accent bg-accent-soft border-accent'
                : 'text-ink-muted bg-surface-2 border-line hover:bg-surface-3'
            }`}
            title={
              canConnect
                ? 'Seed maps and voxel-to-voxel correlation'
                : 'Functional connectivity needs a 4D fMRI file open in panel A'
            }
          >
            <Activity size={13} /> Connectivity
          </button>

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
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-accent text-white rounded-lg hover:bg-accent"
            >
              Notebook <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Viewer + sidebar */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 flex flex-col min-h-0 min-w-0 p-3 gap-3 overflow-y-auto">
          {/* The viewer keeps a fixed height while the connectivity tools are
              open, so the tools scroll below it instead of squeezing the brain
              and its BOLD chart out of view. */}
          <div
            className={`grid gap-3 ${panelCount === 2 ? 'grid-cols-2' : 'grid-cols-1'} ${
              connectivityOpen ? 'flex-shrink-0 h-[68vh] min-h-[460px]' : 'flex-1 min-h-[460px]'
            }`}
          >
            <ViewerPanel
              panel="A"
              file={fileA}
              volume={activeVolume}
              files={sessionFiles}
              onSelectFile={(id) => void openInPanelA(id)}
              mode={viewerMode}
              sliceAxis={viewerState.sliceView ?? 'all'}
              showCrosshair={viewerState.showCrosshair}
              crosshair={crosshairA}
              onCrosshair={handleCrosshairA}
              gotoVoxel={gotoVoxel}
              regionLabel={parcelA?.name ?? null}
              onReady={(nv) => (nvA.current = nv)}
              compact={panelCount === 1 && sessionFiles.length <= 1}
            />
            {panelCount === 2 && (
              <ViewerPanel
                panel="B"
                file={fileB}
                volume={fileB?.volume && fileB.loaded ? fileB.volume : null}
                files={sessionFiles}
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

          {/* Voxel-level functional connectivity (4D only) */}
          {connectivityOpen && fileA?.serverPath && (
            <div className="flex-shrink-0">
              <ErrorBoundary>
                <FunctionalConnectivityPanel
                  filePath={fileA.serverPath}
                  crosshair={{ x: crosshairA.x, y: crosshairA.y, z: crosshairA.z }}
                  volume={activeVolume}
                  onShowOverlay={showStatOverlay}
                  onThreshold={setStatThreshold}
                  onClearOverlay={clearStatOverlay}
                  onSetCrosshair={setCrosshairAt}
                  onClose={() => setShowConnectivity(false)}
                />
              </ErrorBoundary>
            </div>
          )}
        </div>

        {/* Side panel */}
        {showControls && (
          <div className="w-80 flex-shrink-0 overflow-y-auto border-l border-line bg-surface-2 p-3 space-y-3">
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
          </div>
        )}
      </div>
    </div>
  );
}
