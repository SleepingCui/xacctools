export type Theme = 'light' | 'dark'

export const THEME_KEY = 'xacc-web:theme:v1'

export function normalizeTheme(value: unknown): Theme | null {
  return value === 'light' || value === 'dark' ? value : null
}

/** The inline script in index.html applies the saved/system theme before first paint. */
export function initialTheme(): Theme {
  const applied = normalizeTheme(document.documentElement.dataset.theme)
  if (applied) return applied
  try {
    const stored = normalizeTheme(window.localStorage.getItem(THEME_KEY))
    if (stored) return stored
  } catch {
    // Storage may be unavailable; fall through to the system preference.
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme
}

export function saveTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_KEY, theme)
  } catch {
    // Switching still works when storage is unavailable.
  }
}
