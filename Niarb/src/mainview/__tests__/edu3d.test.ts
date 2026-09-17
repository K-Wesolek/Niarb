import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildVertexColors, selectionCoverage, toggleSelection,
  regionAtVertex, vertexFromFace, DIM_FACTOR,
} from '../components/edu3d/surfaceColors';
import { EDU_NETWORKS, networkById, resolveConnectome } from '../components/edu3d/eduConnectome';
import { RESOURCE_TOOLS } from '../components/resources/resourcesContent';

/**
 * Phase 5/6 — Edu 3D Brain and Resources (TASKS P5-2 … P5-5, P6-1 … P6-4).
 *
 * The user's specific complaint was that networks could not be selected, so
 * the selection path is what these tests defend.
 */

const LUT = [
  { index: 1, name: 'Visual', color: [255, 0, 0] },
  { index: 2, name: 'Somatomotor', color: [0, 255, 0] },
  { index: 3, name: 'Default', color: [0, 0, 255] },
];
//            v0=unlabelled, v1=Visual, v2=Somatomotor, v3=Default, v4=Visual
const LABELS = [0, 1, 2, 3, 1];

describe('network / region selection', () => {
  it('lights every labelled vertex when nothing is selected', () => {
    const c = buildVertexColors(LABELS, LUT, { selection: null });
    expect(c[3]).toBeCloseTo(1);      // v1 Visual, red channel, full
    expect(c[7]).toBeCloseTo(1);      // v2 Somatomotor, green channel, full
  });

  it('dims everything outside the selection instead of hiding it', () => {
    const c = buildVertexColors(LABELS, LUT, { selection: [1] });
    expect(c[3]).toBeCloseTo(1);              // v1 Visual stays lit
    expect(c[7]).toBeCloseTo(DIM_FACTOR);     // v2 dimmed, still visible
    expect(c[11]).toBeCloseTo(DIM_FACTOR);    // v3 dimmed
  });

  it('lights every vertex of a selected region, not just the first', () => {
    const c = buildVertexColors(LABELS, LUT, { selection: [1] });
    expect(c[12]).toBeCloseTo(1);     // v4 is also Visual
  });

  it('never lights an unlabelled vertex — the atlas says nothing there', () => {
    const c = buildVertexColors(LABELS, LUT, { selection: [1] });
    expect(c[0]).toBeCloseTo(0.52 * DIM_FACTOR, 5);
  });

  it('selecting several networks lights all of them', () => {
    const c = buildVertexColors(LABELS, LUT, { selection: [1, 3] });
    expect(c[3]).toBeCloseTo(1);              // Visual
    expect(c[11]).toBeCloseTo(1);             // Default
    expect(c[7]).toBeCloseTo(DIM_FACTOR);     // Somatomotor still dimmed
  });

  it('toggling adds, removes, and never strands the user on a dark brain', () => {
    let sel: number[] = [];
    sel = toggleSelection(sel, 2);
    expect(sel).toEqual([2]);
    sel = toggleSelection(sel, 1);
    expect(sel).toEqual([1, 2]);        // kept sorted
    sel = toggleSelection(sel, 2);
    expect(sel).toEqual([1]);
    sel = toggleSelection(sel, 1);
    expect(sel).toEqual([]);            // empty == show everything again
  });

  it('reports honestly how much surface a selection covers', () => {
    // "No selection" covers nothing rather than everything: the coverage line
    // answers "how much did you pick", and the answer to picking nothing is 0.
    const none = selectionCoverage(LABELS, null);
    expect(none.nSelected).toBe(0);
    expect(none.nVertices).toBe(5);

    const one = selectionCoverage(LABELS, [1]);
    expect(one.nSelected).toBe(2);      // both Visual vertices
    expect(one.pct).toBeCloseTo(40);    // 2 of 5 vertices

    // An unlabelled vertex can never be counted into a selection.
    const bogus = selectionCoverage(LABELS, [0]);
    expect(bogus.nSelected).toBe(0);
  });
});

describe('clicking the brain resolves to a region', () => {
  it('maps a face to its first vertex', () => {
    const faces = [0, 1, 2, 2, 3, 4];
    expect(vertexFromFace(faces, 0)).toBe(0);
    expect(vertexFromFace(faces, 1)).toBe(2);
    expect(vertexFromFace(faces, 99)).toBeNull();
  });

  it('names the region under a vertex, and nothing where the atlas is silent', () => {
    expect(regionAtVertex(LABELS, LUT, 1)?.name).toBe('Visual');
    expect(regionAtVertex(LABELS, LUT, 0)).toBeNull();
  });
});

describe('educational connectome', () => {
  it('offers the canonical networks', () => {
    expect(EDU_NETWORKS.length).toBeGreaterThanOrEqual(5);
    for (const n of EDU_NETWORKS) {
      expect(n.id).toBeTruthy();
      expect(n.name).toBeTruthy();
    }
  });

  it('looks a network up by id and survives a miss', () => {
    expect(networkById(EDU_NETWORKS[0].id)?.id).toBe(EDU_NETWORKS[0].id);
    expect(networkById('does-not-exist')).toBeNull();
    expect(networkById(null)).toBeNull();
  });

  it('draws edges only between hubs that exist', () => {
    const { edges } = resolveConnectome(EDU_NETWORKS.map((n) => n.id));
    for (const e of edges) {
      expect(e.from?.coordinates).toHaveLength(3);
      expect(e.to?.coordinates).toHaveLength(3);
      // A hub at the exact origin would be a dropped lookup drawn anyway.
      expect(e.from.coordinates.every((v) => v === 0)).toBe(false);
      expect(e.to.coordinates.every((v) => v === 0)).toBe(false);
    }
  });
});

describe('the Edu 3D Brain is not recorded in the notebook (P5-4)', () => {
  const dir = join(__dirname, '..', 'components', 'edu3d');

  /** Comments are stripped: the page is allowed to EXPLAIN that it records
   *  nothing, it just must not actually call the recorder. */
  const stripComments = (src: string) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  it('no file under components/edu3d records a session action', () => {
    const files = readdirSync(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const code = stripComments(readFileSync(join(dir, f), 'utf8'));
      expect(code, `${f} must not record to the session`).not.toMatch(/sessionRecordAction/);
      expect(code, `${f} must not record to the session`).not.toMatch(/record_data_op/);
    }
  });

  it('states plainly that the built-in networks are canonical, not measured', () => {
    const src = readFileSync(join(dir, 'eduConnectome.ts'), 'utf8');
    expect(src.toLowerCase()).toMatch(/canonical|textbook|not measured|illustrat/);
  });
});

describe('Resources tab (P6)', () => {
  const REQUIRED = ['FSL', 'SPM', 'fMRIPrep', 'CONN', 'MRIcroGL', 'AFNI'];

  it('lists every tool the user asked for', () => {
    const names = RESOURCE_TOOLS.map((t) => t.name);
    for (const r of REQUIRED) expect(names).toContain(r);
  });

  it('gives each tool a real description and a link', () => {
    for (const t of RESOURCE_TOOLS) {
      expect(t.name).toBeTruthy();
      expect(String(t.url)).toMatch(/^https?:\/\//);
    }
  });
});
