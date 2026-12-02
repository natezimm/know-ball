/** The site's colour theme: the system's choice, or one the player picked in the footer. */
export type Theme = 'auto' | 'light' | 'dark';

const KEY = 'knowball.theme';
export const THEME_LABELS: Record<Theme, string> = { auto: 'Auto theme', light: 'Day theme', dark: 'Night theme' };
const ORDER: Theme[] = ['auto', 'light', 'dark'];

export function nextTheme(theme: Theme): Theme {
  return ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
}

/** The theme kept in this browser; index.html applies the same one before the page first paints. */
export function savedTheme(): Theme {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'auto';
  } catch {
    return 'auto';
  }
}

/** Puts a theme on the page (and the browser's toolbar colour), keeping it when asked. */
export function applyTheme(theme: Theme, save = false): void {
  const root = document.documentElement;
  if (theme === 'auto') delete root.dataset['theme'];
  else root.dataset['theme'] = theme;
  if (save) {
    try {
      if (theme === 'auto') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, theme);
    } catch { /* Blocked storage: the choice lasts for this visit. */ }
  }
}
