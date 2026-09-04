import { useRef, useMemo, useState, useCallback, useEffect } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, Html } from '@react-three/drei';
import * as THREE from 'three';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import type { BrainRegion } from '../../types';

// ===== Types =====

interface BrainMeshData {
  positions: Float32Array;
  normals: Float32Array;
  faces: Uint32Array;
  nVertices: number;
  vertexColors?: Float32Array;
}

interface ROINode {
  id: number;
  name: string;
  abbreviation: string;
  coordinates: [number, number, number];
  hemisphere: string;
  description: string;
  color: string;
  lobeColor: string;
  value?: number; // BOLD or connectivity strength
}

interface ConnectivityEdge {
  from: number; // ROI index
  to: number;
  weight: number; // 0-1
}

interface BrainSurfaceViewerProps {
  onRegionClick?: (region: BrainRegion) => void;
  showLabels?: boolean;
  connectivityData?: { edges: ConnectivityEdge[] } | null;
  boldValues?: Float32Array | null;
  /** Per-ROI BOLD activation map: ROI_NODES index -> normalized 0-1 value */
  boldMap?: Record<number, number>;
}

// ===== Module-level cache =====
let cachedMeshData: BrainMeshData | null = null;

// ===== ROI Nodes — AAL atlas regions with lobe-based colors =====
// Single source of truth: IDs and coordinates match backend AAL_REGIONS in atlas/manager.py

const LOBE_COLORS: Record<string, string> = {
  frontal: '#ef4444',
  temporal: '#3b82f6',
  parietal: '#22c55e',
  occipital: '#a855f7',
  limbic: '#ec4899',
  subcortical: '#eab308',
  cerebellum: '#06b6d4',
};

// Lobe groupings for color assignment
const REGION_LOBES: Record<number, string> = {
  // Frontal (AAL IDs 1-16)
  1: 'frontal', 2: 'frontal', 3: 'frontal', 4: 'frontal',
  5: 'frontal', 6: 'frontal', 7: 'frontal', 8: 'frontal',
  9: 'frontal', 10: 'frontal', 15: 'frontal', 16: 'frontal',
  // Temporal (AAL IDs 55-56, 81-88)
  55: 'temporal', 56: 'temporal',
  81: 'temporal', 82: 'temporal', 85: 'temporal', 86: 'temporal',
  87: 'temporal', 88: 'temporal',
  // Parietal (AAL IDs 27-30)
  27: 'parietal', 28: 'parietal', 29: 'parietal', 30: 'parietal',
  // Occipital (AAL IDs 43-46, 49-50)
  43: 'occipital', 44: 'occipital', 45: 'occipital', 46: 'occipital',
  49: 'occipital', 50: 'occipital',
  // Limbic (AAL IDs 37-38, 41-42, 63-64, 91-96)
  37: 'limbic', 38: 'limbic', 41: 'limbic', 42: 'limbic',
  63: 'limbic', 64: 'limbic',
  91: 'limbic', 92: 'limbic', 93: 'limbic', 94: 'limbic',
  95: 'limbic', 96: 'limbic',
  // Subcortical (AAL IDs 71-74, 77-80)
  71: 'subcortical', 72: 'subcortical', 73: 'subcortical', 74: 'subcortical',
  77: 'subcortical', 78: 'subcortical', 79: 'subcortical', 80: 'subcortical',
  // Cerebellum (AAL IDs 99-100)
  99: 'cerebellum', 100: 'cerebellum',
};

// Canonical ROI nodes using AAL IDs as keys. The `id` field matches the
// AAL atlas NIfTI label value — this is critical for correct BOLD mapping
// and atlas overlay correlation.
const ROI_NODES: ROINode[] = [
  // === Frontal ===
  { id: 1,  name: 'Precentral Gyrus',         abbreviation: 'PreCG-L', coordinates: [-38, -6, 50],  hemisphere: 'left',  description: 'Primary motor cortex — controls voluntary movements',  color: '#ef4444', lobeColor: LOBE_COLORS.frontal },
  { id: 2,  name: 'Precentral Gyrus',         abbreviation: 'PreCG-R', coordinates: [38, -6, 50],   hemisphere: 'right', description: 'Primary motor cortex — controls voluntary movements',  color: '#ef4444', lobeColor: LOBE_COLORS.frontal },
  { id: 3,  name: 'Superior Frontal Gyrus',   abbreviation: 'SFG-L',   coordinates: [-18, 35, 42],  hemisphere: 'left',  description: 'Working memory and higher cognition',               color: '#f97316', lobeColor: LOBE_COLORS.frontal },
  { id: 4,  name: 'Superior Frontal Gyrus',   abbreviation: 'SFG-R',   coordinates: [18, 35, 42],   hemisphere: 'right', description: 'Working memory and higher cognition',               color: '#f97316', lobeColor: LOBE_COLORS.frontal },
  { id: 5,  name: 'Medial Prefrontal Cortex', abbreviation: 'mPFC-L',  coordinates: [-2, 52, 8],    hemisphere: 'left',  description: 'Self-referential thinking, DMN core hub',           color: '#f97316', lobeColor: LOBE_COLORS.frontal },
  { id: 7,  name: 'Middle Frontal Gyrus',     abbreviation: 'MFG-L',   coordinates: [-33, 33, 35],  hemisphere: 'left',  description: 'Attention and executive function',                  color: '#fb923c', lobeColor: LOBE_COLORS.frontal },
  { id: 9,  name: 'Inferior Frontal Gyrus',   abbreviation: 'IFG-L',   coordinates: [-48, 12, 19],  hemisphere: 'left',  description: "Broca's area — speech production",                  color: '#fbbf24', lobeColor: LOBE_COLORS.frontal },
  { id: 15, name: 'Supplementary Motor Area', abbreviation: 'SMA-L',   coordinates: [-5, 5, 61],    hemisphere: 'left',  description: 'Motor planning and coordination',                   color: '#dc2626', lobeColor: LOBE_COLORS.frontal },
  // === Temporal ===
  { id: 81, name: 'Superior Temporal Gyrus',  abbreviation: 'STG-L',   coordinates: [-53, -21, 7],  hemisphere: 'left',  description: "Wernicke's area — language comprehension",          color: '#3b82f6', lobeColor: LOBE_COLORS.temporal },
  { id: 82, name: 'Superior Temporal Gyrus',  abbreviation: 'STG-R',   coordinates: [53, -21, 7],   hemisphere: 'right', description: 'Auditory processing',                               color: '#3b82f6', lobeColor: LOBE_COLORS.temporal },
  { id: 85, name: 'Middle Temporal Gyrus',    abbreviation: 'MTG-L',   coordinates: [-55, -33, -2], hemisphere: 'left',  description: 'Semantic memory and language',                      color: '#60a5fa', lobeColor: LOBE_COLORS.temporal },
  { id: 86, name: 'Middle Temporal Gyrus',    abbreviation: 'MTG-R',   coordinates: [55, -33, -2],  hemisphere: 'right', description: 'Semantic memory and language',                      color: '#60a5fa', lobeColor: LOBE_COLORS.temporal },
  { id: 55, name: 'Fusiform Gyrus',           abbreviation: 'FFG-L',   coordinates: [-31, -40, -20],hemisphere: 'left',  description: 'Face recognition and visual word form',             color: '#93c5fd', lobeColor: LOBE_COLORS.temporal },
  { id: 87, name: 'Temporal Pole',            abbreviation: 'TP-L',    coordinates: [-38, 15, -28], hemisphere: 'left',  description: 'Social cognition and semantic processing',          color: '#2563eb', lobeColor: LOBE_COLORS.temporal },
  // === Parietal ===
  { id: 27, name: 'Superior Parietal Gyrus',  abbreviation: 'SPG-L',   coordinates: [-24, -60, 59], hemisphere: 'left',  description: 'Spatial awareness and attention',                   color: '#22c55e', lobeColor: LOBE_COLORS.parietal },
  { id: 28, name: 'Superior Parietal Gyrus',  abbreviation: 'SPG-R',   coordinates: [24, -60, 59],  hemisphere: 'right', description: 'Spatial awareness and attention',                   color: '#22c55e', lobeColor: LOBE_COLORS.parietal },
  { id: 29, name: 'Inferior Parietal Lobule', abbreviation: 'IPL-L',   coordinates: [-43, -46, 47], hemisphere: 'left',  description: 'Language, math, and DMN node',                     color: '#4ade80', lobeColor: LOBE_COLORS.parietal },
  { id: 30, name: 'Inferior Parietal Lobule', abbreviation: 'IPL-R',   coordinates: [43, -46, 47],  hemisphere: 'right', description: 'Language, math, and DMN node',                     color: '#86efac', lobeColor: LOBE_COLORS.parietal },
  // === Occipital ===
  { id: 43, name: 'Calcarine Sulcus',         abbreviation: 'V1-L',    coordinates: [-7, -79, 6],   hemisphere: 'left',  description: 'Primary visual cortex',                            color: '#a855f7', lobeColor: LOBE_COLORS.occipital },
  { id: 44, name: 'Calcarine Sulcus',         abbreviation: 'V1-R',    coordinates: [7, -79, 6],    hemisphere: 'right', description: 'Primary visual cortex',                            color: '#a855f7', lobeColor: LOBE_COLORS.occipital },
  { id: 45, name: 'Cuneus',                   abbreviation: 'CUN-L',   coordinates: [-6, -80, 27],  hemisphere: 'left',  description: 'Visual processing, spatial frequency',              color: '#c084fc', lobeColor: LOBE_COLORS.occipital },
  { id: 49, name: 'Lingual Gyrus',            abbreviation: 'LING-L',  coordinates: [-14, -68, -4], hemisphere: 'left',  description: 'Visual word processing, color perception',          color: '#d8b4fe', lobeColor: LOBE_COLORS.occipital },
  // === Limbic ===
  { id: 37, name: 'Hippocampus',              abbreviation: 'HIP-L',   coordinates: [-25, -21, -10],hemisphere: 'left',  description: 'Memory formation and spatial navigation',           color: '#ec4899', lobeColor: LOBE_COLORS.limbic },
  { id: 38, name: 'Hippocampus',              abbreviation: 'HIP-R',   coordinates: [25, -21, -10], hemisphere: 'right', description: 'Memory formation and spatial navigation',           color: '#ec4899', lobeColor: LOBE_COLORS.limbic },
  { id: 41, name: 'Amygdala',                 abbreviation: 'AMG-L',   coordinates: [-24, -1, -17], hemisphere: 'left',  description: 'Emotion processing and fear conditioning',          color: '#f472b6', lobeColor: LOBE_COLORS.limbic },
  { id: 42, name: 'Amygdala',                 abbreviation: 'AMG-R',   coordinates: [24, -1, -17],  hemisphere: 'right', description: 'Emotion processing and fear conditioning',          color: '#f472b6', lobeColor: LOBE_COLORS.limbic },
  { id: 91, name: 'Anterior Cingulate',       abbreviation: 'ACC-L',   coordinates: [-4, 35, 14],   hemisphere: 'left',  description: 'Error monitoring, conflict, salience network hub',  color: '#db2777', lobeColor: LOBE_COLORS.limbic },
  { id: 93, name: 'Posterior Cingulate',      abbreviation: 'PCC-L',   coordinates: [-5, -42, 25],  hemisphere: 'left',  description: 'Default mode network — major hub',                  color: '#be185d', lobeColor: LOBE_COLORS.limbic },
  { id: 95, name: 'Precuneus',                abbreviation: 'PCUN-L',  coordinates: [-6, -56, 44],  hemisphere: 'left',  description: 'Self-awareness, DMN core, consciousness',           color: '#9d174d', lobeColor: LOBE_COLORS.limbic },
  { id: 63, name: 'Insula',                   abbreviation: 'INS-L',   coordinates: [-35, 7, 3],    hemisphere: 'left',  description: 'Interoception, empathy, salience network',          color: '#e879a0', lobeColor: LOBE_COLORS.limbic },
  // === Subcortical ===
  { id: 77, name: 'Thalamus',                 abbreviation: 'THA-L',   coordinates: [-11, -18, 7],  hemisphere: 'left',  description: 'Sensory relay center, consciousness',              color: '#eab308', lobeColor: LOBE_COLORS.subcortical },
  { id: 78, name: 'Thalamus',                 abbreviation: 'THA-R',   coordinates: [11, -18, 7],   hemisphere: 'right', description: 'Sensory relay center, consciousness',              color: '#eab308', lobeColor: LOBE_COLORS.subcortical },
  { id: 71, name: 'Caudate Nucleus',          abbreviation: 'CAU-L',   coordinates: [-11, 11, 9],   hemisphere: 'left',  description: 'Reward learning and motor control',                color: '#facc15', lobeColor: LOBE_COLORS.subcortical },
  { id: 72, name: 'Caudate Nucleus',          abbreviation: 'CAU-R',   coordinates: [11, 11, 9],    hemisphere: 'right', description: 'Reward learning and motor control',                color: '#facc15', lobeColor: LOBE_COLORS.subcortical },
  { id: 73, name: 'Putamen',                  abbreviation: 'PUT-L',   coordinates: [-24, 4, 2],    hemisphere: 'left',  description: 'Motor planning, procedural learning',              color: '#fde047', lobeColor: LOBE_COLORS.subcortical },
  { id: 74, name: 'Putamen',                  abbreviation: 'PUT-R',   coordinates: [24, 4, 2],     hemisphere: 'right', description: 'Motor planning, procedural learning',              color: '#fde047', lobeColor: LOBE_COLORS.subcortical },
  // === Cerebellum ===
  { id: 99, name: 'Cerebellum',               abbreviation: 'CBL-L',   coordinates: [-25, -65, -34],hemisphere: 'left',  description: 'Motor coordination and cognition',                  color: '#06b6d4', lobeColor: LOBE_COLORS.cerebellum },
  { id: 100,name: 'Cerebellum',               abbreviation: 'CBL-R',   coordinates: [25, -65, -34], hemisphere: 'right', description: 'Motor coordination and cognition',                  color: '#06b6d4', lobeColor: LOBE_COLORS.cerebellum },
];

// Build a lookup map: AAL ID -> ROI node index for connectivity edge mapping
const ROI_INDEX_MAP: Record<number, number> = {};
ROI_NODES.forEach((node, idx) => {
  ROI_INDEX_MAP[node.id] = idx;
});

// ===== Connectivity edges — scientifically accurate resting-state networks =====
// Uses AAL IDs (not array indices) so they stay correct even if ROI_NODES order changes.
// The from/to values are AAL region IDs matching manager.py AAL_REGIONS.

const DEFAULT_CONNECTIVITY_RAW = [
  // === Default Mode Network (DMN) — the most prominent resting-state network ===
  { from: 93, to: 5, weight: 0.92 },   // PCC-L -> mPFC-L (the DMN "backbone")
  { from: 95, to: 5, weight: 0.88 },   // PCUN-L -> mPFC-L
  { from: 93, to: 95, weight: 0.90 },  // PCC <-> PCUN (adjacent DMN hubs)
  // PCC/PCUN <-> lateral parietal (IPL)
  { from: 93, to: 29, weight: 0.82 },  // PCC -> IPL L
  { from: 93, to: 30, weight: 0.80 },  // PCC -> IPL R
  { from: 95, to: 29, weight: 0.78 },  // PCUN -> IPL L
  // PCC <-> Hippocampus (memory subsystem)
  { from: 93, to: 37, weight: 0.76 },  // PCC -> HIP L
  { from: 93, to: 38, weight: 0.74 },  // PCC -> HIP R
  // mPFC <-> temporal
  { from: 5, to: 37, weight: 0.65 },   // mPFC -> HIP L
  { from: 5, to: 87, weight: 0.60 },   // mPFC -> Temporal Pole L
  // Lateral parietal <-> temporal (DMN lateral)
  { from: 29, to: 85, weight: 0.58 },  // IPL L -> MTG L
  { from: 30, to: 86, weight: 0.55 },  // IPL R -> MTG R

  // === Motor Network ===
  { from: 1, to: 2, weight: 0.90 },    // PreCG L <-> PreCG R (bilateral motor)
  { from: 1, to: 15, weight: 0.72 },   // PreCG L -> SMA L
  { from: 2, to: 15, weight: 0.70 },   // PreCG R -> SMA L
  { from: 1, to: 77, weight: 0.55 },   // PreCG L -> THA L
  { from: 2, to: 78, weight: 0.55 },   // PreCG R -> THA R
  { from: 15, to: 99, weight: 0.50 },  // SMA L -> CBL L

  // === Language Network ===
  { from: 9, to: 81, weight: 0.82 },   // IFG L (Broca) -> STG L (Wernicke) (arcuate fasciculus)
  { from: 81, to: 85, weight: 0.70 },  // STG L -> MTG L
  { from: 9, to: 29, weight: 0.55 },   // IFG L -> IPL L (semantic)
  { from: 85, to: 87, weight: 0.52 },  // MTG L -> Temporal Pole L

  // === Visual Network ===
  { from: 43, to: 44, weight: 0.88 },  // V1 L <-> V1 R
  { from: 43, to: 45, weight: 0.75 },  // V1 L -> Cuneus L
  { from: 44, to: 49, weight: 0.72 },  // V1 R -> Lingual L
  { from: 45, to: 49, weight: 0.65 },  // Cuneus L -> Lingual L

  // === Salience Network (ACC + Insula) ===
  { from: 91, to: 63, weight: 0.78 },  // ACC L <-> Insula L
  { from: 91, to: 77, weight: 0.58 },  // ACC L -> THA L (arousal)

  // === Limbic connections ===
  { from: 37, to: 41, weight: 0.75 },  // HIP L -> AMG L
  { from: 38, to: 42, weight: 0.73 },  // HIP R -> AMG R
  { from: 41, to: 42, weight: 0.62 },  // AMG L <-> AMG R
  { from: 37, to: 38, weight: 0.68 },  // HIP L <-> HIP R

  // === Subcortical ===
  { from: 77, to: 78, weight: 0.85 },  // THA L <-> THA R
  { from: 71, to: 72, weight: 0.78 },  // CAU L <-> CAU R
  { from: 73, to: 74, weight: 0.80 },  // PUT L <-> PUT R
  { from: 77, to: 71, weight: 0.52 },  // THA L -> CAU L (basal ganglia loop)
  { from: 71, to: 73, weight: 0.60 },  // CAU L -> PUT L (striatal)

  // === Cerebellar connections ===
  { from: 99, to: 100, weight: 0.82 }, // CBL L <-> CBL R
  { from: 99, to: 77, weight: 0.48 },  // CBL L -> THA L (cerebello-thalamic)
];

// Convert AAL IDs to ROI array indices using ROI_INDEX_MAP
const DEFAULT_CONNECTIVITY: ConnectivityEdge[] = DEFAULT_CONNECTIVITY_RAW.map(e => ({
  from: ROI_INDEX_MAP[e.from] ?? -1,
  to: ROI_INDEX_MAP[e.to] ?? -1,
  weight: e.weight,
})).filter(e => e.from >= 0 && e.to >= 0);

// ===== MNI OBJ Parser =====

function parseMNIOBJ(text: string): BrainMeshData {
  const tokens = text.trim().split(/\s+/);
  let i = 0;

  if (tokens[i] === 'P') i++;
  i += 5; // material properties
  const nVertices = parseInt(tokens[i++]);

  const positions = new Float32Array(nVertices * 3);
  for (let v = 0; v < nVertices * 3; v++) {
    positions[v] = parseFloat(tokens[i++]);
  }

  const normals = new Float32Array(nVertices * 3);
  for (let v = 0; v < nVertices * 3; v++) {
    normals[v] = parseFloat(tokens[i++]);
  }

  const nPolygons = parseInt(tokens[i++]);
  const colorFlag = parseInt(tokens[i++]);
  if (colorFlag === 0) {
    i += 4;
  } else if (colorFlag === 1) {
    i += nVertices * 4;
  } else if (colorFlag === 2) {
    i += nPolygons * 4;
  }

  const endIndices = new Uint32Array(nPolygons);
  for (let p = 0; p < nPolygons; p++) {
    endIndices[p] = parseInt(tokens[i++]);
  }

  const totalIndices = nPolygons > 0 ? endIndices[nPolygons - 1] : 0;
  const rawIndices = new Uint32Array(totalIndices);
  for (let idx = 0; idx < totalIndices; idx++) {
    rawIndices[idx] = parseInt(tokens[i++]);
  }

  const faces: number[] = [];
  for (let p = 0; p < nPolygons; p++) {
    const start = p === 0 ? 0 : endIndices[p - 1];
    const end = endIndices[p];
    const size = end - start;
    if (size === 3) {
      faces.push(rawIndices[start], rawIndices[start + 1], rawIndices[start + 2]);
    } else if (size >= 4) {
      for (let t = 1; t < size - 1; t++) {
        faces.push(rawIndices[start], rawIndices[start + t], rawIndices[start + t + 1]);
      }
    }
  }

  return { positions, normals, faces: new Uint32Array(faces), nVertices };
}

// ===== Coloring =====

function applyBrainColors(nVertices: number, positions: Float32Array): Float32Array {
  const colors = new Float32Array(nVertices * 3);

  // Compute vertex distance from center to simulate sulcal depth
  let maxR = 0;
  for (let i = 0; i < nVertices; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const r = Math.sqrt(x * x + y * y + z * z);
    if (r > maxR) maxR = r;
  }
  const invMaxR = maxR > 0 ? 1 / maxR : 1;

  for (let i = 0; i < nVertices; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const r = Math.sqrt(x * x + y * y + z * z) * invMaxR;

    // Multi-frequency noise for realistic gyri/sulci texture
    const n1 = Math.sin(x * 0.08) * Math.cos(y * 0.06) * Math.sin(z * 0.07);
    const n2 = Math.sin(x * 0.15 + 1.3) * Math.cos(y * 0.12 - 0.7) * Math.sin(z * 0.14 + 2.1);
    const n3 = Math.sin(x * 0.25) * Math.cos(z * 0.22);
    const noise = n1 * 0.04 + n2 * 0.025 + n3 * 0.015;

    // Depth: vertices closer to center = sulci (darker), further = gyri (lighter)
    const depth = Math.max(0, Math.min(1, (r - 0.7) * 3.3));

    // Realistic brain tissue: pinkish-tan with depth variation
    const base_r = 0.78 + depth * 0.12;
    const base_g = 0.65 + depth * 0.10;
    const base_b = 0.60 + depth * 0.08;

    colors[i * 3]     = Math.max(0, Math.min(1, base_r + noise));
    colors[i * 3 + 1] = Math.max(0, Math.min(1, base_g + noise * 0.8));
    colors[i * 3 + 2] = Math.max(0, Math.min(1, base_b + noise * 0.6));
  }
  return colors;
}

function applyThicknessColoring(nVertices: number, values: Float32Array): Float32Array {
  const colors = new Float32Array(nVertices * 3);
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    if (values[i] < min) min = values[i];
    if (values[i] > max) max = values[i];
  }
  const range = max - min || 1;
  for (let i = 0; i < Math.min(nVertices, values.length); i++) {
    const t = (values[i] - min) / range;
    let r: number, g: number, b: number;
    if (t < 0.25) { const s = t / 0.25; r = 0.4 + s * 0.3; g = 0.15 + s * 0.15; b = 0.15; }
    else if (t < 0.5) { const s = (t - 0.25) / 0.25; r = 0.7 + s * 0.2; g = 0.3 + s * 0.35; b = 0.15 + s * 0.05; }
    else if (t < 0.75) { const s = (t - 0.5) / 0.25; r = 0.9 + s * 0.1; g = 0.65 + s * 0.2; b = 0.2 + s * 0.15; }
    else { const s = (t - 0.75) / 0.25; r = 1.0; g = 0.85 + s * 0.15; b = 0.35 + s * 0.55; }
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  return colors;
}

// ===== Three.js Components =====

function BrainMesh({ meshData, opacity }: { meshData: BrainMeshData; opacity: number }) {
  const geometry = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(meshData.positions, 3));
    if (meshData.normals.length > 0) {
      geom.setAttribute('normal', new THREE.Float32BufferAttribute(meshData.normals, 3));
    }
    if (meshData.faces.length > 0) {
      geom.setIndex(new THREE.BufferAttribute(meshData.faces, 1));
    }
    if (!meshData.normals.length) geom.computeVertexNormals();
    const colors = meshData.vertexColors || applyBrainColors(meshData.nVertices, meshData.positions);
    geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return geom;
  }, [meshData]);

  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial
        vertexColors
        roughness={0.7}
        metalness={0.02}
        side={THREE.DoubleSide}
        transparent={opacity < 1}
        opacity={opacity}
        depthWrite={opacity >= 1}
        flatShading={false}
      />
    </mesh>
  );
}

// ROI sphere node
function ROISphere({
  node,
  isSelected,
  showLabel,
  boldValue,
  onClick,
}: {
  node: ROINode;
  isSelected: boolean;
  showLabel: boolean;
  boldValue?: number; // 0-1 normalized BOLD activation
  onClick: () => void;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const [hovered, setHovered] = useState(false);

  // Scale sphere by BOLD activation if present
  const boldScale = boldValue !== undefined ? 0.7 + boldValue * 1.3 : 1.0;
  const baseSize = (isSelected ? 3.0 : 2.0) * boldScale;
  const size = hovered ? baseSize * 1.3 : baseSize;

  // BOLD activation color: interpolate from cool blue (low) to hot red (high)
  const displayColor = useMemo(() => {
    if (boldValue === undefined) return node.lobeColor;
    const c = new THREE.Color();
    // Blue (0) -> Yellow (0.5) -> Red (1.0)
    c.setHSL(0.6 - boldValue * 0.6, 0.9, 0.4 + boldValue * 0.2);
    return '#' + c.getHexString();
  }, [boldValue, node.lobeColor]);

  // Gentle pulse animation for selected nodes
  useFrame(() => {
    if (meshRef.current && isSelected) {
      const s = 1 + Math.sin(Date.now() * 0.003) * 0.1;
      meshRef.current.scale.setScalar(s);
    }
  });

  return (
    <group position={node.coordinates}>
      <mesh
        ref={meshRef}
        onClick={(e) => { e.stopPropagation(); onClick(); }}
        onPointerOver={() => setHovered(true)}
        onPointerOut={() => setHovered(false)}
      >
        <sphereGeometry args={[size, 16, 16]} />
        <meshStandardMaterial
          color={displayColor}
          emissive={displayColor}
          emissiveIntensity={isSelected ? 0.5 : boldValue !== undefined ? 0.2 + boldValue * 0.4 : hovered ? 0.3 : 0.15}
          roughness={0.3}
          metalness={0.1}
        />
      </mesh>

      {/* Label */}
      {(showLabel || hovered) && (
        <Html position={[0, size + 4, 0]} center style={{ pointerEvents: hovered ? 'auto' : 'none' }}>
          <div
            style={{
              background: 'rgba(0,0,0,0.85)',
              borderLeft: `3px solid ${displayColor}`,
              borderRadius: '5px',
              padding: hovered ? '6px 10px' : '2px 6px',
              whiteSpace: 'nowrap',
              userSelect: 'none',
              transition: 'all 0.15s',
            }}
          >
            <div style={{ color: '#fff', fontSize: '10px', fontWeight: 700, fontFamily: 'system-ui' }}>
              {node.abbreviation}
              {boldValue !== undefined && (
                <span style={{ color: '#fbbf24', marginLeft: 4, fontWeight: 400 }}>
                  {(boldValue * 100).toFixed(0)}%
                </span>
              )}
            </div>
            {hovered && (
              <>
                <div style={{ color: '#d1d5db', fontSize: '9px', fontFamily: 'system-ui', marginTop: 2 }}>
                  {node.name} ({node.hemisphere})
                </div>
                <div style={{ color: '#9ca3af', fontSize: '8px', fontFamily: 'system-ui', marginTop: 1 }}>
                  {node.description}
                </div>
                {boldValue !== undefined && (
                  <div style={{ color: '#fbbf24', fontSize: '8px', fontFamily: 'system-ui', marginTop: 2 }}>
                    BOLD activation: {(boldValue * 100).toFixed(1)}%
                  </div>
                )}
              </>
            )}
          </div>
        </Html>
      )}
    </group>
  );
}

// Connectivity edge (tube between two ROI nodes)
function ConnectivityEdgeComponent({
  from,
  to,
  weight,
}: {
  from: [number, number, number];
  to: [number, number, number];
  weight: number;
}) {
  const geometry = useMemo(() => {
    const start = new THREE.Vector3(...from);
    const end = new THREE.Vector3(...to);
    const mid = start.clone().lerp(end, 0.5);
    // Slight curve upward for visual clarity
    const dist = start.distanceTo(end);
    mid.z += dist * 0.15;

    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    return new THREE.TubeGeometry(curve, 16, 0.3 + weight * 0.8, 6, false);
  }, [from, to, weight]);

  // Color from blue (weak) to red (strong)
  const color = useMemo(() => {
    const c = new THREE.Color();
    c.setHSL(0.6 - weight * 0.6, 0.8, 0.5 + weight * 0.2);
    return c;
  }, [weight]);

  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial
        color={color}
        transparent
        opacity={0.3 + weight * 0.5}
        roughness={0.4}
        metalness={0.2}
      />
    </mesh>
  );
}

// ===== Scene =====

function Scene({
  meshData,
  showLabels,
  showBrain,
  showROIs,
  showConnectivity,
  brainOpacity,
  selectedROI,
  connectivity,
  boldActivation,
  onRegionClick,
  onROISelect,
}: {
  meshData: BrainMeshData;
  showLabels: boolean;
  showBrain: boolean;
  showROIs: boolean;
  showConnectivity: boolean;
  brainOpacity: number;
  selectedROI: number | null;
  connectivity: ConnectivityEdge[];
  boldActivation?: Record<number, number>; // ROI index -> normalized 0-1 value
  onRegionClick?: (region: BrainRegion) => void;
  onROISelect: (idx: number | null) => void;
}) {
  return (
    <>
      {/* Multi-light setup inspired by BrainNet Viewer and MRIcroGL */}
      <ambientLight intensity={0.35} />
      {/* Key light — main illumination from upper-right-front */}
      <directionalLight position={[100, 80, 120]} intensity={0.9} castShadow />
      {/* Fill light — softer, from opposite side */}
      <directionalLight position={[-60, -40, -40]} intensity={0.35} />
      {/* Rim/back light — highlights edges for depth perception */}
      <directionalLight position={[0, 100, -100]} intensity={0.25} />
      {/* Top light — mimics typical lab lighting */}
      <directionalLight position={[0, 150, 0]} intensity={0.15} />
      {/* Hemisphere light — sky/ground color bounce */}
      <hemisphereLight args={['#d4e4f7', '#8b7355', 0.25]} />

      {/* Brain surface mesh */}
      {showBrain && <BrainMesh meshData={meshData} opacity={brainOpacity} />}

      {/* ROI spheres */}
      {showROIs && ROI_NODES.map((node, idx) => (
        <ROISphere
          key={node.id}
          node={node}
          isSelected={selectedROI === idx}
          showLabel={showLabels}
          boldValue={boldActivation?.[idx]}
          onClick={() => {
            onROISelect(selectedROI === idx ? null : idx);
            onRegionClick?.({
              id: node.id,
              name: node.name,
              abbreviation: node.abbreviation,
              coordinates: node.coordinates,
              hemisphere: node.hemisphere as 'left' | 'right' | 'bilateral',
              description: node.description,
            });
          }}
        />
      ))}

      {/* Connectivity edges */}
      {showConnectivity && connectivity.map((edge, idx) => {
        const fromNode = ROI_NODES[edge.from];
        const toNode = ROI_NODES[edge.to];
        if (!fromNode || !toNode) return null;
        return (
          <ConnectivityEdgeComponent
            key={idx}
            from={fromNode.coordinates}
            to={toNode.coordinates}
            weight={edge.weight}
          />
        );
      })}

      <OrbitControls
        enablePan
        enableZoom
        enableRotate
        autoRotate
        autoRotateSpeed={0.4}
        minDistance={60}
        maxDistance={500}
        target={[0, 0, 10]}
        dampingFactor={0.08}
        enableDamping
        zoomSpeed={1.2}
        rotateSpeed={0.8}
      />
    </>
  );
}

// ===== Data Fetching =====

const MNIOBJ_URL = 'https://raw.githubusercontent.com/tsherif/brainbrowser-playground/master/models/brain-surface.obj';
const THICKNESS_URL = 'https://raw.githubusercontent.com/tsherif/brainbrowser-playground/master/models/cortical-thickness.txt';

// ===== Main Component =====

export function BrainSurfaceViewer({ onRegionClick, showLabels = true, boldValues, boldMap }: BrainSurfaceViewerProps) {
  const [meshData, setMeshData] = useState<BrainMeshData | null>(cachedMeshData);
  const [loading, setLoading] = useState(!cachedMeshData);
  const [loadMsg, setLoadMsg] = useState('Loading brain surface...');
  const [error, setError] = useState<string | null>(null);

  // Layer toggles
  const [showBrain, setShowBrain] = useState(true);
  const [showROIs, setShowROIs] = useState(true);
  const [showConnectivity, setShowConnectivity] = useState(true);
  const [labelsVisible, setLabelsVisible] = useState(showLabels);
  const [brainOpacity, setBrainOpacity] = useState(0.6);
  const [selectedROI, setSelectedROI] = useState<number | null>(null);
  const [connectivity] = useState<ConnectivityEdge[]>(DEFAULT_CONNECTIVITY);

  // Network presets
  const [activeNetwork, setActiveNetwork] = useState<string | null>(null);
  // BOLD activation values per ROI index (0-1 normalized)
  // Use boldMap prop if provided, otherwise internal state
  const boldActivation = boldMap;

  const networkPresets: Record<string, { name: string; description: string; roiIndices: number[]; edges: ConnectivityEdge[] }> = useMemo(() => ({
    dmn: {
      name: 'Default Mode Network',
      description: 'Active during rest, mind-wandering, and self-reflection. The brain\'s "idle" network.',
      roiIndices: [4, 16, 17, 22, 23, 27, 28, 10, 11, 13], // mPFC, IPL, AG, HIP, PCC, Precuneus, MTG, TP
      edges: [
        { from: 27, to: 4, weight: 0.92 },   // PCC -> mPFC
        { from: 28, to: 4, weight: 0.88 },   // Precuneus -> mPFC
        { from: 27, to: 28, weight: 0.90 },  // PCC <-> Precuneus
        { from: 27, to: 16, weight: 0.82 },  // PCC -> IPL
        { from: 27, to: 17, weight: 0.80 },  // PCC -> Angular
        { from: 27, to: 22, weight: 0.76 },  // PCC -> HIP L
        { from: 27, to: 23, weight: 0.74 },  // PCC -> HIP R
        { from: 4, to: 22, weight: 0.65 },   // mPFC -> HIP L
        { from: 4, to: 13, weight: 0.60 },   // mPFC -> TP
        { from: 16, to: 10, weight: 0.58 },  // IPL -> MTG
        { from: 17, to: 11, weight: 0.55 },  // Angular -> MTG R
      ],
    },
    motor: {
      name: 'Motor Network',
      description: 'Controls voluntary movement. Includes primary motor, SMA, and cerebellum.',
      roiIndices: [0, 1, 7, 30, 31, 34, 35, 36, 37], // PreCG, SMA, THA, PUT, CBL
      edges: [
        { from: 0, to: 1, weight: 0.90 },
        { from: 0, to: 7, weight: 0.72 },
        { from: 1, to: 7, weight: 0.70 },
        { from: 0, to: 30, weight: 0.55 },
        { from: 1, to: 31, weight: 0.55 },
        { from: 7, to: 36, weight: 0.50 },
        { from: 34, to: 35, weight: 0.80 },
        { from: 36, to: 37, weight: 0.78 },
      ],
    },
    language: {
      name: 'Language Network',
      description: "Broca's area (speech) connects to Wernicke's area (comprehension) via the arcuate fasciculus.",
      roiIndices: [6, 8, 10, 11, 13, 16], // IFG, STG, MTG, TP, IPL
      edges: [
        { from: 6, to: 8, weight: 0.82 },
        { from: 8, to: 10, weight: 0.70 },
        { from: 6, to: 16, weight: 0.55 },
        { from: 10, to: 13, weight: 0.52 },
      ],
    },
    visual: {
      name: 'Visual Network',
      description: 'Processes visual information from V1 through higher visual areas.',
      roiIndices: [18, 19, 20, 21, 12], // V1, Cuneus, Lingual, FFG
      edges: [
        { from: 18, to: 19, weight: 0.88 },
        { from: 18, to: 20, weight: 0.75 },
        { from: 19, to: 21, weight: 0.72 },
        { from: 20, to: 21, weight: 0.65 },
      ],
    },
    salience: {
      name: 'Salience Network',
      description: 'Detects important events and switches between other networks. ACC + anterior insula.',
      roiIndices: [26, 29, 30, 7], // ACC, INS, THA, SMA
      edges: [
        { from: 26, to: 29, weight: 0.78 },
        { from: 26, to: 30, weight: 0.58 },
        { from: 29, to: 7, weight: 0.48 },
      ],
    },
  }), []);

  const activeEdges = activeNetwork
    ? networkPresets[activeNetwork]?.edges || []
    : connectivity;

  useEffect(() => {
    if (cachedMeshData) return;
    let cancelled = false;

    async function loadMesh() {
      setLoading(true);
      setError(null);

      // Strategy 1: Backend fsaverage5
      try {
        setLoadMsg('Loading cortical surface from backend...');
        const data = await api.getBrainMesh('aal');
        if (cancelled) return;
        if (data.vertices.length > 0) {
          const positions = new Float32Array(data.vertices);
          const faces = new Uint32Array(data.faces);
          const nVertices = positions.length / 3;
          const result: BrainMeshData = {
            positions, normals: new Float32Array(0), faces, nVertices,
            vertexColors: applyBrainColors(nVertices, positions),
          };
          cachedMeshData = result;
          setMeshData(result);
          setLoading(false);
          return;
        }
      } catch {
        if (cancelled) return;
      }

      // Strategy 2: GitHub MNI OBJ
      try {
        setLoadMsg('Downloading cortical surface...');
        const [objRes, thickRes] = await Promise.all([
          fetch(MNIOBJ_URL),
          fetch(THICKNESS_URL).catch(() => null),
        ]);
        if (cancelled) return;
        if (!objRes.ok) throw new Error(`HTTP ${objRes.status}`);

        setLoadMsg('Parsing brain surface...');
        const objText = await objRes.text();
        if (cancelled) return;
        await new Promise((r) => setTimeout(r, 10));
        const parsed = parseMNIOBJ(objText);
        if (cancelled) return;

        if (thickRes?.ok) {
          const thickText = await thickRes.text();
          const vals = new Float32Array(thickText.trim().split(/\s+/).map(Number));
          if (vals.length >= parsed.nVertices) {
            parsed.vertexColors = applyThicknessColoring(parsed.nVertices, vals);
          }
        }
        if (!parsed.vertexColors) {
          parsed.vertexColors = applyBrainColors(parsed.nVertices, parsed.positions);
        }

        cachedMeshData = parsed;
        setMeshData(parsed);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError('Could not load brain surface. Check internet or start backend.');
        setLoading(false);
      }
    }

    loadMesh();
    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return (
      <div className="w-full h-full bg-viewer-bg flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-4 border-viewer-line border-t-accent mx-auto mb-4" />
          <p className="text-viewer-text text-sm">{loadMsg}</p>
        </div>
      </div>
    );
  }

  if (error || !meshData) {
    return (
      <div className="w-full h-full bg-viewer-bg flex items-center justify-center">
        <p className="text-signal-neg text-sm">{error || 'Failed to load brain'}</p>
      </div>
    );
  }

  const selectedNode = selectedROI !== null ? ROI_NODES[selectedROI] : null;

  return (
    <div className="relative w-full h-full rounded-lg overflow-hidden" style={{ background: '#0f172a' }}>
      <Canvas
        camera={{ position: [0, 200, 80], fov: 40, up: [0, 0, 1] }}
        gl={{ antialias: true, alpha: false, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.1 }}
        style={{ background: '#0f172a' }}
      >
        <Scene
          meshData={meshData}
          showLabels={labelsVisible}
          showBrain={showBrain}
          showROIs={showROIs}
          showConnectivity={showConnectivity}
          brainOpacity={brainOpacity}
          selectedROI={selectedROI}
          connectivity={activeEdges}
          boldActivation={boldActivation}
          onRegionClick={onRegionClick}
          onROISelect={setSelectedROI}
        />
      </Canvas>

      {/* Layer controls panel */}
      <div className="absolute top-3 left-3 bg-viewer-overlay-strong rounded-lg p-2.5 space-y-1.5 text-xs" style={{ minWidth: 140 }}>
        <div className="text-viewer-text-muted font-semibold text-[10px] uppercase tracking-wider mb-1">Layers</div>
        <label className="flex items-center gap-2 text-viewer-text cursor-pointer">
          <input type="checkbox" checked={showBrain} onChange={() => setShowBrain(!showBrain)} className="w-3 h-3 rounded" />
          Brain Surface
        </label>
        <label className="flex items-center gap-2 text-viewer-text cursor-pointer">
          <input type="checkbox" checked={showROIs} onChange={() => setShowROIs(!showROIs)} className="w-3 h-3 rounded" />
          ROI Nodes
        </label>
        <label className="flex items-center gap-2 text-viewer-text cursor-pointer">
          <input type="checkbox" checked={showConnectivity} onChange={() => setShowConnectivity(!showConnectivity)} className="w-3 h-3 rounded" />
          Connectivity
        </label>
        <label className="flex items-center gap-2 text-viewer-text cursor-pointer">
          <input type="checkbox" checked={labelsVisible} onChange={() => setLabelsVisible(!labelsVisible)} className="w-3 h-3 rounded" />
          Labels
        </label>

        {showBrain && (
          <div className="pt-1 border-t border-viewer-line-soft">
            <div className="text-viewer-text-dim text-[10px] mb-0.5">Brain Opacity</div>
            <input
              type="range" min={0} max={100} value={brainOpacity * 100}
              onChange={(e) => setBrainOpacity(parseInt(e.target.value) / 100)}
              className="w-full h-1 bg-viewer-panel-2 rounded-lg appearance-none cursor-pointer accent-accent"
            />
          </div>
        )}

        {/* Network presets */}
        <div className="pt-1 border-t border-viewer-line-soft">
          <div className="text-viewer-text-dim text-[10px] mb-1">Network Presets</div>
          {Object.entries(networkPresets).map(([key, preset]) => (
            <button
              key={key}
              onClick={() => setActiveNetwork(activeNetwork === key ? null : key)}
              className={`block w-full text-left px-1.5 py-0.5 rounded text-[10px] transition-colors ${
                activeNetwork === key
                  ? 'bg-accent text-white'
                  : 'text-viewer-text-muted hover:text-white hover:bg-viewer-panel'
              }`}
              title={preset.description}
            >
              {preset.name}
            </button>
          ))}
          {activeNetwork && (
            <button
              onClick={() => setActiveNetwork(null)}
              className="block w-full text-left px-1.5 py-0.5 rounded text-[10px] text-viewer-text-dim hover:text-white mt-1"
            >
              Show All
            </button>
          )}
        </div>

        {/* Active network description */}
        {activeNetwork && networkPresets[activeNetwork] && (
          <div className="pt-1 border-t border-viewer-line-soft">
            <p className="text-viewer-text-dim text-[9px] leading-tight">{networkPresets[activeNetwork].description}</p>
          </div>
        )}
      </div>

      {/* Selected region info */}
      {selectedNode && (
        <div className="absolute top-3 right-3 bg-viewer-overlay-strong rounded-lg p-3 max-w-[220px]" style={{ borderLeft: `3px solid ${selectedNode.lobeColor}` }}>
          <div className="text-white text-sm font-semibold">{selectedNode.name}</div>
          <div className="text-viewer-text-muted text-xs mt-0.5">{selectedNode.hemisphere} hemisphere</div>
          <div className="text-viewer-text text-xs mt-1.5">{selectedNode.description}</div>
          <div className="text-viewer-text-dim text-[10px] mt-1.5">
            MNI: ({selectedNode.coordinates.join(', ')})
          </div>
        </div>
      )}

      {/* Legend */}
      <div className="absolute bottom-3 left-3 bg-viewer-overlay rounded-lg p-2 text-[10px]">
        <div className="flex flex-wrap gap-x-3 gap-y-0.5">
          {Object.entries(LOBE_COLORS).map(([lobe, color]) => (
            <div key={lobe} className="flex items-center gap-1">
              <div className="w-2 h-2 rounded-full" style={{ background: color }} />
              <span className="text-viewer-text-muted capitalize">{lobe}</span>
            </div>
          ))}
        </div>
      </div>

      {/* BOLD activation color scale */}
      {boldActivation && (
        <div className="absolute bottom-12 right-3 bg-viewer-overlay rounded-lg p-2 text-[10px]">
          <div className="text-viewer-text-muted font-semibold mb-1">BOLD Activation</div>
          <div className="flex items-center gap-1">
            <span className="text-accent">Low</span>
            <div className="w-24 h-2 rounded" style={{
              background: 'linear-gradient(to right, #3366cc, #cccc33, #cc3333)',
            }} />
            <span className="text-signal-neg">High</span>
          </div>
        </div>
      )}

      {/* Mesh stats */}
      <div className="absolute bottom-3 right-3 text-[10px] text-viewer-text-dim bg-viewer-overlay-soft px-2 py-1 rounded">
        {meshData.nVertices.toLocaleString()} verts | {ROI_NODES.length} ROIs | {activeEdges.length} edges
        {boldActivation && ` | BOLD active`}
      </div>
    </div>
  );
}
