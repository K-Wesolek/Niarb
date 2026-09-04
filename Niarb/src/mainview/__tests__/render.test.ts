import { describe, it, expect } from 'vitest';
import { renderMarkdown, renderNotebookCells, renderPython, renderIpynb } from '../services/provenance/render';
import type { ProvenanceSession } from '../types/provenance';

const session: ProvenanceSession = {
  sessionId: 'sess-1',
  startedAt: '2026-05-18T10:00:00.000Z',
  events: [
    { id: '1', ts: '2026-05-18T10:01:00.000Z', title: 'Dataset loaded', kind: 'dataset_loaded', fileCount: 24, formats: ['nifti'] },
    { id: '2', ts: '2026-05-18T10:05:00.000Z', title: 'Spatial smoothing', kind: 'preprocessing_run', step: 'spatial_smoothing', params: { fwhm: 6 } },
  ],
};

describe('render', () => {
  it('renderMarkdown has a session header and numbered steps', () => {
    const md = renderMarkdown(session);
    expect(md).toContain('# Niarb Analysis Session');
    expect(md).toContain('sess-1');
    expect(md).toContain('## Step 1');
    expect(md).toContain('## Step 2');
    expect(md).toContain('24');
  });

  it('renderNotebookCells produces an imports cell first then one per event', () => {
    const cells = renderNotebookCells(session);
    expect(cells).toHaveLength(3); // imports + 2 events
    expect(cells[0].label).toMatch(/imports/i);
    expect(cells[0].code).toContain('import nibabel as nib');
    expect(cells[1].n).toBe(2);
    expect(cells[2].code).toContain('smooth_img');
  });

  it('renderPython concatenates cells with section separators', () => {
    const py = renderPython(session);
    expect(py).toContain('import nibabel as nib');
    expect(py).toContain('# === Step 1');
    expect(py).toContain('smooth_img');
  });

  it('renderIpynb is valid JSON with nbformat 4 and matching cell count', () => {
    const parsed = JSON.parse(renderIpynb(session));
    expect(parsed.nbformat).toBe(4);
    expect(Array.isArray(parsed.cells)).toBe(true);
    expect(parsed.cells.length).toBe(3);
    expect(parsed.cells[0].cell_type).toBe('code');
  });

  it('empty session still renders a valid header and notebook', () => {
    const empty: ProvenanceSession = { sessionId: 's0', startedAt: '2026-05-18T10:00:00.000Z', events: [] };
    expect(renderMarkdown(empty)).toContain('# Niarb Analysis Session');
    expect(JSON.parse(renderIpynb(empty)).cells.length).toBeGreaterThanOrEqual(1);
  });
});
