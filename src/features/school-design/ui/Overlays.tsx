import {useEffect, useState} from 'react'
import {Check, Clipboard, Copy, Crosshair, Eye, EyeOff, Footprints, History, LayoutTemplate, Lock, RotateCw, Trash2, Unlock, X} from 'lucide-react'
import {addFloor, duplicateBuilding, duplicateObjects, duplicateRoom, furnishRoom, placeAsset} from '../actions'
import {deleteSelection} from './commands'
import {floorElevation, levelOf} from '../geometry'
import {listVersions, loadVersion, type VersionEntry} from '../persistence'
import {useDesign} from '../store'
import type {SchoolDesign} from '../types'

export function ContextMenu() {
  const menu = useDesign(s => s.menu)
  const design = useDesign(s => s.design)
  const {set, change, select, notify, focusOn} = useDesign.getState()
  useEffect(() => {
    if (!menu) return
    const close = () => set({menu: null})
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close) }
  }, [menu, set])
  if (!menu) return null
  const t = menu.target
  const level = Math.max(0, useDesign.getState().level)
  const items: {label: string; icon: typeof Copy; run: () => void; danger?: boolean}[] = []
  if (t.kind === 'object') {
    const o = design.objects.find(x => x.id === t.id)
    if (o) items.push(
      {label: 'Duplicate', icon: Copy, run: () => { let sel: ReturnType<typeof duplicateObjects> = []; change(d => { sel = duplicateObjects(d, [o], 0.6, 0.6, level) }); set({selection: sel}) }},
      {label: 'Copy', icon: Clipboard, run: () => { set({clipboard: [structuredClone(o)]}); notify('Copied ' + o.name + '. Press Ctrl+V to paste.') }},
      {label: 'Rotate 90°', icon: RotateCw, run: () => change(d => { const x = d.objects.find(v => v.id === o.id); if (x && !x.locked) x.rotation = (x.rotation + 90) % 360 })},
      {label: 'Focus', icon: Crosshair, run: () => focusOn(o.x, o.z, 0, Math.max(4, o.width * 3))},
      {label: o.locked ? 'Unlock' : 'Lock', icon: o.locked ? Unlock : Lock, run: () => change(d => { const x = d.objects.find(v => v.id === o.id); if (x) x.locked = !x.locked || undefined })},
      {label: o.hidden ? 'Show' : 'Hide', icon: o.hidden ? Eye : EyeOff, run: () => change(d => { const x = d.objects.find(v => v.id === o.id); if (x) x.hidden = !x.hidden || undefined })},
      {label: 'Delete', icon: Trash2, danger: true, run: () => deleteSelection(useDesign.getState().selection.some(s => s.id === o.id) && useDesign.getState().selection.length > 1 ? undefined : [t])},
    )
  }
  if (t.kind === 'room') {
    const r = design.rooms.find(x => x.id === t.id)
    if (r) items.push(
      {label: 'Furnish as classroom', icon: LayoutTemplate, run: () => { if (design.objects.some(o => o.roomId === r.id) && !window.confirm('Replace the furniture in this room?')) return; change(d => furnishRoom(d, r.id, 'bench2')) }},
      {label: 'Duplicate room', icon: Copy, run: () => { let res: ReturnType<typeof duplicateRoom> = ''; change(d => { res = duplicateRoom(d, r.id, levelOf(design, r)) }); if (typeof res !== 'string') select(res) }},
      {label: 'Walk in', icon: Footprints, run: () => set({walk: true, level: levelOf(design, r)})},
      {label: 'Focus', icon: Crosshair, run: () => focusOn(r.x, r.z, floorElevation(design.buildings.find(b => b.id === r.buildingId), r.floorId), Math.max(r.width, r.depth))},
      {label: 'Delete room', icon: Trash2, danger: true, run: () => deleteSelection([t])},
    )
  }
  if (t.kind === 'building') {
    const b = design.buildings.find(x => x.id === t.id)
    if (b) items.push(
      {label: 'Add floor', icon: Copy, run: () => { let l = 0; change(d => { l = addFloor(d, b.id) }); set({level: l}) }},
      {label: 'Add classroom here', icon: LayoutTemplate, run: () => { let res: ReturnType<typeof placeAsset> = ''; change(d => { res = placeAsset(d, 'room_classroom', b.x, b.z, level) }); if (typeof res === 'string') notify(res); else select(res) }},
      {label: 'Focus', icon: Crosshair, run: () => focusOn(b.x, b.z, 0, Math.max(b.width, b.depth))},
      {label: 'Duplicate building', icon: Copy, run: () => { let res: ReturnType<typeof duplicateBuilding> = ''; change(d => { res = duplicateBuilding(d, b.id) }); if (typeof res !== 'string') select(res) }},
      {label: 'Delete building', icon: Trash2, danger: true, run: () => deleteSelection([t])},
    )
  }
  return <div className="sd-menu" style={{left: menu.x, top: menu.y}} role="menu" onPointerDown={e => e.stopPropagation()}>
    {items.map(i => <button key={i.label} type="button" role="menuitem" className={i.danger ? 'is-danger' : ''} onClick={() => { i.run(); set({menu: null}) }}><i.icon size={13}/> {i.label}</button>)}
  </div>
}

const ONBOARD_KEY = 'acadamix-school-design-onboarding'
export function Onboarding({onSave}: {onSave: () => void}) {
  const design = useDesign(s => s.design)
  const lastSavedAt = useDesign(s => s.lastSavedAt)
  const mode = useDesign(s => s.mode)
  const [hidden, setHidden] = useState(() => localStorage.getItem(ONBOARD_KEY) === 'done')
  const [simSeen, setSimSeen] = useState(() => localStorage.getItem(ONBOARD_KEY + '-sim') === '1')
  useEffect(() => { if (mode === 'simulation' && !simSeen) { localStorage.setItem(ONBOARD_KEY + '-sim', '1'); setSimSeen(true) } }, [mode, simSeen])
  const {set, change, notify, select} = useDesign.getState()
  const firstBuilding = design.buildings[0]
  const firstRoom = design.rooms.find(r => r.type === 'classroom') ?? design.rooms[0]
  const steps: {label: string; done: boolean; hint: string; run: () => void}[] = [
    {label: 'Create campus', done: !!design.name.trim(), hint: 'Name the campus and set the ground size in Properties.', run: () => select(null)},
    {label: 'Create building', done: design.buildings.length > 0, hint: 'Pick “Building block” in the library, then click the campus.', run: () => { set({tool: 'place', placing: 'building', level: -1}); notify('Click on the campus to place a building block.') }},
    {label: 'Add floors', done: design.buildings.some(b => b.floors.length > 1), hint: 'Each floor is edited on its own.', run: () => { if (!firstBuilding) { notify('Create a building first.'); return } let l = 0; change(d => { l = addFloor(d, firstBuilding.id) }); set({level: l}) }},
    {label: 'Draw rooms', done: design.rooms.length > 0, hint: 'Use Draw room and drag inside a building.', run: () => { set({tool: 'room', level: Math.max(0, useDesign.getState().level)}); notify('Drag inside a building to draw a room.') }},
    {label: 'Add furniture', done: design.objects.some(o => o.roomId), hint: 'Furnish a classroom or drag benches in.', run: () => { if (!firstRoom) { notify('Draw a room first.'); return } change(d => furnishRoom(d, firstRoom.id, 'bench2')); select({kind: 'room', id: firstRoom.id}) }},
    {label: 'Assign standards & sections', done: design.rooms.some(r => r.standard), hint: 'Select a classroom and choose its standard.', run: () => { if (firstRoom) { select({kind: 'room', id: firstRoom.id}); set({level: levelOf(design, firstRoom)}) } }},
    {label: 'Save design', done: !!lastSavedAt, hint: 'Saving also links rooms to Seat Allotment.', run: onSave},
    {label: 'Open simulation', done: simSeen, hint: 'See saved exam seating in 3D.', run: () => set({mode: 'simulation', level: -1, selection: []})},
  ]
  const doneCount = steps.filter(s => s.done).length
  if (hidden) return null
  const next = steps.findIndex(s => !s.done)
  return <div className="sd-onboarding" role="dialog" aria-label="Getting started">
    <header><b>Getting started</b><span>{doneCount}/{steps.length}</span><button type="button" aria-label="Hide guide" onClick={() => { localStorage.setItem(ONBOARD_KEY, 'done'); setHidden(true) }}><X size={14}/></button></header>
    <ol>{steps.map((s, i) => <li key={s.label} className={(s.done ? 'is-done' : '') + (i === next ? ' is-next' : '')}>
      <span className="sd-step-dot">{s.done ? <Check size={11}/> : i + 1}</span>
      <div><b>{s.label}</b>{i === next && <small>{s.hint}</small>}</div>
      {!s.done && i === next && <button type="button" onClick={s.run}>Start</button>}
    </li>)}</ol>
  </div>
}

export function VersionsDialog({schoolId, onClose, onRestore}: {schoolId: string; onClose: () => void; onRestore: (d: SchoolDesign, label: string) => void}) {
  const [list, setList] = useState<VersionEntry[] | null>(null)
  const [busy, setBusy] = useState('')
  useEffect(() => { void listVersions(schoolId).then(setList) }, [schoolId])
  return <div className="sd-modal-backdrop" onPointerDown={onClose}>
    <div className="sd-modal" role="dialog" aria-label="Version history" onPointerDown={e => e.stopPropagation()}>
      <header><h3><History size={16}/> Version history</h3><button type="button" onClick={onClose} aria-label="Close"><X size={16}/></button></header>
      <p className="sd-hint">A version is stored every time you press Save. Restoring loads it into the editor; press Save to keep it. Undo brings back what you had.</p>
      {!list ? <p className="sd-empty">Loading…</p> : !list.length ? <p className="sd-empty">No saved versions yet.</p> :
        <ul className="sd-version-list">{list.map(v => <li key={v.id}>
          <div><b>{v.label}</b><span>{new Date(v.createdAt).toLocaleString()} · {v.source === 'cloud' ? 'School account' : 'This device'}</span></div>
          <button type="button" disabled={!!busy} onClick={async () => { setBusy(v.id); const d = await loadVersion(schoolId, v); setBusy(''); if (d) onRestore(d, v.label) }}>{busy === v.id ? 'Loading…' : 'Restore'}</button>
        </li>)}</ul>}
    </div>
  </div>
}
