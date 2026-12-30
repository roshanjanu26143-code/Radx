import { detect } from './device'
import { isDesktop } from '../features/desktop/bridge'

/** Tells RADX once that this device has the app: only the kind of device, never who uses it. */
const KEY = 'radx-install-counted', base = import.meta.env.VITE_SUPABASE_URL
function count() {
  try {
    if (!base || localStorage.getItem(KEY)) return
    // Marked first, because the install page and the app that opens after it would both count.
    localStorage.setItem(KEY, '1')
    void fetch(`${base}/functions/v1/radx-site/installed/acadamix/${detect(navigator).device}`, { method: 'POST', keepalive: true })
      .then(r => { if (!r.ok) throw r }).catch(() => localStorage.removeItem(KEY)) // tried again the next time the app opens
  } catch { /* no storage: this device is not counted */ }
}
export function watchInstall() {
  if (isDesktop) return // the Windows installer has its own numbers
  // iPhone, iPad and Safari do not report an installation, so there it counts when the installed app opens.
  if (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) count()
  addEventListener('appinstalled', count)
}
