import { useEffect, useRef, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { api, type BrainMaskPreview, type MaskPanel } from '../../services/api';
import { N_, t as tr } from '../../i18n';

type Params = Record<string, unknown>;

const FULL = [0, 1, 0, 1, 0, 1];
const AXES = [
  { label: N_('Left ↔ right'), i: 0 },
  { label: N_('Back ↔ front'), i: 2 },
  { label: N_('Bottom ↔ top'), i: 4 },
];

const ESTIMATORS = [
  { value: 'template', label: N_('MNI template (recommended)'), help: N_('Aligns the head to the MNI152 template and carries its brain mask onto your scan, trimmed by your scan’s intensities.') },
  { value: 'whole-brain', label: N_('nilearn whole-brain'), help: N_('nilearn’s template mask without alignment — only correct if the scan is already in MNI space.') },
  { value: 'manual', label: N_('Manual box'), help: N_('Bright tissue inside the box you draw becomes the brain. For scans where both automatic estimates fail.') },
];

/** Adult intracranial range used by the S2 verdict (qc/thresholds.py). */
function VolumeGauge({ ml }: { ml: number }) {
  const lo = 600, hi = 2400;
  const pos = (v: number) => `${Math.min(100, Math.max(0, (100 * (v - lo)) / (hi - lo)))}%`;
  const level = ml >= 1000 && ml <= 1800 ? 'pass' : ml >= 800 && ml <= 2200 ? 'warn' : 'fail';
  const words = { pass: tr('within the usual adult range'), warn: tr('outside the usual adult range — look closely'), fail: tr('far outside the adult range — the mask is probably wrong') }[level];
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-ink font-medium tabular-nums">{Math.round(ml).toLocaleString()} {tr('ml')}</span>
        <span className="text-ink-muted">{words}</span>
      </div>
      <div className="relative mt-1 h-2 rounded-full bg-signal-neg-soft" aria-hidden>
        <div className="absolute inset-y-0 bg-signal-warn-soft" style={{ left: pos(800), right: `calc(100% - ${pos(2200)})` }} />
        <div className="absolute inset-y-0 bg-signal-pos/40" style={{ left: pos(1000), right: `calc(100% - ${pos(1800)})` }} />
        <div className="absolute -top-0.5 h-3 w-1 rounded bg-ink" style={{ left: pos(ml) }} />
      </div>
      <div className="mt-0.5 flex justify-between text-[11px] text-ink-muted tabular-nums">
        <span>800</span><span>{tr('1 000 – 1 800 ml (Niarb heuristic)')}</span><span>2 200</span>
      </div>
    </div>
  );
}

interface Drag { panel: MaskPanel; x0: number; y0: number; x1: number; y1: number }

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * The preview with a mouse-drawn box (U11): drag on any of the three slices to
 * say where the brain is. Each slice sets the two bounds of its own axes; the
 * dashed box the engine draws is what the step will use.
 */
function DrawableBox({ preview, onBox, disabled }: {
  preview: BrainMaskPreview;
  onBox: (patch: Record<number, number>) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const panels = preview.panels ?? [];

  const at = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const panelAt = (x: number, y: number) =>
    panels.find((p) => x >= p.box[0] && x <= p.box[2] && y >= p.box[1] && y <= p.box[3]) ?? null;

  /** PNG fraction -> bound fraction along a panel's axis (matplotlib origin lower). */
  const toBound = (p: MaskPanel, x: number, y: number) => {
    const [l, t, r, b] = p.box;
    const [w, h] = p.size;
    const dx = -0.5 + ((x - l) / (r - l)) * w;
    const dy = -0.5 + ((b - y) / (b - t)) * h;
    return { u: clamp01(dx / Math.max(1, w - 1)), v: clamp01(dy / Math.max(1, h - 1)) };
  };

  const down = (e: React.PointerEvent) => {
    if (disabled || !panels.length) return;
    const { x, y } = at(e);
    const p = panelAt(x, y);
    if (!p) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag({ panel: p, x0: x, y0: y, x1: x, y1: y });
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const { x, y } = at(e);
    const [l, t, r, b] = drag.panel.box;
    setDrag({ ...drag, x1: Math.min(r, Math.max(l, x)), y1: Math.min(b, Math.max(t, y)) });
  };
  const up = () => {
    if (!drag) return;
    const a = toBound(drag.panel, drag.x0, drag.y0);
    const c = toBound(drag.panel, drag.x1, drag.y1);
    setDrag(null);
    if (Math.abs(a.u - c.u) < 0.03 || Math.abs(a.v - c.v) < 0.03) return; // a click, not a box
    const [h0, h1] = drag.panel.h_bounds;
    const [v0, v1] = drag.panel.v_bounds;
    onBox({ [h0]: Math.min(a.u, c.u), [h1]: Math.max(a.u, c.u), [v0]: Math.min(a.v, c.v), [v1]: Math.max(a.v, c.v) });
  };

  return (
    <div ref={ref} className={`relative select-none ${panels.length && !disabled ? 'cursor-crosshair' : ''}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
      <img src={preview.png} alt={tr('Brain mask preview: red is kept as brain, dashed blue is your box')} className="w-full rounded-lg" draggable={false} />
      {drag && (
        <div className="pointer-events-none absolute border-2 border-accent bg-accent/15"
          style={{
            left: `${Math.min(drag.x0, drag.x1) * 100}%`, top: `${Math.min(drag.y0, drag.y1) * 100}%`,
            width: `${Math.abs(drag.x1 - drag.x0) * 100}%`, height: `${Math.abs(drag.y1 - drag.y0) * 100}%`,
          }} />
      )}
    </div>
  );
}

interface Props {
  filePath: string | null;
  params: Params;
  onParams: (patch: Params) => void;
  disabled?: boolean;
}

/**
 * "Look at the mask before it is applied" (spec §6.3). The preview is the SAME
 * backend function the step runs (`estimate_brain_mask`), so what you see here
 * is exactly what Run applies.
 */
export function MaskEditor({ filePath, params, onParams, disabled }: Props) {
  const [preview, setPreview] = useState<BrainMaskPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  const estimator = String(params.mask_type || 'template');
  const bounds = Array.isArray(params.bounds) && params.bounds.length === 6 ? (params.bounds as number[]) : FULL;
  const thr = Number(params.template_threshold ?? 0.5);
  const dilate = Number(params.dilate_voxels ?? 0);
  const erode = Number(params.erode_voxels ?? 0);
  const intensity = Number(params.intensity_pct ?? 35);
  const key = JSON.stringify({ filePath, estimator, bounds, thr, dilate, erode, intensity, e: params.ellipsoid });

  useEffect(() => {
    if (!filePath) return;
    const id = ++reqRef.current;
    const t = window.setTimeout(async () => {
      setBusy(true);
      setError(null);
      try {
        const res = await api.previewBrainMask({
          file_path: filePath,
          parameters: { ...(params as Record<string, number | string | boolean>), mask_type: estimator, bounds },
        });
        if (id === reqRef.current) setPreview(res);
      } catch (e) {
        if (id === reqRef.current) setError(e instanceof Error ? e.message : tr('Preview failed'));
      } finally {
        if (id === reqRef.current) setBusy(false);
      }
    }, 450);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const setBound = (index: number, value: number) => {
    const next = [...bounds];
    next[index] = value;
    const lo = index % 2 === 0 ? index : index - 1;
    if (next[lo + 1] - next[lo] < 0.05) {
      if (index === lo) next[lo] = Math.max(0, next[lo + 1] - 0.05);
      else next[lo + 1] = Math.min(1, next[lo] + 0.05);
    }
    onParams({ bounds: next.map((v) => Math.round(v * 100) / 100) });
  };

  return (
    <div className="grid grid-cols-1 2xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-4">
      <div>
        <div className="relative rounded-lg bg-viewer-bg min-h-[160px]">
          {preview?.png && (
            <DrawableBox preview={preview} disabled={disabled}
              onBox={(patch) => {
                const next = [...bounds];
                for (const [i, v] of Object.entries(patch)) next[Number(i)] = Math.round(v * 100) / 100;
                onParams({ bounds: next });
              }} />
          )}
          {(busy || !preview) && (
            <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-viewer-text">
              <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
              {preview ? tr('Updating the preview…') : tr('Estimating the mask (the first time aligns the head to MNI, ~10 s)…')}
            </div>
          )}
        </div>
        {error && <p className="mt-1 text-xs text-signal-neg">{error}</p>}
        {preview && (
          <div className="mt-2 space-y-1">
            <VolumeGauge ml={preview.brain_volume_ml} />
            <p className="text-[11px] text-ink-muted">
              <b className="text-ink">{tr('Drag on any slice to draw the box')}</b>{' '}{tr('the brain must stay inside (it cuts away neck and eyes). Red = kept as brain, dashed blue = your box. Nothing is written until you run the step.')}
            </p>
          </div>
        )}
      </div>

      <div className="space-y-3">
        <fieldset>
          <legend className="text-sm text-ink mb-1">{tr('How the mask is estimated')}</legend>
          {ESTIMATORS.map((e) => (
            <label key={e.value} className="flex items-start gap-2 py-1 cursor-pointer">
              <input type="radio" name="mask_type" value={e.value} checked={estimator === e.value} disabled={disabled}
                onChange={() => onParams({ mask_type: e.value })} className="mt-1 accent-accent" />
              <span>
                <span className="block text-sm text-ink">{tr(e.label)}</span>
                <span className="block text-xs text-ink-muted leading-snug">{tr(e.help)}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {estimator === 'template' && (
          <label className="block">
            <span className="flex justify-between text-sm text-ink">{tr('Template mask level')}{' '}<span className="font-mono tabular-nums">{thr.toFixed(2)}</span></span>
            <input type="range" min={0.2} max={0.8} step={0.05} value={thr} disabled={disabled}
              onChange={(e) => onParams({ template_threshold: Number(e.target.value) })} className="w-full accent-accent" />
            <span className="block text-xs text-ink-muted">{tr('Lower keeps more tissue (grow the mask), higher keeps less (shrink it).')}</span>
          </label>
        )}
        {estimator === 'manual' && (
          <label className="block">
            <span className="flex justify-between text-sm text-ink">{tr('Intensity cut-off')}{' '}<span className="font-mono tabular-nums">{tr('{n}th pct', { n: intensity })}</span></span>
            <input type="range" min={5} max={80} step={1} value={intensity} disabled={disabled}
              onChange={(e) => onParams({ intensity_pct: Number(e.target.value) })} className="w-full accent-accent" />
            <span className="block text-xs text-ink-muted">{tr('Raise it if skull or dura survive, lower it if brain tissue disappears.')}</span>
          </label>
        )}

        <div className="grid grid-cols-2 gap-3">
          {([['erode_voxels', tr('Shrink by'), erode], ['dilate_voxels', tr('Grow by'), dilate]] as const).map(([k, label, val]) => (
            <label key={k} className="block">
              <span className="text-sm text-ink">{label} <span className="font-mono tabular-nums">{val}</span> {tr('vox')}</span>
              <input type="range" min={0} max={5} step={1} value={val} disabled={disabled}
                onChange={(e) => onParams({ [k]: Number(e.target.value) })} className="w-full accent-accent" />
            </label>
          ))}
        </div>

        <details className="rounded-lg border border-line p-2" open={bounds.some((v, i) => v !== FULL[i])}>
          <summary className="cursor-pointer text-sm text-ink">{tr('Box — exact values')}</summary>
          <p className="mt-1 text-xs text-ink-muted">{tr('The box you draw on the slices, as percentages of the image. Everything outside it is removed.')}</p>
          <button type="button" onClick={() => onParams({ bounds: FULL })} disabled={disabled}
            className="mt-1 text-xs text-accent-text hover:underline">{tr('Remove the box')}</button>
          {AXES.map((a) => (
            <div key={a.label} className="mt-2">
              <div className="flex justify-between text-xs text-ink-muted">
                <span className="text-ink">{tr(a.label)}</span>
                <span className="tabular-nums">{Math.round(bounds[a.i] * 100)}% – {Math.round(bounds[a.i + 1] * 100)}%</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="range" min={0} max={1} step={0.01} value={bounds[a.i]} disabled={disabled}
                  onChange={(e) => setBound(a.i, parseFloat(e.target.value))} className="accent-accent" aria-label={tr('{label}: lower edge', { label: tr(a.label) })} />
                <input type="range" min={0} max={1} step={0.01} value={bounds[a.i + 1]} disabled={disabled}
                  onChange={(e) => setBound(a.i + 1, parseFloat(e.target.value))} className="accent-accent" aria-label={tr('{label}: upper edge', { label: tr(a.label) })} />
              </div>
            </div>
          ))}
        </details>
        {estimator === 'manual' && (
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={params.ellipsoid !== false} disabled={disabled}
              onChange={(e) => onParams({ ellipsoid: e.target.checked })} className="accent-accent" />
            {tr('Round the box into an ellipsoid')}
          </label>
        )}
        <button
          type="button"
          onClick={() => onParams({ mask_type: 'template', template_threshold: 0.5, bounds: FULL, dilate_voxels: 0, erode_voxels: 0, intensity_pct: 35, ellipsoid: true })}
          disabled={disabled}
          className="inline-flex items-center gap-1 text-xs text-accent-text hover:underline"
        >
          <RotateCcw size={11} /> {tr('Reset the mask settings')}
        </button>
      </div>
    </div>
  );
}
