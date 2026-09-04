import { describe, it, expect, beforeEach } from 'vitest';
import { useProvenanceStore } from '../stores/provenanceStore';

describe('provenanceStore', () => {
  beforeEach(() => useProvenanceStore.getState().clearSession());

  it('starts empty with a session id', () => {
    const s = useProvenanceStore.getState();
    expect(s.events).toEqual([]);
    expect(s.sessionId).toMatch(/.+/);
  });

  it('recordAction appends an event with id + ts', () => {
    useProvenanceStore.getState().recordAction({
      kind: 'dataset_loaded',
      title: 'Dataset loaded',
      fileCount: 3,
      formats: ['nifti'],
    });
    const events = useProvenanceStore.getState().events;
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('dataset_loaded');
    expect(events[0].id).toMatch(/.+/);
    expect(typeof events[0].ts).toBe('string');
  });

  it('clearSession empties events and rotates sessionId', () => {
    const before = useProvenanceStore.getState().sessionId;
    useProvenanceStore.getState().recordAction({
      kind: 'export', title: 'Export', format: 'pdf', options: { includeSummary: true },
    });
    useProvenanceStore.getState().clearSession();
    const after = useProvenanceStore.getState();
    expect(after.events).toEqual([]);
    expect(after.sessionId).not.toBe(before);
  });
});
