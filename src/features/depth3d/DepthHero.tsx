import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'

const Hero3D = lazy(() => import('./Hero3D'))

function webglAvailable() {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch { return false }
}

/** True while the app is in 3D mode; re-renders when theme or depth changes. */
export function useDepthMode() {
  const read = () => ({ on: document.documentElement.dataset.depth === '3d', theme: document.documentElement.dataset.theme || 'light' })
  const [state, setState] = useState(read)
  useEffect(() => {
    const obs = new MutationObserver(() => setState(read()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-depth', 'data-theme'] })
    return () => obs.disconnect()
  }, [])
  return state
}

/** Real-time 3D emblem when 3D mode is on and WebGL works, otherwise the fallback. */
export default function DepthHero({ fallback = null, compact = false }: { fallback?: ReactNode; compact?: boolean }) {
  const { on, theme } = useDepthMode()
  const [gl] = useState(webglAvailable)
  if (!on || !gl) return <>{fallback}</>
  return <Suspense fallback={fallback}><Hero3D key={theme} className={compact ? 'ax3d-hero-compact' : ''}/></Suspense>
}
