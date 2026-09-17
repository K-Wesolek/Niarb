import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FolderOpen,
  Layers,
  Map as MapIcon,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import {
  KIND_LABEL,
  baseName,
  defaultsForKind,
  layerNameFor,
  useOverlayStore,
} from '../../stores/overlayStore';
import type { LayerKind, OverlayLayer, PanelId } from '../../stores/overlayStore';

/** Colormaps a user can pick for a continuous layer. Label images are not in
 *  this list on purpose — their colours come from the atlas LUT. */
const CONTINUOUS_COLORMAPS = [
  { id: 'gray', name: 'Grayscale' },
  { id: 'warm', name: 'Warm (red→yellow)' },
  { id: 'hot', name: 'Hot' },
  { id: 'cool', name: 'Cool' },
  { id: 'winter', name: 'Winter' },
  { id: 'viridis', name: 'Viridis' },
  { id: 'plasma', name: 'Plasma' },
  { id: 'inferno', name: 'Inferno' },
  { id: 'bone', name: 'Bone' },
  { id: 'red', name: 'Red' },
  { id: 'green', name: 'Green' },
  { id: 'blue', name: 'Blue' },
];

const OVERLAY_KINDS: Array<{ id: LayerKind; label: string; hint: string }> = [
  { id: 'preprocessed', label: 'Preprocessed volume', hint: 'An output of the preprocessing or denoising chain' },
  { id: 'statmap', label: 'Statistical map', hint: 'A correlation / F map, thresholded like FSLeyes' },
  { id: 'mask', label: 'Mask', hint: 'A binary mask — brain mask, ROI mask' },
  { id: 'segmentation', label: 'Segmentation', hint: 'A label image, e.g. tissue classes' },
];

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

  const [addOpen, setAddOpen] = useState(false);

  // Top of the list = top of the stack.
  const ordered = useMemo(
    () => [...layers].sort((a, b) => b.order - a.order),
    [layers],
  );

  const addFromPath = (path: string, kind: LayerKind, label?: string) => {
    const source = { type: 'server-path' as const, path };
    const name = layerNameFor(kind, source);
    if (layers.some((l) => l.name === name)) {
      addNotification('info', `${label || baseName(path)} is already a layer here.`);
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
    setAddOpen(false);
  };

  const addTemplate = async () => {
    const source = { type: 'template' as const };
    const name = layerNameFor('template', source);
    if (layers.some((l) => l.name === name)) {
      addNotification('info', 'The MNI152 template is already a layer here.');
      setAddOpen(false);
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
        `${info.note} It is added at 50 % opacity — fade it against your scan to see how they line up.`,
      );
    } catch (e) {
      addNotification(
        'error',
        e instanceof Error ? e.message : 'The MNI152 template could not be loaded.',
      );
    }
    setAddOpen(false);
  };

  const addFromDisk = async () => {
    const path = await api.pickFile();
    if (!path) return;
    addFromPath(path, 'statmap');
    addNotification('success', `Overlay added: ${baseName(path)}`);
  };

  return (
    <div className="border border-line rounded-lg bg-surface-2">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-line">
        <Layers size={14} className="text-accent" />
        <h3 className="text-sm font-semibold text-ink">Layers</h3>
        <span className="text-[10px] text-ink-muted">panel {panel}</span>
        <button
          onClick={() => setAddOpen((v) => !v)}
          className="ml-auto flex items-center gap-1 px-2 py-1 text-xs rounded-lg border border-line bg-surface hover:bg-surface-3 text-ink transition-colors"
          title="Add a layer on top of the stack"
        >
          <Plus size={12} /> Add
        </button>
      </div>

      {addOpen && (
        <AddLayerMenu
          panel={panel}
          sessionOutputs={sessionOutputs}
          backendConnected={backendStatus.connected}
          onAddPath={addFromPath}
          onAddTemplate={addTemplate}
          onAddDisk={addFromDisk}
          onClose={() => setAddOpen(false)}
        />
      )}

      <div className="divide-y divide-line-soft">
        {ordered.length === 0 && (
          <p className="px-3 py-3 text-xs text-ink-muted">
            No layers yet. Load a file on the Setup page, or add one here.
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

function AddLayerMenu({
  sessionOutputs,
  backendConnected,
  onAddPath,
  onAddTemplate,
  onAddDisk,
  onClose,
}: {
  panel: PanelId;
  sessionOutputs: Array<{ path: string; label: string; kind: LayerKind }>;
  backendConnected: boolean;
  onAddPath: (path: string, kind: LayerKind, label?: string) => void;
  onAddTemplate: () => void;
  onAddDisk: () => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<LayerKind>('statmap');

  return (
    <div className="px-3 py-2.5 border-b border-line bg-surface space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink">Add a layer</span>
        <button onClick={onClose} className="text-ink-muted hover:text-ink" title="Close">
          <X size={13} />
        </button>
      </div>

      <label className="block text-[11px] text-ink-muted">
        Treat the new file as
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as LayerKind)}
          className="mt-1 w-full text-xs border border-line rounded px-1.5 py-1 bg-surface-2 text-ink"
        >
          {OVERLAY_KINDS.map((k) => (
            <option key={k.id} value={k.id} title={k.hint}>
              {k.label}
            </option>
          ))}
        </select>
      </label>

      {sessionOutputs.length > 0 && (
        <div>
          <div className="text-[10px] uppercase tracking-wide text-ink-muted mb-1">
            From this session
          </div>
          <div className="max-h-32 overflow-y-auto space-y-1">
            {sessionOutputs.map((o) => (
              <button
                key={o.path}
                onClick={() => onAddPath(o.path, o.kind || kind, o.label)}
                className="w-full text-left text-xs px-2 py-1 rounded border border-line-soft hover:bg-surface-3 text-ink truncate"
                title={o.path}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={onAddDisk}
          disabled={!backendConnected}
          className="flex items-center justify-center gap-1.5 text-xs px-2 py-1.5 rounded-lg border border-line bg-surface-2 hover:bg-surface-3 text-ink disabled:opacity-40"
          title="Open a NIfTI from anywhere on disk (e.g. an FSL map)"
        >
          <FolderOpen size={12} /> From disk…
        </button>
        <button
          onClick={onAddTemplate}
          disabled={!backendConnected}
          className="flex items-center justify-center gap-1.5 text-xs px-2 py-1.5 rounded-lg border border-line bg-surface-2 hover:bg-surface-3 text-ink disabled:opacity-40"
          title="Add the bundled MNI152 2 mm anatomical template"
        >
          <MapIcon size={12} /> MNI152
        </button>
      </div>
      <p className="text-[10px] text-ink-muted leading-snug">
        Atlas parcellations are added from the <strong>Atlas</strong> panel, so the
        segmentation threshold stays with them.
      </p>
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
  const [open, setOpen] = useState(false);
  const isLabelImage = Boolean(layer.labels?.length) || layer.colormap === 'roi_i256';
  const isBase = layer.kind === 'base';

  return (
    <div className="px-2.5 py-2">
      <div className="flex items-center gap-1.5">
        <button
          onClick={onToggle}
          className={layer.visible ? 'text-accent' : 'text-ink-muted'}
          title={layer.visible ? 'Hide this layer' : 'Show this layer'}
        >
          {layer.visible ? <Eye size={14} /> : <EyeOff size={14} />}
        </button>
        <button
          onClick={() => setOpen((v) => !v)}
          className="flex-1 min-w-0 text-left"
          title={layer.name}
        >
          <div className="text-xs text-ink truncate">{layer.label}</div>
        </button>
        <span className="text-[9px] uppercase tracking-wide text-ink-muted px-1 py-0.5 border border-line-soft rounded">
          {KIND_LABEL[layer.kind]}
        </span>
        <button
          onClick={onUp}
          disabled={isBase || isTop}
          className="text-ink-muted hover:text-ink disabled:opacity-25"
          title="Move up (drawn later)"
        >
          <ChevronUp size={13} />
        </button>
        <button
          onClick={onDown}
          disabled={isBase || layer.order <= 1}
          className="text-ink-muted hover:text-ink disabled:opacity-25"
          title="Move down"
        >
          <ChevronDown size={13} />
        </button>
        <button
          onClick={onRemove}
          disabled={isBase}
          className="text-ink-muted hover:text-signal-neg disabled:opacity-25"
          title={isBase ? 'The base volume is replaced, not removed' : 'Remove this layer'}
        >
          <Trash2 size={13} />
        </button>
      </div>

      {open && (
        <div className="mt-2 pl-5 space-y-2">
          <label className="block text-[10px] text-ink-muted">
            Opacity {Math.round(layer.opacity * 100)}%
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={layer.opacity}
              onChange={(e) => onOpacity(parseFloat(e.target.value))}
              className="w-full accent-accent"
            />
          </label>

          {!isLabelImage && (
            <label className="block text-[10px] text-ink-muted">
              Colormap
              <select
                value={layer.colormap}
                onChange={(e) => onColormap(e.target.value)}
                className="mt-0.5 w-full text-xs border border-line rounded px-1.5 py-1 bg-surface text-ink"
              >
                {CONTINUOUS_COLORMAPS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {isLabelImage && (
            <p className="text-[10px] text-ink-muted leading-snug">
              Colours come from the atlas' own lookup table, so each parcel keeps its
              canonical colour. Nearest-neighbour sampling is forced while a label
              image is visible.
            </p>
          )}

          {layer.threshold.max > 0 && (
            <div className="flex items-center gap-2">
              <label className="flex-1 text-[10px] text-ink-muted">
                Show |value| ≥ {layer.threshold.min.toFixed(2)}
                <input
                  type="range"
                  min={0}
                  max={layer.threshold.max}
                  step={layer.threshold.max / 100}
                  value={layer.threshold.min}
                  onChange={(e) =>
                    onThreshold(parseFloat(e.target.value), layer.threshold.max)
                  }
                  className="w-full accent-accent"
                />
              </label>
            </div>
          )}
          <p className="text-[10px] text-ink-muted/80 break-all">{layer.name}</p>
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
