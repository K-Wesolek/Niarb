import { beforeEach, describe, expect, it } from 'vitest';
import {
  KIND_LABEL,
  baseName,
  defaultsForKind,
  layerNameFor,
  urlForLayer,
  useOverlayStore,
  visibleLayers,
} from '../stores/overlayStore';
import type { LayerKind, NewLayer, OverlayLayer } from '../stores/overlayStore';

const reset = () =>
  useOverlayStore.setState({ panels: { A: [], B: [] }, panelCount: 1, linkCrosshairs: false });

const store = () => useOverlayStore.getState();
const panel = (p: 'A' | 'B' = 'A') => useOverlayStore.getState().panels[p];

function layer(kind: LayerKind, name: string, extra: Partial<NewLayer> = {}): NewLayer {
  return {
    kind,
    name,
    label: name,
    source: { type: 'server-path', path: `/data/${name}.nii.gz` },
    visible: true,
    ...defaultsForKind(kind),
    ...extra,
  } as NewLayer;
}

describe('overlayStore — the layer stack', () => {
  beforeEach(reset);

  it('installs a base layer at order 0 and keeps overlays above it', () => {
    store().setBaseLayer('A', {
      name: 'base:sub01',
      label: 'sub01',
      source: { type: 'server-path', path: '/data/sub01.nii.gz' },
      visible: true,
      ...defaultsForKind('base'),
    });
    store().addLayer('A', layer('atlas', 'atlas:yeo_7'));

    expect(panel()).toHaveLength(2);
    expect(panel()[0].kind).toBe('base');
    expect(panel()[0].order).toBe(0);
    expect(panel()[1].order).toBe(1);
  });

  it('replaces the base layer without disturbing the overlays', () => {
    store().setBaseLayer('A', layer('base', 'base:sub01') as any);
    const atlasId = store().addLayer('A', layer('atlas', 'atlas:yeo_7'));
    const statId = store().addLayer('A', layer('statmap', 'statmap:seed'));

    store().setBaseLayer('A', layer('base', 'base:sub02') as any);

    const names = panel().map((l) => l.name);
    expect(names[0]).toBe('base:sub02');
    expect(names).toContain('atlas:yeo_7');
    expect(names).toContain('statmap:seed');
    // Overlay identities survive a base swap — the viewer must not reload them.
    expect(panel().find((l) => l.id === atlasId)).toBeTruthy();
    expect(panel().find((l) => l.id === statId)).toBeTruthy();
    expect(panel().filter((l) => l.kind === 'base')).toHaveLength(1);
  });

  it('refuses to remove the base layer', () => {
    const baseId = store().setBaseLayer('A', layer('base', 'base:sub01') as any);
    store().removeLayer('A', baseId);
    expect(panel().some((l) => l.kind === 'base')).toBe(true);
  });

  it('keeps names unique within a panel but not across panels', () => {
    store().addLayer('A', layer('statmap', 'statmap:map'));
    store().addLayer('A', layer('statmap', 'statmap:map'));
    store().addLayer('B', layer('statmap', 'statmap:map'));

    expect(panel('A').map((l) => l.name)).toEqual(['statmap:map', 'statmap:map#2']);
    expect(panel('B').map((l) => l.name)).toEqual(['statmap:map']);
  });

  it('reorders overlays but never past the base', () => {
    store().setBaseLayer('A', layer('base', 'base:sub01') as any);
    const a = store().addLayer('A', layer('atlas', 'atlas:yeo_7'));
    const b = store().addLayer('A', layer('statmap', 'statmap:seed'));

    store().reorder('A', b, 'down');
    expect(panel().map((l) => l.name)).toEqual([
      'base:sub01',
      'statmap:seed',
      'atlas:yeo_7',
    ]);

    // The one above the base cannot go lower — the base owns order 0.
    store().reorder('A', b, 'down');
    expect(panel()[0].kind).toBe('base');
    expect(panel()[1].name).toBe('statmap:seed');

    store().reorder('A', a, 'up');
    expect(panel()[2].id).toBe(a);
  });

  it('updates opacity, visibility and threshold in place', () => {
    const id = store().addLayer('A', layer('statmap', 'statmap:seed'));
    store().update('A', id, { opacity: 0.25, visible: false, threshold: { min: 0.6, max: 1 } });

    const l = panel()[0];
    expect(l.id).toBe(id); // identity is stable — no reload
    expect(l.opacity).toBe(0.25);
    expect(l.visible).toBe(false);
    expect(l.threshold).toEqual({ min: 0.6, max: 1 });
  });

  it('will not let a caller overwrite a layer id or promote itself to base', () => {
    const baseId = store().setBaseLayer('A', layer('base', 'base:sub01') as any);
    const id = store().addLayer('A', layer('atlas', 'atlas:yeo_7'));
    store().update('A', id, { id: 'hacked', order: 0, kind: 'base' } as Partial<OverlayLayer>);

    expect(panel().find((l) => l.id === 'hacked')).toBeUndefined();
    expect(panel().filter((l) => l.kind === 'base').map((l) => l.id)).toEqual([baseId]);
  });

  it('composes only the visible layers, bottom-first', () => {
    store().setBaseLayer('A', layer('base', 'base:sub01') as any);
    store().addLayer('A', layer('atlas', 'atlas:yeo_7', { visible: false }));
    store().addLayer('A', layer('statmap', 'statmap:seed'));

    expect(visibleLayers(panel()).map((l) => l.name)).toEqual([
      'base:sub01',
      'statmap:seed',
    ]);
  });

  it('drops panel B when the user goes back to one panel', () => {
    store().addLayer('B', layer('statmap', 'statmap:seed'));
    store().setPanelCount(2);
    expect(panel('B')).toHaveLength(1);
    store().setPanelCount(1);
    expect(panel('B')).toHaveLength(0);
    expect(store().panelCount).toBe(1);
  });
});

describe('overlayStore — layer identity and URLs', () => {
  beforeEach(reset);

  it('names a layer deterministically from its source', () => {
    expect(layerNameFor('atlas', { type: 'atlas', atlasId: 'yeo_7' })).toBe('atlas:yeo_7');
    expect(layerNameFor('template', { type: 'template' })).toBe('template:mni152');
    expect(
      layerNameFor('statmap', { type: 'server-path', path: '/out/sub01_seed_corr.nii.gz' }),
    ).toBe('statmap:sub01_seed_corr');
    expect(layerNameFor('base', { type: 'client-file', fileId: 'abc' })).toBe('base:abc');
  });

  it('strips both NIfTI extensions from a basename', () => {
    expect(baseName('/a/b/sub01_mc_sm.nii.gz')).toBe('sub01_mc_sm');
    expect(baseName('C:\\scans\\sub01.nii')).toBe('sub01');
  });

  it('builds the URL each source is actually served from', () => {
    const atlas = { ...layer('atlas', 'atlas:harvard_oxford'), id: 'x', order: 1 } as OverlayLayer;
    atlas.source = { type: 'atlas', atlasId: 'harvard_oxford', threshold: 50 };
    expect(urlForLayer(atlas)).toBe(
      'http://localhost:8645/atlas/harvard_oxford/nifti?threshold=50',
    );

    const tmpl = { ...layer('template', 'template:mni152'), id: 'y', order: 2 } as OverlayLayer;
    tmpl.source = { type: 'template' };
    expect(urlForLayer(tmpl)).toBe('http://localhost:8645/template/mni152');

    const file = { ...layer('statmap', 'statmap:m'), id: 'z', order: 3 } as OverlayLayer;
    file.source = { type: 'server-path', path: '/out/m.nii.gz' };
    expect(urlForLayer(file)).toBe(
      'http://localhost:8645/file/nifti?path=%2Fout%2Fm.nii.gz',
    );

    // A cached client File has no URL: the viewer must read it from memory
    // rather than inventing a request that would 404.
    const cached = { ...layer('base', 'base:abc'), id: 'w', order: 0 } as OverlayLayer;
    cached.source = { type: 'client-file', fileId: 'abc' };
    expect(urlForLayer(cached)).toBeNull();
  });

  it('changing an atlas threshold changes the URL, so only that layer reloads', () => {
    const id = store().addLayer(
      'A',
      layer('atlas', 'atlas:harvard_oxford', {
        source: { type: 'atlas', atlasId: 'harvard_oxford', threshold: 25 },
      }),
    );
    const before = urlForLayer(panel()[0]);
    store().update('A', id, {
      source: { type: 'atlas', atlasId: 'harvard_oxford', threshold: 75 },
    });
    const after = urlForLayer(panel()[0]);

    expect(before).toContain('threshold=25');
    expect(after).toContain('threshold=75');
    expect(panel()[0].id).toBe(id); // same layer, new source
  });
});

describe('overlayStore — defaults that keep atlases honest', () => {
  it('gives label images the discrete colormap, never a continuous ramp', () => {
    expect(defaultsForKind('atlas').colormap).toBe('roi_i256');
    expect(defaultsForKind('segmentation').colormap).toBe('roi_i256');
  });

  it('gives a statistical map a signed colormap pair and a live threshold', () => {
    const d = defaultsForKind('statmap');
    expect(d.colormap).toBe('warm');
    expect(d.colormapNegative).toBe('winter');
    expect(d.threshold.min).toBeGreaterThan(0);
  });

  it('adds the MNI152 template half-transparent so it cannot hide the scan', () => {
    const d = defaultsForKind('template');
    expect(d.opacity).toBeLessThan(1);
    expect(d.colormap).toBe('gray');
  });

  it('has a readable badge for every layer kind', () => {
    const kinds: LayerKind[] = [
      'base',
      'preprocessed',
      'mask',
      'segmentation',
      'statmap',
      'atlas',
      'template',
    ];
    for (const k of kinds) expect(KIND_LABEL[k]).toBeTruthy();
  });
});
