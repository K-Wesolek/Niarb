import { useRef, useEffect, useState } from 'react';
import { Niivue, NVImage } from '@niivue/niivue';
import { getCachedFile } from '../../services/fileCache';
import type { NiftiVolume } from '../../types';

interface NiiVueViewerProps {
  volume: NiftiVolume;
  fileId?: string | null;
  mode: '2d' | '3d' | 'multiplanar';
  colormap?: string;
  opacity?: number;
  onCrosshairChange?: (x: number, y: number, z: number, atlasValue?: number) => void;
  showCrosshair?: boolean;
  atlasVolume?: NiftiVolume | null;
  showAtlas?: boolean;
  atlasUrl?: string;
  /** URL of a statistical map (e.g. seed-correlation F-map, or a file overlay)
   *  to render on top of the base volume. */
  statOverlayUrl?: string | null;
  statOverlayColormap?: string;
  statOverlayOpacity?: number;
  /** Display threshold: |value| below this is transparent (cal_min), like FSLeyes. */
  statOverlayThreshold?: number;
  /** Imperatively move the crosshair to a voxel. `n` is a nonce so repeated
   *  requests to the same voxel still fire. */
  gotoVoxel?: { x: number; y: number; z: number; n: number } | null;
}

// Map our colormap names to NiiVue colormap names
const COLORMAP_MAP: Record<string, string> = {
  grayscale: 'gray',
  hot: 'hot',
  cool: 'cool',
  viridis: 'viridis',
  plasma: 'plasma',
  inferno: 'inferno',
  jet: 'actc',
  bone: 'bone',
};

export function NiiVueViewer({
  volume,
  fileId,
  mode,
  colormap = 'grayscale',
  opacity = 1,
  onCrosshairChange,
  showCrosshair = true,
  atlasVolume,
  showAtlas = false,
  atlasUrl,
  statOverlayUrl = null,
  statOverlayColormap = 'warm',
  statOverlayOpacity = 0.7,
  statOverlayThreshold = 0.3,
  gotoVoxel = null,
}: NiiVueViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nvRef = useRef<Niivue | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedVolumeRef = useRef<string | null>(null);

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

    nv.attachToCanvas(canvasRef.current).then(() => {
      nvRef.current = nv;
      setReady(true);
    }).catch((err) => {
      console.error('NiiVue init failed:', err);
      setError('Failed to initialize NiiVue WebGL viewer');
    });

    return () => {
      nvRef.current = null;
    };
  }, []);

  // Load volume data when volume/fileId changes
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || !ready) return;

    // Avoid reloading the same volume
    const volumeKey = fileId || 'synthetic';
    if (loadedVolumeRef.current === volumeKey) return;

    setError(null);

    (async () => {
      try {
        let nvImage: NVImage | null = null;

        // Strategy 1: Load original File from cache (best quality)
        if (fileId) {
          const cachedFile = getCachedFile(fileId);
          if (cachedFile) {
            nvImage = await NVImage.loadFromFile({
              file: cachedFile,
              name: cachedFile.name,
              colormap: COLORMAP_MAP[colormap] || 'gray',
              opacity: 1,
            });
          }
        }

        // Strategy 2: Build NIfTI buffer from parsed data
        if (!nvImage) {
          nvImage = await buildNVImageFromVolume(volume, colormap);
        }

        if (nvImage) {
          nv.volumes = [];
          nv.addVolume(nvImage);
          nv.updateGLVolume();
          loadedVolumeRef.current = volumeKey;
        }
      } catch (err) {
        console.error('Failed to load volume into NiiVue:', err);
        setError('Failed to load volume. Try the Legacy viewer.');
      }
    })();
  }, [volume, fileId, ready]);

  // Track atlas load status for UI feedback
  const [atlasError, setAtlasError] = useState<string | null>(null);
  const [atlasLoading, setAtlasLoading] = useState(false);

  // Statistical / file overlay tracked by ref so it coexists with the atlas.
  const statImageRef = useRef<NVImage | null>(null);

  // Load/remove atlas overlay when showAtlas or atlasUrl changes
  const atlasLoadedRef = useRef(false);
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || !ready || nv.volumes.length === 0) return;

    // Remove existing atlas overlays (everything after the primary volume)
    while (nv.volumes.length > 1) {
      nv.removeVolume(nv.volumes[nv.volumes.length - 1]);
    }
    atlasLoadedRef.current = false;
    setAtlasError(null);

    if (!showAtlas) {
      nv.updateGLVolume();
      return;
    }

    setAtlasLoading(true);

    (async () => {
      try {
        let atlasImage: NVImage | null = null;

        // Strategy 1: Load directly from backend URL (fast, native NIfTI)
        // Skip HEAD check — Electrobun webview may block HEAD requests but allows GET
        if (atlasUrl) {
          try {
            atlasImage = await NVImage.loadFromUrl({
              url: atlasUrl,
              name: 'atlas.nii.gz',
              colormap: 'roi_i',
              opacity: 0.5,
            });
          } catch (urlErr) {
            console.warn('Atlas URL load failed, trying fallback:', urlErr);
          }
        }

        // Strategy 2: Fallback to building from volume data
        if (!atlasImage && atlasVolume) {
          atlasImage = await buildNVImageFromVolume(atlasVolume, 'roi_i', 0.5);
        }

        if (!atlasImage) {
          throw new Error(
            atlasUrl
              ? 'Cannot load atlas. Is the Python backend running?'
              : 'No atlas data available. Enable the backend for atlas overlays.'
          );
        }
        nv.addVolume(atlasImage);
        atlasLoadedRef.current = true;
        nv.updateGLVolume();
        setAtlasLoading(false);
      } catch (err) {
        console.error('Failed to load atlas overlay:', err);
        setAtlasError(err instanceof Error ? err.message : 'Atlas load failed');
        setAtlasLoading(false);
      }
    })();
  }, [showAtlas, atlasUrl, atlasVolume, ready]);

  // Load/remove the statistical (F-map) or file overlay.
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || !ready || nv.volumes.length === 0) return;

    // Remove a previously-added stat overlay (by object identity).
    if (statImageRef.current) {
      try { nv.removeVolume(statImageRef.current); } catch { /* already gone */ }
      statImageRef.current = null;
    }

    if (!statOverlayUrl) {
      nv.updateGLVolume();
      return;
    }

    const thr = Math.max(0.01, statOverlayThreshold);
    let cancelled = false;
    (async () => {
      try {
        // cal_min = threshold: NiiVue renders |value| < cal_min transparent, so
        // only voxels correlated at |r| ≥ threshold show — FSLeyes-style. The map
        // holds real r everywhere in the brain; background is NaN (transparent).
        const img = await NVImage.loadFromUrl({
          url: statOverlayUrl,
          name: 'overlay.nii.gz',
          colormap: statOverlayColormap,
          opacity: statOverlayOpacity,
          cal_min: thr,
          cal_max: 1,
        } as any);
        if (cancelled) return;
        // Diverging: positive r = warm (red/yellow), negative r = cool (blue).
        try {
          (img as any).colormapNegative = 'winter';
          (img as any).cal_min = thr;
          (img as any).cal_max = 1;
        } catch { /* optional */ }
        nv.addVolume(img);
        statImageRef.current = img;
        nv.updateGLVolume();
      } catch (err) {
        console.warn('Stat overlay load failed:', err);
      }
    })();
    return () => { cancelled = true; };
  }, [statOverlayUrl, statOverlayColormap, statOverlayOpacity, ready]);

  // Live threshold: update the overlay's cal_min without reloading, so dragging
  // the threshold instantly changes what shows (FSLeyes-style).
  useEffect(() => {
    const nv = nvRef.current;
    const img = statImageRef.current;
    if (!nv || !img) return;
    const thr = Math.max(0.01, statOverlayThreshold);
    try {
      (img as any).cal_min = thr;
      nv.updateGLVolume();
    } catch { /* overlay gone */ }
  }, [statOverlayThreshold]);

  // Imperatively move the crosshair to a typed-in voxel.
  useEffect(() => {
    const nv = nvRef.current as any;
    if (!nv || !ready || !gotoVoxel) return;
    try {
      const frac = nv.vox2frac([gotoVoxel.x, gotoVoxel.y, gotoVoxel.z]);
      nv.scene.crosshairPos = frac;
      nv.drawScene();
      nv.createOnLocationChange();
    } catch (err) {
      console.warn('gotoVoxel failed:', err);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gotoVoxel?.n, ready]);

  // Update colormap — NiiVue requires recreating the NVImage with new colormap
  const colormapRef = useRef(colormap);
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || nv.volumes.length === 0 || colormap === colormapRef.current) return;
    colormapRef.current = colormap;

    (async () => {
      try {
        const existingVolume = nv.volumes[0];
        const cachedFile = fileId ? getCachedFile(fileId) : null;
        let newImage: NVImage | null = null;

        if (cachedFile) {
          newImage = await NVImage.loadFromFile({
            file: cachedFile,
            name: cachedFile.name,
            colormap: COLORMAP_MAP[colormap] || 'gray',
            opacity: 1,
          });
        } else {
          newImage = await buildNVImageFromVolume(volume, colormap);
        }

        if (newImage) {
          nv.volumes = [];
          nv.addVolume(newImage);

          // Re-add atlas overlay if active
          if (showAtlas && atlasLoadedRef.current) {
            if (atlasVolume) {
              const atlasImage = await buildNVImageFromVolume(atlasVolume, 'roi_i', 0.5);
              nv.addVolume(atlasImage);
            }
          }
          nv.updateGLVolume();
        }
      } catch (err) {
        console.warn('Colormap update failed:', err);
      }
    })();
  }, [colormap, volume, fileId, showAtlas, atlasVolume]);

  // Update slice type on mode change
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || !ready) return;

    if (mode === '3d') {
      nv.setSliceType(nv.sliceTypeRender);
    } else {
      nv.setSliceType(nv.sliceTypeMultiplanar);
    }
  }, [mode, ready]);

  // Update crosshair visibility
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv) return;
    nv.setCrosshairWidth(showCrosshair ? 1 : 0);
  }, [showCrosshair]);

  // Listen for crosshair changes from NiiVue
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || !ready) return;

    nv.onLocationChange = (data: any) => {
      if (data?.vox && onCrosshairChange) {
        // NiiVue 0.68 `values` is an array of {name, value, id, ...} objects,
        // one per volume. Find the atlas overlay by name (robust to overlay
        // order) and read its integer parcel value.
        let atlasVal: number | undefined;
        const vals = data.values;
        if (Array.isArray(vals)) {
          const atlasEntry = vals.find(
            (e: any) => e && typeof e === 'object' && e.name === 'atlas.nii.gz',
          );
          const raw = atlasEntry
            ? atlasEntry.value
            : (typeof vals[1] === 'object' ? vals[1]?.value : vals[1]);
          if (raw != null && Number.isFinite(raw)) atlasVal = Math.round(raw);
        }
        onCrosshairChange(
          Math.round(data.vox[0]),
          Math.round(data.vox[1]),
          Math.round(data.vox[2]),
          atlasVal,
        );
      }
    };
  }, [onCrosshairChange, ready]);

  if (error) {
    return (
      <div className="w-full h-full bg-black flex items-center justify-center">
        <p className="text-signal-neg text-sm">{error}</p>
      </div>
    );
  }

  return (
    <div className="w-full h-full bg-black relative">
      <canvas ref={canvasRef} className="w-full h-full" />
      {atlasLoading && (
        <div className="absolute top-2 right-2 bg-black/70 text-white text-xs px-2 py-1 rounded">
          Loading atlas overlay...
        </div>
      )}
      {atlasError && (
        <div className="absolute top-2 right-2 bg-viewer-error-bg text-signal-neg text-xs px-2 py-1 rounded max-w-[250px]">
          {atlasError}
        </div>
      )}
    </div>
  );
}

/**
 * Build NVImage from our parsed volume data using createNiftiArray.
 * Used as fallback for primary volume and for atlas overlay.
 */
async function buildNVImageFromVolume(volume: NiftiVolume, colormap: string, overlayOpacity: number = 1): Promise<NVImage> {
  const [nx, ny, nz] = volume.shape;
  const nt = volume.timepoints || 1;
  const pixDims = volume.header.pixDims;

  // Flatten affine to 1D array (row-major, 4x4 = 16 elements)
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

  // Get a proper ArrayBuffer (not a view into a larger buffer)
  const buffer = niftiArray.buffer.slice(
    niftiArray.byteOffset,
    niftiArray.byteOffset + niftiArray.byteLength
  );

  const cmapName = COLORMAP_MAP[colormap] || colormap;
  return NVImage.loadFromUrl({
    url: buffer as any,
    name: overlayOpacity < 1 ? 'atlas.nii' : 'volume.nii',
    colormap: cmapName,
    opacity: overlayOpacity,
  });
}
