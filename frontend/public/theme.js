// Applies the colour theme before the first paint, so a dark page never flashes light.
// It is a separate file because the CSP (nginx.conf) blocks inline scripts.
// src/lib/theme.ts changes the choice through the `erebor-theme` event.
;(() => {
  const KEY = 'erebor-theme'
  const root = document.documentElement
  const system = matchMedia('(prefers-color-scheme: dark)')

  const stored = () => {
    try {
      return localStorage.getItem(KEY)
    } catch {
      return null // storage blocked by the browser
    }
  }
  const meta = (name, content) => document.querySelector(`meta[name="${name}"]`)?.setAttribute('content', content)

  const apply = (value) => {
    const choice = value === 'light' || value === 'dark' ? value : 'auto'
    const theme = choice === 'auto' ? (system.matches ? 'dark' : 'light') : choice
    root.dataset.themeChoice = choice
    root.dataset.theme = theme
    meta('color-scheme', theme)
    meta('theme-color', theme === 'dark' ? '#0e0d0b' : '#f6f3ed') // same as --bg
  }

  apply(stored())
  system.addEventListener('change', () => apply(root.dataset.themeChoice))
  addEventListener(KEY, (event) => apply(event.detail))
  // Another tab changed it (key is null when the whole storage is cleared).
  addEventListener('storage', (event) => {
    if (event.key === KEY || event.key === null) apply(stored())
  })
})()
