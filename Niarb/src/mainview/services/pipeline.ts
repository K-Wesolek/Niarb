export type StageId =
  | 'upload' | 'preprocessing' | 'visualization' | 'analysis' | 'notebook' | 'export';
export type StageStatus = 'done' | 'active' | 'pending';

export interface PipelineInput {
  currentPage: string;
  hasDataset: boolean;
  preprocessingDone: boolean;
  hasActiveVolume: boolean;
  analysisDone: boolean;
  hasProvenance: boolean;
  exported: boolean;
}

export interface PipelineStage {
  id: StageId;
  label: string;
  status: StageStatus;
}

const ORDER: { id: StageId; label: string }[] = [
  { id: 'upload', label: 'Upload' },
  { id: 'preprocessing', label: 'Preprocessing' },
  { id: 'visualization', label: 'Visualize' },
  { id: 'analysis', label: 'Analysis' },
  { id: 'notebook', label: 'Notebook' },
  { id: 'export', label: 'Export' },
];

export function derivePipelineState(input: PipelineInput): PipelineStage[] {
  const done: Record<StageId, boolean> = {
    upload: input.hasDataset,
    preprocessing: input.preprocessingDone,
    visualization: input.hasActiveVolume,
    analysis: input.analysisDone,
    notebook: input.hasProvenance,
    export: input.exported,
  };
  return ORDER.map(({ id, label }) => ({
    id,
    label,
    status: input.currentPage === id ? 'active' : done[id] ? 'done' : 'pending',
  }));
}
