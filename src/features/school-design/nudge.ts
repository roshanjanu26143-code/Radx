import {moveEntity} from './actions'
import {useDesign} from './store'

/**
 * Moving the selection with the arrow keys. A held key repeats up to 30 times a second and presses can arrive
 * faster than the plan can be redrawn, so steps are added up and applied once per frame.
 * Holding a key down is one undo step.
 */
let dx = 0, dz = 0, frame = 0, record = false

export function nudgeSelection(stepX: number, stepZ: number, repeat: boolean) {
  // a new press is its own undo step, so it does not join steps that are still waiting
  if (!repeat) { flushNudge(); record = true }
  dx += stepX; dz += stepZ
  if (!frame) frame = requestAnimationFrame(flushNudge)
}

/** Applies waiting steps now. Called before anything else reads or changes the design. */
export function flushNudge() {
  if (!frame) return
  cancelAnimationFrame(frame); frame = 0
  const x = dx, z = dz, history = record
  dx = 0; dz = 0; record = false
  if (!x && !z) return
  const st = useDesign.getState(), sels = st.selection, level = Math.max(0, st.level)
  if (!sels.length) return
  st.change(d => {
    const buildings = new Map(d.buildings.map(b => [b.id, b])), rooms = new Map(d.rooms.map(r => [r.id, r])), objects = new Map(d.objects.map(o => [o.id, o]))
    for (const s of sels) {
      const e = s.kind === 'building' ? buildings.get(s.id) : s.kind === 'room' ? rooms.get(s.id) : objects.get(s.id)
      if (e && !('locked' in e && e.locked)) moveEntity(d, s, e.x + x, e.z + z, level)
    }
  }, {history})
}
