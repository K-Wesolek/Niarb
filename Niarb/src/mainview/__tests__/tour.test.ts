// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { WORKFLOW_NAV } from '../components/layout/Sidebar';
import { TOUR } from '../components/common/tourSteps';
import { NewProjectForm } from '../components/upload/ProjectPanel';
import { useAppStore } from '../stores/appStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('guided tour', () => {
  it('visits every page of the sidebar', () => {
    const pages = new Set(TOUR.map((s) => s.page).filter(Boolean));
    for (const n of WORKFLOW_NAV) expect(pages).toContain(n.page);
    expect(pages).toContain('edu3d');
    expect(pages).toContain('resources');
  });

  it('explains elements that need a project or a scan instead of silently skipping them', () => {
    for (const s of TOUR.filter((x) => /wizard-(map|step|proceed)|viz-(side|layout|view|tools)/.test(x.anchor ?? ''))) {
      expect(s.missing, s.title).toBeTruthy();
    }
  });
});

describe('Setup with no scans (React #185 regression)', () => {
  it('renders the new-project form without an update loop', () => {
    useAppStore.setState({ dataset: null });
    const el = document.createElement('div');
    const root = createRoot(el);
    expect(() => act(() => root.render(createElement(NewProjectForm, { preset: { t1: null, bold: null, n: 0 } })))).not.toThrow();
    expect(el.textContent).toContain('New project');
    act(() => root.unmount());
  });
});
