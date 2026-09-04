export type ThemeMode = 'light' | 'dark';

export function resolveTheme(value: string | undefined): ThemeMode {
  return value === 'dark' ? 'dark' : 'light';
}

export function themeAttr(mode: ThemeMode): { name: 'data-theme'; value: ThemeMode } {
  return { name: 'data-theme', value: mode };
}

/** Side-effecting: applies the theme to <html>. Safe to call in browser only. */
export function applyThemeToDocument(mode: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', mode);
  }
}
