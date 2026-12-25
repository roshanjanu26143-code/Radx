import { createRoot } from 'react-dom/client'
import '../shared/theme.css'
import './device.css'
import { applyTheme, registerWorker } from '../shared/ui'
import DeviceApp from './DeviceApp'

applyTheme(); registerWorker('/bus-device')
createRoot(document.getElementById('root')!).render(<DeviceApp/>)
