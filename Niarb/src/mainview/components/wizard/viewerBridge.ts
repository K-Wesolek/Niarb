import { useAppStore } from '../../stores/appStore';
import { defaultsForKind, layerNameFor, useOverlayStore, type LayerKind } from '../../stores/overlayStore';
import { ensureVolume } from '../../services/sessionRestore';
import { basename } from './wizardCopy';
import { useUiStateStore } from '../../stores/uiStateStore';

/**
 * Open a wizard output in the Visualize page — optionally with overlays
 * (a brain mask, a tissue map, a seed map) already stacked on top.
 * Returns false when the volume could not be built (engine down, file gone).
 */
export async function openInViewer(
  path: string,
  sourceStep: string,
  overlays: Array<{ path: string; kind: LayerKind; label?: string; threshold?: { min: number; max: number } }> = [],
): Promise<boolean> {
  const store = useAppStore.getState();
  const id = store.ensureServerFile({
    name: basename(path),
    path: basename(path),
    size: 0,
    format: 'nifti',
    serverPath: path,
    origin: 'preprocessed',
    sourceStep,
  });
  const volume = await ensureVolume(id);
  if (!volume) return false;
  store.setActiveVolume(volume, id);
  const overlayStore = useOverlayStore.getState();
  for (const o of overlays) {
    const source = { type: 'server-path' as const, path: o.path };
    const d = defaultsForKind(o.kind);
    overlayStore.addLayer('A', {
      kind: o.kind,
      name: layerNameFor(o.kind, source),
      label: o.label ?? basename(o.path),
      source,
      visible: true,
      ...d,
      ...(o.threshold ? { threshold: o.threshold } : {}),
    });
  }
  store.setCurrentPage('visualization');
  return true;
}

/**
 * "Compare in viewer" (optional improvements B-1): the step's input in panel
 * A, its output in panel B, crosshairs linked — the before/after one click
 * away, on the real data rather than a picture of it.
 */
export async function compareInViewer(inputPath: string, outputPath: string, sourceStep: string): Promise<boolean> {
  const store = useAppStore.getState();
  const mk = (path: string, origin: 'upload' | 'preprocessed') => store.ensureServerFile({
    name: basename(path), path: basename(path), size: 0, format: 'nifti', serverPath: path, origin,
    sourceStep: origin === 'preprocessed' ? sourceStep : undefined,
  });
  const idA = mk(inputPath, 'upload');
  const idB = mk(outputPath, 'preprocessed');
  const [a, b] = await Promise.all([ensureVolume(idA), ensureVolume(idB)]);
  if (!a || !b) return false;
  store.setActiveVolume(a, idA);
  useUiStateStore.getState().setValue('viz.fileIdB', idB);
  useUiStateStore.getState().setValue('viz.activePanel', 'B');
  const ov = useOverlayStore.getState();
  ov.setPanelCount(2);
  ov.setLinkCrosshairs(true);
  store.setCurrentPage('visualization');
  return true;
}
