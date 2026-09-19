import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  AppPage,
  Dataset,
  DatasetFile,
  PreprocessingResult,
  AnalysisResult,
  ViewerState,
  BackendStatus,
  NiftiVolume,
} from '../types';

interface AppState {
  // Navigation
  currentPage: AppPage;
  setCurrentPage: (page: AppPage) => void;

  // Backend
  backendStatus: BackendStatus;
  setBackendStatus: (status: BackendStatus) => void;

  // Dataset
  dataset: Dataset | null;
  setDataset: (dataset: Dataset | null) => void;
  addFiles: (files: DatasetFile[]) => void;
  updateFile: (id: string, updates: Partial<DatasetFile>) => void;
  removeFile: (id: string) => void;
  /** Add a file the backend already holds (e.g. a preprocessing output) unless
   *  a file with the same server path is in the session. Returns its id. */
  ensureServerFile: (file: Omit<DatasetFile, 'id' | 'loaded'> & { id?: string }) => string;
  clearAllFiles: () => void;

  // Active volume (currently viewed)
  activeVolume: NiftiVolume | null;
  activeFileId: string | null;
  setActiveVolume: (volume: NiftiVolume | null, fileId: string | null) => void;

  // Preprocessing
  preprocessingResults: PreprocessingResult[];
  setPreprocessingResults: (results: PreprocessingResult[]) => void;
  updatePreprocessingStep: (step: string, updates: Partial<PreprocessingResult>) => void;

  // Analysis
  analysisResults: AnalysisResult[];
  addAnalysisResult: (result: AnalysisResult) => void;
  updateAnalysisResult: (id: string, updates: Partial<AnalysisResult>) => void;
  activeAnalysisId: string | null;
  setActiveAnalysisId: (id: string | null) => void;

  // Viewer
  viewerState: ViewerState;
  updateViewerState: (updates: Partial<ViewerState>) => void;

  // UI
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  setTheme: (theme: 'light' | 'dark') => void;
  notifications: { id: string; type: 'info' | 'success' | 'warning' | 'error'; message: string }[];
  addNotification: (type: 'info' | 'success' | 'warning' | 'error', message: string) => void;
  removeNotification: (id: string) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
  // Navigation
  currentPage: 'upload',
  setCurrentPage: (page) => set({ currentPage: page }),

  // Backend
  backendStatus: { connected: false },
  setBackendStatus: (status) => set({ backendStatus: status }),

  // Dataset
  dataset: null,
  setDataset: (dataset) => set({ dataset }),
  addFiles: (files) =>
    set((state) => {
      const dataset = state.dataset || {
        id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 9),
        name: 'New Dataset',
        files: [],
        groups: [],
        createdAt: new Date().toISOString(),
      };
      const allFiles = [...dataset.files, ...files];
      // Auto-select first loaded volume if none is active
      let activeVolume = state.activeVolume;
      let activeFileId = state.activeFileId;
      if (!activeVolume) {
        const firstLoaded = allFiles.find((f) => f.loaded && f.volume);
        if (firstLoaded?.volume) {
          activeVolume = firstLoaded.volume;
          activeFileId = firstLoaded.id;
        }
      }
      return {
        dataset: { ...dataset, files: allFiles },
        activeVolume,
        activeFileId,
      };
    }),
  updateFile: (id, updates) =>
    set((state) => {
      if (!state.dataset) return state;
      return {
        dataset: {
          ...state.dataset,
          files: state.dataset.files.map((f) => (f.id === id ? { ...f, ...updates } : f)),
        },
      };
    }),
  ensureServerFile: (file) => {
    const existing = get().dataset?.files.find(
      (f) => f.serverPath && f.serverPath === file.serverPath,
    );
    if (existing) return existing.id;
    const id =
      file.id ??
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : Math.random().toString(36).substring(2, 9));
    get().addFiles([{ ...file, id, loaded: false }]);
    return id;
  },
  removeFile: (id) =>
    set((state) => {
      if (!state.dataset) return state;
      return {
        dataset: {
          ...state.dataset,
          files: state.dataset.files.filter((f) => f.id !== id),
        },
      };
    }),
  clearAllFiles: () =>
    set((state) => ({
      dataset: state.dataset ? { ...state.dataset, files: [] } : null,
      activeVolume: null,
      activeFileId: null,
    })),

  // Active volume
  activeVolume: null,
  activeFileId: null,
  setActiveVolume: (volume, fileId) => set({ activeVolume: volume, activeFileId: fileId }),

  // Preprocessing
  preprocessingResults: [],
  setPreprocessingResults: (results) => set({ preprocessingResults: results }),
  updatePreprocessingStep: (step, updates) =>
    set((state) => ({
      preprocessingResults: state.preprocessingResults.map((r) =>
        r.step === step ? { ...r, ...updates } : r
      ),
    })),

  // Analysis
  analysisResults: [],
  addAnalysisResult: (result) =>
    set((state) => ({ analysisResults: [...state.analysisResults, result] })),
  updateAnalysisResult: (id, updates) =>
    set((state) => ({
      analysisResults: state.analysisResults.map((r) =>
        r.id === id ? { ...r, ...updates } : r
      ),
    })),
  activeAnalysisId: null,
  setActiveAnalysisId: (id) => set({ activeAnalysisId: id }),

  // Viewer
  viewerState: {
    mode: '2d',
    sliceView: 'all',
    sliceAxis: 'axial',
    sliceIndex: { axial: 90, sagittal: 90, coronal: 90 },
    opacity: 0.7,
    threshold: 0.5,
    colormap: 'hot',
    showLabels: true,
    showCrosshair: true,
    activeOverlay: null,
    selectedRegion: null,
  },
  updateViewerState: (updates) =>
    set((state) => ({ viewerState: { ...state.viewerState, ...updates } })),

  // UI
  sidebarCollapsed: false,
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  theme: 'light',
  toggleTheme: () => set((state) => ({ theme: state.theme === 'light' ? 'dark' : 'light' })),
  setTheme: (theme) => set({ theme }),
  notifications: [],
  addNotification: (type, message) =>
    set((state) => ({
      notifications: [
        ...state.notifications,
        { 
          id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 9), 
          type, 
          message 
        },
      ],
    })),
  removeNotification: (id) =>
    set((state) => ({
      notifications: state.notifications.filter((n) => n.id !== id),
    })),
}),
    {
      name: 'niarb-app-state',
      partialize: (state) => ({
        // Only persist lightweight UI state — never large data or binary blobs.
        // Dataset files, analysis results, and preprocessing results should be
        // rehydrated from the backend or re-loaded by the user on next session.
        currentPage: state.currentPage,
        viewerState: state.viewerState,
        // The volume itself is rebuilt from the backend on start-up
        // (services/sessionRestore.ts); only which file was open is kept.
        activeFileId: state.activeFileId,
        sidebarCollapsed: state.sidebarCollapsed,
        theme: state.theme,
        // Store only file metadata (names, sizes, groups) — NOT volume data.
        dataset: state.dataset ? {
          ...state.dataset,
          files: state.dataset.files.map((f) => ({
            id: f.id,
            name: f.name,
            size: f.size,
            format: f.format,
            label: f.label,
            serverPath: f.serverPath,
            origin: f.origin,
            sourceStep: f.sourceStep,
            derivedFromId: f.derivedFromId,
            // Never persist these — will be re-parsed on demand:
            loaded: false,
            volume: undefined,
            path: f.path,
          })),
        } : null,
        // Persist only lightweight analysis metadata — strip plots and large data.
        // Full results are kept in memory during the session and re-fetched from
        // the backend task store on restart.
        analysisResults: state.analysisResults.map((r) => ({
          id: r.id,
          config: r.config,
          status: r.status,
          progress: r.progress,
          message: r.message,
          metrics: r.metrics,
          // Strip plots (base64 blobs) to avoid localStorage overflow.
          plots: undefined,
          significantRegions: r.significantRegions,
          featureImportance: r.featureImportance,
          confusionMatrix: r.confusionMatrix,
          rocCurve: r.rocCurve,
          clusterLabels: r.clusterLabels,
          reducedDimensions: r.reducedDimensions,
          cvScores: r.cvScores,
          explainedVarianceRatio: r.explainedVarianceRatio,
          summary: r.summary,
        })),
        preprocessingResults: state.preprocessingResults,
      }),
      // v1: ViewMode became '2d' | '2d3d' ('3d' alone and '+ Surface' were removed).
      version: 1,
      migrate: (persisted: unknown) => {
        const vs = (persisted as { viewerState?: { mode?: string } } | null)?.viewerState;
        if (vs && vs.mode !== '2d' && vs.mode !== '2d3d') {
          vs.mode = vs.mode === '3d' ? '2d3d' : '2d';
        }
        return persisted as never;
      },
    },
  ),
);
