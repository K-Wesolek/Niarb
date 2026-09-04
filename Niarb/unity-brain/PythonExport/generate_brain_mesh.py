"""
Procedural brain mesh generator — builds a realistic brain shape from scratch.
No external dependencies beyond numpy. Generates JSON for Unity import.

This creates a brain-like mesh by deforming a sphere with:
  1. Ellipsoidal scaling for overall brain shape
  2. Hemisphere separation (longitudinal fissure)
  3. Multi-frequency noise for gyri/sulci folding
  4. Frontal/occipital asymmetry
  5. Temporal lobe bulge

Usage:
    python generate_brain_mesh.py --output ./Assets/Resources/brain_mesh.json
    python generate_brain_mesh.py --resolution high --output brain.json
"""
import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np


def _ico_sphere(subdivisions: int = 4) -> tuple[np.ndarray, np.ndarray]:
    """Generate an icosphere (subdivided icosahedron) for a smooth base mesh."""
    # Golden ratio
    t = (1.0 + math.sqrt(5.0)) / 2.0

    # 12 vertices of icosahedron
    verts = np.array([
        [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
        [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
        [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ], dtype=np.float64)

    # Normalize to unit sphere
    norms = np.linalg.norm(verts, axis=1, keepdims=True)
    verts /= norms

    # 20 triangular faces
    faces = np.array([
        [0,11,5], [0,5,1], [0,1,7], [0,7,10], [0,10,11],
        [1,5,9], [5,11,4], [11,10,2], [10,7,6], [7,1,8],
        [3,9,4], [3,4,2], [3,2,6], [3,6,8], [3,8,9],
        [4,9,5], [2,4,11], [6,2,10], [8,6,7], [9,8,1],
    ], dtype=np.int32)

    # Subdivide
    for _ in range(subdivisions):
        edge_midpoints = {}
        new_faces = []

        def get_midpoint(i1, i2):
            key = (min(i1, i2), max(i1, i2))
            if key in edge_midpoints:
                return edge_midpoints[key]
            mid = (verts[i1] + verts[i2]) / 2.0
            mid /= np.linalg.norm(mid)
            idx = len(verts)
            # Use vstack to grow
            nonlocal verts
            verts = np.vstack([verts, mid.reshape(1, 3)])
            edge_midpoints[key] = idx
            return idx

        for f in faces:
            a, b, c = f
            ab = get_midpoint(a, b)
            bc = get_midpoint(b, c)
            ca = get_midpoint(c, a)
            new_faces.extend([
                [a, ab, ca],
                [b, bc, ab],
                [c, ca, bc],
                [ab, bc, ca],
            ])

        faces = np.array(new_faces, dtype=np.int32)

    return verts, faces


def _simplex_noise_3d(x: float, y: float, z: float, seed: int = 0) -> float:
    """Simple 3D noise function (hash-based, not true simplex but good enough)."""
    def _hash(n: int) -> float:
        n = (n << 13) ^ n
        return 1.0 - ((n * (n * n * 15731 + 789221) + 1376312589) & 0x7fffffff) / 1073741824.0

    ix, iy, iz = int(math.floor(x)), int(math.floor(y)), int(math.floor(z))
    fx, fy, fz = x - ix, y - iy, z - iz

    # Smoothstep
    ux = fx * fx * (3 - 2 * fx)
    uy = fy * fy * (3 - 2 * fy)
    uz = fz * fz * (3 - 2 * fz)

    n = seed
    def val(dx, dy, dz):
        return _hash((ix + dx) * 1619 + (iy + dy) * 31337 + (iz + dz) * 6971 + n)

    # Trilinear interpolation
    return (
        val(0,0,0) * (1-ux)*(1-uy)*(1-uz) +
        val(1,0,0) * ux*(1-uy)*(1-uz) +
        val(0,1,0) * (1-ux)*uy*(1-uz) +
        val(1,1,0) * ux*uy*(1-uz) +
        val(0,0,1) * (1-ux)*(1-uy)*uz +
        val(1,0,1) * ux*(1-uy)*uz +
        val(0,1,1) * (1-ux)*uy*uz +
        val(1,1,1) * ux*uy*uz
    )


def generate_brain_mesh(
    subdivisions: int = 5,
    scale: tuple[float, float, float] = (70.0, 85.0, 60.0),
    gyri_amplitude: float = 3.5,
    seed: int = 42,
) -> dict:
    """Generate a procedural brain mesh.

    Args:
        subdivisions: Icosphere subdivisions (3=low, 4=medium, 5=high quality)
        scale: Brain dimensions in mm (X=lateral, Y=anterior-posterior, Z=superior-inferior)
        gyri_amplitude: How pronounced the gyri/sulci folds are

    Returns:
        Dict with 'hemispheres' list, each containing vertices/normals/triangles
    """
    print(f"Generating brain mesh (subdivisions={subdivisions})...")
    verts, faces = _ico_sphere(subdivisions)
    n_verts = len(verts)
    print(f"  Base sphere: {n_verts} vertices, {len(faces)} triangles")

    # Scale to brain shape (ellipsoid)
    sx, sy, sz = scale
    scaled = verts.copy()
    scaled[:, 0] *= sx  # lateral (left-right)
    scaled[:, 1] *= sy  # anterior-posterior
    scaled[:, 2] *= sz  # superior-inferior

    # Apply brain-like deformations
    for i in range(n_verts):
        x, y, z = scaled[i]
        ox, oy, oz = verts[i]  # unit sphere coords

        # 1. Frontal lobe is wider and more convex
        frontal = max(0, oy / sy)  # positive Y = anterior
        x *= 1.0 + frontal * 0.08

        # 2. Occipital narrowing
        occipital = max(0, -oy / sy)
        x *= 1.0 - occipital * 0.12

        # 3. Temporal lobe bulge (lower lateral)
        if oz < 0 and abs(ox) > sx * 0.3:
            temporal_factor = max(0, -oz / sz) * max(0, (abs(ox) / sx - 0.3) / 0.7)
            y += temporal_factor * 12.0  # push temporal poles forward
            z -= temporal_factor * 5.0   # push down

        # 4. Longitudinal fissure (gap between hemispheres at midline)
        midline_dist = abs(ox) / sx
        if midline_dist < 0.15:
            # Depress the top near midline
            fissure_depth = (1 - midline_dist / 0.15) * 4.0
            if oz > 0:  # only on top
                z -= fissure_depth * (oz / sz)

        # 5. Central sulcus (approximate — diagonal groove)
        cs_y = -5 + abs(ox) * 0.1
        cs_dist = abs(oy - cs_y) / sy
        if cs_dist < 0.05 and oz > 10:
            z -= (1 - cs_dist / 0.05) * 2.0

        # 6. Multi-frequency gyri/sulci folding
        freq1 = _simplex_noise_3d(ox * 4.5, oy * 4.5, oz * 4.5, seed) * gyri_amplitude
        freq2 = _simplex_noise_3d(ox * 8.0 + 10, oy * 8.0, oz * 8.0, seed + 1) * gyri_amplitude * 0.5
        freq3 = _simplex_noise_3d(ox * 14.0 + 20, oy * 14.0, oz * 14.0, seed + 2) * gyri_amplitude * 0.25

        # Apply noise along surface normal direction
        normal = verts[i]  # unit sphere normal
        displacement = freq1 + freq2 + freq3
        x += normal[0] * displacement
        y += normal[1] * displacement
        z += normal[2] * displacement

        # 7. Flatten bottom (ventral surface)
        if z < -sz * 0.7:
            z = -sz * 0.7 + (z + sz * 0.7) * 0.3

        scaled[i] = [x, y, z]

    # Split into hemispheres
    hemispheres = []
    for hemi_name, sign in [("left", -1), ("right", 1)]:
        # Select vertices on this side (with small overlap at midline)
        mask = (scaled[:, 0] * sign >= -2.0)
        old_to_new = {}
        new_verts = []
        for i, m in enumerate(mask):
            if m:
                old_to_new[i] = len(new_verts)
                new_verts.append(scaled[i].tolist())

        # Remap faces
        new_faces = []
        for f in faces:
            if f[0] in old_to_new and f[1] in old_to_new and f[2] in old_to_new:
                new_faces.extend([old_to_new[f[0]], old_to_new[f[1]], old_to_new[f[2]]])

        # Compute normals
        hemi_verts = np.array(new_verts)
        hemi_tris = np.array(new_faces).reshape(-1, 3)
        normals = _compute_normals_np(hemi_verts, hemi_tris)

        hemispheres.append({
            "name": hemi_name,
            "vertices": hemi_verts.flatten().tolist(),
            "normals": normals.flatten().tolist(),
            "triangles": new_faces,
            "vertex_count": len(new_verts),
            "triangle_count": len(hemi_tris),
        })
        print(f"  {hemi_name}: {len(new_verts)} vertices, {len(hemi_tris)} triangles")

    return {"hemispheres": hemispheres}


def _compute_normals_np(vertices: np.ndarray, faces: np.ndarray) -> np.ndarray:
    """Compute per-vertex normals from faces."""
    normals = np.zeros_like(vertices)
    for f in faces:
        v0, v1, v2 = vertices[f[0]], vertices[f[1]], vertices[f[2]]
        edge1 = v1 - v0
        edge2 = v2 - v0
        face_normal = np.cross(edge1, edge2)
        normals[f[0]] += face_normal
        normals[f[1]] += face_normal
        normals[f[2]] += face_normal

    # Normalize
    lengths = np.linalg.norm(normals, axis=1, keepdims=True)
    lengths[lengths == 0] = 1
    normals /= lengths
    return normals


def main():
    parser = argparse.ArgumentParser(description="Generate procedural brain mesh for Unity")
    parser.add_argument("--output", "-o", default="./Assets/Resources/brain_mesh.json",
                        help="Output JSON file path")
    parser.add_argument("--resolution", "-r", choices=["low", "medium", "high"], default="medium",
                        help="Mesh resolution: low (~2.5k), medium (~10k), high (~40k vertices per hemisphere)")
    parser.add_argument("--gyri", type=float, default=3.5,
                        help="Gyri/sulci fold amplitude (0=smooth, 5=very folded)")
    args = parser.parse_args()

    subdiv_map = {"low": 3, "medium": 4, "high": 5}
    mesh = generate_brain_mesh(
        subdivisions=subdiv_map[args.resolution],
        gyri_amplitude=args.gyri,
    )

    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    with open(output_path, "w") as f:
        json.dump(mesh, f)

    size_kb = output_path.stat().st_size / 1024
    print(f"\nSaved: {output_path} ({size_kb:.0f} KB)")
    print("Import into Unity: place in Assets/Resources/ and use DataLoader component")


if __name__ == "__main__":
    main()
