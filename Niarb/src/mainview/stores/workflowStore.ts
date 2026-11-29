import { useEffect } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { workflowApi, type PipelineView, type WorkflowTask } from '../services/workflowApi';
import { useUiStateStore } from './uiStateStore';
import { syncProjectFiles } from '../services/projectFiles';
import { t as tr } from '../i18n';
import { VERDICT_COPY, type VerdictKey } from '../components/wizard/wizardCopy';

/**
 * The open project (working folder) and its pipeline, shared by every page.
 *
 * The manifest in the working folder is the single source of truth; this
 * store only remembers WHICH folder is open and which step is focused, keeps
 * the latest derived view, and follows a running step. Polling happens once,
 * in <App/> (`useWorkflowSync`), so the sidebar shows a running step's
 * progress whichever page is open.
 */
interface WorkflowState {
  workDir: string | null;
  focus: string | null;
  view: PipelineView | null;
  task: WorkflowTask | null;
  error: string | null;
  loading: boolean;
  announce: string;
  setWorkDir: (dir: string | null) => void;
  setFocus: (id: string | null) => void;
  setView: (v: PipelineView | null) => void;
  setTask: (t: WorkflowTask | null) => void;
  setError: (e: string | null) => void;
  setLoading: (b: boolean) => void;
  setAnnounce: (s: string) => void;
}

// Older builds kept these in the generic UI-state store.
const legacy = () => {
  try {
    const v = useUiStateStore.getState().values;
    return { workDir: (v['wizard.workDir'] as string | null) ?? null, focus: (v['wizard.focus'] as string | null) ?? null };
  } catch {
    return { workDir: null, focus: null };
  }
};

export const useWorkflowStore = create<WorkflowState>()(
  persist(
    (set) => ({
      ...legacy(),
      view: null,
      task: null,
      error: null,
      loading: false,
      announce: '',
      setWorkDir: (workDir) => set({ workDir, view: workDir ? null : null, error: null }),
      setFocus: (focus) => set({ focus }),
      setView: (view) => set({ view }),
      setTask: (task) => set({ task }),
      setError: (error) => set({ error }),
      setLoading: (loading) => set({ loading }),
      setAnnounce: (announce) => set({ announce }),
    }),
    {
      name: 'niarb-workflow',
      version: 1,
      partialize: (s) => ({ workDir: s.workDir, focus: s.focus }),
    },
  ),
);

/** Re-read the derived view of the open project. */
export async function refreshWorkflow(dir?: string | null): Promise<PipelineView | null> {
  const st = useWorkflowStore.getState();
  const d = dir ?? st.workDir;
  if (!d) return null;
  try {
    const v = await workflowApi.state(d);
    if (useWorkflowStore.getState().workDir === d) {
      st.setView(v);
      st.setError(null);
      // The project's scans and outputs belong in the file list too, also
      // when the project was reopened from a previous session.
      syncProjectFiles(v);
    }
    return v;
  } catch (e) {
    st.setError(e instanceof Error ? e.message : String(e));
    return null;
  }
}

/** Mounted once in <App/>: loads the open project and follows a running step. */
export function useWorkflowSync(engineUp: boolean) {
  const workDir = useWorkflowStore((s) => s.workDir);
  const runningTask = useWorkflowStore((s) => s.view?.running?.task_id ?? null);

  useEffect(() => {
    const st = useWorkflowStore.getState();
    if (!workDir) {
      st.setView(null);
      return;
    }
    if (!engineUp) return;
    st.setLoading(true);
    refreshWorkflow(workDir).finally(() => useWorkflowStore.getState().setLoading(false));
  }, [workDir, engineUp]);

  useEffect(() => {
    const st = useWorkflowStore.getState();
    if (!runningTask) {
      st.setTask(null);
      return;
    }
    let cancelled = false;
    let busy = false;
    const tick = async () => {
      if (busy || cancelled) return;
      busy = true;
      try {
        const t = await workflowApi.task(runningTask);
        if (cancelled) return;
        useWorkflowStore.getState().setTask(t);
        if (t.status !== 'running') {
          const v = await refreshWorkflow();
          const s = v?.steps.find((x) => x.id === t.step);
          useWorkflowStore.getState().setAnnounce(
            t.status === 'completed'
              ? tr('{title} finished. Quality: {verdict}.', {
                  title: tr(s?.title ?? t.step),
                  verdict: (VERDICT_COPY[(s?.verdict ?? 'none') as VerdictKey]?.label ?? s?.verdict ?? '').toLowerCase(),
                })
              : tr(t.skipped ? '{title} was not run: {msg}' : '{title} stopped with an error: {msg}', {
                  title: tr(s?.title ?? t.step),
                  msg: tr(t.message ?? ''),
                }),
          );
        }
      } catch {
        // The engine restarted and forgot the task: the manifest still says
        // "running". Refresh so the UI can offer a re-run instead of spinning.
        const v = await refreshWorkflow();
        if (v?.running?.task_id === runningTask) {
          useWorkflowStore.getState().setTask({
            status: 'failed', progress: 1, step: v.running.step,
            message: tr('Niarb lost track of this run (the analysis engine restarted). Files already written are kept in output/.'),
          });
        }
      } finally {
        busy = false;
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [runningTask]);
}
