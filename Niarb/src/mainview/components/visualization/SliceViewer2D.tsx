import { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { extractSlice, renderSliceToImageData } from '../../services/niftiLoader';
import type { SliceAxis, NiftiVolume } from '../../types';

/**
 * Invert a 4x4 affine matrix (row-major 2D array).
 * Returns null if the matrix is singular.
 */
function invertAffine4x4(m: number[][]): number[][] | null {
  // Extract 3x3 rotation+scale and translation
  const a = m[0][0], b = m[0][1], c = m[0][2], tx = m[0][3];
  const d = m[1][0], e = m[1][1], f = m[1][2], ty = m[1][3];
  const g = m[2][0], h = m[2][1], k = m[2][2], tz = m[2][3];

  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-10) return null;

  const invDet = 1 / det;
  // Inverse of 3x3 part
  const ia = (e * k - f * h) * invDet;
  const ib = (c * h - b * k) * invDet;
  const ic = (b * f - c * e) * invDet;
  const id = (f * g - d * k) * invDet;
  const ie = (a * k - c * g) * invDet;
  const iif = (c * d - a * f) * invDet;
  const ig = (d * h - e * g) * invDet;
  const ih = (b * g - a * h) * invDet;
  const ik = (a * e - b * d) * invDet;

  return [
    [ia, ib, ic, -(ia * tx + ib * ty + ic * tz)],
    [id, ie, iif, -(id * tx + ie * ty + iif * tz)],
    [ig, ih, ik, -(ig * tx + ih * ty + ik * tz)],
    [0, 0, 0, 1],
  ];
}

/**
 * Transform a voxel coordinate through an affine matrix.
 */
function applyAffine(m: number[][], x: number, y: number, z: number): [number, number, number] {
  return [
    m[0][0] * x + m[0][1] * y + m[0][2] * z + m[0][3],
    m[1][0] * x + m[1][1] * y + m[1][2] * z + m[1][3],
    m[2][0] * x + m[2][1] * y + m[2][2] * z + m[2][3],
  ];
}

interface SliceViewer2DProps {
  volume: NiftiVolume;
  overlay?: NiftiVolume;
  axis: SliceAxis;
  sliceIndex: number;
  timepoint?: number;
  crosshairPos?: { x: number; y: number; z: number };
  onVoxelClick?: (x: number, y: number, z: number) => void;
  showCrosshair?: boolean;
  colormap?: string;
  overlayColormap?: string;
  overlayOpacity?: number;
  overlayThreshold?: number;
  atlasVolume?: NiftiVolume;
  atlasLookup?: (value: number) => string | null;
  showAtlas?: boolean;
}

export function SliceViewer2D({
  volume,
  overlay,
  axis,
  sliceIndex,
  timepoint = 0,
  crosshairPos,
  onVoxelClick,
  showCrosshair = true,
  colormap = 'grayscale',
  overlayColormap = 'hot',
  overlayOpacity = 0.7,
  overlayThreshold = 0.1,
  atlasVolume,
  atlasLookup,
  showAtlas = false,
}: SliceViewer2DProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoveredVoxel, setHoveredVoxel] = useState<{ px: number; py: number } | null>(null);
  const [hoveredRegion, setHoveredRegion] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [sx, sy, sz] = volume.shape;

  const maxSlice = (() => {
    switch (axis) {
      case 'axial': return sz - 1;
      case 'coronal': return sy - 1;
      case 'sagittal': return sx - 1;
    }
  })();

  // Compute crosshair position in this slice's coordinate space
  const getCrosshairInSlice = useCallback((): { cx: number; cy: number } | null => {
    if (!crosshairPos) return null;
    switch (axis) {
      case 'axial':
        return { cx: crosshairPos.x, cy: crosshairPos.y };
      case 'coronal':
        return { cx: crosshairPos.x, cy: sz - 1 - crosshairPos.z };
      case 'sagittal':
        return { cx: crosshairPos.y, cy: sz - 1 - crosshairPos.z };
    }
  }, [axis, crosshairPos, sz]);

  // Draw the slice
  const drawSlice = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Extract and render base slice
    const slice = extractSlice(volume, axis, sliceIndex, timepoint);
    const imageData = renderSliceToImageData(slice, volume.min, volume.max, colormap);

    // Set canvas to match slice dimensions (drawing buffer)
    canvas.width = slice.width;
    canvas.height = slice.height;

    ctx.putImageData(imageData, 0, 0);

    // Draw atlas overlay using affine-based coordinate mapping
    if (showAtlas && atlasVolume) {
      const [asx, asy, asz] = atlasVolume.shape;
      const brainAffine = volume.header.affine;
      const atlasAffine = atlasVolume.header.affine;

      // Compute composite: brain voxel -> world -> atlas voxel
      const atlasInv = (atlasAffine && atlasAffine.length >= 3) ? invertAffine4x4(atlasAffine) : null;

      // Build atlas overlay at brain slice resolution
      const atlasImageData = ctx.createImageData(slice.width, slice.height);

      const hue2rgb = (pp: number, qq: number, t: number) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1/6) return pp + (qq - pp) * 6 * t;
        if (t < 1/2) return qq;
        if (t < 2/3) return pp + (qq - pp) * (2/3 - t) * 6;
        return pp;
      };

      for (let py = 0; py < slice.height; py++) {
        for (let px = 0; px < slice.width; px++) {
          // Convert canvas pixel to brain voxel coordinates
          let bx: number, by: number, bz: number;
          switch (axis) {
            case 'axial':   bx = px; by = py; bz = sliceIndex; break;
            case 'coronal': bx = px; by = sliceIndex; bz = sz - 1 - py; break;
            case 'sagittal': bx = sliceIndex; by = px; bz = sz - 1 - py; break;
          }

          // Map brain voxel -> atlas voxel
          let ax: number, ay: number, az: number;
          if (brainAffine && brainAffine.length >= 3 && atlasInv) {
            // Full affine path: brain voxel -> world -> atlas voxel
            const [wx, wy, wz] = applyAffine(brainAffine, bx, by, bz);
            [ax, ay, az] = applyAffine(atlasInv, wx, wy, wz);
          } else {
            // Fallback: proportional mapping
            ax = bx * (asx - 1) / Math.max(1, sx - 1);
            ay = by * (asy - 1) / Math.max(1, sy - 1);
            az = bz * (asz - 1) / Math.max(1, sz - 1);
          }

          // Round and bounds check
          const rax = Math.round(ax);
          const ray = Math.round(ay);
          const raz = Math.round(az);
          if (rax < 0 || rax >= asx || ray < 0 || ray >= asy || raz < 0 || raz >= asz) continue;

          const atlasIdx = raz * asx * asy + ray * asx + rax;
          const regionIdx = Math.round(atlasVolume.data[atlasIdx]);
          if (regionIdx <= 0) continue;

          const pixIdx = (py * slice.width + px) * 4;
          const hue = (regionIdx * 37) % 360;
          const h = hue / 360;
          const s = 0.7, l = 0.5;
          const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
          const p = 2 * l - q;
          atlasImageData.data[pixIdx] = Math.round(hue2rgb(p, q, h + 1/3) * 255);
          atlasImageData.data[pixIdx + 1] = Math.round(hue2rgb(p, q, h) * 255);
          atlasImageData.data[pixIdx + 2] = Math.round(hue2rgb(p, q, h - 1/3) * 255);
          atlasImageData.data[pixIdx + 3] = 80;
        }
      }

      // Composite atlas overlay onto the brain slice
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = slice.width;
      tempCanvas.height = slice.height;
      const tempCtx = tempCanvas.getContext('2d')!;
      tempCtx.putImageData(atlasImageData, 0, 0);
      ctx.globalAlpha = 0.5;
      ctx.drawImage(tempCanvas, 0, 0);
      ctx.globalAlpha = 1;
    }

    // Draw overlay if present
    if (overlay) {
      const overlaySlice = extractSlice(overlay, axis, sliceIndex, timepoint);
      const overlayImageData = renderSliceToImageData(
        overlaySlice,
        overlay.min,
        overlay.max,
        overlayColormap,
        overlayThreshold
      );

      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = overlaySlice.width;
      tempCanvas.height = overlaySlice.height;
      const tempCtx = tempCanvas.getContext('2d')!;
      tempCtx.putImageData(overlayImageData, 0, 0);

      ctx.globalAlpha = overlayOpacity;
      ctx.drawImage(tempCanvas, 0, 0);
      ctx.globalAlpha = 1;
    }

    // Draw crosshair
    if (showCrosshair) {
      const cross = getCrosshairInSlice();
      const chX = cross ? cross.cx : slice.width / 2;
      const chY = cross ? cross.cy : slice.height / 2;

      ctx.strokeStyle = 'rgba(0, 255, 0, 0.6)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);

      ctx.beginPath();
      ctx.moveTo(0, chY);
      ctx.lineTo(slice.width, chY);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(chX, 0);
      ctx.lineTo(chX, slice.height);
      ctx.stroke();

      ctx.setLineDash([]);
    }
  }, [volume, overlay, axis, sliceIndex, timepoint, colormap, overlayColormap, overlayOpacity, overlayThreshold, showCrosshair, getCrosshairInSlice, atlasVolume, showAtlas]);

  useEffect(() => {
    drawSlice();
  }, [drawSlice]);

  // Convert canvas pixel coordinates to 3D voxel coordinates
  const canvasToVoxel = useCallback((canvasX: number, canvasY: number): [number, number, number] => {
    switch (axis) {
      case 'axial':
        return [canvasX, canvasY, sliceIndex];
      case 'coronal':
        return [canvasX, sliceIndex, sz - 1 - canvasY];
      case 'sagittal':
        return [sliceIndex, canvasX, sz - 1 - canvasY];
    }
  }, [axis, sliceIndex, sz]);

  // Get canvas coordinates accounting for object-fit: contain letterboxing
  const getCanvasCoords = useCallback((e: React.MouseEvent<HTMLCanvasElement>): { px: number; py: number } | null => {
    if (!canvasRef.current) return null;
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();

    // Account for object-fit: contain letterboxing
    const canvasAspect = canvas.width / canvas.height;
    const rectAspect = rect.width / rect.height;

    let renderWidth: number, renderHeight: number, offsetX: number, offsetY: number;

    if (canvasAspect > rectAspect) {
      // Width-limited (horizontal letterbox padding top/bottom)
      renderWidth = rect.width;
      renderHeight = rect.width / canvasAspect;
      offsetX = 0;
      offsetY = (rect.height - renderHeight) / 2;
    } else {
      // Height-limited (vertical letterbox padding left/right)
      renderHeight = rect.height;
      renderWidth = rect.height * canvasAspect;
      offsetX = (rect.width - renderWidth) / 2;
      offsetY = 0;
    }

    const relX = (e.clientX - rect.left - offsetX) / renderWidth;
    const relY = (e.clientY - rect.top - offsetY) / renderHeight;

    // Out of bounds (clicked on letterbox area)
    if (relX < 0 || relX > 1 || relY < 0 || relY > 1) return null;

    return {
      px: Math.floor(relX * canvas.width),
      py: Math.floor(relY * canvas.height),
    };
  }, []);

  const handleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const coords = getCanvasCoords(e);
    if (!coords || !onVoxelClick) return;
    const [vx, vy, vz] = canvasToVoxel(coords.px, coords.py);
    onVoxelClick(vx, vy, vz);
  }, [getCanvasCoords, canvasToVoxel, onVoxelClick]);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    setIsDragging(true);
    handleClick(e);
  }, [handleClick]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
  }, []);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const coords = getCanvasCoords(e);
    if (!coords) return;
    setHoveredVoxel(coords);

    if (isDragging && onVoxelClick) {
      const [vx, vy, vz] = canvasToVoxel(coords.px, coords.py);
      onVoxelClick(vx, vy, vz);
    }

    if (showAtlas && atlasVolume && atlasLookup) {
      const [vx, vy, vz] = canvasToVoxel(coords.px, coords.py);
      if (vx >= 0 && vx < sx && vy >= 0 && vy < sy && vz >= 0 && vz < sz) {
        const [asx, asy, asz] = atlasVolume.shape;
        const brainAffine = volume.header.affine;
        const atlasAffine = atlasVolume.header.affine;
        const atlasInv = (atlasAffine && atlasAffine.length >= 3) ? invertAffine4x4(atlasAffine) : null;

        let ax: number, ay: number, az: number;
        if (brainAffine && brainAffine.length >= 3 && atlasInv) {
          const [wx, wy, wz] = applyAffine(brainAffine, vx, vy, vz);
          [ax, ay, az] = applyAffine(atlasInv, wx, wy, wz);
        } else {
          ax = vx * (asx - 1) / Math.max(1, sx - 1);
          ay = vy * (asy - 1) / Math.max(1, sy - 1);
          az = vz * (asz - 1) / Math.max(1, sz - 1);
        }

        const rax = Math.round(ax);
        const ray = Math.round(ay);
        const raz = Math.round(az);
        if (rax >= 0 && rax < asx && ray >= 0 && ray < asy && raz >= 0 && raz < asz) {
          const atlasIdx = raz * asx * asy + ray * asx + rax;
          const regionValue = Math.round(atlasVolume.data[atlasIdx]);
          setHoveredRegion(regionValue > 0 ? atlasLookup(regionValue) : null);
        } else {
          setHoveredRegion(null);
        }
      }
    } else {
      setHoveredRegion(null);
    }
  }, [getCanvasCoords, isDragging, onVoxelClick, canvasToVoxel, showAtlas, atlasVolume, atlasLookup, sx, sy, sz]);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    if (!onVoxelClick || !crosshairPos) return;
    const delta = e.deltaY > 0 ? -1 : 1;
    const newIndex = Math.max(0, Math.min(maxSlice, sliceIndex + delta));
    switch (axis) {
      case 'axial':
        onVoxelClick(crosshairPos.x, crosshairPos.y, newIndex);
        break;
      case 'coronal':
        onVoxelClick(crosshairPos.x, newIndex, crosshairPos.z);
        break;
      case 'sagittal':
        onVoxelClick(newIndex, crosshairPos.y, crosshairPos.z);
        break;
    }
  }, [axis, maxSlice, sliceIndex, onVoxelClick, crosshairPos]);

  const axisLabels: Record<SliceAxis, string> = {
    axial: 'Axial',
    sagittal: 'Sagittal',
    coronal: 'Coronal',
  };

  const getVoxelValue = (): string => {
    if (!hoveredVoxel) return '';
    const slice = extractSlice(volume, axis, sliceIndex, timepoint);
    const idx = hoveredVoxel.py * slice.width + hoveredVoxel.px;
    if (idx >= 0 && idx < slice.data.length) {
      return slice.data[idx].toFixed(2);
    }
    return '';
  };

  const getVoxelCoords = (): string => {
    if (!hoveredVoxel) return '';
    const [vx, vy, vz] = canvasToVoxel(hoveredVoxel.px, hoveredVoxel.py);
    return `(${vx}, ${vy}, ${vz})`;
  };

  const handleSliderChange = useCallback((newIndex: number) => {
    if (!onVoxelClick) return;
    const cp = crosshairPos || { x: Math.floor(sx / 2), y: Math.floor(sy / 2), z: Math.floor(sz / 2) };
    switch (axis) {
      case 'axial':
        onVoxelClick(cp.x, cp.y, newIndex);
        break;
      case 'coronal':
        onVoxelClick(cp.x, newIndex, cp.z);
        break;
      case 'sagittal':
        onVoxelClick(newIndex, cp.y, cp.z);
        break;
    }
  }, [axis, onVoxelClick, crosshairPos, sx, sy, sz]);

  return (
    <div ref={containerRef} className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-viewer-panel text-white text-xs flex-shrink-0">
        <span className="font-medium">{axisLabels[axis]}</span>
        <span className="text-viewer-text-muted">
          {sliceIndex}/{maxSlice}
          {hoveredVoxel && ` | ${getVoxelCoords()} = ${getVoxelValue()}`}
          {hoveredRegion && ` | ${hoveredRegion}`}
        </span>
      </div>

      {/* Canvas — scales up to fill container via object-fit */}
      <div className="flex-1 flex items-center justify-center bg-black overflow-hidden min-h-0">
        <canvas
          ref={canvasRef}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => { setHoveredVoxel(null); setIsDragging(false); setHoveredRegion(null); }}
          onWheel={handleWheel}
          className="w-full h-full cursor-crosshair"
          style={{ imageRendering: 'pixelated', objectFit: 'contain' }}
        />
      </div>

      {/* Slice Slider */}
      <div className="flex items-center gap-2 px-3 py-1.5 bg-surface-2 flex-shrink-0">
        <input
          type="range"
          min={0}
          max={maxSlice}
          value={sliceIndex}
          onChange={(e) => handleSliderChange(parseInt(e.target.value))}
          className="flex-1 h-1.5 bg-line rounded-lg appearance-none cursor-pointer accent-accent"
        />
        <input
          type="number"
          min={0}
          max={maxSlice}
          value={sliceIndex}
          onChange={(e) => handleSliderChange(parseInt(e.target.value))}
          className="w-14 px-1.5 py-0.5 text-xs border border-line rounded text-center"
        />
      </div>
    </div>
  );
}
