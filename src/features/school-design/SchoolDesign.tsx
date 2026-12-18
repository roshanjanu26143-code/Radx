import {useCallback, useEffect, useRef, useState} from 'react'
import {Armchair, Box, Camera, ChevronDown, Download, Expand, FileJson, History, Home, Loader2, Minimize, ZoomIn, ZoomOut, Move3d, MousePointer2, PencilRuler, Redo2, RotateCw, Save, Scaling, Settings2, Square, SquareDashed, Undo2, Upload} from 'lucide-react'
import {duplicateObjects, moveEntity, placeAsset} from './actions'
import {exportJson, exportPlanPng, exportPlanSvg, download} from './exportPlan'
import {loadSectionStrengths, syncExamRooms} from './examSync'
import {isSeatingBench} from './assets'
import {floorName} from './geometry'
import {cloudSaveAvailable, isValidDesign, loadDesign, normalizeDesign, saveDesign} from './persistence'
import Viewport, {cameraApi} from './scene/Viewport'
import {focusEntity} from './scene/drag'
import {ConfirmDialog, NavControls, StatusBar, resetCamera, useCursorPoint} from './ui/CanvasChrome'
import {deleteSelection, duplicateSelection, selectAll} from './ui/commands'
import {groundFromScreen} from './scene/Interaction'
import {LabelOverlay} from './scene/Labels'
import {useDesign} from './store'
import type {ViewPreset} from './types'
import AssetLibrary from './ui/AssetLibrary'
import BottomPanel from './ui/BottomPanel'
import {IconButton} from './ui/fields'
import Inspector, {type StandardOption} from './ui/Inspector'
import {ContextMenu, Onboarding, VersionsDialog} from './ui/Overlays'
import {SeatingDetails, SeatingSidebar, reloadSeatingData} from './ui/SeatingPanel'
import {cleanPlan, seatRows, useSeating} from './seating'
import {supabase} from '../../lib/supabase'
import './SchoolDesign.css'

const timeLabel = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : ''
const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable) }

function Dropdown({label, icon, children, title}: {label: string; icon: React.ReactNode; children: React.ReactNode; title?: string}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])
  return <div className="sd-dropdown" ref={ref}>
    <button type="button" className="sd-tb-btn" onClick={() => setOpen(!open)} aria-expanded={open} title={title ?? label}>{icon}<span>{label}</span><ChevronDown size={12}/></button>
    {open && <div className="sd-dropdown-menu" onClick={() => setOpen(false)}>{children}</div>}
  </div>
}

/**
 * School Design editor. With `seatingPage` the same 3D school plan opens as the exam seating page:
 * pick an exam session, lay out benches (auto or by hand) and seat its students (auto or by hand).
 */
export default function SchoolDesign({schoolId, schoolName = '', standards = [], seatingPage = false, onOpenEditor}: {schoolId: string; schoolName?: string; standards?: StandardOption[]; seatingPage?: boolean; onOpenEditor?: () => void}) {
  const s = useDesign()
  const [loading, setLoading] = useState(true)
  const [strengths, setStrengths] = useState<Map<string, number>>(new Map())
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const saving = useRef(false)

  // ---- load ----
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    useSeating.getState().set({data: null, exam: '', session: '', roomIds: [], plan: [], dirty: false, picked: null, focusRoomId: ''})
    loadDesign(schoolId, schoolName).then(res => {
      if (cancelled) return
      useDesign.getState().load(res.design)
      useDesign.getState().set({saveState: res.cloud ? 'saved' : 'local', lastSavedAt: res.source === 'cloud' || res.source === 'device' ? res.design.updatedAt : null, level: -1, mode: seatingPage ? 'seating' : 'design', benchEdit: false, tool: 'select', placing: null, selection: [], ...(seatingPage ? {view: '3d' as const, preset: 'perspective' as const, presetNonce: Date.now()} : {})})
      if (res.message) useDesign.getState().notify(res.message)
      setLoading(false)
      if (seatingPage) void reloadSeatingData(schoolId)
    }).catch(e => { if (!cancelled) { useDesign.getState().notify('Could not load the design: ' + (e instanceof Error ? e.message : 'unknown error')); setLoading(false) } })
    if (schoolId) void loadSectionStrengths(schoolId).then(m => { if (!cancelled) setStrengths(m) })
    return () => { cancelled = true }
  }, [schoolId, schoolName, seatingPage])

  // ---- autosave (design only; exam rooms are synced on explicit Save) ----
  useEffect(() => {
    if (loading || s.revision === 0) return
    const t = window.setTimeout(async () => {
      if (saving.current || useDesign.getState().dragging) return
      saving.current = true
      useDesign.getState().set({saveState: 'saving'})
      const res = await saveDesign(schoolId, useDesign.getState().design)
      saving.current = false
      useDesign.getState().set({saveState: res.error ? 'error' : res.cloud ? 'saved' : 'local', lastSavedAt: res.error ? useDesign.getState().lastSavedAt : new Date().toISOString()})
      if (res.error) useDesign.getState().notify('Autosave failed: ' + res.error)
    }, 2500)
    return () => window.clearTimeout(t)
  }, [s.revision, loading, schoolId])

  // ---- explicit save: sync rooms to Seat Allotment, then store a version ----
  const save = useCallback(async () => {
    if (saving.current) return
    saving.current = true
    const st = useDesign.getState()
    st.set({saveState: 'saving'})
    if (seatingPage) {
      const used = new Set(useSeating.getState().plan.map(p => p.roomId))
      if (st.design.rooms.some(r => used.has(r.id) && !r.examAvailable)) st.change(d => d.rooms.forEach(r => { if (used.has(r.id)) r.examAvailable = true }), {history: false})
    }
    const report = await syncExamRooms(schoolId, useDesign.getState().design)
    if (Object.keys(report.links).length || Object.keys(report.benchNumbers).length) {
      st.change(d => {
        d.rooms.forEach(r => { if (report.links[r.id]) r.examRoomId = report.links[r.id] })
        d.objects.forEach(o => { if (report.benchNumbers[o.id]) o.benchNumber = report.benchNumbers[o.id] })
      }, {history: false})
    }
    const res = await saveDesign(schoolId, useDesign.getState().design, {snapshot: 'Saved ' + new Date().toLocaleString()})
    saving.current = false
    const now = new Date().toISOString()
    useDesign.getState().set({saveState: res.error ? 'error' : res.cloud ? 'saved' : 'local', lastSavedAt: now})
    const parts = [res.cloud ? 'Design saved to the school account.' : 'Design saved on this device.']
    if (report.inserted || report.updated) parts.push((report.inserted + report.updated) + ' room(s) synced to Seat Allotment' + (report.inserted ? ' (' + report.inserted + ' new)' : '') + '.')
    if (report.deactivated) parts.push(report.deactivated + ' room(s) marked unavailable for exams.')
    if (report.skipped.length) parts.push('Skipped: ' + report.skipped.slice(0, 3).join(', ') + (report.skipped.length > 3 ? '…' : '') + '.')
    if (report.errors.length) parts.push('Errors: ' + report.errors.slice(0, 2).join('; '))
    if (res.error) parts.push(res.error)
    if (seatingPage && !report.errors.length) parts.push(await saveSeating(schoolId))
    useDesign.getState().notify(parts.join(' '))
  }, [schoolId, seatingPage])

  // ---- toast timeout ----
  useEffect(() => { if (!s.toast) return; const t = window.setTimeout(() => useDesign.getState().set({toast: ''}), 6500); return () => window.clearTimeout(t) }, [s.toast])

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === rootRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  // ---- keyboard shortcuts ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useDesign.getState()
      if (typing(e)) return
      const mod = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) st.redo(); else st.undo(); return }
      if (mod && k === 'y') { e.preventDefault(); st.redo(); return }
      if (mod && k === 's') { e.preventDefault(); void save(); return }
      if (st.mode === 'seating') {
        const benches = st.selection.filter(x => x.kind === 'object' && isSeatingBench(st.design.objects.find(o => o.id === x.id)?.asset ?? ''))
        if (e.key === 'Escape') { st.set({tool: 'select', placing: null}); useSeating.getState().set({picked: null}); return }
        if (!st.benchEdit || mod) return
        if ((e.key === 'Delete' || e.key === 'Backspace') && benches.length) { e.preventDefault(); deleteSelection(benches); return }
        if (k === 'r' && benches.length) { const ids = benches.map(x => x.id); st.change(d => d.objects.forEach(o => { if (ids.includes(o.id) && !o.locked) o.rotation = (o.rotation + 90) % 360 })) }
        return
      }
      if (st.mode !== 'design') return
      const objIds = st.selection.filter(x => x.kind === 'object').map(x => x.id)
      if (mod && k === 'c' && objIds.length) { st.set({clipboard: st.design.objects.filter(o => objIds.includes(o.id)).map(o => structuredClone(o))}); st.notify(objIds.length + ' object(s) copied.'); return }
      if (mod && k === 'v' && st.clipboard.length) { e.preventDefault(); let sel: ReturnType<typeof duplicateObjects> = []; st.change(d => { sel = duplicateObjects(d, st.clipboard, 1, 1, Math.max(0, st.level)) }); st.set({selection: sel}); return }
      if (mod && k === 'd' && st.selection.length) { e.preventDefault(); duplicateSelection(); return }
      if (mod && k === 'a') { e.preventDefault(); selectAll(); return }
      if (mod) return
      if (e.key === 'Home') { e.preventDefault(); resetCamera(); return }
      if (e.key === 'Escape') { st.set({tool: 'select', placing: null, menu: null}); if (st.tool === 'select') st.select(null); return }
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.selection.length) { e.preventDefault(); deleteSelection(); return }
      if (e.key.startsWith('Arrow') && st.selection.length) {
        e.preventDefault()
        const step = e.shiftKey ? 1 : st.grid
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dz = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        st.change(d => st.selection.forEach(sel => {
          const ent = sel.kind === 'building' ? d.buildings.find(x => x.id === sel.id) : sel.kind === 'room' ? d.rooms.find(x => x.id === sel.id) : d.objects.find(x => x.id === sel.id)
          if (ent && !(sel.kind === 'object' && (ent as {locked?: boolean}).locked)) moveEntity(d, sel, ent.x + dx, ent.z + dz, Math.max(0, st.level))
        }))
        return
      }
      if (k === 'v') st.set({tool: 'select', placing: null, gizmo: 'select'})
      if (k === 'b') st.set({tool: 'room', placing: null, selection: [], level: Math.max(0, st.level)})
      if (k === 'l') st.set({tool: 'wall', placing: null, selection: [], level: Math.max(0, st.level)})
      if (k === 'g') st.set({gizmo: 'translate'})
      if (k === 'r' && !e.shiftKey) st.set({gizmo: 'rotate'})
      if (k === 's') st.set({gizmo: 'scale'})
      if (k === 'r' && e.shiftKey && objIds.length) st.change(d => d.objects.forEach(o => { if (objIds.includes(o.id) && !o.locked) o.rotation = (o.rotation + 90) % 360 }))
      if (k === 'f' && st.selection.length) focusEntity(st.selection[0])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [save])

  const onDrop = (e: React.DragEvent) => {
    const key = e.dataTransfer.getData('text/sd-asset')
    if (!key) return
    e.preventDefault()
    const p = groundFromScreen(e.clientX, e.clientY)
    if (!p) return
    const st = useDesign.getState()
    const x = st.snap ? Math.round(p.x / st.grid) * st.grid : p.x, z = st.snap ? Math.round(p.z / st.grid) * st.grid : p.z
    let res: ReturnType<typeof placeAsset> = ''
    st.change(d => { res = placeAsset(d, key, x, z, st.level) })
    if (typeof res === 'string') st.notify(res); else st.select(res)
  }

  const importFile = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result))
        if (!isValidDesign(data)) throw new Error('This is not an Acadamix School Design file.')
        const incoming = normalizeDesign(data)
        // linked exam room ids only belong to the school they came from
        const sameSchool = window.confirm('Keep links to exam rooms from the file? Choose Cancel if the file comes from another school.')
        if (!sameSchool) incoming.rooms.forEach(r => { r.examRoomId = undefined })
        useDesign.getState().change(() => incoming)
        useDesign.getState().set({selection: [], level: -1})
        useDesign.getState().notify('Design imported. Press Undo to go back, or Save to keep it.')
      } catch (err) { useDesign.getState().notify(err instanceof Error ? err.message : 'Import failed.') }
    }
    reader.readAsText(file)
  }

  const exportView = () => {
    const canvas = canvasRef.current?.querySelector('canvas')
    if (!canvas) return
    canvas.toBlob(b => { if (b) download('school-design-view.png', b) }, 'image/png')
  }

  const sim = s.mode === 'seating'
  const saveText = s.saveState === 'saving' ? 'Saving…' : s.saveState === 'error' ? 'Save failed' : s.lastSavedAt ? (s.saveState === 'local' ? 'Saved on device ' : 'Saved ') + timeLabel(s.lastSavedAt) : 'Not saved yet'
  const setPreset = (p: ViewPreset) => s.set({preset: p, presetNonce: Date.now(), view: p === 'top' ? s.view : '3d'})

  return <div className={'sd-root' + (fullscreen ? ' is-fullscreen' : '') + (seatingPage ? ' is-seating-page' : '')} ref={rootRef}>
    <header className="sd-toolbar" role="toolbar" aria-label="School Design toolbar">
      <div className="sd-tb-group sd-project">
        <span className="sd-logo"><Box size={16}/></span>
        <input className="sd-project-name" value={s.design.name} aria-label="Project name" onChange={e => s.change(d => { d.name = e.target.value; d.campus.name = e.target.value }, {history: false})}/>
        <button type="button" className="sd-tb-btn is-primary" onClick={() => void save()} disabled={s.saveState === 'saving'} title={seatingPage ? 'Save the plan, benches and seating (Ctrl+S)' : 'Save design and sync rooms to Seat Allotment (Ctrl+S)'}>
          {s.saveState === 'saving' ? <Loader2 size={14} className="sd-spin"/> : <Save size={14}/>}<span>Save</span></button>
        <span className={'sd-save-state is-' + s.saveState} title={cloudSaveAvailable() ? 'Autosaves to the school account' : 'Autosaves on this device'}>{saveText}</span>
      </div>
      <div className="sd-tb-group">
        <IconButton icon={<Undo2 size={15}/>} label="Undo" shortcut="Ctrl+Z" onClick={s.undo} disabled={!s.past.length}/>
        <IconButton icon={<Redo2 size={15}/>} label="Redo" shortcut="Ctrl+Shift+Z" onClick={s.redo} disabled={!s.future.length}/>
      </div>
      {!sim && <div className="sd-tb-group" aria-label="Tools">
        <IconButton icon={<MousePointer2 size={15}/>} label="Select: click to select, drag to move, drag handles to resize or rotate" shortcut="V" active={s.tool === 'select' && s.gizmo === 'select'} onClick={() => s.set({tool: 'select', placing: null, gizmo: 'select'})}/>
        <IconButton icon={<SquareDashed size={15}/>} label="Draw room (drag inside a building)" shortcut="B" active={s.tool === 'room'} onClick={() => s.set({tool: 'room', placing: null, selection: [], level: Math.max(0, s.level)})}/>
        <IconButton icon={<PencilRuler size={15}/>} label="Draw wall" shortcut="L" active={s.tool === 'wall'} onClick={() => s.set({tool: 'wall', placing: null, selection: [], level: Math.max(0, s.level)})}/>
        <span className="sd-tb-sep"/>
        <IconButton icon={<Move3d size={15}/>} label="Move along X / Y / Z arrows" shortcut="G" active={s.gizmo === 'translate'} onClick={() => s.set({gizmo: 'translate', tool: 'select', placing: null})}/>
        <IconButton icon={<RotateCw size={15}/>} label="Rotate with the ring" shortcut="R" active={s.gizmo === 'rotate'} onClick={() => s.set({gizmo: 'rotate', tool: 'select', placing: null})}/>
        <IconButton icon={<Scaling size={15}/>} label="Resize with handles" shortcut="S" active={s.gizmo === 'scale'} onClick={() => s.set({gizmo: 'scale', tool: 'select', placing: null})}/>
      </div>}
      <div className="sd-tb-group">
        <div className="sd-segment" role="group" aria-label="2D or 3D">
          <button type="button" className={s.view === '2d' ? 'is-active' : ''} onClick={() => s.set({view: '2d', presetNonce: Date.now()})}>2D</button>
          <button type="button" className={s.view === '3d' ? 'is-active' : ''} onClick={() => s.set({view: '3d', presetNonce: Date.now(), preset: 'perspective'})}>3D</button>
        </div>
        <Dropdown label="" title="Camera views" icon={<Camera size={14}/>}>
          {(['perspective', 'top', 'front', 'back', 'left', 'right'] as ViewPreset[]).map(p => <button key={p} type="button" onClick={() => setPreset(p)}>{p === 'perspective' ? '3D perspective' : p[0].toUpperCase() + p.slice(1)} view</button>)}
        </Dropdown>
        <IconButton icon={<ZoomIn size={15}/>} label="Zoom in" shortcut="Mouse wheel" onClick={() => cameraApi.zoom(0.8)}/>
        <IconButton icon={<ZoomOut size={15}/>} label="Zoom out" shortcut="Mouse wheel" onClick={() => cameraApi.zoom(1.25)}/>
        <IconButton icon={<Home size={15}/>} label="Reset camera" shortcut="Home" onClick={resetCamera}/>
      </div>
      <span className="sd-spacer"/>
      <div className="sd-tb-group">
        {seatingPage && onOpenEditor && <button type="button" className="sd-tb-btn" onClick={onOpenEditor} title="Draw buildings, floors and rooms"><PencilRuler size={14}/><span>Edit school plan</span></button>}
        {!seatingPage && onOpenEditor && <button type="button" className="sd-tb-btn" onClick={onOpenEditor} title="Set up benches and students for an exam"><Armchair size={14}/><span>Exam seating</span></button>}
        <Dropdown label="Export" icon={<Download size={14}/>}>
          <button type="button" onClick={() => exportJson(s.design)}><FileJson size={13}/> Export design file (.json)</button>
          <button type="button" onClick={() => importRef.current?.click()}><Upload size={13}/> Import design file…</button>
          <hr/>
          <button type="button" disabled={s.level < 0} onClick={() => void exportPlanPng(s.design, s.level).catch(e => s.notify(String(e)))}>Floor plan PNG ({s.level < 0 ? 'choose a floor' : floorName(s.level)})</button>
          <button type="button" disabled={s.level < 0} onClick={() => exportPlanSvg(s.design, s.level)}>Floor plan SVG</button>
          <button type="button" onClick={() => void exportPlanPng(s.design, -1).catch(e => s.notify(String(e)))}>Campus overview PNG</button>
          <button type="button" onClick={exportView}><Camera size={13}/> Current 3D view PNG</button>
        </Dropdown>
        <IconButton icon={<History size={15}/>} label="Version history" onClick={() => setVersionsOpen(true)}/>
        <Dropdown label="" icon={<Settings2 size={15}/>} title="Settings">
          <label className="sd-check"><input type="checkbox" checked={s.ghost} onChange={e => s.set({ghost: e.target.checked})}/><span>Show other floors as ghost</span></label>
          <label className="sd-check"><input type="checkbox" checked={s.cutaway} onChange={e => s.set({cutaway: e.target.checked})}/><span>Cut walls to see inside a floor</span></label>
          <label className="sd-check"><input type="checkbox" checked={s.labels} onChange={e => s.set({labels: e.target.checked})}/><span>Room and building labels</span></label>
          <button type="button" onClick={() => { localStorage.removeItem('acadamix-school-design-onboarding'); window.location.reload() }}>Show getting-started guide</button>
        </Dropdown>
        <IconButton icon={fullscreen ? <Minimize size={15}/> : <Expand size={15}/>} label={fullscreen ? 'Exit full screen' : 'Full screen'} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void rootRef.current?.requestFullscreen?.() }}/>
      </div>
      <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = '' }}/>
    </header>

    <div className="sd-body">
      {sim ? <SeatingSidebar schoolId={schoolId} onSave={() => void save()}/> : <AssetLibrary/>}
      <div className="sd-center">
        <div className={'sd-canvas tool-' + s.tool + (s.dragging ? ' is-dragging' : '')} ref={canvasRef}
          onPointerMove={e => { const p = groundFromScreen(e.clientX, e.clientY); useCursorPoint.getState().set(p ? p.x : null, p ? p.z : null) }}
          onPointerLeave={() => useCursorPoint.getState().set(null, null)} onDragOver={e => { if (e.dataTransfer.types.includes('text/sd-asset')) e.preventDefault() }} onDrop={onDrop}>
          {loading ? <div className="sd-loading"><Loader2 size={22} className="sd-spin"/> Loading school design…</div> : <Viewport/>}
          {!loading && <LabelOverlay/>}
          <div className="sd-hud">
            <span><Square size={11}/> {s.level < 0 ? 'Whole campus' : floorName(s.level)}</span>
            {s.tool === 'room' && <span className="is-hint">Drag inside a building to draw a room</span>}
            {s.tool === 'wall' && <span className="is-hint">Drag to draw a wall</span>}
            {s.tool === 'place' && s.placing && <span className="is-hint">Click to place · Shift keeps placing · Esc cancels</span>}
            {s.tool === 'select' && !sim && !s.selection.length && <span>Click to select · drag to move · Ctrl+click adds · Alt+drag copies</span>}
            {s.tool === 'select' && !sim && s.selection.length === 1 && (s.gizmo === 'scale' || s.gizmo === 'select') && <span className="is-hint">Drag to move · squares resize (Shift = keep shape) · blue knob rotates</span>}
            {s.tool === 'select' && !sim && s.selection.length === 1 && s.gizmo === 'translate' && <span className="is-hint">Drag an arrow to move along one axis</span>}
            {s.selection.length === 1 && s.selection[0].kind !== 'building' && s.level < 0 && !sim && <span className="is-hint">Pick a floor to edit inside buildings</span>}
            {sim && s.tool === 'place' && <span className="is-hint">Click inside the room to place the bench · Shift keeps placing · Esc stops</span>}
            {sim && s.tool === 'select' && <SeatingHint/>}
          </div>
          {!loading && <NavControls/>}
          {!loading && !sim && <Onboarding onSave={() => void save()}/>}
          {s.toast && <div className="sd-toast" role="status">{s.toast}<button type="button" onClick={() => s.set({toast: ''})} aria-label="Dismiss">×</button></div>}
        </div>
        {!sim && <StatusBar/>}
        {!sim && <BottomPanel strengths={strengths}/>}
      </div>
      {sim ? <SeatingDetails/> : <Inspector standards={standards} strengths={strengths}/>}
    </div>
    <ContextMenu/>
    <ConfirmDialog/>
    {versionsOpen && <VersionsDialog schoolId={schoolId} onClose={() => setVersionsOpen(false)} onRestore={(d, label) => {
      useDesign.getState().change(() => d); useDesign.getState().set({selection: [], level: -1}); setVersionsOpen(false)
      useDesign.getState().notify('Restored “' + label + '”. Press Save to keep it, or Undo to go back.')
    }}/>}
  </div>
}


/** One-line help for the seating page, depending on what the person is doing. */
function SeatingHint() {
  const benchEdit = useDesign(st => st.benchEdit)
  const picked = useSeating(st => st.picked)
  const session = useSeating(st => st.session)
  if (!session) return <span>Choose an exam and its date on the left</span>
  if (benchEdit) return <span className="is-hint">Drag benches to move · squares resize · blue knob rotates · Del deletes · R turns 90°</span>
  if (picked) return <span className="is-hint">Click a green seat to seat the student, or another student to swap · Esc cancels</span>
  return <span>Click a student to move them · right-drag turns the view · wheel zooms</span>
}

/**
 * Writes the session's seating to Seat Allotment (as a draft). Runs after the room sync, so every room is linked
 * and every bench has its number. Returns a sentence for the save message.
 */
async function saveSeating(schoolId: string): Promise<string> {
  const st = useSeating.getState()
  if (!st.data || !st.exam || !st.session) return ''
  const d = useDesign.getState().design
  const plan = cleanPlan(d, st.plan)
  const schedules = st.data.schedules.filter(x => x.exam_name === st.exam && [x.exam_date, (x.start_time ?? '').slice(0, 5), (x.end_time ?? '').slice(0, 5)].join('|') === st.session)
  if (!plan.length && !st.dirty) return ''
  const rows = seatRows(d, plan, schedules)
  if (typeof rows === 'string') return 'Seating not saved: ' + rows
  // an empty plan still has to reach the server so cleared seats are removed: send the schedules with no rows
  if (!rows.length) {
    const {error} = await supabase.from('school_exam_seat_assignments').delete().eq('school_id', schoolId).in('exam_schedule_id', schedules.map(x => x.id))
    if (error) return 'Seating not saved: ' + error.message
    st.set({dirty: false}); return 'Seating cleared for this session.'
  }
  const {data, error} = await supabase.rpc('save_school_exam_seat_plan', {p_school_id: schoolId, p_seats: rows, p_duties: []})
  if (error) return 'Seating not saved: ' + error.message + (/published/i.test(error.message) ? ' Open a revision in Academic → Seat Allotment first.' : '')
  st.set({dirty: false})
  void reloadSeatingData(schoolId, true)
  return String(data ?? rows.length) + ' seat(s) saved to Seat Allotment as a draft. Assign invigilators, print slips and publish there.'
}
