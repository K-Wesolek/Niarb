import { describe, it, expect } from 'vitest';
import { buildAtlasColorMap } from '../components/visualization/NiiVueViewer';
import type { AtlasLabel } from '../components/visualization/NiiVueViewer';

const YEO_7: AtlasLabel[] = [
  { index: 1, name: 'Visual', color: [120, 18, 134] },
  { index: 2, name: 'Somatomotor', color: [70, 130, 180] },
  { index: 3, name: 'Dorsal Attention', color: [0, 118, 14] },
  { index: 4, name: 'Ventral Attention', color: [196, 58, 250] },
  { index: 5, name: 'Limbic', color: [220, 248, 164] },
  { index: 6, name: 'Frontoparietal', color: [230, 148, 34] },
  { index: 7, name: 'Default', color: [205, 62, 78] },
];

describe('buildAtlasColorMap', () => {
  it('emits one LUT entry per label plus a transparent background', () => {
    const cm = buildAtlasColorMap(YEO_7);
    expect(cm.I).toHaveLength(YEO_7.length + 1);
    expect(cm.R).toHaveLength(cm.I.length);
    expect(cm.G).toHaveLength(cm.I.length);
    expect(cm.B).toHaveLength(cm.I.length);
    expect(cm.A).toHaveLength(cm.I.length);
    expect(cm.labels).toHaveLength(cm.I.length);
  });

  it('keeps index 0 as fully transparent background', () => {
    const cm = buildAtlasColorMap(YEO_7);
    expect(cm.I[0]).toBe(0);
    expect(cm.A[0]).toBe(0);
    expect(cm.labels[0]).toBe('Background');
  });

  it('preserves the canonical Yeo colours at the right indices', () => {
    const cm = buildAtlasColorMap(YEO_7);
    const at = (idx: number) => {
      const i = cm.I.indexOf(idx);
      return [cm.R[i], cm.G[i], cm.B[i]];
    };
    expect(at(1)).toEqual([120, 18, 134]); // Visual — canonical Yeo purple
    expect(at(7)).toEqual([205, 62, 78]); // Default — canonical Yeo red
    expect(cm.labels[cm.I.indexOf(7)]).toBe('Default');
  });

  it('gives every parcel an opaque, distinct colour', () => {
    const cm = buildAtlasColorMap(YEO_7);
    const parcels = cm.I.map((_, i) => i).filter((i) => cm.I[i] !== 0);
    for (const i of parcels) expect(cm.A[i]).toBe(255);
    const colours = parcels.map((i) => `${cm.R[i]},${cm.G[i]},${cm.B[i]}`);
    expect(new Set(colours).size).toBe(colours.length);
  });

  it('carries sparse label values through unchanged (AAL uses 2001..9170)', () => {
    const sparse: AtlasLabel[] = [
      { index: 9170, name: 'Vermis_10', color: [10, 20, 30] },
      { index: 2001, name: 'Precentral_L', color: [40, 50, 60] },
    ];
    const cm = buildAtlasColorMap(sparse);
    expect(cm.I).toEqual([0, 2001, 9170]);
    expect(cm.labels).toEqual(['Background', 'Precentral_L', 'Vermis_10']);
  });

  it('drops non-positive indices rather than colouring the background', () => {
    const cm = buildAtlasColorMap([
      { index: 0, name: 'Background', color: [9, 9, 9] },
      { index: -1, name: 'bogus', color: [1, 1, 1] },
      { index: 2, name: 'real', color: [2, 2, 2] },
    ]);
    expect(cm.I).toEqual([0, 2]);
    expect(cm.A).toEqual([0, 255]);
  });
});
