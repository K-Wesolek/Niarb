import type { LucideIcon } from 'lucide-react';
import {
  BookOpen,
  Brain,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderOpen,
  GraduationCap,
  HelpCircle,
  Languages,
  Loader2,
  Moon,
  ScrollText,
  Settings2,
  Sun,
  Waves,
  Wrench,
} from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { useWorkflowStore } from '../../stores/workflowStore';
import { startTour } from '../common/Tour';
import type { PipelineView } from '../../services/workflowApi';
import type { AppPage } from '../../types';
import { N_, t, tn, useLangStore } from '../../i18n';

type NavItem = {
  page: AppPage;
  label: string;
  icon: LucideIcon;
  description: string;
};

/** The workflow, in the order it is meant to be walked. */
export const WORKFLOW_NAV: NavItem[] = [
  { page: 'upload', label: N_('Setup'), icon: Wrench, description: N_('Project and scans') },
  { page: 'preprocessing', label: N_('Preprocessing'), icon: Settings2, description: N_('Align and clean the scans') },
  { page: 'denoising', label: N_('Denoising'), icon: Waves, description: N_('Clean the time series') },
  { page: 'visualization', label: N_('Visualize'), icon: Brain, description: N_('Viewer and analyses') },
  { page: 'notebook', label: N_('Notebook'), icon: ScrollText, description: N_('Record of every step') },
  { page: 'export', label: N_('Export'), icon: Download, description: N_('Report and files') },
];

/** Below the line: not workflow steps — they touch no data and record nothing. */
const LEARN_NAV: NavItem[] = [
  { page: 'edu3d', label: N_('Edu 3D Brain'), icon: GraduationCap, description: N_('Regions and networks') },
  { page: 'resources', label: N_('Resources'), icon: BookOpen, description: N_('Guides and other tools') },
];

interface LaneStatus {
  text: string;
  running: boolean;
  pct?: number;
  tone: 'muted' | 'ok' | 'warn' | 'fail';
}

/** "4/9" for a lane, or the running step and its percentage. */
export function laneStatus(view: PipelineView | null, lanes: string[], progress: number | null): LaneStatus | null {
  if (!view) return null;
  const steps = view.steps.filter((s) => lanes.includes(s.lane) && !s.report_only && s.state !== 'not_applicable');
  if (!steps.length) return null;
  const running = steps.find((s) => s.state === 'running');
  if (running) {
    return { text: t('{id} running', { id: running.id.toUpperCase() }), running: true, pct: progress ?? undefined, tone: 'muted' };
  }
  const done = steps.filter((s) => s.state === 'done' || s.state === 'skipped').length;
  const nFail = steps.filter((s) => (s.state === 'done' && s.verdict === 'fail') || s.state === 'failed').length;
  const fail = nFail > 0;
  const warn = steps.some((s) => s.state === 'stale' || (s.state === 'done' && (s.verdict === 'warn' || s.verdict === 'review')));
  return {
    text: `${done}/${steps.length}${nFail ? ` · ${tn(nFail, ['{n} fail', '{n} fail'], ['{n} błąd', '{n} błędy', '{n} błędów'])}` : ''}`,
    running: false,
    tone: fail ? 'fail' : warn ? 'warn' : done === steps.length ? 'ok' : 'muted',
  };
}

const TONE: Record<LaneStatus['tone'], string> = {
  muted: 'text-ink-muted',
  ok: 'text-signal-pos',
  warn: 'text-signal-warn',
  fail: 'text-signal-neg',
};

export function Sidebar() {
  const { currentPage, setCurrentPage, sidebarCollapsed, toggleSidebar, backendStatus, theme, toggleTheme } =
    useAppStore();
  const lang = useLangStore((s) => s.lang);
  const setLang = useLangStore((s) => s.setLang);
  const view = useWorkflowStore((s) => s.view);
  const task = useWorkflowStore((s) => s.task);
  const workDir = useWorkflowStore((s) => s.workDir);
  const pct = task && task.status === 'running' ? Math.round(task.progress * 100) : null;

  const status: Partial<Record<AppPage, LaneStatus | null>> = {
    preprocessing: laneStatus(view, ['structural', 'functional'], pct),
    denoising: laneStatus(view, ['denoising'], pct),
  };
  const projectName = workDir ? workDir.split(/[\\/]/).filter(Boolean).pop() : null;

  const renderNav = ({ page, label, icon: Icon, description }: NavItem) => {
    const st = status[page];
    const active = currentPage === page;
    return (
      <button
        key={page}
        data-tour={`nav-${page}`}
        onClick={() => page !== currentPage && setCurrentPage(page)}
        aria-current={active ? 'page' : undefined}
        className={`relative w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${
          active
            ? 'bg-accent-soft text-accent-text border-l-2 border-accent'
            : 'text-ink hover:bg-surface-3 border-l-2 border-transparent'
        }`}
        title={sidebarCollapsed ? `${t(label)}: ${t(description)}${st ? ` — ${st.text}` : ''}` : undefined}
      >
        <span className="relative">
          <Icon size={19} aria-hidden />
          {sidebarCollapsed && st?.running && (
            <Loader2 size={10} className="absolute -right-1.5 -top-1.5 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
          )}
        </span>
        {!sidebarCollapsed && (
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">{t(label)}</span>
              {st && (
                <span className={`flex items-center gap-1 text-[11px] tabular-nums ${TONE[st.tone]}`}>
                  {st.running && <Loader2 size={11} className="animate-spin motion-reduce:animate-none" aria-hidden />}
                  {st.running && st.pct !== undefined ? `${st.pct}%` : st.text}
                </span>
              )}
            </div>
            <div className="truncate text-xs text-ink-muted">
              {st?.running ? st.text : t(description)}
            </div>
            {st?.running && st.pct !== undefined && (
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-line" aria-hidden>
                <div className="h-full bg-accent motion-safe:transition-all" style={{ width: `${st.pct}%` }} />
              </div>
            )}
          </div>
        )}
      </button>
    );
  };

  return (
    <aside
      aria-label={t('Main navigation')}
      className={`flex flex-col bg-surface-2 text-ink border-r border-line transition-all duration-300 ${
        sidebarCollapsed ? 'w-16' : 'w-60'
      }`}
    >
      <div className="flex items-center gap-3 px-4 py-3.5 border-b border-line">
        <Brain size={26} className="text-accent flex-shrink-0" aria-hidden />
        {!sidebarCollapsed && (
          <div className="min-w-0">
            <h1 className="text-base font-bold leading-tight text-ink">Niarb</h1>
            <p className="text-[11px] text-ink-muted">{t('Learn and run fMRI preprocessing')}</p>
          </div>
        )}
      </div>

      {projectName && (
        <button
          onClick={() => setCurrentPage('upload')}
          className="flex items-center gap-2 border-b border-line px-4 py-2 text-left hover:bg-surface-3"
          title={t('Project folder: {workDir}', { workDir })}
        >
          <FolderOpen size={15} className="shrink-0 text-accent" aria-hidden />
          {!sidebarCollapsed && (
            <span className="min-w-0">
              <span className="block text-[11px] uppercase tracking-wide text-ink-muted">{t('Project')}</span>
              <span className="block truncate text-xs font-medium text-ink">{projectName}</span>
            </span>
          )}
        </button>
      )}

      <nav data-tour="nav" className="flex-1 py-2 overflow-y-auto">
        {WORKFLOW_NAV.map(renderNav)}
        <div className="border-t border-line my-2" role="separator" />
        {!sidebarCollapsed && (
          <p className="px-4 pb-1 text-[11px] uppercase tracking-wide text-ink-muted">{t('Learn')}</p>
        )}
        {LEARN_NAV.map(renderNav)}
      </nav>

      <div data-tour="sidebar-footer" className="border-t border-line px-4 py-2.5 space-y-2">
        <div className="flex items-center gap-2" role="status" aria-live="polite">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${backendStatus.connected ? 'bg-signal-pos' : 'bg-signal-neg animate-pulse'}`}
            aria-hidden
          />
          {!sidebarCollapsed && (
            <span className="text-xs text-ink-muted">
              {t('Analysis engine:')}{' '}{backendStatus.connected ? t('running') : t('not responding')}
            </span>
          )}
        </div>
        {sidebarCollapsed ? (
          <div className="flex justify-center">
            <button
              onClick={() => setLang(lang === 'pl' ? 'en' : 'pl')}
              className="inline-flex items-center gap-1 rounded-token border border-line px-1.5 py-1 text-[11px] font-semibold text-ink hover:bg-surface-3"
              aria-label={lang === 'pl' ? 'Switch the interface to English' : 'Przełącz interfejs na język polski'}
              title={lang === 'pl' ? 'English' : 'Polski'}
            >
              {lang.toUpperCase()}
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
              <Languages size={13} aria-hidden /> {t('Language')}
            </span>
            <div role="group" aria-label="Język / Language" className="inline-flex overflow-hidden rounded-token border border-line text-xs">
              {(['pl', 'en'] as const).map((code) => (
                <button
                  key={code}
                  onClick={() => setLang(code)}
                  aria-pressed={lang === code}
                  title={code === 'pl' ? 'Polski' : 'English'}
                  className={`px-2 py-0.5 ${lang === code ? 'bg-accent-soft font-semibold text-accent-text' : 'text-ink-muted hover:bg-surface-3 hover:text-ink'}`}
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className={`flex ${sidebarCollapsed ? 'flex-col items-center gap-2' : 'items-center justify-between'}`}>
          <span className={`flex ${sidebarCollapsed ? 'flex-col items-center gap-2' : 'items-center gap-1.5'}`}>
          <button
            onClick={startTour}
            data-tour="tour-button"
            className="inline-flex items-center gap-1.5 rounded-token border border-line px-2 py-1 text-xs text-ink hover:bg-surface-3"
            aria-label={t('Start the guided tour of every page')}
            title={t('Guided tour of every page')}
          >
            <HelpCircle size={13} />
            {!sidebarCollapsed && t('Tour')}
          </button>
          <button
            onClick={toggleTheme}
            className="inline-flex items-center gap-1.5 rounded-token border border-line px-2 py-1 text-xs text-ink hover:bg-surface-3"
            aria-label={theme === 'dark' ? t('Switch to light theme') : t('Switch to dark theme')}
          >
            {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
            {!sidebarCollapsed && (theme === 'dark' ? t('Light') : t('Dark'))}
          </button>
          </span>
          <button
            onClick={toggleSidebar}
            className="rounded-token p-1 text-ink-muted hover:bg-surface-3 hover:text-ink"
            aria-label={sidebarCollapsed ? t('Expand the sidebar') : t('Collapse the sidebar')}
            aria-expanded={!sidebarCollapsed}
          >
            {sidebarCollapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
          </button>
        </div>
      </div>
    </aside>
  );
}
