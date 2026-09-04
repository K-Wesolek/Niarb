import { describe, it, expect } from 'vitest';
import { isNotebookEmpty } from '../components/notebook/notebookState';

describe('isNotebookEmpty', () => {
  it('true when no events', () => {
    expect(isNotebookEmpty([])).toBe(true);
  });
  it('false when at least one event', () => {
    expect(isNotebookEmpty([{ id: '1' } as never])).toBe(false);
  });
});
