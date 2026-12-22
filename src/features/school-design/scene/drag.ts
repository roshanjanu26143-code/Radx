import {duplicateObjects, moveEntity} from '../actions'
import {isSeatingBench} from '../assets'
import {floorElevation, snapTo} from '../geometry'
import {smartPlace} from '../snapping'
import {useDesign} from '../store'
import type {SchoolDesign, Selection} from '../types'
import {gizmoHovered, groundFromScreen, setCanvasCursor} from './Interaction'

/**
 * Mouse interaction for scene entities.
 * Left-press selects (Ctrl/Shift/Cmd toggles), press-and-drag moves the selection on the
 * active floor, Alt-drag moves a copy, a double click focuses the camera, Esc cancels a drag.
 * Right-click is left to the camera (orbit) and the context menu (see rightClick below).
 */

let handleHover = false
export const setHandleHover = (v: boolean) => { handleHover = v }

/** Pointer event of either view: the 3D scene or the 2D plan. */
export interface PressEvent { nativeEvent: PointerEvent | MouseEvent; stopPropagation: () => void }

let lastPress = {key: '', t: 0}

function positionOf(d: SchoolDesign, s: Selection) {
  const e = s.kind === 'building' ? d.buildings.find(x => x.id === s.id) : s.kind === 'room' ? d.rooms.find(x => x.id === s.id) : d.objects.find(x => x.id === s.id)
  return e ? {x: e.x, z: e.z} : null
}

export function focusEntity(s: Selection) {
  const st = useDesign.getState(), d = st.design
  if (s.kind === 'building') { const b = d.buildings.find(x => x.id === s.id); if (b) st.focusOn(b.x, b.z, 0, Math.max(b.width, b.depth)); return }
  if (s.kind === 'room') { const r = d.rooms.find(x => x.id === s.id); if (r) st.focusOn(r.x, r.z, floorElevation(d.buildings.find(b => b.id === r.buildingId), r.floorId), Math.max(r.width, r.depth)); return }
  const o = d.objects.find(x => x.id === s.id)
  if (o) st.focusOn(o.x, o.z, floorElevation(d.buildings.find(b => b.id === o.buildingId), o.floorId) + o.y, Math.max(o.width, o.depth, o.height, 2))
}

/** Pointer-down on a building, room or object in the scene. */
export function pressEntity(sel: Selection, e: PressEvent) {
  const st = useDesign.getState()
  const ne = e.nativeEvent as PointerEvent
  if (ne.button !== 0 || st.tool !== 'select' || st.inspect) return
  if (handleHover || gizmoHovered()) return
  e.stopPropagation()
  // exam seating page: only benches move, and only while bench editing is on
  if (st.mode !== 'design' && !(st.benchEdit && sel.kind === 'object' && isSeatingBench(st.design.objects.find(o => o.id === sel.id)?.asset ?? ''))) { st.select(sel); return }
  const key = sel.kind + ':' + sel.id, now = performance.now()
  if (lastPress.key === key && now - lastPress.t < 380) { lastPress = {key: '', t: 0}; focusEntity(sel); return }
  lastPress = {key, t: now}
  if (ne.ctrlKey || ne.metaKey || ne.shiftKey) { st.select(sel, true); return }
  const already = st.selection.some(s => s.kind === sel.kind && s.id === sel.id)
  if (!already) st.select(sel)
  // while editing a floor, the first click on a building only selects it, so a stray drag
  // across the floor slab cannot move the whole block
  if (sel.kind === 'building' && st.level >= 0 && !already) return
  beginDrag(ne)
}

function beginDrag(down: PointerEvent) {
  const st = useDesign.getState()
  const d0 = st.design
  // children move with their parents, so drop them from the moved set
  const buildings = new Set(st.selection.filter(s => s.kind === 'building').map(s => s.id))
  const rooms = new Set(st.selection.filter(s => s.kind === 'room').map(s => s.id))
  let sels = st.selection.filter(s => {
    if (s.kind === 'room') return !buildings.has(d0.rooms.find(r => r.id === s.id)?.buildingId ?? '')
    if (s.kind === 'object') { const o = d0.objects.find(x => x.id === s.id); return !!o && !buildings.has(o.buildingId ?? '') && !rooms.has(o.roomId ?? '') }
    return true
  })
  if (!sels.length) return
  const locked = sels.some(s => s.kind === 'object' && d0.objects.find(o => o.id === s.id)?.locked)
  const start = groundFromScreen(down.clientX, down.clientY)
  if (!start) return
  let origin = new Map(sels.map(s => [s.id, positionOf(d0, s)!]))
  const original = st.selection
  const level = st.level
  let active = false
  let lastGood: {dx: number; dz: number} | null = null

  const cleanup = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('keydown', key, true)
  }
  const move = (ev: PointerEvent) => {
    const cur = useDesign.getState()
    if (!active) {
      if (Math.hypot(ev.clientX - down.clientX, ev.clientY - down.clientY) < 5) return
      if (locked) { cur.notify('This object is locked. Unlock it in the properties panel to move it.'); cleanup(); return }
      active = true
      cur.checkpoint()
      cur.set({dragging: true})
      setCanvasCursor('grabbing')
      if (down.altKey && sels.every(s => s.kind === 'object')) {
        // Alt-drag: leave the originals and drag copies
        let copies: Selection[] = []
        cur.change(d => { copies = duplicateObjects(d, d.objects.filter(o => sels.some(s => s.id === o.id)), 0, 0, Math.max(0, level)) }, {history: false})
        const d1 = useDesign.getState().design
        sels = copies
        origin = new Map(copies.map(s => [s.id, positionOf(d1, s)!]))
        cur.set({selection: copies})
        cur.notify(copies.length + ' cop' + (copies.length === 1 ? 'y' : 'ies') + ' made. Release to place.')
      }
    }
    const p = groundFromScreen(ev.clientX, ev.clientY); if (!p) return
    const now = useDesign.getState()
    const prim = sels[0], o0 = origin.get(prim.id)!
    let tx = snapTo(o0.x + p.x - start.x, now.grid, now.snap), tz = snapTo(o0.z + p.z - start.z, now.grid, now.snap)
    let rotation: number | undefined
    let info = null
    if (sels.length === 1 && prim.kind === 'object') {
      const obj = now.design.objects.find(o => o.id === prim.id)
      if (obj) {
        const r = smartPlace(now.design, obj, tx, tz, level, {smart: now.smartSnap, collisions: now.collisions})
        info = r.info
        if (r.blocked) {
          if (lastGood) { now.set({dragInfo: info}); return }
        } else { tx = r.x; tz = r.z; rotation = r.rotation }
        info.labels.push({x: tx, z: tz, text: 'X ' + tx.toFixed(2) + ' · Z ' + tz.toFixed(2)})
      }
    } else {
      const b = prim.kind === 'room' ? now.design.buildings.find(x => x.id === now.design.rooms.find(r => r.id === prim.id)?.buildingId) : undefined
      const room = prim.kind === 'room' ? now.design.rooms.find(r => r.id === prim.id) : undefined
      info = {y: room ? floorElevation(b, room.floorId) : 0, guides: [], labels: [{x: tx, z: tz, text: 'Moved ' + (tx - o0.x).toFixed(2) + ' m, ' + (tz - o0.z).toFixed(2) + ' m'}]}
    }
    const dx = tx - o0.x, dz = tz - o0.z
    lastGood = {dx, dz}
    now.change(d => {
      sels.forEach(s => { const o = origin.get(s.id); if (o) moveEntity(d, s, o.x + dx, o.z + dz, Math.max(0, level)) })
      if (rotation !== undefined && sels.length === 1) { const ob = d.objects.find(o => o.id === sels[0].id); if (ob) ob.rotation = rotation }
    }, {history: false})
    now.set({dragInfo: info})
  }
  const up = () => {
    cleanup()
    if (!active) return
    setCanvasCursor('')
    useDesign.getState().set({dragging: false, dragInfo: null})
  }
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !active) return
    ev.stopPropagation(); ev.preventDefault()
    cleanup()
    setCanvasCursor('')
    const cur = useDesign.getState()
    cur.set({dragging: false, dragInfo: null})
    cur.undo()
    cur.set({selection: original})
    cur.notify('Move cancelled.')
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('keydown', key, true)
}

// ---- right click: a short click opens the context menu, a right-drag orbits the camera ----
let rightDown: {x: number; y: number} | null = null
let rightMoved = false
let pendingMenu: (() => void) | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', e => { if (e.button === 2) { rightDown = {x: e.clientX, y: e.clientY}; rightMoved = false; pendingMenu = null } }, true)
  window.addEventListener('pointermove', e => { if (rightDown && Math.hypot(e.clientX - rightDown.x, e.clientY - rightDown.y) > 5) rightMoved = true }, true)
  window.addEventListener('pointerup', e => {
    if (e.button !== 2) return
    rightDown = null
    const open = pendingMenu; pendingMenu = null
    if (open && !rightMoved) open()
  }, true)
}
/** Open a context menu unless the right button is being used to orbit. */
export function requestMenu(open: () => void) {
  if (rightDown) pendingMenu = open
  else if (!rightMoved) open()
}
