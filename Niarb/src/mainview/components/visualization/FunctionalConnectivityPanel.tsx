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
import { useAppStore } from '../../stores/appStore';
import { extractTimeseries } from '../../services/niftiLoader';
import type { NiftiVolume } from '../../types';
import { usePersistentState } from '../../stores/uiStateStore';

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

type SeedResult = {
  output_path: string;
  seed: [number, number, number];
  threshold: number;
  n_timepoints: number;
  n_voxels_suprathreshold: number | null;
  r_max: number | null;
  r_min: number | null;
  r_peak_excluding_seed: number | null;
  f_peak: number | null;
};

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
 *  - seed → voxel correlation ("F") map with a live |r| threshold, and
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
      addNotification('warning', 'Enter whole numbers for x, y, z.');
      return;
    }
    onSetCrosshair?.(x, y, z);
  };

  // ----- Seed → voxel correlation (F-map) -----
  // Keyed by file: a seed or voxel pair belongs to the scan it was picked on.
  const fcKey = `viz.fc.${filePath}`;
  const [seed, setSeed] = usePersistentState<Vox | null>(`${fcKey}.seed`, null);
  const [threshold, setThreshold] = usePersistentState(`${fcKey}.threshold`, 0.3);
  const [seedResult, setSeedResult] = usePersistentState<SeedResult | null>(`${fcKey}.seedResult`, null);
  const [seedLoading, setSeedLoading] = useState(false);
  const [showStatHelp, setShowStatHelp] = useState(false);
  // When true, recomputing the map also refreshes the on-brain overlay live.
  const [liveOverlay, setLiveOverlay] = usePersistentState(`${fcKey}.liveOverlay`, false);
  const liveOverlayRef = useRef(liveOverlay);
  liveOverlayRef.current = liveOverlay;
  const hasComputedRef = useRef(false);

  const runSeed = async (thr: number = threshold) => {
    const s = seed ?? crosshair;
    // Lock the seed on first compute so live threshold drags keep using the
    // same voxel even if the crosshair moves afterwards.
    if (!seed) setSeed(s);
    setSeedLoading(true);
    try {
      const res = await api.seedCorrelation({
        file_path: filePath,
        seed: [s.x, s.y, s.z],
        threshold: thr,
      });
      setSeedResult(res);
      hasComputedRef.current = true;
    } catch (e) {
      addNotification('error', e instanceof Error ? e.message : 'Seed correlation failed');
    }
    setSeedLoading(false);
  };

  // Live threshold. The map itself holds the real r everywhere (the viewer
  // thresholds it via cal_min), so dragging the slider is instant on the brain
  // (onThreshold) — we only recompute the *stats* in the background (debounced).
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (liveOverlayRef.current) onThreshold?.(threshold);
    if (!hasComputedRef.current) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      runSeed(threshold);
    }, 350);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threshold]);

  const showOnBrain = () => {
    if (!seedResult || !onShowOverlay) return;
    setLiveOverlay(true);
    onShowOverlay(seedResult.output_path, threshold);
  };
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
      addNotification('warning', 'Capture voxel A and voxel B first (move the crosshair, then click Capture).');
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
      addNotification('error', e instanceof Error ? e.message : 'Voxel timeseries failed');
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
        <span className="text-sm font-medium text-ink">Functional Connectivity</span>
        <span className="text-xs text-ink-muted">crosshair {fmtVox(crosshair)}</span>
        <button
          onClick={() => setShowInfo((v) => !v)}
          className="ml-auto p-1 text-ink-muted hover:text-accent transition-colors"
          title="What is this?"
        >
          <Info size={14} />
        </button>
        {onClose && (
          <button
            onClick={onClose}
            className="p-1 text-ink-muted hover:text-ink transition-colors"
            title="Close the connectivity tools"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {showInfo && (
        <div className="px-3 py-2 text-xs text-ink-muted leading-relaxed border-b border-line bg-surface space-y-1.5">
          <p>
            <strong className="text-ink">What is Pearson correlation?</strong> Each voxel in an fMRI scan has a BOLD
            time series — how its signal goes up and down over the scan. Pearson’s r measures how similarly two such
            time series move, from <strong className="text-ink">+1</strong> (perfectly in sync), through
            <strong className="text-ink"> 0</strong> (unrelated), to <strong className="text-ink">−1</strong> (perfect
            mirror image).
          </p>
          <p>
            <strong className="text-ink">What it means for the scan:</strong> brain regions that work together tend to
            fluctuate together at rest, so a high r between two voxels is evidence they’re <em>functionally
            connected</em> — part of the same network — even if they’re far apart. It’s a statistical relationship, not
            proof one drives the other, and it says nothing about anatomy on its own.
          </p>
          <p>
            <strong className="text-ink">Seed → voxel:</strong> pick one voxel (the “seed”) and map its r with every
            other voxel. <strong className="text-ink">Voxel ↔ voxel:</strong> compare just two voxels directly.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 p-3">
        {/* ===== Seed → voxel F-map ===== */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Crosshair size={13} className="text-ink-muted" />
            <span className="text-xs font-semibold text-ink">Seed → voxel correlation (F-map)</span>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-ink-muted">Seed:</span>
            <span className="font-mono text-ink">{seed ? fmtVox(seed) : 'crosshair ' + fmtVox(crosshair)}</span>
            <button
              onClick={() => setSeed({ ...crosshair })}
              className="ml-auto px-2 py-1 bg-surface border border-line rounded text-ink hover:bg-surface-3 transition-colors"
            >
              Set seed to crosshair
            </button>
          </div>

          {/* Manual voxel entry — type a location, jump the crosshair there */}
          {onSetCrosshair && (
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-ink-muted whitespace-nowrap">Go to voxel:</span>
              {(['x', 'y', 'z'] as const).map((ax) => (
                <input
                  key={ax}
                  type="number"
                  value={manual[ax]}
                  placeholder={String(crosshair[ax])}
                  onChange={(e) => setManual((m) => ({ ...m, [ax]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') gotoManual(); }}
                  className="w-12 px-1.5 py-1 bg-surface border border-line rounded text-ink text-center placeholder:text-ink-muted"
                  aria-label={ax}
                />
              ))}
              <button
                onClick={gotoManual}
                className="px-2 py-1 bg-surface border border-line rounded text-ink hover:bg-surface-3 transition-colors"
              >
                Go
              </button>
              <button
                onClick={() => setManual({ x: String(crosshair.x), y: String(crosshair.y), z: String(crosshair.z) })}
                className="text-[10px] text-accent hover:underline whitespace-nowrap"
                title="Fill from current crosshair"
              >
                use crosshair
              </button>
            </div>
          )}

          {/* Threshold slider (live once a map exists) */}
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-xs text-ink-muted whitespace-nowrap">|r| ≥ {threshold.toFixed(2)}</span>
              <input
                type="range"
                min={0}
                max={0.9}
                step={0.05}
                value={threshold}
                onChange={(e) => setThreshold(parseFloat(e.target.value))}
                className="flex-1 h-1 bg-surface-3 rounded-lg appearance-none cursor-pointer accent-accent"
              />
              {seedLoading && <Loader2 size={13} className="animate-spin text-ink-muted" />}
            </div>
            <p className="text-[10px] text-ink-muted leading-snug">
              <strong className="text-ink">Threshold</strong> hides weak correlations: only voxels whose |r| is at least
              this value stay on the map. Raise it to keep just the strongest, cleanest connections; lower it to see
              more (and more noise). {hasComputedRef.current && 'The map updates live as you drag.'}
            </p>
          </div>

          <button
            onClick={() => runSeed(threshold)}
            disabled={seedLoading}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-accent text-white rounded-lg hover:bg-accent disabled:opacity-50 transition-colors text-sm font-medium"
          >
            {seedLoading ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
            Compute F-map
          </button>

          {seedResult && (
            <>
              <div className="grid grid-cols-2 gap-1.5 text-xs">
                <Stat
                  label="Voxels kept"
                  value={fmtNum(seedResult.n_voxels_suprathreshold, 0)}
                  help="How many voxels survive the threshold — i.e. correlate with the seed at |r| ≥ your cutoff. More = a larger connected area."
                />
                <Stat
                  label="Peak r"
                  value={fmtNum(seedResult.r_peak_excluding_seed, 3)}
                  help="The strongest correlation found with any other voxel (r from −1 to +1; the seed’s own r=1 is excluded). Near +1 = a voxel whose signal tracks the seed almost perfectly."
                />
                <Stat
                  label="Peak F"
                  value={fmtNum(seedResult.f_peak, 1)}
                  help="The peak correlation expressed as an F statistic — a significance-style number derived from r and the scan length. Bigger = less likely to be chance."
                />
                <Stat
                  label="r range"
                  value={`${fmtNum(seedResult.r_min, 2)} … ${fmtNum(seedResult.r_max, 2)}`}
                  help="The most negative and most positive correlations anywhere in the brain for this seed."
                />
              </div>
              <button
                onClick={() => setShowStatHelp((v) => !v)}
                className="flex items-center gap-1 text-[10px] text-accent hover:underline"
              >
                <Info size={10} /> {showStatHelp ? 'Hide' : 'What do these mean?'}
              </button>
              {showStatHelp && (
                <ul className="text-[10px] text-ink-muted leading-snug space-y-1 bg-surface rounded border border-line-soft p-2">
                  <li><strong className="text-ink">Voxels kept</strong> — how many voxels survive the threshold (correlate with the seed at |r| ≥ your cutoff). More = a larger connected area.</li>
                  <li><strong className="text-ink">Peak r</strong> — the strongest correlation with any other voxel (r from −1 to +1; the seed’s own r=1 is excluded). Near +1 = its signal tracks the seed almost perfectly.</li>
                  <li><strong className="text-ink">Peak F</strong> = r²(n−2)/(1−r²) — the peak correlation turned into an F statistic (a significance-style score using the scan length). Bigger = less likely to be chance.</li>
                  <li><strong className="text-ink">r range</strong> — the most negative and most positive correlations anywhere for this seed.</li>
                </ul>
              )}

              {/* Legend: what colors mean on the F-map overlay */}
              <div className="bg-surface rounded border border-line-soft p-2">
                <p className="text-[10px] font-medium text-ink mb-1">F-map colors</p>
                <div className="h-2.5 rounded" style={{ background: 'linear-gradient(to right, #2563eb, #60a5fa, #e5e7eb, #f59e0b, #ef4444)' }} />
                <div className="flex justify-between text-[9px] text-ink-muted mt-0.5">
                  <span>−1 anticorrelated</span>
                  <span>0</span>
                  <span>+1 correlated</span>
                </div>
                <p className="text-[9px] text-ink-muted mt-1 leading-snug">
                  Blue = <strong className="text-ink">anticorrelated</strong> (moves opposite the seed), red = strongly
                  correlated. Uncorrelated / sub-threshold voxels are transparent — the map shows only where there’s a
                  real connection.
                </p>
              </div>
            </>
          )}

          {seedResult && (onShowOverlay || onClearOverlay) && (
            <div className="flex gap-2">
              {onShowOverlay && (
                <button
                  onClick={showOnBrain}
                  className={`flex-1 px-2 py-1.5 rounded text-xs font-medium transition-colors ${
                    liveOverlay ? 'bg-accent-soft text-accent border border-accent' : 'bg-accent text-white hover:bg-accent'
                  }`}
                >
                  {liveOverlay ? 'Overlay live ✓' : 'Show F-map on brain'}
                </button>
              )}
              {onClearOverlay && (
                <button
                  onClick={clearOverlay}
                  className="px-2 py-1.5 bg-surface border border-line text-ink rounded text-xs hover:bg-surface-3 transition-colors"
                >
                  Clear
                </button>
              )}
            </div>
          )}
        </div>

        {/* ===== Voxel ↔ voxel ===== */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Activity size={13} className="text-ink-muted" />
            <span className="text-xs font-semibold text-ink">Voxel ↔ voxel</span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {([['A', voxA, setVoxA], ['B', voxB, setVoxB]] as const).map(([name, val, set]) => (
              <button
                key={name}
                onClick={() => set({ ...crosshair })}
                className="px-2 py-1.5 bg-surface border border-line rounded text-xs text-ink hover:bg-surface-3 transition-colors"
              >
                <span className="text-ink-muted">Capture {name}:</span>{' '}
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
            Compare A ↔ B
          </button>

          {ts && ts.series.length >= 2 && (
            <div className="text-xs text-ink">
              Pearson r ={' '}
              <span className="font-mono font-semibold text-accent">
                {fmtNum(ts.pairwise_r, 3)}
              </span>
              <span className="text-ink-muted"> — see chart below</span>
            </div>
          )}
        </div>
      </div>

      {/* ===== Full-width chart: two BOLD signals plotted together ===== */}
      {ts && ts.series.length >= 2 && (
        <div className="border-t border-line p-3">
          <p className="text-xs font-medium text-ink mb-0.5">
            BOLD signal over time — voxel A vs voxel B
          </p>
          <p className="text-[10px] text-ink-muted mb-1 leading-snug">
            Y axis = <strong className="text-ink">BOLD intensity</strong>, read from the same in-browser volume as the
            small “BOLD Signal” chart under the viewer — so the scale matches it exactly. Both voxels share one axis, so
            heights are directly comparable. When red and blue rise and fall together, the two locations are
            functionally connected (that’s the Pearson r above).
          </p>
          <div className="h-64 text-ink">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={lineData} margin={{ top: 6, right: 12, bottom: 4, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.2} />
                <XAxis dataKey="t" tick={axisTick} stroke="currentColor"
                       label={{ value: 'timepoint', position: 'insideBottom', offset: -2, fontSize: 10, fill: 'currentColor' }} />
                <YAxis tick={axisTick} stroke="currentColor" width={52} domain={yDomain}
                       label={{ value: 'BOLD intensity', angle: -90, position: 'insideLeft', fontSize: 10, fill: 'currentColor' }} />
                <RechartsTooltip contentStyle={{ fontSize: 12, background: 'var(--color-surface, #fff)', border: '1px solid var(--color-line, #ccc)', color: 'var(--color-ink, #111)' }} />
                <Legend wrapperStyle={{ fontSize: 12, color: 'currentColor' }} />
                <Line type="monotone" dataKey="A" stroke="#ef4444" dot={false} strokeWidth={2}
                      name={`Voxel A ${voxA ? fmtVox(voxA) : ''}`} isAnimationActive={false} />
                <Line type="monotone" dataKey="B" stroke="#3b82f6" dot={false} strokeWidth={2}
                      name={`Voxel B ${voxB ? fmtVox(voxB) : ''}`} isAnimationActive={false} />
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
        <span className="text-[10px] uppercase tracking-wide text-ink-muted">{label}</span>
        {help && <Info size={9} className="text-ink-muted" />}
      </div>
      <div className="font-mono text-ink">{value}</div>
    </div>
  );
}
