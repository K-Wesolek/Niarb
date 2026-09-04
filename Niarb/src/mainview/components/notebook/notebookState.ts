import type { ProvenanceEvent } from '../../types/provenance';

export function isNotebookEmpty(events: ProvenanceEvent[]): boolean {
  return events.length === 0;
}
