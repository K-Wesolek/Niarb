# Unity Brain Visualization — Setup Guide

## Quick Start

### 1. Generate Brain Data
```bash
cd PythonExport

# Generate procedural brain mesh (no dependencies except numpy)
python generate_brain_mesh.py -r medium -o ../Assets/Resources/brain_mesh.json

# Export atlas regions + connectivity + network presets (needs nilearn, nibabel)
python export_brain_data.py --output ../Assets/Resources/

# Or with real fMRI data:
python export_brain_data.py --nifti /path/to/your/fmri.nii.gz --output ../Assets/Resources/
```

### 2. Unity Project Setup

1. **Create new Unity project** (3D Core template, Unity 2021.3+)
2. **Copy files:**
   - Copy everything from `Assets/Scripts/` into your project's `Assets/Scripts/`
   - Copy generated JSON files into `Assets/Resources/`

3. **Create Scene:**
   - Create an empty GameObject called `BrainVisualization`
   - Add these components to it:
     - `DataLoader`
     - `BrainModelLoader`
     - `ROIManager`
     - `ConnectivityRenderer`
     - `NetworkVisualization`
   - Wire references in the Inspector (each component references the others)

4. **Create Camera:**
   - Add `CameraController` to Main Camera
   - Set Target to the `BrainVisualization` object

5. **Create UI Canvas:**
   - Add `UIController` to a Canvas
   - Wire UI elements (panels, sliders, toggles) as described in UIController.cs comments

### 3. Materials
Create these materials in `Assets/Materials/`:

- **BrainSurface**: Standard shader, Rendering Mode = Transparent, base color = (210, 185, 170, 150)
- **BrainSurfaceOpaque**: Standard shader, Rendering Mode = Opaque, base color = (210, 185, 170, 255)
- **EdgeMaterial**: Standard shader, Rendering Mode = Transparent

## Project Structure
```
Assets/
├── Resources/
│   ├── brain_mesh.json        ← Generated brain surface
│   ├── atlas_aal.json         ← AAL region coordinates
│   ├── connectivity.json      ← Edge weights between regions
│   └── network_presets.json   ← DMN, Motor, Language, Visual, Salience
├── Scripts/
│   ├── BrainModelLoader.cs    ← Loads brain surface mesh
│   ├── ROIManager.cs          ← Creates ROI spheres at atlas coordinates
│   ├── ConnectivityRenderer.cs ← Renders weighted edges between ROIs
│   ├── NetworkVisualization.cs ← Network preset manager
│   ├── DataLoader.cs          ← Master loader (initializes everything)
│   ├── UIController.cs        ← UI panels, sliders, keyboard shortcuts
│   └── CameraController.cs    ← Orbit camera with smooth controls
└── Materials/
    ├── BrainSurface.mat
    └── EdgeMaterial.mat
```

## Keyboard Shortcuts
| Key | Action |
|-----|--------|
| 1-5 | Activate network (DMN, Motor, Language, Visual, Salience) |
| 0   | Show all networks |
| B   | Toggle brain surface |
| N   | Toggle network layer (ROIs + edges) |
| R   | Reset camera |
| Space | Toggle auto-rotate |
| Esc | Close info panels |

## Building from Scratch
The procedural brain mesh generator (`generate_brain_mesh.py`) creates a brain shape from a subdivided icosahedron with:
- Ellipsoidal scaling for overall brain proportions
- Hemisphere separation (longitudinal fissure)
- Multi-frequency noise for gyri/sulci folding
- Frontal widening, occipital narrowing
- Temporal lobe bulge
- Central sulcus approximation

No external brain data required — pure procedural geometry.
