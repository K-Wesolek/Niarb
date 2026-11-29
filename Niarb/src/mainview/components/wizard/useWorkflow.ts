import { workflowApi, type PipelineView } from '../../services/workflowApi';
import { useAppStore } from '../../stores/appStore';
import { refreshWorkflow, useWorkflowStore } from '../../stores/workflowStore';
import { syncProjectFiles } from '../../services/projectFiles';
import { t } from '../../i18n';

/**
 * The wizard's handle on the open project (stores/workflowStore.ts). Every
 * page that calls it sees the same state; polling lives in <App/>.
 */
export function useWorkflow() {
  const st = useWorkflowStore();

  const guard = async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    try {
      st.setError(null);
      return await fn();
    } catch (e) {
      st.setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  };

  const adopt = (v: PipelineView, focus?: string | null) => {
    const s = useWorkflowStore.getState();
    s.setWorkDir(v.work_dir);
    s.setView(v);
    if (focus !== undefined) s.setFocus(focus);
    syncProjectFiles(v);
  };

  const init = (body: { work_dir: string; t1_path?: string | null; bold_path?: string | null; subject?: string }) =>
    guard(async () => {
      st.setLoading(true);
      try {
        const v = await workflowApi.init(body);
        adopt(v, v.next ?? (body.t1_path ? 's0' : 'f0'));
        return v;
      } finally {
        useWorkflowStore.getState().setLoading(false);
      }
    });

  const open = (dir: string) =>
    guard(async () => {
      st.setLoading(true);
      try {
        const v = await workflowApi.open(dir);
        adopt(v, v.next ?? 'report');
        return v;
      } finally {
        useWorkflowStore.getState().setLoading(false);
      }
    });

  const run = (step: string, opts: { params?: Record<string, unknown>; input_path?: string; fallback?: string } = {}) =>
    guard(async () => {
      const dir = useWorkflowStore.getState().workDir;
      if (!dir) return null;
      const r = await workflowApi.run(dir, step, opts);
      useWorkflowStore.getState().setTask({ status: 'running', progress: 0, message: t('Starting…'), step });
      await refreshWorkflow();
      return r;
    });

  const act = (fn: (d: string) => Promise<PipelineView>) =>
    guard(async () => {
      const dir = useWorkflowStore.getState().workDir;
      if (!dir) return null;
      const v = await fn(dir);
      useWorkflowStore.getState().setView(v);
      return v;
    });

  return {
    workDir: st.workDir,
    setWorkDir: st.setWorkDir,
    view: st.view,
    focus: st.focus,
    setFocus: st.setFocus,
    task: st.task,
    error: st.error,
    setError: st.setError,
    loading: st.loading,
    announce: st.announce,
    refresh: refreshWorkflow,
    init,
    open,
    run,
    skip: (step: string, code: string, text: string) => act((d) => workflowApi.skip(d, step, code, text)),
    attest: (step: string, answer: 'match' | 'mismatch', note = '') => act((d) => workflowApi.attest(d, step, answer, note)),
    acknowledge: (step: string, reason: string) => act((d) => workflowApi.acknowledge(d, step, reason)),
    fallback: (step: string, fb: string | null) => act((d) => workflowApi.fallback(d, step, fb)),
    saveParams: (step: string, params: Record<string, unknown>) => act((d) => workflowApi.saveParams(d, step, params)),
    /** Close the project. Its folder — data, notebook, report — stays on disk. */
    close: async () => {
      try { await workflowApi.close(); } catch { /* engine down: closing locally is enough */ }
      const s = useWorkflowStore.getState();
      s.setWorkDir(null);
      s.setView(null);
      s.setFocus(null);
      s.setTask(null);
    },
  };
}

export type WorkflowHandle = ReturnType<typeof useWorkflow>;
