import { useEffect, useState } from 'react'

/** Look of this browser only: theme and table density. Nothing here leaves the computer. */
export type Theme = 'light' | 'dark' | 'system'
export type Density = 'comfortable' | 'compact'
const read = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try { const v = localStorage.getItem(key) as T; return allowed.includes(v) ? v : fallback } catch { return fallback }
}
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* private mode */ } }

const dark = () => window.matchMedia('(prefers-color-scheme: dark)')
const paint = (t: Theme) => { document.documentElement.dataset.theme = t === 'system' ? (dark().matches ? 'dark' : 'light') : t }
const themeNow = () => read<Theme>('radx-control-theme', ['light', 'dark', 'system'], 'system')
const densityNow = () => read<Density>('radx-control-density', ['comfortable', 'compact'], 'comfortable')

/** Called before the first paint, so that the sign-in page has the right colours as well. */
export function applyPrefs() { paint(themeNow()); document.documentElement.dataset.density = densityNow() }

export function usePrefs() {
  const [theme, setTheme] = useState<Theme>(themeNow), [density, setDensity] = useState<Density>(densityNow)
  useEffect(() => {
    paint(theme); keep('radx-control-theme', theme)
    if (theme !== 'system') return
    const m = dark(), follow = () => paint('system')
    m.addEventListener('change', follow); return () => m.removeEventListener('change', follow)
  }, [theme])
  useEffect(() => { document.documentElement.dataset.density = density; keep('radx-control-density', density) }, [density])
  return { theme, setTheme, density, setDensity }
}

/** The last pages this person opened, newest first. Only addresses are kept, no names. */
export const recentPaths = (): string[] => { try { const v = JSON.parse(localStorage.getItem('radx-control-recent') ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [] } catch { return [] } }
export const rememberPath = (path: string) => keep('radx-control-recent', JSON.stringify([path, ...recentPaths().filter((x) => x !== path)].slice(0, 6)))
