import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'
import './theme.css'
import './theme-3d.css'
import './auth-bright.css'
import { applyDepth, startDepthRuntime } from './features/depth3d/depth'

document.documentElement.dataset.theme = localStorage.getItem('radx-theme') === 'dark' ? 'dark' : 'light'
applyDepth()
startDepthRuntime()
import { AppUIProvider } from './components/AppUI'
import { isDesktop } from './features/desktop/bridge'
import { watchInstall } from './install/count'

const DesktopUpdates = React.lazy(() => import('./features/desktop/DesktopUpdates'))

watchInstall()
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><AppUIProvider><App />{isDesktop && <React.Suspense fallback={null}><DesktopUpdates /></React.Suspense>}</AppUIProvider></React.StrictMode>,
)
