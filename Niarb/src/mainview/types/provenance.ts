export type ProvenanceKind =
  | 'dataset_loaded'
  | 'groups_assigned'
  | 'preprocessing_run'
  | 'analysis_run'
  | 'export';

interface BaseEvent {
  id: string;
  ts: string; // ISO timestamp
  title: string; // short human label, e.g. "Motion correction"
}

export interface DatasetLoadedEvent extends BaseEvent {
  kind: 'dataset_loaded';
  fileCount: number;
  formats: string[];
}
export interface GroupsAssignedEvent extends BaseEvent {
  kind: 'groups_assigned';
  groups: { name: string; count: number }[];
}
export interface PreprocessingRunEvent extends BaseEvent {
  kind: 'preprocessing_run';
  step: string;
  params: Record<string, string | number | boolean>;
  metrics?: Record<string, number>;
}
export interface AnalysisRunEvent extends BaseEvent {
  kind: 'analysis_run';
  goal: string;
  algorithm: string;
  params: Record<string, string | number | boolean>;
  metrics?: Record<string, number>;
}
export interface ExportEvent extends BaseEvent {
  kind: 'export';
  format: string;
  options: Record<string, boolean>;
}

export type ProvenanceEvent =
  | DatasetLoadedEvent
  | GroupsAssignedEvent
  | PreprocessingRunEvent
  | AnalysisRunEvent
  | ExportEvent;

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
/** What callers pass to recordAction — id + ts are assigned by the store. */
export type ProvenanceInput = DistributiveOmit<ProvenanceEvent, 'id' | 'ts'>;

export interface ProvenanceSession {
  sessionId: string;
  startedAt: string;
  events: ProvenanceEvent[];
}
