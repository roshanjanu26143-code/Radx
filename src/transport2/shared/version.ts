import { useSyncExternalStore } from 'react'

/** The version RADX published for this app (Control Center, Software Updates). 'original' is the page that comes with Acadamix. */
export const VERSION = document.querySelector<HTMLMetaElement>('meta[name="radx-version"]')?.content || 'original'

const KEY = 'radx-reloaded-for'
let live = VERSION
const waiting = new Set<() => void>()
/** Called with each answer of the service that names the live version. */
export function liveVersion(v: string) { if (v !== live) { live = v; waiting.forEach(f => f()) } }

function reload() {
  // One try per version and quarter of an hour: when the old page keeps coming, the app must stay usable.
  try {
    const [v, at] = (sessionStorage.getItem(KEY) || '').split(' ')
    if (v === live && Date.now() - Number(at) < 15 * 60_000) return
    sessionStorage.setItem(KEY, `${live} ${Date.now()}`)
  } catch { return }
  location.reload()
}
/** null, or a function that loads the live version. The app calls it at a moment that disturbs nobody. */
export const useNewVersion = () => useSyncExternalStore(f => { waiting.add(f); return () => { waiting.delete(f) } }, () => live === VERSION ? null : reload)
