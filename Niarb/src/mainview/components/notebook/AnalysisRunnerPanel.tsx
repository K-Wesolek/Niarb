import { useEffect, useRef, useState } from 'react';
import { Play, Info, AlertTriangle, Loader2, CheckCircle2 } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { api } from '../../services/api';
import { getCachedFile } from '../../services/fileCache';
import { qcPlotUrl, formatMetric } from '../preprocessing/QcPanel';
import { ANALYSES, ATLAS_HELP, type AnalysisSpec } from './analysisCatalog';

/**
 * Run a first-level analysis (TASKS P3-4).
 *
 * Replaces the old six-step Analysis wizard. Everything it offers is something
 * the backend can actually execute; the result is recorded into the session, so
 * it appears in the Report tab with the exact library call that produced it.
 */
export function AnalysisRunnerPanel({ onRecorded }: { onRecorded: () => void }) {
  const { dataset, updateFile, addNotification, backendStatus } = useAppStore();
  const files = dataset?.files || [];

  const [specId, setSpecId] = useState<AnalysisSpec['id']>('correlation');
  const spec = ANALYSES.find((a) => a.id === specId)!;

  const [atlas, setAtlas] = useState('harvard_oxford');
  const [atlases, setAtlases] = useState<Array<{ id: string; name: string; region_count: number }>>([]);
  const [params, setParams] = useState<Record<string, string | number>>(() =>
    Object.fromEntries(ANALYSES[0].params.map((p) => [p.key, p.default])),
  );
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setParams(Object.fromEntries(spec.params.map((p) => [p.key, p.default])));
  }, [specId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!backendStatus.connected) return;
    api.getAvailableAtlases()
      .then(setAtlases)
      .catch(() => setAtlases([]));
  }, [backendStatus.connected]);

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current); }, []);

  const run = async () => {
    setError(null);
    setResult(null);
    if (files.length === 0) {
      setError('No files loaded. Add data on the Setup page first.');
      return;
    }
    setRunning(true);
    try {
      setMessage('Making sure the backend can see your files…');
      const serverPaths: string[] = [];
      for (const f of files) {
        if (f.serverPath) {
          serverPaths.push(f.serverPath);
          continue;
        }
        const cached = getCachedFile(f.id);
        if (!cached) {
          throw new Error(
            `"${f.name}" is not in the cache any more. Re-add it on the Setup page.`,
          );
        }
        const up = await api.uploadFile(cached);
        serverPaths.push(up.path);
        updateFile(f.id, { serverPath: up.path } as never);
      }

      setMessage('Starting the analysis…');
      const { task_id } = await api.runAnalysis({
        goal: 'find_regions',
        algorithm: spec.id,
        parameters: { ...params, atlas } as Record<string, string | number | boolean>,
        dataset_files: serverPaths,
      });

      await new Promise<void>((resolve, reject) => {
        pollRef.current = setInterval(async () => {
          try {
            const st = await api.getAnalysisStatus(task_id);
            setMessage(st.message);
            if (st.status === 'completed') {
              clearInterval(pollRef.current!);
              pollRef.current = null;
              setResult(await api.getAnalysisResults(task_id));
              resolve();
            } else if (st.status === 'failed') {
              clearInterval(pollRef.current!);
              pollRef.current = null;
              reject(new Error(st.message || 'The analysis failed.'));
            }
          } catch (e) {
            clearInterval(pollRef.current!);
            pollRef.current = null;
            reject(e instanceof Error ? e : new Error('Lost contact with the backend.'));
          }
        }, 1200);
      });

      addNotification('success', `${spec.label} finished — see it in the Report tab.`);
      onRecorded();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The analysis failed.');
    } finally {
      setRunning(false);
      setMessage(null);
    }
  };

  const plots = (result?.plots as Array<{ name?: string; url?: string; title?: string }>) || [];
  const metrics = (result?.metrics as Record<string, unknown>) || {};

  return (
    <div className="max-w-3xl mx-auto px-2 pb-8 space-y-4">
      <div className="border border-line-soft rounded-token p-3">
        <label className="block text-xs font-semibold text-ink mb-2">Analysis</label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {ANALYSES.map((a) => (
            <button
              key={a.id}
              onClick={() => setSpecId(a.id)}
              className={`text-left px-3 py-2 rounded-token border text-xs ${
                a.id === specId
                  ? 'border-accent bg-accent-soft text-ink'
                  : 'border-line text-ink-muted hover:bg-surface-3'
              }`}
            >
              <span className="font-semibold block">{a.label}</span>
              <span className="text-[11px] text-ink-muted">{a.packageNote}</span>
            </button>
          ))}
        </div>
      </div>

      {/* The educational info panel CLAUDE.md §4.4 asks for. */}
      <div className="border border-line-soft rounded-token p-3 bg-surface-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-ink mb-1.5">
          <Info size={13} className="text-accent" /> What this actually does
        </p>
        <p className="text-xs text-ink leading-relaxed">{spec.whatItIs}</p>
        <p className="text-xs text-ink-muted leading-relaxed mt-1.5">{spec.whatYouGet}</p>
        <ul className="mt-2 space-y-1">
          {spec.limitations.map((l) => (
            <li key={l} className="flex items-start gap-1.5 text-[11px] text-ink-muted leading-relaxed">
              <AlertTriangle size={11} className="mt-0.5 shrink-0 text-signal-warn" />
              <span>{l}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="border border-line-soft rounded-token p-3 space-y-3">
        <div>
          <label className="block text-xs font-semibold text-ink mb-1">Atlas</label>
          <select
            value={atlas}
            onChange={(e) => setAtlas(e.target.value)}
            className="w-full bg-surface-2 border border-line rounded-token px-2 py-1.5 text-xs text-ink"
          >
            {atlases.length === 0 && <option value="harvard_oxford">Harvard-Oxford</option>}
            {atlases.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.region_count} regions)
              </option>
            ))}
          </select>
          <p className="text-[11px] text-ink-muted mt-1 leading-relaxed">{ATLAS_HELP}</p>
        </div>

        {spec.params.map((p) => (
          <div key={p.key}>
            <label className="block text-xs font-semibold text-ink mb-1">{p.label}</label>
            {p.type === 'select' ? (
              <>
                <select
                  value={String(params[p.key] ?? p.default)}
                  onChange={(e) => setParams((s) => ({ ...s, [p.key]: e.target.value }))}
                  className="w-full bg-surface-2 border border-line rounded-token px-2 py-1.5 text-xs text-ink"
                >
                  {p.options?.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                <p className="text-[11px] text-ink-muted mt-1 leading-relaxed">
                  {p.options?.find((o) => o.value === String(params[p.key]))?.help || p.help}
                </p>
              </>
            ) : (
              <>
                <input
                  type="number"
                  value={Number(params[p.key] ?? p.default)}
                  min={p.min}
                  max={p.max}
                  step={p.step}
                  onChange={(e) => setParams((s) => ({ ...s, [p.key]: Number(e.target.value) }))}
                  className="w-full bg-surface-2 border border-line rounded-token px-2 py-1.5 text-xs text-ink font-mono"
                />
                <p className="text-[11px] text-ink-muted mt-1 leading-relaxed">{p.help}</p>
              </>
            )}
          </div>
        ))}

        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-[11px] text-ink-muted">
            {files.length} file{files.length === 1 ? '' : 's'} loaded
          </span>
          <button
            onClick={run}
            disabled={running || !backendStatus.connected || files.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-token bg-accent text-white text-xs disabled:opacity-40"
          >
            {running ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
            {running ? 'Running…' : 'Run analysis'}
          </button>
        </div>

        {message && <p className="text-[11px] text-ink-muted">{message}</p>}
        {error && (
          <p className="flex items-start gap-1.5 text-[11px] text-signal-neg">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            {error}
          </p>
        )}
      </div>

      {result && (
        <div className="border border-line-soft rounded-token p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-ink mb-2">
            <CheckCircle2 size={13} className="text-signal-pos" /> Result
          </p>
          {Object.keys(metrics).length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2">
              {Object.entries(metrics).map(([k, v]) => (
                <span key={k} className="text-[11px] text-ink-muted">
                  {k.replace(/_/g, ' ')}{' '}
                  <span className="font-mono text-ink">{formatMetric(v)}</span>
                </span>
              ))}
            </div>
          )}
          {plots.map((p, i) => (
            <figure key={p.url || i} className="mt-2">
              {p.url && (
                <img
                  src={qcPlotUrl(p.url)}
                  alt={p.title || p.name || 'Analysis figure'}
                  className="max-w-full rounded-token border border-line-soft"
                />
              )}
              {(p.title || p.name) && (
                <figcaption className="text-[11px] text-ink-muted mt-1">
                  {p.title || p.name}
                </figcaption>
              )}
            </figure>
          ))}
          <p className="text-[11px] text-ink-muted mt-2 leading-relaxed">
            This run is now in the Report tab, together with the exact
            {' '}<span className="font-mono">{spec.packageNote}</span>{' '}
            call that produced it.
          </p>
        </div>
      )}
    </div>
  );
}
