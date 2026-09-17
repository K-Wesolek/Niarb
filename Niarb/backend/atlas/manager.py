"""
Brain atlas management.

Every atlas is BUNDLED under ``backend/data/atlases`` and loads with no
network at all -- that is a hard requirement, not a nicety. The dev-time
scripts that produced those files live in ``scripts/`` and are run by hand.

Atlases: Harvard-Oxford (with probability maps, so its segmentation threshold
is adjustable), Yeo 2011 7/17 networks, AAL, AICHA, NatBrainLab, Destrieux.
"""
import logging
import os
from functools import lru_cache
from pathlib import Path

import numpy as np

logger = logging.getLogger("neurovis.atlas")

# Cache directory for downloaded atlas files
ATLAS_CACHE_DIR = Path(os.environ.get(
    "ATLAS_CACHE_DIR",
    Path.home() / ".niarb" / "atlases"
))

# Where the MRIcroGL-derived atlases originally came from. Recorded for
# provenance and attribution only -- these files are bundled under
# backend/data/atlases and the app NEVER fetches them at runtime.
_MRICROGL_SOURCE = "github.com/rordenlab/MRIcroGL (Resources/atlas)"

# Bundled offline atlas data shipped with the backend (works with no network).
# Contains <atlas_id>.nii.gz and <atlas_id>.txt label files.
BUNDLED_ATLAS_DIR = Path(__file__).parent.parent / "data" / "atlases"

# ===== AAL Region Definitions =====
# Canonical AAL regions with MNI coordinates and descriptions.
# Used by mesh_generator.py for vertex labeling and by the frontend
# for ROI node rendering. IDs match the AAL atlas NIfTI label values.

AAL_REGIONS: list[dict] = [
    # Frontal lobe
    {"id": 1, "name": "Precentral_L", "abbreviation": "PreCG-L", "coordinates": [-38, -6, 50], "hemisphere": "left", "description": "Primary motor cortex — controls voluntary movements"},
    {"id": 2, "name": "Precentral_R", "abbreviation": "PreCG-R", "coordinates": [38, -6, 50], "hemisphere": "right", "description": "Primary motor cortex — controls voluntary movements"},
    {"id": 3, "name": "Frontal_Sup_L", "abbreviation": "SFG-L", "coordinates": [-18, 35, 42], "hemisphere": "left", "description": "Superior frontal gyrus — working memory and higher cognition"},
    {"id": 4, "name": "Frontal_Sup_R", "abbreviation": "SFG-R", "coordinates": [18, 35, 42], "hemisphere": "right", "description": "Superior frontal gyrus — working memory and higher cognition"},
    {"id": 5, "name": "Frontal_Med_Orb_L", "abbreviation": "mPFC-L", "coordinates": [-2, 52, 8], "hemisphere": "left", "description": "Medial prefrontal cortex — self-referential thinking, DMN core hub"},
    {"id": 6, "name": "Frontal_Med_Orb_R", "abbreviation": "mPFC-R", "coordinates": [2, 52, 8], "hemisphere": "right", "description": "Medial prefrontal cortex — self-referential thinking, DMN core hub"},
    {"id": 7, "name": "Frontal_Mid_L", "abbreviation": "MFG-L", "coordinates": [-33, 33, 35], "hemisphere": "left", "description": "Middle frontal gyrus — attention and executive function"},
    {"id": 8, "name": "Frontal_Mid_R", "abbreviation": "MFG-R", "coordinates": [33, 33, 35], "hemisphere": "right", "description": "Middle frontal gyrus — attention and executive function"},
    {"id": 9, "name": "Frontal_Inf_Oper_L", "abbreviation": "IFGop-L", "coordinates": [-48, 12, 19], "hemisphere": "left", "description": "Inferior frontal gyrus, opercular part — Broca's area, speech production"},
    {"id": 10, "name": "Frontal_Inf_Oper_R", "abbreviation": "IFGop-R", "coordinates": [48, 12, 19], "hemisphere": "right", "description": "Inferior frontal gyrus, opercular part — speech prosody"},
    {"id": 15, "name": "Supp_Motor_Area_L", "abbreviation": "SMA-L", "coordinates": [-5, 5, 61], "hemisphere": "left", "description": "Supplementary motor area — motor planning and coordination"},
    {"id": 16, "name": "Supp_Motor_Area_R", "abbreviation": "SMA-R", "coordinates": [5, 5, 61], "hemisphere": "right", "description": "Supplementary motor area — motor planning and coordination"},
    # Temporal lobe
    {"id": 81, "name": "Temporal_Sup_L", "abbreviation": "STG-L", "coordinates": [-53, -21, 7], "hemisphere": "left", "description": "Superior temporal gyrus — Wernicke's area, language comprehension"},
    {"id": 82, "name": "Temporal_Sup_R", "abbreviation": "STG-R", "coordinates": [53, -21, 7], "hemisphere": "right", "description": "Superior temporal gyrus — auditory processing"},
    {"id": 85, "name": "Temporal_Mid_L", "abbreviation": "MTG-L", "coordinates": [-55, -33, -2], "hemisphere": "left", "description": "Middle temporal gyrus — semantic memory and language"},
    {"id": 86, "name": "Temporal_Mid_R", "abbreviation": "MTG-R", "coordinates": [55, -33, -2], "hemisphere": "right", "description": "Middle temporal gyrus — semantic memory and language"},
    {"id": 55, "name": "Fusiform_L", "abbreviation": "FFG-L", "coordinates": [-31, -40, -20], "hemisphere": "left", "description": "Fusiform gyrus — face recognition and visual word form"},
    {"id": 56, "name": "Fusiform_R", "abbreviation": "FFG-R", "coordinates": [31, -40, -20], "hemisphere": "right", "description": "Fusiform gyrus — face recognition"},
    {"id": 87, "name": "Temporal_Pole_Mid_L", "abbreviation": "TPm-L", "coordinates": [-38, 15, -28], "hemisphere": "left", "description": "Middle temporal pole — social cognition and semantic processing"},
    {"id": 88, "name": "Temporal_Pole_Mid_R", "abbreviation": "TPm-R", "coordinates": [38, 15, -28], "hemisphere": "right", "description": "Middle temporal pole — social cognition"},
    # Parietal lobe
    {"id": 27, "name": "Parietal_Sup_L", "abbreviation": "SPG-L", "coordinates": [-24, -60, 59], "hemisphere": "left", "description": "Superior parietal gyrus — spatial awareness and attention"},
    {"id": 28, "name": "Parietal_Sup_R", "abbreviation": "SPG-R", "coordinates": [24, -60, 59], "hemisphere": "right", "description": "Superior parietal gyrus — spatial awareness and attention"},
    {"id": 29, "name": "Parietal_Inf_L", "abbreviation": "IPL-L", "coordinates": [-43, -46, 47], "hemisphere": "left", "description": "Inferior parietal lobule — language, math, DMN node"},
    {"id": 30, "name": "Parietal_Inf_R", "abbreviation": "IPL-R", "coordinates": [43, -46, 47], "hemisphere": "right", "description": "Inferior parietal lobule — language, math, DMN node"},
    # Occipital lobe
    {"id": 43, "name": "Calcarine_L", "abbreviation": "V1-L", "coordinates": [-7, -79, 6], "hemisphere": "left", "description": "Calcarine sulcus — primary visual cortex"},
    {"id": 44, "name": "Calcarine_R", "abbreviation": "V1-R", "coordinates": [7, -79, 6], "hemisphere": "right", "description": "Calcarine sulcus — primary visual cortex"},
    {"id": 45, "name": "Cuneus_L", "abbreviation": "CUN-L", "coordinates": [-6, -80, 27], "hemisphere": "left", "description": "Cuneus — visual processing, spatial frequency"},
    {"id": 46, "name": "Cuneus_R", "abbreviation": "CUN-R", "coordinates": [6, -80, 27], "hemisphere": "right", "description": "Cuneus — visual processing"},
    {"id": 49, "name": "Lingual_L", "abbreviation": "LING-L", "coordinates": [-14, -68, -4], "hemisphere": "left", "description": "Lingual gyrus — visual word processing, color perception"},
    {"id": 50, "name": "Lingual_R", "abbreviation": "LING-R", "coordinates": [14, -68, -4], "hemisphere": "right", "description": "Lingual gyrus — visual word processing"},
    # Limbic system
    {"id": 37, "name": "Hippocampus_L", "abbreviation": "HIP-L", "coordinates": [-25, -21, -10], "hemisphere": "left", "description": "Hippocampus — memory formation and spatial navigation"},
    {"id": 38, "name": "Hippocampus_R", "abbreviation": "HIP-R", "coordinates": [25, -21, -10], "hemisphere": "right", "description": "Hippocampus — memory formation and spatial navigation"},
    {"id": 41, "name": "Amygdala_L", "abbreviation": "AMG-L", "coordinates": [-24, -1, -17], "hemisphere": "left", "description": "Amygdala — emotion processing and fear conditioning"},
    {"id": 42, "name": "Amygdala_R", "abbreviation": "AMG-R", "coordinates": [24, -1, -17], "hemisphere": "right", "description": "Amygdala — emotion processing and fear conditioning"},
    {"id": 91, "name": "Cingulum_Ant_L", "abbreviation": "ACC-L", "coordinates": [-4, 35, 14], "hemisphere": "left", "description": "Anterior cingulate — error monitoring, conflict, salience network hub"},
    {"id": 92, "name": "Cingulum_Ant_R", "abbreviation": "ACC-R", "coordinates": [4, 35, 14], "hemisphere": "right", "description": "Anterior cingulate — error monitoring, conflict"},
    {"id": 93, "name": "Cingulum_Post_L", "abbreviation": "PCC-L", "coordinates": [-5, -42, 25], "hemisphere": "left", "description": "Posterior cingulate — default mode network, major hub"},
    {"id": 94, "name": "Cingulum_Post_R", "abbreviation": "PCC-R", "coordinates": [5, -42, 25], "hemisphere": "right", "description": "Posterior cingulate — default mode network"},
    {"id": 95, "name": "Precuneus_L", "abbreviation": "PCUN-L", "coordinates": [-6, -56, 44], "hemisphere": "left", "description": "Precuneus — self-awareness, DMN core, consciousness"},
    {"id": 96, "name": "Precuneus_R", "abbreviation": "PCUN-R", "coordinates": [6, -56, 44], "hemisphere": "right", "description": "Precuneus — self-awareness, DMN core"},
    {"id": 63, "name": "Insula_L", "abbreviation": "INS-L", "coordinates": [-35, 7, 3], "hemisphere": "left", "description": "Insula — interoception, empathy, salience network"},
    {"id": 64, "name": "Insula_R", "abbreviation": "INS-R", "coordinates": [35, 7, 3], "hemisphere": "right", "description": "Insula — interoception, empathy"},
    # Subcortical
    {"id": 77, "name": "Thalamus_L", "abbreviation": "THA-L", "coordinates": [-11, -18, 7], "hemisphere": "left", "description": "Thalamus — sensory relay center, consciousness"},
    {"id": 78, "name": "Thalamus_R", "abbreviation": "THA-R", "coordinates": [11, -18, 7], "hemisphere": "right", "description": "Thalamus — sensory relay center"},
    {"id": 71, "name": "Caudate_L", "abbreviation": "CAU-L", "coordinates": [-11, 11, 9], "hemisphere": "left", "description": "Caudate nucleus — reward learning and motor control"},
    {"id": 72, "name": "Caudate_R", "abbreviation": "CAU-R", "coordinates": [11, 11, 9], "hemisphere": "right", "description": "Caudate nucleus — reward learning"},
    {"id": 73, "name": "Putamen_L", "abbreviation": "PUT-L", "coordinates": [-24, 4, 2], "hemisphere": "left", "description": "Putamen — motor planning, procedural learning"},
    {"id": 74, "name": "Putamen_R", "abbreviation": "PUT-R", "coordinates": [24, 4, 2], "hemisphere": "right", "description": "Putamen — motor planning"},
    {"id": 79, "name": "Pallidum_L", "abbreviation": "PAL-L", "coordinates": [-18, -3, 4], "hemisphere": "left", "description": "Globus pallidus — motor regulation"},
    {"id": 80, "name": "Pallidum_R", "abbreviation": "PAL-R", "coordinates": [18, -3, 4], "hemisphere": "right", "description": "Globus pallidus — motor regulation"},
    # Cerebellum
    {"id": 99, "name": "Cerebelum_Crus1_L", "abbreviation": "CBLc1-L", "coordinates": [-25, -65, -34], "hemisphere": "left", "description": "Cerebellum Crus I — motor coordination and cognition"},
    {"id": 100, "name": "Cerebelum_Crus1_R", "abbreviation": "CBLc1-R", "coordinates": [25, -65, -34], "hemisphere": "right", "description": "Cerebellum Crus I — motor coordination"},
]

# Atlas registry: each entry defines where to get data + labels
ATLAS_REGISTRY = {
    "aal": {
        "name": "AAL (Automated Anatomical Labeling)",
        "description": "116-region parcellation based on anatomical landmarks. Standard in fMRI research.",
        "source": "mricrogl",
        "origin": _MRICROGL_SOURCE,
        "region_count": 116,
    },
    "aicha": {
        "name": "AICHA",
        "description": "Atlas of Intrinsic Connectivity of Homotopic Areas. 192 regions derived from resting-state fMRI connectivity.",
        "source": "mricrogl",
        "origin": _MRICROGL_SOURCE,
        "region_count": 192,
    },
    "natbrainlab": {
        "name": "NatBrainLab",
        "description": "White matter tract atlas from the Natbrainlab group. 32 major fibre pathways (16 per hemisphere).",
        "source": "mricrogl",
        "origin": _MRICROGL_SOURCE,
        "region_count": 32,
    },
    "harvard_oxford": {
        "name": "Harvard-Oxford",
        "description": (
            "Cortical atlas (48 regions, 2mm) as used in FSL. Bundled with its "
            "probabilistic maps, so the segmentation threshold is adjustable."
        ),
        "source": "harvard_oxford",
        "region_count": 48,
        "supports_threshold": True,
        "default_threshold": 25,
    },
    "destrieux": {
        "name": "Destrieux",
        "description": "148-region cortical parcellation with fine-grained sulcal and gyral labels. Based on FreeSurfer.",
        "source": "bundled",
        "region_count": 148,
    },
    "yeo_7": {
        "name": "Yeo 2011 — 7 networks",
        "description": (
            "Seven canonical resting-state cortical networks (Yeo et al., 2011). "
            "The standard vocabulary for functional network anatomy."
        ),
        "source": "bundled",
        "region_count": 7,
    },
    "yeo_17": {
        "name": "Yeo 2011 — 17 networks",
        "description": (
            "The finer 17-network split of the same parcellation (Yeo et al., 2011): "
            "each of the seven networks resolved into its sub-networks."
        ),
        "source": "bundled",
        "region_count": 17,
    },
}

# Harvard-Oxford ships as probability maps; the label volume the viewer sees
# is derived from them at the user's chosen threshold (see _thresholded_*).
HARVARD_OXFORD_PROB_FILE = "harvard_oxford_prob.nii.gz"
HARVARD_OXFORD_DEFAULT_THRESHOLD = 25

# Static Harvard-Oxford cortical labels (cort-maxprob-thr25-2mm), index 1..48
# matching the integer values in the bundled data/atlases/harvard_oxford.nii.gz.
# Shipped inline so the atlas loads fully offline — no nilearn fetch, no network,
# no ~/nilearn_data dependency. (Order is authoritative; index = position+1.)
HARVARD_OXFORD_LABELS = [
    "Frontal Pole",
    "Insular Cortex",
    "Superior Frontal Gyrus",
    "Middle Frontal Gyrus",
    "Inferior Frontal Gyrus, pars triangularis",
    "Inferior Frontal Gyrus, pars opercularis",
    "Precentral Gyrus",
    "Temporal Pole",
    "Superior Temporal Gyrus, anterior division",
    "Superior Temporal Gyrus, posterior division",
    "Middle Temporal Gyrus, anterior division",
    "Middle Temporal Gyrus, posterior division",
    "Middle Temporal Gyrus, temporooccipital part",
    "Inferior Temporal Gyrus, anterior division",
    "Inferior Temporal Gyrus, posterior division",
    "Inferior Temporal Gyrus, temporooccipital part",
    "Postcentral Gyrus",
    "Superior Parietal Lobule",
    "Supramarginal Gyrus, anterior division",
    "Supramarginal Gyrus, posterior division",
    "Angular Gyrus",
    "Lateral Occipital Cortex, superior division",
    "Lateral Occipital Cortex, inferior division",
    "Intracalcarine Cortex",
    "Frontal Medial Cortex",
    "Juxtapositional Lobule Cortex (formerly Supplementary Motor Cortex)",
    "Subcallosal Cortex",
    "Paracingulate Gyrus",
    "Cingulate Gyrus, anterior division",
    "Cingulate Gyrus, posterior division",
    "Precuneous Cortex",
    "Cuneal Cortex",
    "Frontal Orbital Cortex",
    "Parahippocampal Gyrus, anterior division",
    "Parahippocampal Gyrus, posterior division",
    "Lingual Gyrus",
    "Temporal Fusiform Cortex, anterior division",
    "Temporal Fusiform Cortex, posterior division",
    "Temporal Occipital Fusiform Cortex",
    "Occipital Fusiform Gyrus",
    "Frontal Opercular Cortex",
    "Central Opercular Cortex",
    "Parietal Opercular Cortex",
    "Planum Polare",
    "Heschl's Gyrus (includes H1 and H2)",
    "Planum Temporale",
    "Supracalcarine Cortex",
    "Occipital Pole",
]


# ===== Label colours =====
#
# The frontend turns the label list straight into a NiiVue colour LUT
# (``setColormapLabel``), so every label MUST carry a colour and no two
# labels in one atlas may share one -- otherwise neighbouring parcels merge
# into one blob on screen. Atlases with a canonical palette (Yeo) ship their
# colours in the bundled label file; everything else gets a deterministic,
# well-separated palette generated here.

_GOLDEN_RATIO_CONJUGATE = 0.6180339887498949


def _hsv_to_rgb255(h: float, s: float, v: float) -> list[int]:
    i = int(h * 6.0)
    f = h * 6.0 - i
    p_, q_, t_ = v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)
    r, g, b = [
        (v, t_, p_), (q_, v, p_), (p_, v, t_),
        (p_, q_, v), (t_, p_, v), (v, p_, q_),
    ][i % 6]
    return [int(round(r * 255)), int(round(g * 255)), int(round(b * 255))]


def _generated_palette(n: int) -> list[list[int]]:
    """``n`` visually distinct, deterministic colours.

    Hues walk the circle by the golden-ratio conjugate so consecutive parcel
    indices -- which are usually spatial neighbours -- never land on similar
    hues. Saturation and value alternate as well, which keeps the colours
    distinguishable long past the point where hue alone stops helping.
    """
    out: list[list[int]] = []
    seen: set[tuple[int, int, int]] = set()
    h = 0.137
    for i in range(n):
        h = (h + _GOLDEN_RATIO_CONJUGATE) % 1.0
        s = 0.62 + 0.30 * ((i % 3) / 2.0)
        v = 0.98 - 0.28 * ((i % 4) / 3.0)
        rgb = _hsv_to_rgb255(h, s, v)
        # Guarantee uniqueness even for very large parcellations.
        while tuple(rgb) in seen:
            v = max(0.35, v - 0.03)
            rgb = _hsv_to_rgb255(h, s, v)
        seen.add(tuple(rgb))
        out.append(rgb)
    return out


def _with_colours(labels: list[dict]) -> list[dict]:
    """Ensure every label carries an RGB colour, keeping any explicit one."""
    palette = _generated_palette(len(labels))
    used = {tuple(l["color"]) for l in labels if l.get("color")}
    spare = (c for c in palette if tuple(c) not in used)
    out = []
    for lbl, fallback in zip(labels, palette):
        colour = lbl.get("color")
        if not colour:
            colour = fallback if tuple(fallback) not in used else next(spare, fallback)
            used.add(tuple(colour))
        out.append({"index": int(lbl["index"]), "name": str(lbl["name"]),
                    "color": [int(c) for c in colour]})
    return out


def _parse_label_file(path: Path) -> list[dict]:
    """Parse ``index<TAB>name[<TAB>#RRGGBB]`` (or one plain name per line)."""
    labels: list[dict] = []
    text = path.read_text(encoding="utf-8", errors="replace")
    for i, line in enumerate(text.strip().splitlines()):
        raw = line.strip()
        if not raw:
            continue
        parts = [p.strip() for p in raw.split("\t")]
        colour = None
        if len(parts) >= 3 and parts[2].startswith("#"):
            hexval = parts[2].lstrip("#")
            colour = [int(hexval[j:j + 2], 16) for j in (0, 2, 4)]
        if len(parts) >= 2:
            try:
                labels.append({"index": int(parts[0]), "name": parts[1], "color": colour})
                continue
            except ValueError:
                pass
        # Plain text: line position is the region index (1-based).
        if raw.lower() not in ("background", "unknown", "none", ""):
            labels.append({"index": i + 1, "name": raw, "color": colour})
    return labels


def _bundled_label_map(atlas_id: str) -> list[dict]:
    """Labels for an atlas whose .txt ships inside backend/data/atlases."""
    path = BUNDLED_ATLAS_DIR / f"{atlas_id}.txt"
    if not path.exists() or path.stat().st_size == 0:
        return []
    return _with_colours(_parse_label_file(path))


def _harvard_oxford_label_map() -> list[dict]:
    """Static index->name label list for Harvard-Oxford (1-based, offline)."""
    return _with_colours(
        [{"index": i + 1, "name": n} for i, n in enumerate(HARVARD_OXFORD_LABELS)]
    )


def _get_bundled_atlas_path(atlas_id: str) -> Path | None:
    """Return the bundled NIfTI path for an atlas if present (offline-first)."""
    bundled = BUNDLED_ATLAS_DIR / f"{atlas_id}.nii.gz"
    if bundled.exists() and bundled.stat().st_size > 0:
        return bundled
    return None


def _get_mricrogl_atlas_path(atlas_id: str) -> Path | None:
    """Bundled NIfTI for an atlas that originally came from MRIcroGL.

    The file ships inside ``backend/data/atlases`` -- there is deliberately no
    download fallback, because Niarb must work with no network at all.
    """
    info = ATLAS_REGISTRY.get(atlas_id)
    if not info or info["source"] != "mricrogl":
        return None
    return _get_bundled_atlas_path(atlas_id)


def _get_mricrogl_labels(atlas_id: str) -> list[dict]:
    """Labels for an atlas that originally came from MRIcroGL (bundled)."""
    info = ATLAS_REGISTRY.get(atlas_id)
    if not info or info["source"] != "mricrogl":
        return []

    # Bundled offline label file shipped with the backend (never fetched).
    cached = BUNDLED_ATLAS_DIR / f"{atlas_id}.txt"
    if not cached.exists() or cached.stat().st_size == 0:
        logger.error("Missing bundled label file for %s under %s", atlas_id, BUNDLED_ATLAS_DIR)
        return []

    try:
        return _with_colours(_parse_label_file(cached))
    except Exception as e:
        logger.error(f"Failed to parse labels for {atlas_id}: {e}")
        return []


def _prob_atlas_path(atlas_id: str) -> Path | None:
    """The bundled 4D probability maps for an atlas, if it has any."""
    if atlas_id != "harvard_oxford":
        return None
    path = BUNDLED_ATLAS_DIR / HARVARD_OXFORD_PROB_FILE
    return path if path.exists() and path.stat().st_size > 0 else None


def atlas_supports_threshold(atlas_id: str) -> bool:
    return bool(ATLAS_REGISTRY.get(atlas_id, {}).get("supports_threshold")) and \
        _prob_atlas_path(atlas_id) is not None


def _thresholded_atlas_path(atlas_id: str, threshold: int) -> Path | None:
    """Threshold the probability maps into a label volume, cached on disk.

    A voxel takes the label of the region with the highest probability there,
    provided that probability reaches ``threshold`` percent; otherwise it is
    background. At 25 % this reproduces FSL's ``cort-maxprob-thr25`` exactly,
    which is what makes the slider trustworthy rather than decorative.
    """
    import nibabel as nib

    prob_path = _prob_atlas_path(atlas_id)
    if prob_path is None:
        return None

    threshold = int(max(0, min(100, threshold)))
    cache_dir = ATLAS_CACHE_DIR / "thresholded"
    dest = cache_dir / f"{atlas_id}_thr{threshold}.nii.gz"
    if dest.exists() and dest.stat().st_size > 0:
        return dest

    img = nib.load(str(prob_path))
    data = np.asarray(img.dataobj)
    best = data.max(axis=3)
    labels = (data.argmax(axis=3) + 1).astype("int16")
    # threshold 0 would label every voxel touched by any map at all; a
    # probability of 0 still means "not this region", so require >= 1 %.
    labels[best < max(threshold, 1)] = 0

    cache_dir.mkdir(parents=True, exist_ok=True)
    out = nib.Nifti1Image(labels, img.affine)
    out.header.set_xyzt_units("mm")
    nib.save(out, str(dest))
    logger.info("Built %s at threshold %d%% (%d labelled voxels)",
                atlas_id, threshold, int((labels > 0).sum()))
    return dest


def _load_atlas_img(maps_attr):
    """Load atlas image, handling both file path strings and Nifti image objects."""
    import nibabel as nib
    if isinstance(maps_attr, str) or isinstance(maps_attr, Path):
        return nib.load(str(maps_attr))
    return maps_attr


def _spatial_metadata(img) -> dict:
    """Compute spatial metadata for an atlas NIfTI image.

    All values are native Python types (no numpy float32) so the dict is
    directly JSON-serializable — numpy float32 in a response caused a 500
    in WP1.

    Returns: affine (4x4 list of native floats), shape, voxel_size,
    sform_code, qform_code, world_bbox ({min,max} MNI corner extents).
    """
    affine = np.asarray(img.affine, dtype=np.float64)
    shape = [int(s) for s in img.shape[:3]]
    zooms = img.header.get_zooms()
    voxel_size = [float(zooms[i]) for i in range(3)]

    hdr = img.header
    try:
        sform_code = int(hdr["sform_code"])
        qform_code = int(hdr["qform_code"])
    except Exception:
        sform_code = 0
        qform_code = 0

    # World-space bounding box: transform all 8 voxel-grid corners.
    corners = []
    for i in (0, shape[0] - 1):
        for j in (0, shape[1] - 1):
            for k in (0, shape[2] - 1):
                w = affine @ np.array([i, j, k, 1.0])
                corners.append(w[:3])
    corners = np.asarray(corners)
    world_bbox = {
        "min": [float(v) for v in corners.min(axis=0)],
        "max": [float(v) for v in corners.max(axis=0)],
    }

    return {
        "affine": [[float(v) for v in row] for row in affine.tolist()],
        "shape": shape,
        "voxel_size": voxel_size,
        "sform_code": sform_code,
        "qform_code": qform_code,
        "world_bbox": world_bbox,
    }


def get_atlas_affine(atlas_id: str, threshold: int | None = None) -> dict | None:
    """Return spatial metadata for an atlas for frontend registration.

    {affine, shape, voxel_size, sform_code, qform_code, world_bbox} — all
    native JSON types. Resolves the atlas bundled-first (same as the volume
    / nifti / region endpoints) so it works fully offline.
    """
    import nibabel as nib

    info = ATLAS_REGISTRY.get(atlas_id)
    if not info:
        return None
    try:
        path = get_atlas_nifti_path(atlas_id, threshold=threshold)
        if not path:
            return None
        img = nib.load(str(path))
        return _spatial_metadata(img)
    except Exception as e:
        logger.error(f"Failed to get affine for {atlas_id}: {e}", exc_info=True)
        return None


# ===== Public API =====

def get_available_atlases() -> list[dict]:
    """Return list of available brain atlases."""
    return [
        {
            "id": k,
            "name": v["name"],
            "description": v["description"],
            "region_count": v["region_count"],
        }
        for k, v in ATLAS_REGISTRY.items()
    ]


@lru_cache(maxsize=64)
def count_regions_at_threshold(atlas_id: str, threshold: int | None = None) -> dict | None:
    """How many of an atlas's regions still have voxels at ``threshold``.

    At 75 % eleven of Harvard-Oxford's 48 cortical regions vanish entirely.
    A slider that does not say so lets a student build a matrix over regions
    that are not there, so this is measured from the served volume, never
    assumed.
    """
    import nibabel as nib

    path = get_atlas_nifti_path(atlas_id, threshold=threshold)
    if not path:
        return None
    labels = get_atlas_label_map(atlas_id) or []
    total = len([l for l in labels if int(l.get("index", 0)) > 0])
    data = np.asarray(nib.load(str(path)).dataobj)
    present = sorted(int(v) for v in np.unique(data) if int(v) > 0)
    by_value = {int(l["index"]): str(l["name"]) for l in labels}
    return {
        "atlas_id": atlas_id,
        "threshold": threshold,
        "n_regions_total": total,
        "n_regions_present": len(present),
        "missing_regions": [by_value.get(v, f"region {v}")
                            for v in by_value if v not in set(present)],
        "n_nonzero_voxels": int((data > 0).sum()),
    }


def get_atlas_nifti_path(atlas_id: str, cache_dir=None, threshold: int | None = None) -> str | None:
    """Path to the label volume for ``atlas_id``, for direct serving.

    ``threshold`` (percent) applies only to atlases that ship probability
    maps -- currently Harvard-Oxford. For everything else it is ignored,
    because there is nothing honest to threshold.
    """
    info = ATLAS_REGISTRY.get(atlas_id)
    if not info:
        return None

    if threshold is not None and atlas_supports_threshold(atlas_id):
        path = _thresholded_atlas_path(atlas_id, threshold)
        if path:
            return str(path)

    if info["source"] == "mricrogl":
        path = _get_mricrogl_atlas_path(atlas_id)
        return str(path) if path else None

    # Every remaining atlas is bundled -- Niarb ships its data and never
    # fetches at runtime (see scripts/fetch_*.py for how it got here).
    path = _get_bundled_atlas_path(atlas_id)
    if path:
        return str(path)

    logger.error("Atlas %s has no bundled NIfTI under %s", atlas_id, BUNDLED_ATLAS_DIR)
    return None


@lru_cache(maxsize=10)
def get_atlas_label_map(atlas_id: str) -> list[dict]:
    """Get lightweight label mapping (index -> name) for an atlas."""
    info = ATLAS_REGISTRY.get(atlas_id)
    if not info:
        return []

    try:
        if info["source"] == "mricrogl":
            return _get_mricrogl_labels(atlas_id)
        if atlas_id == "harvard_oxford":
            # Inline, offline label map (no nilearn fetch).
            return _harvard_oxford_label_map()
        # Bundled atlases carry their own <atlas_id>.txt.
        return _bundled_label_map(atlas_id)
    except Exception as e:
        logger.error(f"Failed to get label map for {atlas_id}: {e}", exc_info=True)
    return []


def get_atlas_regions(atlas_id: str) -> list[dict] | None:
    """Get detailed region definitions for a specific atlas."""
    labels = get_atlas_label_map(atlas_id)
    if not labels:
        return None

    return [
        {
            "id": lbl["index"],
            "name": lbl["name"],
            "abbreviation": lbl["name"][:5],
            "coordinates": [0, 0, 0],
            "hemisphere": "bilateral",
            "description": f"{ATLAS_REGISTRY.get(atlas_id, {}).get('name', atlas_id)} region: {lbl['name']}",
        }
        for lbl in labels
    ]


def get_region_at_coordinate(atlas_id: str, x: float, y: float, z: float,
                             threshold: int | None = None) -> dict | None:
    """Find brain region at given MNI coordinates using atlas volume."""
    try:
        import nibabel as nib

        info = ATLAS_REGISTRY.get(atlas_id)
        if not info:
            return None

        # Get the atlas NIfTI
        path = get_atlas_nifti_path(atlas_id, threshold=threshold)

        if not path:
            return None

        img = nib.load(str(path))
        inv_affine = np.linalg.inv(img.affine)
        voxel = inv_affine @ np.array([x, y, z, 1])
        i, j, k = int(round(voxel[0])), int(round(voxel[1])), int(round(voxel[2]))

        data = np.asarray(img.dataobj)
        if 0 <= i < data.shape[0] and 0 <= j < data.shape[1] and 0 <= k < data.shape[2]:
            region_id = int(data[i, j, k])
            if region_id > 0:
                labels = get_atlas_label_map(atlas_id)
                name = next((l["name"] for l in labels if l["index"] == region_id), f"Region {region_id}")
                return {"region_id": region_id, "region_name": name, "description": f"Atlas: {atlas_id}"}

    except Exception as e:
        logger.error(f"Region lookup failed for {atlas_id} at ({x},{y},{z}): {e}")
    return None
