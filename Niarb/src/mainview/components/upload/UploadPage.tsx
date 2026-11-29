import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { useAppStore } from '../../stores/appStore';
import { useWorkflowStore } from '../../stores/workflowStore';
import { api, type SampleMeta } from '../../services/api';
import { ScansPanel } from './ScansPanel';
import { NewProjectForm, OpenProjectCard, RecentProjects } from './ProjectPanel';
import { t } from '../../i18n';

/**
 * Setup: a project (one working folder per pipeline), the scans, and which
 * scan plays which role. The page id stays 'upload' for stored navigation.
 */
export function UploadPage() {
  const connected = useAppStore((s) => s.backendStatus.connected);
  const workDir = useWorkflowStore((s) => s.workDir);
  const [samples, setSamples] = useState<SampleMeta[]>([]);
  const [preset, setPreset] = useState<{ t1: string | null; bold: string | null; n: number }>({ t1: null, bold: null, n: 0 });

  useEffect(() => {
    if (!connected) return;
    api.listSamples().then((s) => setSamples(s.filter((x) => x.featured))).catch(() => setSamples([]));
  }, [connected]);

  return (
    <PageLayout
      title={t('Setup')}
      subtitle={t('Choose a project, open the scans, start the pipeline.')}
      actions={
        <span className="hidden items-center gap-1.5 text-xs text-ink-muted md:inline-flex">
          <ShieldCheck size={14} className="text-signal-pos" aria-hidden /> {t('Your scans stay on this computer — Niarb never sends data anywhere.')}
        </span>
      }
    >
      <div className="mx-auto max-w-5xl space-y-5">
        {!connected && (
          <p className="rounded-lg border border-signal-warn bg-signal-warn-soft px-4 py-2 text-sm text-ink" role="status">
            {t('Waiting for Niarb’s analysis engine… Projects, scans and samples appear as soon as it answers.')}
          </p>
        )}
        <OpenProjectCard />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[3fr_2fr]">
          <div className="space-y-5">
            <ScansPanel samples={samples} onSampleLoaded={(t1, bold) => setPreset((p) => ({ t1, bold, n: p.n + 1 }))} />
            {!workDir && <NewProjectForm preset={preset} />}
          </div>
          <RecentProjects />
        </div>
      </div>
    </PageLayout>
  );
}
