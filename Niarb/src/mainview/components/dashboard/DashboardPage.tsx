import { useState } from 'react';
import {
  LayoutDashboard,
  ArrowLeft,
  ArrowRight,
  Brain,
  BarChart3,
  Info,
  Download,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  ScatterChart,
  Scatter,
  LineChart,
  Line,
  Cell,
  Legend,
} from 'recharts';
import { PageLayout } from '../layout/PageLayout';
import { BrainViewer3D } from '../visualization/BrainViewer3D';
import { SliceViewer2D } from '../visualization/SliceViewer2D';
import { useAppStore } from '../../stores/appStore';
import type { AnalysisResult, BrainRegion, SliceAxis } from '../../types';

export function DashboardPage() {
  const {
    analysisResults,
    activeAnalysisId,
    setActiveAnalysisId,
    activeVolume,
    viewerState,
    updateViewerState,
    setCurrentPage,
  } = useAppStore();

  const [expandedSection, setExpandedSection] = useState<string | null>('summary');

  const completedResults = analysisResults.filter((r) => r.status === 'completed');
  const activeResult = completedResults.find((r) => r.id === activeAnalysisId) || completedResults[0];

  if (completedResults.length === 0) {
    return (
      <PageLayout
        title="Results Dashboard"
        subtitle="View and explore your analysis results"
      >
        <div className="max-w-2xl mx-auto text-center py-20">
          <LayoutDashboard size={64} className="mx-auto text-ink-muted mb-6" />
          <h3 className="text-xl font-medium text-ink mb-2">No Results Yet</h3>
          <p className="text-ink-muted mb-6">
            Run an analysis first to see results here.
          </p>
          <button
            onClick={() => setCurrentPage('analysis')}
            className="inline-flex items-center gap-2 px-6 py-3 bg-accent text-white rounded-lg hover:bg-accent"
          >
            Go to Analysis <ArrowRight size={18} />
          </button>
        </div>
      </PageLayout>
    );
  }

  const toggleSection = (id: string) => {
    setExpandedSection(expandedSection === id ? null : id);
  };

  // Prepare chart data
  const featureImportanceData = activeResult?.featureImportance
    ?.sort((a, b) => b.importance - a.importance)
    .slice(0, 15)
    .map((f) => ({ name: f.region, value: f.importance * 100 }));

  const rocData = activeResult?.rocCurve
    ? activeResult.rocCurve.fpr.map((fpr, i) => ({
        fpr,
        tpr: activeResult.rocCurve!.tpr[i],
      }))
    : null;

  const confusionData = activeResult?.confusionMatrix;

  const significantRegions = activeResult?.significantRegions || [];

  const handleVoxelClick = (x: number, y: number, z: number) => {
    updateViewerState({
      sliceIndex: { axial: z, sagittal: x, coronal: y },
    });
  };

  return (
    <PageLayout
      title="Results Dashboard"
      subtitle={activeResult ? `${activeResult.config.goal} - ${activeResult.config.algorithm}` : ''}
      actions={
        <div className="flex items-center gap-3">
          {completedResults.length > 1 && (
            <select
              value={activeResult?.id || ''}
              onChange={(e) => setActiveAnalysisId(e.target.value)}
              className="px-3 py-2 text-sm border border-line rounded-lg"
            >
              {completedResults.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.config.goal} - {r.config.algorithm}
                </option>
              ))}
            </select>
          )}
          <button
            onClick={() => setCurrentPage('export')}
            className="flex items-center gap-2 px-4 py-2 bg-accent text-white rounded-lg hover:bg-accent"
          >
            <Download size={16} /> Export
          </button>
        </div>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 h-[calc(100vh-12rem)]">
        {/* LEFT: Brain Visualization */}
        <div className="flex flex-col gap-4 overflow-hidden">
          <div className="bg-surface-2 rounded-xl border border-line overflow-hidden flex-1">
            <div className="px-4 py-3 bg-surface border-b border-line flex items-center justify-between">
              <h3 className="font-semibold text-ink flex items-center gap-2">
                <Brain size={18} />
                Brain Visualization
              </h3>
              <div className="flex gap-2">
                <button
                  onClick={() => updateViewerState({ mode: '3d' })}
                  className={`px-3 py-1 text-sm rounded ${
                    viewerState.mode === '3d' ? 'bg-accent text-white' : 'bg-surface-3 text-ink'
                  }`}
                >
                  3D
                </button>
                <button
                  onClick={() => updateViewerState({ mode: '2d' })}
                  className={`px-3 py-1 text-sm rounded ${
                    viewerState.mode === '2d' ? 'bg-accent text-white' : 'bg-surface-3 text-ink'
                  }`}
                >
                  2D
                </button>
              </div>
            </div>
            <div className="flex-1 h-[500px]">
              {activeVolume ? (
                viewerState.mode === '3d' ? (
                  <BrainViewer3D
                    volume={activeVolume}
                    significantRegions={significantRegions.map((r) => ({
                      regionId: r.regionId,
                      regionName: r.regionName,
                      effectSize: r.effectSize,
                      direction: r.direction,
                    }))}
                    colormap={viewerState.colormap}
                    threshold={viewerState.threshold}
                    opacity={viewerState.opacity}
                    showLabels={viewerState.showLabels}
                  />
                ) : (
                  <SliceViewer2D
                    volume={activeVolume}
                    axis={viewerState.sliceAxis}
                    sliceIndex={viewerState.sliceIndex[viewerState.sliceAxis]}
                    onVoxelClick={handleVoxelClick}
                    showCrosshair={viewerState.showCrosshair}
                    colormap={viewerState.colormap}
                  />
                )
              ) : (
                <div className="flex items-center justify-center h-full text-ink-muted">
                  No volume loaded
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT: Statistics Panel */}
        <div className="flex flex-col gap-4 overflow-y-auto">
          {/* Summary */}
          <CollapsibleSection
            id="summary"
            title="Summary"
            icon={<Info size={18} />}
            expanded={expandedSection === 'summary'}
            onToggle={() => toggleSection('summary')}
          >
            {activeResult?.summary && (
              <div className="bg-accent-soft p-4 rounded-lg text-sm text-accent mb-4">
                {activeResult.summary}
              </div>
            )}
            {activeResult?.metrics && (
              <div className="grid grid-cols-2 gap-3">
                {activeResult.metrics.accuracy !== undefined && (
                  <MetricCard label="Model Accuracy" value={`${(activeResult.metrics.accuracy * 100).toFixed(1)}%`} />
                )}
                {activeResult.metrics.precision !== undefined && (
                  <MetricCard label="Precision" value={activeResult.metrics.precision.toFixed(3)} />
                )}
                {activeResult.metrics.recall !== undefined && (
                  <MetricCard label="Recall" value={activeResult.metrics.recall.toFixed(3)} />
                )}
                {activeResult.metrics.f1Score !== undefined && (
                  <MetricCard label="F1 Score" value={activeResult.metrics.f1Score.toFixed(3)} />
                )}
                {activeResult.metrics.aucRoc !== undefined && (
                  <MetricCard label="AUC-ROC" value={activeResult.metrics.aucRoc.toFixed(3)} />
                )}
                {activeResult.metrics.silhouetteScore !== undefined && (
                  <MetricCard label="Silhouette Score" value={activeResult.metrics.silhouetteScore.toFixed(3)} />
                )}
                {activeResult.metrics.explainedVariance !== undefined && (
                  <MetricCard label="Explained Variance" value={`${(activeResult.metrics.explainedVariance * 100).toFixed(1)}%`} />
                )}
              </div>
            )}
          </CollapsibleSection>

          {/* Significant Regions */}
          {significantRegions.length > 0 && (
            <CollapsibleSection
              id="regions"
              title={`Significant Regions (${significantRegions.length})`}
              icon={<Brain size={18} />}
              expanded={expandedSection === 'regions'}
              onToggle={() => toggleSection('regions')}
            >
              <div className="space-y-2">
                {significantRegions.map((region) => (
                  <div
                    key={region.regionId}
                    className="flex items-center gap-3 p-3 bg-surface rounded-lg"
                  >
                    <div
                      className={`w-3 h-3 rounded-full ${
                        region.direction === 'increase' ? 'bg-signal-neg' : 'bg-accent'
                      }`}
                    />
                    <div className="flex-1">
                      <div className="text-sm font-medium text-ink">
                        {region.regionName}
                      </div>
                      <div className="text-xs text-ink-muted">{region.description}</div>
                    </div>
                    <div className="text-right">
                      <div className={`text-sm font-medium ${
                        region.direction === 'increase' ? 'text-signal-neg' : 'text-accent'
                      }`}>
                        {region.direction === 'increase' ? '+' : ''}{(region.effectSize * 100).toFixed(1)}%
                      </div>
                      <div className="text-xs text-ink-muted">p = {region.pValue.toFixed(4)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </CollapsibleSection>
          )}

          {/* Feature Importance Chart */}
          {featureImportanceData && featureImportanceData.length > 0 && (
            <CollapsibleSection
              id="importance"
              title="Feature Importance"
              icon={<BarChart3 size={18} />}
              expanded={expandedSection === 'importance'}
              onToggle={() => toggleSection('importance')}
            >
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={featureImportanceData} layout="vertical" margin={{ left: 100 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" label={{ value: 'Importance (%)', position: 'bottom' }} />
                  <YAxis type="category" dataKey="name" width={100} fontSize={11} />
                  <RechartsTooltip />
                  <Bar dataKey="value" fill="#6366f1" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CollapsibleSection>
          )}

          {/* ROC Curve */}
          {rocData && (
            <CollapsibleSection
              id="roc"
              title="ROC Curve"
              icon={<BarChart3 size={18} />}
              expanded={expandedSection === 'roc'}
              onToggle={() => toggleSection('roc')}
            >
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={rocData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="fpr" label={{ value: 'False Positive Rate', position: 'bottom' }} />
                  <YAxis label={{ value: 'True Positive Rate', angle: -90, position: 'left' }} />
                  <RechartsTooltip />
                  <Line type="monotone" dataKey="tpr" stroke="#6366f1" strokeWidth={2} dot={false} />
                  <Line
                    type="linear"
                    data={[{ fpr: 0, tpr: 0 }, { fpr: 1, tpr: 1 }]}
                    dataKey="tpr"
                    stroke="#ccc"
                    strokeDasharray="5 5"
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
              <p className="text-xs text-ink-muted text-center mt-2">
                AUC = {activeResult?.metrics?.aucRoc?.toFixed(3) || 'N/A'} (higher is better, 0.5 = random)
              </p>
            </CollapsibleSection>
          )}

          {/* Confusion Matrix */}
          {confusionData && (
            <CollapsibleSection
              id="confusion"
              title="Confusion Matrix"
              icon={<BarChart3 size={18} />}
              expanded={expandedSection === 'confusion'}
              onToggle={() => toggleSection('confusion')}
            >
              <div className="flex justify-center">
                {(() => {
                  const cmMaxVal = Math.max(...confusionData.flat());
                  return (
                <table className="border-collapse">
                  <thead>
                    <tr>
                      <th className="p-2 text-xs text-ink-muted" />
                      <th className="p-2 text-xs text-ink-muted" colSpan={confusionData[0].length}>
                        Predicted
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {confusionData.map((row, i) => (
                      <tr key={i}>
                        {i === 0 && (
                          <td
                            className="p-2 text-xs text-ink-muted writing-mode-vertical"
                            rowSpan={confusionData.length}
                            style={{ writingMode: 'vertical-lr', transform: 'rotate(180deg)' }}
                          >
                            Actual
                          </td>
                        )}
                        {row.map((val, j) => {
                          const intensity = val / (cmMaxVal || 1);
                          const isDiagonal = i === j;
                          return (
                            <td
                              key={j}
                              className="w-16 h-16 text-center border border-line text-sm font-medium"
                              style={{
                                backgroundColor: isDiagonal
                                  ? `rgba(99, 102, 241, ${intensity * 0.7 + 0.1})`
                                  : `rgba(239, 68, 68, ${intensity * 0.5 + 0.05})`,
                                color: intensity > 0.5 ? 'white' : 'black',
                              }}
                            >
                              {val}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                  );
                })()}
              </div>
              <p className="text-xs text-ink-muted text-center mt-2">
                Diagonal = correct predictions. Off-diagonal = errors.
              </p>
            </CollapsibleSection>
          )}
        </div>
      </div>
    </PageLayout>
  );
}

// Helper components

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-surface rounded-lg p-3 text-center">
      <div className="text-xl font-bold text-accent">{value}</div>
      <div className="text-xs text-ink-muted mt-1">{label}</div>
    </div>
  );
}

function CollapsibleSection({
  id,
  title,
  icon,
  expanded,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  icon: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-surface-2 rounded-xl border border-line">
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-3"
      >
        {icon}
        <span className="flex-1 font-semibold text-ink">{title}</span>
        {expanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
      </button>
      {expanded && <div className="px-4 pb-4">{children}</div>}
    </div>
  );
}
