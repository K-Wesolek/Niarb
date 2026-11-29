/**
 * The established neuroimaging tools, described honestly.
 *
 * Niarb does not try to replace FSL (CLAUDE.md §1). It tries to make the
 * process legible to someone learning it. That means being straight about where
 * it stops and one of these takes over — a student who needs surface
 * reconstruction, a real normalisation pipeline or group statistics should be
 * pointed at the tool that does it, not left thinking Niarb covers everything.
 *
 * Offline-first: these are strings. The app fetches none of them. A link is
 * opened only when the user clicks it, by the user's own browser, via
 * `POST /open-url` whose host allow-list matches the `url` fields below.
 */
import { bilingual, getLang } from '../../i18n';
import { NIARB_STACK_NOTE_PL, RESOURCE_TOOLS_PL } from './resourcesContent.pl';

export interface ResourceTool {
  id: string;
  name: string;
  tagline: string;
  /** Who makes it and what it fundamentally is. */
  what: string;
  /** The jobs it is genuinely the right choice for. */
  goodAt: string[];
  /** Where Niarb stops and this tool starts — the honest boundary. */
  relationToNiarb: string;
  /** Practical notes a student actually needs before installing it. */
  practical: string;
  url: string;
  urlLabel: string;
}

const RESOURCE_TOOLS_EN: ResourceTool[] = [
  {
    id: 'fsl',
    name: 'FSL',
    tagline: 'FMRIB Software Library — Oxford',
    what:
      'The most widely used general-purpose fMRI/MRI analysis suite. A collection of ' +
      'command-line programs (FEAT, FLIRT, FNIRT, MELODIC, BET, FSLeyes) that between them ' +
      'cover preprocessing, registration, statistics and diffusion imaging.',
    goodAt: [
      'GLM task analysis at subject, run and group level (FEAT)',
      'Linear and non-linear registration to a template (FLIRT / FNIRT)',
      'ICA-based denoising (MELODIC, FIX, ICA-AROMA)',
      'Diffusion MRI and tractography (FDT, TBSS)',
    ],
    relationToNiarb:
      'Niarb borrows FSL\'s conventions — the Harvard-Oxford atlas Niarb bundles is the one ' +
      'that ships with FSL, at the same 25 % default threshold. When you need real group ' +
      'statistics or non-linear normalisation, this is where you go next. Niarb\'s job is to ' +
      'make you understand each step before you write it as an FSL command.',
    practical:
      'Linux and macOS only (Windows needs WSL). Free for academic use; a licence is required ' +
      'for commercial use. Large install (~10 GB).',
    url: 'https://fsl.fmrib.ox.ac.uk/fsl/docs/',
    urlLabel: 'fsl.fmrib.ox.ac.uk',
  },
  {
    id: 'spm',
    name: 'SPM',
    tagline: 'Statistical Parametric Mapping — UCL',
    what:
      'The oldest of the major packages and the one that defined the vocabulary — "statistical ' +
      'parametric map", "random field theory", "canonical HRF" all come from here. Runs inside ' +
      'MATLAB, with a graphical batch editor.',
    goodAt: [
      'Task GLM analysis with a well-documented statistical model',
      'Unified segmentation and normalisation to MNI space',
      'Dynamic causal modelling (DCM) — effective connectivity',
      'A huge ecosystem of toolboxes written against it',
    ],
    relationToNiarb:
      'SPM is a good next step when you need modelling Niarb does not do — DCM, or a properly ' +
      'specified event-related design. Its batch system is also the clearest example of the ' +
      'idea Niarb\'s reproducible notebook implements: the analysis as a saved, re-runnable ' +
      'recipe rather than a sequence of clicks.',
    practical:
      'Needs MATLAB (SPM itself is free; MATLAB is not). Octave support exists but is partial. ' +
      'Cross-platform.',
    url: 'https://www.fil.ion.ucl.ac.uk/spm/',
    urlLabel: 'fil.ion.ucl.ac.uk/spm',
  },
  {
    id: 'fmriprep',
    name: 'fMRIPrep',
    tagline: 'A preprocessing pipeline that makes its own decisions',
    what:
      'Not a toolbox but a finished pipeline: you hand it a BIDS dataset and it returns ' +
      'preprocessed data plus a per-subject HTML quality report. Internally it picks the best ' +
      'tool for each step from FSL, ANTs, FreeSurfer and AFNI.',
    goodAt: [
      'Robust, defensible preprocessing with almost no parameters to choose',
      'Confound regressors computed for you (motion, aCompCor, FD, DVARS, global signal)',
      'Visual QC reports that reviewers now expect to see',
      'Reproducibility — it ships as a container, pinned version by version',
    ],
    relationToNiarb:
      'This is the closest thing to Niarb\'s preprocessing tab, and the difference is the ' +
      'point: fMRIPrep deliberately hides the choices so they cannot be got wrong, whereas ' +
      'Niarb shows you each step and what it did to the data. Learn with Niarb, then run ' +
      'fMRIPrep on the study you publish. The confound names Niarb uses in Denoising ' +
      '(framewise displacement, DVARS, aCompCor) are fMRIPrep\'s names on purpose.',
    practical:
      'Needs Docker or Singularity/Apptainer and a BIDS-formatted dataset. Hours per subject, ' +
      'and a FreeSurfer licence file (free) is required.',
    url: 'https://fmriprep.org/en/stable/',
    urlLabel: 'fmriprep.org',
  },
  {
    id: 'conn',
    name: 'CONN',
    tagline: 'Functional connectivity toolbox',
    what:
      'A MATLAB/SPM toolbox built specifically for functional and effective connectivity: ' +
      'seed-to-voxel, ROI-to-ROI, ICA, and graph-theoretic measures, with denoising built into ' +
      'the workflow rather than bolted on.',
    goodAt: [
      'Seed-to-voxel and ROI-to-ROI connectivity at group level',
      'aCompCor denoising and the quality-control plots that go with it',
      'Second-level models comparing groups or conditions',
      'Publication-ready connectivity figures and connectome rings',
    ],
    relationToNiarb:
      'CONN is the mature version of what Niarb\'s Visualize tab does at one-subject scale: ' +
      'an atlas parcellation, a region × region matrix, a seed map. Niarb runs one scan at a ' +
      'time and says so; the moment you have a group to compare, CONN (or nilearn scripting) ' +
      'is the honest next tool.',
    practical:
      'Free, but needs MATLAB and SPM installed. A standalone compiled version exists.',
    url: 'https://web.conn-toolbox.org/',
    urlLabel: 'web.conn-toolbox.org',
  },
  {
    id: 'mricrogl',
    name: 'MRIcroGL',
    tagline: 'Fast volume viewer and renderer',
    what:
      'A lightweight, standalone viewer by Chris Rorden for looking at NIfTI volumes: ' +
      'orthogonal slices, overlays, 3D volume rendering, and a scripting console. It is also ' +
      'the source of dcm2niix, the DICOM converter almost everyone uses.',
    goodAt: [
      'Opening a volume in seconds, with no project or pipeline around it',
      'Publication-quality 3D renders and slice mosaics',
      'Checking an overlay is actually where you think it is',
      'DICOM → NIfTI conversion (dcm2niix)',
    ],
    relationToNiarb:
      'Niarb\'s 2D viewer is deliberately MRIcroGL-shaped, and it uses NiiVue — the WebGL ' +
      'engine from the same author — underneath. If you like the Visualize tab, MRIcroGL is ' +
      'the desktop tool it is modelled on, and it will open the exact same files Niarb writes.',
    practical:
      'Free, open source, Windows/macOS/Linux, tiny install. No pipeline, no statistics — ' +
      'a viewer, on purpose.',
    url: 'https://www.nitrc.org/projects/mricrogl',
    urlLabel: 'nitrc.org/projects/mricrogl',
  },
  {
    id: 'dcm2niix',
    name: 'dcm2niix',
    tagline: 'DICOM → NIfTI converter',
    what:
      'A small command-line program by Chris Rorden that turns the DICOM files a scanner ' +
      'exports into NIfTI (.nii.gz) plus a JSON sidecar with the acquisition details (TR, ' +
      'slice timing, phase-encoding direction). It is what BIDS converters use underneath.',
    goodAt: [
      'Converting a scanner export into files Niarb (and every other tool) can open',
      'Keeping the acquisition parameters in a readable JSON next to each image',
      'Handling the many vendor variants of DICOM correctly',
    ],
    relationToNiarb:
      'Niarb opens NIfTI only. If your data are DICOM, convert them once with dcm2niix — for ' +
      'example `dcm2niix -z y -o out/ dicom_folder/` — and open the .nii.gz files in Setup.',
    practical:
      'Free and open source, Windows/macOS/Linux; also bundled with MRIcroGL (Import → ' +
      'Convert DICOM to NIfTI) if you prefer a window to a terminal.',
    url: 'https://github.com/rordenlab/dcm2niix',
    urlLabel: 'github.com/rordenlab/dcm2niix',
  },
  {
    id: 'afni',
    name: 'AFNI',
    tagline: 'Analysis of Functional NeuroImages — NIMH',
    what:
      'A very large set of command-line programs plus an interactive viewer, developed at the ' +
      'US National Institute of Mental Health. Its `afni_proc.py` script generates a complete, ' +
      'documented preprocessing and analysis pipeline from a single command.',
    goodAt: [
      'Extremely flexible single-subject time-series modelling (3dDeconvolve)',
      'Pipelines you can read: afni_proc.py writes the script it is about to run',
      'Fast, scriptable volume operations (3dcalc, 3dTproject, 3dmerge)',
      'Rigorous, opinionated documentation and an active message board',
    ],
    relationToNiarb:
      'AFNI is the opposite end of the spectrum from Niarb: maximum control, maximum command ' +
      'line. It is worth meeting early anyway, because `afni_proc.py` writing out its own ' +
      'script is exactly the idea behind Niarb\'s reproducible notebook — the analysis should ' +
      'exist as text you can read, keep and re-run.',
    practical:
      'Linux and macOS (Windows via WSL). Free and open source. Steep learning curve, but the ' +
      'bootcamp materials are excellent.',
    url: 'https://afni.nimh.nih.gov/',
    urlLabel: 'afni.nimh.nih.gov',
  },
];

export const RESOURCE_TOOLS = bilingual(RESOURCE_TOOLS_EN, RESOURCE_TOOLS_PL);

/** What Niarb itself runs on, so the citation trail is not a mystery. */
const NIARB_STACK_NOTE_EN =
  'Niarb\'s own preprocessing, denoising and connectivity are nilearn, nibabel, numpy and ' +
  'scipy — the same libraries the notebook exports as runnable Python. Nothing in Niarb is a ' +
  'black box you cannot re-run yourself.';

export const niarbStackNote = () => (getLang() === 'pl' ? NIARB_STACK_NOTE_PL : NIARB_STACK_NOTE_EN);

export const NIARB_STACK_URL = 'https://nilearn.github.io/stable/index.html';
