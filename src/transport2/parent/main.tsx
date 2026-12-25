import { createRoot } from 'react-dom/client'
import '../shared/theme.css'
import './parent.css'
import { applyTheme, registerWorker } from '../shared/ui'
import ParentApp from './ParentApp'

applyTheme(); registerWorker('/parent-transport')
createRoot(document.getElementById('root')!).render(<ParentApp/>)
