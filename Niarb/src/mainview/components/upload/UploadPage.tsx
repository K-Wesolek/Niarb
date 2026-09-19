import { useState, useCallback, useRef, useEffect } from 'react';
import { Upload, FileText, X, Eye, ArrowRight, FolderOpen, FolderInput, Filter, Trash2, Sparkles, Brain, Activity, Loader2, Wand2, CheckCircle2, Layers } from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { InfoCard } from '../common/Tooltip';
import { useAppStore } from '../../stores/appStore';
import { loadNiftiFile } from '../../services/niftiLoader';
import { cacheFile, clearFileCache } from '../../services/fileCache';
import { api } from '../../services/api';
import type { DatasetFile } from '../../types';
import type { SampleMeta } from '../../services/api';
import { usePersistentState } from '../../stores/uiStateStore';
import { ensureVolume } from '../../services/sessionRestore';

export function UploadPage() {
  const { dataset, addFiles, removeFile, clearAllFiles, updateFile, setActiveVolume, setCurrentPage, addNotification, backendStatus } =
    useAppStore();
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState({ current: 0, total: 0, fileName: '', startTime: 0 });
  const [subfolderFilter, setSubfolderFilter] = usePersistentState('upload.subfolderFilter', '');
  const folderInputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(false);

  // ===== Bundled datasets — real scans, fully offline =====
  const [samples, setSamples] = useState<SampleMeta[]>([]);
  const [samplesLoading, setSamplesLoading] = useState(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);

  useEffect(() => {
    if (!backendStatus.connected) return;
    setSamplesLoading(true);
    api
      .listSamples()
      .then((s) => setSamples(s.filter((x) => x.featured)))
      .catch(() => {/* backend gone — silent; banner already shown */})
      .finally(() => setSamplesLoading(false));
  }, [backendStatus.connected]);

  const loadedSampleNames = new Set((dataset?.files ?? []).filter((f) => f.origin === 'sample').map((f) => f.name));

  const handleLoadSample = useCallback(
    async (sample: SampleMeta) => {
      setLoadingSampleId(sample.id);
      try {
        const result = await api.loadSample(sample.id);
        const datasetFile: DatasetFile = {
          id: result.id,
          name: sample.name,
          path: sample.path.split('/').pop() || sample.name,
          size: 0,
          format: 'nifti',
          loaded: false,
          serverPath: result.path,
          origin: 'sample',
        };
        addFiles([datasetFile]);
        // Parse it in the browser too, so the viewer and the BOLD chart work.
        const volume = await ensureVolume(result.id);
        if (volume && !useAppStore.getState().activeVolume) setActiveVolume(volume, result.id);
        addNotification('success', `Loaded "${sample.name}".`);
      } catch (err) {
        addNotification('error', `Failed to load sample: ${err instanceof Error ? err.message : 'unknown error'}`);
      } finally {
        setLoadingSampleId(null);
      }
    },
    [addFiles, addNotification, setActiveVolume],
  );

  const sampleIcon = (sample: SampleMeta) => {
    if (sample.use_for === 'overlay') return <Layers size={18} className="text-accent" />;
    if (sample.modality.startsWith('fmri')) return <Activity size={18} className="text-accent" />;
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
    const allFiles: File[] = [];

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
        const children = await readDir(entry as FileSystemDirectoryEntry);
        for (const child of children) {
          if (child.isFile && isValidNeuroimagingFile(child.name)) {
            allFiles.push(await getFile(child as FileSystemFileEntry));
          }
        }
      } else if (entry.isFile && isValidNeuroimagingFile(entry.name)) {
        allFiles.push(await getFile(entry as FileSystemFileEntry));
      }
    }

    if (allFiles.length === 0) {
      addNotification('warning', 'No valid NIfTI or DICOM files found in the selected folders.');
      setIsLoading(false);
      return;
    }

    await loadFiles(allFiles);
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
    const picked: File[] = [];
    for (const file of files) {
      if (!isValidNeuroimagingFile(file.name)) continue;
      const relPath = (file as any).webkitRelativePath || '';
      const parts = relPath.split('/');

      // If a subfolder filter is set, only include files from paths containing that folder name
      // e.g. filter="anat" matches sub-01/anat/T1w.nii.gz
      if (filter && !parts.some((p: string) => p.toLowerCase() === filter)) {
        continue;
      }

      picked.push(file);
    }

    if (picked.length === 0) {
      const filterMsg = filter ? ` matching subfolder "${subfolderFilter.trim()}"` : '';
      addNotification('warning', `No valid NIfTI or DICOM files found${filterMsg}.`);
      return;
    }

    setIsLoading(true);
    await loadFiles(picked);
    setIsLoading(false);
  }, [subfolderFilter]);

  const processFiles = async (files: File[]) => {
    setIsLoading(true);
    const validFiles = files.filter((f) => isValidNeuroimagingFile(f.name));

    if (validFiles.length === 0) {
      addNotification('warning', 'No valid NIfTI or DICOM files found. Please upload .nii, .nii.gz, or .dcm files.');
      setIsLoading(false);
      return;
    }

    await loadFiles(validFiles);
    setIsLoading(false);
  };

  const cancelUpload = useCallback(() => {
    cancelRef.current = true;
  }, []);

  const loadFiles = async (toLoad: File[]) => {
    const newFiles: DatasetFile[] = [];
    const startTime = Date.now();
    cancelRef.current = false;
    setLoadingProgress({ current: 0, total: toLoad.length, fileName: '', startTime });

    // Validate total size before loading — prevent browser OOM
    const MAX_TOTAL_SIZE = 2 * 1024 * 1024 * 1024; // 2GB
    const totalSize = toLoad.reduce((sum, f) => sum + f.size, 0);
    if (totalSize > MAX_TOTAL_SIZE) {
      const sizeMB = (totalSize / 1024 / 1024).toFixed(0);
      addNotification('error',
        `Total file size (${sizeMB} MB) exceeds the 2 GB browser preview limit. ` +
        'Files will still be available for backend preprocessing and analysis — ' +
        'upload them and proceed to Preprocessing without browser-side preview.'
      );
      // Still allow upload for backend processing — skip NIfTI parsing
    }

    for (let i = 0; i < toLoad.length; i++) {
      if (cancelRef.current) {
        addNotification('info', `Upload cancelled. ${newFiles.length} of ${toLoad.length} files loaded.`);
        break;
      }
      const file = toLoad[i];
      setLoadingProgress({ current: i + 1, total: toLoad.length, fileName: file.name, startTime });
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
        origin: 'upload',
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

    setLoadingProgress({ current: toLoad.length, total: toLoad.length, fileName: '', startTime });
    addFiles(newFiles);
    const loadedCount = newFiles.filter((f) => f.loaded).length;
    const skippedCount = newFiles.length - loadedCount;
    const skippedMsg = skippedCount > 0 ? ` (${skippedCount} too large for preview but available for processing)` : '';
    addNotification('success', `${newFiles.length} file(s) loaded${skippedMsg}`);
  };

  const handlePreview = async (file: DatasetFile) => {
    const volume = await ensureVolume(file.id);
    if (volume) {
      setActiveVolume(volume, file.id);
      setCurrentPage('visualization');
    } else if (file.volume) {
      setActiveVolume(file.volume, file.id);
      setCurrentPage('visualization');
    }
  };

  const files = dataset?.files || [];
  const hasFiles = files.length > 0;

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
          description="Load your own MRI / fMRI scans (drag & drop files or a whole folder), or start from one of the bundled datasets below. Structural vs functional is detected automatically."
          learnMore="Supported formats: NIfTI (.nii, .nii.gz) and DICOM (.dcm). Your original files are never modified — every processing step writes a new file."
        />

        {/* Bundled datasets — real scans, embedded in the app, no network */}
        {backendStatus.connected && (samples.length > 0 || samplesLoading) && (
          <div className="bg-surface-2 rounded-xl border border-line p-4">
            <h3 className="font-semibold text-ink flex items-center gap-2 text-sm mb-1">
              <Sparkles size={16} className="text-accent" />
              Bundled datasets
              <span className="text-xs font-normal text-ink-muted">— built into Niarb, work offline</span>
            </h3>
            <p className="text-xs text-ink-muted mb-3">
              Real scans of one subject from OpenNeuro ds000003 (public domain): raw versions to
              practise preprocessing on, cleaned versions to explore, and the MNI152 brain.
            </p>
            {samplesLoading ? (
              <p className="text-xs text-ink-muted">Loading datasets…</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {samples.map((s) => {
                  const loaded = loadedSampleNames.has(s.name);
                  return (
                    <button
                      key={s.id}
                      onClick={() => handleLoadSample(s)}
                      disabled={loadingSampleId !== null}
                      className="flex items-start gap-2.5 px-3 py-3 bg-surface border border-line rounded-lg hover:border-accent hover:bg-accent-soft text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <span className="mt-0.5 flex-shrink-0">
                        {loadingSampleId === s.id ? (
                          <Loader2 size={18} className="text-accent animate-spin" />
                        ) : (
                          sampleIcon(s)
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
                          <span className="truncate">{s.name}</span>
                          {loaded && <CheckCircle2 size={13} className="text-signal-pos flex-shrink-0" />}
                        </span>
                        <span className="block text-xs text-ink-muted leading-snug mt-0.5">{s.description}</span>
                        <span className="flex flex-wrap gap-1 mt-1.5">
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded ${
                              s.stage === 'raw'
                                ? 'bg-signal-warn-soft text-signal-warn'
                                : 'bg-signal-pos-soft text-signal-pos'
                            }`}
                          >
                            {s.stage === 'raw' ? <Wand2 size={10} /> : <CheckCircle2 size={10} />}
                            {s.stage === 'raw' ? 'not cleaned' : 'cleaned'}
                          </span>
                          <span className="text-[10px] uppercase tracking-wide text-ink-muted bg-surface-3 px-1.5 py-0.5 rounded">
                            {s.modality.startsWith('fmri') ? 'fMRI 4D' : 'structural 3D'}
                          </span>
                          <span className="text-[10px] uppercase tracking-wide text-ink-muted bg-surface-3 px-1.5 py-0.5 rounded">
                            for {s.use_for}
                          </span>
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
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
                Drop single files or a whole BIDS folder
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
                      {file.size > 0 && <span>{(file.size / 1024 / 1024).toFixed(1)} MB</span>}
                      {file.origin === 'preprocessed' && (
                        <span className="bg-accent-soft text-accent px-1.5 py-0.5 rounded">
                          {file.sourceStep ? `output of ${file.sourceStep}` : 'preprocessed'}
                        </span>
                      )}
                      <span className="uppercase bg-surface-3 px-1.5 py-0.5 rounded">
                        {file.format}
                      </span>
                      {file.volume && (
                        <span>{file.volume.shape.join(' x ')}</span>
                      )}
                      {file.loaded ? (
                        <span className="text-signal-pos">Loaded</span>
                      ) : file.serverPath ? (
                        <span className="text-ink-muted">On backend — opens on demand</span>
                      ) : (
                        <span className="text-signal-warn">Pending</span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1">
                    {(file.volume || file.serverPath) && (
                      <button
                        onClick={() => void handlePreview(file)}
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
