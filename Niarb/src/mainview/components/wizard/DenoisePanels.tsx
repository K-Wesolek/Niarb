import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { OutlierExplanations } from '../denoising/OutlierExplanations';
import type { OutlierFrame } from '../../types';
import { workflowApi, type DetectPreview, type PipelineView, type StepRecord } from '../../services/workflowApi';
import { t as tt, tb } from '../../i18n';

/** What denoising up to this step will spend, before it runs (spec §6.10). */
export function DofSummary({ view, d1: d1in, d2: d2in, d3: d3in, preview, upTo = 'd3' }: {
  view: PipelineView;
  d1: Record<string, unknown>;
  d2: Record<string, unknown>;
  d3: Record<string, unknown>;
  preview: DetectPreview | null;
  upTo?: string;
}) {
  // Each step adds to the earlier ones that were run (or is being set up now).
  const ran = (id: string) => view.steps.find((s) => s.id === id)?.state === 'done';
  const d1 = upTo === 'd1' || ran('d1') ? d1in : {};
  const d2 = upTo === 'd2' || (upTo === 'd3' && ran('d2')) ? d2in : { ...d2in, enabled: false };
  const d3 = upTo === 'd3' ? d3in : { ...d3in, enabled: false };
  const hasMotion = !!view.artifacts.motion_tsv?.exists;
  const regressors =
    (d1.motion && hasMotion ? 6 : 0) + (d1.motion_derivatives && hasMotion ? 6 : 0) +
    (d1.wm_csf ? 2 : 0) + Number(d1.compcor_n || 0) + (d1.global_signal ? 1 : 0);
  const n = preview?.n_volumes ?? null;
  const tr = preview?.tr_s ?? null;
  const censored = d3.enabled && d3.policy === 'censor' ? preview?.n_flagged ?? 0 : 0;
  const spikes = d3.enabled && d3.policy === 'spike_regress' ? preview?.n_flagged ?? 0 : 0;
  let band = 1;
  if (d2.enabled && tr) {
    const nyq = 0.5 / tr;
    band = Math.max(0, Math.min(1, (Math.min(Number(d2.high_hz), nyq) - Number(d2.low_hz)) / nyq));
  }
  const tdof = n !== null ? Math.max(0, (n - censored - regressors - spikes - 1) * band) : null;
  const minutes = n !== null && tr ? ((n - censored) * tr) / 60 : null;
  const cell = (label: string, value: string, sub: string, tone = 'text-ink') => (
    <div className="rounded-lg border border-line bg-surface-2 px-3 py-2">
      <div className="text-[11px] text-ink-muted">{label}</div>
      <div className={`text-lg font-semibold tabular-nums ${tone}`}>{value}</div>
      <div className="text-[11px] text-ink-muted leading-snug">{sub}</div>
    </div>
  );
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
      {cell(tt('Regressors'), String(regressors + spikes), tt('each costs one degree of freedom'))}
      {cell(tt('Band kept'), `${Math.round(band * 100)}%`, d2.enabled ? tt('{lo}–{hi} Hz of the spectrum', { lo: String(d2.low_hz), hi: String(d2.high_hz) }) : tt('no band-pass'))}
      {cell(tt('Volumes removed'), n !== null ? `${censored} / ${n}` : '—', d3.policy === 'censor' ? tt('censored by scrubbing') : tt('kept (not censored)'))}
      {cell(tt('Degrees of freedom left'), tdof !== null ? tdof.toFixed(0) : '—',
        minutes !== null ? tt('{min} min of data · want ≥ 50 and ≥ 5 min', { min: minutes.toFixed(1) }) : tt('run the scrubbing preview'),
        tdof !== null && tdof < 30 ? 'text-signal-neg' : tdof !== null && tdof < 50 ? 'text-signal-warn' : 'text-ink')}
    </div>
  );
}

/** Band-pass arithmetic in words (spec §6.10 D2). */
export function BandInfo({ d2, tr, n }: { d2: Record<string, unknown>; tr: number | null; n: number | null }) {
  if (!tr) return <p className="text-xs text-ink-muted">{tt('The repetition time is read from the header when the scrubbing preview loads.')}</p>;
  const nyq = 0.5 / tr;
  const hi = Number(d2.high_hz), lo = Number(d2.low_hz);
  const bad = hi >= nyq ? tt('The low-pass {hi} Hz is at or above Nyquist ({nyq} Hz) for TR {tr} s — Niarb will refuse to run it.', { hi, nyq: nyq.toFixed(3), tr }) : lo >= hi ? tt('The high-pass must be below the low-pass.') : null;
  return (
    <div className="text-xs text-ink-muted space-y-1">
      <div className="relative h-6 rounded bg-surface-3" aria-hidden>
        <div className="absolute inset-y-0 bg-accent/30 rounded" style={{ left: `${(100 * lo) / nyq}%`, width: `${Math.max(0, (100 * (Math.min(hi, nyq) - lo)) / nyq)}%` }} />
        <span className="absolute left-1 top-1 text-[11px]">{tt('0 Hz · drift')}</span>
        <span className="absolute right-1 top-1 text-[11px]">{tt('Nyquist {nyq} Hz · breathing, heartbeat (aliased)', { nyq: nyq.toFixed(3) })}</span>
      </div>
      <p>
        {tt('At TR {tr} s the highest frequency you can see is {nyq} Hz. This band keeps about {pct}% of the spectrum', { tr, nyq: nyq.toFixed(3), pct: Math.round((100 * Math.max(0, Math.min(hi, nyq) - lo)) / nyq) })}
        {n ? tt(' — roughly {v} of {n} independent samples.', { v: Math.round(2 * n * tr * Math.max(0, Math.min(hi, nyq) - lo)), n }) : '.'}
      </p>
      {bad && <p className="text-signal-neg">{bad}</p>}
    </div>
  );
}

/** D3: FD and std-DVARS with thresholds, computed before running. */
export function ScrubPreview({ workDir, d3, onPreview }: {
  workDir: string;
  d3: Record<string, unknown>;
  onPreview: (p: DetectPreview | null) => void;
}) {
  const [data, setData] = useState<DetectPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const key = JSON.stringify([d3.fd_thresh_mm, d3.std_dvars_thresh, d3.gs_z_thresh, d3.enabled]);
  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(async () => {
      setBusy(true);
      setErr(null);
      try {
        const p = await workflowApi.detectPreview(workDir, d3);
        if (!cancelled) { setData(p); onPreview(p); }
      } catch (e) {
        if (!cancelled) { setErr(e instanceof Error ? e.message : String(e)); onPreview(null); }
      } finally {
        if (!cancelled) setBusy(false);
      }
    }, 350);
    return () => { cancelled = true; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workDir, key]);

  const rows = useMemo(() => data ? data.std_dvars.map((d, i) => ({ v: i, fd: data.fd_mm[i], dv: d })) : [], [data]);
  const flagged = new Set(data?.flagged ?? []);
  if (err) return <p className="text-sm text-signal-neg">{err}</p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-ink-muted"><Loader2 size={14} className="animate-spin motion-reduce:animate-none" /> {tt('Measuring every volume…')}</p>;
  const chart = (key: 'fd' | 'dv', label: string, thr: number | null | undefined) => (
    <div className="h-36 text-ink">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 6, right: 12, bottom: 4, left: 0 }} syncId="scrub">
          <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.12} />
          <XAxis dataKey="v" tick={{ fontSize: 10, fill: 'currentColor' }} />
          <YAxis tick={{ fontSize: 10, fill: 'currentColor' }} width={38} label={{ value: label, angle: -90, position: 'insideLeft', fontSize: 10, fill: 'currentColor' }} />
          <Tooltip contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)', fontSize: 11 }}
            labelFormatter={(v) => (flagged.has(Number(v)) ? tt('volume {v} — flagged', { v }) : tt('volume {v}', { v }))} />
          {[...flagged].slice(0, 200).map((t) => (
            <ReferenceArea key={t} x1={t - 0.5} x2={t + 0.5} fill="var(--signal-neg)" fillOpacity={0.15} ifOverflow="hidden" />
          ))}
          {thr != null && <ReferenceLine y={thr} stroke="var(--signal-neg)" strokeDasharray="4 3" label={{ value: tt('limit {thr}', { thr }), fontSize: 10, fill: 'currentColor', position: 'right' }} />}
          <Line type="monotone" dataKey={key} stroke="var(--accent)" dot={false} strokeWidth={1.4} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
  return (
    <div className="space-y-2">
      <p className="text-sm text-ink">
        {busy && <Loader2 size={12} className="inline animate-spin motion-reduce:animate-none mr-1" />}
        {tt('{n} of {total} volumes ({pct}%) would be flagged →', { n: data.n_flagged, total: data.n_volumes, pct: data.pct_flagged })}{' '}
        {tt('{min} min of data left', { min: data.clean_minutes.toFixed(1) })}
        {data.clean_minutes < 4 && <span className="text-signal-neg"> {tt('(below the 4-minute minimum, Parkes et al., 2018)')}</span>}.
      </p>
      {data.fd_available ? chart('fd', 'FD (mm)', d3.fd_thresh_mm as number | null) : (
        <p className="text-xs text-ink-muted">{tt('No motion parameters yet — run F1 Realignment to judge volumes by head motion too.')}</p>
      )}
      {chart('dv', 'std-DVARS', d3.std_dvars_thresh as number | null)}
      <p className="text-[11px] text-ink-muted">{tt('Shaded columns are the volumes that cross a dashed line. Both traces share the volume axis, so a motion peak and an intensity jump at the same moment line up.')}</p>
    </div>
  );
}

/** D3: the summary, the over-denoising check and why each volume went. */
export function ScrubReview({ record }: { record: StepRecord }) {
  const m = record.metrics as Record<string, number | string | string[] | null>;
  const qm = (record.qc?.metrics || {}) as Record<string, number>;
  const cols = (m.confound_columns as string[]) || [];
  const flags: string[] = [];
  if (cols.includes('global_signal')) flags.push(tt('global signal regression is on'));
  if (typeof m.n_volumes === 'number' && cols.length > (m.n_volumes as number) / 10) flags.push(tt('{n} regressors is more than a tenth of {total} volumes', { n: cols.length, total: m.n_volumes as number }));
  if (typeof m.tdof_remaining === 'number' && (m.tdof_remaining as number) < 30) flags.push(tt('only {n} temporal degrees of freedom remain', { n: m.tdof_remaining as number }));
  if (typeof m.variance_reduction_pct === 'number' && (m.variance_reduction_pct as number) > 90) flags.push(tt('{pct}% of the variance was removed', { pct: m.variance_reduction_pct as number }));
  if (typeof qm.fc_mean_after === 'number' && qm.fc_mean_after < -0.05) flags.push(tt('mean voxel-to-voxel correlation is {r} (below zero)', { r: qm.fc_mean_after }));
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-sm">
        {([
          [tt('Volumes scrubbed'), `${m.n_flagged ?? 0} (${m.pct_flagged ?? 0}%)`],
          [tt('Clean data'), `${m.clean_minutes ?? '—'} min`],
          [tt('Degrees of freedom left'), `${m.tdof_remaining ?? '—'}`],
          [tt('Variance removed (info)'), `${m.variance_reduction_pct ?? '—'}%`],
          [tt('Regressors'), cols.length ? cols.filter((c) => !c.startsWith('spike_')).join(', ') : tt('none')],
          [tt('Band'), Array.isArray(m.band_hz) ? `${(m.band_hz as unknown as number[]).join('–')} Hz` : tt('none')],
          [tt('Mean FC before → after'), qm.fc_mean_before !== undefined ? `${qm.fc_mean_before} → ${qm.fc_mean_after}` : '—'],
          [tt('tSNR before → after'), `${m.tsnr_before ?? '—'} → ${m.tsnr_after ?? '—'}`],
        ] as const).map(([k, v]) => (
          <div key={k} className="rounded-lg border border-line bg-surface-2 px-3 py-2">
            <div className="text-[11px] text-ink-muted">{k}</div>
            <div className="text-sm text-ink tabular-nums break-words">{v}</div>
          </div>
        ))}
      </div>
      {flags.length > 0 && (
        <div className="rounded-xl border border-signal-warn bg-signal-warn-soft p-3 text-sm text-ink">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle size={15} className="text-signal-warn" /> {tt('Possible over-denoising')}</p>
          <ul className="mt-1 list-disc pl-5 text-ink-muted">{flags.map((f) => <li key={f}>{f}</li>)}</ul>
          <p className="mt-1 text-xs text-ink-muted">{tt('Denoising can be too strong as easily as too weak. Every removed component takes some real variability with it (Morfini et al., 2023).')}</p>
        </div>
      )}
      {record.refusal && <p className="text-sm text-signal-neg">{tb(record.refusal)}</p>}
      {record.outliers && record.outliers.length > 0 && (
        <OutlierExplanations outliers={record.outliers as unknown as OutlierFrame[]} nVolumes={m.n_volumes as number} />
      )}
    </div>
  );
}
