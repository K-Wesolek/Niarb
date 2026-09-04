"""
Brain atlas management — downloads atlas .nii.gz and label files from MRIcroGL GitHub,
caches locally, and serves volume data + labels.

Atlases: AAL, AICHA, NatBrainLab (from MRIcroGL), Harvard-Oxford, Destrieux (from nilearn)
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

# MRIcroGL GitHub raw URLs
_MRICROGL_BASE = "https://github.com/rordenlab/MRIcroGL/raw/master/Resources/atlas"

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
        "nifti_url": f"{_MRICROGL_BASE}/aal.nii.gz",
        "label_url": f"{_MRICROGL_BASE}/aal.txt",
        "region_count": 116,
    },
    "aicha": {
        "name": "AICHA",
        "description": "Atlas of Intrinsic Connectivity of Homotopic Areas. 384 regions based on resting-state fMRI connectivity.",
        "source": "mricrogl",
        "nifti_url": f"{_MRICROGL_BASE}/AICHA.nii.gz",
        "label_url": f"{_MRICROGL_BASE}/AICHA.txt",
        "region_count": 384,
    },
    "natbrainlab": {
        "name": "NatBrainLab",
        "description": "White matter tract atlas from the Natbrainlab group. Maps major brain fiber pathways.",
        "source": "mricrogl",
        "nifti_url": f"{_MRICROGL_BASE}/natbrainlab.nii.gz",
        "label_url": f"{_MRICROGL_BASE}/natbrainlab.txt",
        "region_count": 50,
    },
    "harvard_oxford": {
        "name": "Harvard-Oxford",
        "description": "Cortical atlas (48 regions, maxprob thr25 2mm) as used in FSL. Loaded fully offline from the bundled NIfTI.",
        "source": "harvard_oxford",
        "region_count": 48,
    },
    "destrieux": {
        "name": "Destrieux",
        "description": "148-region cortical parcellation with fine-grained sulcal and gyral labels. Based on FreeSurfer.",
        "source": "nilearn",
        "region_count": 148,
    },
}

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


def _harvard_oxford_label_map() -> list[dict]:
    """Static index->name label list for Harvard-Oxford (1-based, offline)."""
    return [{"index": i + 1, "name": n} for i, n in enumerate(HARVARD_OXFORD_LABELS)]


def _get_bundled_atlas_path(atlas_id: str) -> Path | None:
    """Return the bundled NIfTI path for an atlas if present (offline-first)."""
    bundled = BUNDLED_ATLAS_DIR / f"{atlas_id}.nii.gz"
    if bundled.exists() and bundled.stat().st_size > 0:
        return bundled
    return None


def _download_file(url: str, dest: Path) -> bool:
    """Download a file from URL to local path. Returns True on success."""
    import urllib.request
    import ssl
    try:
        dest.parent.mkdir(parents=True, exist_ok=True)
        # Try with SSL verification first, fall back to no-verify
        try:
            urllib.request.urlretrieve(url, str(dest))
        except (ssl.SSLCertVerificationError, Exception):
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            req = urllib.request.Request(url)
            with urllib.request.urlopen(req, context=ctx) as resp, open(str(dest), 'wb') as f:
                f.write(resp.read())
        logger.info(f"Downloaded {url} -> {dest}")
        return True
    except Exception as e:
        logger.error(f"Failed to download {url}: {e}")
        if dest.exists():
            dest.unlink()
        return False


def _get_mricrogl_atlas_path(atlas_id: str) -> Path | None:
    """Get (and download if needed) atlas NIfTI file from MRIcroGL."""
    info = ATLAS_REGISTRY.get(atlas_id)
    if not info or info["source"] != "mricrogl":
        return None

    # 1. Bundled offline data shipped with the backend (no network needed)
    bundled = BUNDLED_ATLAS_DIR / f"{atlas_id}.nii.gz"
    if bundled.exists() and bundled.stat().st_size > 0:
        return bundled

    # 2. Network cache dir (previously downloaded)
    cached = ATLAS_CACHE_DIR / f"{atlas_id}.nii.gz"
    if cached.exists() and cached.stat().st_size > 0:
        return cached

    # 3. Download from GitHub (requires network)
    url = info["nifti_url"]
    if _download_file(url, cached):
        return cached
    return None


def _get_mricrogl_labels(atlas_id: str) -> list[dict]:
    """Get labels for a MRIcroGL atlas — download .txt label file if needed."""
    info = ATLAS_REGISTRY.get(atlas_id)
    if not info or info["source"] != "mricrogl":
        return []

    # 1. Bundled offline label file shipped with the backend (no network needed)
    bundled = BUNDLED_ATLAS_DIR / f"{atlas_id}.txt"
    if bundled.exists() and bundled.stat().st_size > 0:
        cached = bundled
    else:
        # 2. Network cache dir, downloading if necessary
        cached = ATLAS_CACHE_DIR / f"{atlas_id}_labels.txt"
        if not cached.exists() or cached.stat().st_size == 0:
            url = info["label_url"]
            _download_file(url, cached)

    if not cached.exists():
        return []

    labels = []
    try:
        text = cached.read_text(encoding="utf-8", errors="replace")
        for i, line in enumerate(text.strip().splitlines()):
            name = line.strip()
            if not name:
                continue
            # MRIcroGL label format: each line = region, 1-indexed
            # Some files have "index\tname" format
            parts = name.split("\t")
            if len(parts) >= 2:
                try:
                    idx = int(parts[0])
                    name = parts[1].strip()
                    labels.append({"index": idx, "name": name})
                    continue
                except ValueError:
                    pass
            # Plain text: line index = region index (1-based)
            if name.lower() not in ("background", "unknown", "none", ""):
                labels.append({"index": i + 1, "name": name})
    except Exception as e:
        logger.error(f"Failed to parse labels for {atlas_id}: {e}")

    return labels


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


def _build_atlas_volume(img, labels: list, atlas_id: str) -> dict:
    """Build the atlas volume response dict from a loaded NIfTI image."""
    data = np.asarray(img.dataobj, dtype=np.int16)
    shape = list(data.shape[:3])
    zooms = img.header.get_zooms()
    meta = _spatial_metadata(img)
    return {
        "volume": {
            "header": {
                "dims": [3] + shape,
                "pixDims": [1.0] + [float(zooms[i]) for i in range(3)],
                "datatypeCode": 4,
                "description": f"{atlas_id} atlas",
                "affine": img.affine.tolist(),
                "voxOffset": 0,
            },
            "data": data.flatten(order='F').tolist(),
            "shape": shape,
            "min": 0,
            "max": int(data.max()),
            "timepoints": 1,
        },
        "labels": labels,
        # WP4 (additive): full spatial metadata for affine-correct overlay.
        "affine": meta["affine"],
        "sform_code": meta["sform_code"],
        "qform_code": meta["qform_code"],
        "voxel_size": meta["voxel_size"],
        "world_bbox": meta["world_bbox"],
    }


def get_atlas_affine(atlas_id: str) -> dict | None:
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
        if info["source"] == "mricrogl":
            path = _get_mricrogl_atlas_path(atlas_id)
        else:
            path = get_atlas_nifti_path(atlas_id, ATLAS_CACHE_DIR)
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


def get_atlas_volume_data(atlas_id: str) -> dict | None:
    """Get atlas volume data for frontend overlay rendering."""
    info = ATLAS_REGISTRY.get(atlas_id)
    if not info:
        return None

    try:
        if info["source"] == "mricrogl":
            path = _get_mricrogl_atlas_path(atlas_id)
            if not path:
                return None
            img = _load_atlas_img(path)
            labels = _get_mricrogl_labels(atlas_id)
            return _build_atlas_volume(img, labels, atlas_id)

        elif info["source"] == "harvard_oxford":
            # Fully offline: bundled NIfTI + static labels. Fall back to the
            # nilearn fetcher only if the bundled file is somehow missing.
            path = _get_bundled_atlas_path("harvard_oxford")
            if path:
                img = _load_atlas_img(path)
            else:
                from nilearn.datasets import fetch_atlas_harvard_oxford
                img = _load_atlas_img(fetch_atlas_harvard_oxford("cort-maxprob-thr25-2mm").maps)
            return _build_atlas_volume(img, _harvard_oxford_label_map(), atlas_id)

        elif info["source"] == "nilearn":
            if atlas_id == "destrieux":
                from nilearn.datasets import fetch_atlas_destrieux_2009
                atlas = fetch_atlas_destrieux_2009()
                img = _load_atlas_img(atlas.maps)
                labels = []
                for i, name in enumerate(atlas.labels):
                    n = name.decode() if isinstance(name, bytes) else str(name)
                    if n != "Background":
                        labels.append({"index": i, "name": n})
                return _build_atlas_volume(img, labels, atlas_id)

    except Exception as e:
        logger.error(f"Failed to load atlas volume for {atlas_id}: {e}", exc_info=True)
    return None


def get_atlas_nifti_path(atlas_id: str, cache_dir) -> str | None:
    """Get atlas NIfTI file path for direct serving."""
    import nibabel as nib
    cache_dir = Path(cache_dir)

    info = ATLAS_REGISTRY.get(atlas_id)
    if not info:
        return None

    if info["source"] == "mricrogl":
        path = _get_mricrogl_atlas_path(atlas_id)
        return str(path) if path else None

    if info["source"] == "harvard_oxford":
        # Serve the bundled NIfTI directly (offline-first).
        path = _get_bundled_atlas_path("harvard_oxford")
        if path:
            return str(path)
        # else fall through to the nilearn fetch + cache path below.

    # Nilearn atlases — cache as .nii.gz
    cached = cache_dir / f"{atlas_id}.nii.gz"
    if cached.exists():
        return str(cached)

    try:
        img = None
        if atlas_id == "harvard_oxford":
            from nilearn.datasets import fetch_atlas_harvard_oxford
            img = _load_atlas_img(fetch_atlas_harvard_oxford("cort-maxprob-thr25-2mm").maps)
        elif atlas_id == "destrieux":
            from nilearn.datasets import fetch_atlas_destrieux_2009
            img = _load_atlas_img(fetch_atlas_destrieux_2009().maps)

        if img is None:
            return None

        cached.parent.mkdir(parents=True, exist_ok=True)
        nib.save(img, str(cached))
        return str(cached)
    except Exception as e:
        logger.error(f"Failed to cache atlas NIfTI for {atlas_id}: {e}", exc_info=True)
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
            # Static, offline label map (no nilearn fetch).
            return _harvard_oxford_label_map()
        elif atlas_id == "destrieux":
            from nilearn.datasets import fetch_atlas_destrieux_2009
            atlas = fetch_atlas_destrieux_2009()
            return [
                {"index": i, "name": name.decode() if isinstance(name, bytes) else str(name)}
                for i, name in enumerate(atlas.labels)
                if name not in (b"Background", "Background")
            ]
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


def get_region_at_coordinate(atlas_id: str, x: float, y: float, z: float) -> dict | None:
    """Find brain region at given MNI coordinates using atlas volume."""
    try:
        import nibabel as nib

        info = ATLAS_REGISTRY.get(atlas_id)
        if not info:
            return None

        # Get the atlas NIfTI
        if info["source"] == "mricrogl":
            path = _get_mricrogl_atlas_path(atlas_id)
        else:
            path = get_atlas_nifti_path(atlas_id, ATLAS_CACHE_DIR)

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
