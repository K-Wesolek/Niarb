# Niarb Scientific Rework Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reskin Niarb into a clinical/neuroscientific workstation (light + dark) and add a Notebook tab that records scientific actions as a reproducible Markdown lab notebook and a Jupyter-like Python notebook.

**Architecture:** Frontend-only. A semantic Tailwind token layer (CSS variables, light/dark) replaces raw `gray-*/indigo-*` classes. A persistent shell (StatusBar + PipelineBar) sits above routed pages. A `provenanceStore` collects typed `ProvenanceEvent`s via explicit `recordAction()` calls at 5 scientific points; a recipe registry renders each event to Markdown + Python; the Notebook page presents both views with downloads.

**Tech Stack:** React 18, TypeScript (strict), Zustand (+persist), Tailwind 3, Vite, Vitest (jsdom). Test files MUST live in `src/mainview/__tests__/**/*.test.ts` (vitest `include` only matches that path and `.ts`).

**Conventions:**
- **Node 20 is REQUIRED. Every shell command MUST be prefixed with the nvm
  selector** (the login shell pins Node 18; `.nvmrc` pins 20):
  `source ~/.nvm/nvm.sh && nvm use >/dev/null && <command>`
- Run a single test file:
  `source ~/.nvm/nvm.sh && nvm use >/dev/null && bunx vitest run src/mainview/__tests__/<name>.test.ts`
- Run all tests: `source ~/.nvm/nvm.sh && nvm use >/dev/null && bun run test`
- Build check (typecheck + bundle):
  `source ~/.nvm/nvm.sh && nvm use >/dev/null && bun run build`
- Commit after every task. Branch is `feature/scientific-rework` (already created).
- Project root for all paths: `neurovis (copy)/` (a git repo). Quote the path in shell: `cd "neurovis (copy)"`.

**Task 0 — DONE (baseline, committed `chore: Node 20 baseline ...`):**
`.nvmrc`=20 + `engines.node>=20.19`, `vitest@2.1.9` + `jsdom@24.1.3` added,
`.gitignore` added. Baseline verified green: 21/21 tests, `bun run build`
(vite + electrobun) succeeds under Node 20. Do not redo; start at Task 1.
Note: `npx` is broken here (pulls Node-20-only latest) — use `bunx` instead.

---

## File Structure

New files:
- `src/mainview/theme/tokens.css` — CSS variables for light/dark.
- `src/mainview/theme/applyTheme.ts` — pure helper: theme → document attribute.
- `src/mainview/types/provenance.ts` — event types.
- `src/mainview/stores/provenanceStore.ts` — zustand store + persist.
- `src/mainview/services/provenance/recipes.ts` — per-kind markdown/python recipes + dispatchers.
- `src/mainview/services/provenance/render.ts` — session → md / cells / py / ipynb.
- `src/mainview/services/pipeline.ts` — `derivePipelineState`.
- `src/mainview/components/layout/StatusBar.tsx`
- `src/mainview/components/layout/PipelineBar.tsx`
- `src/mainview/components/common/ParamTable.tsx`
- `src/mainview/components/notebook/NotebookPage.tsx`
- `src/mainview/components/notebook/LabNotebookView.tsx`
- `src/mainview/components/notebook/CodeNotebookView.tsx`
- Tests: `src/mainview/__tests__/{provenanceStore,recipes,render,pipeline,notebookEmpty}.test.ts`

Modified:
- `tailwind.config.js`, `src/mainview/index.css`, `src/mainview/App.tsx`,
  `src/mainview/stores/appStore.ts`, `src/mainview/types/index.ts`,
  `src/mainview/components/layout/Sidebar.tsx`, `.../layout/PageLayout.tsx`,
  page components (token sweep + 5 `recordAction` call sites).

---

## Task 1: Theme tokens + Tailwind semantic colors

**Files:**
- Create: `src/mainview/theme/tokens.css`
- Create: `src/mainview/theme/applyTheme.ts`
- Test: `src/mainview/__tests__/pipeline.test.ts` (theme helper assertion added later in Task 7 file; here we add a dedicated tiny test)
- Test: `src/mainview/__tests__/applyTheme.test.ts`
- Modify: `tailwind.config.js`, `src/mainview/index.css`

- [ ] **Step 1: Write the failing test**

Create `src/mainview/__tests__/applyTheme.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { resolveTheme, themeAttr } from '../theme/applyTheme';

describe('applyTheme helpers', () => {
  it('resolveTheme falls back to light for unknown values', () => {
    expect(resolveTheme('dark')).toBe('dark');
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme(undefined as unknown as string)).toBe('light');
    expect(resolveTheme('weird')).toBe('light');
  });

  it('themeAttr returns the attribute payload for the document element', () => {
    expect(themeAttr('dark')).toEqual({ name: 'data-theme', value: 'dark' });
    expect(themeAttr('light')).toEqual({ name: 'data-theme', value: 'light' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/mainview/__tests__/applyTheme.test.ts`
Expected: FAIL — cannot resolve `../theme/applyTheme`.

- [ ] **Step 3: Create the theme helper**

Create `src/mainview/theme/applyTheme.ts`:

```ts
export type ThemeMode = 'light' | 'dark';

export function resolveTheme(value: string | undefined): ThemeMode {
  return value === 'dark' ? 'dark' : 'light';
}

export function themeAttr(mode: ThemeMode): { name: string; value: ThemeMode } {
  return { name: 'data-theme', value: mode };
}

/** Side-effecting: applies the theme to <html>. Safe to call in browser only. */
export function applyThemeToDocument(mode: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', mode);
  }
}
```

- [ ] **Step 4: Create token stylesheet**

Create `src/mainview/theme/tokens.css`:

```css
:root,
:root[data-theme='light'] {
  --surface: #eef1f4;
  --surface-2: #ffffff;
  --surface-3: #f7f9fa;
  --line: #d8dee4;
  --line-soft: #e2e7ec;
  --text: #1f2933;
  --text-muted: #6b7682;
  --accent: #0d8a7c;
  --accent-soft: #e6f4f1;
  --accent-text: #0d6e63;
  --signal-pos: #1a9b8a;
  --signal-neg: #c0453b;
  --signal-warn: #b7791f;
  --viewer-bg: #1c2530;
  --radius: 5px;
}

:root[data-theme='dark'] {
  --surface: #0e1318;
  --surface-2: #141b22;
  --surface-3: #11171e;
  --line: #232c38;
  --line-soft: #1c2530;
  --text: #c7d0db;
  --text-muted: #7c8896;
  --accent: #2bb6a3;
  --accent-soft: #16242b;
  --accent-text: #5fd0f5;
  --signal-pos: #2bb6a3;
  --signal-neg: #e06b60;
  --signal-warn: #f5a524;
  --viewer-bg: #070a0d;
  --radius: 5px;
}
```

- [ ] **Step 5: Wire tokens into Tailwind and global CSS**

In `tailwind.config.js` replace the `theme` block:

```js
/** @type {import('tailwindcss').Config} */
export default {
	content: ["./src/mainview/**/*.{html,js,ts,jsx,tsx}"],
	theme: {
		extend: {
			colors: {
				surface: 'var(--surface)',
				'surface-2': 'var(--surface-2)',
				'surface-3': 'var(--surface-3)',
				line: 'var(--line)',
				'line-soft': 'var(--line-soft)',
				ink: 'var(--text)',
				'ink-muted': 'var(--text-muted)',
				accent: 'var(--accent)',
				'accent-soft': 'var(--accent-soft)',
				'accent-text': 'var(--accent-text)',
				'signal-pos': 'var(--signal-pos)',
				'signal-neg': 'var(--signal-neg)',
				'signal-warn': 'var(--signal-warn)',
				'viewer-bg': 'var(--viewer-bg)',
			},
			borderRadius: { token: 'var(--radius)' },
		},
	},
	plugins: [],
};
```

In `src/mainview/index.css`, add as the first line (before `@tailwind base;`):

```css
@import './theme/tokens.css';
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run src/mainview/__tests__/applyTheme.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 7: Build check**

Run: `cd "neurovis (copy)" && bun run build`
Expected: build succeeds (no TS errors).

- [ ] **Step 8: Commit**

```bash
git add src/mainview/theme tailwind.config.js src/mainview/index.css src/mainview/__tests__/applyTheme.test.ts
git commit -m "feat(theme): clinical light/dark token layer + tailwind semantic colors"
```

---

## Task 2: appStore theme state + ThemeProvider effect

**Files:**
- Modify: `src/mainview/stores/appStore.ts`
- Modify: `src/mainview/App.tsx`
- Test: `src/mainview/__tests__/appStoreTheme.test.ts`

- [ ] **Step 1: Write the failing test**

Create `src/mainview/__tests__/appStoreTheme.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import { useAppStore } from '../stores/appStore';

describe('appStore theme slice', () => {
  beforeEach(() => useAppStore.setState({ theme: 'light' }));

  it('defaults to light', () => {
    expect(useAppStore.getState().theme).toBe('light');
  });

  it('toggleTheme flips light <-> dark', () => {
    useAppStore.getState().toggleTheme();
    expect(useAppStore.getState().theme).toBe('dark');
    useAppStore.getState().toggleTheme();
    expect(useAppStore.getState().theme).toBe('light');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/mainview/__tests__/appStoreTheme.test.ts`
Expected: FAIL — `theme` / `toggleTheme` undefined.

- [ ] **Step 3: Add theme to appStore**

In `src/mainview/stores/appStore.ts`:

Add to the `AppState` interface (after the `// UI` group, near `sidebarCollapsed`):

```ts
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  setTheme: (theme: 'light' | 'dark') => void;
```

Add to the store implementation object (next to `sidebarCollapsed`):

```ts
  theme: 'light',
  toggleTheme: () => set((state) => ({ theme: state.theme === 'light' ? 'dark' : 'light' })),
  setTheme: (theme) => set({ theme }),
```

Add `theme: state.theme,` to the `partialize` returned object (next to `sidebarCollapsed: state.sidebarCollapsed,`).

- [ ] **Step 4: Apply theme to document in App.tsx**

In `src/mainview/App.tsx`:

Add import near the other imports:

```ts
import { applyThemeToDocument } from './theme/applyTheme';
```

Add `theme` to the destructured `useAppStore()` call (add `theme,` to the existing destructure list).

Add this effect right after the existing notification auto-dismiss `useEffect`:

```ts
  // Apply the selected theme to <html> so CSS variables switch.
  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run src/mainview/__tests__/appStoreTheme.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Build check**

Run: `cd "neurovis (copy)" && bun run build`
Expected: success.

- [ ] **Step 7: Commit**

```bash
git add src/mainview/stores/appStore.ts src/mainview/App.tsx src/mainview/__tests__/appStoreTheme.test.ts
git commit -m "feat(theme): persisted theme state + document application"
```

---

## Task 3: Provenance types + store

**Files:**
- Create: `src/mainview/types/provenance.ts`
- Create: `src/mainview/stores/provenanceStore.ts`
- Test: `src/mainview/__tests__/provenanceStore.test.ts`

- [ ] **Step 1: Create the types**

Create `src/mainview/types/provenance.ts`:

```ts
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
```

- [ ] **Step 2: Write the failing test**

Create `src/mainview/__tests__/provenanceStore.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import { useProvenanceStore } from '../stores/provenanceStore';

describe('provenanceStore', () => {
  beforeEach(() => useProvenanceStore.getState().clearSession());

  it('starts empty with a session id', () => {
    const s = useProvenanceStore.getState();
    expect(s.events).toEqual([]);
    expect(s.sessionId).toMatch(/.+/);
  });

  it('recordAction appends an event with id + ts', () => {
    useProvenanceStore.getState().recordAction({
      kind: 'dataset_loaded',
      title: 'Dataset loaded',
      fileCount: 3,
      formats: ['nifti'],
    });
    const events = useProvenanceStore.getState().events;
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('dataset_loaded');
    expect(events[0].id).toMatch(/.+/);
    expect(typeof events[0].ts).toBe('string');
  });

  it('clearSession empties events and rotates sessionId', () => {
    const before = useProvenanceStore.getState().sessionId;
    useProvenanceStore.getState().recordAction({
      kind: 'export', title: 'Export', format: 'pdf', options: { includeSummary: true },
    });
    useProvenanceStore.getState().clearSession();
    const after = useProvenanceStore.getState();
    expect(after.events).toEqual([]);
    expect(after.sessionId).not.toBe(before);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run src/mainview/__tests__/provenanceStore.test.ts`
Expected: FAIL — cannot resolve `../stores/provenanceStore`.

- [ ] **Step 4: Create the store**

Create `src/mainview/stores/provenanceStore.ts`:

```ts
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ProvenanceEvent, ProvenanceInput } from '../types/provenance';

function uuid(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

interface ProvenanceState {
  sessionId: string;
  startedAt: string;
  events: ProvenanceEvent[];
  recordAction: (input: ProvenanceInput) => void;
  clearSession: () => void;
}

export const useProvenanceStore = create<ProvenanceState>()(
  persist(
    (set) => ({
      sessionId: uuid(),
      startedAt: new Date().toISOString(),
      events: [],
      recordAction: (input) =>
        set((state) => ({
          events: [
            ...state.events,
            { ...input, id: uuid(), ts: new Date().toISOString() } as ProvenanceEvent,
          ],
        })),
      clearSession: () =>
        set({ sessionId: uuid(), startedAt: new Date().toISOString(), events: [] }),
    }),
    { name: 'niarb-provenance' },
  ),
);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run src/mainview/__tests__/provenanceStore.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/mainview/types/provenance.ts src/mainview/stores/provenanceStore.ts src/mainview/__tests__/provenanceStore.test.ts
git commit -m "feat(provenance): typed event model + session store"
```

---

## Task 4: Recipe registry (Markdown + Python per kind)

**Files:**
- Create: `src/mainview/services/provenance/recipes.ts`
- Test: `src/mainview/__tests__/recipes.test.ts`

- [ ] **Step 1: Write the failing test**

Create `src/mainview/__tests__/recipes.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { markdownFor, pythonFor, importsFor } from '../services/provenance/recipes';
import type { ProvenanceEvent } from '../types/provenance';

const ev = <T extends ProvenanceEvent>(e: T): T => e;

describe('recipes', () => {
  it('dataset_loaded → markdown + python', () => {
    const e = ev({ id: '1', ts: 't', title: 'Dataset loaded', kind: 'dataset_loaded', fileCount: 24, formats: ['nifti'] });
    expect(markdownFor(e)).toContain('24');
    expect(pythonFor(e)).toContain('nib.load');
  });

  it('preprocessing_run smoothing emits nilearn smooth_img', () => {
    const e = ev({ id: '2', ts: 't', title: 'Spatial smoothing', kind: 'preprocessing_run', step: 'spatial_smoothing', params: { fwhm: 6 } });
    const py = pythonFor(e);
    expect(py).toContain('smooth_img');
    expect(py).toContain('fwhm=6');
    expect(markdownFor(e)).toContain('Spatial smoothing');
  });

  it('analysis_run emits a scikit-learn style snippet', () => {
    const e = ev({ id: '3', ts: 't', title: 'Group comparison', kind: 'analysis_run', goal: 'compare_groups', algorithm: 'svm', params: { C: 1 } });
    expect(pythonFor(e)).toContain('svm');
    expect(markdownFor(e)).toContain('compare_groups');
  });

  it('importsFor returns the union of needed imports, deduped + sorted', () => {
    const evs: ProvenanceEvent[] = [
      ev({ id: 'a', ts: 't', title: 'x', kind: 'dataset_loaded', fileCount: 1, formats: ['nifti'] }),
      ev({ id: 'b', ts: 't', title: 'y', kind: 'analysis_run', goal: 'g', algorithm: 'svm', params: {} }),
    ];
    const imports = importsFor(evs);
    expect(imports).toContain('import nibabel as nib');
    expect(imports.some((l) => l.includes('sklearn'))).toBe(true);
    expect(new Set(imports).size).toBe(imports.length);
  });

  it('every kind has a recipe', () => {
    const kinds: ProvenanceEvent['kind'][] = ['dataset_loaded','groups_assigned','preprocessing_run','analysis_run','export'];
    for (const k of kinds) {
      const e = ev({ id: 'k', ts: 't', title: 't', kind: k, fileCount: 1, formats: [], groups: [], step: 's', params: {}, goal: 'g', algorithm: 'a', format: 'pdf', options: {} } as unknown as ProvenanceEvent);
      expect(typeof markdownFor(e)).toBe('string');
      expect(typeof pythonFor(e)).toBe('string');
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/mainview/__tests__/recipes.test.ts`
Expected: FAIL — cannot resolve recipes module.

- [ ] **Step 3: Implement the recipe registry**

Create `src/mainview/services/provenance/recipes.ts`:

```ts
import type {
  ProvenanceEvent,
  ProvenanceKind,
  DatasetLoadedEvent,
  GroupsAssignedEvent,
  PreprocessingRunEvent,
  AnalysisRunEvent,
  ExportEvent,
} from '../../types/provenance';

interface Recipe<E extends ProvenanceEvent> {
  imports: string[];
  markdown: (e: E) => string;
  python: (e: E) => string;
}

const pyVal = (v: string | number | boolean): string =>
  typeof v === 'string' ? `'${v}'` : typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v);

const kwargs = (params: Record<string, string | number | boolean>): string =>
  Object.entries(params).map(([k, v]) => `${k}=${pyVal(v)}`).join(', ');

const metricsComment = (m?: Record<string, number>): string =>
  m && Object.keys(m).length
    ? `  # ${Object.entries(m).map(([k, v]) => `${k}=${v}`).join(', ')}`
    : '';

const recipes: { [K in ProvenanceKind]: Recipe<Extract<ProvenanceEvent, { kind: K }>> } = {
  dataset_loaded: {
    imports: ['import nibabel as nib', 'from pathlib import Path'],
    markdown: (e: DatasetLoadedEvent) =>
      `**Dataset loaded** — ${e.fileCount} volume(s), format(s): ${e.formats.join(', ') || 'n/a'}.`,
    python: (e: DatasetLoadedEvent) =>
      `# Loaded ${e.fileCount} ${e.formats.join('/') || 'NIfTI'} volume(s)\n` +
      `paths = sorted(Path('data').glob('*.nii*'))\n` +
      `imgs = [nib.load(str(p)) for p in paths]`,
  },
  groups_assigned: {
    imports: ['import pandas as pd'],
    markdown: (e: GroupsAssignedEvent) =>
      `**Groups assigned** — ${e.groups.map((g) => `${g.name} (n=${g.count})`).join(', ')}.`,
    python: (e: GroupsAssignedEvent) =>
      `groups = ${JSON.stringify(
        e.groups.reduce<Record<string, number>>((a, g) => ((a[g.name] = g.count), a), {}),
      ).replace(/"/g, "'")}\n` +
      `labels = pd.Series([g for g, n in groups.items() for _ in range(n)], name='group')`,
  },
  preprocessing_run: {
    imports: ['from nilearn import image'],
    markdown: (e: PreprocessingRunEvent) =>
      `**Preprocessing — ${e.title}** (\`${e.step}\`)` +
      (Object.keys(e.params).length
        ? ` with ${Object.entries(e.params).map(([k, v]) => `${k}=${v}`).join(', ')}`
        : '') +
      (e.metrics ? `. Metrics: ${Object.entries(e.metrics).map(([k, v]) => `${k}=${v}`).join(', ')}.` : '.'),
    python: (e: PreprocessingRunEvent) => {
      const fn =
        e.step === 'spatial_smoothing'
          ? `img = image.smooth_img(img, ${kwargs(e.params) || 'fwhm=6'})`
          : e.step === 'temporal_filtering'
          ? `img = image.clean_img(img, ${kwargs(e.params) || 'detrend=True'})`
          : `img = image.clean_img(img)  # step: ${e.step} (${kwargs(e.params) || 'defaults'})`;
      return `# ${e.title}\n${fn}${metricsComment(e.metrics)}`;
    },
  },
  analysis_run: {
    imports: [
      'import numpy as np',
      'from sklearn.svm import SVC',
      'from sklearn.model_selection import cross_val_score',
    ],
    markdown: (e: AnalysisRunEvent) =>
      `**Analysis — ${e.title}** — goal \`${e.goal}\`, algorithm \`${e.algorithm}\`` +
      (Object.keys(e.params).length
        ? ` (${Object.entries(e.params).map(([k, v]) => `${k}=${v}`).join(', ')})`
        : '') +
      (e.metrics ? `. Results: ${Object.entries(e.metrics).map(([k, v]) => `${k}=${v}`).join(', ')}.` : '.'),
    python: (e: AnalysisRunEvent) =>
      `# ${e.title} — ${e.goal} / ${e.algorithm}\n` +
      `clf = SVC(${kwargs(e.params)})  # algorithm: ${e.algorithm}\n` +
      `scores = cross_val_score(clf, X, y, cv=5)\n` +
      `print('CV accuracy: %.3f' % scores.mean())${metricsComment(e.metrics)}`,
  },
  export: {
    imports: [],
    markdown: (e: ExportEvent) =>
      `**Export** — format \`${e.format}\`, options: ${
        Object.entries(e.options).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'
      }.`,
    python: (e: ExportEvent) =>
      `# Exported results as ${e.format.toUpperCase()} ` +
      `(${Object.entries(e.options).filter(([, v]) => v).map(([k]) => k).join(', ') || 'defaults'})`,
  },
};

export function markdownFor(e: ProvenanceEvent): string {
  return (recipes[e.kind] as Recipe<ProvenanceEvent>).markdown(e);
}
export function pythonFor(e: ProvenanceEvent): string {
  return (recipes[e.kind] as Recipe<ProvenanceEvent>).python(e);
}
export function importsFor(events: ProvenanceEvent[]): string[] {
  const set = new Set<string>();
  for (const e of events) for (const imp of recipes[e.kind].imports) set.add(imp);
  return [...set].sort();
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/mainview/__tests__/recipes.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/mainview/services/provenance/recipes.ts src/mainview/__tests__/recipes.test.ts
git commit -m "feat(provenance): recipe registry for markdown + python rendering"
```

---

## Task 5: Render module (md / cells / py / ipynb)

**Files:**
- Create: `src/mainview/services/provenance/render.ts`
- Test: `src/mainview/__tests__/render.test.ts`

- [ ] **Step 1: Write the failing test**

Create `src/mainview/__tests__/render.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { renderMarkdown, renderNotebookCells, renderPython, renderIpynb } from '../services/provenance/render';
import type { ProvenanceSession } from '../types/provenance';

const session: ProvenanceSession = {
  sessionId: 'sess-1',
  startedAt: '2026-05-18T10:00:00.000Z',
  events: [
    { id: '1', ts: '2026-05-18T10:01:00.000Z', title: 'Dataset loaded', kind: 'dataset_loaded', fileCount: 24, formats: ['nifti'] },
    { id: '2', ts: '2026-05-18T10:05:00.000Z', title: 'Spatial smoothing', kind: 'preprocessing_run', step: 'spatial_smoothing', params: { fwhm: 6 } },
  ],
};

describe('render', () => {
  it('renderMarkdown has a session header and numbered steps', () => {
    const md = renderMarkdown(session);
    expect(md).toContain('# Niarb Analysis Session');
    expect(md).toContain('sess-1');
    expect(md).toContain('## Step 1');
    expect(md).toContain('## Step 2');
    expect(md).toContain('24');
  });

  it('renderNotebookCells produces an imports cell first then one per event', () => {
    const cells = renderNotebookCells(session);
    expect(cells).toHaveLength(3); // imports + 2 events
    expect(cells[0].label).toMatch(/imports/i);
    expect(cells[0].code).toContain('import nibabel as nib');
    expect(cells[1].n).toBe(2);
    expect(cells[2].code).toContain('smooth_img');
  });

  it('renderPython concatenates cells with section separators', () => {
    const py = renderPython(session);
    expect(py).toContain('import nibabel as nib');
    expect(py).toContain('# === Step 1');
    expect(py).toContain('smooth_img');
  });

  it('renderIpynb is valid JSON with nbformat 4 and matching cell count', () => {
    const parsed = JSON.parse(renderIpynb(session));
    expect(parsed.nbformat).toBe(4);
    expect(Array.isArray(parsed.cells)).toBe(true);
    expect(parsed.cells.length).toBe(3);
    expect(parsed.cells[0].cell_type).toBe('code');
  });

  it('empty session still renders a valid header and notebook', () => {
    const empty: ProvenanceSession = { sessionId: 's0', startedAt: '2026-05-18T10:00:00.000Z', events: [] };
    expect(renderMarkdown(empty)).toContain('# Niarb Analysis Session');
    expect(JSON.parse(renderIpynb(empty)).cells.length).toBeGreaterThanOrEqual(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/mainview/__tests__/render.test.ts`
Expected: FAIL — cannot resolve render module.

- [ ] **Step 3: Implement render module**

Create `src/mainview/services/provenance/render.ts`:

```ts
import type { ProvenanceSession } from '../../types/provenance';
import { markdownFor, pythonFor, importsFor } from './recipes';

export interface NotebookCell {
  n: number;
  label: string;
  code: string;
}

function header(session: ProvenanceSession): string {
  return (
    `# Niarb Analysis Session\n\n` +
    `- Session: \`${session.sessionId}\`\n` +
    `- Started: ${session.startedAt}\n` +
    `- Steps: ${session.events.length}\n` +
    `- Generated by Niarb (illustrative reproducible record — not executed in-app)\n`
  );
}

export function renderMarkdown(session: ProvenanceSession): string {
  const steps = session.events.map(
    (e, i) => `## Step ${i + 1} — ${e.title}\n\n_${e.ts}_\n\n${markdownFor(e)}\n`,
  );
  return [header(session), ...steps].join('\n');
}

export function renderNotebookCells(session: ProvenanceSession): NotebookCell[] {
  const imports = importsFor(session.events);
  const importCell: NotebookCell = {
    n: 1,
    label: 'imports',
    code:
      imports.length > 0
        ? imports.join('\n')
        : '# No imports yet — perform a scientific step to populate this notebook',
  };
  const cells = session.events.map<NotebookCell>((e, i) => ({
    n: i + 2,
    label: `${e.kind} — ${e.title}`,
    code: pythonFor(e),
  }));
  return [importCell, ...cells];
}

export function renderPython(session: ProvenanceSession): string {
  const cells = renderNotebookCells(session);
  return cells
    .map((c) =>
      c.n === 1
        ? `# === Imports ===\n${c.code}`
        : `\n\n# === Step ${c.n - 1}: ${c.label} ===\n${c.code}`,
    )
    .join('\n');
}

export function renderIpynb(session: ProvenanceSession): string {
  const cells = renderNotebookCells(session).map((c) => ({
    cell_type: 'code',
    metadata: {},
    execution_count: null,
    outputs: [],
    source: c.code.split('\n').map((line, i, arr) => (i < arr.length - 1 ? line + '\n' : line)),
  }));
  const nb = {
    cells,
    metadata: {
      kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' },
      language_info: { name: 'python' },
      niarb: { sessionId: session.sessionId, startedAt: session.startedAt },
    },
    nbformat: 4,
    nbformat_minor: 5,
  };
  return JSON.stringify(nb, null, 1);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/mainview/__tests__/render.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/mainview/services/provenance/render.ts src/mainview/__tests__/render.test.ts
git commit -m "feat(provenance): markdown/notebook/py/ipynb renderers"
```

---

## Task 6: Pipeline state derivation

**Files:**
- Create: `src/mainview/services/pipeline.ts`
- Test: `src/mainview/__tests__/pipeline.test.ts`

- [ ] **Step 1: Write the failing test**

Create `src/mainview/__tests__/pipeline.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { derivePipelineState } from '../services/pipeline';

const base = {
  currentPage: 'upload',
  hasDataset: false,
  preprocessingDone: false,
  hasActiveVolume: false,
  analysisDone: false,
  hasProvenance: false,
  exported: false,
};

describe('derivePipelineState', () => {
  it('returns six ordered stages', () => {
    const s = derivePipelineState(base);
    expect(s.map((x) => x.id)).toEqual([
      'upload', 'preprocessing', 'visualization', 'analysis', 'notebook', 'export',
    ]);
  });

  it('marks the current page active', () => {
    const s = derivePipelineState({ ...base, currentPage: 'analysis' });
    expect(s.find((x) => x.id === 'analysis')!.status).toBe('active');
  });

  it('marks completed stages done', () => {
    const s = derivePipelineState({
      ...base, currentPage: 'visualization', hasDataset: true,
      preprocessingDone: true, hasProvenance: true,
    });
    expect(s.find((x) => x.id === 'upload')!.status).toBe('done');
    expect(s.find((x) => x.id === 'preprocessing')!.status).toBe('done');
    expect(s.find((x) => x.id === 'notebook')!.status).toBe('done');
    expect(s.find((x) => x.id === 'export')!.status).toBe('pending');
  });

  it('active wins over done for the current page', () => {
    const s = derivePipelineState({ ...base, currentPage: 'upload', hasDataset: true });
    expect(s.find((x) => x.id === 'upload')!.status).toBe('active');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/mainview/__tests__/pipeline.test.ts`
Expected: FAIL — cannot resolve pipeline module.

- [ ] **Step 3: Implement pipeline derivation**

Create `src/mainview/services/pipeline.ts`:

```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/mainview/__tests__/pipeline.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/mainview/services/pipeline.ts src/mainview/__tests__/pipeline.test.ts
git commit -m "feat(shell): pure pipeline-state derivation"
```

---

## Task 7: StatusBar + PipelineBar components

**Files:**
- Create: `src/mainview/components/layout/StatusBar.tsx`
- Create: `src/mainview/components/layout/PipelineBar.tsx`
- Modify: `src/mainview/App.tsx`

- [ ] **Step 1: Create StatusBar**

Create `src/mainview/components/layout/StatusBar.tsx`:

```tsx
import { Sun, Moon, Activity } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';

export function StatusBar() {
  const { backendStatus, theme, toggleTheme, dataset } = useAppStore();
  const fileCount = dataset?.files.length ?? 0;
  return (
    <div className="flex items-center justify-between px-4 py-2 bg-surface-2 border-b border-line text-ink">
      <div className="flex items-center gap-2 text-sm font-semibold tracking-wide">
        NIARB
        <span className="font-normal text-ink-muted">· neuroimaging workstation</span>
      </div>
      <div className="flex items-center gap-5">
        <span className="flex items-center gap-1.5 font-mono text-[11px] text-ink-muted">
          <Activity
            size={13}
            className={backendStatus.connected ? 'text-signal-pos' : 'text-signal-neg'}
          />
          backend {backendStatus.connected ? 'online' : 'offline'}
          {backendStatus.fslAvailable && ' · FSL'}
          {backendStatus.spmAvailable && ' · SPM'}
          {backendStatus.gpuAvailable && ' · GPU'}
        </span>
        {fileCount > 0 && (
          <span className="font-mono text-[11px] text-ink-muted">
            {dataset?.name} · {fileCount} scans
          </span>
        )}
        <button
          onClick={toggleTheme}
          className="flex items-center gap-1.5 border border-line rounded-token px-2 py-1 text-[11px] text-ink-muted hover:text-ink"
          title="Toggle light/dark"
        >
          {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Create PipelineBar**

Create `src/mainview/components/layout/PipelineBar.tsx`:

```tsx
import { useAppStore } from '../../stores/appStore';
import { useProvenanceStore } from '../../stores/provenanceStore';
import { derivePipelineState } from '../../services/pipeline';
import type { AppPage } from '../../types';

export function PipelineBar() {
  const { currentPage, setCurrentPage, dataset, activeVolume, preprocessingResults, analysisResults } =
    useAppStore();
  const events = useProvenanceStore((s) => s.events);

  const stages = derivePipelineState({
    currentPage,
    hasDataset: !!dataset && dataset.files.length > 0,
    preprocessingDone: preprocessingResults.some((r) => r.status === 'completed'),
    hasActiveVolume: !!activeVolume,
    analysisDone: analysisResults.some((r) => r.status === 'completed'),
    hasProvenance: events.length > 0,
    exported: events.some((e) => e.kind === 'export'),
  });

  return (
    <div className="flex items-center gap-1.5 px-4 py-2 bg-surface-3 border-b border-line-soft overflow-x-auto">
      {stages.map((s, i) => (
        <button
          key={s.id}
          onClick={() => setCurrentPage(s.id as AppPage)}
          className={`flex items-center gap-1.5 whitespace-nowrap rounded-token px-2.5 py-1 text-[11px] font-medium transition-colors ${
            s.status === 'active'
              ? 'bg-accent text-white'
              : s.status === 'done'
              ? 'bg-accent-soft text-accent-text'
              : 'text-ink-muted hover:bg-surface-2'
          }`}
          title={`${s.label} — ${s.status}`}
        >
          <span className="font-mono opacity-70">{i + 1}</span>
          {s.label}
          {s.status === 'done' && <span aria-hidden>✓</span>}
        </button>
      ))}
    </div>
  );
}
```

- [ ] **Step 3: Mount the shell in App.tsx**

In `src/mainview/App.tsx`:

Add imports:

```ts
import { StatusBar } from './components/layout/StatusBar';
import { PipelineBar } from './components/layout/PipelineBar';
```

Replace the right-hand column wrapper:

```tsx
      <div className="flex-1 flex flex-col overflow-hidden">
        {renderPage()}
      </div>
```

with:

```tsx
      <div className="flex-1 flex flex-col overflow-hidden">
        <StatusBar />
        <PipelineBar />
        <div className="flex-1 flex flex-col overflow-hidden">{renderPage()}</div>
      </div>
```

Also change the outer container class `bg-gray-50` → `bg-surface`:

```tsx
    <div className="flex h-screen bg-surface overflow-hidden">
```

- [ ] **Step 4: Build + run full tests**

Run: `cd "neurovis (copy)" && bun run build && bun run test`
Expected: build succeeds; all tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/mainview/components/layout/StatusBar.tsx src/mainview/components/layout/PipelineBar.tsx src/mainview/App.tsx
git commit -m "feat(shell): persistent status bar + pipeline stepper"
```

---

## Task 8: Sidebar restyle + Notebook nav entry + AppPage type

**Files:**
- Modify: `src/mainview/types/index.ts`
- Modify: `src/mainview/components/layout/Sidebar.tsx`

- [ ] **Step 1: Add 'notebook' to AppPage**

In `src/mainview/types/index.ts`, change the `AppPage` union to add `notebook`:

```ts
export type AppPage =
  | 'upload'
  | 'preprocessing'
  | 'visualization'
  | 'analysis'
  | 'notebook'
  | 'dashboard'
  | 'export';
```

- [ ] **Step 2: Add nav item + restyle Sidebar**

In `src/mainview/components/layout/Sidebar.tsx`:

Add `ScrollText` to the lucide import line:

```ts
import {
  Upload, Settings2, Brain, FlaskConical, LayoutDashboard,
  Download, ChevronLeft, ChevronRight, Activity, ScrollText,
} from 'lucide-react';
```

Add a Notebook entry to `navItems` (between `analysis` and `dashboard`), keeping the icon+label+description shape:

```ts
  { page: 'notebook', label: 'Notebook', icon: ScrollText, description: 'Reproducible log' },
```

Replace the `<aside>` className and the active button classes with token-based clinical styling:

- `<aside>` class: `bg-gray-900 text-white` → `bg-surface-2 text-ink border-r border-line`
- header border `border-gray-700` → `border-line`
- brand icon `text-indigo-400` → `text-accent`
- brand subtitle `text-gray-400` → `text-ink-muted`
- nav button active branch
  `'bg-indigo-600 text-white'`
  → `'bg-accent-soft text-accent-text border-l-2 border-accent'`
- nav button inactive branch
  `'text-gray-300 hover:bg-gray-800 hover:text-white'`
  → `'text-ink-muted hover:bg-surface-3 hover:text-ink border-l-2 border-transparent'`
- item description `text-gray-400` → `text-ink-muted`
- backend block border `border-gray-700` → `border-line`; connected icon
  `text-green-400` → `text-signal-pos`; disconnected `text-red-400` → `text-signal-neg`;
  status text `text-gray-400`/`text-gray-500` → `text-ink-muted`
- collapse toggle `border-gray-700 text-gray-400 hover:text-white hover:bg-gray-800`
  → `border-line text-ink-muted hover:text-ink hover:bg-surface-3`

(Descriptions like "Results overview" stay exactly as-is — only colors change.)

- [ ] **Step 3: Build check**

Run: `cd "neurovis (copy)" && bun run build`
Expected: success.

- [ ] **Step 4: Commit**

```bash
git add src/mainview/types/index.ts src/mainview/components/layout/Sidebar.tsx
git commit -m "feat(shell): clinical sidebar restyle + Notebook nav entry"
```

---

## Task 9: Notebook page (Lab Notebook + Code views)

**Files:**
- Create: `src/mainview/components/notebook/LabNotebookView.tsx`
- Create: `src/mainview/components/notebook/CodeNotebookView.tsx`
- Create: `src/mainview/components/notebook/NotebookPage.tsx`
- Create: `src/mainview/services/provenance/download.ts`
- Modify: `src/mainview/App.tsx`
- Test: `src/mainview/__tests__/notebookEmpty.test.ts`

- [ ] **Step 1: Write the failing test (empty-state predicate)**

Create `src/mainview/__tests__/notebookEmpty.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { isNotebookEmpty } from '../components/notebook/notebookState';

describe('isNotebookEmpty', () => {
  it('true when no events', () => {
    expect(isNotebookEmpty([])).toBe(true);
  });
  it('false when at least one event', () => {
    expect(isNotebookEmpty([{ id: '1' } as never])).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/mainview/__tests__/notebookEmpty.test.ts`
Expected: FAIL — cannot resolve `notebookState`.

- [ ] **Step 3: Create the predicate + download helper**

Create `src/mainview/components/notebook/notebookState.ts`:

```ts
import type { ProvenanceEvent } from '../../types/provenance';

export function isNotebookEmpty(events: ProvenanceEvent[]): boolean {
  return events.length === 0;
}
```

Create `src/mainview/services/provenance/download.ts`:

```ts
export function downloadText(filename: string, mime: string, content: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/mainview/__tests__/notebookEmpty.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Create LabNotebookView**

Create `src/mainview/components/notebook/LabNotebookView.tsx`:

```tsx
import type { ProvenanceSession } from '../../types/provenance';
import { markdownFor } from '../../services/provenance/recipes';

export function LabNotebookView({ session }: { session: ProvenanceSession }) {
  return (
    <div className="max-w-3xl mx-auto px-2 py-4 text-ink">
      <h1 className="text-xl font-bold">Niarb Analysis Session</h1>
      <p className="font-mono text-xs text-ink-muted mt-1">
        session {session.sessionId.slice(0, 8)} · started {session.startedAt} ·{' '}
        {session.events.length} steps
      </p>
      <p className="text-xs text-ink-muted italic mt-1">
        Illustrative reproducible record — not executed in-app.
      </p>
      <div className="mt-5 space-y-5">
        {session.events.map((e, i) => (
          <section key={e.id} className="border-b border-line-soft pb-4">
            <h2 className="text-sm font-semibold">
              Step {i + 1} — {e.title}
            </h2>
            <p className="font-mono text-[11px] text-ink-muted">{e.ts}</p>
            <p className="text-sm mt-2 leading-relaxed">{markdownFor(e)}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 6: Create CodeNotebookView**

Create `src/mainview/components/notebook/CodeNotebookView.tsx`:

```tsx
import { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import type { ProvenanceSession } from '../../types/provenance';
import { renderNotebookCells } from '../../services/provenance/render';

export function CodeNotebookView({ session }: { session: ProvenanceSession }) {
  const cells = renderNotebookCells(session);
  const [copied, setCopied] = useState<number | null>(null);

  const copy = (n: number, code: string) => {
    navigator.clipboard?.writeText(code);
    setCopied(n);
    setTimeout(() => setCopied((c) => (c === n ? null : c)), 1200);
  };

  return (
    <div className="max-w-3xl mx-auto px-2 py-4 space-y-3">
      {cells.map((c) => (
        <div key={c.n} className="border border-line-soft rounded-token overflow-hidden">
          <div className="flex justify-between items-center bg-surface-3 px-3 py-1.5 font-mono text-[11px] text-ink-muted">
            <span>[{c.n}] · {c.label}</span>
            <button
              onClick={() => copy(c.n, c.code)}
              className="flex items-center gap-1 hover:text-ink"
            >
              {copied === c.n ? <Check size={12} /> : <Copy size={12} />}
              {copied === c.n ? 'copied' : 'copy'}
            </button>
          </div>
          <pre className="bg-surface-2 text-ink px-3 py-2.5 font-mono text-xs whitespace-pre-wrap leading-relaxed">
            {c.code}
          </pre>
        </div>
      ))}
    </div>
  );
}
```

- [ ] **Step 7: Create NotebookPage**

Create `src/mainview/components/notebook/NotebookPage.tsx`:

```tsx
import { useState } from 'react';
import { FileText, Code2, Download, Trash2, ScrollText } from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { useProvenanceStore } from '../../stores/provenanceStore';
import { LabNotebookView } from './LabNotebookView';
import { CodeNotebookView } from './CodeNotebookView';
import { isNotebookEmpty } from './notebookState';
import { renderMarkdown, renderPython, renderIpynb } from '../../services/provenance/render';
import { downloadText } from '../../services/provenance/download';

export function NotebookPage() {
  const { sessionId, startedAt, events, clearSession } = useProvenanceStore();
  const [view, setView] = useState<'lab' | 'code'>('lab');
  const session = { sessionId, startedAt, events };
  const empty = isNotebookEmpty(events);

  const tab = (id: 'lab' | 'code', label: string, Icon: typeof FileText) => (
    <button
      onClick={() => setView(id)}
      className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-token ${
        view === id ? 'bg-accent text-white' : 'text-ink-muted hover:bg-surface-3'
      }`}
    >
      <Icon size={14} />
      {label}
    </button>
  );

  const dlBtn = (label: string, onClick: () => void) => (
    <button
      onClick={onClick}
      className="flex items-center gap-1 text-xs text-ink-muted hover:text-ink border border-line rounded-token px-2 py-1"
    >
      <Download size={12} />
      {label}
    </button>
  );

  return (
    <PageLayout
      title="Notebook"
      subtitle="Reproducible record of every scientific step you take"
      actions={
        !empty && (
          <div className="flex items-center gap-2">
            {dlBtn('.md', () => downloadText('niarb-session.md', 'text/markdown', renderMarkdown(session)))}
            {dlBtn('.py', () => downloadText('niarb-session.py', 'text/x-python', renderPython(session)))}
            {dlBtn('.ipynb', () => downloadText('niarb-session.ipynb', 'application/json', renderIpynb(session)))}
            <button
              onClick={() => { if (confirm('Clear the recorded session?')) clearSession(); }}
              className="flex items-center gap-1 text-xs text-signal-neg border border-line rounded-token px-2 py-1"
            >
              <Trash2 size={12} /> Clear
            </button>
          </div>
        )
      }
    >
      {empty ? (
        <div className="flex flex-col items-center justify-center h-full text-center text-ink-muted">
          <ScrollText size={40} className="text-accent mb-3" />
          <p className="text-sm max-w-md">
            This notebook fills itself as you work. Load data, run preprocessing,
            run an analysis, or export — each scientific step is recorded here as a
            readable lab note and an illustrative Python cell (not executed in-app).
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 mb-3">
            {tab('lab', 'Lab Notebook', FileText)}
            {tab('code', 'Code (Python)', Code2)}
          </div>
          {view === 'lab' ? (
            <LabNotebookView session={session} />
          ) : (
            <CodeNotebookView session={session} />
          )}
        </>
      )}
    </PageLayout>
  );
}
```

- [ ] **Step 8: Route the page in App.tsx**

In `src/mainview/App.tsx`:

Add import:

```ts
import { NotebookPage } from './components/notebook/NotebookPage';
```

Add a case in the `renderPage` switch (before `default`):

```tsx
      case 'notebook':
        return <PageWrapper><NotebookPage /></PageWrapper>;
```

- [ ] **Step 9: Build + full tests**

Run: `cd "neurovis (copy)" && bun run build && bun run test`
Expected: build succeeds; all tests pass.

- [ ] **Step 10: Commit**

```bash
git add src/mainview/components/notebook src/mainview/services/provenance/download.ts src/mainview/App.tsx src/mainview/__tests__/notebookEmpty.test.ts
git commit -m "feat(notebook): Lab Notebook + Code views with md/py/ipynb export"
```

---

## Task 10: Wire recordAction at the 5 scientific points

**Files:**
- Modify: `src/mainview/components/upload/UploadPage.tsx`
- Modify: `src/mainview/components/preprocessing/PreprocessingPage.tsx`
- Modify: `src/mainview/components/analysis/AnalysisPage.tsx`
- Modify: `src/mainview/components/export/ExportPage.tsx`

For each file: add `import { useProvenanceStore } from '../../stores/provenanceStore';`
and inside the component get `const recordAction = useProvenanceStore((s) => s.recordAction);`

- [ ] **Step 1: UploadPage — dataset_loaded + groups_assigned**

In `UploadPage.tsx`, locate where loaded files are committed to the store
(the call to `addFiles(...)` after parsing). Immediately after a successful
`addFiles`, add:

```ts
recordAction({
  kind: 'dataset_loaded',
  title: 'Dataset loaded',
  fileCount: loadedFiles.length,
  formats: [...new Set(loadedFiles.map((f) => f.format))],
});
```

(Use the array variable that was passed to `addFiles`; if it is named
differently, substitute that name and its `.length` / `.format`.)

Locate where group assignment is committed (the handler that applies
`groupAssignment` / `bulkGroup` via `updateFile`). After the assignment loop
completes, add:

```ts
const counts: Record<string, number> = {};
(dataset?.files ?? []).forEach((f) => {
  if (f.group) counts[f.group] = (counts[f.group] || 0) + 1;
});
recordAction({
  kind: 'groups_assigned',
  title: 'Groups assigned',
  groups: Object.entries(counts).map(([name, count]) => ({ name, count })),
});
```

- [ ] **Step 2: PreprocessingPage — preprocessing_run**

In `PreprocessingPage.tsx`, find the handler that starts/completes a
preprocessing step (where `updatePreprocessingStep(step, { status: 'completed', ... })`
or the run trigger is called). When a step transitions to running/completed,
add (using the step id and its configured params in scope):

```ts
recordAction({
  kind: 'preprocessing_run',
  title: stepLabel ?? step,
  step,
  params: stepParams ?? {},
  metrics: stepMetrics,
});
```

Substitute the actual in-scope variable names for the step id (`step`),
its display label, its parameter object, and any metrics. If only the step id
is available, pass `title: step` and `params: {}`.

- [ ] **Step 3: AnalysisPage — analysis_run**

In `AnalysisPage.tsx`, find where an analysis run is launched
(`addAnalysisResult(...)` / the run button handler that builds an
`AnalysisConfig`). After the run is dispatched, add:

```ts
recordAction({
  kind: 'analysis_run',
  title: 'Analysis run',
  goal: String(config.goal),
  algorithm: String(config.algorithm),
  params: config.parameters ?? {},
});
```

Substitute the in-scope config variable name for `config`.

- [ ] **Step 4: ExportPage — export**

In `ExportPage.tsx`, find the export handler (where the export config is
submitted). After a successful export action, add:

```ts
recordAction({
  kind: 'export',
  title: 'Export',
  format: String(exportConfig.format),
  options: {
    includeVisualizations: !!exportConfig.includeVisualizations,
    include3DSnapshots: !!exportConfig.include3DSnapshots,
    includeStatistics: !!exportConfig.includeStatistics,
    includeSummary: !!exportConfig.includeSummary,
  },
});
```

Substitute the in-scope export config variable name for `exportConfig`.

- [ ] **Step 5: Build + full tests + manual smoke**

Run: `cd "neurovis (copy)" && bun run build && bun run test`
Expected: build succeeds; all tests pass.

Manual smoke (optional, if running the app): load files → open Notebook tab →
confirm a "Dataset loaded" lab note + a `[2]` Python cell appear.

- [ ] **Step 6: Commit**

```bash
git add src/mainview/components/upload/UploadPage.tsx src/mainview/components/preprocessing/PreprocessingPage.tsx src/mainview/components/analysis/AnalysisPage.tsx src/mainview/components/export/ExportPage.tsx
git commit -m "feat(provenance): record scientific actions at upload/preproc/analysis/export"
```

---

## Task 11: ParamTable + clinical token sweep across pages

**Files:**
- Create: `src/mainview/components/common/ParamTable.tsx`
- Modify: `src/mainview/components/layout/PageLayout.tsx` and the page components.

- [ ] **Step 1: Create ParamTable (visible parameters)**

Create `src/mainview/components/common/ParamTable.tsx`:

```tsx
export function ParamTable({
  title,
  params,
}: {
  title?: string;
  params: Record<string, string | number | boolean>;
}) {
  const entries = Object.entries(params);
  if (entries.length === 0) return null;
  return (
    <div className="border border-line-soft rounded-token overflow-hidden">
      {title && (
        <div className="bg-surface-3 px-3 py-1.5 text-[10px] uppercase tracking-wider text-ink-muted">
          {title}
        </div>
      )}
      <table className="w-full text-xs">
        <tbody>
          {entries.map(([k, v]) => (
            <tr key={k} className="border-t border-line-soft first:border-t-0">
              <td className="px-3 py-1.5 text-ink-muted">{k}</td>
              <td className="px-3 py-1.5 font-mono text-accent-text text-right">{String(v)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
```

- [ ] **Step 2: Token sweep — PageLayout**

In `src/mainview/components/layout/PageLayout.tsx` replace:
- `bg-white border-b border-gray-200` → `bg-surface-2 border-b border-line`
- `text-gray-900` → `text-ink`
- `text-gray-500` → `text-ink-muted`
- `bg-gray-50` (main) → `bg-surface`

- [ ] **Step 3: Token sweep — pages**

Apply this deterministic class mapping in each of:
`upload/UploadPage.tsx`, `preprocessing/PreprocessingPage.tsx`,
`analysis/AnalysisPage.tsx`, `dashboard/DashboardPage.tsx`,
`export/ExportPage.tsx`, `visualization/VisualizationPage.tsx`,
`visualization/ViewerControls.tsx`, `common/Tooltip.tsx`:

| Find | Replace |
|---|---|
| `bg-white` | `bg-surface-2` |
| `bg-gray-50` | `bg-surface` |
| `bg-gray-100` | `bg-surface-3` |
| `bg-gray-900` | `bg-viewer-bg` |
| `border-gray-200` | `border-line` |
| `border-gray-300` | `border-line` |
| `border-gray-700` | `border-line` |
| `text-gray-900` | `text-ink` |
| `text-gray-800` | `text-ink` |
| `text-gray-700` | `text-ink` |
| `text-gray-500` | `text-ink-muted` |
| `text-gray-400` | `text-ink-muted` |
| `text-indigo-600` | `text-accent` |
| `text-indigo-400` | `text-accent` |
| `bg-indigo-600` | `bg-accent` |
| `bg-indigo-500` | `bg-accent` |
| `hover:bg-indigo-700` | `hover:bg-accent-text` |
| `bg-indigo-50` | `bg-accent-soft` |
| `text-green-600` / `text-green-400` | `text-signal-pos` |
| `text-red-600` / `text-red-400` | `text-signal-neg` |
| `text-yellow-500` / `text-yellow-600` | `text-signal-warn` |

Process one file at a time. After each file, run `bun run build` and visually
re-read the diff to confirm no JSX broke and no non-color `gray-*` (e.g.
`grayscale`) was touched. Leave any class not in the table untouched.

- [ ] **Step 4: Use ParamTable where parameters are configured**

In `PreprocessingPage.tsx` and `AnalysisPage.tsx`, where a step/algorithm's
chosen parameters are shown (or near the run button), render:

```tsx
<ParamTable title="Parameters" params={/* the in-scope params object */} />
```

Import it: `import { ParamTable } from '../common/ParamTable';`
If no obvious params object exists in scope, skip insertion in that file
(do not fabricate data) and note it in the commit message.

- [ ] **Step 5: Build + full tests**

Run: `cd "neurovis (copy)" && bun run build && bun run test`
Expected: build succeeds; all tests pass.

- [ ] **Step 6: Commit**

```bash
git add src/mainview/components
git commit -m "feat(theme): clinical token sweep across pages + visible ParamTable"
```

---

## Task 12: Final verification

- [ ] **Step 1: Full test suite**

Run: `cd "neurovis (copy)" && bun run test`
Expected: all tests pass (existing app.test.ts + applyTheme, appStoreTheme, provenanceStore, recipes, render, pipeline, notebookEmpty).

- [ ] **Step 2: Production build**

Run: `cd "neurovis (copy)" && bun run build`
Expected: succeeds with no TypeScript errors.

- [ ] **Step 3: Manual verification checklist (if running the app via `bun run dev`)**

- Sidebar shows clinical styling; nav still has icon + label + description (e.g. "Results overview").
- StatusBar theme toggle switches light/dark across the whole app; choice persists after reload.
- PipelineBar reflects stage state and navigates on click.
- Performing load → preprocessing → analysis → export populates the Notebook tab in both Lab Notebook and Code views; `.md`, `.py`, `.ipynb` download; Clear empties the session.
- No backend calls or analysis behavior changed.

- [ ] **Step 4: Commit any final fixes, then finish**

```bash
git add -A
git commit -m "chore: final verification for scientific rework" --allow-empty
```

Then invoke the `superpowers:finishing-a-development-branch` skill.

---

## Self-Review Notes

- **Spec coverage:** §3.1 theme → T1–T2; §3.2 shell → T7–T8; §3.3 process polish → T11 (ParamTable; RunStatus folded into ParamTable + existing status UI to avoid speculative rewrites — documented deviation, acceptable as polish is non-behavioral); §3.4 provenance → T3–T5, T10; §3.5 notebook → T9; §5 testing → T3–T6, T9, T12.
- **Deviation from spec:** the standalone `RunStatus.tsx` component is not built; existing per-page run/progress UI is retained and only token-restyled (T11). Rationale: the spec marks process-control as "restyle/extraction only, no new backend calls"; extracting a shared status component risks behavioral churn for little gain. Visible parameters (the higher-value half of §3.3) are delivered via `ParamTable`.
- **Type consistency:** `ProvenanceInput` (Task 3) is consumed by `recordAction` (Tasks 3, 10); `markdownFor/pythonFor/importsFor` (Task 4) consumed by render (Task 5) and views (Task 9); `derivePipelineState` signature (Task 6) matches its caller in `PipelineBar` (Task 7); `AppPage` gains `notebook` (Task 8) before it is used in routing/nav (Tasks 8–9).
- **No placeholders:** all code steps contain full code; the token sweep is a deterministic mapping table, not a vague instruction.
