import { useSyncExternalStore } from 'react'

export type ThemeChoice = 'auto' | 'light' | 'dark'

// Storage key and event name shared with public/theme.js, which applies the theme.
const KEY = 'erebor-theme'

/** Saved per browser, not per user. The login page ignores it (see global.css). */
export function setTheme(choice: ThemeChoice) {
  try {
    localStorage.setItem(KEY, choice)
  } catch {
    // Storage blocked: the choice lasts until the page is reloaded.
  }
  dispatchEvent(new CustomEvent(KEY, { detail: choice }))
}

function subscribe(onChange: () => void) {
  addEventListener(KEY, onChange)
  addEventListener('storage', onChange)
  return () => {
    removeEventListener(KEY, onChange)
    removeEventListener('storage', onChange)
  }
}

const snapshot = () => (document.documentElement.dataset.themeChoice ?? 'auto') as ThemeChoice

export const useThemeChoice = () => useSyncExternalStore(subscribe, snapshot)
