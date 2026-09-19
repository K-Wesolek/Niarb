import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { fileVoxelToMm, invertAffine, mmToFileVoxel } from '../components/visualization/voxelSpace';
import { inferLayerKind } from '../components/visualization/OverlayManager';
import { useUiStateStore } from '../stores/uiStateStore';
import { PreprocessingPage } from '../components/preprocessing/PreprocessingPage';
import { StepQcBox } from '../components/preprocessing/StepQcBox';
import { InputPanel } from '../components/preprocessing/InputPanel';
import { QC_METRICS_BY_STEP, QC_METRIC_GLOSSARY } from '../components/preprocessing/qcGlossary';
import { UploadPage } from '../components/upload/UploadPage';
import { NotebookPage } from '../components/notebook/NotebookPage';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { ensureVolume } from '../services/sessionRestore';
import type { DatasetFile } from '../types';

/** 2026-09-17 polish: session caching, preprocessing UX, ROI hemisphere fix. */

describe('voxel space — the ROI hemisphere bug', () => {
  // raw_T1w.nii.gz from the bundled dataset is stored LAS: i runs right→left.
  const LAS = [
    [-1, 0, 0, 80],
    [0, 1.333, 0, -128],
    [0, 0, 1.333, -128],
    [0, 0, 0, 1],
  ];

  it('maps a LEFT-hemisphere point to the file index that is really on the left', () => {
    // x = -40 mm is the left hemisphere. In an LAS file that is a HIGH i.
    const [i] = mmToFileVoxel(LAS, [-40, 0, 0]);
    expect(i).toBe(120);
    const [x] = fileVoxelToMm(LAS, [i, 96, 96]);
    expect(x).toBeLessThan(0);
  });

  it('round-trips voxel → mm → voxel', () => {
    for (const ijk of [[0, 0, 0], [12, 34, 56], [159, 191, 191]] as Array<[number, number, number]>) {
      expect(mmToFileVoxel(LAS, fileVoxelToMm(LAS, ijk))).toEqual(ijk);
    }
  });

  it('clamps to the image grid', () => {
    expect(mmToFileVoxel(LAS, [500, 500, 500], [160, 192, 192])).toEqual([0, 191, 191]);
  });

  it('inverts an affine exactly', () => {
    const inv = invertAffine(LAS);
    const p = fileVoxelToMm(inv, fileVoxelToMm(LAS, [3, 4, 5]));
    p.forEach((v, k) => expect(v).toBeCloseTo([3, 4, 5][k], 6));
  });
});

describe('layers — no "treat new file as" question', () => {
  it('infers what a file is from its name', () => {
    expect(inferLayerKind('/x/sub-01_bet_mask.nii.gz')).toBe('mask');
    expect(inferLayerKind('/x/sub-01_desc-brain_mask.nii.gz')).toBe('mask');
    expect(inferLayerKind('/x/sub-01_seg.nii.gz')).toBe('segmentation');
    expect(inferLayerKind('/x/seed_corr_map.nii.gz')).toBe('statmap');
    expect(inferLayerKind('/x/zstat1.nii.gz')).toBe('statmap');
    expect(inferLayerKind('/x/sub-01_bet_sm_preprocessed.nii.gz')).toBe('preprocessed');
  });
});

describe('persistent UI state', () => {
  it('remembers a value and survives a store read from outside React', () => {
    useUiStateStore.getState().setValue('test.key', ['a', 'b']);
    expect(useUiStateStore.getState().values['test.key']).toEqual(['a', 'b']);
    useUiStateStore.getState().clearPrefix('test.');
    expect(useUiStateStore.getState().values['test.key']).toBeUndefined();
  });

  it('restoring a file that is not in the session is a no-op, not a crash', async () => {
    await expect(ensureVolume('does-not-exist')).resolves.toBeNull();
  });
});

describe('Preprocessing page layout', () => {
  const html = renderToStaticMarkup(createElement(PreprocessingPage));

  it('offers select all / uncheck all', () => {
    expect(html).toContain('Select all');
    expect(html).toContain('Uncheck all');
  });

  it('says "Input file" and puts the output folder and feed-forward right under it', () => {
    const input = html.indexOf('Input file');
    const output = html.indexOf('Output folder');
    const feed = html.indexOf('Feed the output into the next preprocessing stages');
    const steps = html.indexOf('Select all');
    expect(input).toBeGreaterThan(-1);
    expect(input).toBeLessThan(output);
    expect(output).toBeLessThan(feed);
    expect(feed).toBeLessThan(steps);
  });
});

describe('Input panel', () => {
  const files: DatasetFile[] = [
    { id: 'a', name: 'raw_T1w.nii.gz', path: 'a', size: 0, format: 'nifti', loaded: true, origin: 'sample' },
    {
      id: 'b', name: 'raw_T1w_bet_preprocessed.nii.gz', path: 'b', size: 0, format: 'nifti', loaded: false,
      origin: 'preprocessed', sourceStep: 'skull_stripping', derivedFromId: 'a', serverPath: '/o/b.nii.gz',
    },
  ];
  const base = {
    files,
    batchFiles: [files[0]],
    batchMode: false,
    disabled: false,
    onSelectFile: () => {},
    onBatch: () => {},
    outputDir: '',
    onOutputDir: () => {},
    onPickFolder: () => {},
    feedOutput: true,
    onFeedOutput: () => {},
  };

  it('always lists preprocessed outputs as possible inputs', () => {
    const html = renderToStaticMarkup(createElement(InputPanel, { ...base, effectiveFileId: 'a' }));
    expect(html).toContain('Preprocessed outputs');
    expect(html).toContain('raw_T1w_bet_preprocessed.nii.gz');
  });

  it('shows where a chained input came from', () => {
    const html = renderToStaticMarkup(createElement(InputPanel, { ...base, effectiveFileId: 'b' }));
    expect(html).toContain('Output of');
    expect(html).toContain('skull_stripping');
  });
});

describe('quality-check box under every step', () => {
  const meta = {
    step: 'motion_correction',
    has_qc: true,
    title: 'Head motion',
    what_it_checks: 'How much the head moved.',
    plots: ['fd_trace'],
  };

  it('is visible without opening the step info', () => {
    const html = renderToStaticMarkup(
      createElement(StepQcBox, {
        stepId: 'motion_correction',
        meta,
        checked: false,
        onChange: () => {},
        onZoom: () => {},
      }),
    );
    expect(html).toContain('Quality check');
    expect(html).toContain('Head motion');
    expect(html).toContain('What this quality check looks at');
  });

  it('has a plain-language explanation for every parameter a check reports', () => {
    for (const [step, keys] of Object.entries(QC_METRICS_BY_STEP)) {
      for (const key of keys) {
        expect(QC_METRIC_GLOSSARY[key], `${step}.${key}`).toBeDefined();
        expect(QC_METRIC_GLOSSARY[key].meaning.length).toBeGreaterThan(10);
      }
    }
  });
});

describe('removed on request', () => {
  it('Setup has no group assignment', () => {
    const html = renderToStaticMarkup(createElement(UploadPage));
    expect(html).not.toMatch(/group/i);
  });

  it('Notebook has no "Run analysis" tab', () => {
    const html = renderToStaticMarkup(createElement(NotebookPage));
    expect(html).not.toContain('Run analysis');
  });
});

describe('cancel confirmation', () => {
  it('asks before cancelling and names what happens', () => {
    const html = renderToStaticMarkup(
      createElement(ConfirmDialog, {
        open: true,
        title: 'Cancel preprocessing?',
        message: 'No later step will run.',
        confirmLabel: 'Yes, cancel the run',
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    expect(html).toContain('Cancel preprocessing?');
    expect(html).toContain('Yes, cancel the run');
  });
});
