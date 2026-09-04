using UnityEngine;

/// <summary>
/// Orbit camera controller for the brain visualization.
/// Provides smooth rotation, zoom, and pan with mouse input.
///
/// Attach to the Main Camera. Set target to the brain model root.
/// </summary>
public class CameraController : MonoBehaviour
{
    [Header("Target")]
    public Transform target;

    [Header("Orbit")]
    public float rotateSpeed = 3f;
    public float autoRotateSpeed = 5f;
    public bool autoRotate = true;

    [Header("Zoom")]
    public float zoomSpeed = 10f;
    public float minDistance = 50f;
    public float maxDistance = 400f;
    public float defaultDistance = 180f;

    [Header("Pan")]
    public float panSpeed = 0.3f;

    [Header("Smoothing")]
    [Range(0.01f, 1f)] public float smoothFactor = 0.1f;

    private float currentDistance;
    private float targetDistance;
    private float yaw;
    private float pitch = 25f;
    private Vector3 panOffset = Vector3.zero;
    private bool isDragging;

    private void Start()
    {
        currentDistance = defaultDistance;
        targetDistance = defaultDistance;

        // Initialize yaw/pitch from current camera position if target exists
        if (target != null)
        {
            Vector3 dir = transform.position - target.position;
            yaw = Mathf.Atan2(dir.x, dir.z) * Mathf.Rad2Deg;
            pitch = Mathf.Asin(dir.y / dir.magnitude) * Mathf.Rad2Deg;
            currentDistance = dir.magnitude;
            targetDistance = currentDistance;
        }
    }

    private void LateUpdate()
    {
        if (target == null) return;

        HandleInput();

        // Smooth interpolation
        currentDistance = Mathf.Lerp(currentDistance, targetDistance, smoothFactor);

        // Compute camera position from spherical coordinates
        float radYaw = yaw * Mathf.Deg2Rad;
        float radPitch = pitch * Mathf.Deg2Rad;
        Vector3 offset = new Vector3(
            Mathf.Sin(radYaw) * Mathf.Cos(radPitch),
            Mathf.Sin(radPitch),
            Mathf.Cos(radYaw) * Mathf.Cos(radPitch)
        ) * currentDistance;

        Vector3 targetPos = target.position + panOffset;
        transform.position = Vector3.Lerp(transform.position, targetPos + offset, smoothFactor * 2);
        transform.LookAt(targetPos);
    }

    private void HandleInput()
    {
        // Left mouse drag: orbit
        if (Input.GetMouseButton(0))
        {
            autoRotate = false;
            yaw += Input.GetAxis("Mouse X") * rotateSpeed;
            pitch -= Input.GetAxis("Mouse Y") * rotateSpeed;
            pitch = Mathf.Clamp(pitch, -80f, 80f);
        }

        // Right mouse drag: pan
        if (Input.GetMouseButton(1))
        {
            autoRotate = false;
            Vector3 right = transform.right;
            Vector3 up = transform.up;
            panOffset -= (right * Input.GetAxis("Mouse X") + up * Input.GetAxis("Mouse Y")) * panSpeed * currentDistance * 0.01f;
        }

        // Scroll: zoom
        float scroll = Input.GetAxis("Mouse ScrollWheel");
        if (Mathf.Abs(scroll) > 0.001f)
        {
            targetDistance -= scroll * zoomSpeed * currentDistance * 0.1f;
            targetDistance = Mathf.Clamp(targetDistance, minDistance, maxDistance);
        }

        // Auto-rotate
        if (autoRotate)
        {
            yaw += autoRotateSpeed * Time.deltaTime;
        }

        // Double-click to reset view
        if (Input.GetMouseButtonDown(0) && Input.clickCount == 2)
        {
            targetDistance = defaultDistance;
            pitch = 25f;
            panOffset = Vector3.zero;
            autoRotate = true;
        }

        // R key: reset view
        if (Input.GetKeyDown(KeyCode.R))
        {
            targetDistance = defaultDistance;
            pitch = 25f;
            yaw = 0f;
            panOffset = Vector3.zero;
            autoRotate = true;
        }

        // Space: toggle auto-rotate
        if (Input.GetKeyDown(KeyCode.Space))
        {
            autoRotate = !autoRotate;
        }
    }
}
