import { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Activity, Play, Info, Loader2, X } from 'lucide-react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { api } from '../../services/api';
import { workflowApi, type SeedMapResult } from '../../services/workflowApi';
import { Term } from '../common/Term';
import { useAppStore } from '../../stores/appStore';
import { extractTimeseries } from '../../services/niftiLoader';
import type { NiftiVolume } from '../../types';
import { usePersistentState } from '../../stores/uiStateStore';
import { t, tb } from '../../i18n';

type Vox = { x: number; y: number; z: number };

interface Props {
  /** Server-side path of the loaded 4D file. */
  filePath: string;
  /** Live crosshair position (the voxel the user is pointing at). */
  crosshair: Vox;
  /** The parsed volume — voxel-vs-voxel reads from THIS (same source & scale as
   *  the small BOLD Signal chart under the viewer), for consistency. */
  volume?: NiftiVolume | null;
  /** Render the given NIfTI (server path) as a colored overlay on the brain. */
  onShowOverlay?: (serverPath: string, threshold?: number) => void;
  /** Update just the overlay display threshold (cal_min) — instant, no reload. */
  onThreshold?: (threshold: number) => void;
  /** Remove any active stat overlay. */
  onClearOverlay?: () => void;
  /** Move the viewer crosshair to a voxel (from the manual x/y/z inputs). */
  onSetCrosshair?: (x: number, y: number, z: number) => void;
  /** Close the tool (it is toggled from the viewer toolbar). */
  onClose?: () => void;
}

type TsResult = {
  n_timepoints: number;
  tr_s: number | null;
  series: Array<{ voxel: [number, number, number]; values: number[] }>;
  pairwise_r: number | null;
};

const fmtVox = (v: Vox) => `(${v.x}, ${v.y}, ${v.z})`;

/** The backend serialises NaN/±inf as null (e.g. a seed with a flat signal);
 *  formatting must never throw, or the whole panel goes down with it. */
const fmtNum = (v: number | null | undefined, digits: number) =>
  typeof v === 'number' && Number.isFinite(v)
    ? digits === 0
      ? v.toLocaleString()
      : v.toFixed(digits)
    : 'n/a';

/**
 * Voxel-level functional connectivity on the loaded 4D scan:
 *  - a seed correlation map (Pearson r) with a live display threshold, and
 *  - voxel ↔ voxel comparison (BOLD-over-time + Pearson r).
 * The user picks voxels by moving the viewer crosshair and capturing it here.
 */
export function FunctionalConnectivityPanel({ filePath, crosshair, volume, onShowOverlay, onThreshold, onClearOverlay, onSetCrosshair, onClose }: Props) {
  const addNotification = useAppStore((s) => s.addNotification);

  const [showInfo, setShowInfo] = useState(false);
  // Manual voxel entry (mirrors the crosshair; editable).
  const [manual, setManual] = useState<{ x: string; y: string; z: string }>({ x: '', y: '', z: '' });
  const gotoManual = () => {
    const x = parseInt(manual.x, 10);
    const y = parseInt(manual.y, 10);
    const z = parseInt(manual.z, 10);
    if ([x, y, z].some((v) => Number.isNaN(v))) {
      addNotification('warning', t('Enter whole numbers for x, y and z.'));
      return;
    }
    onSetCrosshair?.(x, y, z);
  };

  // ----- Seed correlation map (Pearson r) -----
  // The same engine as the pipeline report (/analysis/seed-map): a sphere of
  // voxels around the seed, effective degrees of freedom from autocorrelation,
  // p < 0.001 and FDR counts (code review CR-2). Keyed by file.
  const fcKey = `viz.fc.${filePath}`;
  const [seed, setSeed] = usePersistentState<Vox | null>(`${fcKey}.seed`, null);
  const [threshold, setThreshold] = usePersistentState(`${fcKey}.threshold`, 0.3);
  const [radius, setRadius] = usePersistentState(`${fcKey}.radius`, 6);
  const [seedResult, setSeedResult] = usePersistentState<SeedMapResult | null>(`${fcKey}.seedMap`, null);
  const [seedLoading, setSeedLoading] = useState(false);
  const [liveOverlay, setLiveOverlay] = usePersistentState(`${fcKey}.liveOverlay`, false);

  const runSeed = async () => {
    const s = seed ?? crosshair;
    if (!seed) setSeed(s);
    setSeedLoading(true);
    try {
      const res = await workflowApi.seedMap({
        file_path: filePath, seed_ijk: [s.x, s.y, s.z], radius_mm: radius, r_threshold: threshold,
        label: `voxel ${s.x}_${s.y}_${s.z}`,
      });
      setSeedResult(res);
      if (onShowOverlay) {
        setLiveOverlay(true);
        onShowOverlay(res.maps.r, threshold);
      }
    } catch (e) {
      addNotification('error', e instanceof Error ? e.message : t('The seed map could not be computed.'));
    }
    setSeedLoading(false);
  };

  // The threshold is a display rule: moving it changes the picture at once,
  // never the data (D-19).
  useEffect(() => {
    if (liveOverlay) onThreshold?.(threshold);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threshold]);

  const clearOverlay = () => {
    setLiveOverlay(false);
    onClearOverlay?.();
  };

  // ----- Voxel ↔ voxel -----
  const [voxA, setVoxA] = usePersistentState<Vox | null>(`${fcKey}.voxA`, null);
  const [voxB, setVoxB] = usePersistentState<Vox | null>(`${fcKey}.voxB`, null);
  const [ts, setTs] = useState<TsResult | null>(null);
  const [tsLoading, setTsLoading] = useState(false);

  const runPair = async () => {
    if (!voxA || !voxB) {
      addNotification('warning', t('Capture voxel A and voxel B first (move the crosshair, then click Capture).'));
      return;
    }
    // Read from the SAME parsed volume as the small "BOLD Signal" chart so the
    // numbers and scale match exactly (consistency). Fall back to the server if
    // the parsed volume isn't available.
    if (volume && (volume.timepoints ?? 1) > 1) {
      const a = Array.from(extractTimeseries(volume, voxA.x, voxA.y, voxA.z));
      const b = Array.from(extractTimeseries(volume, voxB.x, voxB.y, voxB.z));
      setTs({
        n_timepoints: a.length,
        tr_s: null,
        series: [
          { voxel: [voxA.x, voxA.y, voxA.z], values: a },
          { voxel: [voxB.x, voxB.y, voxB.z], values: b },
        ],
        pairwise_r: pearson(a, b),
      });
      return;
    }
    setTsLoading(true);
    try {
      const res = await api.voxelTimeseries({
        file_path: filePath,
        voxels: [
          [voxA.x, voxA.y, voxA.z],
          [voxB.x, voxB.y, voxB.z],
        ],
      });
      setTs(res);
    } catch (e) {
      addNotification('error', e instanceof Error ? e.message : t('Voxel timeseries failed'));
    }
    setTsLoading(false);
  };

  const lineData = useMemo(() => {
    if (!ts || ts.series.length < 2) return [];
    const [a, b] = ts.series;
    return a.values.map((v, i) => ({ t: i, A: v, B: b.values[i] }));
  }, [ts]);

  // Shared Y range across BOTH signals so they are directly comparable.
  const yDomain = useMemo<[number, number] | undefined>(() => {
    if (!ts || ts.series.length < 2) return undefined;
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of ts.series) {
      for (const v of s.values) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (!isFinite(lo) || !isFinite(hi)) return undefined;
    const pad = (hi - lo) * 0.08 || 1;
    return [Math.floor(lo - pad), Math.ceil(hi + pad)];
  }, [ts]);

  const axisTick = { fontSize: 11, fill: 'currentColor' };

  return (
    <div className="flex-shrink-0 bg-surface-2 rounded-lg shadow-sm border border-line text-ink">
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-line">
        <Activity size={15} className="text-accent" />
        <span className="text-sm font-medium text-ink">{t('Connectivity')}</span>
        <span className="text-xs text-ink-muted">{t('crosshair · vox {v}', { v: fmtVox(crosshair) })}</span>
        <button
          onClick={() => setShowInfo((v) => !v)}
          className="ml-auto p-1 text-ink-muted hover:text-accent transition-colors"
          title={t('What is this?')} aria-label={t('What is this?')} aria-expanded={showInfo}
        >
          <Info size={14} />
        </button>
        {onClose && (
          <button
            onClick={onClose}
            className="p-1 text-ink-muted hover:text-ink transition-colors"
            title={t('Close the connectivity tools')} aria-label={t('Close the connectivity tools')}
          >
            <X size={14} />
          </button>
        )}
      </div>

      {showInfo && (
        <div className="px-3 py-2 text-xs text-ink-muted leading-relaxed border-b border-line bg-surface space-y-1.5">
          <p>
            <strong className="text-ink">{t('What is Pearson correlation?')}</strong>{' '}
            {t('Each voxel in an fMRI scan has a BOLD time series — how its signal goes up and down over the scan. Pearson’s r measures how similarly two such time series move, from +1 (perfectly in sync), through 0 (unrelated), to −1 (perfect mirror image).')}
          </p>
          <p>
            <strong className="text-ink">{t('What it means for the scan:')}</strong>{' '}
            {t('brain regions that work together tend to fluctuate together at rest, so a high r between two voxels is evidence they are functionally connected — part of the same network — even if they are far apart. It is a statistical relationship, not proof one drives the other, and it says nothing about anatomy on its own.')}
          </p>
          <p>
            <strong className="text-ink">{t('Seed map:')}</strong> {t('take the average signal of a small sphere (the “seed”) and map its r with every voxel.')}{' '}<strong className="text-ink">{t('Voxel ↔ voxel:')}</strong> {t('compare just two voxels directly.')}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 p-3">
        {/* ===== Seed correlation map ===== */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Crosshair size={13} className="text-ink-muted" />
            <span className="text-xs font-semibold text-ink"><Term id="seed_map">{t('Seed correlation map')}</Term> {t('(Pearson r)')}</span>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-ink-muted">{t('Seed:')}</span>
            <span className="font-mono text-ink">{seed ? t('vox {v}', { v: fmtVox(seed) }) : t('crosshair · vox {v}', { v: fmtVox(crosshair) })}</span>
            <button onClick={() => setSeed({ ...crosshair })}
              className="ml-auto rounded border border-line bg-surface px-2 py-1 text-ink hover:bg-surface-3">
              {t('Use the crosshair')}
            </button>
          </div>

          {onSetCrosshair && (
            <div className="flex items-center gap-1.5 text-xs">
              <span className="whitespace-nowrap text-ink-muted">{t('Go to voxel:')}</span>
              {(['x', 'y', 'z'] as const).map((ax) => (
                <input key={ax} type="number" value={manual[ax]} placeholder={String(crosshair[ax])}
                  onChange={(e) => setManual((m) => ({ ...m, [ax]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') gotoManual(); }}
                  className="w-12 rounded border border-line bg-surface px-1.5 py-1 text-center text-ink" aria-label={t('voxel {ax}', { ax })} />
              ))}
              <button onClick={gotoManual} className="rounded border border-line bg-surface px-2 py-1 text-ink hover:bg-surface-3">Go</button>
            </div>
          )}

          <div className="flex items-center gap-3 text-xs">
            <label className="flex items-center gap-1 text-ink">{t('Seed sphere')}
              <input type="number" min={2} max={15} value={radius} onChange={(e) => setRadius(Number(e.target.value))}
                className="w-12 rounded border border-line bg-surface px-1.5 py-1 text-right font-mono" /> {t('mm')}
            </label>
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="whitespace-nowrap text-xs text-ink">{t('Show |r| ≥ {thr}', { thr: threshold.toFixed(2) })}</span>
              <input type="range" min={0} max={0.9} step={0.05} value={threshold}
                onChange={(e) => setThreshold(parseFloat(e.target.value))}
                className="h-1 flex-1 cursor-pointer appearance-none rounded-lg bg-surface-3 accent-accent" aria-label={t('Display threshold |r|')} />
            </div>
            <p className="text-[11px] leading-snug text-ink-muted">
              {t('Voxels with |r| below {thr} are hidden.', { thr: threshold.toFixed(2) })}{' '}<Term id="threshold">{t('The threshold')}</Term>{' '}{t('is a display choice — move it and the map changes, the data does not. Report it with the map.')}
            </p>
          </div>

          <button onClick={() => void runSeed()} disabled={seedLoading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-50">
            {seedLoading ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
            {t('Compute the seed map')}
          </button>

          {seedResult && (
            <>
              <div className="grid grid-cols-2 gap-1.5 text-xs">
                <Stat label={t('Peak r (outside the seed)')} value={fmtNum(seedResult.stats.r_peak, 3)}
                  help={t('The strongest correlation with any voxel outside the seed sphere.')} />
                <Stat label={t('Effective samples')} value={t('{n} of {total}', { n: seedResult.stats.n_eff, total: seedResult.stats.n_volumes })}
                  help={t('Neighbouring volumes are not independent; autocorrelation lowers the number of independent samples (Bartlett, 1946).')} />
                <Stat label={t('p < 0.001 (uncorrected)')} value={`${seedResult.stats.n_p001} ${t('vox')}`}
                  help={t('Voxels with |r| ≥ {r_equiv_p001} given the effective samples.', { r_equiv_p001: seedResult.stats.r_equiv_p001 })} />
                <Stat label="FDR q < 0.05" value={seedResult.stats.z_fdr05 ? `${seedResult.stats.n_fdr05} ${t('vox')}` : t('none survive')}
                  help={t('Corrected for testing every voxel (Benjamini & Hochberg, 1995).')} />
              </div>
              <p className="text-[11px] text-ink-muted">
                {t('Seed:')}{' '}{tb(seedResult.seed.description)} ({t('{n} voxels', { n: seedResult.n_seed_voxels })}). {t('The map is descriptive: it inherits every preprocessing and denoising choice before it.')}
              </p>
              <div className="rounded border border-line-soft bg-surface p-2">
                <div className="h-2.5 rounded" style={{ background: 'linear-gradient(to right, #2563eb, #60a5fa, #e5e7eb, #f59e0b, #ef4444)' }} />
                <div className="mt-0.5 flex justify-between text-[11px] text-ink-muted">
                  <span>{t('−1 moves against the seed')}</span><span>0</span><span>{t('+1 moves with the seed')}</span>
                </div>
              </div>
              {(onShowOverlay || onClearOverlay) && (
                <div className="flex gap-2">
                  {onShowOverlay && (
                    <button onClick={() => { setLiveOverlay(true); onShowOverlay(seedResult.maps.r, threshold); }}
                      className={`flex-1 rounded px-2 py-1.5 text-xs font-medium ${liveOverlay ? 'border border-accent bg-accent-soft text-accent-text' : 'bg-accent text-on-accent'}`}>
                      {liveOverlay ? t('Shown on the brain ✓') : t('Show the map on the brain')}
                    </button>
                  )}
                  {onClearOverlay && (
                    <button onClick={clearOverlay} className="rounded border border-line bg-surface px-2 py-1.5 text-xs text-ink hover:bg-surface-3">{t('Hide')}</button>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* ===== Voxel ↔ voxel ===== */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Activity size={13} className="text-ink-muted" />
            <span className="text-xs font-semibold text-ink">{t('Voxel ↔ voxel')}</span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {([['A', voxA, setVoxA], ['B', voxB, setVoxB]] as const).map(([name, val, set]) => (
              <button
                key={name}
                onClick={() => set({ ...crosshair })}
                className="px-2 py-1.5 bg-surface border border-line rounded text-xs text-ink hover:bg-surface-3 transition-colors"
              >
                <span className="text-ink-muted">{t('Capture {name}:', { name })}</span>{' '}
                <span className="font-mono">{val ? fmtVox(val) : '—'}</span>
              </button>
            ))}
          </div>

          <button
            onClick={runPair}
            disabled={tsLoading}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-surface border border-accent text-accent rounded-lg hover:bg-surface-3 disabled:opacity-50 transition-colors text-sm font-medium"
          >
            {tsLoading ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
            {t('Compare A ↔ B')}
          </button>

          {ts && ts.series.length >= 2 && (
            <div className="text-xs text-ink">
              {t('Pearson r =')}{' '}
              <span className="font-mono font-semibold text-accent">
                {fmtNum(ts.pairwise_r, 3)}
              </span>
              <span className="text-ink-muted"> {t('— see chart below')}</span>
            </div>
          )}
        </div>
      </div>

      {/* ===== Full-width chart: two BOLD signals plotted together ===== */}
      {ts && ts.series.length >= 2 && (
        <div className="border-t border-line p-3">
          <p className="text-xs font-medium text-ink mb-0.5">
            {t('BOLD signal over time — voxel A vs voxel B')}
          </p>
          <p className="text-[11px] text-ink-muted mb-1 leading-snug">
            {t('Y axis =')}{' '}<strong className="text-ink">{t('BOLD intensity')}</strong>{t(', read from the same in-browser volume as the small “BOLD Signal” chart under the viewer — so the scale matches it exactly. Both voxels share one axis, so heights are directly comparable. When red and blue rise and fall together, the two locations are functionally connected (that’s the Pearson r above).')}
          </p>
          <div className="h-64 text-ink">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={lineData} margin={{ top: 6, right: 12, bottom: 4, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.2} />
                <XAxis dataKey="t" tick={axisTick} stroke="currentColor"
                       label={{ value: t('timepoint'), position: 'insideBottom', offset: -2, fontSize: 10, fill: 'currentColor' }} />
                <YAxis tick={axisTick} stroke="currentColor" width={52} domain={yDomain}
                       label={{ value: t('BOLD intensity'), angle: -90, position: 'insideLeft', fontSize: 10, fill: 'currentColor' }} />
                <RechartsTooltip contentStyle={{ fontSize: 12, background: 'var(--color-surface, #fff)', border: '1px solid var(--color-line, #ccc)', color: 'var(--color-ink, #111)' }} />
                <Legend wrapperStyle={{ fontSize: 12, color: 'currentColor' }} />
                <Line type="monotone" dataKey="A" stroke="#ef4444" dot={false} strokeWidth={2}
                      name={`${t('Voxel A')} ${voxA ? fmtVox(voxA) : ''}`} isAnimationActive={false} />
                <Line type="monotone" dataKey="B" stroke="#3b82f6" dot={false} strokeWidth={2}
                      name={`${t('Voxel B')} ${voxB ? fmtVox(voxB) : ''}`} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

/** Pearson correlation between two equal-length series. */
function pearson(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const denom = Math.sqrt(da * db);
  return denom > 0 ? Math.max(-1, Math.min(1, num / denom)) : 0;
}

function Stat({ label, value, help }: { label: string; value: string; help?: string }) {
  return (
    <div className="bg-surface px-2 py-1 rounded border border-line-soft" title={help}>
      <div className="flex items-center gap-1">
        <span className="text-[11px] uppercase tracking-wide text-ink-muted">{label}</span>
        {help && <Info size={9} className="text-ink-muted" />}
      </div>
      <div className="font-mono text-ink">{value}</div>
    </div>
  );
}
