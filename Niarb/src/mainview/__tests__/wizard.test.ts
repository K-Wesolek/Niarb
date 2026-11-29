import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PipelineMap } from '../components/wizard/PipelineMap';
import { StepPanel } from '../components/wizard/StepPanel';
import { ProceedBar, neighbour } from '../components/wizard/ProceedBar';
import { PipelineReport, methodsText } from '../components/wizard/PipelineReport';
import { STEP_COPY } from '../components/wizard/wizardCopy';
import type { PipelineView, StepRecord, StepView } from '../services/workflowApi';

const ids = ['s0', 's1', 's2', 's3', 's4', 'f0', 'f1', 'f2', 'f3', 'f4', 'd1', 'd2', 'd3'];
const lane = (id: string) => (id[0] === 's' ? 'structural' : id[0] === 'f' ? 'functional' : 'denoising') as StepView['lane'];

const s2rec: StepRecord = {
  run_id: 's2-abc', step_id: 's2', status: 'done', title: 'Extract the brain',
  input: { path: '/w/output/anat/raw_T1w_bf.nii.gz', artifact: 't1_bf', sha256: 'aa'.repeat(32) },
  off_path: false, fallback: null, params: {}, resolved_params: { mask_type: 'template', template_threshold: 0.5 },
  params_changed: [], consumed: { t1_bf: 's1-x' },
  outputs: [{ path: '/w/output/anat/raw_T1w_bf_bet.nii.gz', kind: 'main', sha256: 'bb'.repeat(32) },
    { path: '/w/output/anat/raw_T1w_bf_bet_mask.nii.gz', kind: 'brain_mask', sha256: 'cc'.repeat(32) }],
  metrics: { brain_volume_ml: 1529.8, n_components_ge_1ml: 1 }, note: 'Aligned the head to MNI.',
  limitations: ['Linear fit only.'], warnings: [], changed: { metric: 'mean_abs_diff', value: 12.3, identical: false },
  qc: {
    status: 'ok', title: 'Brain mask', what_it_checks: '', plots: [], metrics: { brain_volume_ml: 1529.8 },
    interpretation: 'Looks fine.', code: 'print(1)', package: 'nilearn', references: [],
    verdict: { level: 'pass', headline: 'All within range.', cause: '', needs_visual_check: true, reasons: [
      { metric: 'brain_volume_ml', label: 'Brain volume', value: 1529.8, display: '1 530 ml', unit: 'ml',
        expected: 'expected 1 000–1 800 ml', level: 'pass', source: 'adult range', basis: 'H' }] },
  },
  verdict: 'pass', needs_visual_check: true,
  compare: { before: '/w/output/qc/s2/before.png', after: '/w/output/qc/s2/after.png', outline: '/w/output/qc/s2/outline.png' },
  function: 'pipelines.steps_spatial.brain_extraction', software: { python: '3.10', nilearn: '0.12.1', numpy: '2', scipy: '1', nibabel: '5', sklearn: '1' },
  started: '2026-10-01T00:00:00Z', finished: '2026-10-01T00:00:15Z', duration_s: 15,
};

function makeView(): PipelineView {
  const steps: StepView[] = ids.map((id) => ({
    id, lane: lane(id), step: id, title: STEP_COPY[id].short, visual: ['s2', 's3', 's4', 'f2', 'f3'].includes(id),
    config_only: false, report_only: id === 's0' || id === 'f0', params: {},
    requirements: [{ artifact: 't1', label: 'T1', role: 'input', hard: true, met: true, preferred: 't1', preferred_met: true }],
    fallback: null, record: null, state: 'ready',
  }));
  const s2 = steps.find((s) => s.id === 's2')!;
  Object.assign(s2, { state: 'done', verdict: 'review', record: s2rec });
  const f2 = steps.find((s) => s.id === 'f2')!;
  Object.assign(f2, { state: 'locked', blocked_by: [{ artifact: 't1_brain', label: 'brain-extracted T1', role: 'dependency', hard: true, met: false, producer: 's2', fallback: 'template', why: 'Needs the T1.' }] });
  return {
    id: 'p', work_dir: '/w', created: '', subject: '', originals: {},
    artifacts: { t1: { path: '/w/input/raw_T1w.nii.gz', sha256: 'dd', run_id: 'input-t1', step: 'start', created: '', label: 'T1', exists: true },
      t1_brain: { path: s2rec.outputs[0].path, sha256: 'bb', run_id: 's2-abc', step: 's2', created: '', label: 'brain-extracted T1', exists: true } },
    steps, next: 's0', progress: { done: 1, total: 11 }, summary: { pass: 0, warn: 0, fail: 0, review: 1, skipped: 0, stale: 0 },
    running: null, software: s2rec.software, history_count: 1,
    lane_complete: { structural: false, functional: false, denoising: false },
    methods: 'The T1-weighted image was skull-stripped by carrying the MNI152 brain mask onto the scan.',
  };
}

describe('wizard', () => {
  it('renders the map of its own tab, with the other tab as one explicit link', () => {
    const v = makeView();
    const html = renderToStaticMarkup(createElement(PipelineMap, { view: v, focus: 's2', onFocus: () => {}, segment: 'preprocessing' }));
    expect(html).toContain('Structural path');
    expect(html).toContain('Functional path');
    expect(html).toContain('brain-extracted T1 → F2');
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('Open in Denoising');
    expect(html).not.toContain('Scrubbing');
    const dn = renderToStaticMarkup(createElement(PipelineMap, { view: v, focus: 'd1', onFocus: () => {}, segment: 'denoising' }));
    expect(dn).toContain('Scrubbing');
    expect(dn).toContain('Open in Preprocessing');
  });

  it('renders a done visual step with the seven beats and asks for the visual check', () => {
    const v = makeView();
    const step = v.steps.find((s) => s.id === 's2')!;
    const html = renderToStaticMarkup(createElement(StepPanel, {
      view: v, step, draft: {}, defaults: {}, drafts: { d1: {}, d2: {}, d3: {} }, onDraft: () => {},
      task: null, busy: false, dirty: false, anotherRunning: false, workDir: '/w', onFocus: () => {}, onRun: () => {}, onFallback: () => {},
      onAttest: () => {}, onAcknowledge: () => {}, preview: null, onPreview: () => {}, onNotify: () => {},
    }));
    for (const beat of ['About', 'Input', 'Result — input vs output', 'Quality']) expect(html).toContain(beat);
    expect(html).toContain(STEP_COPY.s2.attest!.replace(/'/g, '&#x27;').slice(0, 20));
    expect(html).toContain('Niarb heuristic');
    expect(html).toContain('Proof the data changed');
    // the output is one click from the viewer, and a done step can be re-run
    expect(html).toContain('Open the output in the viewer');
    expect(html).toContain('Compare input and output in the viewer');
    expect(html).toContain('Re-run');
  });

  it('explains a blocked step and offers the one-click fix and the fallback', () => {
    const v = makeView();
    const step = v.steps.find((s) => s.id === 'f2')!;
    const html = renderToStaticMarkup(createElement(StepPanel, {
      view: v, step, draft: {}, defaults: {}, drafts: { d1: {}, d2: {}, d3: {} }, onDraft: () => {},
      task: null, busy: false, dirty: false, anotherRunning: false, workDir: '/w', onFocus: () => {}, onRun: () => {}, onFallback: () => {},
      onAttest: () => {}, onAcknowledge: () => {}, preview: null, onPreview: () => {}, onNotify: () => {},
    }));
    expect(html).toContain('needs the brain-extracted T1');
    expect(html).toContain('Run S2');
    expect(html).toContain('Align to the MNI template instead');
  });

  it('the footer always says what the next click does', () => {
    const v = makeView();
    const step = v.steps.find((s) => s.id === 's2')!;
    const html = renderToStaticMarkup(createElement(ProceedBar, {
      view: v, step, task: null, anotherRunning: false, dirty: false, onFocus: () => {}, onRun: () => {}, onSkip: () => {},
      onReview: () => {}, onFix: () => {},
    }));
    expect(html).toContain('Confirm the visual check');
    expect(html).toContain('Back: S1');
    expect(neighbour(v, 's4', 1)).toBe('f0');
    expect(neighbour(v, 'd3', 1)).toBe('report');
    // changed settings turn the main button into a real re-run (U3)
    const dirty = renderToStaticMarkup(createElement(ProceedBar, {
      view: v, step, task: null, anotherRunning: false, dirty: true, onFocus: () => {}, onRun: () => {}, onSkip: () => {},
      onReview: () => {}, onFix: () => {},
    }));
    expect(dirty).toContain('Re-run with the new settings');
  });

  it('builds the methods paragraph only from what was recorded', () => {
    const v = makeView();
    const text = methodsText(v);
    expect(text).toContain('skull-stripped');
    expect(text).not.toContain('realigned');
    const html = renderToStaticMarkup(createElement(PipelineReport, { view: v, onFocus: () => {} }));
    expect(html).toContain('Pipeline report');
    expect(html).toContain('Build a seed map');
  });
});
