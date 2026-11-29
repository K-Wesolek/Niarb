import { ArrowLeft } from 'lucide-react';
import { usePersistentState } from '../../stores/uiStateStore';
import { PreprocessingPage } from '../preprocessing/PreprocessingPage';
import { DenoisingPage } from '../denoising/DenoisingPage';
import { WizardShell } from './WizardShell';
import { t } from '../../i18n';

/**
 * Preprocessing / Denoising tabs. The guided wizard is the default; the
 * classic step list (batch mode, any file, any order) stays one click away so
 * nothing that worked before is lost.
 */
function WithClassic({ segment }: { segment: 'preprocessing' | 'denoising' }) {
  const [classic, setClassic] = usePersistentState(`wizard.classic.${segment}`, false);
  if (classic) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="border-b border-line bg-surface-2 px-5 py-1.5">
          <button onClick={() => setClassic(false)} className="inline-flex items-center gap-1 text-xs text-accent-text hover:underline">
            <ArrowLeft size={12} /> {t('Back to the guided pipeline')}
          </button>
        </div>
        {segment === 'denoising' ? <DenoisingPage /> : <PreprocessingPage />}
      </div>
    );
  }
  return <WizardShell segment={segment} onClassic={() => setClassic(true)} />;
}

export const PreprocessingWizardPage = () => <WithClassic segment="preprocessing" />;
export const DenoisingWizardPage = () => <WithClassic segment="denoising" />;
