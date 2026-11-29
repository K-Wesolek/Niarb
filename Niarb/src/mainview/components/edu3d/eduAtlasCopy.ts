/**
 * Plain-language notes for the atlases the Edu 3D page can paint on the brain.
 *
 * CLAUDE.md §4.4: every mode gets an explanation in plain language. A student
 * who selects "Ventral Attention" and sees a purple patch has learned nothing
 * unless something tells them what that patch is for.
 *
 * The text is about the *anatomy and the literature*, never about the user's
 * data — this page touches no scan at all.
 */
import { bilingual } from '../../i18n';
import { EDU_ATLASES_PL, NETWORK_NOTES_PL } from './eduAtlasCopy.pl';

export interface AtlasOption {
  id: string;
  label: string;
  /** What kind of parcellation it is. */
  kind: 'networks' | 'regions';
  blurb: string;
}

/**
 * The atlases offered here, and why these ones.
 *
 * Yeo is the networks atlas CLAUDE.md §4.3 names; Harvard-Oxford is the
 * anatomical one. AAL and Destrieux are included because they are what a
 * student will meet in other people's papers. AICHA (192 parcels) and
 * NatBrainLab (white-matter tracts) are left out on purpose: at this scale they
 * paint the cortex in confetti and teach nothing.
 */
const EDU_ATLASES_EN: AtlasOption[] = [
  {
    id: 'yeo_7',
    label: 'Yeo 7 networks',
    kind: 'networks',
    blurb:
      'Seven resting-state networks derived from 1 000 subjects (Yeo et al., 2011). ' +
      'Not anatomy — these are groups of cortex whose activity rises and falls together.',
  },
  {
    id: 'yeo_17',
    label: 'Yeo 17 networks',
    kind: 'networks',
    blurb:
      'The finer split of the same parcellation: the seven networks broken into ' +
      'seventeen sub-networks. Use it once the seven feel too coarse.',
  },
  {
    id: 'harvard_oxford',
    label: 'Harvard-Oxford (48 cortical regions)',
    kind: 'regions',
    blurb:
      'Anatomical cortical regions as used in FSL — gyri and lobes, named the way ' +
      'a neuroanatomy textbook names them.',
  },
  {
    id: 'aal',
    label: 'AAL (116 regions)',
    kind: 'regions',
    blurb:
      'The Automated Anatomical Labeling atlas. Older and coarser than ' +
      'Harvard-Oxford, but you will meet it constantly in published methods sections.',
  },
  {
    id: 'destrieux',
    label: 'Destrieux (148 regions)',
    kind: 'regions',
    blurb:
      'A fine-grained parcellation that separates gyri from the sulci between them ' +
      '— the level of detail FreeSurfer works at.',
  },
];
export const EDU_ATLASES = bilingual(EDU_ATLASES_EN, EDU_ATLASES_PL);

/**
 * What each Yeo network is, in one sentence a first-year can use.
 * Keyed by the exact label name the backend LUT returns.
 */
const NETWORK_NOTES_EN: Record<string, string> = {
  // Yeo 7
  Visual:
    'Occipital cortex around the calcarine sulcus. The most reproducible network ' +
    'in resting-state fMRI — if your pipeline cannot find it, look upstream.',
  Somatomotor:
    'The motor and sensory strips either side of the central sulcus, plus the ' +
    'auditory cortex. Its left-right coupling is the classic demonstration of ' +
    'resting-state connectivity.',
  'Dorsal Attention':
    'Frontal eye fields and intraparietal sulcus — the system you use when you ' +
    'deliberately point attention at something.',
  'Ventral Attention':
    'Also called the salience network: anterior insula and cingulate, the system ' +
    'that notices something unexpected and reorients you.',
  Limbic:
    'Orbitofrontal cortex and temporal pole. The hardest network to image well — ' +
    'both areas sit next to air-filled sinuses that destroy the signal.',
  Frontoparietal:
    'The control network: lateral prefrontal cortex and parietal cortex, ' +
    'recruited whenever a task needs to be held in mind and adjusted.',
  Default:
    'The default mode network — active at rest, quiet during demanding tasks. ' +
    'Its hubs are the posterior cingulate, the medial prefrontal cortex and the ' +
    'angular gyri.',
  // Yeo 17 (prefix matches are handled by networkNote())
  'Visual Central': 'The central-field half of the visual network, around the occipital pole.',
  'Visual Peripheral': 'The peripheral-field half, further forward along the calcarine.',
  'Temporal Parietal': 'The temporoparietal junction — where attention and social cognition overlap.',
};
export const NETWORK_NOTES = bilingual(NETWORK_NOTES_EN, NETWORK_NOTES_PL);

/** The note for a LUT name, falling back to the parent network for Yeo-17. */
export function networkNote(name: string): string | null {
  if (NETWORK_NOTES[name]) return NETWORK_NOTES[name];
  // "Somatomotor A" -> "Somatomotor"; "Default C" -> "Default";
  // "Salience / Ventral Attention A" -> "Ventral Attention"
  for (const key of Object.keys(NETWORK_NOTES)) {
    if (name.includes(key)) return NETWORK_NOTES[key];
  }
  if (name.startsWith('Control')) return NETWORK_NOTES.Frontoparietal;
  return null;
}

export function atlasOption(id: string): AtlasOption | null {
  return EDU_ATLASES.find((a) => a.id === id) ?? null;
}
