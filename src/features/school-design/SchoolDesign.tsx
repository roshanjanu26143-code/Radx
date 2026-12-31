import { allowFeature, currentEntitlements, isLocked } from '../subscription/entitlements'
import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {useShallow} from 'zustand/react/shallow'
import {Armchair, Box, Camera, Cctv, ChevronDown, Expand, Eye, FileJson, Footprints, History, LayoutDashboard, ListChecks, Loader2, Menu, Minimize, Move3d, PencilRuler, Redo2, RotateCw, Save, Scaling, School, Sparkles, Undo2, Upload, X} from 'lucide-react'
import {duplicateObjects} from './actions'
import {exportJson, exportPlanPng, exportPlanSvg, download} from './exportPlan'
import {loadStudents, strengthsOf, syncExamRooms, type StudentInfo} from './examSync'
import {isSeatingBench} from './assets'
import {useClass} from './classStore'
import {floorName, levelOf} from './geometry'
import {flushNudge, nudgeSelection} from './nudge'
import {cloudSaveAvailable, isValidDesign, loadDesign, normalizeDesign, saveDesign, writeLocal} from './persistence'
import Viewport from './scene/Viewport'
import {focusEntity} from './scene/drag'
import Blueprint, {type SeatOverlay} from './scene/Blueprint'
import {ConfirmDialog, InspectBar, NavControls, SeatLegend, StatusBar, resetCamera, useCursorPoint} from './ui/CanvasChrome'
import {applyLookTo, deleteSelection, duplicateSelection, placeHere, selectAll, showRoom, thingAt} from './ui/commands'
import {groundFromScreen} from './scene/Interaction'
import {LabelOverlay} from './scene/Labels'
import {isInside, useDesign, type AppMode} from './store'
import {startWalk, stopWalk} from './walkStore'
import type {Room, ViewPreset} from './types'
import {IconButton} from './ui/fields'
import Inspector, {type StandardOption} from './ui/Inspector'
import {ContextMenu, VersionsDialog} from './ui/Overlays'
import {ClassDetails, ClassSidebar, useClassOverlay} from './ui/ClassPanels'
import ReportsDialog from './ui/Reports'
import InsideHud from './ui/InsideHud'
import RoomsDashboard from './ui/RoomsDashboard'
import {SeatingDetails, SeatingSidebar, reloadSeatingData, useSeatingOverlay} from './ui/SeatingPanel'
import AssistantPanel from './bot/AssistantPanel'
import {leave, openSchool} from './bot/botStore'
import StudioDialogs from './ui/StudioDialogs'
import Toolbox from './ui/Toolbox'
import Setup from './ui/Setup'
import {PendingButton, PendingWork, usePending} from './ui/PendingWork'
import {byRoll, fillSeats} from './classAllotment'
import {roomFactsOf} from './derived'
import {useSetup} from './setupStore'
import type {PendingItem} from './setup'
import {itemById} from './ui/catalogue'
import {exportModel, MODEL_FORMATS, type ModelFormat} from './scene/exportModel'
import {FloorTabs, pickTool, ToolOptions} from './ui/ToolRail'
import {cleanPlan, dutyRows, isPublished, publicationOf, seatRows, sessionKey, useSeating} from './seating'
import {supabase} from '../../lib/supabase'
import {can, useCameras, useSafety} from '../campus-safety/store'
import {Camera3DLayer, CameraPlanLayer} from '../campus-safety/CameraLayer'
import CctvPanel from '../campus-safety/CctvPanel'
import {useIncidentFocus} from '../campus-safety/CampusMap'
import {previewNext, useCctv} from '../campus-safety/cctv'
import '../campus-safety/campus-safety.css'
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

const TABS: {mode: AppMode; label: string; short: string; icon: typeof Box}[] = [
  {mode: 'setup', label: 'Easy setup', short: 'Setup', icon: ListChecks}, {mode: 'design', label: 'Campus design', short: 'Design', icon: PencilRuler}, {mode: 'rooms', label: 'Rooms', short: 'Rooms', icon: LayoutDashboard},
  {mode: 'class', label: 'Classroom allotment', short: 'Classes', icon: School}, {mode: 'seating', label: 'Exam seating', short: 'Exams', icon: Armchair}, {mode: 'cctv', label: 'CCTV cameras', short: 'CCTV', icon: Cctv},
]
const NO_STANDARDS: StandardOption[] = []

/**
 * School Design workspace: one design of the school, seen as a 2D blueprint or in 3D, and used for the floor plan,
 * the room list, classroom allotment and exam seating. `seatingPage` opens it on exam seating; `onSeatingPage` tells
 * the app when the person moves to or from that tab, so the menu follows.
 */
export default function SchoolDesign({schoolId, schoolName = '', standards = NO_STANDARDS, seatingPage = false, onSeatingPage}: {schoolId: string; schoolName?: string; standards?: StandardOption[]; seatingPage?: boolean; onSeatingPage?: (seating: boolean) => void}) {
  // only what this frame itself shows; parts that follow the design (name, undo, save state) subscribe on their own below
  const s = useDesign(useShallow(st => ({mode: st.mode, view: st.view, tool: st.tool, gizmo: st.gizmo, level: st.level, dragging: st.dragging, walking: !!st.walk, inside: isInside(st), inspecting: !!st.inspect, preview: !!st.preview, exporting: st.exporting, assistant: st.assistant, panel: st.selection.length > 0 || st.campusPanel, empty: !st.design.buildings.length})))
  const set = useDesign(st => st.set)
  const [loading, setLoading] = useState(true)
  const [students, setStudents] = useState<StudentInfo[]>([])
  const strengths = useMemo(() => strengthsOf(students), [students])
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [reportsOpen, setReportsOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const saving = useRef(false)
  const seatingPageRef = useRef(seatingPage)

  const openTab = useCallback((mode: AppMode) => {
    const st = useDesign.getState()
    if (mode !== st.mode) st.set({mode, tool: 'select', placing: null, selection: [], benchEdit: false, inspect: null, walk: null, viewFrom: null, menu: null, preview: null, dialog: null, level: mode === 'design' ? st.level : Math.max(0, st.level), ...(st.view === '2d' ? {presetNonce: Date.now()} : {})})
    if ((mode === 'seating') !== seatingPageRef.current) { seatingPageRef.current = mode === 'seating'; onSeatingPage?.(mode === 'seating') }
  }, [onSeatingPage])
  // ---- security cameras (Campus Safety): placed on this same design, saved with their own function ----
  const safety = useSafety(st => st.access), wantCamera = useSafety(st => st.openCamera), cctv = !!safety?.available && !!safety.entitled, inside = s.inside
  useEffect(() => { if (!loading && cctv && wantCamera) openTab('cctv') }, [loading, cctv, wantCamera, openTab])
  // the menu entry was used while the workspace is open
  useEffect(() => {
    if (seatingPage === seatingPageRef.current) return
    seatingPageRef.current = seatingPage
    openTab(seatingPage ? 'seating' : 'setup')
  }, [seatingPage, openTab])

  // ---- load ----
  useEffect(() => {
    let cancelled = false
    setLoading(true); setStudents([])
    useSeating.getState().set({data: null, exam: '', session: '', roomIds: [], plan: [], dirty: false, picked: null, focusRoomId: '', excluded: [], duties: {}, search: '', seatSel: null})
    useClass.getState().set({standard: '', section: '', picked: null, search: ''}); useSetup.getState().set({step: 'building', buildingId: '', level: 0, roomId: null, pending: false})
    loadDesign(schoolId, schoolName).then(res => {
      if (cancelled) return
      useDesign.getState().load(res.design)
      // the campus opens in 3D; exam seating starts on the plan
      const flat = seatingPageRef.current || isLocked(currentEntitlements(), 'school_design.view_3d')
      useDesign.getState().set({saveState: res.cloud ? 'saved' : 'local', lastSavedAt: res.source === 'cloud' || res.source === 'device' ? res.design.updatedAt : null, level: flat ? 0 : -1, mode: seatingPageRef.current ? 'seating' : 'setup', view: flat ? '2d' : '3d', preset: flat ? 'top' : 'perspective', presetNonce: Date.now(), benchEdit: false, tool: 'select', placing: null, selection: [], inspect: null})
      if (res.message) useDesign.getState().notify(res.message)
      setLoading(false)
      void reloadSeatingData(schoolId)
    }).catch(e => { if (!cancelled) { useDesign.getState().notify('Could not load the design: ' + (e instanceof Error ? e.message : 'unknown error')); setLoading(false) } })
    if (schoolId) loadStudents(schoolId).then(list => { if (!cancelled) setStudents(list) }).catch(e => { if (!cancelled) useDesign.getState().notify('Could not load the students: ' + (e instanceof Error ? e.message : 'unknown error')) })
    return () => { cancelled = true }
  }, [schoolId, schoolName])

  // the assistant belongs to this school's design; its open steps are kept in the design when the editor closes
  useEffect(() => { if (loading) return; openSchool(schoolId); return leave }, [loading, schoolId])

  // ---- explicit save: sync rooms to Seat Allotment, then store a version ----
  const save = useCallback(async () => {
    if (saving.current) return false
    flushNudge()
    saving.current = true
    const st = useDesign.getState(), withSeating = st.mode === 'seating' || useSeating.getState().dirty
    let ok = true
    st.set({saveState: 'saving'})
    if (withSeating) {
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
    if (report.errors.length) ok = false
    if (report.errors.length) parts.push('Errors: ' + report.errors.slice(0, 2).join('; '))
    if (res.error) { parts.push(res.error); ok = false }
    if (withSeating && !report.errors.length) { const seats = await saveSeating(schoolId); ok = ok && seats.ok; if (seats.message) parts.push(seats.message) }
    useDesign.getState().notify(parts.join(' '))
    return ok
  }, [schoolId])

  useEffect(() => { const on = () => void save(); window.addEventListener('sd-save', on); return () => window.removeEventListener('sd-save', on) }, [save])

  // ---- publish and revise exam seating ----
  const publish = useCallback(() => {
    const st = useSeating.getState(), year = st.data?.schedules.find(x => x.exam_name === st.exam)?.academic_year
    if (!year) return
    const sessions = new Set(st.data!.schedules.filter(x => x.exam_name === st.exam).map(sessionKey)), seated = new Set(st.data!.seats.map(x => x.exam_schedule_id))
    const open = [...sessions].filter(k => !st.data!.schedules.some(x => x.exam_name === st.exam && sessionKey(x) === k && seated.has(x.id))).length
    useDesign.getState().askConfirm('Every saved session of ' + st.exam + ' becomes final and its seats are locked.' + (open ? ' ' + open + ' of its ' + sessions.size + ' sessions have no seating yet.' : '') + ' Changing seats later needs a revision with a reason.', () => {
      st.set({busy: 'publish'})
      void supabase.rpc('publish_school_exam_seat_plan', {p_school_id: schoolId, p_academic_year: year, p_exam_name: st.exam}).then(async ({data, error}) => {
        st.set({busy: ''})
        if (error) { useDesign.getState().notify('Could not publish: ' + error.message); return }
        await reloadSeatingData(schoolId, true)
        useDesign.getState().notify(st.exam + ' seating published, revision ' + String(data) + '.')
      })
    }, {title: 'Publish ' + st.exam + ' seating?', confirmLabel: 'Publish'})
  }, [schoolId])
  const revise = useCallback(async (reason: string) => {
    const st = useSeating.getState(), pub = publicationOf(st)
    if (!pub) return
    st.set({busy: 'revise'})
    const {error} = await supabase.rpc('open_school_exam_seat_revision', {p_school_id: schoolId, p_academic_year: pub.academic_year, p_exam_name: st.exam, p_reason: reason})
    st.set({busy: ''})
    if (error) { useDesign.getState().notify('Could not open a revision: ' + error.message); return }
    await reloadSeatingData(schoolId, true)
    useDesign.getState().notify('Revision opened. Change the seats, save, then publish again.')
  }, [schoolId])

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === rootRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  // ---- keyboard shortcuts ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e)) return
      if (!e.key.startsWith('Arrow')) flushNudge()
      const st = useDesign.getState()
      const mod = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (isInside(st)) { if (mod && ['z', 'y', 's', 'd'].includes(k)) e.preventDefault(); return }   // walking has its own keys
      if (st.inspect) { if (e.key === 'Escape') st.set({inspect: null}); return }
      if (st.confirm || st.dialog) return
      if (st.preview) { if (e.key === 'Escape') togglePreview(); return }
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) st.redo(); else st.undo(); return }
      if (mod && k === 'y') { e.preventDefault(); st.redo(); return }
      if (mod && k === 's') { e.preventDefault(); void save(); return }
      if (st.mode === 'seating') {
        const benches = st.selection.filter(x => x.kind === 'object' && isSeatingBench(st.design.objects.find(o => o.id === x.id)?.asset ?? ''))
        if (e.key === 'Escape') { st.set({tool: 'select', placing: null}); useSeating.getState().set({picked: null}); return }
        if (mod && k === 'a' && st.benchEdit) { e.preventDefault(); return }
        if (!st.benchEdit || mod) return
        if ((e.key === 'Delete' || e.key === 'Backspace') && benches.length) { e.preventDefault(); deleteSelection(benches); return }
        if (k === 'r' && benches.length) { const ids = benches.map(x => x.id); st.change(d => d.objects.forEach(o => { if (ids.includes(o.id) && !o.locked) o.rotation = (o.rotation + 90) % 360 })) }
        return
      }
      if (st.mode === 'class' && e.key === 'Escape') useClass.getState().set({picked: null})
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
        nudgeSelection(dx, dz, e.repeat)
        return
      }
      if (k === 'v') pickTool('select')
      if (k === 'h' && st.view === '2d') pickTool('pan')
      if (k === 'm' && st.view === '2d') pickTool('measure')
      if (k === 'b') pickTool('room')
      if (k === 'l') pickTool('wall')
      if (k === 'g' && st.view === '3d') st.set({gizmo: 'translate'})
      if (k === 'r' && !e.shiftKey && st.view === '3d') st.set({gizmo: 'rotate'})
      if (k === 's' && st.view === '3d') st.set({gizmo: 'scale'})
      if (k === 'r' && (e.shiftKey || st.view === '2d') && objIds.length) st.change(d => d.objects.forEach(o => { if (objIds.includes(o.id) && !o.locked) o.rotation = (o.rotation + 90) % 360 }))
      if (k === 'f' && st.selection.length) focusEntity(st.selection[0])
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', flushNudge, true)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', flushNudge, true); flushNudge() }
  }, [save])

  const onDrop = (e: React.DragEvent) => {
    const read = (t: string) => e.dataTransfer.getData('text/sd-' + t), key = read('asset'), look = read('look'), item = read('item')
    if (!key && !look && !item) return
    e.preventDefault()
    if (look) { const hit = thingAt(e.clientX, e.clientY); if (hit) applyLookTo(look, [hit]); else useDesign.getState().notify('Drop the material on a building, a room or an object.'); return }
    const p = groundFromScreen(e.clientX, e.clientY)
    if (item) { itemById(item)?.run?.(p ?? undefined); return }
    if (!p) return
    const st = useDesign.getState(), step = (v: number) => st.snap ? Math.round(v / st.grid) * st.grid : v
    st.set({placeWith: null}); placeHere(key, step(p.x), step(p.z))
  }
  const dropTypes = (e: React.DragEvent) => { if (e.dataTransfer.types.some(t => t.startsWith('text/sd-'))) e.preventDefault() }

  const importFile = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result))
        if (!isValidDesign(data)) throw new Error('This is not an Acadamix School Design file.')
        const incoming = normalizeDesign(data)
        // linked exam room ids only belong to the school they came from
        const known = new Set(useDesign.getState().design.rooms.map(r => r.examRoomId).filter(Boolean))
        incoming.rooms.forEach(r => { if (r.examRoomId && !known.has(r.examRoomId)) r.examRoomId = undefined })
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

  const saveModel = (format: ModelFormat) => {
    if (!allowFeature('school_design.view_3d')) return
    const name = (useDesign.getState().design.name || 'campus').replace(/[^\w-]+/g, '-').toLowerCase()
    useDesign.getState().notify('Preparing the 3D file…')
    void exportModel(format).then(b => { download(name + '.' + format, b); useDesign.getState().notify('3D file saved, ' + (b.size / 1e6).toFixed(1) + ' MB.') }).catch(e => useDesign.getState().notify('The 3D file could not be made: ' + (e instanceof Error ? e.message : String(e))))
  }

  const seatingOverlay = useSeatingOverlay(s.mode === 'seating'), classOverlay = useClassOverlay({standards, students}, s.mode === 'class')
  // the camera tool: cameras belong to Campus Safety, so the tool opens that tab with a new camera
  const canPlan = cctv && can(safety, 'edit_locations') && can(safety, 'register_cameras')
  const addCamera = useCallback(() => { openTab('cctv'); useCctv.setState({adding: true, picked: null, placing: null, draft: null}) }, [openTab])
  const editCameras = can(safety, 'edit_locations'), showCameras = s.mode === 'cctv'
  const cameraLayer = useMemo(() => showCameras ? (px: number) => <CameraPlanLayer px={px} schoolId={schoolId} editable={editCameras}/> : undefined, [showCameras, schoolId, editCameras])
  const overlay: SeatOverlay | undefined = seatingOverlay ?? classOverlay
  const editing = s.mode === 'design'
  // ---- easy setup and what was left for later ----
  const pending = usePending(standards, students, loading)
  const openPending = (i: PendingItem) => {
    openTab('setup')
    const at = {buildingId: i.buildingId ?? '', level: i.level ?? 0, roomId: i.roomId ?? null}
    if (i.kind !== 'class') { useSetup.getState().set({...at, step: i.kind === 'building' ? 'building' : i.kind === 'rooms' ? 'rooms' : 'classes'}); return }
    // a class without a room: a building with a free classroom, else the place to add one
    const d = useDesign.getState().design, free = d.rooms.find(r => r.type === 'classroom' && !r.standard), b = free?.buildingId ?? d.buildings[0]?.id ?? ''
    useSetup.getState().set({buildingId: b, level: free ? levelOf(d, free) : 0, roomId: null, step: free ? 'classes' : 'rooms'})
    if (!free) useDesign.getState().notify('No classroom is free. Add a room for this class.')
  }
  const seeBuilding = (id: string) => {
    if (!allowFeature('school_design.view_3d')) return
    openTab('design')
    set({view: '3d', level: -1, preset: 'perspective', presetNonce: Date.now()}); focusEntity({kind: 'building', id})
  }
  const advancedBenches = (room: Room) => { openTab('design'); showRoom(room); set({selection: [{kind: 'room', id: room.id}], dialog: {kind: 'benches', roomId: room.id}}) }
  const setView = (view: '2d' | '3d') => {
    if (view === '3d' && !allowFeature('school_design.view_3d')) return
    if (view === s.view && !inside) return
    set({view, inspect: null, walk: null, viewFrom: null, tool: s.tool === 'pan' || s.tool === 'measure' ? 'select' : s.tool, ...(view === '3d' ? {preset: 'perspective' as const, presetNonce: Date.now()} : {gizmo: 'select' as const})})
  }
  const setPreset = (p: ViewPreset) => allowFeature('school_design.view_3d') && set({preset: p, presetNonce: Date.now(), view: '3d', inspect: null, walk: null, viewFrom: null})

  return <div className={'sd-root' + (fullscreen ? ' is-fullscreen' : '') + ' is-' + s.mode + '-mode' + (s.walking ? ' is-walking' : '') + (s.preview ? ' is-preview' : '') + (s.dragging ? ' is-dragging' : '') + (editing && s.panel ? ' has-panel' : '')} ref={rootRef}>
    <header className="sd-toolbar" role="toolbar" aria-label="School Design toolbar">
      <div className="sd-tb-group sd-project">
        <span className="sd-logo"><Box size={16}/></span>
        <ProjectName/>
        <SaveState/>
      </div>
      <div className="sd-modes" role="tablist" aria-label="Workspace">{TABS.filter(t => t.mode !== 'cctv' || cctv).map(t => <button key={t.mode} type="button" role="tab" aria-label={t.label} title={t.label} aria-selected={s.mode === t.mode} className={s.mode === t.mode ? 'is-active' : ''} onClick={() => openTab(t.mode)}><t.icon size={15}/><span>{t.short}</span></button>)}</div>
      <span className="sd-spacer"/>
      <PendingButton count={pending.length}/>
      <UndoRedo/>
      <SaveButton onSave={save}/>
      <div className="sd-tb-group">
        <IconButton icon={fullscreen ? <Minimize size={15}/> : <Expand size={15}/>} label={fullscreen ? 'Exit full screen' : 'Full screen'} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void rootRef.current?.requestFullscreen?.() }}/>
        <Dropdown label="" title="Export, versions and settings" icon={<Menu size={15}/>}>
          <b>Pictures and plans</b>
          <button type="button" disabled={s.view === '2d'} onClick={exportView}><Camera size={13}/> Picture of the 3D view</button>
          <button type="button" onClick={() => void exportPlanPng(useDesign.getState().design, s.level).catch(exportFailed)}>{s.level < 0 ? 'Campus plan' : floorName(s.level) + ' plan'}, picture</button>
          <button type="button" onClick={() => exportPlanSvg(useDesign.getState().design, s.level)}>{s.level < 0 ? 'Campus plan' : floorName(s.level) + ' plan'}, SVG</button>
          <b>3D files</b>
          {MODEL_FORMATS.map(f => <button key={f.id} type="button" disabled={s.exporting} onClick={() => saveModel(f.id)}><Box size={13}/> {f.label}</button>)}
          <b>Project</b>
          <button type="button" onClick={() => setVersionsOpen(true)}><History size={13}/> Version history</button>
          <button type="button" onClick={() => exportJson(useDesign.getState().design)}><FileJson size={13}/> Save a copy of the design (.json)</button>
          <button type="button" onClick={() => importRef.current?.click()}><Upload size={13}/> Open a design file…</button>
          <b>View</b>
          <ViewOption name="ghost" label="Show other floors faintly"/>
          <ViewOption name="cutaway" label="Cut walls to see inside a floor"/>
          <ViewOption name="dimensions" label="Dimensions on the 2D plan"/>
          <ViewOption name="labels" label="Room and building labels"/>
        </Dropdown>
      </div>
      <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = '' }}/>
    </header>
    {s.mode !== 'rooms' && s.mode !== 'setup' && <div className="sd-toolbar is-tools" role="toolbar" aria-label="View tools">
      {editing && <button type="button" className={'sd-tb-btn' + (s.preview ? ' is-active' : '')} aria-pressed={s.preview} disabled={loading} onClick={togglePreview} title="See the finished campus without tools"><Eye size={14}/><span>Preview</span></button>}
      <div className="sd-tb-group">
        <div className="sd-segment is-main" role="group" aria-label="Edit or walk">
          <button type="button" className={s.walking ? '' : 'is-active'} aria-pressed={!s.walking} onClick={() => { if (s.walking) stopWalk() }}><PencilRuler size={14}/><span>{editing ? 'Edit Mode' : 'Plan'}</span></button>
          <button type="button" className={s.walking ? 'is-active' : ''} aria-pressed={s.walking} disabled={loading} title="Walk through the school as if you were there" onClick={e => { e.currentTarget.blur(); if (!s.walking) { if (s.preview) togglePreview(); startWalk() } }}><Footprints size={14}/><span>Walk Mode</span></button>
        </div>
        {!s.walking && <div className="sd-segment" role="group" aria-label="2D or 3D">
          <button type="button" className={s.view === '2d' ? 'is-active' : ''} aria-pressed={s.view === '2d'} onClick={() => setView('2d')}>2D</button>
          <button type="button" className={s.view === '3d' ? 'is-active' : ''} aria-pressed={s.view === '3d'} onClick={() => setView('3d')}>3D</button>
        </div>}
        {s.view === '3d' && editing && !inside && !s.preview && <span className="sd-gizmos">
          <IconButton icon={<Move3d size={15}/>} label="Move with arrows" shortcut="G" active={s.gizmo === 'translate'} onClick={() => set({gizmo: s.gizmo === 'translate' ? 'select' : 'translate', tool: 'select', placing: null})}/>
          <IconButton icon={<RotateCw size={15}/>} label="Rotate with the ring" shortcut="R" active={s.gizmo === 'rotate'} onClick={() => set({gizmo: s.gizmo === 'rotate' ? 'select' : 'rotate', tool: 'select', placing: null})}/>
          <IconButton icon={<Scaling size={15}/>} label="Resize" shortcut="S" active={s.gizmo === 'scale'} onClick={() => set({gizmo: s.gizmo === 'scale' ? 'select' : 'scale', tool: 'select', placing: null})}/>
        </span>}
      </div>
    </div>}

    {s.mode === 'rooms' || s.mode === 'setup' ? <div className="sd-body is-single">{loading ? <div className="sd-loading"><Loader2 size={22} className="sd-spin"/> Loading school design…</div> : s.mode === 'setup' ? <Setup standards={standards} students={students} onDone={() => void save()} onSee={seeBuilding} onAdvanced={advancedBenches}/> : <RoomsDashboard students={students} onOpen={openTab}/>}
      <PendingWork items={pending} onOpen={openPending}/><Toast/></div> : <div className="sd-body">
      {s.mode === 'seating' ? <SeatingSidebar schoolId={schoolId} onSave={() => void save()} onPublish={publish} onRevise={reason => void revise(reason)} onReports={() => setReportsOpen(true)}/>
        : s.mode === 'class' ? <ClassSidebar standards={standards} students={students}/>
        : s.mode === 'cctv' ? null
        : <Toolbox onCamera={canPlan ? addCamera : undefined}/>}
      <div className="sd-center">
        <div className={'sd-canvas tool-' + s.tool + (s.dragging ? ' is-dragging' : '') + (s.view === '2d' ? ' is-2d' : '')} ref={canvasRef}
          onPointerMove={e => { const p = groundFromScreen(e.clientX, e.clientY); useCursorPoint.getState().set(p ? p.x : null, p ? p.z : null) }}
          onPointerLeave={() => useCursorPoint.getState().set(null, null)} onDragOver={dropTypes} onDrop={onDrop}>
          {loading ? <div className="sd-loading"><Loader2 size={22} className="sd-spin"/> Loading school design…</div> : s.view === '2d' ? <Blueprint overlay={overlay} layer={cameraLayer}/> : <Viewport overlay={overlay}>{cctv && (s.mode === 'cctv' || inside) && <Camera3DLayer/>}</Viewport>}
          {!loading && s.view === '3d' && <LabelOverlay/>}
          {!loading && <InsideHud onNext={previewNext}/>}
          {cctv && inside && s.mode !== 'cctv' && <LoadCameras schoolId={schoolId}/>}
          {!loading && !s.inspecting && !inside && !s.preview && <div className="sd-canvas-top"><ToolOptions/>{!editing && <span className="sd-hint-pill">{s.mode === 'seating' ? <SeatingHint/> : s.mode === 'cctv' ? 'Click a camera to see and change its place' : <ClassHint/>}</span>}
            {editing && s.tool === 'select' && s.empty && <span className="sd-hint-pill">Open <b>Buildings</b> on the left and choose a shape to start your campus</span>}</div>}
          {!loading && !s.inspecting && !inside && !s.preview && <NavControls/>}
          {s.preview && <button type="button" className="sd-leave-preview" onClick={togglePreview}><X size={14}/> Back to editing</button>}
          {!loading && !s.inspecting && !inside && !s.preview && <FloorTabs canAdd={editing}/>}
          {!loading && s.inspecting && <InspectBar/>}
          {!loading && overlay && !s.inspecting && !inside && !s.preview && <SeatLegend mode={s.mode}/>}
          <Toast/>
        </div>
        <StatusBar/>
        {editing && s.panel && !s.preview && <Inspector standards={standards} strengths={strengths}/>}
      </div>
      {s.mode === 'seating' ? <SeatingDetails/> : s.mode === 'class' ? <ClassDetails standards={standards} students={students}/> : s.mode === 'cctv' ? <CctvSide schoolId={schoolId} ready={!loading}/> : !loading && !s.walking && !s.preview ? <AssistantPanel schoolId={schoolId} schoolName={schoolName}/> : null}
      <PendingWork items={pending} onOpen={openPending}/>
    </div>}
    <AutoSeat students={students} loading={loading}/>
    <Autosave schoolId={schoolId} loading={loading} saving={saving}/>
    <ContextMenu/>
    {!loading && editing && <StudioDialogs/>}
    <ConfirmDialog/>
    {reportsOpen && <ReportsDialog schoolId={schoolId} schoolName={schoolName} onClose={() => setReportsOpen(false)}/>}
    {versionsOpen && <VersionsDialog schoolId={schoolId} onClose={() => setVersionsOpen(false)} onRestore={(d, label) => {
      useDesign.getState().change(() => d); useDesign.getState().set({selection: [], level: -1}); setVersionsOpen(false)
      useDesign.getState().notify('Restored “' + label + '”. Press Save to keep it, or Undo to go back.')
    }}/>}
  </div>
}


/** The finished campus without tools, and back to exactly where the person was. */
export function togglePreview() {
  const st = useDesign.getState()
  if (st.preview) { st.set({view: st.preview.view, level: st.preview.level, preview: null}); return }
  const flat = isLocked(currentEntitlements(), 'school_design.view_3d')
  st.set({preview: {view: st.view, level: st.level}, view: flat ? '2d' : '3d', level: -1, tool: 'select', placing: null, gizmo: 'select', selection: [], menu: null, inspect: null, campusPanel: false, preset: flat ? 'top' : 'perspective', presetNonce: Date.now()})
}
const exportFailed = (e: unknown) => useDesign.getState().notify(String(e))

/** Saves the design 2.5 s after the last change (design only; exam rooms are synced on explicit Save). */
function Autosave({schoolId, loading, saving}: {schoolId: string; loading: boolean; saving: React.RefObject<boolean>}) {
  const revision = useDesign(st => st.revision)
  useEffect(() => {
    if (loading || revision === 0) return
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
  }, [revision, loading, schoolId, saving])
  // leaving within those 2.5 s must not lose the last change
  const ready = useRef(false)
  useEffect(() => { ready.current = !loading }, [loading])
  useEffect(() => {
    const dirty = () => { const st = useDesign.getState(); return ready.current && st.revision > 0 && st.design.updatedAt > (st.lastSavedAt ?? '') }
    const hide = () => { if (dirty()) writeLocal(schoolId, useDesign.getState().design) }
    window.addEventListener('pagehide', hide)
    return () => { window.removeEventListener('pagehide', hide); if (dirty()) void saveDesign(schoolId, useDesign.getState().design) }
  }, [schoolId])
  return null
}

function ProjectName() {
  const name = useDesign(st => st.design.name), change = useDesign(st => st.change)
  return <input className="sd-project-name" value={name} aria-label="Project name" onChange={e => change(d => { d.name = e.target.value; d.campus.name = e.target.value }, {history: false})}/>
}
function SaveState() {
  const state = useDesign(st => st.saveState), at = useDesign(st => st.lastSavedAt)
  const text = state === 'saving' ? 'Saving…' : state === 'error' ? 'Save failed' : at ? (state === 'local' ? 'Saved on device ' : 'Saved ') + timeLabel(at) : 'Not saved yet'
  return <span className={'sd-save-state is-' + state} title={cloudSaveAvailable() ? 'Autosaves to the school account' : 'Autosaves on this device'}>{text}</span>
}
function SaveButton({onSave}: {onSave: () => Promise<boolean>}) {
  const saving = useDesign(st => st.saveState === 'saving')
  return <button type="button" className="sd-tb-btn is-primary" onClick={() => void onSave()} disabled={saving} title="Save the plan and update the exam rooms (Ctrl+S)">{saving ? <Loader2 size={14} className="sd-spin"/> : <Save size={14}/>}<span>Save</span></button>
}
/**
 * Seats the class of a room when its benches change, wherever that happens: easy setup, bench setup, the plan or a copy.
 * Only rooms whose benches changed are touched, so a student taken off a seat by hand stays off it.
 */
function AutoSeat({students, loading}: {students: StudentInfo[]; loading: boolean}) {
  const objects = useDesign(st => st.design.objects), rooms = useDesign(st => st.design.rooms), dragging = useDesign(st => st.dragging), before = useRef<Map<string, string> | null>(null)
  useEffect(() => {
    if (loading) { before.current = null; return }
    if (dragging) return
    const st = useDesign.getState(), facts = roomFactsOf(st.design), now = new Map<string, string>()
    for (const r of st.design.rooms) if (r.standard) now.set(r.id, (facts.get(r.id)?.benches ?? []).map(b => b.id + ':' + (b.unavailable ? 0 : b.seats ?? 0) + ':' + (b.unavailableSeats ?? []).join('.')).join('|'))
    const was = before.current; before.current = now
    if (!was) return
    const changed = [...now].filter(([id, key]) => was.has(id) && was.get(id) !== key && key).map(([id]) => id)
    if (!changed.length) return
    st.change(d => { for (const id of changed) {
      const r = d.rooms.find(x => x.id === id)!, list = students.filter(s => s.standard === r.standard && s.section === r.section).sort(byRoll)
      if (list.length) fillSeats(d, r, list)
    } }, {history: false})
  }, [objects, rooms, dragging, loading, students])
  return null
}
function UndoRedo() {
  const undo = useDesign(st => st.undo), redo = useDesign(st => st.redo), canUndo = useDesign(st => st.past.length > 0), canRedo = useDesign(st => st.future.length > 0)
  return <div className="sd-tb-group">
    <IconButton icon={<Undo2 size={15}/>} label="Undo" shortcut="Ctrl+Z" onClick={undo} disabled={!canUndo}/>
    <IconButton icon={<Redo2 size={15}/>} label="Redo" shortcut="Ctrl+Shift+Z" onClick={redo} disabled={!canRedo}/>
  </div>
}
function ViewOption({name, label}: {name: 'ghost' | 'cutaway' | 'dimensions' | 'labels'; label: string}) {
  const on = useDesign(st => st[name]), set = useDesign(st => st.set)
  return <label className="sd-check"><input type="checkbox" checked={on} onChange={e => set({[name]: e.target.checked})}/><span>{label}</span></label>
}

/** Loads the cameras only while their tab is open. */
function CctvSide({schoolId, ready}: {schoolId: string; ready: boolean}) {
  const editable = useSafety(st => can(st.access, 'edit_locations'))
  useCameras(schoolId)
  useIncidentFocus(schoolId, ready)
  useEffect(() => () => useCctv.setState({picked: null, placing: null, draft: null, hot: null, adding: false}), [])
  return <CctvPanel schoolId={schoolId} editable={editable}/>
}
/** Cameras seen while walking from another tab. */
function LoadCameras({schoolId}: {schoolId: string}) { useCameras(schoolId, 30); return null }
function Toast() {
  const text = useDesign(st => st.toast)
  useEffect(() => { if (!text) return; const t = window.setTimeout(() => useDesign.getState().set({toast: ''}), 6500); return () => window.clearTimeout(t) }, [text])
  return text ? <div className="sd-toast" role="status">{text}<button type="button" onClick={() => useDesign.getState().set({toast: ''})} aria-label="Dismiss">×</button></div> : null
}

function ClassHint() {
  const {standard, picked} = useClass()
  return <>{picked ? 'Click a seat to move the student there. Esc cancels' : standard ? 'Click a student to move them' : 'Choose a standard and section on the left'}</>
}
/** One-line help for exam seating, depending on what the person is doing. */
function SeatingHint() {
  const benchEdit = useDesign(st => st.benchEdit), st = useSeating()
  if (!st.session) return <>Choose an exam and its date on the left</>
  if (benchEdit) return <>Drag benches to move them, use the handles to resize or turn. Del deletes, R turns 90°</>
  if (isPublished(st)) return <>Published seating. Click a seat to see who sits there</>
  if (st.picked) return <>Click a free seat to move the student, or another student to swap. Esc cancels</>
  return <>Click a student to move them, or a seat to see its bench</>
}

/**
 * Writes the open session's seating and invigilators as a draft. Runs after the room sync, so every room is linked
 * and every bench has its number.
 */
async function saveSeating(schoolId: string): Promise<{ok: boolean; message: string}> {
  const st = useSeating.getState()
  if (!st.data || !st.exam || !st.session || isPublished(st)) return {ok: true, message: ''}
  const d = useDesign.getState().design
  const plan = cleanPlan(d, st.plan)
  const schedules = st.data.schedules.filter(x => x.exam_name === st.exam && sessionKey(x) === st.session)
  if (!plan.length && !st.dirty) return {ok: true, message: ''}
  const rows = seatRows(d, plan, schedules)
  if (typeof rows === 'string') return {ok: false, message: 'Seating not saved: ' + rows}
  // papers that lost all their students send no rows, so their old seats are removed here
  const withRows = new Set(rows.map(r => r.exam_schedule_id)), had = new Set(st.data.seats.map(x => x.exam_schedule_id))
  const emptied = schedules.map(x => x.id).filter(id => !withRows.has(id) && had.has(id))
  if (emptied.length) {
    const {error} = await supabase.from('school_exam_seat_assignments').delete().eq('school_id', schoolId).in('exam_schedule_id', emptied)
    if (error) return {ok: false, message: 'Seating not saved: ' + error.message}
  }
  if (!rows.length) { st.set({dirty: false}); void reloadSeatingData(schoolId, true); return {ok: true, message: 'Seating cleared for this session.'} }
  const {data, error} = await supabase.rpc('save_school_exam_seat_plan', {p_school_id: schoolId, p_seats: rows, p_duties: dutyRows(d, st, [...new Set(plan.map(p => p.roomId))])})
  if (error) return {ok: false, message: 'Seating not saved: ' + error.message}
  await reloadSeatingData(schoolId, true)
  useSeating.getState().set({dirty: false, duties: {}})
  return {ok: true, message: String(data ?? rows.length) + ' seat(s) saved as a draft. Publish when it is final.'}
}
