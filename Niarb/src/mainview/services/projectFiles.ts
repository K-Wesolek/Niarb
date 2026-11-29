import type { PipelineView } from './workflowApi';
import { useAppStore } from '../stores/appStore';

const basename = (p: string) => p.split(/[\\/]/).pop() || p;

/** Artifacts worth listing as scans (images, not tables or transforms). */
const SCAN_ARTIFACTS = new Set([
  't1', 'bold', 't1_bf', 't1_brain', 't1_mni', 'bold_mc', 'bold_coreg', 'bold_mni', 'bold_sm',
  'bold_cr', 'bold_bp', 'bold_sc',
]);

/**
 * Put the project's scans (its input copies and every step's main output) in
 * the session's file list, so reopening a project brings them back into the
 * viewer — not only into the wizard.
 */
export function syncProjectFiles(view: PipelineView) {
  const app = useAppStore.getState();
  for (const [name, a] of Object.entries(view.artifacts)) {
    if (!SCAN_ARTIFACTS.has(name) || !a.exists) continue;
    app.ensureServerFile({
      name: basename(a.path),
      path: basename(a.path),
      size: 0,
      format: 'nifti',
      serverPath: a.path,
      // Loaded on demand (a 4D run is large): never restored eagerly at start-up.
      origin: 'preprocessed',
      sourceStep: a.step === 'start' ? 'input' : a.step,
    });
  }
}

