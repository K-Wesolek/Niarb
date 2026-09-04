import { useState, useCallback, useRef, useEffect } from 'react';
import { Upload, FileText, X, Eye, ArrowRight, FolderOpen, AlertCircle, Table, Users, FolderInput, Filter, Trash2, Sparkles, Download as DownloadIcon, Brain, Activity } from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { InfoCard } from '../common/Tooltip';
import { useAppStore } from '../../stores/appStore';
import { useProvenanceStore } from '../../stores/provenanceStore';
import { loadNiftiFile } from '../../services/niftiLoader';
import { cacheFile, clearFileCache } from '../../services/fileCache';
import { api } from '../../services/api';
import type { DatasetFile } from '../../types';

export function UploadPage() {
  const { dataset, addFiles, removeFile, clearAllFiles, updateFile, setActiveVolume, setCurrentPage, addNotification, backendStatus } =
    useAppStore();
  const recordAction = useProvenanceStore((s) => s.recordAction);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [groupAssignment, setGroupAssignment] = useState<Record<string, string>>({});
  const [bulkGroup, setBulkGroup] = useState('');
  const [loadingProgress, setLoadingProgress] = useState({ current: 0, total: 0, fileName: '', startTime: 0 });
  const [subfolderFilter, setSubfolderFilter] = useState('');
  const folderInputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(false);

  // ===== Bundled sample datasets (WP1) =====
  type SampleMeta = { id: string; name: string; modality: string; path: string; description: string };
  const [samples, setSamples] = useState<SampleMeta[]>([]);
  const [samplesLoading, setSamplesLoading] = useState(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [richerStatus, setRicherStatus] = useState<string | null>(null);
  const [fetchingRicher, setFetchingRicher] = useState(false);

  useEffect(() => {
    if (!backendStatus.connected) return;
    setSamplesLoading(true);
    api
      .listSamples()
      .then((s) => setSamples(s))
      .catch(() => {/* backend gone — silent; banner already shown */})
      .finally(() => setSamplesLoading(false));
  }, [backendStatus.connected]);

  const handleLoadSample = useCallback(
    async (sample: SampleMeta) => {
      setLoadingSampleId(sample.id);
      try {
        const result = await api.loadSample(sample.id);
        if (result.format === 'group') {
          // Multi-subject: each backend file becomes a DatasetFile with label-based group.
          const newFiles: DatasetFile[] = result.files.map((f) => {
            const name = f.path.split('/').pop() || `subject_${f.label}`;
            return {
              id: f.id,
              name,
              path: name,
              size: 0,
              format: 'nifti',
              loaded: false,
              group: result.groups[f.label] ?? `group_${f.label}`,
              serverPath: f.path,
            };
          });
          addFiles(newFiles);
          recordAction({
            kind: 'dataset_loaded',
            title: `Sample loaded: ${sample.name}`,
            fileCount: newFiles.length,
            formats: ['nifti'],
          });
          addNotification('success', `Loaded ${newFiles.length} files from sample "${sample.name}" (groups: ${result.groups.join(', ')}).`);
        } else {
          const name = result.path.split('/').pop() || sample.name;
          const datasetFile: DatasetFile = {
            id: result.id,
            name,
            path: name,
            size: 0,
            format: 'nifti',
            loaded: false,
            serverPath: result.path,
          };
          // Best-effort: enrich size + shape via /file/info
          try {
            const info = await api.getFileInfo(result.path);
            (datasetFile as DatasetFile & { shape?: number[] }).path = name;
            // Stash shape on a synthetic volume header so the list shows dims.
            datasetFile.volume = {
              header: { dims: info.shape, pixDims: info.voxel_size, datatypeCode: 16, description: info.description, affine: [], voxOffset: 0 },
              data: new Float32Array(0),
              shape: [info.shape[0] ?? 0, info.shape[1] ?? 0, info.shape[2] ?? 0],
              timepoints: info.shape[3] ?? 1,
              min: 0,
              max: 0,
            };
          } catch {/* non-fatal — file still usable for backend */}
          addFiles([datasetFile]);
          recordAction({
            kind: 'dataset_loaded',
            title: `Sample loaded: ${sample.name}`,
            fileCount: 1,
            formats: ['nifti'],
          });
          addNotification('success', `Loaded sample "${sample.name}".`);
        }
      } catch (err) {
        addNotification('error', `Failed to load sample: ${err instanceof Error ? err.message : 'unknown error'}`);
      } finally {
        setLoadingSampleId(null);
      }
    },
    [addFiles, addNotification, recordAction],
  );

  const handleFetchRicher = useCallback(async () => {
    setFetchingRicher(true);
    setRicherStatus(null);
    try {
      const res = await api.fetchRicherSamples(5);
      if (res.status === 'ok') {
        setRicherStatus(`Downloaded ${res.n_subjects ?? 0} subjects from development_fmri.`);
        addNotification('success', `Richer dataset fetched (${res.n_subjects ?? 0} subjects). Reloading sample list…`);
        // Refresh the sample list so the new entries show up.
        try { setSamples(await api.listSamples()); } catch {/* noop */}
      } else {
        setRicherStatus(res.message || 'Could not fetch richer dataset (offline).');
        addNotification('info', res.message || 'Richer dataset unavailable (likely offline).');
      }
    } catch (err) {
      setRicherStatus(err instanceof Error ? err.message : 'Fetch failed');
      addNotification('error', 'Could not contact backend to fetch richer dataset.');
    } finally {
      setFetchingRicher(false);
    }
  }, [addNotification]);

  const sampleIcon = (modality: string) => {
    if (modality === 'fmri_rest' || modality === 'fmri_4d') return <Activity size={18} className="text-accent" />;
    if (modality === 'group') return <Users size={18} className="text-accent" />;
    return <Brain size={18} className="text-accent" />;
  };

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback(() => {
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);

      // Check for folder drops via DataTransferItem
      const items = Array.from(e.dataTransfer.items || []);
      const entries: FileSystemEntry[] = [];
      for (const item of items) {
        const entry = item.webkitGetAsEntry?.();
        if (entry) entries.push(entry);
      }

      if (entries.some((e) => e.isDirectory)) {
        // Process directories — use folder names as group labels
        await processDirectoryEntries(entries);
      } else {
        const files = Array.from(e.dataTransfer.files);
        await processFiles(files);
      }
    },
    []
  );

  const processDirectoryEntries = async (entries: FileSystemEntry[]) => {
    setIsLoading(true);
    const allFiles: { file: File; group: string }[] = [];

    const readDir = (dirEntry: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> => {
      return new Promise((resolve) => {
        const reader = dirEntry.createReader();
        reader.readEntries((results) => resolve(Array.from(results)));
      });
    };

    const getFile = (fileEntry: FileSystemFileEntry): Promise<File> => {
      return new Promise((resolve) => fileEntry.file(resolve));
    };

    for (const entry of entries) {
      if (entry.isDirectory) {
        const groupName = entry.name;
        const children = await readDir(entry as FileSystemDirectoryEntry);
        for (const child of children) {
          if (child.isFile && isValidNeuroimagingFile(child.name)) {
            const file = await getFile(child as FileSystemFileEntry);
            allFiles.push({ file, group: groupName });
          }
        }
      } else if (entry.isFile && isValidNeuroimagingFile(entry.name)) {
        const file = await getFile(entry as FileSystemFileEntry);
        allFiles.push({ file, group: '' });
      }
    }

    if (allFiles.length === 0) {
      addNotification('warning', 'No valid NIfTI or DICOM files found in the selected folders.');
      setIsLoading(false);
      return;
    }

    await loadFilesWithGroups(allFiles);
    setIsLoading(false);
  };

  const isValidNeuroimagingFile = (name: string): boolean => {
    const lower = name.toLowerCase();
    return lower.endsWith('.nii') || lower.endsWith('.nii.gz') || lower.endsWith('.dcm') || lower.endsWith('.dicom');
  };

  const handleFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    await processFiles(files);
  }, []);

  const handleFolderSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const filter = subfolderFilter.trim().toLowerCase();
    // Group by parent folder from webkitRelativePath
    const grouped: { file: File; group: string }[] = [];
    for (const file of files) {
      if (!isValidNeuroimagingFile(file.name)) continue;
      const relPath = (file as any).webkitRelativePath || '';
      const parts = relPath.split('/');

      // If a subfolder filter is set, only include files from paths containing that folder name
      // e.g. filter="anat" matches sub-01/anat/T1w.nii.gz
      if (filter && !parts.some((p: string) => p.toLowerCase() === filter)) {
        continue;
      }

      // Use the top-level folder (subject) as group name
      const group = parts.length >= 2 ? parts[0] : '';
      grouped.push({ file, group });
    }

    if (grouped.length === 0) {
      const filterMsg = filter ? ` matching subfolder "${subfolderFilter.trim()}"` : '';
      addNotification('warning', `No valid NIfTI or DICOM files found${filterMsg}.`);
      return;
    }

    setIsLoading(true);
    await loadFilesWithGroups(grouped);
    setIsLoading(false);
  }, [subfolderFilter]);

  // Load TSV/CSV file for group assignments
  const handleGroupFileUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const text = await file.text();
    const lines = text.trim().split('\n');
    const sep = file.name.endsWith('.tsv') || text.includes('\t') ? '\t' : ',';

    // Parse header
    const header = lines[0].split(sep).map((h) => h.trim().toLowerCase());
    const nameCol = header.findIndex((h) => ['filename', 'file', 'name', 'subject', 'participant_id', 'sub'].includes(h));
    const groupCol = header.findIndex((h) => ['group', 'label', 'class', 'condition', 'diagnosis'].includes(h));

    if (nameCol === -1 || groupCol === -1) {
      addNotification('error', 'TSV/CSV must have columns for filename (filename/file/name/subject/participant_id) and group (group/label/class/condition/diagnosis).');
      return;
    }

    const mappings: Record<string, string> = {};
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(sep).map((c) => c.trim());
      if (cols[nameCol] && cols[groupCol]) {
        mappings[cols[nameCol]] = cols[groupCol];
      }
    }

    // Apply mappings to existing files
    const files = dataset?.files || [];
    let matched = 0;
    for (const f of files) {
      // Match by exact name or by substring
      const matchKey = Object.keys(mappings).find(
        (key) => f.name === key || f.name.startsWith(key) || f.name.includes(key)
      );
      if (matchKey) {
        updateFile(f.id, { group: mappings[matchKey] });
        setGroupAssignment((prev) => ({ ...prev, [f.id]: mappings[matchKey] }));
        matched++;
      }
    }

    addNotification('success', `Applied group labels to ${matched}/${files.length} files from ${file.name}`);
  }, [dataset, updateFile, addNotification]);

  const processFiles = async (files: File[]) => {
    setIsLoading(true);
    const validFiles = files.filter((f) => isValidNeuroimagingFile(f.name));

    if (validFiles.length === 0) {
      addNotification('warning', 'No valid NIfTI or DICOM files found. Please upload .nii, .nii.gz, or .dcm files.');
      setIsLoading(false);
      return;
    }

    await loadFilesWithGroups(validFiles.map((f) => ({ file: f, group: '' })));
    setIsLoading(false);
  };

  const cancelUpload = useCallback(() => {
    cancelRef.current = true;
  }, []);

  const loadFilesWithGroups = async (filesWithGroups: { file: File; group: string }[]) => {
    const newFiles: DatasetFile[] = [];
    const startTime = Date.now();
    cancelRef.current = false;
    setLoadingProgress({ current: 0, total: filesWithGroups.length, fileName: '', startTime });

    // Validate total size before loading — prevent browser OOM
    const MAX_TOTAL_SIZE = 2 * 1024 * 1024 * 1024; // 2GB
    const totalSize = filesWithGroups.reduce((sum, f) => sum + f.file.size, 0);
    if (totalSize > MAX_TOTAL_SIZE) {
      const sizeMB = (totalSize / 1024 / 1024).toFixed(0);
      addNotification('error',
        `Total file size (${sizeMB} MB) exceeds the 2 GB browser preview limit. ` +
        'Files will still be available for backend preprocessing and analysis — ' +
        'upload them and proceed to Preprocessing without browser-side preview.'
      );
      // Still allow upload for backend processing — skip NIfTI parsing
    }

    for (let i = 0; i < filesWithGroups.length; i++) {
      if (cancelRef.current) {
        addNotification('info', `Upload cancelled. ${newFiles.length} of ${filesWithGroups.length} files loaded.`);
        break;
      }
      const { file, group } = filesWithGroups[i];
      setLoadingProgress({ current: i + 1, total: filesWithGroups.length, fileName: file.name, startTime });
      // Yield to allow React to re-render the progress bar
      await new Promise((resolve) => setTimeout(resolve, 0));

      const format = file.name.endsWith('.dcm') || file.name.endsWith('.dicom') ? 'dicom' : 'nifti';
      const datasetFile: DatasetFile = {
        id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 9),
        name: file.name,
        path: file.name,
        size: file.size,
        format,
        loaded: false,
        group: group || undefined,
      };

      // Cache the original File object for later upload to backend
      cacheFile(datasetFile.id, file);

      // Auto-upload to backend in the background (so serverPath is ready for analysis)
      if (backendStatus.connected) {
        api.uploadFile(file).then((uploadResult) => {
          updateFile(datasetFile.id, { serverPath: uploadResult.path } as any);
        }).catch(() => {
          // Silently fail — file will be uploaded on-demand during analysis
        });
      }

      if (group) {
        setGroupAssignment((prev) => ({ ...prev, [datasetFile.id]: group }));
      }

      // Try to load NIfTI files immediately for preview
      if (format === 'nifti') {
        try {
          const volume = await loadNiftiFile(file);
          datasetFile.loaded = true;
          datasetFile.volume = volume;
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : 'Unknown error';
          console.error(`Failed to load ${file.name}:`, err);
          if (errMsg.includes('allocation failed') || errMsg.includes('out of memory')) {
            const sizeMB = (file.size / 1024 / 1024).toFixed(0);
            addNotification('warning', `${file.name} (${sizeMB} MB) is too large to preview in the browser. It will still be available for backend preprocessing and analysis.`);
          } else {
            addNotification('error', `Failed to parse ${file.name}: ${errMsg}`);
          }
        }
      }

      newFiles.push(datasetFile);
    }

    setLoadingProgress({ current: filesWithGroups.length, total: filesWithGroups.length, fileName: '', startTime });
    addFiles(newFiles);
    recordAction({
      kind: 'dataset_loaded',
      title: 'Dataset loaded',
      fileCount: newFiles.length,
      formats: [...new Set(newFiles.map((f) => f.format))],
    });
    const loadedCount = newFiles.filter((f) => f.loaded).length;
    const skippedCount = newFiles.length - loadedCount;
    const groups = [...new Set(newFiles.map((f) => f.group).filter(Boolean))];
    const groupMsg = groups.length > 0 ? ` (groups: ${groups.join(', ')})` : '';
    const skippedMsg = skippedCount > 0 ? ` (${skippedCount} too large for preview but available for processing)` : '';
    addNotification('success', `${newFiles.length} file(s) loaded${groupMsg}${skippedMsg}`);
  };

  // Bulk group operations
  const applyBulkGroup = () => {
    if (!bulkGroup.trim()) return;
    const selectedFiles = dataset?.files.filter((f) => !f.group) || [];
    for (const f of selectedFiles) {
      updateFile(f.id, { group: bulkGroup.trim() });
      setGroupAssignment((prev) => ({ ...prev, [f.id]: bulkGroup.trim() }));
    }
    const groupCounts: Record<string, number> = {};
    (dataset?.files ?? []).forEach((f) => {
      const g = selectedFiles.some((s) => s.id === f.id) ? bulkGroup.trim() : f.group;
      if (g) groupCounts[g] = (groupCounts[g] || 0) + 1;
    });
    recordAction({
      kind: 'groups_assigned',
      title: 'Groups assigned',
      groups: Object.entries(groupCounts).map(([name, count]) => ({ name, count })),
    });
    addNotification('info', `Assigned "${bulkGroup}" to ${selectedFiles.length} ungrouped files`);
    setBulkGroup('');
  };

  const autoGroupByPattern = () => {
    const files = dataset?.files || [];
    let grouped = 0;
    for (const f of files) {
      // Try to extract group from filename patterns like "sub-01_group-control_..." or "control_sub01.nii"
      const patterns = [
        /group[-_](\w+)/i,
        /^(control|patient|healthy|disease|pre|post|baseline|followup)[-_]/i,
        /[-_](control|patient|healthy|disease|pre|post|baseline|followup)[-_.]/i,
        /^(sub-\w+)[-_]/i,
      ];
      for (const pattern of patterns) {
        const match = f.name.match(pattern);
        if (match) {
          updateFile(f.id, { group: match[1].toLowerCase() });
          setGroupAssignment((prev) => ({ ...prev, [f.id]: match[1].toLowerCase() }));
          grouped++;
          break;
        }
      }
    }
    addNotification('info', `Auto-grouped ${grouped}/${files.length} files by filename pattern`);
  };

  const handlePreview = (file: DatasetFile) => {
    if (file.volume) {
      setActiveVolume(file.volume, file.id);
      setCurrentPage('visualization');
    }
  };

  const handleGroupChange = (fileId: string, group: string) => {
    setGroupAssignment((prev) => ({ ...prev, [fileId]: group }));
    updateFile(fileId, { group });
  };

  const files = dataset?.files || [];
  const hasFiles = files.length > 0;
  const groups = [...new Set(files.map((f) => f.group).filter(Boolean))];

  return (
    <PageLayout
      title="Upload Data"
      subtitle="Import your fMRI / MRI datasets for visualization and analysis"
      actions={
        hasFiles ? (
          <button
            onClick={() => setCurrentPage('preprocessing')}
            className="flex items-center gap-2 px-4 py-2 bg-accent text-white rounded-lg hover:bg-accent transition-colors"
          >
            Continue to Preprocessing <ArrowRight size={16} />
          </button>
        ) : undefined
      }
    >
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Info Card */}
        <InfoCard
          title="Getting Started"
          description="Upload your brain imaging data files. You can drag & drop individual files, select an entire folder (subfolders become group labels), or upload a TSV/CSV to assign groups automatically."
          learnMore="Supported formats: NIfTI (.nii, .nii.gz) and DICOM (.dcm). For group analyses, you can assign groups automatically by: 1) Selecting a folder where each subfolder is a group, 2) Uploading a TSV/CSV with filename-group mappings, 3) Auto-detect from filename patterns, or 4) Manual assignment per file."
        />

        {/* Sample Picker (WP1) */}
        {backendStatus.connected && (samples.length > 0 || samplesLoading) && (
          <div className="bg-surface-2 rounded-xl border border-line p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-ink flex items-center gap-2 text-sm">
                <Sparkles size={16} className="text-accent" />
                Try a bundled sample dataset
                <span className="text-xs font-normal text-ink-muted">— works fully offline</span>
              </h3>
              <button
                onClick={handleFetchRicher}
                disabled={fetchingRicher}
                className="flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink border border-line rounded-token px-2 py-1 disabled:opacity-50"
                title="Optional: fetch a richer multi-subject dataset via nilearn (requires network)"
              >
                <DownloadIcon size={12} />
                {fetchingRicher ? 'Fetching…' : 'Fetch richer dataset'}
              </button>
            </div>
            {samplesLoading ? (
              <p className="text-xs text-ink-muted">Loading samples…</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {samples.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => handleLoadSample(s)}
                    disabled={loadingSampleId !== null}
                    className="flex items-start gap-2 px-3 py-2.5 bg-surface border border-line rounded-lg hover:border-accent hover:bg-accent-soft text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span className="mt-0.5 flex-shrink-0">{sampleIcon(s.modality)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-ink truncate">
                        {s.name}
                        {loadingSampleId === s.id && <span className="ml-1 text-xs text-ink-muted">(loading…)</span>}
                      </span>
                      <span className="block text-xs text-ink-muted leading-snug mt-0.5">{s.description}</span>
                      <span className="inline-block mt-1 text-[10px] uppercase tracking-wide text-ink-muted bg-surface-3 px-1.5 py-0.5 rounded">
                        {s.modality}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
            {richerStatus && (
              <p className="text-xs text-ink-muted mt-3 italic">{richerStatus}</p>
            )}
          </div>
        )}

        {/* Drop Zone */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`relative border-2 border-dashed rounded-xl p-12 text-center transition-all ${isDragging
              ? 'border-accent bg-accent-soft'
              : 'border-line bg-surface-2 hover:border-line'
            }`}
        >
          {isLoading ? (
            <div className="flex flex-col items-center gap-4 w-full max-w-md mx-auto">
              <div className="animate-spin rounded-full h-10 w-10 border-4 border-accent border-t-accent" />
              {loadingProgress.total > 0 && (
                <>
                  <div className="w-full">
                    <div className="flex justify-between text-sm text-ink-muted mb-1">
                      <span>File {loadingProgress.current + 1} of {loadingProgress.total}</span>
                      <span>{Math.round(((loadingProgress.current) / loadingProgress.total) * 100)}%</span>
                    </div>
                    <div className="w-full bg-surface-3 rounded-full h-3 overflow-hidden">
                      <div
                        className="h-3 rounded-full transition-all duration-300"
                        style={{
                          width: `${(loadingProgress.current / loadingProgress.total) * 100}%`,
                          background: 'linear-gradient(90deg, #6366f1, #8b5cf6, #a855f7, #ec4899)',
                        }}
                      />
                    </div>
                  </div>
                  <p className="text-sm text-ink-muted truncate max-w-full">
                    Loading: {loadingProgress.fileName}
                  </p>
                  {loadingProgress.current > 0 && (() => {
                    const elapsed = (Date.now() - loadingProgress.startTime) / 1000;
                    const perFile = elapsed / loadingProgress.current;
                    const remaining = Math.ceil(perFile * (loadingProgress.total - loadingProgress.current));
                    if (remaining > 60) {
                      return <p className="text-xs text-ink-muted">~{Math.ceil(remaining / 60)} min remaining</p>;
                    }
                    return <p className="text-xs text-ink-muted">~{remaining}s remaining</p>;
                  })()}
                  <button
                    onClick={cancelUpload}
                    className="mt-2 flex items-center gap-1.5 px-4 py-1.5 text-sm text-signal-neg bg-signal-neg-soft border border-signal-neg rounded-lg hover:bg-signal-neg-soft transition-colors"
                  >
                    <X size={14} />
                    Cancel
                  </button>
                </>
              )}
              {loadingProgress.total === 0 && <p className="text-ink-muted">Loading files...</p>}
            </div>
          ) : (
            <>
              <Upload
                size={48}
                className={`mx-auto mb-4 ${isDragging ? 'text-accent' : 'text-ink-muted'}`}
              />
              <h3 className="text-lg font-medium text-ink mb-2">
                {isDragging ? 'Drop files or folders here' : 'Drag & drop fMRI / MRI files or folders'}
              </h3>
              <p className="text-ink-muted mb-4">
                Drop a folder to auto-assign groups from subfolder names
              </p>
              {/* Subfolder filter */}
              <div className="flex items-center justify-center gap-2 mb-3">
                <Filter size={16} className="text-ink-muted" />
                <input
                  type="text"
                  placeholder="Subfolder filter (e.g. anat, func)"
                  value={subfolderFilter}
                  onChange={(e) => setSubfolderFilter(e.target.value)}
                  className="w-64 px-3 py-1.5 text-sm text-ink bg-surface border border-line rounded-lg placeholder:text-ink-muted focus:ring-2 focus:ring-accent focus:border-transparent"
                />
                {subfolderFilter && (
                  <span className="text-xs text-accent bg-accent-soft px-2 py-1 rounded">
                    Only loading from &quot;{subfolderFilter}&quot; subfolders
                  </span>
                )}
              </div>

              <div className="flex items-center justify-center gap-3 flex-wrap">
                <label className="inline-flex items-center gap-2 px-5 py-2.5 bg-accent text-white rounded-lg hover:bg-accent cursor-pointer transition-colors">
                  <FolderOpen size={18} />
                  Browse Files
                  <input
                    type="file"
                    multiple
                    accept=".nii,.nii.gz,.dcm,.dicom"
                    onChange={handleFileSelect}
                    className="hidden"
                  />
                </label>
                <label className="inline-flex items-center gap-2 px-5 py-2.5 bg-surface-2 text-ink border border-line rounded-lg hover:bg-surface-3 cursor-pointer transition-colors">
                  <FolderInput size={18} />
                  Select Folder
                  <input
                    ref={folderInputRef}
                    type="file"
                    // @ts-ignore — webkitdirectory is non-standard but widely supported
                    webkitdirectory=""
                    directory=""
                    multiple
                    onChange={handleFolderSelect}
                    className="hidden"
                  />
                </label>
              </div>
              <p className="text-xs text-ink-muted mt-3">
                Supported: .nii, .nii.gz, .dcm, .dicom
              </p>
            </>
          )}
        </div>

        {/* Group Assignment Tools */}
        {hasFiles && (
          <div className="bg-surface-2 rounded-xl shadow-sm border border-line p-4">
            <h3 className="font-semibold text-ink mb-3 flex items-center gap-2">
              <Users size={18} />
              Group Assignment
              {groups.length > 0 && (
                <span className="text-sm font-normal text-ink-muted">
                  ({groups.length} group{groups.length > 1 ? 's' : ''}: {groups.join(', ')})
                </span>
              )}
            </h3>
            <div className="flex flex-wrap gap-3">
              {/* Upload TSV/CSV for group mapping */}
              <label className="inline-flex items-center gap-2 px-3 py-2 text-sm text-ink bg-surface border border-line rounded-lg hover:bg-surface-3 cursor-pointer transition-colors">
                <Table size={16} />
                Load from TSV/CSV
                <input
                  type="file"
                  accept=".tsv,.csv,.txt"
                  onChange={handleGroupFileUpload}
                  className="hidden"
                />
              </label>

              {/* Auto-detect from filenames */}
              <button
                onClick={autoGroupByPattern}
                className="inline-flex items-center gap-2 px-3 py-2 text-sm text-ink bg-surface border border-line rounded-lg hover:bg-surface-3 transition-colors"
              >
                <AlertCircle size={16} />
                Auto-detect from filenames
              </button>

              {/* Bulk assign */}
              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  placeholder="Group name..."
                  value={bulkGroup}
                  onChange={(e) => setBulkGroup(e.target.value)}
                  className="w-32 px-2 py-2 text-sm text-ink bg-surface border border-line rounded-l-lg placeholder:text-ink-muted"
                />
                <button
                  onClick={applyBulkGroup}
                  className="px-3 py-2 text-sm bg-accent-soft text-accent border border-accent rounded-r-lg hover:bg-accent-soft transition-colors"
                >
                  Assign to ungrouped
                </button>
              </div>
            </div>
          </div>
        )}

        {/* File List */}
        {hasFiles && (
          <div className="bg-surface-2 rounded-xl shadow-sm border border-line">
            <div className="px-6 py-4 border-b border-line flex items-center justify-between">
              <h3 className="font-semibold text-ink">
                Uploaded Files ({files.length})
              </h3>
              <button
                onClick={() => {
                  if (window.confirm(`Delete all ${files.length} files? This cannot be undone.`)) {
                    clearAllFiles();
                    clearFileCache();
                    addNotification('info', 'All files removed.');
                  }
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-signal-neg bg-signal-neg-soft border border-signal-neg rounded-lg hover:bg-signal-neg-soft transition-colors"
              >
                <Trash2 size={14} />
                Delete All
              </button>
            </div>
            <div className="divide-y divide-line-soft max-h-96 overflow-y-auto">
              {files.map((file) => (
                <div
                  key={file.id}
                  className="flex items-center gap-4 px-6 py-3 hover:bg-surface-3"
                >
                  <FileText size={20} className="text-accent flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-ink truncate text-sm">{file.name}</p>
                    <div className="flex items-center gap-3 text-xs text-ink-muted">
                      <span>{(file.size / 1024 / 1024).toFixed(1)} MB</span>
                      <span className="uppercase bg-surface-3 px-1.5 py-0.5 rounded">
                        {file.format}
                      </span>
                      {file.volume && (
                        <span>{file.volume.shape.join(' x ')}</span>
                      )}
                      {file.loaded ? (
                        <span className="text-signal-pos">Loaded</span>
                      ) : (
                        <span className="text-signal-warn">Pending</span>
                      )}
                    </div>
                  </div>

                  {/* Group Assignment */}
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-ink-muted">Group:</label>
                    <input
                      type="text"
                      placeholder="e.g., control"
                      value={groupAssignment[file.id] || file.group || ''}
                      onChange={(e) => handleGroupChange(file.id, e.target.value)}
                      className="w-28 px-2 py-1 text-sm border border-line rounded focus:ring-2 focus:ring-accent focus:border-transparent"
                    />
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1">
                    {file.volume && (
                      <button
                        onClick={() => handlePreview(file)}
                        className="p-1.5 text-ink-muted hover:text-accent hover:bg-accent-soft rounded-lg transition-colors"
                        title="Preview in viewer"
                      >
                        <Eye size={16} />
                      </button>
                    )}
                    <button
                      onClick={() => removeFile(file.id)}
                      className="p-1.5 text-ink-muted hover:text-signal-neg hover:bg-signal-neg-soft rounded-lg transition-colors"
                      title="Remove file"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Quick Actions */}
        {hasFiles && (
          <div className="flex gap-4">
            <button
              onClick={() => setCurrentPage('visualization')}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-surface-2 border border-line rounded-lg hover:bg-surface-3 text-ink transition-colors"
            >
              <Eye size={18} />
              Skip to Visualization
            </button>
            <button
              onClick={() => setCurrentPage('preprocessing')}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-3 bg-accent text-white rounded-lg hover:bg-accent transition-colors"
            >
              <ArrowRight size={18} />
              Continue to Preprocessing
            </button>
          </div>
        )}
      </div>
    </PageLayout>
  );
}
