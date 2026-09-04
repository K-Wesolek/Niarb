using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Events;

/// <summary>
/// Educational brain network visualization controller.
/// Manages network presets (Default Mode, Motor, Language, Visual, Salience)
/// and switches between them with smooth transitions.
///
/// Layers:
///   - "anat" layer: brain surface mesh (gyri/sulci)
///   - "network" layer: connectivity graph (nodes + edges)
///
/// Usage from UI:
///   networkVis.ActivateNetwork("default_mode");
///   networkVis.ShowAllNetworks();
///   networkVis.ToggleLayer("anat", false);
/// </summary>
public class NetworkVisualization : MonoBehaviour
{
    [Header("References")]
    public BrainModelLoader brainLoader;
    public ROIManager roiManager;
    public ConnectivityRenderer connectivityRenderer;

    [Header("Events")]
    public UnityEvent<string, string> onNetworkActivated; // networkId, description

    private NetworkPresetsJSON presets;
    private string activeNetwork = null;

    // Layer visibility
    private bool anatLayerVisible = true;
    private bool networkLayerVisible = true;

    /// <summary>
    /// Load network presets from JSON.
    /// </summary>
    public void LoadPresets(NetworkPresetsJSON data)
    {
        presets = data;
        Debug.Log($"Loaded {data?.networks?.Count ?? 0} network presets");
    }

    /// <summary>
    /// Activate a specific brain network by ID.
    /// Highlights the ROIs and edges belonging to that network.
    /// </summary>
    public void ActivateNetwork(string networkId)
    {
        if (presets == null || !presets.networks.ContainsKey(networkId))
        {
            Debug.LogWarning($"Network '{networkId}' not found");
            return;
        }

        activeNetwork = networkId;
        NetworkData net = presets.networks[networkId];

        // Dim all ROIs, then highlight network ROIs
        for (int i = 0; i < roiManager.RegionCount; i++)
        {
            roiManager.SetROIValue(i, 0.3f); // Dim
        }

        // Find region indices matching network region names
        List<int> networkRegionIndices = new List<int>();
        for (int i = 0; i < roiManager.RegionCount; i++)
        {
            ROIData region = roiManager.GetRegion(i);
            if (region != null && net.regions.Contains(region.name))
            {
                networkRegionIndices.Add(i);
                roiManager.SetROIValue(i, 1.2f); // Highlight
            }
        }

        // Show only network connectivity
        connectivityRenderer.ShowNetwork(networkRegionIndices);

        // Make brain semi-transparent to see internal structures
        brainLoader.SetOpacity(0.3f);

        onNetworkActivated?.Invoke(networkId, net.description);
        Debug.Log($"Activated network: {net.name} ({networkRegionIndices.Count} regions)");
    }

    /// <summary>
    /// Show all networks / reset to default view.
    /// </summary>
    public void ShowAllNetworks()
    {
        activeNetwork = null;

        // Reset all ROI sizes
        for (int i = 0; i < roiManager.RegionCount; i++)
        {
            roiManager.SetROIValue(i, 1.0f);
        }

        // Show all connectivity
        connectivityRenderer.ShowAll();

        // Restore brain opacity
        brainLoader.SetOpacity(0.6f);
    }

    /// <summary>
    /// Toggle visibility of a layer.
    /// layerName: "anat" (brain surface) or "network" (ROIs + edges)
    /// </summary>
    public void ToggleLayer(string layerName, bool visible)
    {
        switch (layerName)
        {
            case "anat":
                anatLayerVisible = visible;
                brainLoader.ToggleHemisphere("left", visible);
                brainLoader.ToggleHemisphere("right", visible);
                break;

            case "network":
                networkLayerVisible = visible;
                roiManager.gameObject.SetActive(visible);
                connectivityRenderer.gameObject.SetActive(visible);
                break;
        }
    }

    /// <summary>
    /// Get the currently active network ID (null if showing all).
    /// </summary>
    public string GetActiveNetwork() => activeNetwork;

    /// <summary>
    /// Get available network IDs.
    /// </summary>
    public List<string> GetAvailableNetworks()
    {
        if (presets == null || presets.networks == null)
            return new List<string>();
        return new List<string>(presets.networks.Keys);
    }
}

// ===== JSON Data Classes =====

[System.Serializable]
public class NetworkPresetsJSON
{
    // Unity's JsonUtility doesn't support Dictionary, so we use a custom approach
    public SerializableDictionary<string, NetworkData> networks =
        new SerializableDictionary<string, NetworkData>();
}

[System.Serializable]
public class NetworkData
{
    public string name;
    public string description;
    public List<float> color;
    public List<string> regions;
}

/// <summary>
/// Simple serializable dictionary for Unity JSON parsing.
/// For production, use Newtonsoft.Json or a proper JSON library.
/// </summary>
[System.Serializable]
public class SerializableDictionary<TKey, TValue> : Dictionary<TKey, TValue>, ISerializationCallbackReceiver
{
    [SerializeField] private List<TKey> keys = new List<TKey>();
    [SerializeField] private List<TValue> values = new List<TValue>();

    public void OnBeforeSerialize()
    {
        keys.Clear();
        values.Clear();
        foreach (var kvp in this)
        {
            keys.Add(kvp.Key);
            values.Add(kvp.Value);
        }
    }

    public void OnAfterDeserialize()
    {
        Clear();
        for (int i = 0; i < Mathf.Min(keys.Count, values.Count); i++)
        {
            this[keys[i]] = values[i];
        }
    }
}
