import type {
  ProvenanceEvent,
  ProvenanceKind,
  DatasetLoadedEvent,
  GroupsAssignedEvent,
  PreprocessingRunEvent,
  AnalysisRunEvent,
  ExportEvent,
} from '../../types/provenance';

interface Recipe<E extends ProvenanceEvent> {
  imports: string[];
  markdown: (e: E) => string;
  python: (e: E) => string;
}

const pyVal = (v: string | number | boolean): string =>
  typeof v === 'string'
    ? `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
    : typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v);

const kwargs = (params: Record<string, string | number | boolean>): string =>
  Object.entries(params).map(([k, v]) => `${k}=${pyVal(v)}`).join(', ');

const metricsComment = (m?: Record<string, number>): string =>
  m && Object.keys(m).length
    ? `  # ${Object.entries(m).map(([k, v]) => `${k}=${v}`).join(', ')}`
    : '';

const recipes: { [K in ProvenanceKind]: Recipe<Extract<ProvenanceEvent, { kind: K }>> } = {
  dataset_loaded: {
    imports: ['import nibabel as nib', 'from pathlib import Path'],
    markdown: (e: DatasetLoadedEvent) =>
      `**Dataset loaded** — ${e.fileCount} volume(s), format(s): ${e.formats.join(', ') || 'n/a'}.`,
    python: (e: DatasetLoadedEvent) =>
      `# Loaded ${e.fileCount} ${e.formats.join('/') || 'NIfTI'} volume(s)\n` +
      `paths = sorted(Path('data').glob('*.nii*'))\n` +
      `imgs = [nib.load(str(p)) for p in paths]`,
  },
  groups_assigned: {
    imports: ['import pandas as pd'],
    markdown: (e: GroupsAssignedEvent) =>
      `**Groups assigned** — ${e.groups.map((g) => `${g.name} (n=${g.count})`).join(', ')}.`,
    python: (e: GroupsAssignedEvent) =>
      `groups = ${JSON.stringify(
        e.groups.reduce<Record<string, number>>((a, g) => ((a[g.name] = g.count), a), {}),
      ).replace(/"/g, "'")}\n` +
      `labels = pd.Series([g for g, n in groups.items() for _ in range(n)], name='group')`,
  },
  preprocessing_run: {
    imports: ['from nilearn import image'],
    markdown: (e: PreprocessingRunEvent) =>
      `**Preprocessing — ${e.title}** (\`${e.step}\`)` +
      (Object.keys(e.params).length
        ? ` with ${Object.entries(e.params).map(([k, v]) => `${k}=${v}`).join(', ')}`
        : '') +
      (e.metrics ? `. Metrics: ${Object.entries(e.metrics).map(([k, v]) => `${k}=${v}`).join(', ')}.` : '.'),
    python: (e: PreprocessingRunEvent) => {
      const fn =
        e.step === 'spatial_smoothing'
          ? `img = image.smooth_img(img, ${kwargs(e.params) || 'fwhm=6'})`
          : e.step === 'temporal_filtering'
          ? `img = image.clean_img(img, ${kwargs(e.params) || 'detrend=True'})`
          : `img = image.clean_img(img)  # step: ${e.step} (${kwargs(e.params) || 'defaults'})`;
      return `# ${e.title}\n${fn}${metricsComment(e.metrics)}`;
    },
  },
  analysis_run: {
    imports: ['import numpy as np', 'from sklearn.model_selection import cross_val_score'],
    markdown: (e: AnalysisRunEvent) =>
      `**Analysis — ${e.title}** — goal \`${e.goal}\`, algorithm \`${e.algorithm}\`` +
      (Object.keys(e.params).length
        ? ` (${Object.entries(e.params).map(([k, v]) => `${k}=${v}`).join(', ')})`
        : '') +
      (e.metrics ? `. Results: ${Object.entries(e.metrics).map(([k, v]) => `${k}=${v}`).join(', ')}.` : '.'),
    python: (e: AnalysisRunEvent) => {
      const head = `# ${e.title} — ${e.goal} / ${e.algorithm}`;
      const tail = metricsComment(e.metrics);
      const kw = kwargs(e.params);
      switch (e.algorithm) {
        case 'svm':
          return `${head}\nfrom sklearn.svm import SVC\nclf = SVC(${kw})\nscores = cross_val_score(clf, X, y, cv=5)\nprint('CV score: %.3f' % scores.mean())${tail}`;
        case 'random_forest':
          return `${head}\nfrom sklearn.ensemble import RandomForestClassifier\nclf = RandomForestClassifier(${kw})\nscores = cross_val_score(clf, X, y, cv=5)\nprint('CV score: %.3f' % scores.mean())${tail}`;
        case 'logistic_regression':
          return `${head}\nfrom sklearn.linear_model import LogisticRegression\nclf = LogisticRegression(${kw})\nscores = cross_val_score(clf, X, y, cv=5)\nprint('CV score: %.3f' % scores.mean())${tail}`;
        case 'kmeans':
          return `${head}\nfrom sklearn.cluster import KMeans\nclf = KMeans(${kw})\nlabels = clf.fit_predict(X)\nprint('inertia: %.3f' % clf.inertia_)${tail}`;
        case 'pca':
          return `${head}\nfrom sklearn.decomposition import PCA\npca = PCA(${kw})\ncomponents = pca.fit_transform(X)\nprint('explained variance ratio:', pca.explained_variance_ratio_)${tail}`;
        default:
          return `${head}\n# estimator for '${e.algorithm}' depends on your analysis library\nmodel = make_estimator(${kw})  # algorithm: ${e.algorithm}\n# fit / evaluate according to your analysis design${tail}`;
      }
    },
  },
  export: {
    imports: [],
    markdown: (e: ExportEvent) =>
      `**Export** — format \`${e.format}\`, options: ${
        Object.entries(e.options).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'
      }.`,
    python: (e: ExportEvent) =>
      `# Exported results as ${e.format.toUpperCase()} ` +
      `(${Object.entries(e.options).filter(([, v]) => v).map(([k]) => k).join(', ') || 'defaults'})`,
  },
};

export function markdownFor(e: ProvenanceEvent): string {
  return (recipes[e.kind] as Recipe<ProvenanceEvent>).markdown(e);
}
export function pythonFor(e: ProvenanceEvent): string {
  return (recipes[e.kind] as Recipe<ProvenanceEvent>).python(e);
}
export function importsFor(events: ProvenanceEvent[]): string[] {
  const set = new Set<string>();
  for (const e of events) for (const imp of recipes[e.kind].imports) set.add(imp);
  return [...set].sort();
}
