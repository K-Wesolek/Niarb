import { create } from 'zustand';
import { N_ } from '../i18n';
import { persist } from 'zustand/middleware';
import { api } from '../services/api';

/**
 * Overlay layers, per viewer panel — the FSLeyes / MRIcroGL model.
 *
 * A panel owns an ordered stack of layers. `order === 0` is the base volume
 * (drawn at the bottom, never removable); everything above it is an overlay
 * composited in ascending order. The viewer is a pure function of this list:
 * it diffs `nv.volumes` against it by `name` and adds/removes/updates only
 * what changed, so adding an atlas never reloads the anatomy underneath.
 */

export type PanelId = 'A' | 'B';

export type LayerKind =
  | 'base'
  | 'preprocessed'
  | 'mask'
  | 'segmentation'
  | 'statmap'
  | 'atlas'
  | 'template';

export interface AtlasLabelEntry {
  index: number;
  name: string;
  color: [number, number, number];
}

export type LayerSource =
  /** A file the backend can serve: GET /file/nifti?path=... */
  | { type: 'server-path'; path: string }
  /** A bundled parcellation: GET /atlas/{id}/nifti[?threshold=] */
  | { type: 'atlas'; atlasId: string; threshold?: number | null }
  /** The bundled MNI152 2 mm anatomy: GET /template/mni152 */
  | { type: 'template' }
  /** A File the user loaded in Setup, still in the in-memory file cache. */
  | { type: 'client-file'; fileId: string };

export interface OverlayLayer {
  /** Stable for the life of the layer. */
  id: string;
  kind: LayerKind;
  /** Display name AND the NVImage.name — the join key with NiiVue. Unique per panel. */
  name: string;
  /** What the user reads in the layer row; may repeat across panels. */
  label: string;
  source: LayerSource;
  visible: boolean;
  /** 0..1 */
  opacity: number;
  /** A NiiVue colormap name: 'gray' | 'warm' | 'roi_i256' | … */
  colormap: string;
  /** 'winter' etc. for signed statistical maps. */
  colormapNegative?: string;
  /** cal_min / cal_max — what the viewer shows, not what the data holds. */
  threshold: { min: number; max: number };
  /** Atlas layers only: drives NiiVue's setColormapLabel, so parcels get
   *  their own colour and the crosshair readout names them. */
  labels?: AtlasLabelEntry[];
  /** 0 = base (bottom). */
  order: number;
}

export type NewLayer = Omit<OverlayLayer, 'id' | 'order'> &
  Partial<Pick<OverlayLayer, 'order'>>;

interface OverlayState {
  panels: Record<PanelId, OverlayLayer[]>;
  /** CLAUDE.md §4.3: one panel by default, up to two for side-by-side. */
  panelCount: 1 | 2;
  /** Move panel B's crosshair with panel A's. */
  linkCrosshairs: boolean;

  addLayer(panel: PanelId, layer: NewLayer): string;
  /** Install (or replace) the base layer, keeping every overlay above it. */
  setBaseLayer(panel: PanelId, layer: Omit<NewLayer, 'kind'>): string;
  removeLayer(panel: PanelId, id: string): void;
  update(panel: PanelId, id: string, patch: Partial<OverlayLayer>): void;
  reorder(panel: PanelId, id: string, dir: 'up' | 'down'): void;
  clearPanel(panel: PanelId): void;
  setPanelCount(n: 1 | 2): void;
  setLinkCrosshairs(v: boolean): void;
}

let counter = 0;
function newId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  counter += 1;
  return `layer-${Date.now()}-${counter}`;
}

/** Base name of a path, without the NIfTI extensions. */
export function baseName(path: string): string {
  const file = String(path).split(/[\\/]/).pop() || String(path);
  return file.replace(/\.nii(\.gz)?$/i, '');
}

/**
 * The deterministic NiiVue name for a layer. It is the join key between our
 * layer list and `nv.volumes`, and it is what the crosshair readout matches
 * on, so it must be derived from the source — never from a counter.
 */
export function layerNameFor(kind: LayerKind, source: LayerSource): string {
  switch (source.type) {
    case 'atlas':
      return `atlas:${source.atlasId}`;
    case 'template':
      return 'template:mni152';
    case 'client-file':
      return `${kind}:${source.fileId}`;
    case 'server-path':
    default:
      return `${kind}:${baseName((source as { path: string }).path)}`;
  }
}

/**
 * Where the viewer fetches this layer from. Changing the value changes the
 * layer identity for the reconciliation effect, which is exactly how an atlas
 * threshold change reloads only the atlas.
 */
export function urlForLayer(layer: OverlayLayer): string | null {
  const s = layer.source;
  if (s.type === 'atlas') return api.getAtlasNiftiUrl(s.atlasId, s.threshold ?? null);
  if (s.type === 'template') return api.getTemplateUrl();
  if (s.type === 'server-path') return api.getFileNiftiUrl(s.path);
  return null; // client-file is loaded from the in-memory cache, not a URL
}

/** Make `name` unique within a panel by suffixing #2, #3, … */
function uniqueName(existing: OverlayLayer[], name: string): string {
  if (!existing.some((l) => l.name === name)) return name;
  let n = 2;
  while (existing.some((l) => l.name === `${name}#${n}`)) n += 1;
  return `${name}#${n}`;
}

/** Renumber so orders are 0..n-1 with the base pinned at 0. */
function normalise(layers: OverlayLayer[]): OverlayLayer[] {
  const base = layers.filter((l) => l.kind === 'base');
  const rest = layers.filter((l) => l.kind !== 'base').sort((a, b) => a.order - b.order);
  return [...base, ...rest].map((l, i) => ({ ...l, order: i }));
}

export const useOverlayStore = create<OverlayState>()(
  persist(
    (set) => ({
  panels: { A: [], B: [] },
  panelCount: 1,
  linkCrosshairs: false,

  addLayer: (panel, layer) => {
    const id = newId();
    set((state) => {
      const current = state.panels[panel];
      const name = uniqueName(current, layer.name);
      const next: OverlayLayer = {
        ...layer,
        id,
        name,
        order: layer.order ?? current.length,
      };
      return { panels: { ...state.panels, [panel]: normalise([...current, next]) } };
    });
    return id;
  },

  setBaseLayer: (panel, layer) => {
    const id = newId();
    set((state) => {
      // Exactly one base per panel: replace it, keep every overlay above it.
      const overlays = state.panels[panel].filter((l) => l.kind !== 'base');
      const base: OverlayLayer = { ...layer, kind: 'base', id, order: 0 };
      return { panels: { ...state.panels, [panel]: normalise([base, ...overlays]) } };
    });
    return id;
  },

  removeLayer: (panel, id) =>
    set((state) => {
      const target = state.panels[panel].find((l) => l.id === id);
      // The base is what everything else sits on; it is replaced, never removed.
      if (!target || target.kind === 'base') return state;
      return {
        panels: {
          ...state.panels,
          [panel]: normalise(state.panels[panel].filter((l) => l.id !== id)),
        },
      };
    }),

  update: (panel, id, patch) =>
    set((state) => ({
      panels: {
        ...state.panels,
        [panel]: state.panels[panel].map((l) => {
          if (l.id !== id) return l;
          const next = { ...l, ...patch } as OverlayLayer;
          // Identity fields are the store's to own, not a caller's to
          // overwrite. `kind` is one of them: exactly one base per panel is an
          // invariant, so a patch can never make a layer the base or unmake it.
          next.id = l.id;
          next.order = l.order;
          next.kind = l.kind;
          return next;
        }),
      },
    })),

  reorder: (panel, id, dir) =>
    set((state) => {
      const layers = [...state.panels[panel]].sort((a, b) => a.order - b.order);
      const i = layers.findIndex((l) => l.id === id);
      const j = dir === 'up' ? i + 1 : i - 1;
      // Never past the ends, and never below the base at index 0.
      if (i < 0 || j < 1 || j >= layers.length || layers[i].kind === 'base') return state;
      [layers[i], layers[j]] = [layers[j], layers[i]];
      return {
        panels: {
          ...state.panels,
          [panel]: layers.map((l, k) => ({ ...l, order: k })),
        },
      };
    }),

  clearPanel: (panel) =>
    set((state) => ({ panels: { ...state.panels, [panel]: [] } })),

  setPanelCount: (n) =>
    set((state) => ({
      panelCount: n,
      // Dropping to one panel discards B's stack rather than keeping a hidden
      // one that would silently reappear.
      panels: n === 1 ? { ...state.panels, B: [] } : state.panels,
    })),

  setLinkCrosshairs: (v) => set({ linkCrosshairs: v }),
    }),
    {
      // The layer stack is part of what the user built; it must survive a tab
      // switch, a reload and a resume from sleep. Layers point at files by
      // path, so persisting them costs a few hundred bytes.
      name: 'niarb-overlay-layers',
      partialize: (state) => ({
        panels: {
          A: state.panels.A.filter((l) => l.source.type !== 'client-file'),
          B: state.panels.B.filter((l) => l.source.type !== 'client-file'),
        },
        panelCount: state.panelCount,
        linkCrosshairs: state.linkCrosshairs,
      }),
    },
  ),
);

/** The layers a panel should draw, bottom-first. Hidden layers are excluded. */
export function visibleLayers(layers: OverlayLayer[]): OverlayLayer[] {
  return layers.filter((l) => l.visible).sort((a, b) => a.order - b.order);
}

/** Human-readable badge for a layer kind. */
export const KIND_LABEL: Record<LayerKind, string> = {
  base: N_('base'),
  preprocessed: N_('preproc'),
  mask: N_('mask'),
  segmentation: N_('seg'),
  statmap: N_('stat map'),
  atlas: N_('atlas'),
  template: N_('template'),
};

/** Sensible defaults per kind, so "add layer" never needs six questions. */
export function defaultsForKind(kind: LayerKind): Pick<
  OverlayLayer,
  'opacity' | 'colormap' | 'threshold'
> & { colormapNegative?: string } {
  switch (kind) {
    case 'atlas':
      // roi_i256 is NiiVue's discrete label map; a continuous ramp would blend
      // parcel values together and invent regions that do not exist.
      return { opacity: 0.6, colormap: 'roi_i256', threshold: { min: 0.5, max: 255 } };
    case 'segmentation':
      return { opacity: 0.7, colormap: 'roi_i256', threshold: { min: 0.5, max: 255 } };
    case 'mask':
      return { opacity: 0.45, colormap: 'red', threshold: { min: 0.5, max: 1 } };
    case 'statmap':
      return {
        opacity: 0.75,
        colormap: 'warm',
        colormapNegative: 'winter',
        threshold: { min: 0.3, max: 1 },
      };
    case 'template':
      // Half transparent on purpose: the template's job here is to be faded
      // against the user's own scan to check where things sit in standard
      // space. Fully opaque on top, it would simply hide their data.
      return { opacity: 0.5, colormap: 'gray', threshold: { min: 0, max: 0 } };
    case 'preprocessed':
      return { opacity: 0.8, colormap: 'gray', threshold: { min: 0, max: 0 } };
    case 'base':
    default:
      return { opacity: 1, colormap: 'gray', threshold: { min: 0, max: 0 } };
  }
}
