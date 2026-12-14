import {useEffect} from 'react'
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Box, Crosshair, Grid3x3, Home, Layers, Magnet, Minus, Plus, RotateCw, ShieldAlert, Sparkles} from 'lucide-react'
import {create} from 'zustand'
import {floorName} from '../geometry'
import {cameraApi} from '../scene/Viewport'
import {focusEntity} from '../scene/drag'
import {useDesign} from '../store'
import type {ViewPreset} from '../types'

/** Ground point under the mouse, shown in the status bar. */
export const useCursorPoint = create<{x: number | null; z: number | null; set: (x: number | null, z: number | null) => void}>(set => ({x: null, z: null, set: (x, z) => set({x, z})}))

export function resetCamera() {
  const st = useDesign.getState()
  st.set({preset: st.view === '2d' ? 'top' : 'perspective', presetNonce: Date.now(), walk: false})
}

const VIEWS: {p: ViewPreset; label: string}[] = [
  {p: 'top', label: 'Top'}, {p: 'front', label: 'Front'}, {p: 'back', label: 'Back'},
  {p: 'left', label: 'Left'}, {p: 'right', label: 'Right'}, {p: 'perspective', label: 'Perspective'},
]

/** Floating camera controls in the top-right corner of the canvas. */
export function NavControls() {
  const view = useDesign(s => s.view)
  const preset = useDesign(s => s.preset)
  const set = useDesign(s => s.set)
  const selection = useDesign(s => s.selection)
  const pick = (p: ViewPreset) => set({preset: p, presetNonce: Date.now(), view: p === 'top' ? view : '3d'})
  const btn = (label: string, icon: React.ReactNode, run: () => void, shortcut?: string) =>
    <button type="button" onClick={run} title={label + (shortcut ? ' (' + shortcut + ')' : '')} aria-label={label}>{icon}</button>
  return <div className="sd-nav" onPointerDown={e => e.stopPropagation()}>
    <div className="sd-nav-views" role="group" aria-label="Camera views">
      {VIEWS.map(v => <button key={v.p} type="button" className={preset === v.p && (v.p !== 'perspective' || view === '3d') ? 'is-active' : ''} onClick={() => pick(v.p)} title={v.label + ' view'}>{v.label}</button>)}
    </div>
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
      {btn('Reset camera', <Home size={14}/>, resetCamera, 'Home')}
    </div>
    <p className="sd-nav-help">Right-drag {view === '3d' ? 'orbit' : 'pan'} · Middle-drag pan · Wheel zoom</p>
  </div>
}

/** Bottom toolbar: floor, grid and snapping, cursor coordinates, selection size. */
export function StatusBar() {
  const s = useDesign()
  const cursor = useCursorPoint()
  const levels = [...new Set(s.design.buildings.flatMap(b => b.floors.map(f => f.level)))].sort((a, b) => a - b)
  const sel = s.selection.length === 1 ? s.selection[0] : null
  const ent = sel ? (sel.kind === 'building' ? s.design.buildings.find(x => x.id === sel.id) : sel.kind === 'room' ? s.design.rooms.find(x => x.id === sel.id) : s.design.objects.find(x => x.id === sel.id)) : null
  const size = ent ? ent.width.toFixed(2) + ' × ' + ent.depth.toFixed(2) + ('height' in ent && sel?.kind === 'object' ? ' × ' + (ent as {height: number}).height.toFixed(2) : '') + ' m' : ''
  useEffect(() => { if (s.view === '2d' && s.walk) s.set({walk: false}) }, [s.view]) // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="sd-statusbar" role="toolbar" aria-label="Floor, grid and measurements">
    <label title="Floor (switching floors keeps everything)"><Layers size={13}/>
      <select value={s.level} onChange={e => s.set({level: Number(e.target.value), selection: []})} aria-label="Floor">
        <option value={-1}>Whole campus</option>{levels.map(l => <option key={l} value={l}>{floorName(l)}</option>)}
      </select></label>
    <span className="sd-sb-sep"/>
    <button type="button" className={s.snap ? 'is-on' : ''} onClick={() => s.set({snap: !s.snap})} title="Snap to grid"><Magnet size={13}/> Grid snap</button>
    <label title="Grid size"><Grid3x3 size={13}/><select value={s.grid} onChange={e => s.set({grid: Number(e.target.value)})} aria-label="Grid size">
      {[0.1, 0.25, 0.5, 1, 2, 5].map(g => <option key={g} value={g}>{g} m</option>)}</select></label>
    <button type="button" className={s.smartSnap ? 'is-on' : ''} onClick={() => s.set({smartSnap: !s.smartSnap})} title="Doors and windows snap to walls, furniture aligns with neighbours and stays inside rooms"><Sparkles size={13}/> Smart snap</button>
    <button type="button" className={s.collisions ? 'is-on' : ''} onClick={() => s.set({collisions: !s.collisions})} title="Stop furniture from overlapping"><ShieldAlert size={13}/> Collisions</button>
    <label title="Rotation snapping"><RotateCw size={13}/><select value={s.rotSnap} onChange={e => s.set({rotSnap: Number(e.target.value)})} aria-label="Rotation snapping">
      {[[15, '15°'], [45, '45°'], [90, '90°'], [0, 'Free']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
    <span className="sd-spacer"/>
    {size && <span className="sd-sb-info" title="Selected size (width × depth × height)"><Box size={13}/> {size}</span>}
    {s.selection.length > 1 && <span className="sd-sb-info">{s.selection.length} selected</span>}
    <span className="sd-sb-coords" title="Cursor position on the ground (metres)">X {cursor.x === null ? '—' : cursor.x.toFixed(2)} · Z {cursor.z === null ? '—' : cursor.z.toFixed(2)}</span>
  </div>
}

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
        <button type="button" className="is-danger" autoFocus onClick={() => { set({confirm: null}); confirm.onConfirm() }}>{confirm.confirmLabel}</button>
      </div>
    </div>
  </div>
}
