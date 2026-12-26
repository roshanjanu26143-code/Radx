import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { applyPrefs } from './lib/prefs'
import '@fontsource-variable/archivo/wdth.css'
import './styles.css'

applyPrefs()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
