import { useEffect, useState } from 'react';
import { Crosshair } from 'lucide-react';
import { Term } from '../common/Term';
import { fileVoxelToMm, mmToFileVoxel, type Affine, type Vec3 } from './voxelSpace';
import { t } from '../../i18n';

interface Props {
  affine: Affine | null;
  dims: Vec3;
  voxel: Vec3;
  value: number | null;
  region?: string | null;
  /** Whether the image is in MNI space (then world mm = MNI mm). */
  isMni: boolean;
  onGoto: (ijk: Vec3) => void;
}

const fmt = (v: number) => (Math.abs(v) < 0.05 ? '0' : v.toFixed(1));

/**
 * Where the crosshair is, in both coordinate systems at once (design D-20,
 * FSLeyes' location panel): world millimetres and the file's voxel indices.
 * Typing in either moves the crosshair; the other updates.
 */
export function LocationPanel({ affine, dims, voxel, value, region, isMni, onGoto }: Props) {
  const mm = affine ? fileVoxelToMm(affine, voxel) : null;
  const [mmIn, setMmIn] = useState<string[]>(['', '', '']);
  const [voxIn, setVoxIn] = useState<string[]>(['', '', '']);

  useEffect(() => {
    setVoxIn(voxel.map(String));
    if (mm) setMmIn(mm.map(fmt));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voxel[0], voxel[1], voxel[2], affine]);

  const goMm = () => {
    if (!affine) return;
    const v = mmIn.map(Number);
    if (v.some((n) => !Number.isFinite(n))) return;
    onGoto(mmToFileVoxel(affine, v as Vec3, dims));
  };
  const goVox = () => {
    const v = voxIn.map((s) => Math.round(Number(s)));
    if (v.some((n) => !Number.isFinite(n))) return;
    onGoto(v.map((n, i) => Math.max(0, Math.min(dims[i] - 1, n))) as Vec3);
  };

  const row = (label: React.ReactNode, vals: string[], set: (v: string[]) => void, go: () => void, unit: string, disabled = false) => (
    <div className="flex items-center gap-1.5">
      <span className="w-20 shrink-0 text-[11px] text-ink-muted">{label}</span>
      {(['x', 'y', 'z'] as const).map((ax, i) => (
        <input key={ax} value={vals[i]} disabled={disabled} inputMode="decimal"
          aria-label={`${typeof label === 'string' ? label : 'coordinate'} ${ax}`}
          onChange={(e) => { const n = [...vals]; n[i] = e.target.value; set(n); }}
          onKeyDown={(e) => e.key === 'Enter' && go()}
          onBlur={go}
          className="w-14 min-w-0 rounded-token border border-line bg-surface px-1 py-0.5 text-right font-mono text-xs tabular-nums disabled:opacity-50" />
      ))}
      <span className="text-[11px] text-ink-muted">{unit}</span>
    </div>
  );

  return (
    <section aria-labelledby="loc-h" className="rounded-lg border border-line bg-surface p-2.5 space-y-1.5">
      <h3 id="loc-h" className="flex items-center gap-1.5 text-xs font-semibold text-ink"><Crosshair size={13} className="text-accent" /> {t('Location')}</h3>
      {row(isMni ? <Term id="mni">MNI</Term> : t('World'), mmIn, setMmIn, goMm, 'mm', !affine)}
      {row(<Term id="voxel">{t('Voxel')}</Term>, voxIn, setVoxIn, goVox, 'i j k')}
      <p className="text-[11px] text-ink-muted">
        {t('Value')}{' '}<span className="font-mono text-ink">{value === null || !Number.isFinite(value) ? '—' : +value.toPrecision(5)}</span>
        {region && <> · <span className="text-accent-text">{region}</span></>}
        {!isMni && <> · {t('not in MNI space, so atlas names are approximate')}</>}
      </p>
    </section>
  );
}
