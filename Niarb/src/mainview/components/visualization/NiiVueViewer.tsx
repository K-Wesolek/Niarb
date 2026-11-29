import { useRef, useEffect, useState, useCallback } from 'react';
import { Niivue, NVImage } from '@niivue/niivue';
import { getCachedFile } from '../../services/fileCache';
import { urlForLayer, visibleLayers } from '../../stores/overlayStore';
import type { OverlayLayer } from '../../stores/overlayStore';
import type { NiftiVolume } from '../../types';
import { affineOf, fileVoxelToMm, mmToFileVoxel } from './voxelSpace';
import { t } from '../../i18n';

export interface AtlasLabel {
  index: number;
  name: string;
  color: [number, number, number];
}

/** What the crosshair readout reports back: the voxel, plus the value each
 *  visible layer holds there, keyed by the layer's NiiVue name. */
export interface CrosshairReading {
  /** Voxel indices in the base FILE's own grid (what nibabel indexes), not
   *  NiiVue's RAS-reoriented grid — see voxelSpace.ts. */
  vox: { x: number; y: number; z: number };
  mm?: { x: number; y: number; z: number };
  /** layer.name -> raw value at this voxel */
  values: Record<string, number>;
}

interface NiiVueViewerProps {
  /** The layer stack this canvas draws, bottom-first. The viewer is a pure
   *  function of it: it diffs `nv.volumes` by name and touches only what
   *  changed, so adding an overlay never reloads the anatomy underneath. */
  layers: OverlayLayer[];
  /** Fallback base volume, used only when the base layer is a `client-file`
   *  whose File is no longer in the in-memory cache (e.g. after a reload). */
  fallbackVolume?: NiftiVolume | null;
  /** '2d' = slices only; '2d3d' = the same slices plus a 3D render tile. */
  mode: '2d' | '2d3d';
  /** Which slice to show in 2D. 'all' is the MRIcroGL-style multiplanar view;
   *  the single-axis options replace what the retired canvas viewer offered. */
  sliceAxis?: 'axial' | 'sagittal' | 'coronal' | 'all';
  showCrosshair?: boolean;
  onCrosshairChange?: (reading: CrosshairReading) => void;
  /** Imperatively move the crosshair to a voxel. `n` is a nonce so repeated
   *  requests to the same voxel still fire. */
  gotoVoxel?: { x: number; y: number; z: number; n: number } | null;
  /** Which 4D frame to show on the base layer. */
  timepoint?: number;
  /** Called once the WebGL context is up, with the live Niivue instance —
   *  used for crosshair linking between panels. */
  onReady?: (nv: Niivue) => void;
}

/** NiiVue's discrete label colormap. The name matters: an unknown colormap
 *  silently falls back to a black-to-white ramp, which is what made atlas
 *  overlays render as a grey blob. `roi_i256` is the one NiiVue 0.68 ships. */
export const ATLAS_FALLBACK_COLORMAP = 'roi_i256';

/**
 * Turn the backend label list into a NiiVue `ColorMap`.
 *
 * `I` carries the actual parcel values, so sparse parcellations (AAL uses
 * 2001..9170) colour correctly. Index 0 is background and is given alpha 0
 * so the anatomy underneath stays visible.
 */
export function buildAtlasColorMap(labels: AtlasLabel[]) {
  const R: number[] = [0];
  const G: number[] = [0];
  const B: number[] = [0];
  const A: number[] = [0];
  const I: number[] = [0];
  const names: string[] = ['Background'];

  const sorted = [...labels].sort((a, b) => a.index - b.index);
  for (const label of sorted) {
    if (!Number.isFinite(label.index) || label.index <= 0) continue;
    const [r, g, b] = label.color ?? [255, 255, 255];
    R.push(r);
    G.push(g);
    B.push(b);
    A.push(255);
    I.push(label.index);
    names.push(label.name);
  }
  return { R, G, B, A, I, labels: names };
}

/** Apply the label LUT to a loaded atlas overlay. Non-fatal on failure -- the
 *  overlay still renders with the discrete fallback colormap. */
function applyAtlasLut(image: NVImage, labels?: AtlasLabel[]): void {
  if (!labels || labels.length === 0) return;
  try {
    image.setColormapLabel(buildAtlasColorMap(labels) as any);
  } catch (err) {
    console.warn('Atlas label LUT could not be applied:', err);
  }
}

// Map our colormap names to NiiVue colormap names
export const COLORMAP_MAP: Record<string, string> = {
  grayscale: 'gray',
  hot: 'hot',
  cool: 'cool',
  viridis: 'viridis',
  plasma: 'plasma',
  inferno: 'inferno',
  jet: 'actc',
  bone: 'bone',
  rdbu: 'warm',
};

/** Layer kinds that carry integer parcel values. Interpolating those invents
 *  parcels that do not exist, so nearest-neighbour is mandatory. */
function needsNearest(layers: OverlayLayer[]): boolean {
  return layers.some(
    (l) => l.visible && (l.kind === 'atlas' || l.kind === 'segmentation' || l.kind === 'mask'),
  );
}

/**
 * A NiiVue canvas driven declaratively by a layer list.
 *
 * The reconciliation effect below replaces the three ad-hoc effects the old
 * viewer had (base load / atlas load / stat-map load) plus the colormap
 * rebuild that used to wipe `nv.volumes` and re-load from the file cache —
 * which is why overlays used to vanish whenever the base colormap changed.
 */
/** NiiVue slice-type ids (SLICE_TYPE in @niivue/niivue). */
const SLICE = { AXIAL: 0, CORONAL: 1, SAGITTAL: 2, MULTIPLANAR: 3, RENDER: 4 } as const;
/** multiplanarShowRender values (SHOW_RENDER in @niivue/niivue). */
const SHOW_RENDER = { NEVER: 0, ALWAYS: 1 } as const;

/**
 * The public viewer. It owns nothing but a "GL epoch": when the WebGL context
 * is lost — which is what a suspend/resume or a GPU reset does — the canvas is
 * dead for good, so the inner viewer is remounted on a fresh canvas and simply
 * reloads its layer stack. Without this the viewer stayed black after sleep.
 */
export function NiiVueViewer(props: NiiVueViewerProps) {
  const [epoch, setEpoch] = useState(0);
  const onContextLost = useCallback(() => setEpoch((e) => e + 1), []);
  return <NiiVueCanvas key={epoch} {...props} onContextLost={onContextLost} />;
}

function NiiVueCanvas({
  onContextLost,
  layers,
  fallbackVolume = null,
  mode,
  sliceAxis = 'all',
  showCrosshair = true,
  onCrosshairChange,
  gotoVoxel = null,
  timepoint,
  onReady,
}: NiiVueViewerProps & { onContextLost: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nvRef = useRef<Niivue | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [layerError, setLayerError] = useState<string | null>(null);
  const onCrosshairRef = useRef(onCrosshairChange);
  onCrosshairRef.current = onCrosshairChange;

  // Initialize NiiVue once
  useEffect(() => {
    if (!canvasRef.current) return;

    const nv = new Niivue({
      backColor: [0, 0, 0, 1],
      crosshairColor: [0, 1, 0, 0.5],
      show3Dcrosshair: true,
      crosshairWidth: showCrosshair ? 1 : 0,
      isRadiologicalConvention: false,
    });

    nv.attachToCanvas(canvasRef.current)
      .then(() => {
        nvRef.current = nv;
        setReady(true);
        onReady?.(nv);
      })
      .catch((err) => {
        console.error('NiiVue init failed:', err);
        setError(t('Failed to initialize the WebGL viewer. Does this machine have WebGL2?'));
      });

    return () => {
      nvRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Recover from a lost WebGL context (suspend/resume, GPU reset, driver
  // restart). The context never comes back usable on this canvas, so remount.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const remountSoon = () => {
      if (timer) return;
      timer = setTimeout(onContextLost, 300);
    };
    const onLost = (e: Event) => {
      e.preventDefault();
      remountSoon();
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const gl = (nvRef.current as any)?.gl as WebGL2RenderingContext | undefined;
      if (gl && typeof gl.isContextLost === 'function' && gl.isContextLost()) remountSoon();
    };
    canvas.addEventListener('webglcontextlost', onLost);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      if (timer) clearTimeout(timer);
      canvas.removeEventListener('webglcontextlost', onLost);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [onContextLost]);

  /** Load one layer into an NVImage — from a URL, or from the in-memory File
   *  cache for volumes the user dropped in on the Setup page. */
  const loadLayer = useCallback(
    async (layer: OverlayLayer): Promise<NVImage | null> => {
      const common = {
        name: layer.name,
        colormap: COLORMAP_MAP[layer.colormap] || layer.colormap,
        opacity: layer.opacity,
      };
      if (layer.source.type === 'client-file') {
        const file = getCachedFile(layer.source.fileId);
        if (file) return NVImage.loadFromFile({ file, ...common } as any);
        if (fallbackVolume) return buildNVImageFromVolume(fallbackVolume, layer);
        throw new Error(
          t('“{label}” is no longer in memory. Re-load it on the Setup page, or add it from disk — Niarb will not silently show something else.', { label: layer.label }),
        );
      }
      const url = urlForLayer(layer);
      if (!url) throw new Error(t('No source for layer “{label}”', { label: layer.label }));
      const opts: Record<string, unknown> = { url, ...common };
      // cal_min/cal_max = the display window. Leaving them at 0/0 lets NiiVue
      // auto-window from the data, which is what an anatomical base wants.
      if (layer.threshold.max > 0) {
        opts.cal_min = layer.threshold.min;
        opts.cal_max = layer.threshold.max;
      }
      if (layer.colormapNegative) opts.colormapNegative = layer.colormapNegative;
      return NVImage.loadFromUrl(opts as any);
    },
    [fallbackVolume],
  );

  // ---- The one reconciliation effect (SPEC-VIZ §1.2) ----
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || !ready) return;
    let cancelled = false;

    (async () => {
      const want = visibleLayers(layers);

      // 1. remove layers that are gone or hidden
      for (const vol of [...nv.volumes]) {
        if (!want.some((l) => l.name === vol.name)) {
          try {
            nv.removeVolume(vol);
          } catch {
            /* already gone */
          }
        }
      }

      // 2. add the missing ones, bottom-first
      let failed: string | null = null;
      for (const layer of want) {
        if (nv.volumes.some((v) => v.name === layer.name)) continue;
        setLoading(true);
        try {
          const img = await loadLayer(layer);
          if (cancelled) return;
          if (!img) continue;
          if (layer.labels?.length) applyAtlasLut(img, layer.labels as AtlasLabel[]);
          nv.addVolume(img);
        } catch (err) {
          console.warn(`Layer "${layer.name}" failed to load:`, err);
          failed =
            err instanceof Error
              ? err.message
              : t('“{label}” could not be loaded. Is the analysis engine running?', { label: layer.label });
        }
      }
      if (cancelled) return;
      setLoading(false);
      setLayerError(failed);

      // 3. update mutable properties in place — never rebuild
      for (const layer of want) {
        const vol = nv.volumes.find((v) => v.name === layer.name);
        if (!vol) continue;
        const idx = nv.volumes.indexOf(vol);
        if (vol.opacity !== layer.opacity) nv.setOpacity(idx, layer.opacity);
        const cmap = COLORMAP_MAP[layer.colormap] || layer.colormap;
        if (!layer.labels?.length && vol.colormap !== cmap) {
          try {
            nv.setColormap(vol.id, cmap);
          } catch {
            /* an unknown colormap must not take the viewer down */
          }
        }
        if (layer.colormapNegative) {
          try {
            nv.setColormapNegative(vol.id, layer.colormapNegative);
          } catch {
            /* optional */
          }
        }
        if (layer.threshold.max > 0) {
          (vol as any).cal_min = layer.threshold.min;
          (vol as any).cal_max = layer.threshold.max;
        }
      }

      // 4. enforce z-order (volumes[0] is the base NiiVue draws underneath)
      want.forEach((layer, i) => {
        const vol = nv.volumes.find((v) => v.name === layer.name);
        if (vol && nv.volumes.indexOf(vol) !== i) nv.setVolume(vol, i);
      });

      // Label images must never be interpolated — a blended parcel value is a
      // region that does not exist.
      try {
        nv.setInterpolation(needsNearest(layers));
      } catch {
        /* older builds */
      }
      nv.updateGLVolume();
    })();

    return () => {
      cancelled = true;
    };
  }, [layers, ready, loadLayer]);

  // Live threshold drags: cheap in-place cal_min/cal_max write, no reload.
  const thresholdKey = layers
    .map((l) => `${l.name}:${l.threshold.min}:${l.threshold.max}:${l.opacity}`)
    .join('|');
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || !ready) return;
    for (const layer of layers) {
      const vol = nv.volumes.find((v) => v.name === layer.name);
      if (!vol) continue;
      if (layer.threshold.max > 0) {
        (vol as any).cal_min = layer.threshold.min;
        (vol as any).cal_max = layer.threshold.max;
      }
      const idx = nv.volumes.indexOf(vol);
      if (vol.opacity !== layer.opacity) nv.setOpacity(idx, layer.opacity);
    }
    nv.updateGLVolume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thresholdKey, ready]);

  // 4D frame selection on the base volume.
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || !ready || timepoint == null || nv.volumes.length === 0) return;
    try {
      nv.setFrame4D(nv.volumes[0].id, timepoint);
    } catch {
      /* 3D volume — nothing to scrub */
    }
  }, [timepoint, ready]);

  // Imperatively move the crosshair to a typed-in voxel.
  useEffect(() => {
    const nv = nvRef.current as any;
    if (!nv || !ready || !gotoVoxel) return;
    try {
      // The requested voxel is in FILE index space; go through millimetres so
      // an LAS scan does not land in the mirrored hemisphere.
      const affine = affineOf(nv.volumes?.[0]?.hdr);
      const frac = affine
        ? nv.mm2frac(fileVoxelToMm(affine, [gotoVoxel.x, gotoVoxel.y, gotoVoxel.z]), 0, true)
        : nv.vox2frac([gotoVoxel.x, gotoVoxel.y, gotoVoxel.z]);
      nv.scene.crosshairPos = frac;
      nv.drawScene();
      nv.createOnLocationChange();
    } catch (err) {
      console.warn('gotoVoxel failed:', err);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gotoVoxel?.n, ready]);

  // Slice type / render mode. 2D+3D keeps the slices and adds a render tile
  // of the same layer stack: in the three-up view NiiVue's own 2×2 layout,
  // for a single orientation a side-by-side custom layout.
  useEffect(() => {
    const nv = nvRef.current as any;
    if (!nv || !ready) return;
    const axis =
      sliceAxis === 'axial'
        ? SLICE.AXIAL
        : sliceAxis === 'coronal'
          ? SLICE.CORONAL
          : sliceAxis === 'sagittal'
            ? SLICE.SAGITTAL
            : SLICE.MULTIPLANAR;
    try {
      nv.clearCustomLayout?.();
      nv.opts.multiplanarShowRender = mode === '2d3d' ? SHOW_RENDER.ALWAYS : SHOW_RENDER.NEVER;
      if (mode === '2d3d' && axis !== SLICE.MULTIPLANAR) {
        nv.setCustomLayout([
          { sliceType: axis, position: [0, 0, 0.5, 1] },
          { sliceType: SLICE.RENDER, position: [0.5, 0, 0.5, 1] },
        ]);
      } else {
        nv.setSliceType(axis);
      }
      nv.drawScene();
    } catch (err) {
      console.warn('Could not switch the view layout:', err);
    }
  }, [mode, sliceAxis, ready]);

  // Crosshair visibility
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv) return;
    nv.setCrosshairWidth(showCrosshair ? 1 : 0);
  }, [showCrosshair]);

  // Crosshair readout: report the value of EVERY visible layer at the voxel,
  // keyed by layer name, so the panel can name the atlas parcel and read the
  // stat map at the same spot.
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || !ready) return;

    nv.onLocationChange = (data: any) => {
      const cb = onCrosshairRef.current;
      if (!data?.vox || !cb) return;
      const values: Record<string, number> = {};
      if (Array.isArray(data.values)) {
        for (const entry of data.values) {
          if (entry && typeof entry === 'object' && typeof entry.name === 'string') {
            const v = Number(entry.value);
            if (Number.isFinite(v)) values[entry.name] = v;
          }
        }
      }
      const mm =
        data.mm && data.mm.length >= 3
          ? { x: Number(data.mm[0]), y: Number(data.mm[1]), z: Number(data.mm[2]) }
          : undefined;
      // NiiVue's data.vox is RAS-reoriented; convert to the file's own grid.
      let vox = { x: Math.round(data.vox[0]), y: Math.round(data.vox[1]), z: Math.round(data.vox[2]) };
      const base = nv.volumes?.[0] as any;
      const affine = affineOf(base?.hdr);
      if (affine && mm) {
        const dims = base.hdr.dims;
        const [i, j, k] = mmToFileVoxel(
          affine,
          [mm.x, mm.y, mm.z],
          dims ? [dims[1], dims[2], dims[3]] : undefined,
        );
        vox = { x: i, y: j, z: k };
      }
      cb({
        vox,
        mm,
        values,
      });
    };
  }, [ready]);

  if (error) {
    return (
      <div className="w-full h-full bg-black flex items-center justify-center">
        <p className="text-signal-neg text-sm px-4 text-center">{error}</p>
      </div>
    );
  }

  return (
    <div className="w-full h-full bg-black relative">
      <canvas ref={canvasRef} className="w-full h-full" />
      {loading && (
        <div className="absolute top-2 right-2 bg-black/70 text-white text-xs px-2 py-1 rounded">
          {t('Loading layer…')}
        </div>
      )}
      {layerError && (
        <div className="absolute bottom-2 left-2 right-2 bg-viewer-error-bg text-signal-neg text-xs px-2 py-1.5 rounded">
          {layerError}
        </div>
      )}
    </div>
  );
}

/**
 * Build an NVImage from an already-parsed volume. Only used when a
 * `client-file` layer has lost its File — we still have the parsed data, so
 * showing it is honest; showing a different file would not be.
 */
async function buildNVImageFromVolume(
  volume: NiftiVolume,
  layer: OverlayLayer,
): Promise<NVImage> {
  const [nx, ny, nz] = volume.shape;
  const nt = volume.timepoints || 1;
  const pixDims = volume.header.pixDims;

  const affine: number[] = [];
  if (volume.header.affine && volume.header.affine.length >= 3) {
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        affine.push(volume.header.affine[row]?.[col] ?? (row === col ? 1 : 0));
      }
    }
  } else {
    affine.push(pixDims[1] || 1, 0, 0, 0);
    affine.push(0, pixDims[2] || 1, 0, 0);
    affine.push(0, 0, pixDims[3] || 1, 0);
    affine.push(0, 0, 0, 1);
  }

  const dims = nt > 1 ? [nx, ny, nz, nt] : [nx, ny, nz];
  const pDims = [pixDims[1] || 1, pixDims[2] || 1, pixDims[3] || 1];
  if (nt > 1 && pixDims.length > 4) pDims.push(pixDims[4]);

  // datatypeCode 16 = FLOAT32
  const niftiArray = NVImage.createNiftiArray(dims, pDims, affine, 16 as any, volume.data);
  const buffer = niftiArray.buffer.slice(
    niftiArray.byteOffset,
    niftiArray.byteOffset + niftiArray.byteLength,
  );

  return NVImage.loadFromUrl({
    url: buffer as any,
    name: layer.name,
    colormap: COLORMAP_MAP[layer.colormap] || layer.colormap,
    opacity: layer.opacity,
  } as any);
}
