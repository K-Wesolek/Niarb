import { useState } from 'react';
import {
  Download,
  FileText,
  Globe,
  Table,
  Brain,
  ArrowLeft,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { InfoCard } from '../common/Tooltip';
import { useAppStore } from '../../stores/appStore';
import { useProvenanceStore } from '../../stores/provenanceStore';
import { api } from '../../services/api';
import type { ExportConfig } from '../../types';

interface ExportOption {
  format: ExportConfig['format'];
  title: string;
  description: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  options: {
    key: keyof Omit<ExportConfig, 'format'>;
    label: string;
    description: string;
    default: boolean;
  }[];
}

const EXPORT_OPTIONS: ExportOption[] = [
  {
    format: 'pdf',
    title: 'PDF Report',
    description: 'Generate a comprehensive PDF report with visualizations, statistics, and plain-language summaries.',
    icon: FileText,
    options: [
      {
        key: 'includeVisualizations',
        label: 'Include 2D slice images',
        description: 'Axial, sagittal, and coronal views with activation overlays',
        default: true,
      },
      {
        key: 'include3DSnapshots',
        label: 'Include 3D snapshots',
        description: 'Screenshots of the 3D brain model from multiple angles',
        default: true,
      },
      {
        key: 'includeStatistics',
        label: 'Include statistics tables',
        description: 'Detailed metrics, confusion matrix, ROC curve, and feature importance',
        default: true,
      },
      {
        key: 'includeSummary',
        label: 'Include plain-language summary',
        description: 'Non-technical explanation of findings',
        default: true,
      },
    ],
  },
  {
    format: 'html',
    title: 'Interactive HTML Viewer',
    description: 'Create a standalone HTML file with interactive 3D brain visualization that colleagues can open in any browser.',
    icon: Globe,
    options: [
      {
        key: 'includeVisualizations',
        label: 'Include interactive 3D viewer',
        description: 'WebGL-based 3D brain model with rotation, zoom, and region details',
        default: true,
      },
      {
        key: 'includeStatistics',
        label: 'Include statistics panel',
        description: 'Interactive charts and tables',
        default: true,
      },
      {
        key: 'includeSummary',
        label: 'Include findings summary',
        description: 'Summary of analysis results',
        default: true,
      },
    ],
  },
  {
    format: 'csv',
    title: 'Data Export (CSV)',
    description: 'Export raw analysis data for further processing in R, MATLAB, or other tools.',
    icon: Table,
    options: [
      {
        key: 'includeStatistics',
        label: 'Include metrics and statistics',
        description: 'Model performance metrics, p-values, effect sizes',
        default: true,
      },
      {
        key: 'includeVisualizations',
        label: 'Include feature importance data',
        description: 'Per-region importance scores and coordinates',
        default: true,
      },
    ],
  },
  {
    format: 'nifti',
    title: 'NIfTI Results',
    description: 'Export activation maps and results as NIfTI files for use in other neuroimaging tools (FSL, SPM, etc.).',
    icon: Brain,
    options: [
      {
        key: 'includeVisualizations',
        label: 'Include activation maps',
        description: 'Statistical maps in NIfTI format',
        default: true,
      },
      {
        key: 'includeStatistics',
        label: 'Include ROI masks',
        description: 'Region of interest masks for significant regions',
        default: true,
      },
    ],
  },
];

export function ExportPage() {
  const { analysisResults, setCurrentPage, addNotification, backendStatus } =
    useAppStore();
  const recordAction = useProvenanceStore((s) => s.recordAction);

  const [selectedFormat, setSelectedFormat] = useState<ExportConfig['format'] | null>(null);
  const [options, setOptions] = useState<Record<string, boolean>>({});
  const [selectedAnalyses, setSelectedAnalyses] = useState<Set<string>>(new Set());
  const [isExporting, setIsExporting] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);

  const completedResults = analysisResults.filter((r) => r.status === 'completed');
  const selectedExport = EXPORT_OPTIONS.find((e) => e.format === selectedFormat);

  const handleFormatSelect = (format: ExportConfig['format']) => {
    setSelectedFormat(format);
    const exportOpt = EXPORT_OPTIONS.find((e) => e.format === format);
    if (exportOpt) {
      const defaults: Record<string, boolean> = {};
      exportOpt.options.forEach((opt) => {
        defaults[opt.key] = opt.default;
      });
      setOptions(defaults);
    }
  };

  const toggleAnalysis = (id: string) => {
    setSelectedAnalyses((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExport = async () => {
    if (!selectedFormat || selectedAnalyses.size === 0) {
      addNotification('warning', 'Select a format and at least one analysis to export.');
      return;
    }

    if (!backendStatus.connected) {
      addNotification('error', 'Python backend not connected.');
      return;
    }

    setIsExporting(true);
    try {
      const result = await api.exportReport({
        format: selectedFormat,
        analysis_ids: Array.from(selectedAnalyses),
        include_visualizations: options.includeVisualizations ?? true,
        include_3d_snapshots: options.include3DSnapshots ?? true,
        include_statistics: options.includeStatistics ?? true,
        include_summary: options.includeSummary ?? true,
      });

      setDownloadUrl(result.download_url);
      recordAction({
        kind: 'export',
        title: 'Export',
        format: String(selectedFormat),
        options: {
          includeVisualizations: options.includeVisualizations ?? true,
          include3DSnapshots: options.include3DSnapshots ?? true,
          includeStatistics: options.includeStatistics ?? true,
          includeSummary: options.includeSummary ?? true,
        },
      });
      addNotification('success', `Export ready: ${result.filename}`);
    } catch (err) {
      addNotification('error', `Export failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownload = async () => {
    if (!downloadUrl) return;
    try {
      const blob = await api.downloadFile(downloadUrl);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadUrl.split('/').pop() || 'export';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      addNotification('error', 'Download failed');
    }
  };

  return (
    <PageLayout
      title="Export & Share"
      subtitle="Generate reports and export your analysis results"
      actions={
        <button
          onClick={() => setCurrentPage('dashboard')}
          className="flex items-center gap-2 px-4 py-2 text-ink-muted bg-surface-2 border border-line rounded-lg hover:bg-surface-3"
        >
          <ArrowLeft size={16} /> Back to Dashboard
        </button>
      }
    >
      <div className="max-w-4xl mx-auto space-y-6">
        <InfoCard
          title="Share Your Results"
          description="Export your analysis as a PDF report, interactive HTML viewer, raw data CSV, or NIfTI files. Choose what to include and who to share with."
        />

        {/* Format Selection */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {EXPORT_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            return (
              <button
                key={opt.format}
                onClick={() => handleFormatSelect(opt.format)}
                className={`flex items-start gap-4 p-5 bg-surface-2 rounded-xl border-2 text-left transition-all ${
                  selectedFormat === opt.format
                    ? 'border-accent shadow-md'
                    : 'border-line hover:border-line'
                }`}
              >
                <Icon size={32} className="text-accent flex-shrink-0 mt-1" />
                <div>
                  <h3 className="font-semibold text-ink">{opt.title}</h3>
                  <p className="text-sm text-ink-muted mt-1">{opt.description}</p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Options & Analysis Selection */}
        {selectedExport && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Export Options */}
            <div className="bg-surface-2 rounded-xl border border-line p-6">
              <h3 className="font-semibold text-ink mb-4">Include in Export</h3>
              <div className="space-y-3">
                {selectedExport.options.map((opt) => (
                  <label key={opt.key} className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options[opt.key] ?? opt.default}
                      onChange={(e) => setOptions({ ...options, [opt.key]: e.target.checked })}
                      className="w-4 h-4 text-accent rounded mt-1"
                    />
                    <div>
                      <div className="text-sm font-medium text-ink">{opt.label}</div>
                      <div className="text-xs text-ink-muted">{opt.description}</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {/* Analysis Selection */}
            <div className="bg-surface-2 rounded-xl border border-line p-6">
              <h3 className="font-semibold text-ink mb-4">Select Analyses</h3>
              {completedResults.length === 0 ? (
                <p className="text-sm text-ink-muted">No completed analyses to export.</p>
              ) : (
                <div className="space-y-2">
                  {completedResults.map((result) => (
                    <label
                      key={result.id}
                      className="flex items-center gap-3 p-3 bg-surface rounded-lg cursor-pointer hover:bg-surface-3"
                    >
                      <input
                        type="checkbox"
                        checked={selectedAnalyses.has(result.id)}
                        onChange={() => toggleAnalysis(result.id)}
                        className="w-4 h-4 text-accent rounded"
                      />
                      <div className="flex-1">
                        <div className="text-sm font-medium text-ink">
                          {result.config.algorithm.toUpperCase()}
                        </div>
                        <div className="text-xs text-ink-muted">
                          {result.config.goal}
                          {result.metrics?.accuracy && ` - ${(result.metrics.accuracy * 100).toFixed(1)}% accuracy`}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Export Button */}
        {selectedFormat && (
          <div className="flex gap-4">
            <button
              onClick={handleExport}
              disabled={isExporting || selectedAnalyses.size === 0}
              className="flex-1 flex items-center justify-center gap-2 px-6 py-4 bg-accent text-white rounded-xl hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-lg font-medium"
            >
              {isExporting ? (
                <>
                  <Loader2 size={24} className="animate-spin" />
                  Generating...
                </>
              ) : (
                <>
                  <Download size={24} />
                  Generate {selectedExport?.title}
                </>
              )}
            </button>
          </div>
        )}

        {/* Download Link */}
        {downloadUrl && (
          <div className="bg-signal-pos-soft rounded-xl p-6 text-center">
            <CheckCircle2 size={32} className="mx-auto text-signal-pos mb-3" />
            <h3 className="text-lg font-semibold text-signal-pos mb-2">Export Ready!</h3>
            <button
              onClick={handleDownload}
              className="inline-flex items-center gap-2 px-6 py-3 bg-signal-pos text-white rounded-lg hover:bg-signal-pos"
            >
              <Download size={18} />
              Download File
            </button>
          </div>
        )}
      </div>
    </PageLayout>
  );
}
