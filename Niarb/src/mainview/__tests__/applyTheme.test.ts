import { describe, it, expect } from 'vitest';
import { resolveTheme, themeAttr, applyThemeToDocument } from '../theme/applyTheme';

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

  it('applyThemeToDocument sets data-theme on documentElement', () => {
    applyThemeToDocument('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    applyThemeToDocument('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });
});
