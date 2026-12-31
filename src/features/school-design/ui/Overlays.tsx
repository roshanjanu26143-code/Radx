import {useEffect, useState} from 'react'
import {Check, Clipboard, Copy, Crosshair, Eye, EyeOff, History, LayoutTemplate, Lock, RotateCw, Trash2, Unlock, X} from 'lucide-react'
import {duplicateBuilding, duplicateObjects, duplicateRoom} from '../actions'
import {furnishByType} from '../campus'
import {addFloorTo, deleteSelection, walkInside} from './commands'
import {floorElevation, levelOf} from '../geometry'
import {listVersions, loadVersion, type VersionEntry} from '../persistence'
import {useDesign} from '../store'
import type {SchoolDesign} from '../types'

export function ContextMenu() {
  const menu = useDesign(s => s.menu)
  const design = useDesign(s => s.menu ? s.design : null)
  const mode = useDesign(s => s.mode)
  const {set, change, select, notify, focusOn} = useDesign.getState()
  useEffect(() => {
    if (!menu) return
    const close = () => set({menu: null})
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close) }
  }, [menu, set])
  if (!menu || !design || mode !== 'design') return null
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
      {label: r.type === 'classroom' ? 'Set up benches' : 'Add usual furniture', icon: LayoutTemplate, run: () => { if (r.type === 'classroom') set({dialog: {kind: 'benches', roomId: r.id}}); else change(d => { furnishByType(d, d.rooms.find(x => x.id === r.id)!) }) }},
      {label: 'Walk inside', icon: Eye, run: () => walkInside(r)},
      {label: 'Duplicate room', icon: Copy, run: () => { let res: ReturnType<typeof duplicateRoom> = ''; change(d => { res = duplicateRoom(d, r.id, levelOf(design, r)) }); if (typeof res !== 'string') select(res) }},
      {label: 'Focus', icon: Crosshair, run: () => focusOn(r.x, r.z, floorElevation(design.buildings.find(b => b.id === r.buildingId), r.floorId), Math.max(r.width, r.depth))},
      {label: 'Delete room', icon: Trash2, danger: true, run: () => deleteSelection([t])},
    )
  }
  if (t.kind === 'building') {
    const b = design.buildings.find(x => x.id === t.id)
    if (b) items.push(
      {label: 'Add a floor', icon: Copy, run: () => addFloorTo(b.id)},
      {label: 'Add a room', icon: LayoutTemplate, run: () => set({dialog: {kind: 'room', buildingId: b.id, level}})},
      {label: 'Focus', icon: Crosshair, run: () => focusOn(b.x, b.z, 0, Math.max(b.width, b.depth))},
      {label: 'Duplicate building', icon: Copy, run: () => { let res: ReturnType<typeof duplicateBuilding> = ''; change(d => { res = duplicateBuilding(d, b.id) }); if (typeof res !== 'string') select(res) }},
      {label: 'Delete building', icon: Trash2, danger: true, run: () => deleteSelection([t])},
    )
  }
  return <div className="sd-menu" style={{left: menu.x, top: menu.y}} role="menu" onPointerDown={e => e.stopPropagation()}>
    {items.map(i => <button key={i.label} type="button" role="menuitem" className={i.danger ? 'is-danger' : ''} onClick={() => { i.run(); set({menu: null}) }}><i.icon size={13}/> {i.label}</button>)}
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
