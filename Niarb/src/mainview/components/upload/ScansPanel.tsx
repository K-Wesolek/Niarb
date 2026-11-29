import { useCallback, useRef, useState } from 'react';
import { Activity, Brain, Eye, FileText, FolderOpen, Loader2, Sparkles, Trash2, X } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { api, type SampleMeta } from '../../services/api';
import { loadNiftiFile } from '../../services/niftiLoader';
import { cacheFile, clearFileCache } from '../../services/fileCache';
import { ensureVolume } from '../../services/sessionRestore';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { describe, useScanInfo } from './scanInfo';
import type { DatasetFile } from '../../types';
import { t, tn } from '../../i18n';

const newId = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2, 11);
const isNifti = (n: string) => /\.nii(\.gz)?$/i.test(n);
const base = (p: string) => p.split(/[\\/]/).pop() || p;

interface Props {
  samples: SampleMeta[];
  /** Called with the T1 and BOLD paths of the bundled sample once loaded. */
  onSampleLoaded: (t1: string | null, bold: string | null) => void;
}

/** "Open scans": native picker (opened in place), drag-and-drop, or the bundled sample. */
export function ScansPanel({ samples, onSampleLoaded }: Props) {
  const { dataset, addFiles, removeFile, clearAllFiles, updateFile, setActiveVolume, setCurrentPage, addNotification, backendStatus } =
    useAppStore();
  const files = dataset?.files ?? [];
  const infos = useScanInfo(files.filter((f) => f.serverPath).map((f) => f.serverPath!));
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; name: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const openNative = async () => {
    setBusy('pick');
    try {
      const paths = await api.pickFiles();
      if (!paths.length) {
        // No native dialog (or cancelled): offer the in-window file chooser.
        if (!backendStatus.connected) inputRef.current?.click();
        return;
      }
      const known = new Set(files.map((f) => f.serverPath));
      const fresh: DatasetFile[] = paths.filter((p) => !known.has(p)).map((p) => ({
        id: newId(), name: base(p), path: base(p), size: 0, format: 'nifti', loaded: false, serverPath: p, origin: 'upload',
      }));
      addFiles(fresh);
      if (fresh.length) addNotification('success', tn(fresh.length, ['{n} scan opened (in place — nothing was copied).', '{n} scans opened (in place — nothing was copied).'], ['Otwarto {n} skan (w miejscu — niczego nie skopiowano).', 'Otwarto {n} skany (w miejscu — niczego nie skopiowano).', 'Otwarto {n} skanów (w miejscu — niczego nie skopiowano).']));
    } finally {
      setBusy(null);
    }
  };

  // Drag-and-drop: the browser does not reveal file paths, so these are copied
  // into Niarb's workspace (short names: 1_<name>).
  const copyIn = useCallback(async (list: File[]) => {
    const valid = list.filter((f) => isNifti(f.name));
    if (!valid.length) {
      addNotification('warning', t('Niarb opens NIfTI files (.nii, .nii.gz). DICOM? Convert it first with dcm2niix — see Resources.'));
      return;
    }
    const added: DatasetFile[] = [];
    for (let i = 0; i < valid.length; i++) {
      const file = valid[i];
      setProgress({ done: i, total: valid.length, name: file.name });
      const df: DatasetFile = { id: newId(), name: file.name, path: file.name, size: file.size, format: 'nifti', loaded: false, origin: 'upload' };
      cacheFile(df.id, file);
      try {
        df.volume = await loadNiftiFile(file);
        df.loaded = true;
      } catch {
        /* too large to preview in the window: still usable by the engine */
      }
      added.push(df);
      if (backendStatus.connected) {
        api.uploadFile(file).then((r) => updateFile(df.id, { serverPath: r.path })).catch(() => undefined);
      }
    }
    setProgress(null);
    addFiles(added);
    addNotification('success', tn(added.length, ['{n} scan added.', '{n} scans added.'], ['Dodano {n} skan.', 'Dodano {n} skany.', 'Dodano {n} skanów.']));
  }, [addFiles, addNotification, backendStatus.connected, updateFile]);

  const loadSample = async () => {
    const t1 = samples.find((s) => s.featured && s.stage === 'raw' && s.modality === 'structural');
    const bold = samples.find((s) => s.featured && s.stage === 'raw' && s.modality !== 'structural');
    setBusy('sample');
    try {
      const out: Record<string, string | null> = { t1: null, bold: null };
      for (const [k, s] of [['t1', t1], ['bold', bold]] as const) {
        if (!s) continue;
        const r = await api.loadSample(s.id);
        const id = useAppStore.getState().ensureServerFile({
          name: s.name, path: base(s.path), size: 0, format: 'nifti', serverPath: r.path, origin: 'sample',
        });
        out[k] = r.path;
        if (k === 't1') {
          const v = await ensureVolume(id);
          if (v && !useAppStore.getState().activeVolume) setActiveVolume(v, id);
        }
      }
      onSampleLoaded(out.t1, out.bold);
      addNotification('success', t('Sample loaded: one participant from OpenNeuro ds000003 (T1 + resting-state run).'));
    } catch (e) {
      addNotification('error', t('The sample could not be loaded: {msg}', { msg: e instanceof Error ? e.message : t('unknown error') }));
    } finally {
      setBusy(null);
    }
  };

  const preview = async (f: DatasetFile) => {
    const v = await ensureVolume(f.id);
    if (v || f.volume) {
      setActiveVolume((v ?? f.volume)!, f.id);
      setCurrentPage('visualization');
    } else {
      addNotification('error', t('{name} could not be opened.', { name: f.name }));
    }
  };

  const hasSample = samples.some((s) => s.featured && s.stage === 'raw');

  return (
    <section aria-labelledby="scans-h" className="rounded-xl border border-line bg-surface-2">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <div>
          <h3 id="scans-h" className="text-sm font-semibold text-ink">{t('Scans')}</h3>
          <p className="text-xs text-ink-muted">{t('Opened where they are on disk. Niarb never changes them.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasSample && (
            <button onClick={loadSample} disabled={!!busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface-3 disabled:opacity-50">
              {busy === 'sample' ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} className="text-accent" />}
              {t('Try the sample')}
            </button>
          )}
          <button onClick={openNative} disabled={!!busy || !backendStatus.connected}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-50">
            {busy === 'pick' ? <Loader2 size={14} className="animate-spin" /> : <FolderOpen size={14} />}
            {t('Open scans…')}
          </button>
        </div>
      </header>

      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); void copyIn(Array.from(e.dataTransfer.files)); }}
        className={`m-4 rounded-lg border-2 border-dashed px-4 py-4 text-center text-sm transition-colors ${dragging ? 'border-accent bg-accent-soft' : 'border-line'}`}
      >
        {progress ? (
          <div className="mx-auto max-w-sm">
            <div className="flex justify-between text-xs text-ink-muted">
              <span className="truncate">{t('Reading {name}', { name: progress.name })}</span>
              <span className="tabular-nums">{progress.done + 1} / {progress.total}</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-3">
              <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${((progress.done + 0.5) / progress.total) * 100}%` }} />
            </div>
          </div>
        ) : (
          <p className="text-ink-muted">
            {t('or drop NIfTI files here (.nii, .nii.gz) —')}{' '}
            <button onClick={() => inputRef.current?.click()} className="text-accent-text underline">{t('choose in this window')}</button>
            <input ref={inputRef} type="file" multiple accept=".nii,.nii.gz,.gz" className="hidden"
              onChange={(e) => { void copyIn(Array.from(e.target.files || [])); e.target.value = ''; }} />
          </p>
        )}
      </div>

      {files.length > 0 && (
        <>
          <ul className="divide-y divide-line-soft border-t border-line">
            {files.map((f) => {
              const info = f.serverPath ? infos[f.serverPath] : null;
              const Icon = info?.kind === 'bold' ? Activity : info?.kind === 't1' ? Brain : FileText;
              return (
                <li key={f.id} className="flex items-center gap-3 px-5 py-2.5">
                  <Icon size={17} className="shrink-0 text-accent" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-ink" title={f.serverPath ?? f.name}>{f.name}</p>
                    <p className="text-xs text-ink-muted">
                      {info ? describe(info) : f.serverPath ? t('Reading the header…') : t('Being copied into the workspace…')}
                      {f.origin === 'preprocessed' && f.sourceStep && <> · {f.sourceStep === 'input' ? t('project input copy') : t('output of {v}', { v: f.sourceStep.toUpperCase() })}</>}
                      {f.origin === 'sample' && <> · {t('bundled sample')}</>}
                    </p>
                  </div>
                  <button onClick={() => void preview(f)} aria-label={t('Open {name} in the viewer', { name: f.name })} title={t('Open in the viewer')}
                    className="rounded-lg p-1.5 text-ink-muted hover:bg-accent-soft hover:text-accent-text"><Eye size={16} /></button>
                  {f.serverPath && (
                    <button onClick={() => void api.showInFolder(f.serverPath!)} aria-label={t('Show {name} in its folder', { name: f.name })} title={t('Show in folder')}
                      className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-3 hover:text-ink"><FolderOpen size={16} /></button>
                  )}
                  <button onClick={() => removeFile(f.id)} aria-label={t('Remove {name} from this session', { name: f.name })} title={t('Remove from this session (the file stays on disk)')}
                    className="rounded-lg p-1.5 text-ink-muted hover:bg-signal-neg-soft hover:text-signal-neg"><X size={16} /></button>
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end border-t border-line px-5 py-2">
            <button onClick={() => setConfirmClear(true)} className="inline-flex items-center gap-1 text-xs text-ink-muted hover:text-signal-neg">
              <Trash2 size={12} /> {t('Remove all from this session')}
            </button>
          </div>
        </>
      )}
      <ConfirmDialog
        open={confirmClear}
        title={t('Remove all scans from this session?')}
        message={t('The list is emptied. Files on disk are not touched, and an open project keeps everything it wrote.')}
        confirmLabel={t('Remove all')}
        cancelLabel={t('Keep them')}
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => { setConfirmClear(false); clearAllFiles(); clearFileCache(); }}
      />
    </section>
  );
}
