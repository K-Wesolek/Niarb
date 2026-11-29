import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Copy, ExternalLink, Eye, FolderOpen, Loader2, Target } from 'lucide-react';
import { api } from '../../services/api';
import { workflowApi, type PipelineView, type SeedMapResult, type SeedPreset } from '../../services/workflowApi';
import { usePersistentState } from '../../stores/uiStateStore';
import { STATE_LABEL, STEP_COPY, VERDICT_COPY, basename } from './wizardCopy';
import { openInViewer } from './viewerBridge';
import { nodeTone } from './PipelineMap';
import { verdictHeadline } from './QcSection';
import { t as tr, tb } from '../../i18n';

const num = (v: unknown, d = 2) => (typeof v === 'number' ? v.toFixed(d) : '—');

/** Methods paragraph, built by the engine only from what was recorded (spec §7.2). */
export function methodsText(view: PipelineView): string {
  return view.methods ?? '';
}

function SeedMapCard({ view }: { view: PipelineView }) {
  const input = view.artifacts.bold_nr?.path ?? view.artifacts.bold_sm?.path ?? view.artifacts.bold_mni?.path ?? null;
  const inMni = !!(view.artifacts.bold_nr || view.artifacts.bold_mni);
  const [presets, setPresets] = useState<Record<string, SeedPreset>>({});
  const [preset, setPreset] = usePersistentState('wizard.seed.preset', 'pcc');
  const [xyz, setXyz] = usePersistentState<number[]>('wizard.seed.xyz', [0, -52, 18]);
  const [radius, setRadius] = usePersistentState('wizard.seed.radius', 6);
  const [thr, setThr] = usePersistentState('wizard.seed.thr', 0.3);
  const [res, setRes] = useState<SeedMapResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { workflowApi.seedPresets().then((r) => setPresets(r.presets)).catch(() => undefined); }, []);

  const runIt = async () => {
    if (!input) return;
    setBusy(true); setErr(null);
    try {
      setRes(await workflowApi.seedMap({ file_path: input, seed_mni: xyz, radius_mm: radius, r_threshold: thr,
        label: preset !== 'custom' ? preset : `mni_${xyz.join('_')}`,
        mask_path: view.artifacts.mask_mni?.path }));
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  return (
    <section className="rounded-xl border border-line bg-surface-2 p-4 space-y-3" aria-labelledby="seed-h">
      <h3 id="seed-h" className="flex items-center gap-2 text-base font-semibold text-ink"><Target size={16} className="text-accent" /> {tr('Build a seed map')}</h3>
      <p className="text-sm text-ink-muted">
        {tr('Take the time series of a seed and correlate it with every voxel. The map is descriptive — it inherits every choice above — and a map and its threshold are one finding, so both are recorded together.')}
      </p>
      {!input ? <p className="text-sm text-ink">{tr('Run the functional path (and ideally denoising) first.')}</p> : (
        <>
          <p className="text-xs text-ink-muted">{tr('On')}{' '}<span className="font-mono">{basename(input)}</span>{!inMni && tr(' — not in MNI space, so MNI coordinates will not point at the named region.')}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm text-ink">{tr('Seed')}
              <select value={preset} onChange={(e) => { setPreset(e.target.value); const pr = presets[e.target.value]; if (pr) setXyz(pr.mni); }}
                className="ml-2 rounded-token border border-line bg-surface px-2 py-1 text-sm">
                {Object.entries(presets).map(([k, v]) => <option key={k} value={k}>{tb(v.label)}</option>)}
                <option value="custom">{tr('Custom MNI coordinate')}</option>
              </select>
            </label>
            {(['x', 'y', 'z'] as const).map((a, i) => (
              <label key={a} className="text-sm text-ink">{a}
                <input type="number" value={xyz[i]} onChange={(e) => { const n = [...xyz]; n[i] = Number(e.target.value); setXyz(n); setPreset('custom'); }}
                  className="ml-1 w-16 rounded-token border border-line bg-surface px-1.5 py-1 text-right font-mono text-sm" />
              </label>
            ))}
            <label className="text-sm text-ink">{tr('radius')}
              <input type="number" min={2} max={15} value={radius} onChange={(e) => setRadius(Number(e.target.value))}
                className="ml-1 w-14 rounded-token border border-line bg-surface px-1.5 py-1 text-right font-mono text-sm" /> {tr('mm')}
            </label>
            <label className="text-sm text-ink">{tr('show |r| ≥')}
              <input type="number" min={0} max={0.9} step={0.05} value={thr} onChange={(e) => setThr(Number(e.target.value))}
                className="ml-1 w-16 rounded-token border border-line bg-surface px-1.5 py-1 text-right font-mono text-sm" />
            </label>
            <button onClick={runIt} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm text-on-accent disabled:opacity-40">
              {busy ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" /> : <Target size={14} />} {tr('Compute the map')}
            </button>
          </div>
          {presets[preset] && <p className="text-[11px] text-ink-muted">{tb(presets[preset].ref)}</p>}
          {err && <p className="text-sm text-signal-neg">{err}</p>}
          {res && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {res.figures.map((f) => (
                  <figure key={f.url} className="rounded-lg border border-line bg-white p-1">
                    <img src={workflowApi.plotUrl(f.url)} alt={tb(f.caption)} className="w-full" />
                    <figcaption className="px-1 py-1 text-[11px] text-ink-muted bg-surface-2">{tb(f.caption)}</figcaption>
                  </figure>
                ))}
              </div>
              <table className="text-xs">
                <tbody>
                  {([
                    [tr('Seed'), tr('{desc} — {n} voxels', { desc: tb(res.seed.description), n: res.n_seed_voxels })],
                    [tr('Volumes / effective samples'), tr('{n} / {eff} (autocorrelation lowers the independent samples)', { n: res.stats.n_volumes, eff: res.stats.n_eff })],
                    [tr('Peak r outside the seed'), tr('{r} at MNI ({xyz})', { r: res.stats.r_peak, xyz: res.stats.peak_mni.join(', ') })],
                    [tr('Voxels with |r| ≥ {thr}', { thr: res.stats.r_threshold }), String(res.stats.n_abs_r_ge_thr)],
                    [tr('p < 0.001 uncorrected'), tr('{n} voxels (|r| ≥ {r})', { n: res.stats.n_p001, r: res.stats.r_equiv_p001 })],
                    ['FDR q < 0.05', res.stats.z_fdr05 ? tr('{n} voxels (|r| ≥ {r})', { n: res.stats.n_fdr05, r: res.stats.r_equiv_fdr05 }) : tr('no voxel survives')],
                  ] as const).map(([k, v]) => (
                    <tr key={k} className="border-b border-line-soft"><td className="py-1 pr-4 text-ink-muted">{k}</td><td className="py-1 font-mono text-ink">{v}</td></tr>
                  ))}
                </tbody>
              </table>
              <button
                onClick={() => openInViewer(view.artifacts.t1_mni?.path ?? input, 'seed_map', [
                  { path: res.maps.r, kind: 'statmap', label: tr('seed r (|r| ≥ {thr})', { thr }), threshold: { min: thr, max: 1 } },
                  { path: res.maps.seed_mask, kind: 'mask', label: tr('seed') },
                ])}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface-3"
              >
                <ExternalLink size={14} /> {tr('Open the map in the viewer (threshold adjustable there)')}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function PipelineReport({ view, onFocus }: { view: PipelineView; onFocus: (id: string) => void }) {
  const [copied, setCopied] = useState(false);
  const [frame, setFrame] = useState(0);
  const steps = view.steps.filter((s) => s.state !== 'not_applicable');
  const attention = steps.filter((s) => ['warn', 'fail', 'review'].includes(s.verdict ?? '') && s.state === 'done' || ['stale', 'failed', 'locked', 'ready'].includes(s.state));
  const film = steps.filter((s) => s.record?.compare?.after);
  const methods = useMemo(() => methodsText(view), [view]);
  const by = Object.fromEntries(view.steps.map((s) => [s.id, s.record?.metrics ?? {}])) as Record<string, Record<string, unknown>>;
  const lastD = (['d3', 'd2', 'd1'] as const).find((d) => view.steps.find((s) => s.id === d)?.state === 'done');
  const dn = lastD ? by[lastD] : undefined;
  const cur = film[Math.min(frame, Math.max(0, film.length - 1))];

  return (
    <article className="mx-auto max-w-5xl space-y-6 pb-10">
      <header>
        <h2 className="text-xl font-semibold text-ink">{tr('Pipeline report')}</h2>
        <p className="mt-1 text-sm text-ink-muted">
          {tr('{pass} pass · {warn} warnings · {fail} fail · {review} awaiting your visual check · {skipped} skipped · {stale} stale', {
            pass: view.summary.pass ?? 0, warn: view.summary.warn ?? 0, fail: view.summary.fail ?? 0,
            review: view.summary.review ?? 0, skipped: view.summary.skipped ?? 0, stale: view.summary.stale ?? 0,
          })}{' — '}<span className="font-mono">{view.work_dir}</span>
        </p>
      </header>

      {attention.length > 0 && (
        <section className="rounded-xl border border-signal-warn bg-signal-warn-soft p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ink"><AlertTriangle size={15} className="text-signal-warn" /> {tr('Needs attention')}</h3>
          <ul className="mt-1 space-y-0.5 text-sm">
            {attention.map((s) => (
              <li key={s.id}>
                <button onClick={() => onFocus(s.id)} className="text-left text-ink hover:underline">
                  <span className="font-mono text-ink-muted">{s.id.toUpperCase()}</span> {STEP_COPY[s.id]?.short} — {s.state === 'done' ? VERDICT_COPY[s.verdict ?? 'none'].label.toLowerCase() : STATE_LABEL[s.state] ?? s.state}
                  {s.record?.qc?.verdict?.headline && s.state === 'done' ? `: ${verdictHeadline(s.record.qc.verdict)}` : ''}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {([
          [tr('Brain volume'), `${num(by.s2?.brain_volume_ml, 0)} ml`],
          [tr('T1 ↔ MNI overlap (Dice)'), num(by.s4?.dice_with_mni_mask_after)],
          [tr('BOLD ↔ MNI overlap (Dice)'), num(by.f3?.dice_with_mni_mask_after)],
          [tr('Mean FD'), `${num(by.f1?.mean_fd_mm)} mm`],
          [tr('Volumes scrubbed'), `${by.d3?.pct_flagged ?? '—'}%`],
          [tr('Clean data'), `${dn?.clean_minutes ?? '—'} min`],
          [tr('Degrees of freedom left'), `${dn?.tdof_remaining ?? '—'}`],
          [tr('tSNR before → after denoising'), `${dn?.tsnr_before ?? '—'} → ${dn?.tsnr_after ?? '—'}`],
        ] as const).map(([k, v]) => (
          <div key={k} className="rounded-lg border border-line bg-surface-2 px-3 py-2">
            <div className="text-[11px] text-ink-muted">{k}</div>
            <div className="text-base font-semibold tabular-nums text-ink">{v}</div>
          </div>
        ))}
      </section>

      {film.length > 0 && cur && (
        <section aria-labelledby="film-h" className="space-y-2">
          <h3 id="film-h" className="text-sm font-semibold text-ink">{tr('How the data evolved, step by step')}</h3>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {film.map((s, i) => {
              const t = nodeTone(s);
              return (
                <button key={s.id} onClick={() => setFrame(i)} aria-pressed={i === frame}
                  className={`shrink-0 rounded-lg border p-1 ${i === frame ? 'border-accent' : 'border-line'}`}>
                  <img src={workflowApi.imageUrl(s.record!.compare.after!)} alt="" className="h-12 w-36 object-cover rounded bg-viewer-bg" />
                  <span className="mt-0.5 flex items-center gap-1 text-[11px] text-ink"><t.icon size={10} className={t.cls} /> {s.id.toUpperCase()} {STEP_COPY[s.id]?.short}</span>
                </button>
              );
            })}
          </div>
          <input type="range" min={0} max={film.length - 1} value={frame} onChange={(e) => setFrame(Number(e.target.value))}
            className="w-full accent-accent" aria-label={tr('Scrub through the pipeline')} />
          <figure>
            <img src={workflowApi.imageUrl(cur.record!.compare.after!)} alt={tr('{title} output', { title: tb(cur.title) })} className="w-full rounded-lg bg-viewer-bg" />
            <figcaption className="mt-1 text-sm text-ink"><b>{cur.id.toUpperCase()} · {tb(cur.title)}.</b> <span className="text-ink-muted">{STEP_COPY[cur.id]?.shouldHappen}</span></figcaption>
          </figure>
        </section>
      )}

      <SeedMapCard view={view} />

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink">{tr('Methods paragraph')}</h3>
          <button onClick={() => { navigator.clipboard?.writeText(methods); setCopied(true); window.setTimeout(() => setCopied(false), 1500); }}
            className="inline-flex items-center gap-1 text-xs text-accent-text hover:underline">
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? tr('Copied') : tr('Copy')}
          </button>
        </div>
        <p className="rounded-lg border border-line bg-surface-2 p-3 text-sm leading-relaxed text-ink">{methods}</p>
        <p className="text-[11px] text-ink-muted">{tr('Built only from what was recorded. Every step, figure, verdict, skip and override is also in the Notebook.')}</p>
      </section>

      <section className="space-y-1">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink">{tr('Files in output/')}</h3>
          <button onClick={() => void api.showInFolder(`${view.work_dir}/output`)} className="inline-flex items-center gap-1 text-xs text-accent-text hover:underline"><FolderOpen size={12} /> {tr('Show the folder')}</button>
        </div>
        <ul className="divide-y divide-line-soft rounded-lg border border-line bg-surface-2 text-xs">
          {Object.entries(view.artifacts).filter(([k, a]) => a.step !== 'start' && k !== 'bold_nr').map(([k, a]) => (
            <li key={k} className="flex items-center gap-2 px-3 py-1">
              <span className="w-44 shrink-0 text-ink-muted">{tb(a.label)}</span>
              <button onClick={() => void api.showInFolder(a.path)} title={tr('{path} — show in folder', { path: a.path })}
                className="min-w-0 flex-1 truncate text-left font-mono text-ink hover:underline">{basename(a.path)}</button>
              {a.path.endsWith('.nii.gz') && (
                <button onClick={() => void openInViewer(a.path, a.step)} aria-label={tr('Open {v} in the viewer', { v: basename(a.path) })} title={tr('Open in the viewer')}
                  className="rounded p-1 text-ink-muted hover:bg-accent-soft hover:text-accent-text"><Eye size={14} /></button>
              )}
              <button onClick={() => void api.showInFolder(a.path)} aria-label={tr('Show {v} in its folder', { v: basename(a.path) })} title={tr('Show in folder')}
                className="rounded p-1 text-ink-muted hover:bg-surface-3 hover:text-ink"><FolderOpen size={14} /></button>
            </li>
          ))}
        </ul>
      </section>
    </article>
  );
}
