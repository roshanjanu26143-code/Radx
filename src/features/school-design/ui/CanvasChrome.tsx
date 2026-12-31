import {memo, useEffect, useState} from 'react'
import {useShallow} from 'zustand/react/shallow'
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Box, Crosshair, Eye, Grid3x3, Home, Magnet, Maximize, Minus, Plus, RotateCw, Ruler, ShieldAlert, Sparkles, X} from 'lucide-react'
import {create} from 'zustand'
import {roomCode} from '../geometry'
import {walkKeys} from '../scene/RoomInspection'
import {cameraApi} from '../scene/Viewport'
import {useSeating} from '../seating'
import {focusEntity} from '../scene/drag'
import {useDesign, type AppMode} from '../store'
import type {SchoolDesign, Selection, ViewPreset} from '../types'
import {walkInside} from './commands'

/** Ground point under the mouse, shown in the status bar. */
export const useCursorPoint = create<{x: number | null; z: number | null; set: (x: number | null, z: number | null) => void}>(set => ({x: null, z: null, set: (x, z) => set({x, z})}))

export function resetCamera() {
  const st = useDesign.getState()
  st.set({preset: st.view === '2d' ? 'top' : 'perspective', presetNonce: Date.now()})
}

const VIEWS: {p: ViewPreset; label: string}[] = [
  {p: 'top', label: 'Top'}, {p: 'front', label: 'Front'}, {p: 'back', label: 'Back'},
  {p: 'left', label: 'Left'}, {p: 'right', label: 'Right'}, {p: 'perspective', label: 'Perspective'},
]

/** Floating camera controls in the top-right corner of the canvas. */
export const NavControls = memo(function NavControls() {
  const view = useDesign(s => s.view)
  const preset = useDesign(s => s.preset)
  const set = useDesign(s => s.set)
  const selection = useDesign(s => s.selection)
  const focusRoom = useSeating(s => s.focusRoomId)
  // only the 3D view offers to walk into the room, so the plan does not look for it
  const room = useDesign(s => s.view === '3d' ? roomOfSelection(s.design, s.selection) ?? s.design.rooms.find(r => r.id === focusRoom) : undefined)
  const code = useDesign(s => room ? roomCode(s.design, room) : '')
  const pick = (p: ViewPreset) => set({preset: p, presetNonce: Date.now()})
  const btn = (label: string, icon: React.ReactNode, run: () => void, shortcut?: string) =>
    <button type="button" onClick={run} title={label + (shortcut ? ' (' + shortcut + ')' : '')} aria-label={label}>{icon}</button>
  return <div className="sd-nav" onPointerDown={e => e.stopPropagation()}>
    {view === '3d' && <select className="sd-nav-view" aria-label="Camera view" value={VIEWS.some(v => v.p === preset) ? preset : 'perspective'} onChange={e => pick(e.target.value as ViewPreset)}>{VIEWS.map(v => <option key={v.p} value={v.p}>{v.label} view</option>)}</select>}
    <div className="sd-nav-pad">
      {btn('Zoom in', <Plus size={14}/>, () => cameraApi.zoom(0.8), 'Mouse wheel')}
      {btn('Zoom out', <Minus size={14}/>, () => cameraApi.zoom(1.25), 'Mouse wheel')}
      {view === '3d' && <>
        {btn('Orbit left', <ArrowLeft size={14}/>, () => cameraApi.orbit(-Math.PI / 12, 0), 'Right-drag')}
        {btn('Orbit right', <ArrowRight size={14}/>, () => cameraApi.orbit(Math.PI / 12, 0), 'Right-drag')}
        {btn('Tilt up', <ArrowUp size={14}/>, () => cameraApi.orbit(0, -Math.PI / 18), 'Right-drag')}
        {btn('Tilt down', <ArrowDown size={14}/>, () => cameraApi.orbit(0, Math.PI / 18), 'Right-drag')}
      </>}
      {btn('Focus selection', <Crosshair size={14}/>, () => { if (selection[0]) focusEntity(selection[0]) }, 'F or double-click')}
      {btn(view === '2d' ? 'Fit the plan' : 'Reset camera', view === '2d' ? <Maximize size={14}/> : <Home size={14}/>, resetCamera, 'Home')}
    </div>
    {view === '3d' && room && <button type="button" className="sd-walk-btn" onClick={() => walkInside(room)}><Eye size={14}/> Walk inside {code}</button>}
  </div>
})

/** First room that is selected or holds a selected object. */
function roomOfSelection(d: SchoolDesign, selection: Selection[]) {
  if (!selection.length) return undefined
  const ids = new Set(selection.map(s => s.id))
  d.objects.forEach(o => { if (o.roomId && ids.has(o.id)) ids.add(o.roomId) })
  return d.rooms.find(r => ids.has(r.id))
}

/** Bottom toolbar: floor, grid and snapping, cursor coordinates, selection size. */
export const StatusBar = memo(function StatusBar() {
  const [open, setOpen] = useState(false)
  const s = useDesign(useShallow(({mode, view, snap, grid, smartSnap, collisions, rotSnap, dimensions, set}) => ({mode, view, snap, grid, smartSnap, collisions, rotSnap, dimensions, set})))
  const sel = useDesign(st => st.selection.length === 1 ? st.selection[0] : null)
  const many = useDesign(st => st.selection.length)
  const ent = useDesign(st => !sel ? null : (sel.kind === 'building' ? st.design.buildings.find(x => x.id === sel.id) : sel.kind === 'room' ? st.design.rooms.find(x => x.id === sel.id) : st.design.objects.find(x => x.id === sel.id)))
  const size = ent ? ent.width.toFixed(2) + ' × ' + ent.depth.toFixed(2) + ('height' in ent && sel?.kind === 'object' ? ' × ' + (ent as {height: number}).height.toFixed(2) : '') + ' m' : ''
  return <div className="sd-statusbar" role="toolbar" aria-label="Floor, grid and measurements">
    {s.mode !== 'class' && <button type="button" className={open ? 'is-on' : ''} aria-expanded={open} onClick={() => setOpen(!open)}><Magnet size={13}/> Snapping</button>}
    {s.mode !== 'class' && open && <><button type="button" className={s.snap ? 'is-on' : ''} onClick={() => s.set({snap: !s.snap})} title="Snap to grid">Grid snap</button>
    <label title="Grid size"><Grid3x3 size={13}/><select value={s.grid} onChange={e => s.set({grid: Number(e.target.value)})} aria-label="Grid size">
      {[0.1, 0.25, 0.5, 1, 2, 5].map(g => <option key={g} value={g}>{g} m</option>)}</select></label>
    <button type="button" className={s.smartSnap ? 'is-on' : ''} onClick={() => s.set({smartSnap: !s.smartSnap})} title="Doors and windows snap to walls, furniture aligns with neighbours and stays inside rooms"><Sparkles size={13}/> Smart snap</button>
    <button type="button" className={s.collisions ? 'is-on' : ''} onClick={() => s.set({collisions: !s.collisions})} title="Stop furniture from overlapping"><ShieldAlert size={13}/> Collisions</button>
    <label title="Rotation snapping"><RotateCw size={13}/><select value={s.rotSnap} onChange={e => s.set({rotSnap: Number(e.target.value)})} aria-label="Rotation snapping">
      {[[15, '15°'], [45, '45°'], [90, '90°'], [0, 'Free']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label></>}
    {s.view === '2d' && <button type="button" className={s.dimensions ? 'is-on' : ''} aria-pressed={s.dimensions} onClick={() => s.set({dimensions: !s.dimensions})} title="Show dimensions"><Ruler size={13}/> Dimensions</button>}
    <span className="sd-spacer"/>
    {size && <span className="sd-sb-info" title="Selected size (width × depth × height)"><Box size={13}/> {size}</span>}
    {ent && sel?.kind !== 'object' && <span className="sd-sb-info">{(ent.width * ent.depth).toFixed(1)} m²</span>}
    {many > 1 && <span className="sd-sb-info">{many} selected</span>}
    <CursorPoint/>
  </div>
})
function CursorPoint() {
  const cursor = useCursorPoint()
  return <span className="sd-sb-coords" title="Cursor position on the ground (metres)">X {cursor.x === null ? '–' : cursor.x.toFixed(2)} · Z {cursor.z === null ? '–' : cursor.z.toFixed(2)}</span>
}

/** Controls while standing inside a room. */
export function InspectBar() {
  const id = useDesign(s => s.inspect), design = useDesign(s => s.design), set = useDesign(s => s.set)
  const room = design.rooms.find(r => r.id === id)
  if (!room) return null
  // the held key is repeated as a synthetic key press, so the 3D view starts drawing again
  const hold = (key: string, dir: string, label: string, icon: React.ReactNode) => {
    const down = () => window.dispatchEvent(new KeyboardEvent('keydown', {key})), up = () => { walkKeys.delete(dir) }
    return <button type="button" aria-label={label} title={label} onPointerDown={down} onPointerUp={up} onPointerLeave={up}>{icon}</button>
  }
  return <div className="sd-inspect"><div className="sd-inspect-bar"><b>{roomCode(design, room)}</b><span>Drag to look around. Walk with W A S D or the arrow keys.</span><button type="button" onClick={() => set({inspect: null})}><X size={14}/> Leave room</button></div>
    <div className="sd-inspect-pad">{hold('q', 'turnLeft', 'Turn left', <ArrowLeft size={16}/>)}{hold('w', 'forward', 'Walk forward', <ArrowUp size={16}/>)}{hold('s', 'back', 'Walk back', <ArrowDown size={16}/>)}{hold('e', 'turnRight', 'Turn right', <ArrowRight size={16}/>)}</div></div>
}

/** Meaning of the seat colours. */
export const SeatLegend = ({mode}: {mode: AppMode}) => <div className="sd-seat-legend" aria-label="Seat colours"><span><i className="is-free"/>Available</span><span><i className="is-taken"/>Occupied</span>{mode === 'seating' && <span><i className="is-reserved"/>Reserved</span>}<span><i className="is-off"/>Unavailable</span></div>

/** In-app confirmation (used for deleting structures or many objects). */
export function ConfirmDialog() {
  const confirm = useDesign(s => s.confirm)
  const set = useDesign(s => s.set)
  useEffect(() => {
    if (!confirm) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); set({confirm: null}) } if (e.key === 'Enter') { e.stopPropagation(); set({confirm: null}); confirm.onConfirm() } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [confirm, set])
  if (!confirm) return null
  return <div className="sd-modal-backdrop" onPointerDown={() => set({confirm: null})}>
    <div className="sd-modal sd-confirm" role="alertdialog" aria-modal="true" aria-label={confirm.title} onPointerDown={e => e.stopPropagation()}>
      <h3>{confirm.title}</h3>
      <p>{confirm.message}</p>
      <div className="sd-confirm-actions">
        <button type="button" onClick={() => set({confirm: null})}>Cancel</button>
        <button type="button" className={confirm.confirmLabel === 'Delete' ? 'is-danger' : 'is-primary'} autoFocus onClick={() => { set({confirm: null}); confirm.onConfirm() }}>{confirm.confirmLabel}</button>
      </div>
    </div>
  </div>
}
