"""
Modality detection from NIfTI headers (WP3 STEP 1).

Reads only the nibabel header / shape — never loads the full voxel array —
so it is cheap and safe to call on every input before a run.

Rules:
  * ndim == 4 and last dim > 1            -> "fmri_4d"
  * 3D, or 4D with a trailing dim of 1    -> "structural"
  * unreadable / unparseable header       -> "unknown" (with a note)

All numpy scalars are cast to native Python types (int/float) so the
result is directly JSON-serializable — WP1 saw a 500 from leaking
np.float32 into a response, so this module is strict about that.
"""
from __future__ import annotations

import logging

import nibabel as nib

logger = logging.getLogger("neurovis.preprocessing_meta.detect")

# Default TR (seconds) assumed for 4D data whose header carries no usable
# temporal zoom. Mirrors the fallback already used in preprocessing.py.
DEFAULT_TR_S = 2.0


def _f(v) -> float:
    """Cast any numpy/native scalar to a plain Python float."""
    return float(v)


def _i(v) -> int:
    """Cast any numpy/native scalar to a plain Python int."""
    return int(v)


def detect_modality(file_path: str) -> dict:
    """Detect the modality of a NIfTI file from its header only.

    Returns a JSON-serializable dict::

        {
          "modality": "structural" | "fmri_4d" | "unknown",
          "is_4d": bool,
          "n_timepoints": int,        # 1 for 3D / squeezed 4D
          "shape": [int, ...],
          "voxel_size": [float, ...], # spatial zooms (mm)
          "tr_s": float | None,       # only for fmri_4d
          "notes": str
        }

    Never raises — an unreadable file yields modality "unknown".
    """
    notes: list[str] = []

    try:
        img = nib.load(str(file_path))
        header = img.header
        shape = tuple(int(s) for s in img.shape)
        zooms = tuple(_f(z) for z in header.get_zooms())
    except Exception as e:  # unreadable / not a NIfTI / corrupt
        logger.warning("detect_modality: could not read %s: %s", file_path, e)
        return {
            "modality": "unknown",
            "is_4d": False,
            "n_timepoints": 1,
            "shape": [],
            "voxel_size": [],
            "tr_s": None,
            "notes": f"Unreadable image header: {e}",
        }

    ndim = len(shape)
    n_timepoints = _i(shape[3]) if ndim >= 4 else 1
    spatial_zooms = [_f(z) for z in zooms[:3]] if zooms else []
    shape_list = [_i(s) for s in shape]

    # --- 4D fMRI ---------------------------------------------------------
    if ndim == 4 and n_timepoints > 1:
        tr_s = None
        if len(zooms) > 3 and zooms[3] and _f(zooms[3]) > 0:
            tr_s = _f(zooms[3])
        else:
            # Fall back to pixdim[4] if get_zooms() did not surface it.
            try:
                pixdim_t = _f(header["pixdim"][4])
            except Exception:
                pixdim_t = 0.0
            if pixdim_t > 0:
                tr_s = pixdim_t
                notes.append("TR read from header pixdim[4].")
            else:
                tr_s = DEFAULT_TR_S
                notes.append(
                    f"No TR in header; assuming default TR={DEFAULT_TR_S}s."
                )
        return {
            "modality": "fmri_4d",
            "is_4d": True,
            "n_timepoints": n_timepoints,
            "shape": shape_list,
            "voxel_size": spatial_zooms,
            "tr_s": tr_s,
            "notes": " ".join(notes).strip(),
        }

    # --- 3D structural (or 4D squeezed to a single volume) ---------------
    if ndim == 4 and n_timepoints == 1:
        notes.append("4D image with a single volume treated as structural.")
    elif ndim < 3:
        notes.append(f"Unusual {ndim}D image treated as structural.")
    return {
        "modality": "structural",
        "is_4d": False,
        "n_timepoints": 1,
        "shape": shape_list,
        "voxel_size": spatial_zooms,
        "tr_s": None,
        "notes": " ".join(notes).strip(),
    }
