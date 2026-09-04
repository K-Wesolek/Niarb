"""
Export brain data from NIfTI/nilearn to JSON for Unity consumption.
Generates: brain mesh, atlas regions (ROI coordinates), connectivity matrices.

Usage:
    python export_brain_data.py --output ./Assets/Resources/
    python export_brain_data.py --nifti path/to/fmri.nii.gz --output ./Assets/Resources/
"""
import argparse
import json
import logging
import sys
from pathlib import Path

import numpy as np

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
logger = logging.getLogger(__name__)


def export_brain_mesh(output_dir: Path, resolution: str = "low"):
    """Export fsaverage brain surface mesh as JSON for Unity import.

    Exports vertices, normals, and triangle indices.
    Resolution: 'low' (~10k verts), 'medium' (~40k), 'high' (~160k)
    """
    logger.info("Exporting brain surface mesh...")
    try:
        from nilearn import datasets, surface

        fsaverage = datasets.fetch_surf_fsaverage(mesh=f"fsaverage{'5' if resolution == 'low' else ''}")

        mesh_data = {"hemispheres": []}
        for hemi_name, mesh_key in [("left", "pial_left"), ("right", "pial_right")]:
            coords, faces = surface.load_surf_mesh(fsaverage[mesh_key])

            mesh_data["hemispheres"].append({
                "name": hemi_name,
                "vertices": coords.tolist(),
                "normals": _compute_normals(coords, faces).tolist(),
                "triangles": faces.flatten().tolist(),
                "vertex_count": len(coords),
                "triangle_count": len(faces),
            })
            logger.info(f"  {hemi_name}: {len(coords)} vertices, {len(faces)} triangles")

        out_path = output_dir / "brain_mesh.json"
        with open(out_path, "w") as f:
            json.dump(mesh_data, f)
        logger.info(f"  Saved: {out_path} ({out_path.stat().st_size / 1024:.0f} KB)")
        return mesh_data

    except ImportError:
        logger.error("nilearn not installed. Run: pip install nilearn")
        return None


def export_atlas_regions(output_dir: Path, atlas_id: str = "aal"):
    """Export atlas ROI regions with coordinates for Unity sphere placement."""
    logger.info(f"Exporting atlas regions ({atlas_id})...")
    try:
        if atlas_id == "aal":
            from nilearn.datasets import fetch_atlas_aal
            atlas = fetch_atlas_aal()
            import nibabel as nib

            img = nib.load(atlas.maps) if isinstance(atlas.maps, str) else atlas.maps
            data = np.asarray(img.dataobj)
            affine = img.affine

            regions = []
            for idx_str, name in zip(atlas.indices, atlas.labels):
                idx = int(idx_str)
                mask = data == idx
                if not mask.any():
                    continue
                # Compute center of mass in MNI coordinates
                voxel_coords = np.array(np.where(mask)).T
                center_voxel = voxel_coords.mean(axis=0)
                center_mni = nib.affines.apply_affine(affine, center_voxel)

                regions.append({
                    "id": idx,
                    "name": name,
                    "coordinates": center_mni.tolist(),
                    "hemisphere": "left" if center_mni[0] < 0 else "right",
                    "voxel_count": int(mask.sum()),
                    "lobe": _classify_lobe(name),
                })

            logger.info(f"  Found {len(regions)} regions")

        else:
            logger.warning(f"Atlas {atlas_id} not yet supported, using AAL")
            return export_atlas_regions(output_dir, "aal")

        result = {"atlas_id": atlas_id, "regions": regions}
        out_path = output_dir / f"atlas_{atlas_id}.json"
        with open(out_path, "w") as f:
            json.dump(result, f, indent=2)
        logger.info(f"  Saved: {out_path}")
        return result

    except ImportError:
        logger.error("nilearn/nibabel not installed.")
        return None


def export_connectivity(output_dir: Path, nifti_path: str = None, atlas_id: str = "aal"):
    """Compute and export functional connectivity matrix from fMRI data.

    If no NIfTI provided, generates a synthetic connectivity matrix
    based on known brain networks for demonstration purposes.
    """
    logger.info("Computing connectivity matrix...")

    if nifti_path:
        try:
            import nibabel as nib
            from nilearn import datasets, image
            from nilearn.connectome import ConnectivityMeasure
            from nilearn.maskers import NiftiLabelsMasker

            if atlas_id == "aal":
                atlas = datasets.fetch_atlas_aal()
                atlas_img = nib.load(atlas.maps) if isinstance(atlas.maps, str) else atlas.maps
            else:
                raise ValueError(f"Unsupported atlas: {atlas_id}")

            # Extract time series per region
            masker = NiftiLabelsMasker(labels_img=atlas_img, standardize=True)
            time_series = masker.fit_transform(nifti_path)

            # Compute correlation-based connectivity
            conn_measure = ConnectivityMeasure(kind="correlation")
            conn_matrix = conn_measure.fit_transform([time_series])[0]

            labels = list(atlas.labels)
            n_regions = len(labels)

            logger.info(f"  Computed {n_regions}x{n_regions} connectivity matrix from fMRI")

        except Exception as e:
            logger.error(f"  Failed to compute connectivity: {e}")
            logger.info("  Falling back to synthetic connectivity")
            nifti_path = None

    if not nifti_path:
        # Generate synthetic connectivity based on known networks
        n_regions = 90  # AAL has ~90 cortical regions
        conn_matrix = _generate_synthetic_connectivity(n_regions)
        labels = [f"Region_{i}" for i in range(n_regions)]
        try:
            from nilearn.datasets import fetch_atlas_aal
            atlas = fetch_atlas_aal()
            labels = list(atlas.labels)[:n_regions]
        except ImportError:
            pass
        logger.info(f"  Generated synthetic {n_regions}x{n_regions} connectivity")

    # Build edge list (only significant connections)
    edges = []
    threshold = 0.3
    for i in range(len(conn_matrix)):
        for j in range(i + 1, len(conn_matrix)):
            w = float(conn_matrix[i][j])
            if abs(w) > threshold:
                edges.append({
                    "from": i,
                    "to": j,
                    "weight": round(w, 4),
                })

    result = {
        "n_regions": len(conn_matrix),
        "labels": labels[:len(conn_matrix)],
        "matrix": conn_matrix.tolist(),
        "edges": edges,
        "threshold": threshold,
    }

    out_path = output_dir / "connectivity.json"
    with open(out_path, "w") as f:
        json.dump(result, f)
    logger.info(f"  Saved: {out_path} ({len(edges)} edges above threshold)")
    return result


def export_network_presets(output_dir: Path):
    """Export predefined brain network definitions for educational mode."""
    logger.info("Exporting network presets...")

    networks = {
        "default_mode": {
            "name": "Default Mode Network",
            "description": "Active during rest and self-referential thought. Includes medial prefrontal cortex, posterior cingulate, and hippocampus.",
            "color": [0.38, 0.60, 0.93],  # Blue
            "regions": ["Frontal_Sup_Medial_L", "Frontal_Sup_Medial_R", "Cingulum_Post_L", "Cingulum_Post_R",
                        "Precuneus_L", "Precuneus_R", "Angular_L", "Angular_R",
                        "Hippocampus_L", "Hippocampus_R", "Temporal_Mid_L", "Temporal_Mid_R"],
        },
        "motor": {
            "name": "Motor Network",
            "description": "Controls voluntary movement. Includes primary motor cortex, supplementary motor area, and cerebellum.",
            "color": [0.93, 0.26, 0.26],  # Red
            "regions": ["Precentral_L", "Precentral_R", "Supp_Motor_Area_L", "Supp_Motor_Area_R",
                        "Postcentral_L", "Postcentral_R", "Paracentral_Lobule_L", "Paracentral_Lobule_R",
                        "Cerebelum_4_5_L", "Cerebelum_4_5_R", "Putamen_L", "Putamen_R", "Thalamus_L", "Thalamus_R"],
        },
        "language": {
            "name": "Language Network",
            "description": "Processes speech and language. Centered on Broca's area (frontal) and Wernicke's area (temporal).",
            "color": [0.98, 0.73, 0.01],  # Yellow
            "regions": ["Frontal_Inf_Oper_L", "Frontal_Inf_Tri_L", "Temporal_Sup_L",
                        "Temporal_Mid_L", "SupraMarginal_L", "Angular_L"],
        },
        "visual": {
            "name": "Visual Network",
            "description": "Processes visual information from the eyes to the visual cortex in the occipital lobe.",
            "color": [0.18, 0.80, 0.44],  # Green
            "regions": ["Calcarine_L", "Calcarine_R", "Cuneus_L", "Cuneus_R",
                        "Lingual_L", "Lingual_R", "Occipital_Sup_L", "Occipital_Sup_R",
                        "Occipital_Mid_L", "Occipital_Mid_R", "Fusiform_L", "Fusiform_R"],
        },
        "salience": {
            "name": "Salience Network",
            "description": "Detects important events and switches between other networks. Centered on anterior insula and anterior cingulate.",
            "color": [0.73, 0.33, 0.83],  # Purple
            "regions": ["Cingulum_Ant_L", "Cingulum_Ant_R", "Insula_L", "Insula_R",
                        "Frontal_Inf_Oper_R", "Supp_Motor_Area_L", "Supp_Motor_Area_R"],
        },
    }

    out_path = output_dir / "network_presets.json"
    with open(out_path, "w") as f:
        json.dump(networks, f, indent=2)
    logger.info(f"  Saved: {out_path} ({len(networks)} networks)")
    return networks


# ===== Helpers =====

def _compute_normals(vertices: np.ndarray, faces: np.ndarray) -> np.ndarray:
    """Compute per-vertex normals from mesh."""
    normals = np.zeros_like(vertices)
    for face in faces:
        v0, v1, v2 = vertices[face[0]], vertices[face[1]], vertices[face[2]]
        n = np.cross(v1 - v0, v2 - v0)
        norm = np.linalg.norm(n)
        if norm > 0:
            n /= norm
        normals[face[0]] += n
        normals[face[1]] += n
        normals[face[2]] += n
    norms = np.linalg.norm(normals, axis=1, keepdims=True)
    norms[norms == 0] = 1
    return normals / norms


def _classify_lobe(region_name: str) -> str:
    """Classify AAL region into brain lobe."""
    name = region_name.lower()
    if any(w in name for w in ["frontal", "precentral", "supp_motor", "rolandic", "olfactory", "rectus"]):
        return "frontal"
    if any(w in name for w in ["temporal", "heschl", "fusiform"]):
        return "temporal"
    if any(w in name for w in ["parietal", "postcentral", "supramarginal", "angular", "precuneus"]):
        return "parietal"
    if any(w in name for w in ["occipital", "calcarine", "cuneus", "lingual"]):
        return "occipital"
    if any(w in name for w in ["cingulum", "hippocampus", "parahippocampal", "amygdala", "insula"]):
        return "limbic"
    if any(w in name for w in ["caudate", "putamen", "pallidum", "thalamus"]):
        return "subcortical"
    if "cerebelum" in name or "vermis" in name:
        return "cerebellum"
    return "other"


def _generate_synthetic_connectivity(n: int) -> np.ndarray:
    """Generate a realistic-looking connectivity matrix with known network structure."""
    np.random.seed(42)
    # Base: weak random connectivity
    matrix = np.random.uniform(-0.1, 0.2, (n, n))
    matrix = (matrix + matrix.T) / 2
    np.fill_diagonal(matrix, 1.0)

    # Boost within-network connectivity
    networks = [
        list(range(0, 12)),   # Frontal
        list(range(12, 20)),  # Temporal
        list(range(20, 30)),  # Parietal
        list(range(30, 40)),  # Occipital
        list(range(40, 55)),  # Limbic
        list(range(55, 65)),  # Subcortical
        list(range(65, min(n, 90))),  # Cerebellum
    ]
    for net in networks:
        for i in net:
            for j in net:
                if i < n and j < n and i != j:
                    matrix[i][j] += np.random.uniform(0.3, 0.6)

    # Clamp to [-1, 1]
    matrix = np.clip(matrix, -1, 1)
    return matrix


# ===== CLI =====

def main():
    parser = argparse.ArgumentParser(description="Export brain data for Unity")
    parser.add_argument("--output", type=str, default="./Assets/Resources/", help="Output directory")
    parser.add_argument("--nifti", type=str, default=None, help="fMRI NIfTI file for real connectivity")
    parser.add_argument("--atlas", type=str, default="aal", help="Atlas to use (aal)")
    parser.add_argument("--resolution", type=str, default="low", choices=["low", "medium", "high"])
    args = parser.parse_args()

    output_dir = Path(args.output)
    output_dir.mkdir(parents=True, exist_ok=True)

    export_brain_mesh(output_dir, args.resolution)
    export_atlas_regions(output_dir, args.atlas)
    export_connectivity(output_dir, args.nifti, args.atlas)
    export_network_presets(output_dir)

    logger.info("All exports complete!")


if __name__ == "__main__":
    main()
