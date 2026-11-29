/**
 * The canonical wiring diagram drawn over the Edu 3D brain.
 *
 * THIS IS NOT MEASURED DATA. Every hub coordinate and every edge below is
 * textbook anatomy taken from the resting-state literature — the same drawing
 * you would find in a lecture slide. It is here because a student learning what
 * "the default mode network" means needs to *see* the network before they can
 * recognise it in their own correlation map, and because CLAUDE.md asks for an
 * educational atlas of regions and networks.
 *
 * What it is not: it is not this user's connectivity, it is not this user's
 * scan, and `strength` is a drawing weight (how thick and how bright the tube
 * is), not a correlation coefficient. `CONNECTOME_PROVENANCE` says exactly
 * that and the UI prints it next to the render — an illustrative diagram
 * presented as a result would be the "faked success" CLAUDE.md forbids.
 *
 * The measured half of the same picture lives elsewhere: the parcel centroids
 * that `GET /surface/labels` returns are real centres of mass computed from the
 * atlas volume, and the Visualize tab's region × region matrix
 * (`POST /analysis/atlas-connectivity`) is real connectivity from real data.
 */
import { bilingual, getLang } from '../../i18n';
import { CONNECTOME_PROVENANCE_PL, NETWORK_TEXT_PL } from './eduConnectome.pl';

export interface EduHub {
  id: string;
  name: string;
  abbreviation: string;
  /** MNI152 millimetres. */
  coordinates: [number, number, number];
  hemisphere: 'left' | 'right';
  role: string;
}

export interface EduEdge {
  from: string;
  to: string;
  /** Drawing weight 0-1 — thickness and brightness, NOT a correlation. */
  strength: number;
  note: string;
}

export interface EduNetwork {
  id: string;
  name: string;
  color: string;
  /** Plain-language: what this network is and when it is busy. */
  summary: string;
  /** The one thing a student most often gets wrong about it. */
  caveat: string;
  hubs: EduHub[];
  edges: EduEdge[];
}

const CONNECTOME_PROVENANCE_EN =
  'Typical connections from the resting-state literature — ' +
  'not measured from any scan. Line thickness is a drawing weight, not a correlation. ' +
  'For real connectivity from your own data, use the Visualize tab.';

/** The provenance line in the current language. */
export const connectomeProvenance = () =>
  getLang() === 'pl' ? CONNECTOME_PROVENANCE_PL : CONNECTOME_PROVENANCE_EN;

const DMN: EduNetwork = {
  id: 'dmn',
  name: 'Default Mode Network',
  color: '#cd3e4e',
  summary:
    'Busiest when nothing is being asked of you — mind-wandering, remembering, ' +
    'imagining the future, thinking about yourself or other people. It is the ' +
    'network that goes quiet the moment an external task starts.',
  caveat:
    'It is defined by what it does at rest, not by anatomy: the "network" is a ' +
    'set of regions whose time courses correlate, spread across three lobes.',
  hubs: [
    { id: 'pcc', name: 'Posterior Cingulate Cortex', abbreviation: 'PCC', coordinates: [-5, -42, 25], hemisphere: 'left', role: 'The DMN\'s busiest hub; almost every DMN map peaks here.' },
    { id: 'mpfc', name: 'Medial Prefrontal Cortex', abbreviation: 'mPFC', coordinates: [-2, 52, 8], hemisphere: 'left', role: 'Self-referential thought and social reasoning.' },
    { id: 'pcun', name: 'Precuneus', abbreviation: 'PCUN', coordinates: [-6, -56, 44], hemisphere: 'left', role: 'Self-awareness and mental imagery; sits just above PCC.' },
    { id: 'ipl_l', name: 'Inferior Parietal Lobule (L)', abbreviation: 'IPL-L', coordinates: [-43, -46, 47], hemisphere: 'left', role: 'Lateral DMN node, next to the angular gyrus.' },
    { id: 'ipl_r', name: 'Inferior Parietal Lobule (R)', abbreviation: 'IPL-R', coordinates: [43, -46, 47], hemisphere: 'right', role: 'The right-hemisphere twin of IPL-L.' },
    { id: 'hip_l', name: 'Hippocampus (L)', abbreviation: 'HIP-L', coordinates: [-25, -21, -10], hemisphere: 'left', role: 'Memory subsystem of the DMN.' },
    { id: 'mtg_l', name: 'Middle Temporal Gyrus (L)', abbreviation: 'MTG-L', coordinates: [-55, -33, -2], hemisphere: 'left', role: 'Semantic memory; joins the DMN from the temporal lobe.' },
  ],
  edges: [
    { from: 'pcc', to: 'mpfc', strength: 0.92, note: 'The DMN backbone — the single strongest resting-state link in most datasets.' },
    { from: 'pcc', to: 'pcun', strength: 0.90, note: 'Adjacent midline hubs; often treated as one region.' },
    { from: 'pcun', to: 'mpfc', strength: 0.88, note: 'The second half of the midline core.' },
    { from: 'pcc', to: 'ipl_l', strength: 0.82, note: 'Midline core to the lateral parietal node.' },
    { from: 'pcc', to: 'ipl_r', strength: 0.80, note: 'The same link on the right.' },
    { from: 'pcc', to: 'hip_l', strength: 0.76, note: 'The memory subsystem hanging off the core.' },
    { from: 'mpfc', to: 'hip_l', strength: 0.65, note: 'Prefrontal-hippocampal route for autobiographical memory.' },
    { from: 'ipl_l', to: 'mtg_l', strength: 0.58, note: 'Lateral temporal extension.' },
  ],
};

const MOTOR: EduNetwork = {
  id: 'motor',
  name: 'Somatomotor Network',
  color: '#4682b4',
  summary:
    'The strip that plans and executes movement, plus the sensory strip right ' +
    'behind it. Its left and right halves are so tightly coupled that the ' +
    'bilateral link is the textbook demonstration of resting-state connectivity.',
  caveat:
    'Head motion produces a spurious version of this pattern — a "motor network" ' +
    'in an unscrubbed scan is often just the head moving.',
  hubs: [
    { id: 'precg_l', name: 'Precentral Gyrus (L)', abbreviation: 'M1-L', coordinates: [-38, -6, 50], hemisphere: 'left', role: 'Primary motor cortex for the right side of the body.' },
    { id: 'precg_r', name: 'Precentral Gyrus (R)', abbreviation: 'M1-R', coordinates: [38, -6, 50], hemisphere: 'right', role: 'Primary motor cortex for the left side of the body.' },
    { id: 'sma', name: 'Supplementary Motor Area', abbreviation: 'SMA', coordinates: [-5, 5, 61], hemisphere: 'left', role: 'Movement planning and sequencing.' },
    { id: 'tha_l', name: 'Thalamus (L)', abbreviation: 'THA-L', coordinates: [-11, -18, 7], hemisphere: 'left', role: 'Relay between cortex, basal ganglia and cerebellum.' },
    { id: 'tha_r', name: 'Thalamus (R)', abbreviation: 'THA-R', coordinates: [11, -18, 7], hemisphere: 'right', role: 'The right-hemisphere relay.' },
    { id: 'cbl_l', name: 'Cerebellum (L)', abbreviation: 'CBL-L', coordinates: [-25, -65, -34], hemisphere: 'left', role: 'Timing and coordination; crosses to the opposite cortex.' },
    { id: 'cbl_r', name: 'Cerebellum (R)', abbreviation: 'CBL-R', coordinates: [25, -65, -34], hemisphere: 'right', role: 'The right cerebellar hemisphere.' },
  ],
  edges: [
    { from: 'precg_l', to: 'precg_r', strength: 0.90, note: 'Homotopic link across the corpus callosum — the classic demonstration.' },
    { from: 'precg_l', to: 'sma', strength: 0.72, note: 'Planning feeds execution.' },
    { from: 'precg_r', to: 'sma', strength: 0.70, note: 'The same, from the right hemisphere.' },
    { from: 'precg_l', to: 'tha_l', strength: 0.55, note: 'Cortico-thalamic loop.' },
    { from: 'precg_r', to: 'tha_r', strength: 0.55, note: 'The right-hemisphere loop.' },
    { from: 'sma', to: 'cbl_l', strength: 0.50, note: 'Cortico-cerebellar route; note it crosses the midline.' },
    { from: 'cbl_l', to: 'cbl_r', strength: 0.82, note: 'The cerebellar hemispheres are strongly coupled.' },
  ],
};

const LANGUAGE: EduNetwork = {
  id: 'language',
  name: 'Language Network',
  color: '#e69422',
  summary:
    "Broca's area (producing speech) and Wernicke's area (understanding it), " +
    'joined by the arcuate fasciculus. Strongly left-lateralised in most people.',
  caveat:
    'Left lateralisation is a population tendency, not a law — a minority of ' +
    'people, more often left-handers, are right-lateralised or bilateral.',
  hubs: [
    { id: 'ifg_l', name: "Inferior Frontal Gyrus (Broca's area)", abbreviation: 'IFG-L', coordinates: [-48, 12, 19], hemisphere: 'left', role: 'Speech production and syntax.' },
    { id: 'stg_l', name: "Superior Temporal Gyrus (Wernicke's area)", abbreviation: 'STG-L', coordinates: [-53, -21, 7], hemisphere: 'left', role: 'Comprehension of spoken language.' },
    { id: 'mtg_l', name: 'Middle Temporal Gyrus (L)', abbreviation: 'MTG-L', coordinates: [-55, -33, -2], hemisphere: 'left', role: 'Word meaning.' },
    { id: 'tp_l', name: 'Temporal Pole (L)', abbreviation: 'TP-L', coordinates: [-38, 15, -28], hemisphere: 'left', role: 'Semantic hub; combines meaning across senses.' },
    { id: 'ipl_l', name: 'Inferior Parietal Lobule (L)', abbreviation: 'IPL-L', coordinates: [-43, -46, 47], hemisphere: 'left', role: 'Reading and sound-to-meaning mapping.' },
  ],
  edges: [
    { from: 'ifg_l', to: 'stg_l', strength: 0.82, note: 'The arcuate fasciculus — production talking to comprehension.' },
    { from: 'stg_l', to: 'mtg_l', strength: 0.70, note: 'Sound to meaning, one gyrus down.' },
    { from: 'ifg_l', to: 'ipl_l', strength: 0.55, note: 'Dorsal route, used in reading.' },
    { from: 'mtg_l', to: 'tp_l', strength: 0.52, note: 'Into the semantic hub.' },
  ],
};

const VISUAL: EduNetwork = {
  id: 'visual',
  name: 'Visual Network',
  color: '#781286',
  summary:
    'From V1 in the calcarine sulcus outward through the surrounding occipital ' +
    'cortex. The most reliably reproduced resting-state network there is — it ' +
    'shows up even in sleeping subjects and with the eyes closed.',
  caveat:
    'Because it is so reliable it is the sanity check: if a pipeline cannot ' +
    'recover the visual network, something upstream is broken.',
  hubs: [
    { id: 'v1_l', name: 'Calcarine Sulcus (V1, L)', abbreviation: 'V1-L', coordinates: [-7, -79, 6], hemisphere: 'left', role: 'Primary visual cortex, left field representation.' },
    { id: 'v1_r', name: 'Calcarine Sulcus (V1, R)', abbreviation: 'V1-R', coordinates: [7, -79, 6], hemisphere: 'right', role: 'Primary visual cortex, right field.' },
    { id: 'cun_l', name: 'Cuneus (L)', abbreviation: 'CUN-L', coordinates: [-6, -80, 27], hemisphere: 'left', role: 'Early visual areas above the calcarine.' },
    { id: 'ling_l', name: 'Lingual Gyrus (L)', abbreviation: 'LING-L', coordinates: [-14, -68, -4], hemisphere: 'left', role: 'Below the calcarine; colour and word forms.' },
    { id: 'ffg_l', name: 'Fusiform Gyrus (L)', abbreviation: 'FFG-L', coordinates: [-31, -40, -20], hemisphere: 'left', role: 'Faces and visual word forms — higher visual cortex.' },
  ],
  edges: [
    { from: 'v1_l', to: 'v1_r', strength: 0.88, note: 'Homotopic V1 link.' },
    { from: 'v1_l', to: 'cun_l', strength: 0.75, note: 'V1 outward to the dorsal early areas.' },
    { from: 'v1_l', to: 'ling_l', strength: 0.72, note: 'V1 outward to the ventral early areas.' },
    { from: 'ling_l', to: 'ffg_l', strength: 0.65, note: 'Ventral stream, towards object recognition.' },
  ],
};

const SALIENCE: EduNetwork = {
  id: 'salience',
  name: 'Salience Network',
  color: '#c43afa',
  summary:
    'Anterior insula plus dorsal anterior cingulate. It notices that something ' +
    'matters and hands control between the default mode network and the ' +
    'task-positive frontoparietal network.',
  caveat:
    'Its two hubs sit close to large veins and to the ventricles, so it is one ' +
    'of the networks most easily contaminated by physiological noise.',
  hubs: [
    { id: 'acc', name: 'Dorsal Anterior Cingulate', abbreviation: 'dACC', coordinates: [-4, 35, 14], hemisphere: 'left', role: 'Conflict and error monitoring.' },
    { id: 'ins_l', name: 'Anterior Insula (L)', abbreviation: 'aINS-L', coordinates: [-35, 7, 3], hemisphere: 'left', role: 'Interoception — the body\'s state reaching awareness.' },
    { id: 'ins_r', name: 'Anterior Insula (R)', abbreviation: 'aINS-R', coordinates: [35, 7, 3], hemisphere: 'right', role: 'Usually the stronger of the two insular hubs.' },
    { id: 'tha_l', name: 'Thalamus (L)', abbreviation: 'THA-L', coordinates: [-11, -18, 7], hemisphere: 'left', role: 'Arousal input.' },
  ],
  edges: [
    { from: 'acc', to: 'ins_l', strength: 0.78, note: 'The salience network core.' },
    { from: 'acc', to: 'ins_r', strength: 0.80, note: 'The same link on the right.' },
    { from: 'ins_l', to: 'ins_r', strength: 0.72, note: 'Homotopic insular link.' },
    { from: 'acc', to: 'tha_l', strength: 0.58, note: 'Arousal reaching the cingulate.' },
  ],
};

const DORSAL_ATTENTION: EduNetwork = {
  id: 'dorsal_attention',
  name: 'Dorsal Attention Network',
  color: '#00760e',
  summary:
    'The frontal eye fields and the intraparietal sulcus, working together when ' +
    'you deliberately point attention somewhere — the opposite pole to the ' +
    'default mode network.',
  caveat:
    'It anticorrelates with the DMN in most analyses, but how strong that ' +
    'anticorrelation looks depends heavily on whether global signal was removed.',
  hubs: [
    { id: 'fef_l', name: 'Frontal Eye Field (L)', abbreviation: 'FEF-L', coordinates: [-26, -8, 50], hemisphere: 'left', role: 'Directs gaze and covert attention.' },
    { id: 'fef_r', name: 'Frontal Eye Field (R)', abbreviation: 'FEF-R', coordinates: [26, -8, 50], hemisphere: 'right', role: 'The right-hemisphere eye field.' },
    { id: 'ips_l', name: 'Intraparietal Sulcus (L)', abbreviation: 'IPS-L', coordinates: [-24, -60, 59], hemisphere: 'left', role: 'Spatial priority map.' },
    { id: 'ips_r', name: 'Intraparietal Sulcus (R)', abbreviation: 'IPS-R', coordinates: [24, -60, 59], hemisphere: 'right', role: 'The right-hemisphere priority map.' },
  ],
  edges: [
    { from: 'fef_l', to: 'ips_l', strength: 0.84, note: 'The frontoparietal attention axis, left.' },
    { from: 'fef_r', to: 'ips_r', strength: 0.85, note: 'The same axis, right.' },
    { from: 'fef_l', to: 'fef_r', strength: 0.78, note: 'Homotopic frontal link.' },
    { from: 'ips_l', to: 'ips_r', strength: 0.80, note: 'Homotopic parietal link.' },
  ],
};

const EDU_NETWORKS_EN: EduNetwork[] = [
  DMN,
  MOTOR,
  LANGUAGE,
  VISUAL,
  SALIENCE,
  DORSAL_ATTENTION,
];

/** The same networks with the Polish words merged over the English ones. */
const EDU_NETWORKS_PL: EduNetwork[] = EDU_NETWORKS_EN.map((n) => {
  const tx = NETWORK_TEXT_PL[n.id];
  if (!tx) return n;
  return {
    ...n,
    name: tx.name,
    summary: tx.summary,
    caveat: tx.caveat,
    hubs: n.hubs.map((h) => ({ ...h, ...(tx.hubs[h.id] ?? {}) })),
    edges: n.edges.map((e, i) => ({ ...e, note: tx.edges[i] ?? e.note })),
  };
});

export const EDU_NETWORKS = bilingual(EDU_NETWORKS_EN, EDU_NETWORKS_PL);

export function networkById(id: string | null): EduNetwork | null {
  if (!id) return null;
  return EDU_NETWORKS.find((n) => n.id === id) ?? null;
}

export interface ResolvedEdge {
  from: EduHub;
  to: EduHub;
  strength: number;
  note: string;
  network: EduNetwork;
}

/**
 * The hubs and edges to draw, for a selection of networks.
 *
 * An edge naming a hub that does not exist is dropped rather than drawn at the
 * origin — a line to [0,0,0] would look like a real connection to the middle of
 * the brain.
 */
export function resolveConnectome(
  networkIds: string[] | null,
  minStrength = 0,
): { hubs: Array<EduHub & { network: EduNetwork }>; edges: ResolvedEdge[] } {
  const chosen =
    networkIds && networkIds.length > 0
      ? EDU_NETWORKS.filter((n) => networkIds.includes(n.id))
      : EDU_NETWORKS;

  const hubs: Array<EduHub & { network: EduNetwork }> = [];
  const seen = new Set<string>();
  const edges: ResolvedEdge[] = [];

  for (const network of chosen) {
    const byId = new Map(network.hubs.map((h) => [h.id, h]));
    for (const hub of network.hubs) {
      const key = `${network.id}:${hub.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hubs.push({ ...hub, network });
    }
    for (const edge of network.edges) {
      if (edge.strength < minStrength) continue;
      const from = byId.get(edge.from);
      const to = byId.get(edge.to);
      if (!from || !to) continue;
      edges.push({ from, to, strength: edge.strength, note: edge.note, network });
    }
  }
  return { hubs, edges };
}
