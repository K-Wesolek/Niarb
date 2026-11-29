import { useState } from 'react';
import { Grid3x3, Info, Loader2 } from 'lucide-react';
import { api } from '../../services/api';
import type { AtlasConnectivityResult } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { qcPlotUrl } from '../preprocessing/QcPanel';
import { PanelSection } from './PanelSection';
import { usePersistentState } from '../../stores/uiStateStore';
import { N_, t, tb } from '../../i18n';

/** The four measures nilearn can compute for a single subject. `tangent` is
 *  absent on purpose: it needs a group, and the backend rejects it. */
const KINDS: Array<{ id: string; name: string; blurb: string }> = [
  {
    id: 'correlation',
    name: N_('Correlation'),
    blurb:
      N_('Plain Pearson r between each pair of regions\' average BOLD signal. The standard, and the easiest to read: +1 means the two regions rise and fall together.'),
  },
  {
    id: 'partial correlation',
    name: N_('Partial correlation'),
    blurb:
      N_('Correlation between two regions after removing what every other region explains. Closer to "direct" coupling, but noisier with few timepoints.'),
  },
  {
    id: 'covariance',
    name: N_('Covariance'),
    blurb:
      N_('Unnormalised co-variation. Same shape as correlation but in signal units, so large-variance regions dominate.'),
  },
  {
    id: 'precision',
    name: N_('Precision'),
    blurb:
      N_('The inverse covariance matrix — the algebra behind partial correlation. Useful when you want the raw conditional-dependence numbers.'),
  },
];

interface Props {
  /** Server path of the 4D scan to correlate. */
  filePath: string;
  /** The atlas currently on screen, so the matrix matches what the user sees. */
  atlasId: string | null;
  atlasThreshold: number | null;
  /** Start expanded. Folded by default in the sidebar. */
  defaultOpen?: boolean;
}

/**
 * Region x region connectivity from the atlas that is on the brain.
 *
 * The result is recorded into the session by the backend, so it appears in the
 * Notebook with the exact nilearn call that produced it — this panel only
 * shows it and never re-renders the numbers itself.
 */
export function AtlasConnectivityPanel({
  filePath,
  atlasId,
  atlasThreshold,
  defaultOpen = false,
}: Props) {
  const addNotification = useAppStore((s) => s.addNotification);
  const setCurrentPage = useAppStore((s) => s.setCurrentPage);

  const [kind, setKind] = usePersistentState('viz.matrix.kind', 'correlation');
  const [split, setSplit] = usePersistentState('viz.matrix.split', false);
  const [resampling, setResampling] = usePersistentState<'data' | 'labels'>('viz.matrix.resampling', 'data');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<AtlasConnectivityResult | null>(null);
  const [showInfo, setShowInfo] = useState(false);

  const run = async () => {
    if (!atlasId) return;
    setRunning(true);
    try {
      const res = await api.atlasConnectivity({
        file_path: filePath,
        atlas_id: atlasId,
        threshold: atlasThreshold,
        kind,
        split_hemispheres: split,
        resampling_target: resampling,
      });
      setResult(res);
      addNotification(
        'success',
        t('{n}×{n} matrix saved to the notebook.', { n: res.n_regions_retained }),
      );
    } catch (e) {
      addNotification(
        'error',
        e instanceof Error ? e.message : t('Region x region connectivity failed'),
      );
    }
    setRunning(false);
  };

  const kindInfo = KINDS.find((k) => k.id === kind);
  const lost = result ? result.n_regions_total - result.n_regions_retained : 0;

  return (
    <PanelSection
      icon={<Grid3x3 size={14} className="text-accent" />}
      title={t('Region × region matrix')}
      defaultOpen={defaultOpen}
      actions={
        <button
          onClick={() => setShowInfo((v) => !v)}
          className="text-ink-muted hover:text-accent"
          title={t('What is this?')}
        >
          <Info size={13} />
        </button>
      }
    >
      <div className="px-3 py-2.5 space-y-2.5">
        {showInfo && (
          <p className="text-[11px] text-ink-muted leading-snug bg-surface rounded border border-line-soft p-2">
            {t('Each atlas parcel\'s voxels are averaged into one time series, then every pair of parcels is compared. The result is the connectivity matrix you see in papers: rows and columns are regions, colour is how strongly they move together. It is computed on the file this panel points at — preprocess and denoise first if you want it to mean anything.')}
          </p>
        )}

        {!atlasId && (
          <p className="text-xs text-ink-muted">
            {t('Apply an atlas in the Atlas panel first — the matrix is built from its regions.')}
          </p>
        )}

        {atlasId && (
          <>
            <label className="block text-[11px] text-ink-muted">
              {t('Measure')}
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                className="mt-1 w-full text-xs border border-line rounded px-1.5 py-1 bg-surface text-ink"
              >
                {KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {t(k.name)}
                  </option>
                ))}
              </select>
            </label>
            {kindInfo && (
              <p className="text-[11px] text-ink-muted leading-snug">{t(kindInfo.blurb)}</p>
            )}

            <label className="flex items-start gap-2 text-[11px] text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={split}
                onChange={(e) => setSplit(e.target.checked)}
                className="mt-0.5 accent-accent"
              />
              <span>
                {t('Split hemispheres')}
                <span className="block text-[11px] text-ink-muted">
                  {t('Harvard-Oxford and Yeo put one label on both sides, so a region\'s time series otherwise averages left and right together.')}
                </span>
              </span>
            </label>

            <label className="block text-[11px] text-ink-muted">
              {t('Line the atlas up by')}
              <select
                value={resampling}
                onChange={(e) => setResampling(e.target.value as 'data' | 'labels')}
                className="mt-1 w-full text-xs border border-line rounded px-1.5 py-1 bg-surface text-ink"
              >
                <option value="data">{t('Resample the atlas onto my scan (fast)')}</option>
                <option value="labels">
                  {t('Resample my scan onto the atlas (slower, keeps small parcels)')}
                </option>
              </select>
            </label>

            <button
              onClick={run}
              disabled={running}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs rounded-lg bg-accent text-on-accent hover:opacity-90 disabled:opacity-50"
            >
              {running ? <Loader2 size={13} className="animate-spin" /> : <Grid3x3 size={13} />}
              {running ? t('Computing…') : t('Generate matrix')}
            </button>
          </>
        )}

        {result && (
          <div className="space-y-2 pt-1">
            <img
              src={qcPlotUrl(result.plot_url)}
              alt={t('{atlas_name} {kind} matrix', { atlas_name: tb(result.atlas_name), kind: t(KINDS.find((k) => k.id === result.kind)?.name ?? result.kind) })}
              className="w-full rounded border border-line-soft bg-black"
            />
            <div
              className={`text-[11px] leading-snug rounded border p-2 ${
                lost > 0
                  ? 'border-signal-warn text-signal-warn bg-signal-warn-soft'
                  : 'border-line-soft text-ink-muted bg-surface'
              }`}
            >
              {tb(result.note)}
            </div>
            <div className="text-[11px] text-ink-muted">
              {t('{n} regions · {tp} timepoints', { n: result.n_regions_retained, tp: result.n_timepoints })} ·{' '}
              {t(KINDS.find((k) => k.id === result.kind)?.name ?? result.kind)}
              {result.split_hemispheres ? t(' · L/R split') : ''}
            </div>
            <div className="flex gap-2">
              <a
                href={qcPlotUrl(result.csv_url)}
                download
                className="flex-1 text-center text-xs px-2 py-1 rounded-lg border border-line bg-surface hover:bg-surface-3 text-ink"
              >
                {t('Matrix CSV')}
              </a>
              <button
                onClick={() => setCurrentPage('notebook')}
                className="flex-1 text-xs px-2 py-1 rounded-lg border border-line bg-surface hover:bg-surface-3 text-ink"
              >
                {t('Open in Notebook')}
              </button>
            </div>
          </div>
        )}
      </div>
    </PanelSection>
  );
}
