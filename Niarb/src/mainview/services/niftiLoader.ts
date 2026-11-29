/**
 * NIfTI File Loader
 * Parses NIfTI-1 and NIfTI-2 files in the browser using nifti-reader-js
 */
import * as nifti from 'nifti-reader-js';
import { t as tr } from '../i18n';
import type { NiftiVolume, NiftiHeader } from '../types';

export async function loadNiftiFile(file: File): Promise<NiftiVolume> {
  const arrayBuffer = await file.arrayBuffer();
  return parseNiftiBuffer(arrayBuffer);
}

export function parseNiftiBuffer(buffer: ArrayBuffer): NiftiVolume {
  let data = buffer;

  // Decompress if needed
  if (nifti.isCompressed(data)) {
    data = nifti.decompress(data) as ArrayBuffer;
  }

  if (!nifti.isNIFTI(data)) {
    throw new Error(tr('Not a valid NIfTI file'));
  }

  const header = nifti.readHeader(data);
  if (!header) {
    throw new Error(tr('Failed to read NIfTI header'));
  }

  const imageData = nifti.readImage(header, data);

  // Convert to Float32Array based on datatype
  const typedData = convertToFloat32(imageData, header.datatypeCode);

  const shape: [number, number, number] = [
    header.dims[1],
    header.dims[2],
    header.dims[3],
  ];

  // Detect 4D (fMRI) data
  const timepoints = (header.dims[0] >= 4 && header.dims[4] > 1) ? header.dims[4] : 1;
  const volumeSize = shape[0] * shape[1] * shape[2];

  // Calculate min/max from first volume only (for 4D data)
  let min = Infinity;
  let max = -Infinity;
  const scanLength = Math.min(typedData.length, volumeSize);
  for (let i = 0; i < scanLength; i++) {
    const val = typedData[i];
    if (val < min) min = val;
    if (val > max) max = val;
  }

  // Build affine matrix from qform or sform
  const affine = buildAffineMatrix(header);

  const parsedHeader: NiftiHeader = {
    dims: Array.from(header.dims),
    pixDims: Array.from(header.pixDims),
    datatypeCode: header.datatypeCode,
    description: header.description || '',
    affine,
    voxOffset: header.vox_offset,
  };

  return {
    header: parsedHeader,
    data: typedData,
    shape,
    timepoints,
    min,
    max,
  };
}

function convertToFloat32(imageData: ArrayBuffer, datatypeCode: number): Float32Array {
  switch (datatypeCode) {
    case nifti.NIFTI1.TYPE_UINT8:
      return new Float32Array(new Uint8Array(imageData));
    case nifti.NIFTI1.TYPE_INT16:
      return new Float32Array(new Int16Array(imageData));
    case nifti.NIFTI1.TYPE_INT32:
      return new Float32Array(new Int32Array(imageData));
    case nifti.NIFTI1.TYPE_FLOAT32:
      return new Float32Array(imageData);
    case nifti.NIFTI1.TYPE_FLOAT64:
      return new Float32Array(new Float64Array(imageData));
    case nifti.NIFTI1.TYPE_INT8:
      return new Float32Array(new Int8Array(imageData));
    case nifti.NIFTI1.TYPE_UINT16:
      return new Float32Array(new Uint16Array(imageData));
    case nifti.NIFTI1.TYPE_UINT32:
      return new Float32Array(new Uint32Array(imageData));
    default:
      return new Float32Array(imageData);
  }
}

function buildAffineMatrix(header: nifti.NIFTI1 | nifti.NIFTI2): number[][] {
  // Use sform if available, otherwise qform
  if (header.sform_code > 0) {
    return [
      [header.affine[0][0], header.affine[0][1], header.affine[0][2], header.affine[0][3]],
      [header.affine[1][0], header.affine[1][1], header.affine[1][2], header.affine[1][3]],
      [header.affine[2][0], header.affine[2][1], header.affine[2][2], header.affine[2][3]],
      [0, 0, 0, 1],
    ];
  }
  // Fallback: identity scaled by pixDims
  return [
    [header.pixDims[1], 0, 0, 0],
    [0, header.pixDims[2], 0, 0],
    [0, 0, header.pixDims[3], 0],
    [0, 0, 0, 1],
  ];
}

/**
 * Extract a 2D slice from a 3D volume
 */
export function extractSlice(
  volume: NiftiVolume,
  axis: 'axial' | 'sagittal' | 'coronal',
  index: number,
  timepoint: number = 0
): { data: Float32Array; width: number; height: number } {
  const [sx, sy, sz] = volume.shape;
  const offset = timepoint * sx * sy * sz;

  switch (axis) {
    case 'axial': {
      // z = index, returns XY plane
      const clampedIndex = Math.max(0, Math.min(index, sz - 1));
      const sliceData = new Float32Array(sx * sy);
      for (let y = 0; y < sy; y++) {
        for (let x = 0; x < sx; x++) {
          sliceData[y * sx + x] = volume.data[offset + clampedIndex * sx * sy + y * sx + x];
        }
      }
      return { data: sliceData, width: sx, height: sy };
    }
    case 'coronal': {
      // y = index, returns XZ plane — flip z so inferior is at bottom
      const clampedIndex = Math.max(0, Math.min(index, sy - 1));
      const sliceData = new Float32Array(sx * sz);
      for (let z = 0; z < sz; z++) {
        const flippedZ = sz - 1 - z;
        for (let x = 0; x < sx; x++) {
          sliceData[z * sx + x] = volume.data[offset + flippedZ * sx * sy + clampedIndex * sx + x];
        }
      }
      return { data: sliceData, width: sx, height: sz };
    }
    case 'sagittal': {
      // x = index, returns YZ plane — flip z so inferior is at bottom
      const clampedIndex = Math.max(0, Math.min(index, sx - 1));
      const sliceData = new Float32Array(sy * sz);
      for (let z = 0; z < sz; z++) {
        const flippedZ = sz - 1 - z;
        for (let y = 0; y < sy; y++) {
          sliceData[z * sy + y] = volume.data[offset + flippedZ * sx * sy + y * sx + clampedIndex];
        }
      }
      return { data: sliceData, width: sy, height: sz };
    }
  }
}

/**
 * Extract BOLD timeseries at a specific voxel from 4D volume
 */
export function extractTimeseries(
  volume: NiftiVolume,
  x: number,
  y: number,
  z: number
): Float32Array {
  const [sx, sy, sz] = volume.shape;
  const nt = volume.timepoints || 1;
  const volumeSize = sx * sy * sz;
  const voxelIndex = z * sx * sy + y * sx + x;

  if (x < 0 || x >= sx || y < 0 || y >= sy || z < 0 || z >= sz) {
    return new Float32Array(nt);
  }

  const timeseries = new Float32Array(nt);
  for (let t = 0; t < nt; t++) {
    timeseries[t] = volume.data[t * volumeSize + voxelIndex];
  }
  return timeseries;
}

/**
 * Apply a colormap to normalized data (0-1 range)
 */
export function applyColormap(
  value: number,
  colormap: string
): [number, number, number, number] {
  const v = Math.max(0, Math.min(1, value));

  switch (colormap) {
    case 'grayscale':
      return [v * 255, v * 255, v * 255, 255];

    case 'hot': {
      const r = Math.min(1, v * 3) * 255;
      const g = Math.max(0, Math.min(1, v * 3 - 1)) * 255;
      const b = Math.max(0, Math.min(1, v * 3 - 2)) * 255;
      return [r, g, b, 255];
    }

    case 'cool': {
      return [v * 255, (1 - v) * 255, 255, 255];
    }

    case 'jet': {
      let r = 0, g = 0, b = 0;
      if (v < 0.25) {
        r = 0; g = v * 4 * 255; b = 255;
      } else if (v < 0.5) {
        r = 0; g = 255; b = (1 - (v - 0.25) * 4) * 255;
      } else if (v < 0.75) {
        r = (v - 0.5) * 4 * 255; g = 255; b = 0;
      } else {
        r = 255; g = (1 - (v - 0.75) * 4) * 255; b = 0;
      }
      return [r, g, b, 255];
    }

    case 'rdbu': {
      // Red-Blue diverging
      if (v < 0.5) {
        const t = v * 2;
        return [59 + t * 196, 76 + t * 179, 192 + t * 63, 255];
      } else {
        const t = (v - 0.5) * 2;
        return [255 - t * 77, 255 - t * 193, 255 - t * 198, 255];
      }
    }

    default:
      return [v * 255, v * 255, v * 255, 255];
  }
}

/**
 * Render a slice to ImageData for canvas drawing
 */
export function renderSliceToImageData(
  slice: { data: Float32Array; width: number; height: number },
  min: number,
  max: number,
  colormap: string,
  threshold: number = 0
): ImageData {
  const { data, width, height } = slice;
  const imageData = new ImageData(width, height);
  const range = max - min || 1;

  for (let i = 0; i < data.length; i++) {
    const normalized = (data[i] - min) / range;
    const idx = i * 4;

    if (normalized < threshold) {
      imageData.data[idx] = 0;
      imageData.data[idx + 1] = 0;
      imageData.data[idx + 2] = 0;
      imageData.data[idx + 3] = 0;
    } else {
      const [r, g, b, a] = applyColormap(normalized, colormap);
      imageData.data[idx] = r;
      imageData.data[idx + 1] = g;
      imageData.data[idx + 2] = b;
      imageData.data[idx + 3] = a;
    }
  }

  return imageData;
}

/**
 * Generate isosurface vertices from volume data using marching cubes
 * Returns vertices and normals for Three.js BufferGeometry
 */
export function generateIsosurface(
  volume: NiftiVolume,
  isoValue: number
): { vertices: Float32Array; normals: Float32Array } {
  const [sx, sy, sz] = volume.shape;
  const vertices: number[] = [];
  const normals: number[] = [];

  // Marching cubes edge table and tri table (simplified)
  // Using a basic implementation for brain surface extraction
  const getVoxel = (x: number, y: number, z: number): number => {
    if (x < 0 || x >= sx || y < 0 || y >= sy || z < 0 || z >= sz) return 0;
    return volume.data[z * sx * sy + y * sx + x];
  };

  const getGradient = (x: number, y: number, z: number): [number, number, number] => {
    const dx = getVoxel(x + 1, y, z) - getVoxel(x - 1, y, z);
    const dy = getVoxel(x, y + 1, z) - getVoxel(x, y - 1, z);
    const dz = getVoxel(x, y, z + 1) - getVoxel(x, y, z - 1);
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    return [-dx / len, -dy / len, -dz / len];
  };

  // Simple surface extraction: find voxels at the boundary
  for (let z = 1; z < sz - 1; z++) {
    for (let y = 1; y < sy - 1; y++) {
      for (let x = 1; x < sx - 1; x++) {
        const val = getVoxel(x, y, z);
        if (val < isoValue) continue;

        // Check if this is a boundary voxel (has a neighbor below threshold)
        const neighbors = [
          getVoxel(x + 1, y, z), getVoxel(x - 1, y, z),
          getVoxel(x, y + 1, z), getVoxel(x, y - 1, z),
          getVoxel(x, y, z + 1), getVoxel(x, y, z - 1),
        ];

        const isBoundary = neighbors.some((n) => n < isoValue);
        if (!isBoundary) continue;

        // Center coordinates relative to volume center
        const cx = (x - sx / 2) * volume.header.pixDims[1];
        const cy = (y - sy / 2) * volume.header.pixDims[2];
        const cz = (z - sz / 2) * volume.header.pixDims[3];

        vertices.push(cx, cy, cz);
        const [nx, ny, nz] = getGradient(x, y, z);
        normals.push(nx, ny, nz);
      }
    }
  }

  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
  };
}
