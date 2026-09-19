/**
 * Voxel ↔ millimetre conversions in the FILE's own index space.
 *
 * NiiVue reports `vox` in its internal RAS-reoriented grid. For a scan stored
 * LAS (most raw scanner T1s) that grid is mirrored left-right relative to the
 * file, so a crosshair voxel sent to the backend — which indexes the file with
 * nibabel — landed in the opposite hemisphere. Every voxel the app shows or
 * sends is therefore derived from world millimetres through the file affine.
 */

export type Affine = number[][];
export type Vec3 = [number, number, number];

/** Inverse of a 4×4 affine whose last row is [0, 0, 0, 1]. */
export function invertAffine(a: Affine): Affine {
  const [m00, m01, m02] = a[0];
  const [m10, m11, m12] = a[1];
  const [m20, m21, m22] = a[2];
  const det =
    m00 * (m11 * m22 - m12 * m21) -
    m01 * (m10 * m22 - m12 * m20) +
    m02 * (m10 * m21 - m11 * m20);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    throw new Error('Affine is singular');
  }
  const inv = [
    [(m11 * m22 - m12 * m21) / det, (m02 * m21 - m01 * m22) / det, (m01 * m12 - m02 * m11) / det],
    [(m12 * m20 - m10 * m22) / det, (m00 * m22 - m02 * m20) / det, (m02 * m10 - m00 * m12) / det],
    [(m10 * m21 - m11 * m20) / det, (m01 * m20 - m00 * m21) / det, (m00 * m11 - m01 * m10) / det],
  ];
  const t = [a[0][3], a[1][3], a[2][3]];
  return [
    [...inv[0], -(inv[0][0] * t[0] + inv[0][1] * t[1] + inv[0][2] * t[2])],
    [...inv[1], -(inv[1][0] * t[0] + inv[1][1] * t[1] + inv[1][2] * t[2])],
    [...inv[2], -(inv[2][0] * t[0] + inv[2][1] * t[1] + inv[2][2] * t[2])],
    [0, 0, 0, 1],
  ];
}

function apply(a: Affine, p: Vec3): Vec3 {
  return [
    a[0][0] * p[0] + a[0][1] * p[1] + a[0][2] * p[2] + a[0][3],
    a[1][0] * p[0] + a[1][1] * p[1] + a[1][2] * p[2] + a[1][3],
    a[2][0] * p[0] + a[2][1] * p[1] + a[2][2] * p[2] + a[2][3],
  ];
}

/** World mm → the file's (i, j, k), rounded and clamped to `dims`. */
export function mmToFileVoxel(affine: Affine, mm: Vec3, dims?: Vec3): Vec3 {
  const ijk = apply(invertAffine(affine), mm).map((v) => Math.round(v)) as Vec3;
  if (!dims) return ijk;
  return ijk.map((v, i) => Math.max(0, Math.min(dims[i] - 1, v))) as Vec3;
}

/** The file's (i, j, k) → world mm. */
export function fileVoxelToMm(affine: Affine, ijk: Vec3): Vec3 {
  return apply(affine, ijk);
}

/** A usable 4×4 affine from an NVImage header, or null. */
export function affineOf(hdr: { affine?: number[][] } | undefined | null): Affine | null {
  const a = hdr?.affine;
  if (!Array.isArray(a) || a.length < 3 || a.some((row) => !Array.isArray(row) || row.length < 4)) {
    return null;
  }
  return [a[0], a[1], a[2], [0, 0, 0, 1]];
}
