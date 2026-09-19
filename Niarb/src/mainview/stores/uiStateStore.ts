import { useCallback, useState } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Every choice a user makes on a page — ticked steps, parameters, the output
 * folder, which panel is open — survives switching tabs, a window reload and a
 * resume from sleep. Pages read and write it through `usePersistentState`,
 * which behaves like `useState` but is keyed and persisted.
 *
 * Values must be JSON-serialisable (use arrays, not Sets). Nothing large goes
 * here: volumes and plots are re-fetched from the backend instead.
 */
interface UiStateStore {
  values: Record<string, unknown>;
  setValue: (key: string, value: unknown) => void;
  clearPrefix: (prefix: string) => void;
}

export const useUiStateStore = create<UiStateStore>()(
  persist(
    (set) => ({
      values: {},
      setValue: (key, value) =>
        set((state) => ({ values: { ...state.values, [key]: value } })),
      clearPrefix: (prefix) =>
        set((state) => ({
          values: Object.fromEntries(
            Object.entries(state.values).filter(([k]) => !k.startsWith(prefix)),
          ),
        })),
    }),
    { name: 'niarb-ui-state', version: 1 },
  ),
);

type Updater<T> = T | ((prev: T) => T);

/** `useState`, but remembered across tab switches, reloads and sleep. */
export function usePersistentState<T>(
  key: string,
  initial: T | (() => T),
): [T, (next: Updater<T>) => void] {
  const stored = useUiStateStore((s) => s.values[key]) as T | undefined;
  // Computed once, so an object default keeps a stable identity until the
  // user changes something.
  const [fallback] = useState<T>(initial);
  const value = stored !== undefined ? stored : fallback;

  const setter = useCallback(
    (next: Updater<T>) => {
      const store = useUiStateStore.getState();
      const current = key in store.values ? (store.values[key] as T) : value;
      const resolved =
        typeof next === 'function' ? (next as (prev: T) => T)(current) : next;
      store.setValue(key, resolved);
    },
    // `value` only seeds the very first functional update before anything is stored.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  return [value, setter];
}
