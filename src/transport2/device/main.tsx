import { createRoot } from 'react-dom/client'
import '../shared/theme.css'
import './device.css'
import { BUS_ORIGIN, moved } from '../shared/addresses'
import { applyTheme, isInstalled, registerWorker } from '../shared/ui'
import DeviceApp from './DeviceApp'
import { native, TOKEN } from './tracker'

if (!moved(BUS_ORIGIN, '/bus-device', TOKEN, isInstalled() || !!native())) {
  applyTheme(); registerWorker('/bus-device')
  createRoot(document.getElementById('root')!).render(<DeviceApp/>)
}
