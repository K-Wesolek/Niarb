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
