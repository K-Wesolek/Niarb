import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { VisualizationPage } from '../components/visualization/VisualizationPage';
import { AtlasConnectivityPanel } from '../components/visualization/AtlasConnectivityPanel';
import { RoiPanel } from '../components/visualization/RoiPanel';
import { OverlayManager } from '../components/visualization/OverlayManager';

/**
 * Static rendering only: effects never run, so no WebGL context is created and
 * NiiVue is never initialised.
 *
 * NOTE on scope — zustand 5 answers a server render from `getInitialState()`,
 * so a store written from a test is NOT visible here. Store behaviour is
 * asserted directly in `overlayStore.test.ts`; what these tests check is that
 * the page and its panels compose without throwing, and that the panels which
 * take their state as props say the right thing.
 */

describe('Visualize page composes', () => {
  it('renders without a volume and points at Setup rather than an empty viewer', () => {
    const html = renderToStaticMarkup(createElement(VisualizationPage));
    expect(html).toContain('No data loaded');
    expect(html).toContain('Go to Setup');
    // The redundant page banner is gone (every pixel goes to the viewer).
    expect(html).not.toContain('Brain Visualization');
    expect(html).not.toContain('Explore your brain data interactively');
  });

  it('renders an empty layer stack with the add-layer affordance', () => {
    const html = renderToStaticMarkup(createElement(OverlayManager, { panel: 'A' as const }));
    expect(html).toContain('Layers');
    expect(html).toContain('No layers yet');
    expect(html).toContain('Add a layer on top of the stack');
    // One-click adds, no "treat new file as" question.
    expect(html).toContain('MNI152');
    expect(html).toContain('From disk');
    expect(html).not.toContain('Treat the new file as');
  });

  it('never records anything to the session just by being rendered', async () => {
    const { api } = await import('../services/api');
    const spy = vi.spyOn(api, 'sessionRecordAction').mockResolvedValue(undefined as never);
    renderToStaticMarkup(createElement(VisualizationPage));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('Region × region matrix panel', () => {
  const base = { filePath: '/data/sub01.nii.gz', atlasThreshold: null, defaultOpen: true };

  it('will not offer a matrix until an atlas is on the brain', () => {
    const html = renderToStaticMarkup(
      createElement(AtlasConnectivityPanel, { ...base, atlasId: null }),
    );
    expect(html).toContain('Apply an atlas');
    expect(html).not.toContain('Generate matrix');
  });

  it('offers exactly the measures the backend can run for one subject', () => {
    const html = renderToStaticMarkup(
      createElement(AtlasConnectivityPanel, { ...base, atlasId: 'yeo_7' }),
    );
    expect(html).toContain('Generate matrix');
    expect(html).toContain('Correlation');
    expect(html).toContain('Partial correlation');
    expect(html).toContain('Covariance');
    expect(html).toContain('Precision');
    // `tangent` needs a group of subjects; the backend rejects it with a 400,
    // so it must never appear as a button that cannot work.
    expect(html.toLowerCase()).not.toContain('tangent');
  });

  it('explains the hemisphere trap instead of hiding it', () => {
    const html = renderToStaticMarkup(
      createElement(AtlasConnectivityPanel, { ...base, atlasId: 'harvard_oxford' }),
    );
    expect(html).toContain('Split hemispheres');
    expect(html).toContain('both sides');
  });
});

describe('ROI panel', () => {
  const base = {
    panel: 'A' as const,
    filePath: '/data/sub01.nii.gz',
    crosshair: { x: 10, y: 20, z: 30 },
    defaultOpen: true,
  };

  it('offers a circle around a voxel with an explicit radius', () => {
    const html = renderToStaticMarkup(
      createElement(RoiPanel, { ...base, atlasId: null, crosshairParcel: null }),
    );
    expect(html).toContain('Circle around a voxel');
    expect(html).toContain('Define sphere ROI');
    expect(html).toContain('Radius 6 mm');
    // Honest about what a circle on a slice really is in the volume.
    expect(html).toContain('sphere that circle cuts through');
  });

  it('asks for an atlas before offering a parcel ROI', () => {
    const without = renderToStaticMarkup(
      createElement(RoiPanel, { ...base, atlasId: null, crosshairParcel: null }),
    );
    expect(without).toContain('Apply an atlas to use this');
    expect(without).not.toContain('Define parcel ROI');

    const withAtlas = renderToStaticMarkup(
      createElement(RoiPanel, {
        ...base,
        atlasId: 'yeo_7',
        crosshairParcel: { value: 7, name: 'Default' },
      }),
    );
    expect(withAtlas).toContain('Define parcel ROI');
    expect(withAtlas).toContain('Default');
  });

  it('says plainly when the crosshair is outside every parcel', () => {
    const html = renderToStaticMarkup(
      createElement(RoiPanel, {
        ...base,
        atlasId: 'yeo_7',
        crosshairParcel: { value: 0, name: null },
      }),
    );
    expect(html).toContain('outside any labelled region');
  });
});
