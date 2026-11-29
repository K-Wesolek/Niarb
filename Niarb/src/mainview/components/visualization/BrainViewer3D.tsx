import { useRef, useMemo, useState, useCallback, useEffect } from 'react';
import { ENGINE_DOWN_MESSAGE } from '../../services/engine';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, Html } from '@react-three/drei';
import * as THREE from 'three';
import { api } from '../../services/api';
import type { NiftiVolume, BrainRegion } from '../../types';
import { t } from '../../i18n';

interface BrainViewer3DProps {
  volume: NiftiVolume;
  overlay?: NiftiVolume;
  regions?: BrainRegion[];
  significantRegions?: { regionId: number; regionName: string; effectSize: number; direction: string }[];
  colormap?: string;
  threshold?: number;
  opacity?: number;
  showLabels?: boolean;
  onRegionClick?: (region: BrainRegion) => void;
}

interface MeshData {
  vertices: Float32Array;
  faces: Uint32Array;
  vertexRegions: Int32Array;
  regions: Array<{
    id: number;
    name: string;
    description: string;
    hemisphere: string;
    abbreviation?: string;
    coordinates?: number[];
  }>;
}

function BrainMesh({
  meshData,
  onRegionHover,
  onRegionClick,
  significantRegions,
  opacity = 0.85,
}: {
  meshData: MeshData;
  onRegionHover: (region: MeshData['regions'][0] | null, point: THREE.Vector3 | null) => void;
  onRegionClick: (region: MeshData['regions'][0]) => void;
  significantRegions?: BrainViewer3DProps['significantRegions'];
  opacity: number;
}) {
  const meshRef = useRef<THREE.Mesh>(null);

  const geometry = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(meshData.vertices, 3));

    if (meshData.faces.length > 0) {
      geom.setIndex(new THREE.BufferAttribute(meshData.faces, 1));
      geom.computeVertexNormals();
    }

    // Color vertices by region
    const colors = new Float32Array(meshData.vertices.length); // same count as positions
    const regionColorMap = new Map<number, [number, number, number]>();

    // Generate distinct colors for regions
    meshData.regions.forEach((r, i) => {
      const hue = (i * 37 + 15) % 360;
      const color = new THREE.Color();
      color.setHSL(hue / 360, 0.5, 0.65);
      regionColorMap.set(r.id, [color.r, color.g, color.b]);
    });

    // Highlight significant regions
    if (significantRegions) {
      for (const sig of significantRegions) {
        const color = sig.direction === 'increase'
          ? [1, 0.2, 0.1] as [number, number, number]
          : [0.1, 0.3, 1] as [number, number, number];
        regionColorMap.set(sig.regionId, color);
      }
    }

    const vertCount = meshData.vertices.length / 3;
    for (let i = 0; i < vertCount; i++) {
      const regionId = meshData.vertexRegions[i];
      const color = regionColorMap.get(regionId) || [0.78, 0.78, 0.82];
      colors[i * 3] = color[0];
      colors[i * 3 + 1] = color[1];
      colors[i * 3 + 2] = color[2];
    }

    geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return geom;
  }, [meshData, significantRegions]);

  const handlePointerMove = useCallback((e: any) => {
    e.stopPropagation();
    if (!meshRef.current) return;
    const faceIndex = e.faceIndex;
    if (faceIndex === undefined) return;

    // Find which region this face belongs to
    let vertIdx: number;
    if (meshData.faces.length > 0) {
      vertIdx = meshData.faces[faceIndex * 3];
    } else {
      vertIdx = faceIndex;
    }

    const regionId = meshData.vertexRegions[vertIdx];
    if (regionId > 0) {
      const region = meshData.regions.find((r) => r.id === regionId);
      if (region) {
        onRegionHover(region, e.point);
        return;
      }
    }
    onRegionHover(null, null);
  }, [meshData, onRegionHover]);

  const handleClick = useCallback((e: any) => {
    e.stopPropagation();
    const faceIndex = e.faceIndex;
    if (faceIndex === undefined) return;

    let vertIdx: number;
    if (meshData.faces.length > 0) {
      vertIdx = meshData.faces[faceIndex * 3];
    } else {
      vertIdx = faceIndex;
    }

    const regionId = meshData.vertexRegions[vertIdx];
    if (regionId > 0) {
      const region = meshData.regions.find((r) => r.id === regionId);
      if (region) onRegionClick(region);
    }
  }, [meshData, onRegionClick]);

  if (meshData.faces.length > 0) {
    return (
      <mesh
        ref={meshRef}
        geometry={geometry}
        onPointerMove={handlePointerMove}
        onPointerOut={() => onRegionHover(null, null)}
        onClick={handleClick}
      >
        <meshStandardMaterial
          vertexColors
          transparent
          opacity={opacity}
          side={THREE.DoubleSide}
          roughness={0.6}
          metalness={0.1}
        />
      </mesh>
    );
  }

  // Fallback: point cloud when no faces available
  return (
    <points geometry={geometry}>
      <pointsMaterial
        size={1.0}
        vertexColors
        transparent
        opacity={opacity}
        sizeAttenuation
      />
    </points>
  );
}

function Scene({
  meshData,
  significantRegions,
  opacity,
  onRegionClick,
}: {
  meshData: MeshData;
  significantRegions?: BrainViewer3DProps['significantRegions'];
  opacity: number;
  onRegionClick?: (region: BrainRegion) => void;
}) {
  const [hoveredRegion, setHoveredRegion] = useState<MeshData['regions'][0] | null>(null);
  const [hoverPoint, setHoverPoint] = useState<THREE.Vector3 | null>(null);

  const handleRegionHover = useCallback((region: MeshData['regions'][0] | null, point: THREE.Vector3 | null) => {
    setHoveredRegion(region);
    setHoverPoint(point);
  }, []);

  const handleRegionClick = useCallback((region: MeshData['regions'][0]) => {
    if (onRegionClick) {
      onRegionClick({
        id: region.id,
        name: region.name,
        description: region.description,
        hemisphere: (region.hemisphere || 'bilateral') as 'left' | 'right' | 'bilateral',
        abbreviation: region.abbreviation || region.name.substring(0, 5),
        coordinates: (region.coordinates || [0, 0, 0]) as [number, number, number],
      });
    }
  }, [onRegionClick]);

  return (
    <>
      <ambientLight intensity={0.4} />
      <directionalLight position={[150, 150, 100]} intensity={0.9} castShadow />
      <directionalLight position={[-100, -80, -60]} intensity={0.4} />
      <directionalLight position={[0, 200, 0]} intensity={0.3} />
      <hemisphereLight args={['#b1e1ff', '#b97a20', 0.25]} />

      <BrainMesh
        meshData={meshData}
        onRegionHover={handleRegionHover}
        onRegionClick={handleRegionClick}
        significantRegions={significantRegions}
        opacity={opacity}
      />

      {/* Tooltip on hover */}
      {hoveredRegion && hoverPoint && (
        <Html position={[hoverPoint.x, hoverPoint.y + 5, hoverPoint.z]} center>
          <div className="bg-viewer-bg text-white px-3 py-2 rounded-lg text-xs whitespace-nowrap shadow-xl pointer-events-none max-w-xs">
            <div className="font-bold text-sm">{hoveredRegion.name}</div>
            <div className="text-viewer-text mt-1">{hoveredRegion.hemisphere}</div>
            <div className="text-viewer-text-muted mt-1 whitespace-normal">{hoveredRegion.description}</div>
          </div>
        </Html>
      )}

      <OrbitControls
        enablePan
        enableZoom
        enableRotate
        autoRotate={false}
        minDistance={50}
        maxDistance={500}
      />
    </>
  );
}

export function BrainViewer3D(props: BrainViewer3DProps) {
  const [meshData, setMeshData] = useState<MeshData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    api.getBrainMesh('aal')
      .then((data) => {
        if (cancelled) return;
        setMeshData({
          vertices: new Float32Array(data.vertices),
          faces: new Uint32Array(data.faces),
          vertexRegions: new Int32Array(data.vertex_regions),
          regions: data.regions,
        });
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to load brain mesh:', err);
        setError(t('Could not load the 3D brain model.'));
        setLoading(false);
      });

    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return (
      <div className="relative w-full h-full bg-viewer-bg rounded-lg overflow-hidden flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-4 border-viewer-line border-t-accent mx-auto mb-4" />
          <p className="text-viewer-text-muted text-sm">{t('Loading 3D brain model...')}</p>
          <p className="text-viewer-text-dim text-xs mt-1">{t('Generating surface mesh from MNI152 template')}</p>
        </div>
      </div>
    );
  }

  if (error || !meshData) {
    return (
      <div className="relative w-full h-full bg-viewer-bg rounded-lg overflow-hidden flex items-center justify-center">
        <div className="text-center px-8">
          <p className="text-signal-neg text-sm">{error || t('Failed to load brain model')}</p>
          <p className="text-viewer-text-dim text-xs mt-2">
            {t(ENGINE_DOWN_MESSAGE)}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-viewer-bg rounded-lg overflow-hidden">
      <Canvas
        camera={{ position: [0, 0, 200], fov: 50 }}
        gl={{ antialias: true, alpha: true }}
      >
        <Scene
          meshData={meshData}
          significantRegions={props.significantRegions}
          opacity={props.opacity || 0.85}
          onRegionClick={props.onRegionClick}
        />
      </Canvas>

      {/* Legend */}
      <div className="absolute top-4 right-4 bg-viewer-overlay-strong text-xs text-viewer-text px-3 py-2 rounded-lg max-h-48 overflow-y-auto">
        <div className="font-medium text-white mb-1">{t('Brain Regions')}</div>
        <div className="text-viewer-text-dim">{t('Click a region for details')}</div>
        <div className="text-viewer-text-dim mt-1">{t('regions loaded: {n}', { n: meshData.regions.length })}</div>
      </div>

      {/* Controls help */}
      <div className="absolute bottom-4 left-4 text-xs text-viewer-text-muted bg-viewer-overlay px-3 py-2 rounded-lg">
        <div>{t('Left click + drag: Rotate')}</div>
        <div>{t('Scroll: Zoom')}</div>
        <div>{t('Right click + drag: Pan')}</div>
        <div>{t('Click region: Show details')}</div>
      </div>
    </div>
  );
}
