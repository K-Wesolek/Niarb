import { useEffect, useState } from 'react';
import { Circle, Loader2, Target, Trash2 } from 'lucide-react';
import { api } from '../../services/api';
import type { RoiDefinition } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { PanelSection } from './PanelSection';
import { usePersistentState } from '../../stores/uiStateStore';
import { defaultsForKind, layerNameFor, useOverlayStore } from '../../stores/overlayStore';
import type { PanelId } from '../../stores/overlayStore';
import { t } from '../../i18n';

interface Props {
  panel: PanelId;
  /** Server path of the scan the ROI is cut out of. */
  filePath: string;
  /** Where the crosshair is right now, in this panel's voxel grid. */
  crosshair: { x: number; y: number; z: number };
  /** The atlas on screen, if any — that is what an atlas-parcel ROI uses. */
  atlasId: string | null;
  /** The parcel the crosshair is standing in, for one-click parcel ROIs. */
  crosshairParcel: { value: number; name: string | null } | null;
  /** Start expanded. The sidebar keeps it folded by default so four panels
   *  do not become a wall of controls. */
  defaultOpen?: boolean;
}

/**
 * Define a region of interest — CLAUDE.md §4.3's three routes into one panel:
 * a voxel typed in by hand, a circle of a chosen radius around the crosshair,
 * and the atlas parcel the crosshair is standing in.
 *
 * Every ROI is a real mask written to disk by the backend and recorded to the
 * session, and it is added to this panel's layer stack so the user can see
 * exactly what it covers rather than trusting a number.
 */
export function RoiPanel({
  panel,
  filePath,
  crosshair,
  atlasId,
  crosshairParcel,
  defaultOpen = false,
}: Props) {
  const addNotification = useAppStore((s) => s.addNotification);
  const addLayer = useOverlayStore((s) => s.addLayer);
  const removeLayer = useOverlayStore((s) => s.removeLayer);
  const layers = useOverlayStore((s) => s.panels[panel]);

  const [radius, setRadius] = usePersistentState('viz.roi.radius', 6);
  const [manual, setManual] = useState({ x: '', y: '', z: '' });
  const [busy, setBusy] = useState<'sphere' | 'atlas' | null>(null);
  const [rois, setRois] = usePersistentState<RoiDefinition[]>(`viz.roi.list.${panel}.${filePath}`, []);

  useEffect(() => {
    setManual({ x: String(crosshair.x), y: String(crosshair.y), z: String(crosshair.z) });
  }, [crosshair.x, crosshair.y, crosshair.z]);

  const showAsLayer = (roi: RoiDefinition) => {
    const source = { type: 'server-path' as const, path: roi.mask_path };
    const name = layerNameFor('mask', source);
    if (layers.some((l) => l.name === name)) return;
    addLayer(panel, {
      kind: 'mask',
      name,
      label: `ROI: ${roi.name}`,
      source,
      visible: true,
      ...defaultsForKind('mask'),
    });
  };

  const defineSphere = async () => {
    const x = parseInt(manual.x, 10);
    const y = parseInt(manual.y, 10);
    const z = parseInt(manual.z, 10);
    if ([x, y, z].some((v) => Number.isNaN(v))) {
      addNotification('warning', t('Enter whole numbers for x, y and z.'));
      return;
    }
    setBusy('sphere');
    try {
      const roi = await api.defineRoi({
        file_path: filePath,
        source: 'sphere',
        center_ijk: [x, y, z],
        radius_mm: radius,
        name: `sphere ${radius}mm @ (${x}, ${y}, ${z})`,
      });
      setRois((prev) => [...prev, roi]);
      showAsLayer(roi);
      addNotification('success', t('{name}: {n} voxels', { name: roi.name, n: roi.n_voxels }));
    } catch (e) {
      addNotification('error', e instanceof Error ? e.message : t('ROI could not be built'));
    }
    setBusy(null);
  };

  const defineParcel = async () => {
    if (!atlasId || !crosshairParcel?.value) return;
    setBusy('atlas');
    try {
      const roi = await api.defineRoi({
        file_path: filePath,
        source: 'atlas',
        atlas_id: atlasId,
        label_value: crosshairParcel.value,
        region_name: crosshairParcel.name || undefined,
        name: crosshairParcel.name || `parcel ${crosshairParcel.value}`,
      });
      setRois((prev) => [...prev, roi]);
      showAsLayer(roi);
      addNotification('success', t('{name}: {n} voxels', { name: roi.name, n: roi.n_voxels }));
    } catch (e) {
      addNotification('error', e instanceof Error ? e.message : t('ROI could not be built'));
    }
    setBusy(null);
  };

  const forget = (roi: RoiDefinition) => {
    setRois((prev) => prev.filter((r) => r.mask_path !== roi.mask_path));
    const name = layerNameFor('mask', { type: 'server-path', path: roi.mask_path });
    const layer = layers.find((l) => l.name === name);
    if (layer) removeLayer(panel, layer.id);
  };

  return (
    <PanelSection
      icon={<Target size={14} className="text-accent" />}
      title={t('Region of interest')}
      meta={
        rois.length ? (
          <span className="text-[11px] text-ink-muted">{t('defined: {n}', { n: rois.length })}</span>
        ) : null
      }
      defaultOpen={defaultOpen}
    >
      <div className="px-3 py-2.5 space-y-3">
        {/* Circle / sphere around a voxel — typed in, or taken from the crosshair. */}
        <div className="space-y-1.5">
          <div className="text-[11px] uppercase tracking-wide text-ink-muted">
            {t('Circle around a voxel')}
          </div>
          <div className="flex items-center gap-1">
            {(['x', 'y', 'z'] as const).map((axis) => (
              <input
                key={axis}
                value={manual[axis]}
                onChange={(e) => setManual((m) => ({ ...m, [axis]: e.target.value }))}
                className="w-full min-w-0 text-xs border border-line rounded px-1.5 py-1 bg-surface text-ink"
                aria-label={axis}
                placeholder={axis}
              />
            ))}
          </div>
          <label className="block text-[11px] text-ink-muted">
            {t('Radius {r} mm', { r: radius })}
            <input
              type="range"
              min={2}
              max={20}
              step={1}
              value={radius}
              onChange={(e) => setRadius(Number(e.target.value))}
              className="w-full accent-accent"
            />
          </label>
          <button
            onClick={defineSphere}
            disabled={busy !== null}
            className="w-full flex items-center justify-center gap-1.5 text-xs px-2 py-1.5 rounded-lg border border-line bg-surface hover:bg-surface-3 text-ink disabled:opacity-50"
          >
            {busy === 'sphere' ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Circle size={12} />
            )}
            {t('Define sphere ROI')}
          </button>
          <p className="text-[11px] text-ink-muted leading-snug">
            {t('Drawn on the slice as a circle of this radius; in the volume it is the sphere that circle cuts through, which is what the mask actually contains.')}
          </p>
        </div>

        {/* The atlas parcel under the crosshair. */}
        <div className="space-y-1.5 border-t border-line-soft pt-2.5">
          <div className="text-[11px] uppercase tracking-wide text-ink-muted">
            {t('Atlas parcel at the crosshair')}
          </div>
          {!atlasId && (
            <p className="text-[11px] text-ink-muted">{t('Apply an atlas to use this.')}</p>
          )}
          {atlasId && (
            <>
              <div className="text-xs text-ink truncate">
                {crosshairParcel?.name || (
                  <span className="text-ink-muted">{t('outside any labelled region')}</span>
                )}
              </div>
              <button
                onClick={defineParcel}
                disabled={busy !== null || !crosshairParcel?.value}
                className="w-full flex items-center justify-center gap-1.5 text-xs px-2 py-1.5 rounded-lg border border-line bg-surface hover:bg-surface-3 text-ink disabled:opacity-40"
              >
                {busy === 'atlas' ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Target size={12} />
                )}
                {t('Define parcel ROI')}
              </button>
            </>
          )}
        </div>

        {rois.length > 0 && (
          <div className="space-y-1.5 border-t border-line-soft pt-2.5">
            <div className="text-[11px] uppercase tracking-wide text-ink-muted">
              {t('Defined in this session')}
            </div>
            {rois.map((roi) => (
              <div
                key={roi.mask_path}
                className="flex items-start gap-1.5 text-[11px] bg-surface rounded border border-line-soft px-2 py-1.5"
              >
                <div className="flex-1 min-w-0">
                  <div className="text-ink truncate">{roi.name}</div>
                  <div className="text-[11px] text-ink-muted">
                    {t('{n} voxels · {vol} mm³ · centre ({xyz}) mm', { n: roi.n_voxels, vol: Math.round(roi.volume_mm3), xyz: roi.center_mni.map((v) => Math.round(v)).join(', ') })}
                  </div>
                </div>
                <button
                  onClick={() => forget(roi)}
                  className="text-ink-muted hover:text-signal-neg"
                  title={t('Remove from this list and from the layer stack (the mask file stays on disk)')}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </PanelSection>
  );
}
