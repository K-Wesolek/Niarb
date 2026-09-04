import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ProvenanceEvent, ProvenanceInput } from '../types/provenance';

function uuid(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

interface ProvenanceState {
  sessionId: string;
  startedAt: string;
  events: ProvenanceEvent[];
  recordAction: (input: ProvenanceInput) => void;
  clearSession: () => void;
}

export const useProvenanceStore = create<ProvenanceState>()(
  persist(
    (set) => ({
      sessionId: uuid(),
      startedAt: new Date().toISOString(),
      events: [],
      recordAction: (input) =>
        set((state) => ({
          events: [
            ...state.events,
            { ...input, id: uuid(), ts: new Date().toISOString() } as ProvenanceEvent,
          ],
        })),
      clearSession: () =>
        set({ sessionId: uuid(), startedAt: new Date().toISOString(), events: [] }),
    }),
    { name: 'niarb-provenance' },
  ),
);
