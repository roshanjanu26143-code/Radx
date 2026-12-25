import { createRoot } from 'react-dom/client'
import '@fontsource-variable/anek-latin/wght.css'
import '@fontsource-variable/anek-tamil/wght.css'
import '@fontsource-variable/anek-telugu/wght.css'
import './portal.css'
import { applyTheme, isInstalled, registerWorker } from '../transport2/shared/ui'

// The first parent page lived at /parent-transport. Printed QR codes still lead there, and installed apps stay there; a browser moves on.
if (location.pathname.startsWith('/parent-transport') && !isInstalled()) history.replaceState(null, '', '/parent/' + location.search + location.hash)
else if (location.pathname === '/parent') history.replaceState(null, '', '/parent/' + location.search + location.hash)
applyTheme()
void Promise.all([import('./App'), import('./data')]).then(([{ default: App }, { BASE }]) => { registerWorker(BASE); createRoot(document.getElementById('root')!).render(<App/>) })
