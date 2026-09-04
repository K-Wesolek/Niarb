import { useState, useRef } from 'react';
import {
  FlaskConical,
  ArrowLeft,
  ArrowRight,
  Play,
  Loader2,
  CheckCircle2,
  Users,
  TrendingUp,
  MapPin,
  Settings,
  BarChart3,
  Info,
  Square,
} from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { InfoCard, Tooltip } from '../common/Tooltip';
import { ParamTable } from '../common/ParamTable';
import { useAppStore } from '../../stores/appStore';
import { useProvenanceStore } from '../../stores/provenanceStore';
import { api } from '../../services/api';
import { getCachedFile } from '../../services/fileCache';
import type { AnalysisGoal, MLAlgorithm, AnalysisConfig, AnalysisResult } from '../../types';

// Step definitions for the wizard
type WizardStep = 'goal' | 'data' | 'algorithm' | 'parameters' | 'running' | 'complete';

interface GoalOption {
  id: AnalysisGoal;
  title: string;
  description: string;
  explanation: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  suggestedAlgorithms: MLAlgorithm[];
}

const GOALS: GoalOption[] = [
  {
    id: 'compare_groups',
    title: 'Compare Two Groups',
    description: 'Find differences in brain activity between two groups',
    explanation:
      'This analysis compares brain patterns between two groups of subjects (e.g., patients vs. controls, before vs. after treatment). The tool will identify brain regions where activity differs significantly between the groups.',
    icon: Users,
    suggestedAlgorithms: ['svm', 'random_forest', 'logistic_regression'],
  },
  {
    id: 'predict_outcome',
    title: 'Predict Outcome',
    description: 'Build a model that predicts a variable from brain data',
    explanation:
      'This creates a predictive model that can learn to associate brain patterns with outcomes (e.g., predicting diagnosis, treatment response, or behavioral scores from brain activity).',
    icon: TrendingUp,
    suggestedAlgorithms: ['svm', 'random_forest', 'cnn', 'logistic_regression'],
  },
  {
    id: 'find_regions',
    title: 'Find Active Regions',
    description: 'Discover brain regions related to a condition or task',
    explanation:
      'This explores your data to find which brain regions are most active or most informative. It uses feature importance and dimensionality reduction to highlight key areas.',
    icon: MapPin,
    suggestedAlgorithms: ['pca', 'ica', 'correlation', 'graph_measures'],
  },
];

interface AlgorithmInfo {
  id: MLAlgorithm;
  name: string;
  category: string;
  description: string;
  explanation: string;
  complexity: 'simple' | 'moderate' | 'advanced';
  defaultParams: Record<string, number | string | boolean>;
  parameterDefs: {
    key: string;
    label: string;
    type: 'number' | 'select' | 'boolean';
    default: number | string | boolean;
    options?: { value: string; label: string }[];
    min?: number;
    max?: number;
    step?: number;
    tooltip: string;
  }[];
}

const ALGORITHMS: AlgorithmInfo[] = [
  {
    id: 'svm',
    name: 'Support Vector Machine (SVM)',
    category: 'Classification',
    description: 'Finds the best boundary between groups',
    explanation:
      "Imagine drawing a line (or plane in higher dimensions) that best separates two groups of data points. SVM finds the optimal boundary that maximizes the gap between groups. It's one of the most popular algorithms for brain image classification.",
    complexity: 'moderate',
    defaultParams: { kernel: 'rbf', C: 1.0, cross_validation: 5 },
    parameterDefs: [
      {
        key: 'kernel',
        label: 'Kernel type',
        type: 'select',
        default: 'rbf',
        options: [
          { value: 'rbf', label: 'RBF (Gaussian) - Most common' },
          { value: 'linear', label: 'Linear - Faster, simpler' },
          { value: 'poly', label: 'Polynomial - Complex patterns' },
        ],
        tooltip: 'The mathematical function used to transform data. RBF works well for most brain imaging tasks.',
      },
      {
        key: 'C',
        label: 'Regularization (C)',
        type: 'number',
        default: 1.0,
        min: 0.01,
        max: 100,
        step: 0.1,
        tooltip: 'Controls the trade-off between fitting the training data and keeping the model simple. Higher = fits data more closely but may overfit.',
      },
      {
        key: 'cross_validation',
        label: 'Cross-validation folds',
        type: 'number',
        default: 5,
        min: 2,
        max: 20,
        step: 1,
        tooltip: 'Number of times to split and re-test the data. Higher = more reliable estimate but slower.',
      },
    ],
  },
  {
    id: 'random_forest',
    name: 'Random Forest',
    category: 'Classification',
    description: 'An ensemble of decision trees for robust predictions',
    explanation:
      "Random Forest builds many simple decision trees and combines their votes for a final prediction. Like asking many experts and going with the majority opinion. It's robust, handles high-dimensional brain data well, and provides feature importance scores.",
    complexity: 'moderate',
    defaultParams: { n_estimators: 100, max_depth: 10, cross_validation: 5 },
    parameterDefs: [
      {
        key: 'n_estimators',
        label: 'Number of trees',
        type: 'number',
        default: 100,
        min: 10,
        max: 1000,
        step: 10,
        tooltip: 'More trees = more stable predictions but slower. 100 is usually sufficient.',
      },
      {
        key: 'max_depth',
        label: 'Max tree depth',
        type: 'number',
        default: 10,
        min: 1,
        max: 50,
        step: 1,
        tooltip: 'How many splits each tree can make. Deeper = more complex patterns but risk of overfitting.',
      },
      {
        key: 'cross_validation',
        label: 'Cross-validation folds',
        type: 'number',
        default: 5,
        min: 2,
        max: 20,
        step: 1,
        tooltip: 'Number of times to split and re-test the data.',
      },
    ],
  },
  {
    id: 'logistic_regression',
    name: 'Logistic Regression',
    category: 'Classification',
    description: 'Simple and interpretable classifier',
    explanation:
      'Despite its name, logistic regression is used for classification. It estimates the probability that a brain scan belongs to each group. Simple, fast, and the weights tell you which brain areas contribute most to the prediction.',
    complexity: 'simple',
    defaultParams: { penalty: 'l2', C: 1.0, cross_validation: 5 },
    parameterDefs: [
      {
        key: 'penalty',
        label: 'Regularization',
        type: 'select',
        default: 'l2',
        options: [
          { value: 'l2', label: 'L2 (Ridge) - Standard' },
          { value: 'l1', label: 'L1 (Lasso) - Sparse features' },
        ],
        tooltip: 'L1 selects only the most important brain regions. L2 uses all regions but shrinks less important ones.',
      },
      {
        key: 'C',
        label: 'Regularization (C)',
        type: 'number',
        default: 1.0,
        min: 0.01,
        max: 100,
        step: 0.1,
        tooltip: 'Higher values = less regularization. Lower values = simpler model that uses fewer brain regions.',
      },
      {
        key: 'cross_validation',
        label: 'Cross-validation folds',
        type: 'number',
        default: 5,
        min: 2,
        max: 20,
        step: 1,
        tooltip: 'Number of times to split and re-test the data.',
      },
    ],
  },
  {
    id: 'cnn',
    name: 'Convolutional Neural Network',
    category: 'Deep Learning',
    description: 'Deep learning model that learns spatial patterns',
    explanation:
      'CNNs are deep learning models designed to find patterns in images. They automatically learn which brain features are important, without needing manual feature extraction. Powerful but requires more data and computing power.',
    complexity: 'advanced',
    defaultParams: { epochs: 50, batch_size: 16, learning_rate: 0.001, cross_validation: 5 },
    parameterDefs: [
      {
        key: 'epochs',
        label: 'Training epochs',
        type: 'number',
        default: 50,
        min: 5,
        max: 500,
        step: 5,
        tooltip: 'Number of times the model sees all training data. More epochs = better learning but slower.',
      },
      {
        key: 'batch_size',
        label: 'Batch size',
        type: 'number',
        default: 16,
        min: 2,
        max: 64,
        step: 2,
        tooltip: 'Number of brain scans processed at once. Smaller = more stable but slower.',
      },
      {
        key: 'learning_rate',
        label: 'Learning rate',
        type: 'number',
        default: 0.001,
        min: 0.0001,
        max: 0.1,
        step: 0.0001,
        tooltip: 'How fast the model adjusts. Too high = unstable, too low = too slow.',
      },
    ],
  },
  {
    id: 'kmeans',
    name: 'K-Means Clustering',
    category: 'Clustering',
    description: 'Group similar brain patterns together',
    explanation:
      'K-Means automatically groups brain scans into clusters based on similarity. No labels needed - it discovers natural groupings in the data. Useful for finding subtypes or patterns you did not expect.',
    complexity: 'simple',
    defaultParams: { n_clusters: 3, max_iterations: 300 },
    parameterDefs: [
      {
        key: 'n_clusters',
        label: 'Number of clusters',
        type: 'number',
        default: 3,
        min: 2,
        max: 20,
        step: 1,
        tooltip: 'How many groups to divide the data into. Try different values and see which gives the most meaningful grouping.',
      },
    ],
  },
  {
    id: 'pca',
    name: 'PCA (Principal Component Analysis)',
    category: 'Dimensionality Reduction',
    description: 'Find the main patterns of brain variation',
    explanation:
      'PCA identifies the most important axes of variation in your brain data. It condenses thousands of voxels into a few key components that capture the most important differences between scans.',
    complexity: 'simple',
    defaultParams: { n_components: 10 },
    parameterDefs: [
      {
        key: 'n_components',
        label: 'Number of components',
        type: 'number',
        default: 10,
        min: 2,
        max: 100,
        step: 1,
        tooltip: 'How many principal components to extract. More = captures more variation but harder to interpret.',
      },
    ],
  },
  {
    id: 'ica',
    name: 'ICA (Independent Component Analysis)',
    category: 'Dimensionality Reduction',
    description: 'Separate independent brain networks',
    explanation:
      'ICA finds statistically independent brain networks from your data. Each component represents a separate brain network (e.g., default mode network, visual network). Commonly used in resting-state fMRI analysis.',
    complexity: 'moderate',
    defaultParams: { n_components: 20 },
    parameterDefs: [
      {
        key: 'n_components',
        label: 'Number of components',
        type: 'number',
        default: 20,
        min: 5,
        max: 100,
        step: 1,
        tooltip: 'How many independent networks to extract. 20 is typical for resting-state fMRI.',
      },
    ],
  },
  {
    id: 'correlation',
    name: 'Functional Connectivity',
    category: 'Connectivity',
    description: 'Measure correlations between brain regions',
    explanation:
      'Functional connectivity measures how strongly different brain regions are connected by looking at how their activity patterns correlate over time. This reveals the brain communication network.',
    complexity: 'simple',
    defaultParams: { method: 'correlation', threshold: 0.3 },
    parameterDefs: [
      {
        key: 'method',
        label: 'Connectivity measure',
        type: 'select',
        default: 'correlation',
        options: [
          { value: 'correlation', label: 'Pearson correlation' },
          { value: 'partial_correlation', label: 'Partial correlation' },
          { value: 'covariance', label: 'Covariance' },
        ],
        tooltip: 'Method for measuring connectivity strength between regions.',
      },
      {
        key: 'threshold',
        label: 'Connection threshold',
        type: 'number',
        default: 0.3,
        min: 0,
        max: 1,
        step: 0.05,
        tooltip: 'Minimum correlation strength to consider a connection. Higher = fewer but stronger connections.',
      },
    ],
  },
  {
    id: 'graph_measures',
    name: 'Graph Theory Analysis',
    category: 'Connectivity',
    description: 'Analyze brain network properties',
    explanation:
      'Graph theory treats the brain as a network where regions are nodes and their correlations are connections. This analysis computes properties like how well-connected each region is (degree), how efficiently information can travel (path length), and which regions serve as important hubs.',
    complexity: 'moderate',
    defaultParams: { threshold: 0.3 },
    parameterDefs: [
      {
        key: 'threshold',
        label: 'Connection threshold',
        type: 'number',
        default: 0.3,
        min: 0,
        max: 1,
        step: 0.05,
        tooltip: 'Minimum connection strength to include in the network graph.',
      },
    ],
  },
  {
    id: 'tsne',
    name: 't-SNE Visualization',
    category: 'Dimensionality Reduction',
    description: 'Visualize brain data in 2D for exploration',
    explanation:
      't-SNE creates a 2D map where similar brain scans are placed near each other. Great for visual exploration - you can see if different groups naturally cluster together, suggesting real differences in brain patterns.',
    complexity: 'simple',
    defaultParams: { perplexity: 30 },
    parameterDefs: [
      {
        key: 'perplexity',
        label: 'Perplexity',
        type: 'number',
        default: 30,
        min: 5,
        max: 100,
        step: 5,
        tooltip: 'Controls the balance between local and global structure. Higher values consider more neighbors.',
      },
    ],
  },
  {
    id: 'hierarchical',
    name: 'Hierarchical Clustering',
    category: 'Clustering',
    description: 'Build a tree of brain pattern similarities',
    explanation:
      'Hierarchical clustering builds a tree (dendrogram) showing how brain scans relate to each other. Similar scans are grouped together first, then groups merge into larger groups. You can cut the tree at any level to get different numbers of clusters.',
    complexity: 'simple',
    defaultParams: { n_clusters: 3, linkage: 'ward' },
    parameterDefs: [
      {
        key: 'n_clusters',
        label: 'Number of clusters',
        type: 'number',
        default: 3,
        min: 2,
        max: 20,
        step: 1,
        tooltip: 'Where to cut the tree to get groups.',
      },
      {
        key: 'linkage',
        label: 'Linkage method',
        type: 'select',
        default: 'ward',
        options: [
          { value: 'ward', label: 'Ward (minimizes variance)' },
          { value: 'complete', label: 'Complete (max distance)' },
          { value: 'average', label: 'Average (mean distance)' },
        ],
        tooltip: 'How to measure distance between clusters when merging them.',
      },
    ],
  },
];

const ADVANCED_ALGORITHMS: AlgorithmInfo[] = [
  {
    id: 'mvpa_searchlight',
    name: 'MVPA Searchlight',
    category: 'Advanced',
    description: 'Multi-voxel pattern analysis across the whole brain',
    explanation:
      'Searchlight MVPA slides a small sphere across the brain and tests at each location whether the local pattern of activity can distinguish between conditions. This creates a whole-brain map showing where information about your conditions is encoded. Unlike mass-univariate analysis, it captures distributed patterns.',
    complexity: 'advanced',
    defaultParams: { radius: 4, cross_validation: 5, classifier: 'svm' },
    parameterDefs: [
      {
        key: 'radius',
        label: 'Searchlight radius (mm)',
        type: 'number',
        default: 4,
        min: 2,
        max: 10,
        step: 1,
        tooltip: 'Radius of the searchlight sphere. Larger = more voxels per test but less spatial precision.',
      },
      {
        key: 'cross_validation',
        label: 'CV folds',
        type: 'number',
        default: 5,
        min: 2,
        max: 10,
        step: 1,
        tooltip: 'Number of cross-validation folds.',
      },
    ],
  },
  {
    id: 'rsa',
    name: 'Representational Similarity Analysis',
    category: 'Advanced',
    description: 'Compare brain representations to computational models',
    explanation:
      'RSA compares the structure of brain activity patterns with predictions from different models or behavioral data. Instead of looking at raw activity, it examines how similar/different patterns are between conditions, creating a "representational dissimilarity matrix" (RDM) that can be compared across brain regions, models, and even species.',
    complexity: 'advanced',
    defaultParams: { metric: 'correlation', n_conditions: 8 },
    parameterDefs: [
      {
        key: 'metric',
        label: 'Similarity metric',
        type: 'select',
        default: 'correlation',
        options: [
          { value: 'correlation', label: 'Correlation distance' },
          { value: 'euclidean', label: 'Euclidean distance' },
          { value: 'cosine', label: 'Cosine distance' },
        ],
        tooltip: 'How to measure dissimilarity between activity patterns.',
      },
    ],
  },
  {
    id: 'nbs',
    name: 'Network-Based Statistics',
    category: 'Advanced',
    description: 'Find connected subnetworks that differ between groups',
    explanation:
      'NBS identifies connected subnetworks in the brain that show significant group differences. Unlike testing each connection independently, NBS looks for clusters of connected edges that are all stronger or weaker in one group, controlling for multiple comparisons at the network level. This is the network equivalent of cluster-based thresholding.',
    complexity: 'advanced',
    defaultParams: { threshold: 3.0, n_permutations: 5000, method: 'extent' },
    parameterDefs: [
      {
        key: 'threshold',
        label: 'Primary threshold (t-value)',
        type: 'number',
        default: 3.0,
        min: 1.0,
        max: 6.0,
        step: 0.5,
        tooltip: 'Initial t-test threshold for identifying suprathreshold edges. Higher = more conservative.',
      },
      {
        key: 'n_permutations',
        label: 'Permutations',
        type: 'number',
        default: 5000,
        min: 1000,
        max: 10000,
        step: 1000,
        tooltip: 'Number of permutations for statistical testing. More = more precise p-values but slower.',
      },
    ],
  },
  {
    id: 'permutation_test',
    name: 'Permutation Testing',
    category: 'Advanced',
    description: 'Non-parametric statistical testing with FWE correction',
    explanation:
      'Permutation testing is a non-parametric approach that does not assume any particular data distribution. It shuffles group labels many times and compares real results against this null distribution. This provides Family-Wise Error (FWE) corrected p-values, which are more reliable than parametric tests for neuroimaging data.',
    complexity: 'moderate',
    defaultParams: { n_permutations: 5000, statistic: 'ttest' },
    parameterDefs: [
      {
        key: 'n_permutations',
        label: 'Number of permutations',
        type: 'number',
        default: 5000,
        min: 1000,
        max: 10000,
        step: 1000,
        tooltip: 'More permutations = more precise p-values. 5000 is standard in neuroimaging.',
      },
      {
        key: 'statistic',
        label: 'Test statistic',
        type: 'select',
        default: 'ttest',
        options: [
          { value: 'ttest', label: 't-test (two groups)' },
          { value: 'anova', label: 'F-test (multiple groups)' },
        ],
        tooltip: 'Statistical test to use at each voxel/region.',
      },
    ],
  },
  {
    id: 'bayesian_classification',
    name: 'Bayesian Classification',
    category: 'Advanced',
    description: 'Probabilistic classification with uncertainty estimates',
    explanation:
      'Bayesian classification provides not just predictions but also uncertainty estimates. Unlike standard classifiers that give a single answer, Bayesian methods tell you how confident the model is about each prediction. This is especially useful in clinical settings where knowing the reliability of a diagnosis matters.',
    complexity: 'advanced',
    defaultParams: { n_samples: 1000, prior: 'uninformative' },
    parameterDefs: [
      {
        key: 'n_samples',
        label: 'MCMC samples',
        type: 'number',
        default: 1000,
        min: 100,
        max: 5000,
        step: 100,
        tooltip: 'Number of samples for posterior estimation. More = more accurate but slower.',
      },
    ],
  },
  {
    id: 'roi_analysis',
    name: 'ROI-based Analysis',
    category: 'Advanced',
    description: 'Extract and compare features from specific brain regions',
    explanation:
      'ROI (Region of Interest) analysis focuses on pre-defined brain regions instead of individual voxels. It averages activity within each region, dramatically reducing the number of comparisons and increasing statistical power. Good when you have specific hypotheses about which brain regions are involved.',
    complexity: 'simple',
    defaultParams: { atlas: 'aal', metric: 'mean', statistic: 'ttest' },
    parameterDefs: [
      {
        key: 'atlas',
        label: 'Brain atlas',
        type: 'select',
        default: 'aal',
        options: [
          { value: 'aal', label: 'AAL (116 regions)' },
          { value: 'harvard_oxford', label: 'Harvard-Oxford (96 regions)' },
          { value: 'destrieux', label: 'Destrieux (148 regions)' },
        ],
        tooltip: 'Which brain parcellation to use for defining regions.',
      },
      {
        key: 'metric',
        label: 'Extraction metric',
        type: 'select',
        default: 'mean',
        options: [
          { value: 'mean', label: 'Mean activation' },
          { value: 'median', label: 'Median activation' },
          { value: 'std', label: 'Standard deviation' },
        ],
        tooltip: 'How to summarize voxel values within each region.',
      },
    ],
  },
];

export function AnalysisPage() {
  const {
    dataset,
    addAnalysisResult,
    updateAnalysisResult,
    updateFile,
    setCurrentPage,
    addNotification,
    backendStatus,
    setBackendStatus,
  } = useAppStore();
  const recordAction = useProvenanceStore((s) => s.recordAction);

  const [currentStep, setCurrentStep] = useState<WizardStep>('goal');
  const [selectedGoal, setSelectedGoal] = useState<AnalysisGoal | null>(null);
  const [selectedAlgorithm, setSelectedAlgorithm] = useState<MLAlgorithm | null>(null);
  const [customMode, setCustomMode] = useState(false);
  const [advancedMode, setAdvancedMode] = useState(false);
  const [parameters, setParameters] = useState<Record<string, number | string | boolean>>({});
  const [selectedGroups, setSelectedGroups] = useState<[string, string]>(['', '']);
  const [runningResult, setRunningResult] = useState<AnalysisResult | null>(null);
  const analysisPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const analysisUnsubRef = useRef<(() => void) | null>(null);

  const cancelAnalysis = () => {
    if (analysisPollRef.current) {
      clearInterval(analysisPollRef.current);
      analysisPollRef.current = null;
    }
    if (analysisUnsubRef.current) {
      analysisUnsubRef.current();
      analysisUnsubRef.current = null;
    }
    if (runningResult) {
      updateAnalysisResult(runningResult.id, { status: 'failed', message: 'Cancelled by user' });
    }
    setRunningResult(null);
    setCurrentStep('parameters');
    addNotification('info', 'Analysis cancelled.');
  };

  const files = dataset?.files || [];
  const groups = [...new Set(files.map((f) => f.group).filter(Boolean))] as string[];

  const selectedGoalInfo = GOALS.find((g) => g.id === selectedGoal);
  const selectedAlgorithmInfo = ALGORITHMS.find((a) => a.id === selectedAlgorithm);
  const allAlgorithms = advancedMode ? [...ALGORITHMS, ...ADVANCED_ALGORITHMS] : ALGORITHMS;
  const availableAlgorithms = customMode
    ? allAlgorithms
    : allAlgorithms.filter((a) => selectedGoalInfo?.suggestedAlgorithms.includes(a.id));

  const handleGoalSelect = (goal: AnalysisGoal) => {
    setSelectedGoal(goal);
    const goalInfo = GOALS.find((g) => g.id === goal);
    if (goalInfo) {
      setSelectedAlgorithm(goalInfo.suggestedAlgorithms[0]);
      const algo = ALGORITHMS.find((a) => a.id === goalInfo.suggestedAlgorithms[0]);
      if (algo) setParameters({ ...algo.defaultParams });
    }

    // Validate minimum files for group comparison
    if (goal === 'compare_groups') {
      const ungroupedFiles = files.filter((f) => !f.group);
      if (ungroupedFiles.length > 0) {
        addNotification(
          'warning',
          `${ungroupedFiles.length} file(s) have no group label assigned. Assign groups on the Upload page before running group comparison.`
        );
      }
      const groupCounts: Record<string, number> = {};
      files.forEach((f) => {
        if (f.group) groupCounts[f.group] = (groupCounts[f.group] || 0) + 1;
      });
      const groupNames = Object.keys(groupCounts);
      if (groupNames.length < 2) {
        addNotification(
          'error',
          `Group comparison requires at least 2 groups. Currently you have ${groupNames.length} group(s). Assign group labels to your files on the Upload page.`
        );
        return; // Don't advance
      }
      const minGroupSize = Math.min(...Object.values(groupCounts));
      if (minGroupSize < 2) {
        addNotification(
          'warning',
          `For reliable group comparison, each group should have at least 2 subjects. Smallest group: ${minGroupSize}.`
        );
      }
    }

    // Validate files for any analysis
    if (files.length === 0) {
      addNotification('error', 'No files uploaded. Please upload brain imaging data first.');
      return;
    }

    setCurrentStep('data');
  };

  const handleAlgorithmSelect = (algorithmId: MLAlgorithm) => {
    setSelectedAlgorithm(algorithmId);
    const algo = ALGORITHMS.find((a) => a.id === algorithmId);
    if (algo) setParameters({ ...algo.defaultParams });
  };

  const runAnalysis = async () => {
    if (!selectedGoal || !selectedAlgorithm || !dataset) return;

    // ALWAYS do a fresh health check — cached state may be stale
    try {
      const health = await api.checkHealth();
      setBackendStatus({
        connected: true,
        pythonVersion: health.python_version,
        fslAvailable: health.fsl_available,
        spmAvailable: health.spm_available,
        gpuAvailable: health.gpu_available,
      });
    } catch {
      setBackendStatus({ ...backendStatus, connected: false });
      addNotification(
        'error',
        'Python backend is not running. Start it with: cd backend && python3 server.py'
      );
      return;
    }

    // Frontend validation
    const fileCount = dataset.files.length;
    const needsMultipleFiles = ['svm', 'random_forest', 'logistic_regression', 'cnn', 'kmeans', 'hierarchical'].includes(selectedAlgorithm);
    if (needsMultipleFiles && fileCount < 2) {
      addNotification('error', `${selectedAlgorithm.replace('_', ' ')} requires at least 2 files. Please upload more files from the Upload page.`);
      return;
    }

    if (selectedAlgorithm === 'tsne' && fileCount < 3) {
      addNotification('error', 't-SNE requires at least 3 files. Please upload more files or try PCA instead.');
      return;
    }

    setCurrentStep('running');

    const result: AnalysisResult = {
      id: crypto.randomUUID(),
      config: {
        goal: selectedGoal,
        algorithm: selectedAlgorithm,
        parameters,
        datasetId: dataset.id,
        groups: selectedGoal === 'compare_groups' ? selectedGroups : undefined,
      },
      status: 'running',
      progress: 0,
      message: 'Initializing analysis...',
    };

    setRunningResult(result);
    addAnalysisResult(result);
    recordAction({
      kind: 'analysis_run',
      title: `Analysis: ${result.config.algorithm}`,
      goal: String(result.config.goal),
      algorithm: String(result.config.algorithm),
      params: (result.config.parameters ?? {}) as Record<string, string | number | boolean>,
    });

    try {
      // Step 1: Upload all files to backend
      setRunningResult((prev) => prev ? { ...prev, message: 'Uploading files to backend...' } : prev);
      const serverPaths: string[] = [];
      for (const f of dataset.files) {
        if (f.serverPath) {
          serverPaths.push(f.serverPath);
        } else {
          const cachedFile = getCachedFile(f.id);
          if (!cachedFile) {
            throw new Error(`File "${f.name}" not found in cache. Please go to Upload page and re-add the file.`);
          }
          try {
            const uploadResult = await api.uploadFile(cachedFile);
            serverPaths.push(uploadResult.path);
            updateFile(f.id, { serverPath: uploadResult.path } as any);
          } catch (uploadErr) {
            throw new Error(
              `Failed to upload "${f.name}": ${uploadErr instanceof Error ? uploadErr.message : 'Unknown error'}. ` +
              'Make sure the backend is running and the file is accessible.'
            );
          }
        }
      }

      // Step 2: Submit analysis to backend
      setRunningResult((prev) => prev ? { ...prev, message: 'Starting analysis...' } : prev);
      let task_id: string;
      try {
        const resp = await api.runAnalysis({
          goal: selectedGoal,
          algorithm: selectedAlgorithm,
          parameters,
          dataset_files: serverPaths,
          groups: selectedGoal === 'compare_groups' ? selectedGroups : undefined,
        });
        task_id = resp.task_id;
      } catch (runErr) {
        throw new Error(
          `Failed to start analysis: ${runErr instanceof Error ? runErr.message : 'Unknown error'}`
        );
      }

      // Step 3: Subscribe to progress updates
      const unsubscribe = api.onProgress(task_id, (data) => {
        setRunningResult((prev) =>
          prev ? { ...prev, progress: data.progress, message: data.message } : prev
        );
      });
      analysisUnsubRef.current = unsubscribe;

      // Step 4: Poll for results (tolerates transient network failures)
      let consecutiveErrors = 0;
      const MAX_POLL_ERRORS = 5;
      const pollInterval = setInterval(async () => {
        try {
          const status = await api.getAnalysisStatus(task_id);
          consecutiveErrors = 0; // Reset on success
          setRunningResult((prev) =>
            prev
              ? {
                  ...prev,
                  progress: status.progress,
                  message: status.message,
                  status: status.status as AnalysisResult['status'],
                }
              : prev
          );

          if (status.status === 'completed' || status.status === 'failed') {
            clearInterval(pollInterval);
            analysisPollRef.current = null;
            unsubscribe();
            analysisUnsubRef.current = null;

            if (status.status === 'completed') {
              // Results are embedded in status response (avoids separate fetch that fails in webview)
              const results = (status as any).results || {};
              const merged = {
                ...result,
                status: 'completed' as const,
                progress: 1,
                message: 'Analysis complete',
                ...(results as Partial<AnalysisResult>),
              };
              setRunningResult(merged);
              updateAnalysisResult(result.id, merged);
              setCurrentStep('complete');
              addNotification('success', 'Analysis completed!');
            } else {
              updateAnalysisResult(result.id, { status: 'failed', message: status.message });
              addNotification('error', `Analysis failed: ${status.message || 'Please check parameters and try again.'}`);
              setCurrentStep('parameters');
            }
          }
        } catch (pollErr) {
          consecutiveErrors++;
          console.warn(`Poll error ${consecutiveErrors}/${MAX_POLL_ERRORS}:`, pollErr);
          if (consecutiveErrors >= MAX_POLL_ERRORS) {
            clearInterval(pollInterval);
            analysisPollRef.current = null;
            unsubscribe();
            analysisUnsubRef.current = null;
            const pollMsg = pollErr instanceof Error ? pollErr.message : 'Lost connection during analysis';
            updateAnalysisResult(result.id, { status: 'failed', message: pollMsg });
            addNotification('error', `Analysis polling failed after ${MAX_POLL_ERRORS} attempts: ${pollMsg}`);
            setCurrentStep('parameters');
          }
          // Otherwise: silently retry on next interval
        }
      }, 3000);
      analysisPollRef.current = pollInterval;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Unknown error';
      updateAnalysisResult(result.id, { status: 'failed', message: errMsg });
      addNotification('error', errMsg);
      setCurrentStep('parameters');
    }
  };

  // Wizard step indicators
  const steps: { id: WizardStep; label: string }[] = [
    { id: 'goal', label: 'Goal' },
    { id: 'data', label: 'Data' },
    { id: 'algorithm', label: 'Algorithm' },
    { id: 'parameters', label: 'Parameters' },
    { id: 'running', label: 'Running' },
    { id: 'complete', label: 'Results' },
  ];

  const stepOrder: WizardStep[] = ['goal', 'data', 'algorithm', 'parameters', 'running', 'complete'];
  const currentStepIndex = stepOrder.indexOf(currentStep);

  return (
    <PageLayout
      title="Analysis"
      subtitle="Guided machine learning analysis of your brain data"
      actions={
        <button
          onClick={() => setCurrentPage('visualization')}
          className="flex items-center gap-2 px-4 py-2 text-ink-muted bg-surface-2 border border-line rounded-lg hover:bg-surface-3"
        >
          <ArrowLeft size={16} /> Back to Visualization
        </button>
      }
    >
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Backend status banner */}
        {!backendStatus.connected && (
          <div className="bg-signal-neg-soft border border-signal-neg rounded-xl p-4 flex items-start gap-3">
            <div className="w-2 h-2 rounded-full bg-signal-neg mt-1.5 flex-shrink-0 animate-pulse" />
            <div className="flex-1">
              <p className="text-sm font-medium text-signal-neg">Python backend is not running</p>
              <p className="text-xs text-signal-neg mt-1">
                Analysis requires the backend server. Start it in a terminal:
              </p>
              <code className="block mt-2 px-3 py-1.5 bg-signal-neg-soft text-signal-neg text-xs rounded font-mono">
                cd backend && python3 server.py
              </code>
              <p className="text-xs text-signal-neg mt-2">
                The app will auto-detect the backend when it starts (checks every 10 seconds).
              </p>
            </div>
          </div>
        )}

        {/* Progress Steps */}
        <div className="flex items-center gap-2">
          {steps.map((step, i) => (
            <div key={step.id} className="flex items-center gap-2">
              <div
                className={`flex items-center justify-center w-8 h-8 rounded-full text-sm font-medium ${
                  i < currentStepIndex
                    ? 'bg-signal-pos-soft text-signal-pos'
                    : i === currentStepIndex
                    ? 'bg-accent text-white'
                    : 'bg-surface-3 text-ink-muted'
                }`}
              >
                {i < currentStepIndex ? <CheckCircle2 size={16} /> : i + 1}
              </div>
              <span
                className={`text-sm ${
                  i === currentStepIndex ? 'font-medium text-ink' : 'text-ink-muted'
                }`}
              >
                {step.label}
              </span>
              {i < steps.length - 1 && <div className="w-8 h-px bg-line" />}
            </div>
          ))}
        </div>

        {/* Step 1: Goal Selection */}
        {currentStep === 'goal' && (
          <div className="space-y-4">
            <InfoCard
              title="What do you want to explore?"
              description="Choose the type of analysis that matches your research question. Each option will guide you through the appropriate method."
            />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {GOALS.map((goal) => {
                const Icon = goal.icon;
                return (
                  <button
                    key={goal.id}
                    onClick={() => handleGoalSelect(goal.id)}
                    className="flex flex-col items-center p-6 bg-surface-2 rounded-xl border-2 border-line hover:border-accent hover:shadow-lg transition-all text-center"
                  >
                    <Icon size={40} className="text-accent mb-3" />
                    <h3 className="font-semibold text-ink mb-2">{goal.title}</h3>
                    <p className="text-sm text-ink-muted">{goal.description}</p>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Step 2: Data Configuration */}
        {currentStep === 'data' && (
          <div className="space-y-4">
            <div className="bg-surface-2 rounded-xl border border-line p-6">
              <h3 className="text-lg font-semibold text-ink mb-4">Configure Your Data</h3>

              <p className="text-sm text-ink-muted mb-4">
                <strong>Selected analysis:</strong> {selectedGoalInfo?.title}
              </p>
              <p className="text-sm text-ink-muted mb-6">{selectedGoalInfo?.explanation}</p>

              {selectedGoal === 'compare_groups' && (
                <div className="space-y-4">
                  <h4 className="font-medium text-ink">What groups do you want to compare?</h4>
                  {groups.length >= 2 ? (
                    <div className="flex gap-4">
                      <div className="flex-1">
                        <label className="text-sm text-ink-muted">Group 1:</label>
                        <select
                          value={selectedGroups[0]}
                          onChange={(e) => setSelectedGroups([e.target.value, selectedGroups[1]])}
                          className="w-full mt-1 px-3 py-2 border border-line rounded-lg"
                        >
                          <option value="">Select group...</option>
                          {groups.map((g) => (
                            <option key={g} value={g}>{g}</option>
                          ))}
                        </select>
                      </div>
                      <div className="flex items-center text-ink-muted pt-6">vs</div>
                      <div className="flex-1">
                        <label className="text-sm text-ink-muted">Group 2:</label>
                        <select
                          value={selectedGroups[1]}
                          onChange={(e) => setSelectedGroups([selectedGroups[0], e.target.value])}
                          className="w-full mt-1 px-3 py-2 border border-line rounded-lg"
                        >
                          <option value="">Select group...</option>
                          {groups.map((g) => (
                            <option key={g} value={g}>{g}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ) : (
                    <div className="bg-signal-warn-soft p-4 rounded-lg text-sm text-signal-warn">
                      You need at least 2 groups. Go back to Upload and assign groups to your files.
                    </div>
                  )}
                </div>
              )}

              <div className="mt-4 text-sm text-ink-muted">
                {files.length} file(s) loaded
                {groups.length > 0 && ` across ${groups.length} group(s): ${groups.join(', ')}`}
              </div>
            </div>

            <div className="flex gap-4">
              <button
                onClick={() => setCurrentStep('goal')}
                className="px-4 py-2 text-ink-muted bg-surface-2 border border-line rounded-lg hover:bg-surface-3"
              >
                <ArrowLeft size={16} className="inline mr-2" />
                Back
              </button>
              <button
                onClick={() => setCurrentStep('algorithm')}
                className="flex-1 px-4 py-2 bg-accent text-white rounded-lg hover:bg-accent"
              >
                Next: Choose Algorithm <ArrowRight size={16} className="inline ml-2" />
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Algorithm Selection */}
        {currentStep === 'algorithm' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <InfoCard
                title="Choose an algorithm"
                description={
                  customMode
                    ? 'Showing all available algorithms. Choose any method for your analysis.'
                    : `Showing recommended algorithms for "${selectedGoalInfo?.title}". Click "Custom" for all options.`
                }
              />
            </div>

            <div className="flex justify-end gap-4">
              <button
                onClick={() => setAdvancedMode(!advancedMode)}
                className={`flex items-center gap-1 text-sm ${
                  advancedMode ? 'text-signal-warn' : 'text-ink-muted hover:text-ink'
                }`}
              >
                <FlaskConical size={14} />
                {advancedMode ? 'Hide advanced' : 'Show advanced'}
              </button>
              <button
                onClick={() => setCustomMode(!customMode)}
                className="flex items-center gap-1 text-sm text-accent hover:text-accent"
              >
                <Settings size={14} />
                {customMode ? 'Show recommended' : 'Show all (custom)'}
              </button>
            </div>

            <div className="space-y-3">
              {availableAlgorithms.map((algo) => (
                <button
                  key={algo.id}
                  onClick={() => handleAlgorithmSelect(algo.id)}
                  className={`w-full text-left p-4 bg-surface-2 rounded-xl border-2 transition-all ${
                    selectedAlgorithm === algo.id
                      ? 'border-accent shadow-md'
                      : 'border-line hover:border-line'
                  }`}
                >
                  <div className="flex items-center gap-3 mb-2">
                    <BarChart3 size={20} className="text-accent" />
                    <h4 className="font-semibold text-ink">{algo.name}</h4>
                    <span className="text-xs bg-surface-3 px-2 py-0.5 rounded">{algo.category}</span>
                    <span
                      className={`text-xs px-2 py-0.5 rounded ${
                        algo.complexity === 'simple'
                          ? 'bg-signal-pos-soft text-signal-pos'
                          : algo.complexity === 'moderate'
                          ? 'bg-signal-warn-soft text-signal-warn'
                          : 'bg-signal-neg-soft text-signal-neg'
                      }`}
                    >
                      {algo.complexity}
                    </span>
                  </div>
                  <p className="text-sm text-ink-muted">{algo.description}</p>
                  {selectedAlgorithm === algo.id && (
                    <p className="text-sm text-ink-muted mt-2 bg-accent-soft p-3 rounded-lg">
                      {algo.explanation}
                    </p>
                  )}
                </button>
              ))}
            </div>

            <div className="flex gap-4">
              <button
                onClick={() => setCurrentStep('data')}
                className="px-4 py-2 text-ink-muted bg-surface-2 border border-line rounded-lg hover:bg-surface-3"
              >
                <ArrowLeft size={16} className="inline mr-2" />
                Back
              </button>
              <button
                onClick={() => setCurrentStep('parameters')}
                disabled={!selectedAlgorithm}
                className="flex-1 px-4 py-2 bg-accent text-white rounded-lg hover:bg-accent disabled:opacity-50"
              >
                Next: Configure Parameters <ArrowRight size={16} className="inline ml-2" />
              </button>
            </div>
          </div>
        )}

        {/* Step 4: Parameters */}
        {currentStep === 'parameters' && selectedAlgorithmInfo && (
          <div className="space-y-4">
            <div className="bg-surface-2 rounded-xl border border-line p-6">
              <h3 className="text-lg font-semibold text-ink mb-2">
                {selectedAlgorithmInfo.name} Parameters
              </h3>
              <p className="text-sm text-ink-muted mb-6">{selectedAlgorithmInfo.explanation}</p>

              <div className="space-y-4">
                {selectedAlgorithmInfo.parameterDefs.map((param) => (
                  <div key={param.key} className="flex items-center gap-4">
                    <label className="text-sm text-ink w-48 flex items-center gap-1">
                      {param.label}
                      <Tooltip content={param.tooltip} />
                    </label>
                    {param.type === 'select' && (
                      <select
                        value={String(parameters[param.key] ?? param.default)}
                        onChange={(e) => setParameters({ ...parameters, [param.key]: e.target.value })}
                        className="flex-1 px-3 py-2 text-sm border border-line rounded-lg"
                      >
                        {param.options?.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    )}
                    {param.type === 'number' && (
                      <input
                        type="number"
                        value={Number(parameters[param.key] ?? param.default)}
                        min={param.min}
                        max={param.max}
                        step={param.step}
                        onChange={(e) => setParameters({ ...parameters, [param.key]: Number(e.target.value) })}
                        className="w-32 px-3 py-2 text-sm border border-line rounded-lg"
                      />
                    )}
                    {param.type === 'boolean' && (
                      <input
                        type="checkbox"
                        checked={Boolean(parameters[param.key] ?? param.default)}
                        onChange={(e) => setParameters({ ...parameters, [param.key]: e.target.checked })}
                        className="w-5 h-5 text-accent rounded"
                      />
                    )}
                  </div>
                ))}
              </div>

              {/* ParamTable: show current parameter values */}
              {Object.keys(parameters).length > 0 && (
                <div className="mt-4">
                  <ParamTable title="Parameters" params={parameters} />
                </div>
              )}
            </div>

            {/* Summary */}
            <div className="bg-accent-soft rounded-xl p-4 text-sm">
              <h4 className="font-medium text-accent mb-2">Analysis Summary</h4>
              <ul className="text-accent space-y-1">
                <li>Goal: {selectedGoalInfo?.title}</li>
                <li>Algorithm: {selectedAlgorithmInfo.name}</li>
                <li>Data: {files.length} files</li>
                {selectedGoal === 'compare_groups' && (
                  <li>Groups: {selectedGroups[0]} vs {selectedGroups[1]}</li>
                )}
              </ul>
            </div>

            <div className="flex gap-4">
              <button
                onClick={() => setCurrentStep('algorithm')}
                className="px-4 py-2 text-ink-muted bg-surface-2 border border-line rounded-lg hover:bg-surface-3"
              >
                <ArrowLeft size={16} className="inline mr-2" />
                Back
              </button>
              <button
                onClick={runAnalysis}
                className="flex-1 flex items-center justify-center gap-2 px-6 py-3 bg-accent text-white rounded-lg hover:bg-accent text-lg font-medium"
              >
                <Play size={20} />
                Run Analysis
              </button>
            </div>
          </div>
        )}

        {/* Step 5: Running */}
        {currentStep === 'running' && runningResult && (
          <div className="bg-surface-2 rounded-xl border border-line p-8 text-center">
            <Loader2 size={48} className="mx-auto text-accent animate-spin mb-4" />
            <h3 className="text-lg font-semibold text-ink mb-2">Analysis Running</h3>
            <p className="text-ink-muted mb-6">{runningResult.message}</p>
            <div className="w-full bg-surface-3 rounded-full h-3 mb-2">
              <div
                className="bg-accent h-3 rounded-full transition-all"
                style={{ width: `${runningResult.progress * 100}%` }}
              />
            </div>
            <p className="text-sm text-ink-muted mb-4">
              {Math.round(runningResult.progress * 100)}% complete
            </p>
            <button
              onClick={cancelAnalysis}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-signal-neg text-white rounded-lg hover:bg-signal-neg transition-colors text-sm font-medium"
            >
              <Square size={16} /> Cancel Analysis
            </button>
          </div>
        )}

        {/* Step 6: Complete — Full Results View */}
        {currentStep === 'complete' && runningResult && (
          <div className="space-y-6">
            {/* Summary Banner */}
            <div className="bg-signal-pos-soft rounded-xl p-6">
              <div className="flex items-start gap-4">
                <CheckCircle2 size={32} className="text-signal-pos flex-shrink-0 mt-1" />
                <div>
                  <h3 className="text-lg font-semibold text-signal-pos mb-1">Analysis Complete!</h3>
                  {runningResult.summary && (
                    <p className="text-signal-pos text-sm leading-relaxed">{runningResult.summary}</p>
                  )}
                </div>
              </div>
            </div>

            {/* Metrics Cards */}
            {runningResult.metrics && Object.keys(runningResult.metrics).length > 0 && (
              <div>
                <h4 className="text-sm font-semibold text-ink uppercase tracking-wider mb-3">Performance Metrics</h4>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  {runningResult.metrics.accuracy !== undefined && (
                    <div className="bg-surface-2 rounded-xl border border-line p-4 text-center">
                      <div className="text-2xl font-bold text-accent">{(runningResult.metrics.accuracy * 100).toFixed(1)}%</div>
                      <div className="text-xs text-ink-muted mt-1">Accuracy</div>
                    </div>
                  )}
                  {runningResult.metrics.precision !== undefined && (
                    <div className="bg-surface-2 rounded-xl border border-line p-4 text-center">
                      <div className="text-2xl font-bold text-accent">{runningResult.metrics.precision.toFixed(3)}</div>
                      <div className="text-xs text-ink-muted mt-1">Precision</div>
                    </div>
                  )}
                  {runningResult.metrics.recall !== undefined && (
                    <div className="bg-surface-2 rounded-xl border border-line p-4 text-center">
                      <div className="text-2xl font-bold text-accent">{runningResult.metrics.recall.toFixed(3)}</div>
                      <div className="text-xs text-ink-muted mt-1">Recall</div>
                    </div>
                  )}
                  {runningResult.metrics.f1Score !== undefined && (
                    <div className="bg-surface-2 rounded-xl border border-line p-4 text-center">
                      <div className="text-2xl font-bold text-accent">{runningResult.metrics.f1Score.toFixed(3)}</div>
                      <div className="text-xs text-ink-muted mt-1">F1 Score</div>
                    </div>
                  )}
                  {runningResult.metrics.aucRoc !== undefined && (
                    <div className="bg-surface-2 rounded-xl border border-line p-4 text-center">
                      <div className="text-2xl font-bold text-accent">{runningResult.metrics.aucRoc.toFixed(3)}</div>
                      <div className="text-xs text-ink-muted mt-1">AUC-ROC</div>
                    </div>
                  )}
                  {runningResult.metrics.silhouetteScore !== undefined && (
                    <div className="bg-surface-2 rounded-xl border border-line p-4 text-center">
                      <div className="text-2xl font-bold text-accent">{runningResult.metrics.silhouetteScore.toFixed(3)}</div>
                      <div className="text-xs text-ink-muted mt-1">Silhouette Score</div>
                    </div>
                  )}
                  {runningResult.metrics.explainedVariance !== undefined && (
                    <div className="bg-surface-2 rounded-xl border border-line p-4 text-center">
                      <div className="text-2xl font-bold text-accent">{(runningResult.metrics.explainedVariance * 100).toFixed(1)}%</div>
                      <div className="text-xs text-ink-muted mt-1">Variance Explained</div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Generated Plots */}
            {runningResult.plots && Object.keys(runningResult.plots).length > 0 && (
              <div>
                <h4 className="text-sm font-semibold text-ink uppercase tracking-wider mb-3">Analysis Charts</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {Object.entries(runningResult.plots).map(([key, plotUrl]) => {
                    // Convert relative URL paths to full backend URLs
                    const src = plotUrl.startsWith('data:') ? plotUrl : `http://localhost:8645${plotUrl}`;
                    return (
                      <div key={key} className="bg-surface-2 rounded-xl border border-line overflow-hidden">
                        <div className="px-4 py-2 bg-surface border-b border-line">
                          <h5 className="text-sm font-medium text-ink">
                            {key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                          </h5>
                        </div>
                        <div className="p-3">
                          <img
                            src={src}
                            alt={key.replace(/_/g, ' ')}
                            className="w-full h-auto rounded"
                            style={{ imageRendering: 'auto' }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Feature Importance Table */}
            {runningResult.featureImportance && runningResult.featureImportance.length > 0 && !runningResult.plots?.feature_importance && (
              <div>
                <h4 className="text-sm font-semibold text-ink uppercase tracking-wider mb-3">Feature Importance</h4>
                <div className="bg-surface-2 rounded-xl border border-line overflow-hidden">
                  <div className="max-h-64 overflow-y-auto">
                    {runningResult.featureImportance.slice(0, 15).map((f, i) => (
                      <div key={i} className="flex items-center gap-3 px-4 py-2 border-b border-line last:border-0">
                        <span className="text-xs font-mono text-ink-muted w-6">{i + 1}</span>
                        <span className="text-sm text-ink flex-1">{f.region}</span>
                        <div className="w-32 bg-surface-3 rounded-full h-2">
                          <div
                            className="h-2 rounded-full bg-accent"
                            style={{ width: `${f.importance * 100}%` }}
                          />
                        </div>
                        <span className="text-xs text-ink-muted w-12 text-right">{(f.importance * 100).toFixed(1)}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Significant Regions */}
            {runningResult.significantRegions && runningResult.significantRegions.length > 0 && (
              <div>
                <h4 className="text-sm font-semibold text-ink uppercase tracking-wider mb-3">Significant Brain Regions</h4>
                <div className="bg-surface-2 rounded-xl border border-line overflow-hidden">
                  <div className="max-h-64 overflow-y-auto divide-y divide-line">
                    {runningResult.significantRegions.map((r, i) => (
                      <div key={i} className="px-4 py-3">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-ink">{r.regionName}</span>
                          <span className="text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full">
                            Effect: {r.effectSize.toFixed(3)}
                          </span>
                        </div>
                        {r.description && (
                          <p className="text-xs text-ink-muted mt-1">{r.description}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Cluster Labels */}
            {runningResult.clusterLabels && runningResult.clusterLabels.length > 0 && (
              <div>
                <h4 className="text-sm font-semibold text-ink uppercase tracking-wider mb-3">Cluster Assignments</h4>
                <div className="bg-surface-2 rounded-xl border border-line p-4">
                  <div className="flex flex-wrap gap-2">
                    {runningResult.clusterLabels.map((label, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium"
                        style={{
                          backgroundColor: `hsl(${(label * 137) % 360}, 70%, 93%)`,
                          color: `hsl(${(label * 137) % 360}, 70%, 30%)`,
                        }}
                      >
                        File {i + 1}: Cluster {label}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex gap-4 pt-2">
              <button
                onClick={() => {
                  setCurrentStep('goal');
                  setRunningResult(null);
                }}
                className="flex-1 px-4 py-3 text-ink bg-surface-2 border border-line rounded-lg hover:bg-surface-3"
              >
                Run Another Analysis
              </button>
              <button
                onClick={() => setCurrentPage('dashboard')}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-accent text-white rounded-lg hover:bg-accent"
              >
                View Dashboard <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>
    </PageLayout>
  );
}
