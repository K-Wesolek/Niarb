using UnityEngine;

/// <summary>
/// Master data loader that reads all JSON exports and initializes
/// the brain visualization components.
///
/// Attach to a root GameObject in the scene along with
/// BrainModelLoader, ROIManager, ConnectivityRenderer, and NetworkVisualization.
///
/// JSON files should be placed in Assets/Resources/:
///   - brain_mesh.json
///   - atlas_aal.json
///   - connectivity.json
///   - network_presets.json
/// </summary>
public class DataLoader : MonoBehaviour
{
    [Header("Components")]
    public BrainModelLoader brainLoader;
    public ROIManager roiManager;
    public ConnectivityRenderer connectivityRenderer;
    public NetworkVisualization networkVisualization;

    [Header("Data Files (in Resources/)")]
    public string brainMeshFile = "brain_mesh";
    public string atlasFile = "atlas_aal";
    public string connectivityFile = "connectivity";
    public string networkPresetsFile = "network_presets";

    private void Start()
    {
        LoadAllData();
    }

    public void LoadAllData()
    {
        Debug.Log("Loading brain visualization data...");

        // 1. Load brain surface mesh
        TextAsset meshJson = Resources.Load<TextAsset>(brainMeshFile);
        if (meshJson != null)
        {
            BrainMeshJSON meshData = JsonUtility.FromJson<BrainMeshJSON>(meshJson.text);
            brainLoader.LoadFromJSON(meshData);
            Debug.Log("Brain mesh loaded");
        }
        else
        {
            Debug.LogWarning($"Brain mesh file not found: Resources/{brainMeshFile}.json");
        }

        // 2. Load atlas regions (ROI positions)
        TextAsset atlasJson = Resources.Load<TextAsset>(atlasFile);
        if (atlasJson != null)
        {
            AtlasJSON atlasData = JsonUtility.FromJson<AtlasJSON>(atlasJson.text);
            roiManager.LoadFromJSON(atlasData);
            Debug.Log("Atlas regions loaded");
        }
        else
        {
            Debug.LogWarning($"Atlas file not found: Resources/{atlasFile}.json");
        }

        // 3. Load connectivity
        TextAsset connJson = Resources.Load<TextAsset>(connectivityFile);
        if (connJson != null)
        {
            ConnectivityJSON connData = JsonUtility.FromJson<ConnectivityJSON>(connJson.text);
            connectivityRenderer.LoadFromJSON(connData);
            Debug.Log("Connectivity loaded");
        }
        else
        {
            Debug.LogWarning($"Connectivity file not found: Resources/{connectivityFile}.json");
        }

        // 4. Load network presets
        // Note: Unity's JsonUtility doesn't support Dictionary<string, T>.
        // For production, use Newtonsoft.Json. This is a simplified loader.
        TextAsset presetsJson = Resources.Load<TextAsset>(networkPresetsFile);
        if (presetsJson != null)
        {
            // Parse using Newtonsoft or manual parsing
            // For now, create presets programmatically as fallback
            Debug.Log("Network presets JSON found - parse with Newtonsoft.Json for Dictionary support");
            LoadDefaultPresets();
        }
        else
        {
            LoadDefaultPresets();
        }

        Debug.Log("All brain data loaded successfully!");
    }

    /// <summary>
    /// Fallback: create network presets programmatically.
    /// In production, parse network_presets.json with Newtonsoft.Json.
    /// </summary>
    private void LoadDefaultPresets()
    {
        NetworkPresetsJSON presets = new NetworkPresetsJSON();

        presets.networks["default_mode"] = new NetworkData
        {
            name = "Default Mode Network",
            description = "Active during rest and self-reflection. Includes medial prefrontal cortex, posterior cingulate, and hippocampus.",
            color = new System.Collections.Generic.List<float> { 0.38f, 0.60f, 0.93f },
            regions = new System.Collections.Generic.List<string> {
                "Frontal_Sup_Medial_L", "Frontal_Sup_Medial_R",
                "Cingulum_Post_L", "Cingulum_Post_R",
                "Precuneus_L", "Precuneus_R",
                "Angular_L", "Angular_R",
                "Hippocampus_L", "Hippocampus_R"
            }
        };

        presets.networks["motor"] = new NetworkData
        {
            name = "Motor Network",
            description = "Controls voluntary movement. Includes primary motor cortex, SMA, and cerebellum.",
            color = new System.Collections.Generic.List<float> { 0.93f, 0.26f, 0.26f },
            regions = new System.Collections.Generic.List<string> {
                "Precentral_L", "Precentral_R",
                "Supp_Motor_Area_L", "Supp_Motor_Area_R",
                "Postcentral_L", "Postcentral_R",
                "Thalamus_L", "Thalamus_R"
            }
        };

        presets.networks["language"] = new NetworkData
        {
            name = "Language Network",
            description = "Processes speech and language. Broca's area (frontal) and Wernicke's area (temporal).",
            color = new System.Collections.Generic.List<float> { 0.98f, 0.73f, 0.01f },
            regions = new System.Collections.Generic.List<string> {
                "Frontal_Inf_Oper_L", "Frontal_Inf_Tri_L",
                "Temporal_Sup_L", "Temporal_Mid_L",
                "SupraMarginal_L", "Angular_L"
            }
        };

        presets.networks["visual"] = new NetworkData
        {
            name = "Visual Network",
            description = "Processes visual information from eyes through occipital cortex.",
            color = new System.Collections.Generic.List<float> { 0.18f, 0.80f, 0.44f },
            regions = new System.Collections.Generic.List<string> {
                "Calcarine_L", "Calcarine_R",
                "Cuneus_L", "Cuneus_R",
                "Lingual_L", "Lingual_R",
                "Occipital_Sup_L", "Occipital_Sup_R"
            }
        };

        presets.networks["salience"] = new NetworkData
        {
            name = "Salience Network",
            description = "Detects important events and switches between networks. Anterior insula and cingulate.",
            color = new System.Collections.Generic.List<float> { 0.73f, 0.33f, 0.83f },
            regions = new System.Collections.Generic.List<string> {
                "Cingulum_Ant_L", "Cingulum_Ant_R",
                "Insula_L", "Insula_R",
                "Supp_Motor_Area_L", "Supp_Motor_Area_R"
            }
        };

        networkVisualization.LoadPresets(presets);
        Debug.Log($"Loaded {presets.networks.Count} default network presets");
    }
}
