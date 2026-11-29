/**
 * The three.js half of the Edu 3D Brain page.
 *
 * One geometry, built once from `GET /brain-mesh`. Switching atlas or selecting
 * a network swaps the `color` buffer attribute — no geometry rebuild, no extra
 * draw calls (SPEC-VIZ §4.3). Picking reads `e.faceIndex`, maps it to a vertex
 * through the index buffer, and reads the atlas label at that vertex: one array
 * lookup, no raycaster maths of our own.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  buildVertexColors,
  cssColor,
  regionAtFace,
  type SurfaceLabels,
  type SurfaceLutEntry,
} from './surfaceColors';
import { resolveConnectome, type EduHub, type EduNetwork } from './eduConnectome';
import { t } from '../../i18n';

export interface MeshGeometryData {
  positions: Float32Array;
  faces: Uint32Array;
  nVertices: number;
}

interface SceneProps {
  mesh: MeshGeometryData;
  surface: SurfaceLabels | null;
  selection: number[];
  opacity: number;
  autoRotate: boolean;
  showConnectome: boolean;
  connectomeNetworks: string[];
  edgeThreshold: number;
  showParcelNodes: boolean;
  onPick: (region: SurfaceLutEntry | null) => void;
  onHoverHub: (hub: (EduHub & { network: EduNetwork }) | null) => void;
}

/** The cortical surface, coloured by whatever atlas is loaded. */
function CorticalSurface({
  mesh,
  surface,
  selection,
  opacity,
  onPick,
}: {
  mesh: MeshGeometryData;
  surface: SurfaceLabels | null;
  selection: number[];
  opacity: number;
  onPick: (region: SurfaceLutEntry | null) => void;
}) {
  const geometry = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
    geom.setIndex(new THREE.BufferAttribute(mesh.faces, 1));
    geom.computeVertexNormals();
    return geom;
  }, [mesh]);

  // Colour is an attribute swap, never a geometry rebuild.
  useEffect(() => {
    const colors = surface
      ? buildVertexColors(surface.labels, surface.lut, { selection })
      : // No atlas loaded yet: a plain, honest grey cortex rather than a
        // made-up parcellation.
        new Float32Array(mesh.nVertices * 3).fill(0.72);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const attr = geometry.getAttribute('color');
    if (attr) attr.needsUpdate = true;
  }, [geometry, surface, selection, mesh.nVertices]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <mesh
      geometry={geometry}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (!surface || e.faceIndex === undefined || e.faceIndex === null) {
          onPick(null);
          return;
        }
        onPick(regionAtFace(surface.labels, mesh.faces, surface.lut, e.faceIndex));
      }}
    >
      <meshStandardMaterial
        vertexColors
        roughness={0.85}
        metalness={0.02}
        side={THREE.DoubleSide}
        flatShading={false}
        transparent={opacity < 1}
        opacity={opacity}
        depthWrite={opacity >= 1}
      />
    </mesh>
  );
}

/** A canonical network hub. */
function HubSphere({
  hub,
  onHover,
}: {
  hub: EduHub & { network: EduNetwork };
  onHover: (h: (EduHub & { network: EduNetwork }) | null) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const r = hovered ? 4.4 : 3.2;
  return (
    <group position={hub.coordinates}>
      <mesh
        onPointerOver={(e) => { e.stopPropagation(); setHovered(true); onHover(hub); }}
        onPointerOut={() => { setHovered(false); onHover(null); }}
      >
        <sphereGeometry args={[r, 20, 20]} />
        <meshStandardMaterial
          color={hub.network.color}
          emissive={hub.network.color}
          emissiveIntensity={hovered ? 0.7 : 0.3}
          roughness={0.3}
        />
      </mesh>
      {hovered && (
        <Html position={[0, r + 5, 0]} center style={{ pointerEvents: 'none' }}>
          <div
            style={{
              background: 'rgba(15,23,42,0.94)',
              borderLeft: `3px solid ${hub.network.color}`,
              borderRadius: 5,
              padding: '5px 9px',
              maxWidth: 230,
              fontFamily: 'system-ui',
            }}
          >
            <div style={{ color: '#fff', fontSize: 11, fontWeight: 700 }}>{hub.name}</div>
            <div style={{ color: '#cbd5e1', fontSize: 11, marginTop: 2 }}>{hub.role}</div>
            <div style={{ color: '#a5b1c2', fontSize: 11, marginTop: 3 }}>
              MNI ({hub.coordinates.join(', ')}) mm · {t('typical location')}
            </div>
          </div>
        </Html>
      )}
    </group>
  );
}

/** A canonical edge, drawn as a slightly arched tube. */
function HubEdge({
  from,
  to,
  strength,
  color,
}: {
  from: [number, number, number];
  to: [number, number, number];
  strength: number;
  color: string;
}) {
  const geometry = useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const mid = a.clone().lerp(b, 0.5);
    mid.z += a.distanceTo(b) * 0.14;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    return new THREE.TubeGeometry(curve, 20, 0.25 + strength * 0.8, 6, false);
  }, [from, to, strength]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial
        color={color}
        transparent
        opacity={0.25 + strength * 0.55}
        roughness={0.4}
        metalness={0.15}
      />
    </mesh>
  );
}

/** A measured parcel centroid (from the atlas volume, not the literature). */
function ParcelNode({ position, color }: { position: [number, number, number]; color: string }) {
  return (
    <mesh position={position}>
      <sphereGeometry args={[2.0, 14, 14]} />
      <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.25} roughness={0.4} />
    </mesh>
  );
}

function Scene({
  mesh,
  surface,
  selection,
  opacity,
  autoRotate,
  showConnectome,
  connectomeNetworks,
  edgeThreshold,
  showParcelNodes,
  onPick,
  onHoverHub,
}: SceneProps) {
  const { hubs, edges } = useMemo(
    () => (showConnectome ? resolveConnectome(connectomeNetworks, edgeThreshold) : { hubs: [], edges: [] }),
    [showConnectome, connectomeNetworks, edgeThreshold],
  );

  const parcelNodes = useMemo(() => {
    if (!showParcelNodes || !surface) return [];
    const keep = selection.length > 0 ? new Set(selection) : null;
    return surface.nodes.filter((n) => (keep ? keep.has(n.index) : true));
  }, [showParcelNodes, surface, selection]);

  return (
    <>
      <ambientLight intensity={0.4} />
      <directionalLight position={[100, 80, 120]} intensity={0.85} />
      <directionalLight position={[-60, -40, -40]} intensity={0.3} />
      <directionalLight position={[0, 100, -100]} intensity={0.22} />
      <hemisphereLight args={['#d4e4f7', '#8b7355', 0.25]} />

      <CorticalSurface
        mesh={mesh}
        surface={surface}
        selection={selection}
        opacity={opacity}
        onPick={onPick}
      />

      {parcelNodes.map((n) => (
        <ParcelNode
          key={n.key}
          position={n.coordinates as [number, number, number]}
          color={cssColor(n.color)}
        />
      ))}

      {edges.map((e, i) => (
        <HubEdge
          key={`${e.network.id}-${i}`}
          from={e.from.coordinates}
          to={e.to.coordinates}
          strength={e.strength}
          color={e.network.color}
        />
      ))}
      {hubs.map((h) => (
        <HubSphere key={`${h.network.id}-${h.id}`} hub={h} onHover={onHoverHub} />
      ))}

      <OrbitControls
        enablePan
        enableZoom
        enableRotate
        autoRotate={autoRotate}
        autoRotateSpeed={0.45}
        minDistance={70}
        maxDistance={480}
        target={[0, 0, 10]}
        enableDamping
        dampingFactor={0.08}
      />
    </>
  );
}

let webglOk: boolean | null = null;
/** Can this window draw 3D at all? (Remote desktops and some VMs cannot.) */
function hasWebGL(): boolean {
  if (webglOk === null) {
    try {
      const c = document.createElement('canvas');
      webglOk = !!(c.getContext('webgl2') || c.getContext('webgl'));
    } catch {
      webglOk = false;
    }
  }
  return webglOk;
}

export function EduBrainScene(props: SceneProps) {
  if (!hasWebGL()) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-viewer-text-muted" style={{ background: 'var(--viewer-bg)' }}>
        <p className="max-w-sm">
          {t('3D drawing (WebGL) is not available in this window — usually a graphics-driver or remote-desktop limit. The region and network lists on the side still work.')}
        </p>
      </div>
    );
  }
  return (
    <Canvas
      camera={{ position: [0, 220, 90], fov: 40, up: [0, 0, 1] }}
      gl={{
        antialias: true,
        alpha: false,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.1,
      }}
      style={{ background: 'var(--viewer-bg)' }}
    >
      <Scene {...props} />
    </Canvas>
  );
}
