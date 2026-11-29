import { useCallback, useEffect, useState } from 'react';
import { Loader2, Map as MapIcon } from 'lucide-react';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { PanelSection } from './PanelSection';
import { usePersistentState } from '../../stores/uiStateStore';
import { defaultsForKind, layerNameFor, useOverlayStore } from '../../stores/overlayStore';
import type { AtlasLabelEntry, PanelId } from '../../stores/overlayStore';
import { t, tb } from '../../i18n';

interface AtlasEntry {
  id: string;
  name: string;
  description: string;
  region_count: number;
}

/** Parcellations not offered in the viewer. Destrieux is a surface-scale
 *  sulcal/gyral atlas; on volumetric scans it is unreadable noise. */
const HIDDEN_IN_VIEWER = new Set(['destrieux']);

interface Props {
  panel: PanelId;
  /** Which parcel the crosshair is standing in, if this panel shows an atlas. */
  crosshairRegion?: { atlasId: string; value: number; name: string | null } | null;
  /** Optional notification hook. The page derives the active atlas from the
   *  layer stack itself, so nothing depends on this firing. */
  onAtlasChange?: (atlasId: string | null, threshold: number | null) => void;
}

/**
 * Turn an atlas on for one panel and re-segment it.
 *
 * The atlas is a normal layer in `overlayStore` — nothing special — so it can
 * be hidden, re-ordered and faded like any other. The only thing that lives
 * here is the probability threshold, because it belongs to the atlas source
 * rather than to how the layer is drawn.
 */
export function AtlasPanel({ panel, crosshairRegion, onAtlasChange }: Props) {
  const layers = useOverlayStore((s) => s.panels[panel]);
  const addLayer = useOverlayStore((s) => s.addLayer);
  const removeLayer = useOverlayStore((s) => s.removeLayer);
  const update = useOverlayStore((s) => s.update);
  const backendStatus = useAppStore((s) => s.backendStatus);
  const addNotification = useAppStore((s) => s.addNotification);

  const [atlases, setAtlases] = useState<AtlasEntry[]>([]);
  const [selected, setSelected] = usePersistentState<string>('viz.atlas.selected', 'harvard_oxford');
  const [loading, setLoading] = useState(false);
  const [thresholdSupported, setThresholdSupported] = useState(false);
  const [threshold, setThreshold] = useState<number | null>(null);
  const [thresholdReason, setThresholdReason] = useState<string | null>(null);
  const [labels, setLabels] = useState<AtlasLabelEntry[]>([]);
  /** How much of the atlas actually survives at the current threshold — a
   *  measured count from the served volume, never an assumption. */
  const [coverage, setCoverage] = useState<{
    present: number;
    total: number;
    missing: string[];
  } | null>(null);

  const atlasLayer = layers.find((l) => l.kind === 'atlas');
  const active = Boolean(atlasLayer);

  useEffect(() => {
    if (!backendStatus.connected) return;
    api
      .getAvailableAtlases()
      .then((list) =>
        setAtlases((list as AtlasEntry[]).filter((a) => !HIDDEN_IN_VIEWER.has(a.id))),
      )
      .catch(() => setAtlases([]));
  }, [backendStatus.connected]);

  /** Labels + threshold capability for one atlas. Both are cheap JSON. */
  const loadMeta = useCallback(
    async (atlasId: string) => {
      setLoading(true);
      try {
        const [labelList, info] = await Promise.all([
          api.getAtlasLabels(atlasId),
          api.getAtlasThresholdInfo(atlasId).catch(() => null),
        ]);
        setLabels(labelList as AtlasLabelEntry[]);
        setThresholdSupported(Boolean(info?.supports_threshold));
        setThreshold(info?.supports_threshold ? info.default_threshold : null);
        setThresholdReason(info?.supports_threshold ? null : info?.reason ?? null);
        setCoverage(
          info?.supports_threshold && info.n_regions_present != null
            ? {
                present: info.n_regions_present,
                total: info.n_regions_total ?? 0,
                missing: info.missing_regions ?? [],
              }
            : null,
        );
        return { labelList: labelList as AtlasLabelEntry[], info };
      } catch (err) {
        addNotification(
          'error',
          err instanceof Error ? err.message : t('Atlas labels could not be loaded.'),
        );
        return null;
      } finally {
        setLoading(false);
      }
    },
    [addNotification],
  );

  // A restored layer stack (tab switch, reload, resume) already has an atlas
  // layer: re-read its labels and keep the user's threshold, not the default.
  const restoredAtlasId =
    atlasLayer?.source.type === 'atlas' ? atlasLayer.source.atlasId : null;
  useEffect(() => {
    if (!restoredAtlasId || !backendStatus.connected) return;
    const userThreshold =
      atlasLayer?.source.type === 'atlas' ? atlasLayer.source.threshold ?? null : null;
    void loadMeta(restoredAtlasId).then((meta) => {
      if (meta?.info?.supports_threshold && userThreshold != null) setThreshold(userThreshold);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoredAtlasId, backendStatus.connected, panel]);

  const applyAtlas = async (atlasId: string) => {
    const meta = await loadMeta(atlasId);
    if (!meta) return;
    const thr = meta.info?.supports_threshold ? meta.info.default_threshold : null;
    const source = { type: 'atlas' as const, atlasId, threshold: thr };
    const name = layerNameFor('atlas', source);
    const entry = atlases.find((a) => a.id === atlasId);

    if (atlasLayer) removeLayer(panel, atlasLayer.id);
    addLayer(panel, {
      kind: 'atlas',
      name,
      label: entry?.name || atlasId,
      source,
      visible: true,
      labels: meta.labelList,
      ...defaultsForKind('atlas'),
    });
    onAtlasChange?.(atlasId, thr);
  };

  const removeAtlas = () => {
    if (atlasLayer) removeLayer(panel, atlasLayer.id);
    onAtlasChange?.(null, null);
  };

  /** Re-segment: change the source, which changes the URL, which makes the
   *  viewer reload only this layer. Then re-measure how many regions are left,
   *  because at a high threshold some stop existing altogether. */
  const applyThreshold = (value: number) => {
    setThreshold(value);
    if (!atlasLayer || atlasLayer.source.type !== 'atlas') return;
    const atlasId = atlasLayer.source.atlasId;
    update(panel, atlasLayer.id, {
      source: { ...atlasLayer.source, threshold: value },
    });
    onAtlasChange?.(atlasId, value);
    api
      .getAtlasThresholdInfo(atlasId, value)
      .then((info) =>
        setCoverage(
          info.n_regions_present != null
            ? {
                present: info.n_regions_present,
                total: info.n_regions_total ?? 0,
                missing: info.missing_regions ?? [],
              }
            : null,
        ),
      )
      .catch(() => setCoverage(null));
  };

  const selectedEntry = atlases.find((a) => a.id === selected);

  return (
    <PanelSection
      icon={<MapIcon size={14} className="text-accent" />}
      title={t('Atlas')}
      meta={loading ? <Loader2 size={12} className="animate-spin text-ink-muted" /> : null}
      actions={
        active ? (
          <button
            onClick={removeAtlas}
            className="text-xs px-2 py-1 rounded-lg border border-line bg-surface hover:bg-surface-3 text-ink"
          >
            {t('Remove')}
          </button>
        ) : (
          <button
            onClick={() => applyAtlas(selected)}
            disabled={!backendStatus.connected}
            className="text-xs px-2 py-1 rounded-lg border border-accent bg-accent-soft text-accent disabled:opacity-40"
          >
            {t('Apply')}
          </button>
        )
      }
    >

      <div className="px-3 py-2.5 space-y-2.5">
        {!backendStatus.connected && (
          <p className="text-xs text-signal-neg">
            {t('Atlases need Niarb\'s analysis engine, which is not responding. Close Niarb and open it again.')}
          </p>
        )}

        <label className="block text-[11px] text-ink-muted">
          {t('Parcellation')}
          <select
            value={active && atlasLayer?.source.type === 'atlas'
              ? atlasLayer.source.atlasId
              : selected}
            onChange={(e) => {
              setSelected(e.target.value);
              if (active) applyAtlas(e.target.value);
            }}
            className="mt-1 w-full text-xs border border-line rounded px-1.5 py-1 bg-surface text-ink"
          >
            {atlases.map((a) => (
              <option key={a.id} value={a.id}>
                {tb(a.name)} ({a.region_count})
              </option>
            ))}
            {atlases.length === 0 && <option value="harvard_oxford">{t('Harvard-Oxford')}</option>}
          </select>
        </label>
        {selectedEntry && (
          <p className="text-[11px] text-ink-muted leading-snug">{tb(selectedEntry.description)}</p>
        )}

        {active && thresholdSupported && threshold != null && (
          <div>
            <label className="block text-[11px] text-ink-muted">
              {t('Probability threshold: {n}%', { n: threshold })}
              <input
                type="range"
                min={1}
                max={95}
                step={1}
                value={threshold}
                onChange={(e) => applyThreshold(Number(e.target.value))}
                className="w-full accent-accent"
              />
            </label>
            <p className="text-[11px] text-ink-muted leading-snug">
              {t('A voxel joins a region only where that region\'s probability reaches this number, so higher means smaller, more confident parcels.')}
            </p>
            {coverage && (
              <p
                className={`mt-1 text-[11px] leading-snug rounded border px-1.5 py-1 ${
                  coverage.present < coverage.total
                    ? 'border-signal-warn text-signal-warn bg-signal-warn-soft'
                    : 'border-line-soft text-ink-muted bg-surface'
                }`}
                title={coverage.missing.join(', ')}
              >
                {t('{n} of {total} regions still have voxels here', { n: coverage.present, total: coverage.total })}
                {coverage.present < coverage.total &&
                  t(' — {v} disappear at this threshold and cannot be in a matrix.', { v: coverage.total - coverage.present })}
              </p>
            )}
          </div>
        )}
        {active && !thresholdSupported && thresholdReason && (
          <p className="text-[11px] text-ink-muted leading-snug">{tb(thresholdReason)}</p>
        )}

        {active && (
          <div className="bg-surface rounded border border-line-soft px-2 py-1.5">
            <div className="text-[11px] uppercase tracking-wide text-ink-muted">
              {t('At the crosshair')}
            </div>
            <div className="text-xs font-medium text-ink break-words">
              {crosshairRegion?.name || (
                <span className="text-ink-muted font-normal">
                  {t('outside any labelled region')}
                </span>
              )}
            </div>
            <div className="text-[11px] text-ink-muted">
              {t('regions with labels in this atlas: {n}', { n: labels.length })}
            </div>
          </div>
        )}
      </div>
    </PanelSection>
  );
}
