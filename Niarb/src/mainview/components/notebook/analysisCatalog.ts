/**
 * The first-level analyses Niarb can actually run (TASKS P3-4).
 *
 * This list is deliberately short and it is the ONLY source of what the UI
 * offers. The backend dispatcher in `backend/api/analysis.py` accepts exactly
 * `correlation` and `graph_measures` and raises `Unknown algorithm` for
 * anything else, so offering more would be offering buttons that cannot work.
 *
 * (The old Analysis wizard listed 17 algorithms -- svm, random_forest, cnn,
 * kmeans, pca, ica, tsne, hierarchical, mvpa_searchlight, rsa, nbs and more.
 * Machine learning was removed from this product; those 15 dead options were
 * removed with it rather than left as buttons that raise on click.)
 */

export interface AnalysisParamSpec {
  key: string;
  label: string;
  type: 'select' | 'number';
  default: string | number;
  options?: Array<{ value: string; label: string; help: string }>;
  min?: number;
  max?: number;
  step?: number;
  help: string;
}

export interface AnalysisSpec {
  id: 'correlation' | 'graph_measures';
  label: string;
  /** Plain-language explanation of what this mode IS (CLAUDE.md §4.4). */
  whatItIs: string;
  /** What you get back. */
  whatYouGet: string;
  /** The honest limits. */
  limitations: string[];
  packageNote: string;
  params: AnalysisParamSpec[];
}

const THRESHOLD: AnalysisParamSpec = {
  key: 'threshold',
  label: 'Edge threshold',
  type: 'number',
  default: 0.3,
  min: 0,
  max: 1,
  step: 0.05,
  help:
    'Connections weaker than this are treated as absent. It changes the picture, ' +
    'not the data — raise it to see only the strongest structure, lower it to keep ' +
    'weak connections that may still be real.',
};

export const ANALYSES: AnalysisSpec[] = [
  {
    id: 'correlation',
    label: 'Connectivity matrix (region × region)',
    whatItIs:
      'Every region of the atlas gets one average time course. Each pair of ' +
      'regions is then compared: if two regions rise and fall together over the ' +
      'run, they are functionally connected. The result is a square matrix — one ' +
      'row and one column per region.',
    whatYouGet:
      'A region × region matrix plus the figure of it, and the region names in ' +
      'the order the matrix uses.',
    limitations: [
      'Correlation is not causation and not anatomy — two regions can correlate ' +
      'because a third drives both, or because the head moved.',
      'Run denoising first. Motion and drift inflate correlations across the ' +
      'whole brain and make everything look connected.',
      'Partial correlation asks a different question than correlation: it removes ' +
      'what every other region explains, so it is sparser by design.',
    ],
    packageNote: 'nilearn NiftiLabelsMasker + ConnectivityMeasure',
    params: [
      {
        key: 'method',
        label: 'Measure',
        type: 'select',
        default: 'correlation',
        help: 'How the relationship between two regions is quantified.',
        options: [
          {
            value: 'correlation',
            label: 'Pearson correlation',
            help: 'Do these two regions go up and down together? The standard choice.',
          },
          {
            value: 'partial_correlation',
            label: 'Partial correlation',
            help:
              'Do they still track each other once every other region is accounted ' +
              'for? Suppresses connections that are only indirect.',
          },
          {
            value: 'covariance',
            label: 'Covariance',
            help:
              'Like correlation but unnormalised, so regions with a larger signal ' +
              'swing weigh more.',
          },
        ],
      },
      THRESHOLD,
    ],
  },
  {
    id: 'graph_measures',
    label: 'Network measures (graph)',
    whatItIs:
      'The connectivity matrix is read as a network: regions are nodes, strong ' +
      'connections are edges. Niarb then measures the shape of that network — how ' +
      'central each region is, how clustered the whole thing is.',
    whatYouGet:
      'Per-region network measures and the summary values for the whole graph.',
    limitations: [
      'Every graph measure depends on the threshold you pick. Report it, and ' +
      'check that your conclusion survives a different one.',
      'A denser graph is not a better one — lowering the threshold adds noise edges.',
    ],
    packageNote: 'nilearn + numpy over the connectivity matrix',
    params: [THRESHOLD],
  },
];

export const ATLAS_HELP =
  'The atlas decides what a "region" means. Harvard-Oxford gives anatomical ' +
  'cortical regions; Yeo gives functional networks; AAL is the classic 116-region ' +
  'anatomical parcellation. A different atlas is a different question, not a ' +
  'better answer.';
