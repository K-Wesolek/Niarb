import type { AppPage } from '../../types';
import { bilingual } from '../../i18n';
import { PAGE_LABEL_PL, TOUR_PL } from './tourSteps.pl';

/**
 * The guided tour (optional improvements A-2): every page of the sidebar, and
 * the main parts of each page. `anchor` is a CSS selector of the element the
 * step points at; an `optional` step is skipped when its element is not on
 * screen (e.g. the pipeline map before a project is open).
 */
export interface TourStep {
  page?: AppPage;
  anchor?: string;
  optional?: boolean;
  /** Shown (pointing at the page's sidebar item) when the element is not on screen yet. */
  missing?: string;
  title: string;
  body: string;
  points?: string[];
}

const PAGE_LABEL_EN: Partial<Record<AppPage, string>> = {
  upload: 'Setup',
  preprocessing: 'Preprocessing',
  denoising: 'Denoising',
  visualization: 'Visualize',
  notebook: 'Notebook',
  export: 'Export',
  edu3d: 'Edu 3D Brain',
  resources: 'Resources',
};

export const PAGE_LABEL = bilingual(PAGE_LABEL_EN, PAGE_LABEL_PL);

const TOUR_EN: TourStep[] = [
  {
    title: 'Welcome to Niarb',
    body: 'This tour walks through every page in the sidebar and what each part of it is for. It takes about two minutes.',
    points: [
      'Next / Back — or the → and ← keys — move through the tour; Esc closes it.',
      'You can restart it any time with the “Tour” button at the bottom of the sidebar.',
    ],
  },
  {
    anchor: '[data-tour="nav"]',
    title: 'The sidebar is the workflow',
    body: 'The upper group is the analysis, top to bottom: Setup → Preprocessing → Denoising → Visualize → Notebook → Export. The “Learn” group below touches no data.',
    points: [
      'Preprocessing and Denoising show how many steps are done (e.g. “4/9”) and turn amber or red when a quality check asks you to look.',
      'A running step shows its progress here, whichever page you are on.',
    ],
  },

  // ── Setup ──────────────────────────────────────────────────────────────
  {
    page: 'upload',
    anchor: '[data-tour="nav-upload"]',
    title: 'Setup — start here',
    body: 'A project is one folder on your disk. Setup opens your scans, says which one is the anatomical (T1) and which the functional run, and creates that folder.',
  },
  {
    page: 'upload',
    anchor: 'section[aria-labelledby="proj-h"]',
    optional: true,
    title: 'The open project',
    body: 'The project you are working on. Everything Niarb writes goes into its folder: input/ (copies of your scans), output/ (every step’s result) and report/ (notebook and report).',
  },
  {
    page: 'upload',
    anchor: 'section[aria-labelledby="scans-h"]',
    title: 'Scans',
    body: 'Open NIfTI files (.nii, .nii.gz). Niarb reads the header and tells you whether each one is a 3D anatomical scan or a 4D functional run.',
    points: [
      '“Open scans…” opens files where they are — nothing is copied or changed.',
      '“Try the sample” loads one participant of OpenNeuro ds000003 (T1 + resting-state run).',
      'The eye opens a scan in the viewer; the folder icon shows it in your file manager.',
    ],
  },
  {
    page: 'upload',
    anchor: 'section[aria-labelledby="new-h"]',
    optional: true,
    title: 'New project',
    body: 'Pick which scan plays which role and where the project folder goes, then start. Either role can be “None” — a T1 alone or a functional run alone also works.',
  },
  {
    page: 'upload',
    anchor: 'section[aria-labelledby="recent-h"]',
    optional: true,
    title: 'Recent projects',
    body: 'Reopen an earlier project: its steps, quality checks, files and notebook come back exactly as you left them.',
  },

  // ── Preprocessing ──────────────────────────────────────────────────────
  {
    page: 'preprocessing',
    anchor: '[data-tour="nav-preprocessing"]',
    title: 'Preprocessing',
    body: 'Prepares the scans for analysis, one checked step at a time. Two lanes run side by side:',
    points: [
      'Structural (T1): S0 check · S1 bias-field correction · S2 brain extraction · S3 tissue segmentation · S4 normalisation to MNI.',
      'Functional (BOLD): F0 check · F1 motion correction · F2 alignment to the T1 · F3 normalisation to MNI · F4 smoothing.',
      'Each step writes a new file with a suffix; your originals are never touched.',
    ],
  },
  {
    page: 'preprocessing',
    anchor: '[data-tour="wizard-map"]',
    missing: 'You will see this once a project is open — start one in Setup.',
    title: 'Pipeline map',
    body: 'Every step and its state: done, needs review, failed, out of date, or waiting for an earlier step. Click a step to open it.',
  },
  {
    page: 'preprocessing',
    anchor: '[data-tour="wizard-step"]',
    missing: 'You will see this once a project is open — start one in Setup.',
    title: 'The step panel',
    body: 'For the selected step: what it should do, its settings, the input next to the output, and a quality check with a verdict.',
    points: [
      '“Open output in viewer” and “Compare in viewer” send the files to Visualize.',
      'Changing a setting marks the step for a re-run; later steps are flagged out of date.',
    ],
  },
  {
    page: 'preprocessing',
    anchor: '[data-tour="wizard-proceed"]',
    missing: 'You will see this once a project is open — start one in Setup.',
    title: 'The bar at the bottom',
    body: 'Always says what the next click does — Run, Re-run, Review the quality check, Skip, or go on to the next step.',
  },
  {
    page: 'preprocessing',
    anchor: '[data-tour="wizard-classic"]',
    optional: true,
    title: 'Classic mode',
    body: 'Without guidance: run any step on any file, in any order. Useful once you know what you are doing.',
  },

  // ── Denoising ──────────────────────────────────────────────────────────
  {
    page: 'denoising',
    anchor: '[data-tour="nav-denoising"]',
    title: 'Denoising',
    body: 'Cleans the preprocessed functional run, with the same step-by-step layout. The options add up — each step starts from the same input and includes the earlier ones:',
    points: [
      'D1 confound regression — removes motion and white-matter/CSF signals (_cr).',
      'D2 band-pass filter — keeps the slow fluctuations of resting-state activity (_cr_bp).',
      'D3 scrubbing — leaves out frames with too much head motion (_cr_bp_sc).',
      'The degrees-of-freedom summary shows how much data is left after cleaning.',
    ],
  },

  // ── Visualize ──────────────────────────────────────────────────────────
  {
    page: 'visualization',
    anchor: '[data-tour="nav-visualization"]',
    title: 'Visualize',
    body: 'The viewer: any scan — raw, intermediate or final — as slices, in 3D, with atlases, overlays and connectivity.',
  },
  {
    page: 'visualization',
    anchor: '[data-tour="viz-layout"]',
    missing: 'Appears once a scan is open in the viewer — e.g. with the eye button in Setup.',
    title: 'Layout',
    body: 'One panel, or two side by side to compare two files (before vs after, two participants). The link button makes panel B follow panel A’s crosshair.',
  },
  {
    page: 'visualization',
    anchor: '[data-tour="viz-view"]',
    missing: 'Appears once a scan is open in the viewer — e.g. with the eye button in Setup.',
    title: 'View',
    body: '2D shows three orthogonal slices; 2D + 3D adds a 3D render of the same layers.',
  },
  {
    page: 'visualization',
    anchor: '[data-tour="viz-tools"]',
    missing: 'Appears once a scan is open in the viewer — e.g. with the eye button in Setup.',
    title: 'Tools',
    body: 'Connectivity opens seed-based and voxel-to-voxel correlation maps for a 4D run. The gear shows or hides the side panel; the last button is fullscreen.',
  },
  {
    page: 'visualization',
    anchor: '[data-tour="viz-side"]',
    missing: 'Appears once a scan is open in the viewer — e.g. with the eye button in Setup.',
    title: 'The side panel',
    body: 'Everything about what is drawn, from top to bottom:',
    points: [
      'Location — the crosshair in millimetres and in voxels; type either to jump there.',
      'Layers — overlays on the scan (step outputs, maps, the MNI template) with colour and opacity.',
      'Atlas — Harvard-Oxford (probability threshold), Yeo networks and others; shows the region under the crosshair.',
      'ROI — a region from an atlas parcel, a typed voxel or a circle around the crosshair.',
      'Atlas connectivity — a region-by-region correlation matrix.',
    ],
  },

  // ── Notebook ───────────────────────────────────────────────────────────
  {
    page: 'notebook',
    anchor: '[data-tour="nav-notebook"]',
    title: 'Notebook',
    body: 'A record of everything you did that touched data — each step with its settings, the code that reproduces it and which tool made each plot.',
    points: [
      'Filters at the top: setup, preprocessing, denoising, quality checks or analyses only.',
      'It is also kept up to date in the project’s report/ folder.',
    ],
  },
  {
    page: 'notebook',
    anchor: '[data-tour="nb-download"]',
    missing: 'Appears once the notebook has its first entry.',
    title: 'Download',
    body: 'Save the notebook as a Jupyter notebook (.ipynb), a Python script, a shell script or a Markdown log — runnable without Niarb.',
  },

  // ── Export ─────────────────────────────────────────────────────────────
  {
    page: 'export',
    anchor: '[data-tour="nav-export"]',
    title: 'Export',
    body: 'At the end: write the results report and collect the files.',
    points: [
      'Results report — one HTML page with a methods paragraph, every step’s quality check and the figures.',
      'Maps and files — the outputs and analysis maps, shown in their folder.',
    ],
  },

  // ── Learn ──────────────────────────────────────────────────────────────
  {
    page: 'edu3d',
    anchor: '[data-tour="nav-edu3d"]',
    title: 'Edu 3D Brain',
    body: 'An educational 3D cortex: click regions, show the large-scale networks and their typical connections. It uses no data and records nothing.',
  },
  {
    page: 'edu3d',
    anchor: '[data-tour="edu-controls"]',
    optional: true,
    title: 'What to show',
    body: 'Choose regions or networks, how transparent the cortex is and whether connections are drawn. The panel on the right explains what you clicked.',
  },
  {
    page: 'resources',
    anchor: '[data-tour="nav-resources"]',
    title: 'Resources',
    body: 'The established tools (FSL, SPM, fMRIPrep, CONN, AFNI, MRIcroGL, dcm2niix) — what each is for and where Niarb hands over to it. Links that need the internet are marked.',
  },

  // ── The end ────────────────────────────────────────────────────────────
  {
    anchor: '[data-tour="sidebar-footer"]',
    title: 'Status and settings',
    body: 'The analysis engine’s status (it runs on this computer), the tour, the interface language (PL/EN), light/dark theme, and collapsing the sidebar.',
  },
  {
    page: 'upload',
    anchor: 'section[aria-labelledby="scans-h"]',
    title: 'Ready',
    body: 'A good first run: “Try the sample”, start the project, then follow the bar at the bottom of Preprocessing and Denoising. Hover any underlined term for a short definition.',
  },
];
export const TOUR = bilingual(TOUR_EN, TOUR_PL);
