/**
 * Vertex colouring and selection for the Edu 3D Brain surface.
 *
 * Deliberately pure and free of three.js: this is the module that decides what
 * "selecting a network" actually *does*, and the whole point of Phase 5 is that
 * the network selector really selects. Keeping the rule here means it can be
 * asserted directly (`edu3d.test.ts`) instead of hoping a WebGL canvas looks
 * right.
 *
 * The rule, in one sentence: a vertex whose atlas label is in the selection
 * keeps its full LUT colour; every other vertex — including the unlabelled
 * ones — is multiplied by `dim`. No geometry is rebuilt, no draw call is added;
 * the caller writes the returned array into the `color` buffer attribute.
 */

import type { SurfaceLabels, SurfaceLutEntry, SurfaceNode } from '../../types';

export type { SurfaceLabels, SurfaceLutEntry, SurfaceNode };

/** Vertices the atlas does not reach (medial wall, subcortex) render grey. */
export const UNLABELLED_RGB: [number, number, number] = [0.52, 0.52, 0.56];

/** How much an unselected vertex is darkened. SPEC-VIZ §4.3 says 0.25. */
export const DIM_FACTOR = 0.25;

export interface BuildColorsOptions {
  /**
   * Atlas indices to keep at full brightness. `null`/`undefined` means "no
   * selection" — every parcel is shown at full brightness.
   */
  selection?: number[] | Set<number> | null;
  dim?: number;
  unlabelled?: [number, number, number];
}

function toSet(selection: BuildColorsOptions['selection']): Set<number> | null {
  if (selection == null) return null;
  const set = selection instanceof Set ? selection : new Set(selection);
  return set.size === 0 ? null : set;
}

/**
 * One Float32Array of RGB triplets, ready for `geometry.setAttribute('color')`.
 */
export function buildVertexColors(
  labels: ArrayLike<number>,
  lut: SurfaceLutEntry[],
  options: BuildColorsOptions = {},
): Float32Array {
  const dim = options.dim ?? DIM_FACTOR;
  const unlabelled = options.unlabelled ?? UNLABELLED_RGB;
  const selected = toSet(options.selection);

  const palette = new Map<number, [number, number, number]>();
  for (const entry of lut) {
    const [r, g, b] = entry.color ?? [200, 200, 200];
    palette.set(entry.index, [r / 255, g / 255, b / 255]);
  }

  const n = labels.length;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const label = labels[i];
    const rgb = label > 0 ? palette.get(label) ?? unlabelled : unlabelled;
    // Unlabelled vertices are never "selected": the atlas says nothing there,
    // so they can only ever be background.
    const lit = selected === null ? true : label > 0 && selected.has(label);
    const k = lit ? 1 : dim;
    out[i * 3] = rgb[0] * k;
    out[i * 3 + 1] = rgb[1] * k;
    out[i * 3 + 2] = rgb[2] * k;
  }
  return out;
}

/** How much of the sampled surface a selection actually covers. */
export function selectionCoverage(
  labels: ArrayLike<number>,
  selection: number[] | Set<number> | null,
): { nVertices: number; nSelected: number; pct: number } {
  const selected = toSet(selection);
  let count = 0;
  if (selected !== null) {
    for (let i = 0; i < labels.length; i++) {
      if (labels[i] > 0 && selected.has(labels[i])) count++;
    }
  }
  const n = labels.length;
  return { nVertices: n, nSelected: count, pct: n ? (100 * count) / n : 0 };
}

/**
 * The vertex a picked triangle belongs to.
 *
 * three.js hands back a face index; the first vertex of that triangle is the
 * one we read the label from. One array lookup — no raycaster maths of our own
 * (SPEC-VIZ §4.3).
 */
export function vertexFromFace(faces: ArrayLike<number>, faceIndex: number): number | null {
  const i = faceIndex * 3;
  if (!Number.isInteger(faceIndex) || faceIndex < 0 || i >= faces.length) return null;
  return faces[i];
}

/** The LUT entry under a picked vertex, or null where the atlas has nothing. */
export function regionAtVertex(
  labels: ArrayLike<number>,
  lut: SurfaceLutEntry[],
  vertexIndex: number,
): SurfaceLutEntry | null {
  if (vertexIndex < 0 || vertexIndex >= labels.length) return null;
  const label = labels[vertexIndex];
  if (label <= 0) return null;
  return lut.find((e) => e.index === label) ?? null;
}

/** Convenience: pick straight from a face index. */
export function regionAtFace(
  labels: ArrayLike<number>,
  faces: ArrayLike<number>,
  lut: SurfaceLutEntry[],
  faceIndex: number,
): SurfaceLutEntry | null {
  const v = vertexFromFace(faces, faceIndex);
  if (v === null) return null;
  return regionAtVertex(labels, lut, v);
}

/** `rgb(120, 18, 134)` — for HTML swatches next to the 3D colours. */
export function cssColor(color: number[] | undefined): string {
  const [r, g, b] = color ?? [200, 200, 200];
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Toggle one parcel in the selection. An empty result means "show everything"
 * — a selector that can leave you staring at a uniformly dimmed brain with no
 * way back is not a selector.
 */
export function toggleSelection(current: number[], index: number): number[] {
  return current.includes(index)
    ? current.filter((i) => i !== index)
    : [...current, index].sort((a, b) => a - b);
}
