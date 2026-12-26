import {memo, useEffect, useMemo, useState} from 'react'
import {AlertTriangle, Building2, ChevronDown, ChevronRight, ChevronUp, DoorOpen, Info, Layers, LayoutTemplate, ListTree, OctagonAlert, Table2, Trees} from 'lucide-react'
import {applyTemplate, templateTargets} from '../actions'
import {assetOf} from '../assets'
import {seatsInRoom} from '../derived'
import {floorElevation, levelOf, roomCode, roomTypeLabel, ROOM_TYPES, sortedFloors} from '../geometry'
import {useDesign} from '../store'
import type {SchoolDesign, Selection} from '../types'
import {validateDesign, type Warning} from '../validation'

type Tab = 'hierarchy' | 'rooms' | 'templates' | 'warnings'

function useFocusSelection() {
  const design = useDesign(s => s.design)
  const {select, focusOn, set} = useDesign.getState()
  return (s: Selection) => {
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
  }
}

function Hierarchy() {
  const design = useDesign(s => s.design)
  const selection = useDesign(s => s.selection)
  const focus = useFocusSelection()
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const toggle = (id: string) => setOpen(o => ({...o, [id]: !o[id]}))
  const isSel = (id: string) => selection.some(s => s.id === id)
  const campusObjects = design.objects.filter(o => !o.buildingId)
  return <ul className="sd-tree">
    <li><button type="button" className="sd-tree-row" onClick={() => toggle('campus')}>{open.campus ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}<Trees size={13}/> Campus grounds <em>{campusObjects.length}</em></button>
      {open.campus && <ul>{campusObjects.map(o => <li key={o.id}><button type="button" className={'sd-tree-row is-leaf' + (isSel(o.id) ? ' is-selected' : '')} onClick={() => focus({kind: 'object', id: o.id})}>{o.name}<em>{assetOf(o.asset).category}</em></button></li>)}</ul>}
    </li>
    {design.buildings.map(b => <li key={b.id}>
      <div className="sd-tree-line">
        <button type="button" className="sd-tree-toggle" onClick={() => toggle(b.id)} aria-label="Expand">{open[b.id] ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}</button>
        <button type="button" className={'sd-tree-row' + (isSel(b.id) ? ' is-selected' : '')} onClick={() => focus({kind: 'building', id: b.id})}><Building2 size={13}/> {b.name} <code>{b.code}</code><em>{b.floors.length} floors</em></button>
      </div>
      {open[b.id] && <ul>{sortedFloors(b).map(f => {
        const rooms = design.rooms.filter(r => r.floorId === f.id)
        const loose = design.objects.filter(o => o.floorId === f.id && !o.roomId)
        return <li key={f.id}>
          <div className="sd-tree-line">
            <button type="button" className="sd-tree-toggle" onClick={() => toggle(f.id)} aria-label="Expand">{open[f.id] ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}</button>
            <button type="button" className="sd-tree-row" onClick={() => useDesign.getState().set({level: f.level})}><Layers size={13}/> {f.name}<em>{rooms.length} rooms</em></button>
          </div>
          {open[f.id] && <ul>
            {rooms.map(r => <li key={r.id}>
              <div className="sd-tree-line">
                <button type="button" className="sd-tree-toggle" onClick={() => toggle(r.id)} aria-label="Expand">{open[r.id] ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}</button>
                <button type="button" className={'sd-tree-row' + (isSel(r.id) ? ' is-selected' : '')} onClick={() => focus({kind: 'room', id: r.id})}><DoorOpen size={13}/> <code>{roomCode(design, r)}</code> {r.name}<em>{design.objects.filter(o => o.roomId === r.id).length} items</em></button>
              </div>
              {open[r.id] && <ul>{design.objects.filter(o => o.roomId === r.id).map(o => <li key={o.id}><button type="button" className={'sd-tree-row is-leaf' + (isSel(o.id) ? ' is-selected' : '')} onClick={() => focus({kind: 'object', id: o.id})}>{o.name}</button></li>)}</ul>}
            </li>)}
            {loose.map(o => <li key={o.id}><button type="button" className={'sd-tree-row is-leaf' + (isSel(o.id) ? ' is-selected' : '')} onClick={() => focus({kind: 'object', id: o.id})}>{o.name}<em>corridor</em></button></li>)}
          </ul>}
        </li>
      })}</ul>}
    </li>)}
    {!design.buildings.length && <li className="sd-empty">No buildings yet. Draw a room on the plan and its building is created around it.</li>}
  </ul>
}

function RoomsTable({strengths}: {strengths: Map<string, number>}) {
  const design = useDesign(s => s.design)
  const selection = useDesign(s => s.selection)
  const focus = useFocusSelection()
  const [f, setF] = useState({building: '', floor: '', standard: '', section: '', type: ''})
  const rows = useMemo(() => design.rooms.map(r => {
    const b = design.buildings.find(x => x.id === r.buildingId)
    const floor = b?.floors.find(x => x.id === r.floorId)
    return {r, b, floor, code: roomCode(design, r), cap: seatsInRoom(design, r), students: r.standard ? strengths.get(r.standard + '|' + r.section) ?? 0 : null}
  }).filter(x => (!f.building || x.b?.id === f.building) && (!f.floor || String(x.floor?.level) === f.floor) && (!f.standard || x.r.standard === f.standard) && (!f.section || x.r.section === f.section) && (!f.type || x.r.type === f.type))
    .sort((a, b) => a.code.localeCompare(b.code, undefined, {numeric: true})), [design, strengths, f])
  const levels = [...new Set(design.buildings.flatMap(b => b.floors.map(x => x.level)))].sort((a, b) => a - b)
  const standards = [...new Set(design.rooms.map(r => r.standard).filter(Boolean))].sort()
  const sections = [...new Set(design.rooms.filter(r => !f.standard || r.standard === f.standard).map(r => r.section).filter(Boolean))].sort()
  return <div className="sd-rooms">
    <div className="sd-filters">
      <select value={f.building} onChange={e => setF({...f, building: e.target.value})} aria-label="Building"><option value="">All buildings</option>{design.buildings.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      <select value={f.floor} onChange={e => setF({...f, floor: e.target.value})} aria-label="Floor"><option value="">All floors</option>{levels.map(l => <option key={l} value={l}>{['Ground', 'First', 'Second', 'Third'][l] ?? 'Floor ' + l}</option>)}</select>
      <select value={f.standard} onChange={e => setF({...f, standard: e.target.value, section: ''})} aria-label="Standard"><option value="">All standards</option>{standards.map(s => <option key={s}>{s}</option>)}</select>
      <select value={f.section} onChange={e => setF({...f, section: e.target.value})} aria-label="Section"><option value="">All sections</option>{sections.map(s => <option key={s}>{s}</option>)}</select>
      <select value={f.type} onChange={e => setF({...f, type: e.target.value})} aria-label="Room type"><option value="">All room types</option>{ROOM_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
      <span className="sd-count">{rows.length} room{rows.length === 1 ? '' : 's'}</span>
    </div>
    <div className="sd-table-wrap"><table className="sd-table">
      <thead><tr><th>Room ID</th><th>Name</th><th>Type</th><th>Building</th><th>Floor</th><th>Standard</th><th>Section</th><th className="num">Capacity</th><th className="num">Students</th><th>Exams</th></tr></thead>
      <tbody>{rows.map(x => <tr key={x.r.id} className={selection.some(s => s.id === x.r.id) ? 'is-selected' : ''} onClick={() => focus({kind: 'room', id: x.r.id})}>
        <td><code>{x.code}</code></td><td>{x.r.name}</td><td>{roomTypeLabel(x.r.type)}</td><td>{x.b?.name}</td><td>{x.floor?.name}</td><td>{x.r.standard || '—'}</td><td>{x.r.section || '—'}</td>
        <td className="num">{x.cap || '—'}</td><td className={'num' + (x.students !== null && x.cap && x.students > x.cap ? ' is-warn' : '')}>{x.students ?? '—'}</td>
        <td>{x.r.examAvailable ? (x.r.examRoomId ? 'Linked' : 'Not synced') : 'No'}</td>
      </tr>)}</tbody>
    </table>{!rows.length && <p className="sd-empty">No rooms match these filters.</p>}</div>
  </div>
}

function Templates() {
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
        if (!window.confirm('Replace the furniture in ' + targets.length + ' room(s) with template "' + t.name + '" v' + t.version + '?')) return
        change(d => { applyTemplate(d, t.id, targets.map(r => r.id)) }); notify(targets.length + ' room(s) updated to ' + t.name + ' v' + t.version + '.')
      }}>Push update to {targets.length} room{targets.length === 1 ? '' : 's'}</button>
      <select value="" onChange={e => { const id = e.target.value; if (!id) return; change(d => { applyTemplate(d, t.id, [id]) }); notify('Template applied.') }} aria-label="Apply to room">
        <option value="">Apply to another room…</option>{design.rooms.filter(r => r.templateId !== t.id).map(r => <option key={r.id} value={r.id}>{roomCode(design, r)} · {r.name}</option>)}
      </select>
    </div>
  })}</div>
}

function Warnings({list}: {list: Warning[]}) {
  const focus = useFocusSelection()
  if (!list.length) return <p className="sd-empty">No design warnings. Room IDs are unique and every room sits inside its building.</p>
  return <ul className="sd-warnings">{list.map((w, i) => <li key={i} className={'is-' + w.level}>
    {w.level === 'error' ? <OctagonAlert size={14}/> : w.level === 'warning' ? <AlertTriangle size={14}/> : <Info size={14}/>}
    <span>{w.message}</span>{w.target && <button type="button" onClick={() => focus(w.target!)}>Show</button>}
  </li>)}</ul>
}

/** The design once it has been left alone for a moment. Checking all of it on every step of a move would hold up the keys. */
function useSettledDesign(): SchoolDesign {
  const design = useDesign(s => s.design), [settled, setSettled] = useState(design)
  useEffect(() => {
    if (design === settled) return
    const t = window.setTimeout(() => setSettled(design), 250)
    return () => window.clearTimeout(t)
  }, [design, settled])
  return settled
}

export default memo(function BottomPanel({strengths}: {strengths: Map<string, number>}) {
  const [tab, setTab] = useState<Tab>('rooms')
  const [open, setOpen] = useState(false)
  const rooms = useDesign(s => s.design.rooms.length), templates = useDesign(s => s.design.templates.length)
  const design = useSettledDesign()
  const warnings = useMemo(() => validateDesign(design), [design])
  const errors = warnings.filter(w => w.level === 'error').length
  const tabs: {id: Tab; label: string; icon: typeof ListTree; badge?: number}[] = [
    {id: 'hierarchy', label: 'Scene hierarchy', icon: ListTree},
    {id: 'rooms', label: 'Rooms', icon: Table2, badge: rooms},
    {id: 'templates', label: 'Templates', icon: LayoutTemplate, badge: templates},
    {id: 'warnings', label: 'Warnings', icon: AlertTriangle, badge: warnings.length},
  ]
  return <section className={'sd-bottom' + (open ? '' : ' is-collapsed')} aria-label="Design details">
    <div className="sd-tabs" role="tablist">
      {tabs.map(t => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'is-active' : ''} onClick={() => { setTab(t.id); setOpen(true) }}>
        <t.icon size={13}/> {t.label}{t.badge ? <span className={'sd-tab-badge' + (t.id === 'warnings' && errors ? ' is-error' : '')}>{t.badge}</span> : null}
      </button>)}
      <span className="sd-spacer"/>
      <button type="button" className="sd-collapse" onClick={() => setOpen(!open)} aria-label={open ? 'Collapse panel' : 'Expand panel'}>{open ? <ChevronDown size={15}/> : <ChevronUp size={15}/>}</button>
    </div>
    {open && <div className="sd-bottom-body">
      {tab === 'hierarchy' && <Hierarchy/>}
      {tab === 'rooms' && <RoomsTable strengths={strengths}/>}
      {tab === 'templates' && <Templates/>}
      {tab === 'warnings' && <Warnings list={warnings}/>}
    </div>}
  </section>
})
