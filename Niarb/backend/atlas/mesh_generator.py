"""
Brain mesh generator using fsaverage cortical surface from nilearn/FreeSurfer.
Generates a real brain surface mesh with atlas-based region labels for 3D visualization.
"""
import logging
from functools import lru_cache

import numpy as np

logger = logging.getLogger("niarb.mesh")


@lru_cache(maxsize=4)
def generate_brain_mesh(atlas_id: str = "aal") -> dict:
    """Generate a brain surface mesh from fsaverage with atlas region labels.

    Uses nilearn's fsaverage5 pial surface (~10k vertices per hemisphere)
    for a realistic cortical mesh, then labels vertices using atlas data.
    """
    try:
        return _generate_fsaverage_mesh(atlas_id)
    except Exception as e:
        logger.warning(f"fsaverage mesh failed: {e}, trying marching cubes fallback")
        return _generate_marching_cubes_mesh(atlas_id)


def _generate_fsaverage_mesh(atlas_id: str) -> dict:
    """Load the bundled fsaverage5 pial surface and combine hemispheres.

    Uses the offline backend-bundled fsaverage5 pial GIFTI surfaces
    (backend/data/surfaces/) so this works with no network access and
    always produces a real cortical mesh with triangular faces.
    """
    from .offline_assets import load_fsaverage5_pial

    surfaces = load_fsaverage5_pial()
    if surfaces is None:
        raise RuntimeError(
            "Bundled fsaverage5 pial surfaces are missing under "
            "backend/data/surfaces/. Cannot build cortical mesh from surface."
        )

    lh_coords, lh_faces = surfaces["left"]
    rh_coords, rh_faces = surfaces["right"]

    # Combine hemispheres — offset right hemisphere face indices
    n_lh_verts = len(lh_coords)
    rh_faces_offset = rh_faces + n_lh_verts

    all_verts = np.vstack([lh_coords, rh_coords]).astype(np.float32)
    all_faces = np.vstack([lh_faces, rh_faces_offset]).astype(np.int32)

    # Label vertices with atlas regions
    vertex_regions, region_info = _label_vertices(all_verts, atlas_id)

    return {
        "vertices": all_verts.flatten().tolist(),
        "faces": all_faces.flatten().tolist(),
        "vertex_regions": vertex_regions.tolist(),
        "regions": region_info,
    }


def _generate_marching_cubes_mesh(atlas_id: str) -> dict:
    """Fallback: generate mesh from MNI152 template using marching cubes.

    Uses the offline backend-bundled MNI152 2mm template
    (backend/data/templates/) so this works with no network access.
    """
    from .offline_assets import load_mni152_template

    template = load_mni152_template(resolution=2)
    data = np.asarray(template.dataobj, dtype=np.float32)
    affine = template.affine

    try:
        from skimage.measure import marching_cubes
        from scipy.ndimage import gaussian_filter
    except ImportError:
        return _generate_point_cloud(data, affine, atlas_id)

    smoothed = gaussian_filter(data, sigma=2.0)
    brain_voxels = smoothed[smoothed > 0]
    if len(brain_voxels) == 0:
        raise ValueError("Template appears to be empty")
    # Use a high threshold (65th percentile) to extract brain cortex surface
    # rather than the full head with skull/skin (which happens at 25th percentile)
    threshold = np.percentile(brain_voxels, 65)

    verts, faces, _, _ = marching_cubes(smoothed, level=threshold, step_size=1)

    # Transform to MNI coordinates
    ones = np.ones((verts.shape[0], 1))
    verts_homo = np.hstack([verts, ones])
    mni_verts = (affine @ verts_homo.T).T[:, :3].astype(np.float32)

    # Decimate if too many vertices
    if len(mni_verts) > 60000:
        keep_ratio = 50000 / len(mni_verts)
        keep_mask = np.random.random(len(mni_verts)) < keep_ratio
        old_to_new = np.full(len(mni_verts), -1, dtype=np.int32)
        new_idx = 0
        for i in range(len(keep_mask)):
            if keep_mask[i]:
                old_to_new[i] = new_idx
                new_idx += 1
        mni_verts = mni_verts[keep_mask]
        new_faces = []
        for face in faces:
            mapped = [old_to_new[v] for v in face]
            if all(m >= 0 for m in mapped):
                new_faces.append(mapped)
        faces = np.array(new_faces, dtype=np.int32) if new_faces else np.zeros((0, 3), dtype=np.int32)

    vertex_regions, region_info = _label_vertices(mni_verts, atlas_id)

    return {
        "vertices": mni_verts.flatten().tolist(),
        "faces": faces.flatten().tolist(),
        "vertex_regions": vertex_regions.tolist(),
        "regions": region_info,
    }


def _label_vertices(mni_verts: np.ndarray, atlas_id: str) -> tuple:
    """Assign atlas region labels to each vertex using the atlas NIfTI volume."""
    from .manager import AAL_REGIONS

    vertex_regions = np.zeros(len(mni_verts), dtype=np.int32)

    # Try precise volume-based labeling first
    try:
        if atlas_id == "aal":
            import nibabel as nib
            from .manager import get_atlas_nifti_path, ATLAS_CACHE_DIR
            aal_path = get_atlas_nifti_path("aal", ATLAS_CACHE_DIR)
            if not aal_path:
                raise RuntimeError("Bundled AAL atlas NIfTI unavailable for vertex labeling")
            img = nib.load(str(aal_path))
            atlas_data = np.asarray(img.dataobj, dtype=np.int16)
            inv_affine = np.linalg.inv(img.affine)

            ones = np.ones((mni_verts.shape[0], 1))
            verts_homo = np.hstack([mni_verts, ones])
            voxel_coords = (inv_affine @ verts_homo.T).T[:, :3].astype(int)

            for i, vc in enumerate(voxel_coords):
                x, y, z = vc
                if 0 <= x < atlas_data.shape[0] and 0 <= y < atlas_data.shape[1] and 0 <= z < atlas_data.shape[2]:
                    vertex_regions[i] = int(atlas_data[x, y, z])

            # For surface vertices that fall outside the atlas volume, use nearest centroid
            unlabeled = vertex_regions == 0
            if np.any(unlabeled):
                region_coords = np.array([r["coordinates"] for r in AAL_REGIONS], dtype=np.float32)
                region_ids = np.array([r["id"] for r in AAL_REGIONS], dtype=np.int32)
                unlabeled_verts = mni_verts[unlabeled]
                for j, vert in enumerate(unlabeled_verts):
                    dists = np.linalg.norm(region_coords - vert, axis=1)
                    min_idx = np.argmin(dists)
                    if dists[min_idx] < 20:  # within 20mm
                        idx = np.where(unlabeled)[0][j]
                        vertex_regions[idx] = region_ids[min_idx]

            region_info = [
                {
                    "id": r["id"],
                    "name": r["name"],
                    "description": r["description"],
                    "hemisphere": r["hemisphere"],
                    "abbreviation": r.get("abbreviation", r["name"][:5]),
                    "coordinates": r["coordinates"],
                }
                for r in AAL_REGIONS
            ]
            return vertex_regions, region_info

    except Exception as e:
        logger.warning(f"Volume-based labeling failed: {e}")

    # Fallback: nearest-neighbor to AAL centroids
    region_coords = np.array([r["coordinates"] for r in AAL_REGIONS], dtype=np.float32)
    region_ids = np.array([r["id"] for r in AAL_REGIONS], dtype=np.int32)

    for i, vert in enumerate(mni_verts):
        dists = np.linalg.norm(region_coords - vert, axis=1)
        min_idx = np.argmin(dists)
        if dists[min_idx] < 25:
            vertex_regions[i] = region_ids[min_idx]

    region_info = [
        {
            "id": r["id"],
            "name": r["name"],
            "description": r["description"],
            "hemisphere": r["hemisphere"],
            "abbreviation": r.get("abbreviation", r["name"][:5]),
            "coordinates": r["coordinates"],
        }
        for r in AAL_REGIONS
    ]

    return vertex_regions, region_info


def _generate_point_cloud(data, affine, atlas_id):
    """Last resort fallback: boundary voxel point cloud."""
    from .manager import AAL_REGIONS

    threshold = np.percentile(data[data > 0], 25) if data.max() > 0 else 0
    vertices = []
    step = 3

    for z in range(1, data.shape[2] - 1, step):
        for y in range(1, data.shape[1] - 1, step):
            for x in range(1, data.shape[0] - 1, step):
                val = data[x, y, z]
                if val <= threshold:
                    continue
                neighbors = [
                    data[x+1, y, z], data[x-1, y, z],
                    data[x, y+1, z], data[x, y-1, z],
                    data[x, y, z+1], data[x, y, z-1],
                ]
                if any(n <= threshold for n in neighbors):
                    mni = affine @ np.array([x, y, z, 1])
                    vertices.append(mni[:3])

    mni_verts = np.array(vertices, dtype=np.float32)
    vertex_regions = np.zeros(len(mni_verts), dtype=np.int32)
    region_coords = np.array([r["coordinates"] for r in AAL_REGIONS], dtype=np.float32)
    region_ids = np.array([r["id"] for r in AAL_REGIONS], dtype=np.int32)

    for i, vert in enumerate(mni_verts):
        dists = np.linalg.norm(region_coords - vert, axis=1)
        min_idx = np.argmin(dists)
        if dists[min_idx] < 25:
            vertex_regions[i] = region_ids[min_idx]

    region_info = [
        {"id": r["id"], "name": r["name"], "description": r["description"], "hemisphere": r["hemisphere"]}
        for r in AAL_REGIONS
    ]

    return {
        "vertices": mni_verts.flatten().tolist(),
        "faces": [],
        "vertex_regions": vertex_regions.tolist(),
        "regions": region_info,
    }
