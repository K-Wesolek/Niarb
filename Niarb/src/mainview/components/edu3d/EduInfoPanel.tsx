/**
 * What the thing you just clicked actually is.
 *
 * Two kinds of fact live here and they are kept visually apart on purpose:
 *   - MEASURED — the parcel under your cursor, its colour, its coverage of the
 *     surface, its centre of mass. Computed from the bundled atlas volume.
 *   - CANONICAL — what the literature says the network does. Textbook, not
 *     this user's data, and labelled as such.
 */
import { BookOpen, Crosshair, Info } from 'lucide-react';
import { cssColor, selectionCoverage, type SurfaceLabels, type SurfaceLutEntry } from './surfaceColors';
import { networkNote } from './eduAtlasCopy';
import { networkById, type EduNetwork } from './eduConnectome';

interface Props {
  surface: SurfaceLabels | null;
  picked: SurfaceLutEntry | null;
  selection: number[];
  focusedNetwork: string | null;
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[11px]">
      <span className="text-ink-muted">{label}</span>
      <span className="text-ink font-medium text-right">{value}</span>
    </div>
  );
}

function CanonicalNetworkCard({ network }: { network: EduNetwork }) {
  return (
    <section
      className="bg-surface-2 border border-line rounded-xl p-3 space-y-2"
      style={{ borderLeft: `3px solid ${network.color}` }}
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
        <BookOpen size={14} className="text-ink-muted" />
        {network.name}
      </h3>
      <p className="text-[11px] leading-snug text-ink">{network.summary}</p>
      <p className="text-[11px] leading-snug text-ink-muted">
        <span className="font-medium text-ink">Watch out: </span>
        {network.caveat}
      </p>
      <div className="pt-1 border-t border-line-soft space-y-1">
        <p className="text-[10px] uppercase tracking-wide text-ink-muted">Hubs drawn</p>
        {network.hubs.map((h) => (
          <div key={h.id} className="text-[11px]">
            <span className="text-ink font-medium">{h.abbreviation}</span>{' '}
            <span className="text-ink-muted">{h.role}</span>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-signal-warn">
        Canonical / educational — textbook anatomy, not measured from any scan.
      </p>
    </section>
  );
}

export function EduInfoPanel({ surface, picked, selection, focusedNetwork }: Props) {
  const network = networkById(focusedNetwork);
  const note = picked ? networkNote(picked.name) : null;
  const coverage =
    surface && picked
      ? selectionCoverage(surface.labels, [picked.index])
      : null;
  const nodes = surface && picked ? surface.nodes.filter((n) => n.index === picked.index) : [];

  return (
    <div className="space-y-5">
      {/* ===== Measured: what you clicked ===== */}
      <section className="bg-surface-2 border border-line rounded-xl p-3 space-y-2.5">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
          <Crosshair size={13} />
          Under your click
        </h3>

        {!picked && (
          <p className="text-[11px] text-ink-muted leading-snug">
            Click anywhere on the cortex. Niarb reads the atlas value at that exact
            vertex — no nearest-region guessing, so a click on unlabelled cortex
            honestly reports nothing there.
          </p>
        )}

        {picked && (
          <>
            <div className="flex items-center gap-2">
              <span
                className="w-4 h-4 rounded border border-black/20 flex-shrink-0"
                style={{ background: cssColor(picked.color) }}
              />
              <span className="text-sm font-semibold text-ink">{picked.name}</span>
            </div>
            {note && <p className="text-[11px] leading-snug text-ink">{note}</p>}
            <div className="space-y-1 pt-1 border-t border-line-soft">
              <Fact label="Atlas value" value={picked.index} />
              {coverage && (
                <Fact
                  label="Surface covered"
                  value={`${coverage.pct.toFixed(1)}% (${coverage.nSelected.toLocaleString()} vertices)`}
                />
              )}
              {nodes.map((n) => (
                <Fact
                  key={n.key}
                  label={`Centre of mass (${n.hemi})`}
                  value={<span className="font-mono">{n.coordinates.join(', ')}</span>}
                />
              ))}
              <Fact
                label="In selection"
                value={selection.includes(picked.index) ? 'yes — lit' : 'no'}
              />
            </div>
          </>
        )}
      </section>

      {/* ===== Canonical: the wiring diagram ===== */}
      {network && <CanonicalNetworkCard network={network} />}

      {/* ===== Provenance of the surface itself ===== */}
      {surface && (
        <section className="bg-surface-2 border border-line rounded-xl p-3 space-y-2">
          <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <Info size={13} />
            How this picture was made
          </h3>
          <div className="space-y-1">
            <Fact label="Surface" value={`${surface.mesh} pial (bundled)`} />
            <Fact label="Vertices" value={surface.n_vertices.toLocaleString()} />
            <Fact label="Atlas" value={surface.atlas_name} />
            <Fact label="Sampling" value={surface.sampling.method} />
            <Fact
              label="Interpolation"
              value={`${surface.sampling.interpolation}, r = ${surface.sampling.radius_mm} mm`}
            />
            <Fact label="Unlabelled" value={`${surface.unlabelled_pct}%`} />
          </div>
          <p className="text-[10px] leading-snug text-ink-muted">{surface.caveat}</p>
        </section>
      )}
    </div>
  );
}
