/**
 * 3D depth runtime: pointer parallax for the ambient background and a gentle
 * tilt on small cards. Everything is CSS-variable driven; nothing runs when
 * html[data-depth] is not "3d", on touch screens, or with reduced motion.
 */
export const DEPTH_STORAGE_KEY = 'radx-depth'

export function readDepthPreference(): boolean {
  return localStorage.getItem(DEPTH_STORAGE_KEY) !== 'flat'
}

export function applyDepth(on: boolean) {
  document.documentElement.dataset.depth = on ? '3d' : 'flat'
  localStorage.setItem(DEPTH_STORAGE_KEY, on ? '3d' : 'flat')
}

const TILT_SELECTOR = [
  '.overview-metric', '.overview-module-card', '.overview-recent-card', '.stat-card',
  '.ax-card', '.ai-weekly-card', '.ai-card', '.sm-card', '.sr-section-card', '.standards-group-card',
  '.standard-wizard-card', '.sd-template-card', '.qr-info-card', '.qr-token-card', '.qr-teacher-card',
  '.transport-card', '.transport-live-metric', '.tts-data-card', '.auth-float',
].join(',')
const MAX_TILT = 5
const MAX_W = 620
const MAX_H = 460
// Anything that might hold a fixed-position layer must never get a transform.
const UNSAFE_CHILD = '[class*="modal"],[class*="popover"],[class*="dropdown"],[class*="menu"],[role="dialog"],canvas,input:focus,select:focus,textarea:focus'

let started = false

export function startDepthRuntime() {
  if (started || typeof window === 'undefined') return
  started = true
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)')
  const root = document.documentElement
  let frame = 0
  let px = 0, py = 0
  let current: HTMLElement | null = null
  let cardEvent: PointerEvent | null = null

  const active = () => root.dataset.depth === '3d' && !reduce.matches && fine.matches && !document.querySelector('.is-playing,.is-sim-page')

  const release = () => {
    if (!current) return
    current.classList.remove('ax3d-tilting')
    current.style.removeProperty('--ax3d-rx')
    current.style.removeProperty('--ax3d-ry')
    current.style.removeProperty('--ax3d-gx')
    current.style.removeProperty('--ax3d-gy')
    current = null
  }

  const paint = () => {
    frame = 0
    root.style.setProperty('--ax3d-px', px.toFixed(3))
    root.style.setProperty('--ax3d-py', py.toFixed(3))
    const e = cardEvent
    if (!e || !current) return
    const r = current.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width
    const y = (e.clientY - r.top) / r.height
    current.style.setProperty('--ax3d-ry', ((x - 0.5) * 2 * MAX_TILT).toFixed(2) + 'deg')
    current.style.setProperty('--ax3d-rx', ((0.5 - y) * 2 * MAX_TILT).toFixed(2) + 'deg')
    current.style.setProperty('--ax3d-gx', (x * 100).toFixed(1) + '%')
    current.style.setProperty('--ax3d-gy', (y * 100).toFixed(1) + '%')
  }

  window.addEventListener('pointermove', e => {
    if (!active()) { release(); return }
    px = e.clientX / window.innerWidth - 0.5
    py = e.clientY / window.innerHeight - 0.5
    const target = (e.target instanceof Element ? e.target.closest<HTMLElement>(TILT_SELECTOR) : null)
    if (target !== current) {
      release()
      if (target) {
        const r = target.getBoundingClientRect()
        if (r.width <= MAX_W && r.height <= MAX_H && !target.querySelector(UNSAFE_CHILD)) {
          current = target
          current.classList.add('ax3d-tilting')
        }
      }
    }
    cardEvent = e
    if (!frame) frame = requestAnimationFrame(paint)
  }, { passive: true })

  document.addEventListener('pointerleave', release)
  window.addEventListener('blur', release)
  document.addEventListener('focusin', release)
  window.addEventListener('scroll', release, { passive: true, capture: true })
}
