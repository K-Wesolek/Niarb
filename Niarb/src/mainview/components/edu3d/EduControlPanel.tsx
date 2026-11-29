/**
 * The controls for the Edu 3D Brain — and nothing else.
 *
 * There is no colormap picker and no slice axis here: the surface has one
 * colouring rule (the atlas's own colour table) and no slices to cut. A control
 * that cannot change anything is worse than no control (DECISIONS, Faza 4b).
 */
import { Eye, Layers, Network, RotateCw, Sparkles } from 'lucide-react';
import { cssColor, selectionCoverage, type SurfaceLabels } from './surfaceColors';
import { EDU_ATLASES, networkNote } from './eduAtlasCopy';
import { connectomeProvenance, EDU_NETWORKS } from './eduConnectome';
import { t, tb } from '../../i18n';

export interface EduControlState {
  atlasId: string;
  selection: number[];
  opacity: number;
  autoRotate: boolean;
  showConnectome: boolean;
  connectomeNetworks: string[];
  edgeThreshold: number;
  showParcelNodes: boolean;
}

interface Props {
  state: EduControlState;
  surface: SurfaceLabels | null;
  surfaceLoading: boolean;
  onChange: (patch: Partial<EduControlState>) => void;
  onToggleParcel: (index: number) => void;
  onToggleNetwork: (id: string) => void;
}

function SectionTitle({ icon: Icon, children }: { icon: typeof Layers; children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
      <Icon size={13} />
      {children}
    </h3>
  );
}

export function EduControlPanel({
  state,
  surface,
  surfaceLoading,
  onChange,
  onToggleParcel,
  onToggleNetwork,
}: Props) {
  const coverage = surface
    ? selectionCoverage(surface.labels, state.selection)
    : { nVertices: 0, nSelected: 0, pct: 0 };
  const nSelected = state.selection.length;

  return (
    <div className="space-y-5">
      {/* ===== Atlas ===== */}
      <section className="bg-surface-2 border border-line rounded-xl p-3 space-y-2.5">
        <SectionTitle icon={Layers}>{t('Parcellation')}</SectionTitle>
        <select
          value={state.atlasId}
          onChange={(e) => onChange({ atlasId: e.target.value, selection: [] })}
          className="w-full bg-surface-3 border border-line rounded-lg px-2.5 py-1.5 text-xs text-ink"
        >
          {EDU_ATLASES.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <p className="text-[11px] leading-snug text-ink-muted">
          {EDU_ATLASES.find((a) => a.id === state.atlasId)?.blurb}
        </p>
        {surface && (
          <p className="text-[11px] text-ink-muted">
            {t('{n} of {total} regions reach this surface', { n: surface.n_regions_on_surface, total: surface.lut.length })} ·{' '}
            <span className="text-signal-warn">
              {t('{pct}% of vertices unlabelled', { pct: surface.unlabelled_pct })}
            </span>{' '}
            {t('(medial wall and subcortex — drawn grey, never guessed).')}
          </p>
        )}
      </section>

      {/* ===== Network / region selector — the headline control ===== */}
      <section className="bg-surface-2 border border-line rounded-xl p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <SectionTitle icon={Network}>
            {EDU_ATLASES.find((a) => a.id === state.atlasId)?.kind === 'networks'
              ? t('Networks')
              : t('Regions')}
          </SectionTitle>
          {nSelected > 0 && (
            <button
              onClick={() => onChange({ selection: [] })}
              className="text-[11px] text-accent-text hover:underline"
            >
              {t('Show all')}
            </button>
          )}
        </div>

        <p className="text-[11px] text-ink-muted leading-snug">
          {nSelected === 0 ? (
            <>{t('Click one to light it up on the brain — everything else dims.')}</>
          ) : (
            <>
              <span className="text-ink font-medium">
                {t('selected: {n} · {pct}% of the sampled surface', { n: nSelected, pct: coverage.pct.toFixed(1) })}
              </span>{' '}
              ({t('{n} of {total} vertices', { n: coverage.nSelected.toLocaleString(), total: coverage.nVertices.toLocaleString() })})
            </>
          )}
        </p>

        {surfaceLoading && <p className="text-[11px] text-ink-muted">{t('Sampling the atlas onto the surface…')}</p>}

        <div className="max-h-64 overflow-y-auto -mx-1 px-1 space-y-1">
          {(surface?.lut ?? []).map((entry) => {
            const active = state.selection.includes(entry.index);
            const onSurface = surface?.regions_on_surface.includes(entry.index) ?? true;
            return (
              <button
                key={entry.index}
                onClick={() => onToggleParcel(entry.index)}
                aria-pressed={active}
                disabled={!onSurface}
                title={
                  onSurface
                    ? networkNote(entry.name) ?? tb(entry.name)
                    : t('{name} does not reach the cortical surface (subcortical, or too small at this sampling).', { name: tb(entry.name) })
                }
                className={`w-full flex items-center gap-2 px-2 py-1 rounded-lg text-left text-[11px] transition-colors ${
                  active
                    ? 'bg-accent text-on-accent'
                    : onSurface
                    ? 'text-ink hover:bg-surface-3'
                    : 'text-ink-muted opacity-45 cursor-not-allowed'
                }`}
              >
                <span
                  className="w-3 h-3 rounded-sm flex-shrink-0 border border-black/20"
                  style={{ background: cssColor(entry.color) }}
                />
                <span className="truncate">{tb(entry.name)}</span>
              </button>
            );
          })}
          {!surfaceLoading && !surface && (
            <p className="text-[11px] text-ink-muted">{t('No parcellation loaded.')}</p>
          )}
        </div>
      </section>

      {/* ===== Typical network connections ===== */}
      <section className="bg-surface-2 border border-line rounded-xl p-3 space-y-2.5">
        <SectionTitle icon={Sparkles}>{t('Typical network connections')}</SectionTitle>
        <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={state.showConnectome}
            onChange={(e) => onChange({ showConnectome: e.target.checked })}
            className="w-3.5 h-3.5 rounded"
          />
          {t('Draw the connections described in the literature')}
        </label>

        {state.showConnectome && (
          <>
            <div className="flex flex-wrap gap-1">
              {EDU_NETWORKS.map((n) => {
                const active = state.connectomeNetworks.includes(n.id);
                return (
                  <button
                    key={n.id}
                    onClick={() => onToggleNetwork(n.id)}
                    aria-pressed={active}
                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] transition-colors ${
                      active ? 'bg-accent text-on-accent' : 'bg-surface-3 text-ink hover:bg-surface'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ background: n.color }}
                    />
                    {n.name.replace(' Network', '')}
                  </button>
                );
              })}
            </div>
            <div>
              <label className="text-[11px] text-ink-muted flex items-center justify-between">
                <span>{t('Hide links below')}</span>
                <span className="font-mono text-ink">{state.edgeThreshold.toFixed(2)}</span>
              </label>
              <input
                type="range"
                min={0}
                max={0.95}
                step={0.05}
                value={state.edgeThreshold}
                onChange={(e) => onChange({ edgeThreshold: parseFloat(e.target.value) })}
                className="w-full accent-accent"
              />
            </div>
            <p className="text-[11px] leading-snug text-signal-warn bg-signal-warn/10 border border-signal-warn/30 rounded-lg p-2">
              {connectomeProvenance()}
            </p>
          </>
        )}
      </section>

      {/* ===== Display ===== */}
      <section className="bg-surface-2 border border-line rounded-xl p-3 space-y-2.5">
        <SectionTitle icon={Eye}>{t('Display')}</SectionTitle>
        <div>
          <label className="text-[11px] text-ink-muted flex items-center justify-between">
            <span>{t('Surface opacity')}</span>
            <span className="font-mono text-ink">{Math.round(state.opacity * 100)}%</span>
          </label>
          <input
            type="range"
            min={20}
            max={100}
            value={Math.round(state.opacity * 100)}
            onChange={(e) => onChange({ opacity: parseInt(e.target.value, 10) / 100 })}
            className="w-full accent-accent"
          />
          <p className="text-[11px] text-ink-muted">
            {t('Turn it down to see the wiring and the parcel centres inside the brain.')}
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={state.showParcelNodes}
            onChange={(e) => onChange({ showParcelNodes: e.target.checked })}
            className="w-3.5 h-3.5 rounded"
          />
          {t('Parcel centres (measured from the atlas)')}
        </label>
        <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={state.autoRotate}
            onChange={(e) => onChange({ autoRotate: e.target.checked })}
            className="w-3.5 h-3.5 rounded"
          />
          <RotateCw size={13} className="text-ink-muted" />
          {t('Rotate automatically')}
        </label>
      </section>
    </div>
  );
}
