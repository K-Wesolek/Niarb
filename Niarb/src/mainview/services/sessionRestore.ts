import { useEffect } from 'react';
import { useAppStore } from '../stores/appStore';
import { api } from './api';
import { parseNiftiBuffer } from './niftiLoader';
import type { NiftiVolume } from '../types';

/**
 * Keeps the session usable after the window was reloaded — which is exactly
 * what happens when the machine resumes from sleep and the webview (or the
 * dev server) reconnects.
 *
 * The store persists only file metadata; the parsed volumes are rebuilt here
 * from the copy the backend already holds (`serverPath`). Without this the
 * Visualize and Setup pages came back empty after a suspend.
 */

const inFlight = new Map<string, Promise<NiftiVolume | null>>();

/** Parse (once) the in-browser volume of a session file the backend holds. */
export function ensureVolume(fileId: string): Promise<NiftiVolume | null> {
  const state = useAppStore.getState();
  const file = state.dataset?.files.find((f) => f.id === fileId);
  if (!file) return Promise.resolve(null);
  if (file.loaded && file.volume && file.volume.data.length > 0) {
    return Promise.resolve(file.volume);
  }
  if (!file.serverPath) return Promise.resolve(null);
  const pending = inFlight.get(fileId);
  if (pending) return pending;

  const job = (async () => {
    try {
      const buffer = await api.fetchNiftiBuffer(file.serverPath!);
      const volume = parseNiftiBuffer(buffer);
      const s = useAppStore.getState();
      s.updateFile(fileId, {
        loaded: true,
        volume,
        size: file.size || buffer.byteLength,
        restoreFailed: false,
      });
      if (s.activeFileId === fileId && !s.activeVolume) s.setActiveVolume(volume, fileId);
      return volume;
    } catch (err) {
      console.warn(`Could not restore ${file.name}:`, err);
      useAppStore.getState().updateFile(fileId, { restoreFailed: true });
      return null;
    } finally {
      inFlight.delete(fileId);
    }
  })();
  inFlight.set(fileId, job);
  return job;
}

/**
 * On start-up (and whenever the backend comes back) rebuild the volume of the
 * file that was open, then of every scan the user loaded. Preprocessing
 * outputs are rebuilt on demand only — there can be many, and each is a full
 * copy of the data.
 */
export function useSessionRestore(): void {
  const connected = useAppStore((s) => s.backendStatus.connected);

  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    (async () => {
      const { dataset, activeFileId } = useAppStore.getState();
      const files = dataset?.files ?? [];
      const order = [
        ...files.filter((f) => f.id === activeFileId),
        ...files.filter((f) => f.id !== activeFileId && f.origin !== 'preprocessed'),
      ];
      for (const f of order) {
        if (cancelled) return;
        if (f.loaded && f.volume && f.volume.data.length > 0) continue;
        await ensureVolume(f.id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connected]);
}
