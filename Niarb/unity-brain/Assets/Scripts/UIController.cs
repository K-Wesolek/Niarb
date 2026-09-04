using UnityEngine;
using UnityEngine.UI;
using TMPro;
using System.Collections.Generic;

/// <summary>
/// UI controller for the brain visualization.
/// Manages panels, buttons, and information display.
///
/// Create a Canvas in Unity with:
///   - Region info panel (top-right)
///   - Network selector panel (left)
///   - Layer toggle panel (bottom-left)
///   - Brain opacity slider
/// </summary>
public class UIController : MonoBehaviour
{
    [Header("References")]
    public NetworkVisualization networkVis;
    public BrainModelLoader brainLoader;
    public ROIManager roiManager;
    public ConnectivityRenderer connectivityRenderer;

    [Header("UI Elements")]
    public GameObject regionInfoPanel;
    public TextMeshProUGUI regionNameText;
    public TextMeshProUGUI regionDescriptionText;
    public TextMeshProUGUI regionHemisphereText;
    public TextMeshProUGUI regionCoordinatesText;

    public GameObject networkPanel;
    public TextMeshProUGUI networkNameText;
    public TextMeshProUGUI networkDescText;

    public Slider opacitySlider;
    public Slider thresholdSlider;

    public Toggle anatLayerToggle;
    public Toggle networkLayerToggle;
    public Toggle labelsToggle;

    private void Start()
    {
        // Hide info panels initially
        if (regionInfoPanel != null) regionInfoPanel.SetActive(false);

        // Setup slider listeners
        if (opacitySlider != null)
        {
            opacitySlider.value = 0.6f;
            opacitySlider.onValueChanged.AddListener(OnOpacityChanged);
        }

        if (thresholdSlider != null)
        {
            thresholdSlider.value = 0.3f;
            thresholdSlider.onValueChanged.AddListener(OnThresholdChanged);
        }

        // Setup toggle listeners
        if (anatLayerToggle != null)
        {
            anatLayerToggle.isOn = true;
            anatLayerToggle.onValueChanged.AddListener(v => networkVis.ToggleLayer("anat", v));
        }

        if (networkLayerToggle != null)
        {
            networkLayerToggle.isOn = true;
            networkLayerToggle.onValueChanged.AddListener(v => networkVis.ToggleLayer("network", v));
        }

        // Listen for ROI selection events
        if (roiManager != null)
        {
            roiManager.onROISelected.AddListener(OnROISelected);
        }

        // Listen for network activation events
        if (networkVis != null)
        {
            networkVis.onNetworkActivated.AddListener(OnNetworkActivated);
        }
    }

    /// <summary>
    /// Called when user selects a network from the UI.
    /// Wire this to network selector buttons.
    /// </summary>
    public void OnNetworkButtonClicked(string networkId)
    {
        if (networkVis.GetActiveNetwork() == networkId)
        {
            // Toggle off - show all
            networkVis.ShowAllNetworks();
            if (networkPanel != null)
            {
                networkNameText.text = "All Networks";
                networkDescText.text = "Showing all connectivity.";
            }
        }
        else
        {
            networkVis.ActivateNetwork(networkId);
        }
    }

    /// <summary>
    /// Show all networks (reset button).
    /// </summary>
    public void OnShowAllClicked()
    {
        networkVis.ShowAllNetworks();
        if (networkPanel != null)
        {
            networkNameText.text = "All Networks";
            networkDescText.text = "Showing all ROIs and connectivity edges.";
        }
    }

    // ===== Event Handlers =====

    private void OnROISelected(ROIData region)
    {
        if (regionInfoPanel == null) return;

        regionInfoPanel.SetActive(true);
        if (regionNameText != null) regionNameText.text = region.name;
        if (regionDescriptionText != null)
            regionDescriptionText.text = $"Lobe: {region.lobe}\nVoxels: {region.voxel_count}";
        if (regionHemisphereText != null) regionHemisphereText.text = region.hemisphere;
        if (regionCoordinatesText != null && region.coordinates != null)
            regionCoordinatesText.text = $"MNI: ({region.coordinates[0]:F1}, {region.coordinates[1]:F1}, {region.coordinates[2]:F1})";
    }

    private void OnNetworkActivated(string networkId, string description)
    {
        if (networkPanel == null) return;

        networkPanel.SetActive(true);
        if (networkNameText != null)
        {
            // Capitalize network name
            string displayName = networkId.Replace("_", " ");
            displayName = char.ToUpper(displayName[0]) + displayName.Substring(1);
            networkNameText.text = displayName;
        }
        if (networkDescText != null) networkDescText.text = description;
    }

    private void OnOpacityChanged(float value)
    {
        brainLoader?.SetOpacity(value);
    }

    private void OnThresholdChanged(float value)
    {
        connectivityRenderer?.SetThreshold(value);
    }

    // ===== Keyboard Shortcuts =====

    private void Update()
    {
        // Number keys 1-5 for network presets
        if (Input.GetKeyDown(KeyCode.Alpha1)) OnNetworkButtonClicked("default_mode");
        if (Input.GetKeyDown(KeyCode.Alpha2)) OnNetworkButtonClicked("motor");
        if (Input.GetKeyDown(KeyCode.Alpha3)) OnNetworkButtonClicked("language");
        if (Input.GetKeyDown(KeyCode.Alpha4)) OnNetworkButtonClicked("visual");
        if (Input.GetKeyDown(KeyCode.Alpha5)) OnNetworkButtonClicked("salience");
        if (Input.GetKeyDown(KeyCode.Alpha0)) OnShowAllClicked();

        // Toggle layers
        if (Input.GetKeyDown(KeyCode.B)) // Brain surface
        {
            if (anatLayerToggle != null) anatLayerToggle.isOn = !anatLayerToggle.isOn;
            else networkVis.ToggleLayer("anat", !brainLoader.gameObject.activeSelf);
        }
        if (Input.GetKeyDown(KeyCode.N)) // Network
        {
            if (networkLayerToggle != null) networkLayerToggle.isOn = !networkLayerToggle.isOn;
            else networkVis.ToggleLayer("network", !roiManager.gameObject.activeSelf);
        }

        // Escape to close panels
        if (Input.GetKeyDown(KeyCode.Escape))
        {
            if (regionInfoPanel != null) regionInfoPanel.SetActive(false);
        }
    }
}
