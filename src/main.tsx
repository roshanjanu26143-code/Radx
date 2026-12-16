import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'
import './theme.css'
import './theme-3d.css'
import { applyDepth, readDepthPreference, startDepthRuntime } from './features/depth3d/depth'

document.documentElement.dataset.theme = localStorage.getItem('radx-theme') === 'dark' ? 'dark' : 'light'
applyDepth(readDepthPreference())
startDepthRuntime()
import { AppUIProvider } from './components/AppUI'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><AppUIProvider><App /></AppUIProvider></React.StrictMode>,
)
