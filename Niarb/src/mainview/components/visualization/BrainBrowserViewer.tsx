import { useRef, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

interface BrainBrowserViewerProps {
  onRegionClick?: (region: { id: number; name: string; description: string; hemisphere: string }) => void;
}

/**
 * BrainBrowser Surface Viewer embedded via iframe.
 * Uses the official McGill widget API to render a real brain surface.
 * Isolated in an iframe to avoid Three.js version conflicts (r66 vs modern).
 */
export function BrainBrowserViewer({ onRegionClick }: BrainBrowserViewerProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // The HTML content for the iframe
  const iframeHtml = `
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { background: #111827; overflow: hidden; }
  #brainbrowser { width: 100vw; height: 100vh; }
  #loading {
    position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
    color: #9ca3af; font-family: system-ui, sans-serif; text-align: center;
  }
  #loading .spinner {
    width: 40px; height: 40px; border: 3px solid #374151;
    border-top-color: #6366f1; border-radius: 50%;
    animation: spin 1s linear infinite; margin: 0 auto 12px;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  #controls {
    position: absolute; bottom: 12px; left: 12px;
    color: #9ca3af; font-family: system-ui, sans-serif; font-size: 11px;
    background: rgba(17,24,39,0.85); padding: 8px 12px; border-radius: 8px;
  }
  #info {
    position: absolute; top: 12px; right: 12px;
    color: #d1d5db; font-family: system-ui, sans-serif; font-size: 12px;
    background: rgba(17,24,39,0.9); padding: 10px 14px; border-radius: 8px;
    max-width: 260px; border: 1px solid rgba(99,102,241,0.3);
  }
  #info .title { font-weight: 600; color: white; margin-bottom: 4px; font-size: 13px; }
  #info .subtitle { font-size: 10px; color: #6b7280; margin-top: 4px; }

  /* Region panel */
  #region-toggle {
    position: absolute; top: 12px; left: 12px;
    background: rgba(99,102,241,0.9); color: white;
    border: none; padding: 6px 12px; border-radius: 6px;
    font-family: system-ui, sans-serif; font-size: 11px; font-weight: 600;
    cursor: pointer; z-index: 20;
  }
  #region-toggle:hover { background: rgba(99,102,241,1); }
  #regions {
    position: absolute; top: 44px; left: 12px; bottom: 50px;
    width: 210px; background: rgba(17,24,39,0.92);
    border-radius: 8px; overflow-y: auto; z-index: 15;
    font-family: system-ui, sans-serif; font-size: 11px;
    border: 1px solid rgba(75,85,99,0.5);
  }
  #regions::-webkit-scrollbar { width: 4px; }
  #regions::-webkit-scrollbar-thumb { background: #4b5563; border-radius: 2px; }
  .region-group { padding: 6px 10px 2px; color: #9ca3af; font-weight: 600; font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; }
  .region-item {
    padding: 5px 10px; color: #d1d5db; cursor: pointer;
    display: flex; align-items: center; gap: 6px;
    transition: background 0.15s;
  }
  .region-item:hover { background: rgba(99,102,241,0.2); }
  .region-item .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  .region-item .hemi { color: #6b7280; font-size: 9px; margin-left: auto; }

  /* Color bar */
  #colorbar {
    position: absolute; bottom: 12px; right: 12px;
    background: rgba(17,24,39,0.85); padding: 8px 12px; border-radius: 8px;
    font-family: system-ui, sans-serif; font-size: 10px; color: #9ca3af;
  }
  #colorbar .gradient {
    width: 120px; height: 10px; border-radius: 3px;
    background: linear-gradient(to right, #1e3a8a, #06b6d4, #22c55e, #eab308, #ef4444);
    margin-bottom: 4px;
  }
  #colorbar .labels { display: flex; justify-content: space-between; }
</style>
</head>
<body>
<div id="brainbrowser"></div>
<div id="loading">
  <div class="spinner"></div>
  <div>Loading BrainBrowser...</div>
  <div style="font-size: 11px; margin-top: 4px; color: #6b7280">McGill Surface Viewer</div>
</div>
<div id="controls" style="display:none">
  <div>Left drag: Rotate | Scroll: Zoom | Right drag: Pan</div>
  <div style="margin-top:2px;color:#6b7280">Click brain to identify region</div>
</div>
<div id="info" style="display:none">
  <div class="title">Brain Surface</div>
  <div id="info-text">Click on the brain or select a region from the panel</div>
  <div class="subtitle">Real cortical surface with thickness mapping</div>
</div>
<button id="region-toggle" style="display:none" onclick="toggleRegions()">Regions</button>
<div id="regions" style="display:none"></div>
<div id="colorbar" style="display:none">
  <div style="color:#d1d5db;font-weight:600;margin-bottom:4px">Cortical Thickness</div>
  <div class="gradient"></div>
  <div class="labels"><span>Thin</span><span>Thick</span></div>
</div>

<script>
(function() {
  var regionsVisible = false;
  window.toggleRegions = function() {
    regionsVisible = !regionsVisible;
    document.getElementById('regions').style.display = regionsVisible ? 'block' : 'none';
    document.getElementById('region-toggle').textContent = regionsVisible ? 'Hide Regions' : 'Regions';
  };

  // AAL brain regions grouped by lobe
  var REGION_GROUPS = [
    { label: 'Frontal Lobe', color: '#ef4444', regions: [
      { name: 'Precentral Gyrus', hemi: 'L/R', coords: [-38,-6,50], desc: 'Primary motor cortex. Controls voluntary movements.' },
      { name: 'Superior Frontal Gyrus', hemi: 'L/R', coords: [-18,35,42], desc: 'Self-awareness, working memory, higher cognitive functions.' },
      { name: 'Middle Frontal Gyrus', hemi: 'L/R', coords: [-33,33,35], desc: 'Attention, working memory, executive function.' },
      { name: 'Inferior Frontal Gyrus', hemi: 'L/R', coords: [-48,12,19], desc: "Broca's area. Language production and processing." },
      { name: 'Supplementary Motor Area', hemi: 'L/R', coords: [-5,5,61], desc: 'Planning and coordination of complex movements.' },
    ]},
    { label: 'Temporal Lobe', color: '#3b82f6', regions: [
      { name: 'Superior Temporal Gyrus', hemi: 'L/R', coords: [-53,-21,7], desc: "Wernicke's area. Language comprehension, auditory processing." },
      { name: 'Middle Temporal Gyrus', hemi: 'L/R', coords: [-55,-33,-2], desc: 'Semantic memory, language, visual perception.' },
      { name: 'Inferior Temporal Gyrus', hemi: 'L/R', coords: [-50,-28,-23], desc: 'Object recognition, ventral visual stream.' },
      { name: 'Fusiform Gyrus', hemi: 'L/R', coords: [-31,-40,-20], desc: 'Face recognition, visual word processing.' },
    ]},
    { label: 'Parietal Lobe', color: '#22c55e', regions: [
      { name: 'Superior Parietal Gyrus', hemi: 'L/R', coords: [-24,-60,59], desc: 'Spatial awareness, attention, visuomotor coordination.' },
      { name: 'Inferior Parietal Lobule', hemi: 'L/R', coords: [-43,-46,47], desc: 'Language, math, body image.' },
    ]},
    { label: 'Occipital Lobe', color: '#a855f7', regions: [
      { name: 'Calcarine Sulcus (V1)', hemi: 'L/R', coords: [-7,-79,6], desc: 'Primary visual cortex. Basic visual processing.' },
    ]},
    { label: 'Limbic System', color: '#ec4899', regions: [
      { name: 'Anterior Cingulate', hemi: 'L/R', coords: [-4,35,14], desc: 'Error detection, conflict monitoring, emotional regulation.' },
      { name: 'Posterior Cingulate', hemi: 'L/R', coords: [-5,-42,25], desc: 'Default mode network. Self-reflection, memory.' },
      { name: 'Insula', hemi: 'L/R', coords: [-35,7,3], desc: 'Interoception, empathy, emotional awareness.' },
      { name: 'Hippocampus', hemi: 'L/R', coords: [-25,-21,-10], desc: 'Memory formation, spatial navigation.' },
      { name: 'Amygdala', hemi: 'L/R', coords: [-24,-1,-17], desc: 'Emotion processing, fear conditioning.' },
      { name: 'Parahippocampal Gyrus', hemi: 'L/R', coords: [-21,-16,-21], desc: 'Memory encoding, scene processing.' },
    ]},
    { label: 'Subcortical', color: '#eab308', regions: [
      { name: 'Thalamus', hemi: 'L/R', coords: [-11,-18,7], desc: 'Sensory relay station. Consciousness, alertness.' },
      { name: 'Caudate Nucleus', hemi: 'L/R', coords: [-11,11,9], desc: 'Basal ganglia. Reward learning, motor control.' },
      { name: 'Putamen', hemi: 'L/R', coords: [-24,4,2], desc: 'Basal ganglia. Motor planning, learning.' },
      { name: 'Nucleus Accumbens', hemi: 'L/R', coords: [-9,9,-8], desc: 'Reward system. Motivation, pleasure.' },
    ]},
    { label: 'Cerebellum', color: '#06b6d4', regions: [
      { name: 'Cerebellum', hemi: 'L/R', coords: [-25,-65,-34], desc: 'Motor coordination, cognition, emotion.' },
    ]},
  ];

  // Build flat list for nearest-region lookup
  var ALL_REGIONS = [];
  REGION_GROUPS.forEach(function(g) {
    g.regions.forEach(function(r) {
      ALL_REGIONS.push({ name: r.name, hemi: r.hemi, coords: r.coords, desc: r.desc, color: g.color });
    });
  });

  function buildRegionPanel() {
    var container = document.getElementById('regions');
    REGION_GROUPS.forEach(function(g) {
      var header = document.createElement('div');
      header.className = 'region-group';
      header.textContent = g.label;
      container.appendChild(header);

      g.regions.forEach(function(r) {
        var item = document.createElement('div');
        item.className = 'region-item';
        item.innerHTML = '<span class="dot" style="background:' + g.color + '"></span>' +
          '<span>' + r.name + '</span>' +
          '<span class="hemi">' + r.hemi + '</span>';
        item.onclick = function() {
          showRegionInfo(r, g.color);
          window.parent.postMessage({
            type: 'bb-region',
            region: { id: 0, name: r.name, description: r.desc, hemisphere: r.hemi }
          }, '*');
        };
        container.appendChild(item);
      });
    });
  }

  function showRegionInfo(r, color) {
    var el = document.getElementById('info-text');
    el.innerHTML = '<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px">' +
      '<span style="width:10px;height:10px;border-radius:50%;background:' + color + ';display:inline-block"></span>' +
      '<strong style="color:white">' + r.name + '</strong></div>' +
      '<div style="font-size:11px;color:#d1d5db">' + r.desc + '</div>' +
      '<div style="font-size:10px;color:#6b7280;margin-top:4px">MNI: (' + r.coords.join(', ') + ') | ' + r.hemi + '</div>';
  }

  function findNearestRegion(x, y, z) {
    var best = null, bestDist = Infinity;
    for (var i = 0; i < ALL_REGIONS.length; i++) {
      var r = ALL_REGIONS[i];
      var dx = r.coords[0] - x, dy = r.coords[1] - y, dz = r.coords[2] - z;
      var d = Math.sqrt(dx*dx + dy*dy + dz*dz);
      if (d < bestDist) { bestDist = d; best = r; }
    }
    if (best && bestDist < 30) {
      showRegionInfo(best, best.color);
      window.parent.postMessage({
        type: 'bb-region',
        region: { id: 0, name: best.name, description: best.desc, hemisphere: best.hemi }
      }, '*');
    }
  }

  // Generate spectral colormap for BrainBrowser
  function makeSpectralColorMap() {
    var lines = [];
    for (var i = 0; i < 256; i++) {
      var t = i / 255;
      var r, g, b;
      if (t < 0.25) { r = 0; g = t * 4; b = 1; }
      else if (t < 0.5) { r = 0; g = 1; b = 1 - (t - 0.25) * 4; }
      else if (t < 0.75) { r = (t - 0.5) * 4; g = 1; b = 0; }
      else { r = 1; g = 1 - (t - 0.75) * 4; b = 0; }
      lines.push(r.toFixed(4) + ' ' + g.toFixed(4) + ' ' + b.toFixed(4));
    }
    return lines.join('\\n');
  }

  function loadScript(url) {
    return new Promise(function(resolve, reject) {
      var s = document.createElement('script');
      s.src = url;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  // Patch Worker for cross-origin CDN scripts
  var OrigWorker = window.Worker;
  window.Worker = function(url) {
    try {
      return new OrigWorker(url);
    } catch(e) {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', url, false);
      xhr.send();
      if (xhr.status === 200) {
        var blob = new Blob([xhr.responseText], { type: 'application/javascript' });
        return new OrigWorker(URL.createObjectURL(blob));
      }
      throw new Error('Failed to load worker: ' + url);
    }
  };

  async function init() {
    try {
      await loadScript('https://brainbrowser.cbrain.mcgill.ca/js/lib/three.r66.min.js');
      await loadScript('https://brainbrowser.cbrain.mcgill.ca/js/brainbrowser/brainbrowser.surface-viewer.min.js');

      var BB = window.BrainBrowser;
      if (BB.config && typeof BB.config.set === 'function') {
        BB.config.set('worker_dir', 'https://brainbrowser.cbrain.mcgill.ca/js/brainbrowser/workers/');
      } else {
        BB.config = {
          surface_viewer: {
            worker_dir: 'https://brainbrowser.cbrain.mcgill.ca/js/brainbrowser/workers/',
            model_types: {
              mniobj: { worker: 'mniobj.worker.js' },
              wavefrontobj: { worker: 'wavefrontobj.worker.js' },
              freesurferasc: { worker: 'freesurferasc.worker.js' }
            },
            intensity_data_types: {
              mniobj: { worker: 'mniobj.intensity.worker.js' },
              freesurferasc: { worker: 'freesurferasc.intensity.worker.js' }
            }
          }
        };
        if (BB.config.surface_viewer) {
          BB.config.surface_viewer.filetypes = BB.config.surface_viewer.model_types;
        }
      }

      // Create spectral color map blob URL
      var spectralData = makeSpectralColorMap();
      var colorMapBlobUrl = URL.createObjectURL(new Blob([spectralData], { type: 'text/plain' }));

      var modelURL = 'https://raw.githubusercontent.com/tsherif/brainbrowser-playground/master/models/brain-surface.obj';
      var thicknessURL = 'https://raw.githubusercontent.com/tsherif/brainbrowser-playground/master/models/cortical-thickness.txt';

      BB.SurfaceViewer.start('brainbrowser', function(viewer) {
        viewer.render();
        viewer.setClearColor(0x111827);

        // Build region panel
        buildRegionPanel();

        viewer.loadModelFromURL(modelURL, {
          format: 'mniobj',
          complete: function() {
            document.getElementById('loading').style.display = 'none';
            document.getElementById('controls').style.display = 'block';
            document.getElementById('info').style.display = 'block';
            document.getElementById('region-toggle').style.display = 'block';
            document.getElementById('colorbar').style.display = 'block';
            window.parent.postMessage({ type: 'bb-loaded' }, '*');

            viewer.autorotate.x = false;
            viewer.autorotate.y = true;
            viewer.autorotate.z = false;
          },
          error: function() {
            document.getElementById('loading').innerHTML =
              '<div style="color: #ef4444">Failed to load brain model</div>' +
              '<div style="font-size:11px;color:#6b7280;margin-top:8px">Check internet connection</div>';
            window.parent.postMessage({ type: 'bb-error', message: 'Model download failed' }, '*');
          }
        });

        // Load color map, then intensity data
        viewer.addEventListener('displaymodel', function() {
          try {
            // Try loading spectral color map first
            if (typeof viewer.loadColorMapFromURL === 'function') {
              viewer.loadColorMapFromURL(colorMapBlobUrl, {
                complete: function() {
                  try {
                    viewer.loadIntensityDataFromURL(thicknessURL, { format: 'mniobj' });
                  } catch(e2) { /* intensity optional */ }
                }
              });
            } else {
              // Fallback: load intensity without colormap
              viewer.loadIntensityDataFromURL(thicknessURL, { format: 'mniobj' });
            }
          } catch(e) { /* optional coloring */ }
        });

        // Click on brain to identify region via raycasting
        var clickHandler = function(e) {
          // Stop auto-rotation on first click
          viewer.autorotate.y = false;

          try {
            // Try to use Three.js raycasting
            var canvas = document.querySelector('#brainbrowser canvas');
            if (!canvas) return;
            var rect = canvas.getBoundingClientRect();
            var mouse = new THREE.Vector2(
              ((e.clientX - rect.left) / rect.width) * 2 - 1,
              -((e.clientY - rect.top) / rect.height) * 2 + 1
            );

            // Find camera and meshes in the scene
            var camera = null;
            var meshes = [];
            viewer.model.traverse(function(child) {
              if (child instanceof THREE.PerspectiveCamera || child instanceof THREE.Camera) {
                camera = child;
              }
              if (child instanceof THREE.Mesh) {
                meshes.push(child);
              }
            });

            if (camera && meshes.length > 0) {
              var raycaster = new THREE.Raycaster();
              raycaster.setFromCamera(mouse, camera);
              var intersects = raycaster.intersectObjects(meshes);
              if (intersects.length > 0) {
                var p = intersects[0].point;
                findNearestRegion(p.x, p.y, p.z);
              }
            }
          } catch(err) {
            // Raycasting failed, ignore
          }
        };

        // Attach click handler after a short delay to let the canvas render
        setTimeout(function() {
          var canvas = document.querySelector('#brainbrowser canvas');
          if (canvas) {
            canvas.addEventListener('click', clickHandler);
          }
        }, 1000);
      });

    } catch(err) {
      document.getElementById('loading').innerHTML =
        '<div style="color: #ef4444">Failed to load BrainBrowser</div>' +
        '<div style="font-size:11px;color:#6b7280;margin-top:8px">' + err.message + '</div>';
      window.parent.postMessage({ type: 'bb-error', message: err.message }, '*');
    }
  }

  init();
})();
</script>
</body>
</html>`;

  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      if (e.data?.type === 'bb-loaded') {
        setLoading(false);
      } else if (e.data?.type === 'bb-error') {
        setLoading(false);
        setError(e.data.message || 'Failed to load');
      } else if (e.data?.type === 'bb-region' && onRegionClick) {
        const r = e.data.region;
        onRegionClick({
          id: r.id || 0,
          name: r.name,
          description: r.description,
          hemisphere: r.hemisphere,
        });
      }
    };
    window.addEventListener('message', handleMessage);

    // Timeout fallback
    const timeout = setTimeout(() => {
      setLoading(false);
    }, 15000);

    return () => {
      window.removeEventListener('message', handleMessage);
      clearTimeout(timeout);
    };
  }, [onRegionClick]);

  const blobUrl = useRef<string | null>(null);

  useEffect(() => {
    const blob = new Blob([iframeHtml], { type: 'text/html' });
    blobUrl.current = URL.createObjectURL(blob);
    return () => {
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
    };
  }, []);

  if (error) {
    return (
      <div className="w-full h-full bg-viewer-bg flex items-center justify-center">
        <div className="text-center">
          <p className="text-signal-neg text-sm">{error}</p>
          <p className="text-viewer-text-dim text-xs mt-2">BrainBrowser requires internet access</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-viewer-bg rounded-lg overflow-hidden">
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center z-10 bg-viewer-bg">
          <div className="text-center">
            <Loader2 size={32} className="animate-spin text-accent mx-auto mb-3" />
            <p className="text-viewer-text-muted text-sm">Loading BrainBrowser...</p>
            <p className="text-viewer-text-dim text-xs mt-1">McGill cortical surface viewer</p>
          </div>
        </div>
      )}
      {blobUrl.current && (
        <iframe
          ref={iframeRef}
          src={blobUrl.current}
          className="w-full h-full border-0"
          sandbox="allow-scripts allow-same-origin"
          title="BrainBrowser Surface Viewer"
        />
      )}
    </div>
  );
}
