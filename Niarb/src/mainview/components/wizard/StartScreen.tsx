import { ArrowRight, FolderPlus } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { RecentProjects } from '../upload/ProjectPanel';
import { t } from '../../i18n';

/**
 * No project is open. Projects are created and opened in Setup (one place,
 * one way); this screen only says so and offers the recent ones.
 */
export function StartScreen() {
  const setCurrentPage = useAppStore((s) => s.setCurrentPage);
  return (
    <div className="mx-auto max-w-3xl space-y-5 py-8">
      <header className="space-y-2 text-center">
        <h2 className="text-xl font-semibold text-ink">{t('No project is open')}</h2>
        <p className="text-sm leading-relaxed text-ink-muted">
          {t('Preprocessing runs as two paths that meet: the structural path prepares the anatomy, the functional path prepares the time series and borrows the anatomy’s results. Each step shows its input, its output and a quality check, and everything goes into one project folder.')}
        </p>
        <button onClick={() => setCurrentPage('upload')}
          className="mt-2 inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90">
          <FolderPlus size={15} /> {t('Create a project in Setup')}{' '}<ArrowRight size={14} />
        </button>
      </header>
      <RecentProjects />
    </div>
  );
}
