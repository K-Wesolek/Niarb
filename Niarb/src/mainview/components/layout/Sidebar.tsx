import { useAppStore } from '../../stores/appStore';
import type { AppPage } from '../../types';
import { api } from '../../services/api';
import {
  Upload,
  Settings2,
  Brain,
  Download,
  ChevronLeft,
  ChevronRight,
  Activity,
  ScrollText,
  Waves,
  GraduationCap,
  BookOpen,
} from 'lucide-react';

type NavItem = {
  page: AppPage;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  description: string;
};

/** The workflow, in the order it is meant to be walked. */
const workflowNav: NavItem[] = [
  { page: 'upload', label: 'Upload', icon: Upload, description: 'Import fMRI data' },
  { page: 'preprocessing', label: 'Preprocessing', icon: Settings2, description: 'Clean & prepare data' },
  { page: 'denoising', label: 'Denoising', icon: Waves, description: 'Filter & scrub the time series' },
  { page: 'visualization', label: 'Visualize', icon: Brain, description: '2D/3D brain viewer' },
  { page: 'notebook', label: 'Notebook', icon: ScrollText, description: 'Analyse & record every step' },
  { page: 'export', label: 'Export', icon: Download, description: 'Reports & sharing' },
];

/**
 * Below the line: not workflow steps.
 *
 * Neither touches the user's data, neither records anything, and neither can
 * be "done" — so they are kept out of the PipelineBar stages and separated
 * here, rather than reading as a seventh and eighth thing to complete
 * (RESEARCH §7).
 */
const eduNav: NavItem[] = [
  { page: 'edu3d', label: 'Edu 3D Brain', icon: GraduationCap, description: 'Explore regions & networks' },
  { page: 'resources', label: 'Resources', icon: BookOpen, description: 'FSL, SPM, fMRIPrep & more' },
];

export function Sidebar() {
  const { currentPage, setCurrentPage, sidebarCollapsed, toggleSidebar, backendStatus } =
    useAppStore();

  // WP2: nav transitions are UI-only events the backend can't observe.
  // Fire-and-forget — never block the route change.
  //
  // The two pages below the separator are exempt: they touch no data, so
  // "Navigated to edu3d" in the reproducible notebook would be noise between
  // the steps that actually changed a file (TASKS P5-4).
  const handleNavigate = (page: AppPage) => {
    if (page === currentPage) return;
    setCurrentPage(page);
    const recordable = !eduNav.some((item) => item.page === page);
    if (backendStatus.connected && recordable) {
      api.sessionRecordAction({
        kind: 'page_navigate',
        label: `Navigated to ${page}`,
        params: { from: currentPage, to: page },
      }).catch(() => {/* silent */});
    }
  };

  const renderNav = ({ page, label, icon: Icon, description }: NavItem) => (
    <button
      key={page}
      onClick={() => handleNavigate(page)}
      className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors ${
        currentPage === page
          ? 'bg-accent-soft text-accent-text border-l-2 border-accent'
          : 'text-ink-muted hover:bg-surface-3 hover:text-ink border-l-2 border-transparent'
      }`}
      title={sidebarCollapsed ? `${label}: ${description}` : undefined}
    >
      <Icon size={20} />
      {!sidebarCollapsed && (
        <div>
          <div className="text-sm font-medium">{label}</div>
          <div className="text-xs text-ink-muted">{description}</div>
        </div>
      )}
    </button>
  );

  return (
    <aside
      className={`flex flex-col bg-surface-2 text-ink border-r border-line transition-all duration-300 ${
        sidebarCollapsed ? 'w-16' : 'w-64'
      }`}
    >
      {/* Header */}
      <div className="flex items-center gap-3 p-4 border-b border-line">
        <Brain size={28} className="text-accent flex-shrink-0" />
        {!sidebarCollapsed && (
          <div>
            <h1 className="text-lg font-bold text-ink">Niarb</h1>
            <p className="text-xs text-ink-muted">fMRI & MRI Visualization & ML</p>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 py-4 overflow-y-auto">
        {workflowNav.map((item) => renderNav(item))}

        <div className="border-t border-line my-2" role="separator" />
        {!sidebarCollapsed && (
          <p className="px-4 pb-1 text-[10px] uppercase tracking-wide text-ink-muted">
            Learn
          </p>
        )}
        {eduNav.map((item) => renderNav(item))}
      </nav>

      {/* Backend Status */}
      <div className="p-4 border-t border-line">
        <div className="flex items-center gap-2">
          <Activity
            size={16}
            className={backendStatus.connected ? 'text-signal-pos' : 'text-signal-neg'}
          />
          {!sidebarCollapsed && (
            <span className="text-xs text-ink-muted">
              Backend: {backendStatus.connected ? 'Connected' : 'Disconnected'}
            </span>
          )}
        </div>
        {!sidebarCollapsed && backendStatus.connected && (
          <div className="mt-2 text-xs text-ink-muted space-y-1">
            {backendStatus.fslAvailable && <div>FSL available</div>}
            {backendStatus.spmAvailable && <div>SPM available</div>}
            {backendStatus.gpuAvailable && <div>GPU detected</div>}
          </div>
        )}
      </div>

      {/* Collapse toggle */}
      <button
        onClick={toggleSidebar}
        className="p-3 border-t border-line text-ink-muted hover:text-ink hover:bg-surface-3 transition-colors"
      >
        {sidebarCollapsed ? <ChevronRight size={20} /> : <ChevronLeft size={20} />}
      </button>
    </aside>
  );
}
