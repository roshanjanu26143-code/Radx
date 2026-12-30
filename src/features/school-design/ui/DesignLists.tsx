import {memo, useCallback, useEffect, useState, type ReactNode} from 'react'
import {AlertTriangle, Building2, ChevronDown, ChevronRight, Copy, DoorOpen, Info, Layers, LayoutTemplate, OctagonAlert, Package, Pencil, Trash2, Trees} from 'lucide-react'
import {applyTemplate, templateTargets} from '../actions'
import {floorElevation, levelOf, roomCode, sortedFloors} from '../geometry'
import {useDesign} from '../store'
import type {SchoolDesign, Selection} from '../types'
import type {Warning} from '../validation'
import {copyFloor, deleteSelection, duplicateSelection, removeFloorOf, renameItem} from './commands'

export function useFocusSelection() {
  
  return useCallback((s: Selection) => {
    const {design, select, focusOn, set} = useDesign.getState()
    select(s)
    if (s.kind === 'building') { const b = design.buildings.find(x => x.id === s.id); if (b) focusOn(b.x, b.z, 0, Math.max(b.width, b.depth)) }
    if (s.kind === 'room') {
      const r = design.rooms.find(x => x.id === s.id); if (!r) return
      const b = design.buildings.find(x => x.id === r.buildingId)
      set({level: levelOf(design, r)})
      focusOn(r.x, r.z, floorElevation(b, r.floorId), Math.max(r.width, r.depth))
    }
    if (s.kind === 'object') {
      const o = design.objects.find(x => x.id === s.id); if (!o) return
      if (o.buildingId) set({level: levelOf(design, o)})
      focusOn(o.x, o.z, 0, Math.max(4, o.width * 3))
    }
  }, [])
}

interface RowProps { icon?: ReactNode; label: string; note?: string; on?: boolean; open?: boolean; onToggle?: () => void; onPick: () => void; rename?: (v: string) => void; copy?: () => void; remove?: () => void; children?: ReactNode }
const Row = memo(function Row({icon, label, note, on, open, onToggle, onPick, rename, copy, remove, children}: RowProps) {
  const [edit, setEdit] = useState(false)
  return <li><div className={'sd-tree-line' + (on ? ' is-selected' : '')}>
    {onToggle ? <button type="button" className="sd-tree-toggle" onClick={onToggle} aria-expanded={!!open} aria-label={(open ? 'Close ' : 'Open ') + label}>{open ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}</button> : <i className="sd-tree-gap"/>}
    {edit ? <input className="sd-tree-edit" defaultValue={label} autoFocus maxLength={60} aria-label="New name" onFocus={e => e.target.select()} onBlur={e => { const v = e.target.value.trim(); if (v && v !== label) rename?.(v); setEdit(false) }} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = label; e.currentTarget.blur() } }}/>
      : <button type="button" className="sd-tree-row" onClick={onPick} onDoubleClick={() => { if (rename) setEdit(true) }} title={label}>{icon}<span>{label}</span>{note && <em>{note}</em>}</button>}
    {!edit && <span className="sd-tree-tools">{rename && <button type="button" title="Rename" aria-label={'Rename ' + label} onClick={() => setEdit(true)}><Pencil size={12}/></button>}{copy && <button type="button" title="Duplicate" aria-label={'Duplicate ' + label} onClick={copy}><Copy size={12}/></button>}{remove && <button type="button" title="Delete" aria-label={'Delete ' + label} onClick={remove}><Trash2 size={12}/></button>}</span>}
  </div>{open && children && <ul>{children}</ul>}</li>
})
const count = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's')

/** Campus, its buildings, their floors, the rooms and everything in them. */
export function Hierarchy() {
  const design = useDesign(s => s.design), selection = useDesign(s => s.selection), level = useDesign(s => s.level), focus = useFocusSelection()
  const [open, setOpen] = useState<Record<string, boolean>>(() => ({campus: true, ...(design.buildings.length === 1 ? {[design.buildings[0].id]: true} : {})}))
  const toggle = (id: string) => () => setOpen(o => ({...o, [id]: !o[id]})), picked = new Set(selection.map(s => s.id))
  const row = (s: Selection, label: string, icon: ReactNode, note: string | undefined, children?: ReactNode) => <Row key={s.id} icon={icon} label={label} note={note} on={picked.has(s.id)} open={open[s.id]} onToggle={children ? toggle(s.id) : undefined} onPick={() => focus(s)}
    rename={v => renameItem(s, v)} copy={() => { useDesign.getState().set({selection: [s]}); duplicateSelection() }} remove={() => deleteSelection([s])}>{children}</Row>
  const items = (list: SchoolDesign['objects']) => list.map(o => row({kind: 'object', id: o.id}, o.name, <Package size={12}/>, o.locked ? 'locked' : o.hidden ? 'hidden' : undefined))
  const outside = design.objects.filter(o => !o.buildingId)
  return <ul className="sd-tree">
    <Row icon={<Trees size={14}/>} label={design.campus.name || design.name} note={count(design.buildings.length, 'building')} open={open.campus} onToggle={toggle('campus')} onPick={() => useDesign.getState().set({selection: [], level: -1, campusPanel: true})} rename={v => useDesign.getState().change(d => { d.name = v; d.campus.name = v })}>
      <Row icon={<Trees size={13}/>} label="Campus grounds" note={count(outside.length, 'item')} open={open.ground} onToggle={toggle('ground')} onPick={() => useDesign.getState().set({selection: [], level: -1})}>{open.ground && items(outside)}</Row>
      {design.buildings.map(b => row({kind: 'building', id: b.id}, b.name, <Building2 size={13}/>, count(b.floors.length, 'floor'), open[b.id] ? sortedFloors(b).map(f => {
        const rooms = design.rooms.filter(r => r.floorId === f.id), loose = open[f.id] ? design.objects.filter(o => o.floorId === f.id && !o.roomId) : []
        return <Row key={f.id} icon={<Layers size={13}/>} label={f.name} note={count(rooms.length, 'room')} on={level === f.level && !selection.length} open={open[f.id]} onToggle={toggle(f.id)} onPick={() => useDesign.getState().set({level: f.level, selection: []})}
          rename={v => useDesign.getState().change(d => { const x = d.buildings.find(k => k.id === b.id)?.floors.find(k => k.id === f.id); if (x) x.name = v })} copy={() => copyFloor(b.id, f.level)} remove={b.floors.length > 1 ? () => removeFloorOf(b.id, f.level) : undefined}>
          {open[f.id] && <>{rooms.map(r => { const own = design.objects.filter(o => o.roomId === r.id); return row({kind: 'room', id: r.id}, r.name, <DoorOpen size={13}/>, count(own.length, 'item'), open[r.id] ? items(own) : ' ') })}
            {!!loose.length && <Row icon={<Package size={13}/>} label="Corridor and walls" note={count(loose.length, 'item')} open={open[f.id + 'x']} onToggle={toggle(f.id + 'x')} onPick={toggle(f.id + 'x')}>{open[f.id + 'x'] && items(loose)}</Row>}</>}
        </Row>
      }) : ' '))}
    </Row>
    {!design.buildings.length && <li className="sd-empty">No buildings yet. Open Buildings under Add and choose a shape.</li>}
  </ul>
}

export function Templates() {
  const design = useDesign(s => s.design)
  const change = useDesign(s => s.change)
  const notify = useDesign(s => s.notify)
  const [force, setForce] = useState<Record<string, boolean>>({})
  if (!design.templates.length) return <p className="sd-empty">No master templates yet. Furnish a classroom, then use “Save as new template” in its properties.</p>
  return <div className="sd-templates">{design.templates.map(t => {
    const {outdated, customized, current} = templateTargets(design, t.id)
    const targets = [...outdated, ...(force[t.id] ? customized : [])]
    return <div key={t.id} className="sd-template-card">
      <div><b><LayoutTemplate size={13}/> {t.name}</b><span>v{t.version} · {t.objects.length} items · {t.width.toFixed(1)} × {t.depth.toFixed(1)} m</span></div>
      <div className="sd-template-stats"><span>{current.length} up to date</span><span>{outdated.length} need update</span><span>{customized.length} customised</span></div>
      <label className="sd-check"><input type="checkbox" checked={!!force[t.id]} onChange={e => setForce({...force, [t.id]: e.target.checked})}/><span>Also overwrite customised rooms</span></label>
      <button type="button" disabled={!targets.length} onClick={() => {
        useDesign.getState().askConfirm('Replace the furniture in ' + targets.length + ' room(s) with template “' + t.name + '” v' + t.version + '? You can undo this.', () => { change(d => { applyTemplate(d, t.id, targets.map(r => r.id)) }); notify(targets.length + ' room(s) updated to ' + t.name + ' v' + t.version + '.') }, {title: 'Update rooms from the template?', confirmLabel: 'Update'})
      }}>Push update to {targets.length} room{targets.length === 1 ? '' : 's'}</button>
      <select value="" onChange={e => { const id = e.target.value; if (!id) return; change(d => { applyTemplate(d, t.id, [id]) }); notify('Template applied.') }} aria-label="Apply to room">
        <option value="">Apply to another room…</option>{design.rooms.filter(r => r.templateId !== t.id).map(r => <option key={r.id} value={r.id}>{roomCode(design, r)} · {r.name}</option>)}
      </select>
    </div>
  })}</div>
}

export function Warnings({list}: {list: Warning[]}) {
  const focus = useFocusSelection()
  if (!list.length) return <p className="sd-empty">No design warnings. Room IDs are unique and every room sits inside its building.</p>
  return <ul className="sd-warnings">{list.map((w, i) => <li key={i} className={'is-' + w.level}>
    {w.level === 'error' ? <OctagonAlert size={14}/> : w.level === 'warning' ? <AlertTriangle size={14}/> : <Info size={14}/>}
    <span>{w.message}</span>{w.target && <button type="button" onClick={() => focus(w.target!)}>Show</button>}
  </li>)}</ul>
}

/** The design once it has been left alone for a moment. Checking all of it on every step of a move would hold up the keys. */
export function useSettledDesign(): SchoolDesign {
  const design = useDesign(s => s.design), [settled, setSettled] = useState(design)
  useEffect(() => {
    if (design === settled) return
    const t = window.setTimeout(() => setSettled(design), 250)
    return () => window.clearTimeout(t)
  }, [design, settled])
  return settled
}

