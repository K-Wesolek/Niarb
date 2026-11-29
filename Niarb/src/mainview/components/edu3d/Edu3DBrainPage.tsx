/**
 * Edu 3D Brain — Phase 5 (docs/repolish/SPEC-VIZ.md §4).
 *
 * An educational brain and nothing else. It loads no scan, it runs no analysis,
 * and — deliberately — **it records nothing to the session**. Exploring anatomy
 * is not a data operation, and a notebook full of "user rotated the brain" would
 * bury the steps that actually touched data (CLAUDE.md §2.3). `edu3d.test.ts`
 * asserts that with a spy on `api.sessionRecordAction`.
 *
 * The geometry comes from `GET /brain-mesh` once (~2.1 MB); switching atlas
 * costs ~30 KB from `GET /surface/labels`, which samples the bundled atlas
 * volume onto the bundled fsaverage5 surface. Nothing here reaches the network.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ENGINE_DOWN_MESSAGE } from '../../services/engine';
import { AlertTriangle, Brain, Loader2 } from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { api } from '../../services/api';
import type { SurfaceLabels, SurfaceLutEntry } from '../../types';
import { EduBrainScene, type MeshGeometryData } from './EduBrainScene';
import { EduControlPanel, type EduControlState } from './EduControlPanel';
import { EduInfoPanel } from './EduInfoPanel';
import { toggleSelection } from './surfaceColors';
import { connectomeProvenance, type EduHub, type EduNetwork } from './eduConnectome';
import { usePersistentState } from '../../stores/uiStateStore';
import { t, tb } from '../../i18n';

/** The geometry never changes, so it survives page switches. */
let cachedMesh: MeshGeometryData | null = null;

const INITIAL_STATE: EduControlState = {
  atlasId: 'yeo_7',
  selection: [],
  opacity: 1,
  autoRotate: true,
  showConnectome: false,
  connectomeNetworks: [],
  edgeThreshold: 0,
  showParcelNodes: false,
};

export function Edu3DBrainPage() {
  const [mesh, setMesh] = useState<MeshGeometryData | null>(cachedMesh);
  const [meshError, setMeshError] = useState<string | null>(null);

  const [state, setState] = usePersistentState<EduControlState>('edu3d.controls', INITIAL_STATE);
  const [surface, setSurface] = useState<SurfaceLabels | null>(null);
  const [surfaceLoading, setSurfaceLoading] = useState(false);
  const [surfaceError, setSurfaceError] = useState<string | null>(null);
  const [picked, setPicked] = useState<SurfaceLutEntry | null>(null);
  const [hoveredHub, setHoveredHub] = useState<(EduHub & { network: EduNetwork }) | null>(null);

  const patch = useCallback((p: Partial<EduControlState>) => {
    setState((s) => ({ ...s, ...p }));
  }, []);

  // ===== Geometry, once =====
  useEffect(() => {
    if (cachedMesh) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await api.getBrainMesh();
        if (cancelled) return;
        if (!data.vertices.length) throw new Error(t('the analysis engine returned an empty mesh'));
        const built: MeshGeometryData = {
          positions: new Float32Array(data.vertices),
          faces: new Uint32Array(data.faces),
          nVertices: data.vertices.length / 3,
        };
        cachedMesh = built;
        setMesh(built);
      } catch {
        if (!cancelled) {
          setMeshError(
            `${t('Could not load the cortical surface.')} ${t(ENGINE_DOWN_MESSAGE)} ${t('Nothing is fetched from the internet — the mesh ships with Niarb.')}`,
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ===== Labels, per atlas =====
  useEffect(() => {
    let cancelled = false;
    setSurfaceLoading(true);
    setSurfaceError(null);
    api
      .getSurfaceLabels(state.atlasId, 'both')
      .then((res) => {
        if (cancelled) return;
        setSurface(res);
        setPicked(null);
        setSurfaceLoading(false);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        // Never fall back to a made-up parcellation — say what failed.
        setSurface(null);
        setSurfaceError(err.message);
        setSurfaceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [state.atlasId]);

  const onToggleParcel = useCallback((index: number) => {
    setState((s) => ({ ...s, selection: toggleSelection(s.selection, index) }));
  }, []);

  const onToggleNetwork = useCallback((id: string) => {
    setState((s) => ({
      ...s,
      connectomeNetworks: s.connectomeNetworks.includes(id)
        ? s.connectomeNetworks.filter((n) => n !== id)
        : [...s.connectomeNetworks, id],
    }));
  }, []);

  /** Clicking the brain selects the parcel — picking and selection are the same act. */
  const onPick = useCallback(
    (region: SurfaceLutEntry | null) => {
      setPicked(region);
      if (region) onToggleParcel(region.index);
    },
    [onToggleParcel],
  );

  const focusedNetwork = useMemo(() => {
    if (hoveredHub) return hoveredHub.network.id;
    return state.connectomeNetworks.length === 1 ? state.connectomeNetworks[0] : null;
  }, [hoveredHub, state.connectomeNetworks]);

  return (
    <PageLayout
      title={t('Edu 3D Brain')}
      subtitle={t('An educational cortex — networks and regions you can click. No data, no analysis, nothing recorded.')}
    >
      <div className="grid grid-cols-1 xl:grid-cols-[280px_minmax(0,1fr)_300px] gap-5 h-full">
        {/* Controls */}
        <div data-tour="edu-controls" className="order-2 xl:order-1 overflow-y-auto">
          <EduControlPanel
            state={state}
            surface={surface}
            surfaceLoading={surfaceLoading}
            onChange={patch}
            onToggleParcel={onToggleParcel}
            onToggleNetwork={onToggleNetwork}
          />
        </div>

        {/* The brain */}
        <div className="order-1 xl:order-2 flex flex-col gap-3 min-h-[520px]">
          <div className="relative flex-1 rounded-xl overflow-hidden border border-line bg-viewer-bg min-h-[460px]">
            {meshError ? (
              <div className="absolute inset-0 flex items-center justify-center p-6">
                <div className="max-w-sm text-center">
                  <AlertTriangle size={26} className="text-signal-neg mx-auto mb-3" />
                  <p className="text-sm text-signal-neg">{meshError}</p>
                </div>
              </div>
            ) : !mesh ? (
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="text-center">
                  <Loader2 size={26} className="animate-spin text-accent mx-auto mb-3" />
                  <p className="text-sm text-ink-muted">{t('Loading the bundled fsaverage5 cortex…')}</p>
                </div>
              </div>
            ) : (
              <>
                <EduBrainScene
                  mesh={mesh}
                  surface={surface}
                  selection={state.selection}
                  opacity={state.opacity}
                  autoRotate={state.autoRotate}
                  showConnectome={state.showConnectome}
                  connectomeNetworks={state.connectomeNetworks}
                  edgeThreshold={state.edgeThreshold}
                  showParcelNodes={state.showParcelNodes}
                  onPick={onPick}
                  onHoverHub={setHoveredHub}
                />
                <div className="absolute bottom-2 left-2 flex items-center gap-2 rounded-lg bg-viewer-overlay px-2 py-1 text-[11px] text-viewer-text-muted">
                  <Brain size={11} />
                  {t('{n} vertices · fsaverage5 pial', { n: mesh.nVertices.toLocaleString() })}
                  {surface ? ` · ${tb(surface.atlas_name)}` : ''}
                </div>
                {surfaceError && (
                  <div className="absolute top-2 left-2 right-2 rounded-lg bg-signal-neg/90 px-3 py-2 text-[11px] text-white">
                    {surfaceError}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Honesty strip — always visible, never behind a toggle. */}
          <div className="rounded-xl border border-line bg-surface-2 px-3 py-2 space-y-1">
            <p className="text-[11px] leading-snug text-ink-muted">
              <span className="font-medium text-ink">{t('This is not your scan.')}{' '}</span>
              {t('The surface is fsaverage5 (FreeSurfer’s average brain, ~10 000 vertices per hemisphere). Atlas colours are sampled from the MNI volume onto that surface, and fsaverage (MNI305) and MNI152 differ by a small affine, so parcel borders here are approximate — use the Visualize tab when you need the exact voxel.')}
            </p>
            {state.showConnectome && (
              <p className="text-[11px] leading-snug text-signal-warn">{connectomeProvenance()}</p>
            )}
          </div>
        </div>

        {/* Info */}
        <div className="order-3 overflow-y-auto">
          <EduInfoPanel
            surface={surface}
            picked={picked}
            selection={state.selection}
            focusedNetwork={focusedNetwork}
          />
        </div>
      </div>
    </PageLayout>
  );
}
