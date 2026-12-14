import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'
import './theme.css'

document.documentElement.dataset.theme = localStorage.getItem('radx-theme') === 'dark' ? 'dark' : 'light'
import { AppUIProvider } from './components/AppUI'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><AppUIProvider><App /></AppUIProvider></React.StrictMode>,
)
