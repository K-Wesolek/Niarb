using System.Collections.Generic;
using UnityEngine;

/// <summary>
/// Renders connectivity edges between ROI nodes.
/// Edges are drawn as curved tubes (cylinder-based) with color and
/// thickness based on connection weight.
///
/// Supports:
/// - Weight-based coloring (blue = weak, red = strong)
/// - Weight-based thickness
/// - Threshold filtering
/// - Network highlighting
/// </summary>
public class ConnectivityRenderer : MonoBehaviour
{
    [Header("References")]
    public ROIManager roiManager;
    public Material edgeMaterial;

    [Header("Settings")]
    [Range(0f, 1f)] public float threshold = 0.3f;
    [Range(0.005f, 0.05f)] public float minThickness = 0.008f;
    [Range(0.01f, 0.1f)] public float maxThickness = 0.04f;
    public int curveSegments = 12;
    public float curveHeight = 0.3f; // How much edges curve upward

    [Header("Colors")]
    public Gradient weightGradient; // Blue -> Red

    private List<GameObject> edgeObjects = new List<GameObject>();
    private ConnectivityJSON connectivityData;

    private void Awake()
    {
        // Default gradient: blue (weak) -> yellow -> red (strong)
        if (weightGradient == null || weightGradient.colorKeys.Length < 2)
        {
            weightGradient = new Gradient();
            weightGradient.SetKeys(
                new GradientColorKey[] {
                    new GradientColorKey(new Color(0.2f, 0.4f, 0.9f), 0f),
                    new GradientColorKey(new Color(0.9f, 0.9f, 0.2f), 0.5f),
                    new GradientColorKey(new Color(0.9f, 0.2f, 0.2f), 1f),
                },
                new GradientAlphaKey[] {
                    new GradientAlphaKey(0.4f, 0f),
                    new GradientAlphaKey(0.7f, 0.5f),
                    new GradientAlphaKey(0.9f, 1f),
                }
            );
        }
    }

    /// <summary>
    /// Load connectivity data and render edges between ROIs.
    /// </summary>
    public void LoadFromJSON(ConnectivityJSON data)
    {
        ClearEdges();
        connectivityData = data;
        if (data == null || data.edges == null || roiManager == null) return;

        RenderEdges(data.edges);
    }

    /// <summary>
    /// Render only edges belonging to a specific network.
    /// </summary>
    public void ShowNetwork(List<int> regionIndices)
    {
        ClearEdges();
        if (connectivityData == null || connectivityData.edges == null) return;

        HashSet<int> regionSet = new HashSet<int>(regionIndices);
        List<EdgeData> filtered = new List<EdgeData>();

        foreach (var edge in connectivityData.edges)
        {
            if (regionSet.Contains(edge.from) && regionSet.Contains(edge.to)
                && Mathf.Abs(edge.weight) > threshold)
            {
                filtered.Add(edge);
            }
        }

        RenderEdges(filtered);
    }

    /// <summary>
    /// Show all edges above the threshold.
    /// </summary>
    public void ShowAll()
    {
        ClearEdges();
        if (connectivityData == null) return;
        RenderEdges(connectivityData.edges);
    }

    /// <summary>
    /// Update threshold and re-render.
    /// </summary>
    public void SetThreshold(float newThreshold)
    {
        threshold = Mathf.Clamp01(newThreshold);
        if (connectivityData != null)
        {
            ClearEdges();
            RenderEdges(connectivityData.edges);
        }
    }

    private void RenderEdges(List<EdgeData> edges)
    {
        foreach (var edge in edges)
        {
            float absWeight = Mathf.Abs(edge.weight);
            if (absWeight < threshold) continue;

            Vector3 startPos = roiManager.GetROIPosition(edge.from);
            Vector3 endPos = roiManager.GetROIPosition(edge.to);
            if (startPos == Vector3.zero || endPos == Vector3.zero) continue;

            // Create curved tube between ROIs
            GameObject edgeObj = CreateCurvedTube(startPos, endPos, absWeight);
            edgeObj.name = $"Edge_{edge.from}_{edge.to}";
            edgeObj.transform.SetParent(transform);
            edgeObjects.Add(edgeObj);
        }

        Debug.Log($"Rendered {edgeObjects.Count} connectivity edges (threshold: {threshold})");
    }

    private GameObject CreateCurvedTube(Vector3 start, Vector3 end, float weight)
    {
        // Compute curve points (quadratic bezier)
        Vector3 mid = (start + end) / 2f;
        float dist = Vector3.Distance(start, end);
        mid.y += dist * curveHeight; // Curve upward

        List<Vector3> points = new List<Vector3>();
        for (int i = 0; i <= curveSegments; i++)
        {
            float t = (float)i / curveSegments;
            Vector3 p = QuadraticBezier(start, mid, end, t);
            points.Add(p);
        }

        // Build mesh along curve
        float thickness = Mathf.Lerp(minThickness, maxThickness, weight);
        Color color = weightGradient.Evaluate(weight);

        GameObject tubeObj = new GameObject("Tube");

        // Use LineRenderer for simplicity and performance
        LineRenderer lr = tubeObj.AddComponent<LineRenderer>();
        lr.positionCount = points.Count;
        lr.SetPositions(points.ToArray());
        lr.startWidth = thickness;
        lr.endWidth = thickness;
        lr.numCapVertices = 4;
        lr.numCornerVertices = 4;

        if (edgeMaterial != null)
        {
            lr.material = new Material(edgeMaterial);
        }
        else
        {
            lr.material = new Material(Shader.Find("Sprites/Default"));
        }

        lr.startColor = color;
        lr.endColor = color;

        return tubeObj;
    }

    private Vector3 QuadraticBezier(Vector3 a, Vector3 b, Vector3 c, float t)
    {
        float u = 1f - t;
        return u * u * a + 2f * u * t * b + t * t * c;
    }

    private void ClearEdges()
    {
        foreach (var obj in edgeObjects)
            if (obj != null) Destroy(obj);
        edgeObjects.Clear();
    }
}

// ===== JSON Data Classes =====

[System.Serializable]
public class ConnectivityJSON
{
    public int n_regions;
    public List<string> labels;
    public List<EdgeData> edges;
    public float threshold;
}

[System.Serializable]
public class EdgeData
{
    public int from;
    public int to;
    public float weight;
}
