using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Events;

/// <summary>
/// Manages ROI (Region of Interest) nodes as 3D spheres positioned
/// at brain atlas coordinates. Each sphere is color-coded by brain lobe
/// and can be clicked for details.
/// </summary>
public class ROIManager : MonoBehaviour
{
    [Header("Prefab")]
    public GameObject roiSpherePrefab; // Sphere prefab with collider

    [Header("Settings")]
    public float baseRadius = 1.5f;
    public float selectedScale = 1.8f;
    public bool showLabels = true;

    [Header("Lobe Colors")]
    public Color frontalColor = new Color(0.94f, 0.27f, 0.27f);
    public Color temporalColor = new Color(0.23f, 0.51f, 0.96f);
    public Color parietalColor = new Color(0.13f, 0.77f, 0.37f);
    public Color occipitalColor = new Color(0.66f, 0.33f, 0.97f);
    public Color limbicColor = new Color(0.93f, 0.27f, 0.60f);
    public Color subcorticalColor = new Color(0.92f, 0.70f, 0.03f);
    public Color cerebellumColor = new Color(0.02f, 0.71f, 0.83f);

    [Header("Events")]
    public UnityEvent<ROIData> onROISelected;
    public UnityEvent<ROIData> onROIHovered;

    private List<GameObject> roiObjects = new List<GameObject>();
    private List<ROIData> regions = new List<ROIData>();
    private int selectedIndex = -1;

    /// <summary>
    /// Load ROI regions from exported atlas JSON.
    /// Creates a sphere for each region at its MNI coordinates.
    /// </summary>
    public void LoadFromJSON(AtlasJSON data)
    {
        ClearROIs();
        if (data == null || data.regions == null) return;

        regions = data.regions;

        for (int i = 0; i < regions.Count; i++)
        {
            ROIData region = regions[i];

            // Convert MNI -> Unity coordinates
            Vector3 pos = MNIToUnity(region.coordinates);

            GameObject sphere;
            if (roiSpherePrefab != null)
            {
                sphere = Instantiate(roiSpherePrefab, pos, Quaternion.identity, transform);
            }
            else
            {
                sphere = GameObject.CreatePrimitive(PrimitiveType.Sphere);
                sphere.transform.SetParent(transform);
                sphere.transform.position = pos;
            }

            sphere.name = $"ROI_{region.name}";
            sphere.transform.localScale = Vector3.one * baseRadius;

            // Color by lobe
            Color lobeColor = GetLobeColor(region.lobe);
            Renderer renderer = sphere.GetComponent<Renderer>();
            if (renderer != null)
            {
                renderer.material = new Material(Shader.Find("Standard"));
                renderer.material.color = lobeColor;
                renderer.material.SetFloat("_Glossiness", 0.7f);
                renderer.material.EnableKeyword("_EMISSION");
                renderer.material.SetColor("_EmissionColor", lobeColor * 0.3f);
            }

            // Store index for click detection
            ROIClickHandler handler = sphere.AddComponent<ROIClickHandler>();
            handler.Initialize(i, this);

            roiObjects.Add(sphere);
        }

        Debug.Log($"Created {roiObjects.Count} ROI nodes");
    }

    /// <summary>
    /// Highlight a specific ROI by index.
    /// </summary>
    public void SelectROI(int index)
    {
        // Deselect previous
        if (selectedIndex >= 0 && selectedIndex < roiObjects.Count)
        {
            roiObjects[selectedIndex].transform.localScale = Vector3.one * baseRadius;
            Renderer r = roiObjects[selectedIndex].GetComponent<Renderer>();
            if (r != null)
                r.material.SetColor("_EmissionColor", GetLobeColor(regions[selectedIndex].lobe) * 0.3f);
        }

        selectedIndex = index;

        // Highlight new selection
        if (index >= 0 && index < roiObjects.Count)
        {
            roiObjects[index].transform.localScale = Vector3.one * baseRadius * selectedScale;
            Renderer r = roiObjects[index].GetComponent<Renderer>();
            if (r != null)
                r.material.SetColor("_EmissionColor", GetLobeColor(regions[index].lobe) * 0.8f);

            onROISelected?.Invoke(regions[index]);
        }
    }

    /// <summary>
    /// Set visibility by lobe.
    /// </summary>
    public void SetLobeVisibility(string lobe, bool visible)
    {
        for (int i = 0; i < regions.Count; i++)
        {
            if (regions[i].lobe == lobe)
                roiObjects[i].SetActive(visible);
        }
    }

    /// <summary>
    /// Scale ROI sphere based on a value (e.g., activation strength).
    /// </summary>
    public void SetROIValue(int index, float value)
    {
        if (index < 0 || index >= roiObjects.Count) return;
        float scale = baseRadius * (0.5f + value * 1.5f);
        roiObjects[index].transform.localScale = Vector3.one * scale;
    }

    public ROIData GetRegion(int index)
    {
        if (index >= 0 && index < regions.Count) return regions[index];
        return null;
    }

    public int RegionCount => regions.Count;

    public Vector3 GetROIPosition(int index)
    {
        if (index >= 0 && index < roiObjects.Count)
            return roiObjects[index].transform.position;
        return Vector3.zero;
    }

    private Color GetLobeColor(string lobe)
    {
        return lobe switch
        {
            "frontal" => frontalColor,
            "temporal" => temporalColor,
            "parietal" => parietalColor,
            "occipital" => occipitalColor,
            "limbic" => limbicColor,
            "subcortical" => subcorticalColor,
            "cerebellum" => cerebellumColor,
            _ => Color.gray,
        };
    }

    private Vector3 MNIToUnity(List<float> mniCoords)
    {
        // MNI: X=right, Y=anterior, Z=superior
        // Unity: X=right, Y=up, Z=forward
        return new Vector3(
            -mniCoords[0] * 0.01f,  // flip X, scale mm -> Unity units
            mniCoords[2] * 0.01f,   // Z -> Y
            mniCoords[1] * 0.01f    // Y -> Z
        );
    }

    private void ClearROIs()
    {
        foreach (var obj in roiObjects)
            if (obj != null) Destroy(obj);
        roiObjects.Clear();
        regions.Clear();
        selectedIndex = -1;
    }
}

/// <summary>
/// Click handler attached to each ROI sphere.
/// </summary>
public class ROIClickHandler : MonoBehaviour
{
    private int index;
    private ROIManager manager;

    public void Initialize(int idx, ROIManager mgr)
    {
        index = idx;
        manager = mgr;
    }

    private void OnMouseDown()
    {
        manager?.SelectROI(index);
    }

    private void OnMouseEnter()
    {
        transform.localScale *= 1.2f;
        ROIData data = manager?.GetRegion(index);
        if (data != null)
            manager.onROIHovered?.Invoke(data);
    }

    private void OnMouseExit()
    {
        float baseRadius = manager != null ? manager.baseRadius : 1.5f;
        transform.localScale = Vector3.one * baseRadius;
    }
}

// ===== JSON Data Classes =====

[System.Serializable]
public class AtlasJSON
{
    public string atlas_id;
    public List<ROIData> regions;
}

[System.Serializable]
public class ROIData
{
    public int id;
    public string name;
    public List<float> coordinates;
    public string hemisphere;
    public int voxel_count;
    public string lobe;
}
