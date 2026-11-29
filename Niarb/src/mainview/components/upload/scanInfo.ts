import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { t } from '../../i18n';

/** What a scan is, read from its header — not guessed from its file name. */
export interface ScanInfo {
  kind: 't1' | 'bold';
  shape: number[];
  voxelMm: number[];
  volumes: number;
  trS: number | null;
}

const cache = new Map<string, ScanInfo | null>();
const pending = new Map<string, Promise<ScanInfo | null>>();

export function describe(info: ScanInfo): string {
  const vox = info.voxelMm.slice(0, 3).map((v) => +v.toFixed(1));
  const res = vox.every((v) => v === vox[0]) ? `${vox[0]} mm` : `${vox.join('×')} mm`;
  return info.kind === 'bold'
    ? `${t('Functional · 4D · {n} volumes', { n: info.volumes })}${info.trS ? ` · TR ${+info.trS.toFixed(2)} s` : ''} · ${res}`
    : `${t('Anatomical · 3D')} · ${res}`;
}

export function fetchScanInfo(path: string): Promise<ScanInfo | null> {
  if (cache.has(path)) return Promise.resolve(cache.get(path) ?? null);
  if (pending.has(path)) return pending.get(path)!;
  const p = api.getFileInfo(path)
    .then((r) => {
      const volumes = r.shape.length > 3 ? r.shape[3] : 1;
      const info: ScanInfo = {
        kind: volumes > 1 ? 'bold' : 't1',
        shape: r.shape,
        voxelMm: r.voxel_size,
        volumes,
        trS: volumes > 1 && r.voxel_size.length > 3 ? r.voxel_size[3] : null,
      };
      cache.set(path, info);
      return info;
    })
    .catch(() => null)
    .finally(() => pending.delete(path));
  pending.set(path, p);
  return p;
}

/** Modality of every path, detected from the NIfTI header (design review D-9). */
export function useScanInfo(paths: string[]): Record<string, ScanInfo | null> {
  const key = paths.join('\n');
  const [infos, setInfos] = useState<Record<string, ScanInfo | null>>(() =>
    Object.fromEntries(paths.filter((p) => cache.has(p)).map((p) => [p, cache.get(p) ?? null])),
  );
  useEffect(() => {
    let cancelled = false;
    Promise.all(paths.map(async (p) => [p, await fetchScanInfo(p)] as const)).then((pairs) => {
      if (!cancelled) setInfos(Object.fromEntries(pairs));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return infos;
}
