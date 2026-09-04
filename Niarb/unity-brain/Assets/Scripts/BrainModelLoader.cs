using System.Collections.Generic;
using UnityEngine;

/// <summary>
/// Loads the brain surface mesh from exported JSON data.
/// Creates left and right hemisphere meshes with proper materials.
/// Supports toggling visibility and adjusting opacity.
/// </summary>
public class BrainModelLoader : MonoBehaviour
{
    [Header("References")]
    public Material brainMaterial;
    public Material transparentBrainMaterial;

    [Header("Settings")]
    [Range(0f, 1f)] public float opacity = 0.6f;
    public bool showLeftHemisphere = true;
    public bool showRightHemisphere = true;

    private GameObject leftHemi;
    private GameObject rightHemi;
    private MeshRenderer leftRenderer;
    private MeshRenderer rightRenderer;

    /// <summary>
    /// Load brain mesh from JSON resource file.
    /// Call this from DataLoader after the JSON is loaded.
    /// </summary>
    public void LoadFromJSON(BrainMeshJSON data)
    {
        if (data == null || data.hemispheres == null) return;

        foreach (var hemiData in data.hemispheres)
        {
            GameObject hemiObj = new GameObject($"Brain_{hemiData.name}");
            hemiObj.transform.SetParent(transform);
            hemiObj.transform.localPosition = Vector3.zero;

            // Build Unity mesh from vertex/triangle data
            Mesh mesh = new Mesh();
            mesh.indexFormat = hemiData.vertex_count > 65535
                ? UnityEngine.Rendering.IndexFormat.UInt32
                : UnityEngine.Rendering.IndexFormat.UInt16;

            // Convert flat arrays to Vector3 arrays
            Vector3[] vertices = new Vector3[hemiData.vertex_count];
            Vector3[] normals = new Vector3[hemiData.vertex_count];
            for (int i = 0; i < hemiData.vertex_count; i++)
            {
                // MNI coordinate system -> Unity: swap Y and Z, flip X
                vertices[i] = new Vector3(
                    -hemiData.vertices[i * 3],      // flip X for MNI -> Unity
                    hemiData.vertices[i * 3 + 2],    // Z -> Y (up)
                    hemiData.vertices[i * 3 + 1]     // Y -> Z (forward)
                );
                if (hemiData.normals != null && hemiData.normals.Count > i * 3 + 2)
                {
                    normals[i] = new Vector3(
                        -hemiData.normals[i * 3],
                        hemiData.normals[i * 3 + 2],
                        hemiData.normals[i * 3 + 1]
                    );
                }
            }

            mesh.vertices = vertices;
            if (hemiData.normals != null && hemiData.normals.Count > 0)
                mesh.normals = normals;

            mesh.triangles = hemiData.triangles.ToArray();

            if (hemiData.normals == null || hemiData.normals.Count == 0)
                mesh.RecalculateNormals();

            mesh.RecalculateBounds();

            MeshFilter filter = hemiObj.AddComponent<MeshFilter>();
            filter.mesh = mesh;

            MeshRenderer renderer = hemiObj.AddComponent<MeshRenderer>();
            renderer.material = opacity < 1f ? transparentBrainMaterial : brainMaterial;

            // Store references
            if (hemiData.name == "left")
            {
                leftHemi = hemiObj;
                leftRenderer = renderer;
            }
            else
            {
                rightHemi = hemiObj;
                rightRenderer = renderer;
            }

            Debug.Log($"Loaded {hemiData.name} hemisphere: {hemiData.vertex_count} verts, {hemiData.triangle_count} tris");
        }

        UpdateOpacity();
    }

    public void SetOpacity(float newOpacity)
    {
        opacity = Mathf.Clamp01(newOpacity);
        UpdateOpacity();
    }

    public void ToggleHemisphere(string side, bool visible)
    {
        if (side == "left" && leftHemi != null) leftHemi.SetActive(visible);
        if (side == "right" && rightHemi != null) rightHemi.SetActive(visible);
    }

    private void UpdateOpacity()
    {
        Color c = new Color(0.85f, 0.75f, 0.70f, opacity);
        if (leftRenderer != null)
        {
            leftRenderer.material = opacity < 0.99f ? transparentBrainMaterial : brainMaterial;
            leftRenderer.material.color = c;
        }
        if (rightRenderer != null)
        {
            rightRenderer.material = opacity < 0.99f ? transparentBrainMaterial : brainMaterial;
            rightRenderer.material.color = c;
        }
    }
}

// ===== JSON data classes =====

[System.Serializable]
public class BrainMeshJSON
{
    public List<HemisphereData> hemispheres;
}

[System.Serializable]
public class HemisphereData
{
    public string name;
    public List<float> vertices;
    public List<float> normals;
    public List<int> triangles;
    public int vertex_count;
    public int triangle_count;
}
