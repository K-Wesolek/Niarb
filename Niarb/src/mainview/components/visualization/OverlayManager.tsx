import { useEffect, useMemo, useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FolderOpen,
  History,
  Layers,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { usePersistentState } from '../../stores/uiStateStore';
import {
  KIND_LABEL,
  baseName,
  defaultsForKind,
  layerNameFor,
  useOverlayStore,
} from '../../stores/overlayStore';
import type { LayerKind, OverlayLayer, PanelId } from '../../stores/overlayStore';
import { N_, t, tb, tn } from '../../i18n';

/** Colormaps a user can pick for a continuous layer. Label images are not in
 *  this list on purpose — their colours come from the atlas LUT. */
const CONTINUOUS_COLORMAPS = [
  { id: 'gray', name: N_('Grayscale') },
  { id: 'warm', name: N_('Warm (red→yellow)') },
  { id: 'hot', name: N_('Hot') },
  { id: 'cool', name: N_('Cool') },
  { id: 'winter', name: N_('Winter') },
  { id: 'viridis', name: N_('Viridis') },
  { id: 'plasma', name: N_('Plasma') },
  { id: 'inferno', name: N_('Inferno') },
  { id: 'bone', name: N_('Bone') },
  { id: 'red', name: N_('Red') },
  { id: 'green', name: N_('Green') },
  { id: 'blue', name: N_('Blue') },
];

/** CSS gradient that previews a colormap in the layer row. */
const COLORMAP_SWATCH: Record<string, string> = {
  gray: 'linear-gradient(90deg,#000,#fff)',
  warm: 'linear-gradient(90deg,#7f0000,#ff3b00,#ffd400)',
  hot: 'linear-gradient(90deg,#000,#d00,#ff0,#fff)',
  cool: 'linear-gradient(90deg,#0ff,#f0f)',
  winter: 'linear-gradient(90deg,#00f,#0f8)',
  viridis: 'linear-gradient(90deg,#440154,#31688e,#35b779,#fde725)',
  plasma: 'linear-gradient(90deg,#0d0887,#9c179e,#ed7953,#f0f921)',
  inferno: 'linear-gradient(90deg,#000004,#781c6d,#ed6925,#fcffa4)',
  bone: 'linear-gradient(90deg,#000,#546478,#fff)',
  red: 'linear-gradient(90deg,#000,#f00)',
  green: 'linear-gradient(90deg,#000,#0f0)',
  blue: 'linear-gradient(90deg,#000,#00f)',
  roi_i256:
    'linear-gradient(90deg,#e6194b,#3cb44b,#ffe119,#4363d8,#f58231,#911eb4,#46f0f0,#f032e6)',
};

const KIND_TONE: Record<LayerKind, string> = {
  base: 'bg-surface-3 text-ink',
  preprocessed: 'bg-accent-soft text-accent',
  mask: 'bg-signal-neg-soft text-signal-neg',
  segmentation: 'bg-signal-warn-soft text-signal-warn',
  statmap: 'bg-signal-warn-soft text-signal-warn',
  atlas: 'bg-signal-pos-soft text-signal-pos',
  template: 'bg-surface-3 text-ink',
};

/**
 * What a file most likely is, from its name — so adding a layer never asks the
 * user to classify it first. Only decides the starting colormap/threshold;
 * every one of those stays editable on the layer.
 */
export function inferLayerKind(path: string): LayerKind {
  const name = baseName(path).toLowerCase();
  if (/(^|[_\-.])(mask|brainmask)([_\-.]|$)|_bet_mask|desc-brain_mask/.test(name)) return 'mask';
  if (/(^|[_\-.])(seg|dseg|aseg|labels?|parc|probseg)([_\-.]|$)/.test(name)) return 'segmentation';
  if (/(zstat|tstat|fstat|zmap|tmap|fmap|corr|seed|stat|cope|pe\d*|effect|_r_|pval)/.test(name)) {
    return 'statmap';
  }
  return 'preprocessed';
}

interface Props {
  panel: PanelId;
  /** Server paths this session produced, offered as one-click overlays. */
  sessionOutputs?: Array<{ path: string; label: string; kind: LayerKind }>;
}

/**
 * The layer stack for one panel — FSLeyes / MRIcroGL style.
 *
 * Top row = drawn last (on top). Every control writes straight into
 * `overlayStore`; the viewer reconciles from there, so toggling an overlay
 * never touches the volume underneath it.
 */
export function OverlayManager({ panel, sessionOutputs = [] }: Props) {
  const layers = useOverlayStore((s) => s.panels[panel]);
  const addLayer = useOverlayStore((s) => s.addLayer);
  const removeLayer = useOverlayStore((s) => s.removeLayer);
  const update = useOverlayStore((s) => s.update);
  const reorder = useOverlayStore((s) => s.reorder);
  const backendStatus = useAppStore((s) => s.backendStatus);
  const addNotification = useAppStore((s) => s.addNotification);

  const [sessionOpen, setSessionOpen] = usePersistentState('viz.layers.sessionOpen', false);

  // Top of the list = top of the stack.
  const ordered = useMemo(
    () => [...layers].sort((a, b) => b.order - a.order),
    [layers],
  );

  const hasTemplate = layers.some((l) => l.kind === 'template');

  const addFromPath = (path: string, kind: LayerKind, label?: string) => {
    const source = { type: 'server-path' as const, path };
    const name = layerNameFor(kind, source);
    if (layers.some((l) => l.name === name)) {
      addNotification('info', t('{name} is already a layer here.', { name: label || baseName(path) }));
      return;
    }
    addLayer(panel, {
      kind,
      name,
      label: label || baseName(path),
      source,
      visible: true,
      ...defaultsForKind(kind),
    });
  };

  const addTemplate = async () => {
    const source = { type: 'template' as const };
    const name = layerNameFor('template', source);
    const existing = layers.find((l) => l.name === name);
    if (existing) {
      update(panel, existing.id, { visible: !existing.visible });
      return;
    }
    try {
      // Fail loudly if the template is not in this build, rather than adding a
      // layer that will quietly never render.
      const info = await api.getTemplateInfo();
      addLayer(panel, {
        kind: 'template',
        name,
        label: info.name,
        source,
        visible: true,
        ...defaultsForKind('template'),
      });
      addNotification(
        'info',
        `${tb(info.note)} ${t('It is added at 50 % opacity — fade it against your scan to see how they line up.')}`,
      );
    } catch (e) {
      addNotification(
        'error',
        e instanceof Error ? e.message : t('The MNI152 template could not be loaded.'),
      );
    }
  };

  const addFromDisk = async () => {
    const path = await api.pickFile();
    if (!path) return;
    const kind = inferLayerKind(path);
    addFromPath(path, kind);
    addNotification('success', t('Layer added: {name} ({kind})', { name: baseName(path), kind: t(KIND_LABEL[kind]) }));
  };

  const quick =
    'flex flex-col items-center justify-center gap-1 px-2 py-2.5 rounded-lg border text-[11px] font-medium transition-colors disabled:opacity-40';

  return (
    <div className="border border-accent/40 rounded-xl bg-surface-2 shadow-sm">
      <div className="flex items-center gap-2 px-3 py-2.5 border-b border-line">
        <Layers size={18} className="text-accent" />
        <h3 className="text-base font-semibold text-ink">{t('Layers')}</h3>
        <span className="text-[11px] text-ink-muted">
          {t('panel {p}', { p: panel })} · {tn(layers.length, ['{n} layer', '{n} layers'], ['{n} warstwa', '{n} warstwy', '{n} warstw'])}
        </span>
      </div>

      {/* Add a layer — always visible, one click each. */}
      <div className="grid grid-cols-3 gap-2 px-3 py-2.5 border-b border-line">
        <button
          onClick={addTemplate}
          disabled={!backendStatus.connected}
          className={`${quick} ${
            hasTemplate
              ? 'border-accent bg-accent-soft text-accent'
              : 'border-line bg-surface hover:bg-surface-3 text-ink'
          }`}
          title={t('Overlay the bundled MNI152 2 mm brain template (click again to hide it)')}
        >
          <Brain size={16} /> MNI152
        </button>
        <button
          onClick={() => setSessionOpen(!sessionOpen)}
          disabled={sessionOutputs.length === 0}
          className={`${quick} ${
            sessionOpen
              ? 'border-accent bg-accent-soft text-accent'
              : 'border-line bg-surface hover:bg-surface-3 text-ink'
          }`}
          title={t('Add a scan, preprocessing output, mask or segmentation from this session')}
        >
          <History size={16} /> {t('Session')}
        </button>
        <button
          onClick={addFromDisk}
          disabled={!backendStatus.connected}
          className={`${quick} border-line bg-surface hover:bg-surface-3 text-ink`}
          title={t('Add a layer on top of the stack — open a NIfTI from anywhere on disk (e.g. an FSL map)')}
        >
          <FolderOpen size={16} /> {t('From disk')}
        </button>
      </div>

      {sessionOpen && sessionOutputs.length > 0 && (
        <div className="px-3 py-2 border-b border-line bg-surface space-y-1 max-h-48 overflow-y-auto">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wide text-ink-muted">
              {t('From this session')}
            </span>
            <button
              onClick={() => setSessionOpen(false)}
              className="text-ink-muted hover:text-ink"
              title={t('Close')}
            >
              <X size={12} />
            </button>
          </div>
          {sessionOutputs.map((o) => {
            const kind = o.kind === 'preprocessed' ? inferLayerKind(o.path) : o.kind;
            return (
              <button
                key={o.path}
                onClick={() => addFromPath(o.path, kind, o.label)}
                className="w-full flex items-center gap-2 text-left text-xs px-2 py-1.5 rounded-lg border border-line-soft hover:border-accent hover:bg-accent-soft text-ink"
                title={o.path}
              >
                <span className="flex-1 truncate">{tb(o.label)}</span>
                <span className={`text-[11px] uppercase px-1.5 py-0.5 rounded ${KIND_TONE[kind]}`}>
                  {t(KIND_LABEL[kind])}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="p-2 space-y-2">
        {ordered.length === 0 && (
          <p className="px-2 py-4 text-xs text-ink-muted text-center">
            {t('No layers yet. Load a file on the Setup page, or add one above.')}
          </p>
        )}
        {ordered.map((layer) => (
          <LayerRow
            key={layer.id}
            layer={layer}
            isTop={layer.order === layers.length - 1}
            onToggle={() => update(panel, layer.id, { visible: !layer.visible })}
            onOpacity={(v) => update(panel, layer.id, { opacity: v })}
            onColormap={(v) => update(panel, layer.id, { colormap: v })}
            onThreshold={(min, max) => update(panel, layer.id, { threshold: { min, max } })}
            onUp={() => reorder(panel, layer.id, 'up')}
            onDown={() => reorder(panel, layer.id, 'down')}
            onRemove={() => removeLayer(panel, layer.id)}
          />
        ))}
      </div>
    </div>
  );
}

function LayerRow({
  layer,
  isTop,
  onToggle,
  onOpacity,
  onColormap,
  onThreshold,
  onUp,
  onDown,
  onRemove,
}: {
  layer: OverlayLayer;
  isTop: boolean;
  onToggle: () => void;
  onOpacity: (v: number) => void;
  onColormap: (v: string) => void;
  onThreshold: (min: number, max: number) => void;
  onUp: () => void;
  onDown: () => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = usePersistentState(`viz.layer.${layer.id}.open`, false);
  const isLabelImage = Boolean(layer.labels?.length) || layer.colormap === 'roi_i256';
  const isBase = layer.kind === 'base';
  const swatch = COLORMAP_SWATCH[isLabelImage ? 'roi_i256' : layer.colormap] ?? COLORMAP_SWATCH.gray;

  return (
    <div
      className={`rounded-lg border bg-surface px-2.5 py-2 transition-opacity ${
        layer.visible ? 'border-line' : 'border-line-soft opacity-60'
      }`}
    >
      <div className="flex items-center gap-2">
        <button
          onClick={onToggle}
          className={`p-1 rounded-md ${
            layer.visible ? 'text-accent bg-accent-soft' : 'text-ink-muted bg-surface-3'
          }`}
          title={layer.visible ? t('Hide this layer') : t('Show this layer')}
        >
          {layer.visible ? <Eye size={15} /> : <EyeOff size={15} />}
        </button>
        <div className="flex-1 min-w-0" title={layer.name}>
          <div className="text-sm text-ink truncate leading-tight">{tb(layer.label)}</div>
          <div className="mt-1 h-1.5 rounded-full" style={{ background: swatch }} />
        </div>
        <span
          className={`text-[11px] uppercase tracking-wide px-1.5 py-0.5 rounded ${KIND_TONE[layer.kind]}`}
        >
          {t(KIND_LABEL[layer.kind])}
        </span>
      </div>

      <div className="flex items-center gap-2 mt-2">
        <span className="text-[11px] text-ink-muted w-9 tabular-nums">
          {Math.round(layer.opacity * 100)}%
        </span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={layer.opacity}
          onChange={(e) => onOpacity(parseFloat(e.target.value))}
          className="flex-1 accent-accent"
          aria-label={t('Opacity')}
        />
        <button
          onClick={() => setOpen(!open)}
          className={`p-0.5 ${open ? 'text-accent' : 'text-ink-muted hover:text-ink'}`}
          title={t('Colormap and threshold')}
        >
          <SlidersHorizontal size={13} />
        </button>
        <button
          onClick={onUp}
          disabled={isBase || isTop}
          className="p-0.5 text-ink-muted hover:text-ink disabled:opacity-25"
          title={t('Move up (drawn later)')}
        >
          <ChevronUp size={14} />
        </button>
        <button
          onClick={onDown}
          disabled={isBase || layer.order <= 1}
          className="p-0.5 text-ink-muted hover:text-ink disabled:opacity-25"
          title={t('Move down')}
        >
          <ChevronDown size={14} />
        </button>
        <button
          onClick={onRemove}
          disabled={isBase}
          className="p-0.5 text-ink-muted hover:text-signal-neg disabled:opacity-25"
          title={isBase ? t('The base volume is replaced, not removed') : t('Remove this layer')}
        >
          <Trash2 size={13} />
        </button>
      </div>

      {open && (
        <div className="mt-2 pt-2 border-t border-line-soft space-y-2">
          {!isLabelImage && (
            <label className="block text-[11px] text-ink-muted">
              {t('Colormap')}
              <select
                value={layer.colormap}
                onChange={(e) => onColormap(e.target.value)}
                className="mt-0.5 w-full text-xs border border-line rounded px-1.5 py-1 bg-surface text-ink"
              >
                {CONTINUOUS_COLORMAPS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {t(c.name)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {isLabelImage && (
            <p className="text-[11px] text-ink-muted leading-snug">
              {t('Colours come from the atlas\' own lookup table, so each parcel keeps its canonical colour. Nearest-neighbour sampling is forced while a label image is visible.')}
            </p>
          )}

          {layer.threshold.max > 0 && (
            <label className="block text-[11px] text-ink-muted">
              {t('Show |value| ≥')}{' '}{layer.threshold.min.toFixed(2)}
              <input
                type="range"
                min={0}
                max={layer.threshold.max}
                step={layer.threshold.max / 100}
                value={layer.threshold.min}
                onChange={(e) => onThreshold(parseFloat(e.target.value), layer.threshold.max)}
                className="w-full accent-accent"
              />
            </label>
          )}
          <p className="text-[11px] text-ink-muted/80 break-all">{layer.name}</p>
        </div>
      )}
    </div>
  );
}

/**
 * Keep one panel's base layer in step with the file that panel shows.
 * Extracted so the page stays declarative and this rule lives in one place.
 */
export function useBaseLayerSync(
  panel: PanelId,
  file: { id: string; name: string; serverPath?: string } | null | undefined,
) {
  const setBaseLayer = useOverlayStore((s) => s.setBaseLayer);
  const layers = useOverlayStore((s) => s.panels[panel]);

  useEffect(() => {
    if (!file) return;
    // Prefer the server path: it survives a reload, and it is the same bytes
    // the backend analysed. The in-memory File is the fallback for a volume
    // the user dropped in without the backend running.
    const source = file.serverPath
      ? { type: 'server-path' as const, path: file.serverPath }
      : { type: 'client-file' as const, fileId: file.id };
    const name = layerNameFor('base', source);
    const current = layers.find((l) => l.kind === 'base');
    if (current?.name === name) return;
    setBaseLayer(panel, {
      name,
      label: file.name || baseName(name),
      source,
      visible: true,
      ...defaultsForKind('base'),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, file?.id, file?.serverPath]);
}
