import { useCallback, useEffect, useState } from 'react';
import type { SessionAction } from '../../types';
import { api } from '../../services/api';
import { swapAt } from './notebookOrder';
import { t } from '../../i18n';

/**
 * Loads and edits the recorded session (TASKS P3-5/P3-6).
 *
 * The backend session is the single source of truth -- there is no local
 * mirror to drift out of sync with it. Every edit round-trips and then
 * refetches, so what the notebook shows is always what the exported .ipynb
 * will contain.
 */
export interface SessionFeed {
  events: SessionAction[];
  removed: SessionAction[];
  loading: boolean;
  error: string | null;
  /** Block id being edited, or 'reorder' during a move; null when idle. */
  busy: string | null;
  refresh: () => Promise<void>;
  move: (index: number, direction: -1 | 1) => Promise<void>;
  remove: (id: string) => Promise<void>;
  restore: (id: string) => Promise<void>;
}

export function useSessionFeed(connected: boolean, pollMs = 5000): SessionFeed {
  const [events, setEvents] = useState<SessionAction[]>([]);
  const [removed, setRemoved] = useState<SessionAction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!connected) {
      setEvents([]);
      setRemoved([]);
      setLoading(false);
      return;
    }
    try {
      const [ev, rm] = await Promise.all([
        api.sessionEvents(),
        api.sessionRemovedEvents(),
      ]);
      setEvents(ev);
      setRemoved(rm);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not read the session'));
    } finally {
      setLoading(false);
    }
  }, [connected]);

  // Poll while idle. Editing pauses the poll so a refetch cannot land
  // mid-edit and snap the list back to the pre-edit order.
  useEffect(() => {
    let cancelled = false;
    const tick = () => { if (!cancelled && busy === null) void refresh(); };
    tick();
    const id = setInterval(tick, pollMs);
    return () => { cancelled = true; clearInterval(id); };
  }, [refresh, pollMs, busy]);

  const move = useCallback(async (index: number, direction: -1 | 1) => {
    const ids = swapAt(events.map((e) => e.id), index, direction);
    if (!ids) return;
    setBusy('reorder');
    try {
      await api.sessionReorderEvents(ids);
      await refresh();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Reorder failed'));
      // The backend rejects a bad permutation without changing anything, so
      // refetching restores exactly what is really recorded.
      await refresh();
    } finally {
      setBusy(null);
    }
  }, [events, refresh]);

  const remove = useCallback(async (id: string) => {
    setBusy(id);
    try {
      await api.sessionDeleteEvent(id);
      await refresh();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not hide that block'));
    } finally {
      setBusy(null);
    }
  }, [refresh]);

  const restore = useCallback(async (id: string) => {
    setBusy(id);
    try {
      await api.sessionRestoreEvent(id);
      await refresh();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not restore that block'));
    } finally {
      setBusy(null);
    }
  }, [refresh]);

  return { events, removed, loading, error, busy, refresh, move, remove, restore };
}
