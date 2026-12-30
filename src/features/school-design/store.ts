import {create} from 'zustand'
import {newDesign} from './defaults'
import {registerModels} from './assets'
import {copyPlain, shareUnchanged} from './share'
import type {WalkStart} from './walk'
import type {BuildingShape, DesignObject, GizmoMode, RoomType, SchoolDesign, Selection, Tool, ViewPreset} from './types'

const HISTORY_LIMIT = 80

export type SaveState = 'idle' | 'saving' | 'saved' | 'local' | 'error'
/** Dialogs of the campus designer. */
export type StudioDialog = {kind: 'building'; shape?: BuildingShape; near?: {x: number; z: number}} | {kind: 'room'; type?: RoomType; buildingId?: string; level?: number; near?: {x: number; z: number}} | {kind: 'benches'; roomId: string; fresh?: boolean}

/** setup = guided building, rooms and benches, design = floor plan editor, rooms = dashboard, class = classroom allotment, seating = exam seating, cctv = security cameras */
export type AppMode = 'setup' | 'design' | 'rooms' | 'class' | 'seating' | 'cctv'

/** Live feedback while dragging: guide lines, measurement labels and collisions (world metres). */
export interface DragInfo {
  y: number
  guides: {x1: number; z1: number; x2: number; z2: number; kind?: 'align' | 'distance'}[]
  labels: {x: number; z: number; text: string}[]
  collision?: string
}

export interface ConfirmState { title: string; message: string; confirmLabel: string; onConfirm: () => void }

export interface ContextMenuState { x: number; y: number; target: Selection }

/** Looking out from a fixed point, such as a planned camera. Angles in radians, `fov` is the full viewing angle in degrees. */
export interface ViewFrom { id: string; title: string; place: string; x: number; y: number; z: number; yaw: number; pitch: number; fov: number; range: number }

interface DesignState {
  design: SchoolDesign
  past: SchoolDesign[]
  future: SchoolDesign[]
  /** bumps on every change; autosave watches it */
  revision: number
  selection: Selection[]
  /** -1 = whole campus (all floors with roofs), otherwise floor level */
  level: number
  tool: Tool
  placing: string | null
  view: '3d' | '2d'
  preset: ViewPreset
  presetNonce: number
  gizmo: GizmoMode
  snap: boolean
  grid: number
  ghost: boolean
  cutaway: boolean
  labels: boolean
  mode: AppMode
  /** exam seating page: benches can be added, moved and deleted */
  benchEdit: boolean
  clipboard: DesignObject[]
  toast: string
  menu: ContextMenuState | null
  saveState: SaveState
  lastSavedAt: string | null
  focus: {x: number; z: number; y: number; size: number; nonce: number} | null
  dragging: boolean
  dragInfo: DragInfo | null
  /** snap doors/windows to walls, align with neighbours, keep furniture inside rooms */
  smartSnap: boolean
  /** block moves that make furniture overlap */
  collisions: boolean
  /** rotation snapping step in degrees (0 = free) */
  rotSnap: number
  confirm: ConfirmState | null
  dialog: StudioDialog | null
  /** the toolbox on the left is open */
  toolbox: boolean
  /** show the campus settings on the right although nothing is selected */
  campusPanel: boolean
  /** clean look at the finished campus, without tools; keeps what to go back to */
  preview: {view: '2d' | '3d'; level: number} | null
  /** the whole school is drawn for a moment so it can be exported as a 3D file */
  exporting: boolean
  /** the assistant's panel is open */
  assistant: boolean
  /** values for objects placed by hand (a chosen bench, for example) and how many are left */
  placeWith: {patch: Partial<DesignObject>; left: number; total: number} | null
  /** thickness of walls drawn with the wall tool (metres) */
  wallThickness: number
  /** kind of room the room tool draws */
  roomType: RoomType
  /** dimension text and lines on the 2D plan */
  dimensions: boolean
  /** room being inspected in first person (3D) */
  inspect: string | null
  /** walking through the whole school in first person (3D); `back` is the view to return to */
  walk: (WalkStart & {back: '2d' | '3d'}) | null
  /** seeing the 3D school from a fixed point; `back` as above */
  viewFrom: (ViewFrom & {back: '2d' | '3d'}) | null

  load: (design: SchoolDesign) => void
  /** apply a change and record it for undo. Unchanged parts of the design keep their identity */
  change: (fn: (d: SchoolDesign) => SchoolDesign | void, opts?: {history?: boolean}) => void
  /** record the current design for undo before a live edit (gizmo drag) */
  checkpoint: () => void
  undo: () => void
  redo: () => void
  set: (patch: Partial<DesignState>) => void
  select: (s: Selection | null, additive?: boolean) => void
  notify: (message: string) => void
  focusOn: (x: number, z: number, y: number, size: number) => void
  askConfirm: (message: string, onConfirm: () => void, opts?: {title?: string; confirmLabel?: string}) => void
}

/**
 * The assistant's list of steps is a record of what happened, so undo and redo do not turn it back: otherwise a step the
 * person took back would count as open and be done again.
 */
function keepRun(to: SchoolDesign, now: SchoolDesign): SchoolDesign {
  const was = to.assistant?.steps, a = now.assistant
  if (!a) return to.assistant ? {...to, assistant: undefined} : to
  const same = was?.length === a.steps.length && was.every((s, i) => s.title === a.steps[i].title)
  return {...to, assistant: {...a, steps: same ? a.steps.map((s, i) => s.status === 'done' && was[i].status !== 'done' ? {...s, status: 'skipped' as const, note: UNDONE} : s.note === UNDONE && was[i].status === 'done' ? was[i] : s) : a.steps}}
}
const UNDONE = 'taken back with Undo'

export const useDesign = create<DesignState>((set, get) => ({
  design: newDesign(),
  past: [],
  future: [],
  revision: 0,
  selection: [],
  level: -1,
  tool: 'select',
  placing: null,
  view: '3d',
  preset: 'perspective',
  presetNonce: 0,
  gizmo: 'select',
  snap: true,
  grid: 0.5,
  ghost: true,
  cutaway: true,
  labels: true,
  mode: 'design',
  benchEdit: false,
  clipboard: [],
  toast: '',
  menu: null,
  saveState: 'idle',
  lastSavedAt: null,
  focus: null,
  dragging: false,
  dragInfo: null,
  smartSnap: true,
  collisions: true,
  rotSnap: 15,
  confirm: null,
  dialog: null,
  toolbox: true,
  campusPanel: false,
  preview: null,
  exporting: false,
  assistant: false,
  placeWith: null,
  wallThickness: 0.2,
  roomType: 'classroom',
  dimensions: true,
  inspect: null,
  walk: null,
  viewFrom: null,

  load: design => set({design, walk: null, viewFrom: null, dialog: null, preview: null, exporting: false, placeWith: null, campusPanel: false, past: [], future: [], selection: [], revision: 0}),
  change: (fn, opts) => {
    const {design, past, revision} = get()
    const draft = copyPlain(design)
    const result = shareUnchanged(design, fn(draft) ?? draft)
    if (result === design) return   // nothing changed: no undo step, no save
    result.updatedAt = new Date().toISOString()
    const record = opts?.history !== false
    set({
      design: result,
      past: record ? [...past, design].slice(-HISTORY_LIMIT) : past,
      future: record ? [] : get().future,
      revision: revision + 1,
    })
  },
  checkpoint: () => {
    const {design, past} = get()
    set({past: [...past, design].slice(-HISTORY_LIMIT), future: []})   // designs are never changed in place, so no copy is needed
  },
  undo: () => {
    const {past, design, future, revision} = get()
    if (!past.length) return
    set({design: keepRun(past[past.length - 1], design), past: past.slice(0, -1), future: [design, ...future], revision: revision + 1, selection: []})
  },
  redo: () => {
    const {past, design, future, revision} = get()
    if (!future.length) return
    set({design: keepRun(future[0], design), future: future.slice(1), past: [...past, design], revision: revision + 1, selection: []})
  },
  set: patch => {
    // chosen benches are only placed while the place tool stays in use
    if (get().placeWith && !('placeWith' in patch) && (patch.tool && patch.tool !== 'place' || 'placing' in patch && patch.placing !== get().placing)) patch = {...patch, placeWith: null}
    // values that stay the same are left out, so pressing V twice does not redraw the workspace
    const now = get(), news = Object.entries(patch).filter(([k, v]) => { const old = now[k as keyof DesignState]; return !Object.is(old, v) && !(Array.isArray(old) && Array.isArray(v) && !old.length && !v.length) })
    if (news.length) set(Object.fromEntries(news) as Partial<DesignState>)
  },
  select: (s, additive) => {
    if (!s) { get().set({selection: []}); return }
    const {selection, design} = get()
    // clicking a grouped object selects its whole group
    let targets: Selection[] = [s]
    if (s.kind === 'object') {
      const o = design.objects.find(x => x.id === s.id)
      if (o?.groupId) targets = design.objects.filter(x => x.groupId === o.groupId).map(x => ({kind: 'object' as const, id: x.id}))
    }
    if (!additive) { set({selection: targets}); return }
    const has = selection.some(x => x.kind === s.kind && x.id === s.id)
    set({selection: has ? selection.filter(x => !targets.some(t => t.id === x.id)) : [...selection, ...targets.filter(t => !selection.some(x => x.id === t.id))]})
  },
  notify: message => set({toast: message}),
  focusOn: (x, z, y, size) => set({focus: {x, z, y, size, nonce: Date.now()}}),
  askConfirm: (message, onConfirm, opts) => set({confirm: {message, onConfirm, title: opts?.title ?? 'Please confirm', confirmLabel: opts?.confirmLabel ?? 'Delete'}}),
}))

/** Rooms, stairs and furniture of all floors are drawn: while inside, and while exporting. */
export const showsAll = (s: DesignState) => !!s.walk || !!s.viewFrom || s.exporting
/** The person sees the finished school from inside: no cut walls, all floors and roofs, no editing. */
export const isInside = (s: DesignState) => !!s.walk || !!s.viewFrom

// models the school added belong to the design, so every loaded, restored or changed design makes them known
useDesign.subscribe((s, before) => { if (s.design.models !== before.design.models) registerModels(s.design.models) })
