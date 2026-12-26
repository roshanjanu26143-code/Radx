import {memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react'
import {drawRoom, drawWall, placeAsset} from '../actions'
import {assetOf, isSeatingBench} from '../assets'
import {roomFacts, seatsInRoom, useSameItems} from '../derived'
import {floorAtLevel, floorName, roomCode, snapTo, type Rect} from '../geometry'
import {cutsWall} from '../openings'
import {sameItems} from '../share'
import {smartPlace} from '../snapping'
import {makeObject} from '../defaults'
import {useDesign} from '../store'
import type {Building, DesignObject, Floor, Room, SchoolDesign, Selection} from '../types'
import {focusEntity, pressEntity, requestMenu, setHandleHover} from './drag'
import {selectedBox, startResize, startRotate} from './Handles'
import {bridgePlan, groundFromScreen} from './Interaction'
import {BuildingShell, Dimension, drawOrder, holesFor, ObjectSymbol, PLAN_CSS, roomFill, RoomShell, type SeatMap} from './PlanSymbols'
import {cameraApi} from './Viewport'

/** Seats shown over the plan: who sits where, and what a click on a seat does. */
export interface SeatOverlay {
  views: SeatMap
  /** rooms of this session or class; others are dimmed */
  roomIds: Set<string>
  roomNote: (r: Room) => string
  onSeat?: (benchId: string, seat: number, roomId: string) => void
  onRoom?: (roomId: string) => void
}

interface Cam { x: number; z: number; s: number }
/** Kept between 2D and 3D, so switching views returns to the same place. */
let lastCam: Cam | null = null
const RULER = 22

/** What the pointer went down on when it is not dragged straight away (room floor, building slab). */
let pressedOn: Selection | null = null

const openMenu = (target: Selection) => (e: React.MouseEvent) => {
  e.preventDefault(); e.stopPropagation()
  const x = e.clientX, y = e.clientY
  requestMenu(() => { const st = useDesign.getState(); st.select(target); st.set({menu: {x, y, target}}) })
}
const press = (sel: Selection) => (e: React.PointerEvent) => pressEntity(sel, e)
const pressFloor = (sel: Selection) => (e: React.PointerEvent) => {
  const st = useDesign.getState()
  if (e.button !== 0 || st.tool !== 'select') return
  // a selected room or building moves by its floor; otherwise dragging draws a selection box
  if (st.mode === 'design' && st.selection.some(s => s.id === sel.id)) pressEntity(sel, e)
  else if (!pressedOn) pressedOn = sel
}

function planBounds(d: SchoolDesign, level: number): Rect {
  const rects: Rect[] = level < 0 ? d.buildings : d.buildings.filter(b => floorAtLevel(b, level))
  if (!rects.length) return level < 0 ? {x: 0, z: 0, width: Math.min(80, d.campus.width), depth: Math.min(60, d.campus.depth)} : {x: 0, z: 0, width: 26, depth: 16}
  const x0 = Math.min(...rects.map(r => r.x - r.width / 2)), x1 = Math.max(...rects.map(r => r.x + r.width / 2))
  const z0 = Math.min(...rects.map(r => r.z - r.depth / 2)), z1 = Math.max(...rects.map(r => r.z + r.depth / 2))
  const pad = level < 0 ? 10 : 3
  return {x: (x0 + x1) / 2, z: (z0 + z1) / 2, width: x1 - x0 + pad * 2, depth: z1 - z0 + pad * 2}
}

/** Corners and edges of rooms and buildings, so new walls line up exactly with existing ones. */
function edgeSnap(d: SchoolDesign, level: number, x: number, z: number, reach: number) {
  const rects: Rect[] = [...d.rooms.filter(r => d.buildings.some(b => b.floors.some(f => f.id === r.floorId && f.level === level))), ...d.buildings.filter(b => floorAtLevel(b, level)).map(b => ({x: b.x, z: b.z, width: b.width - b.wallThickness * 2, depth: b.depth - b.wallThickness * 2}))]
  let bx: number | null = null, bz: number | null = null
  for (const r of rects) {
    for (const v of [r.x - r.width / 2, r.x + r.width / 2]) if (Math.abs(v - x) < reach && (bx === null || Math.abs(v - x) < Math.abs(bx - x))) bx = v
    for (const v of [r.z - r.depth / 2, r.z + r.depth / 2]) if (Math.abs(v - z) < reach && (bz === null || Math.abs(v - z) < Math.abs(bz - z))) bz = v
  }
  return {x: bx, z: bz}
}

/** One object on the plan. Redrawn only when the object itself, its number or its seats change. */
const PlanObject = memo(function PlanObject({o, selected, faded, benchNo, detail, openings, views, onSeat}: {o: DesignObject; selected: boolean; faded: boolean; benchNo?: string; detail: number; /** only for walls, which are cut open by them */ openings?: DesignObject[]; views?: SeatMap; onSeat?: (o: DesignObject, seat: number) => void}) {
  return <g data-id={o.id} className={'bp-obj' + (selected ? ' is-selected' : '')} opacity={faded ? 0.35 : 1}
    onPointerDown={press({kind: 'object', id: o.id})} onContextMenu={openMenu({kind: 'object', id: o.id})}>
    <ObjectSymbol o={o} benchNo={benchNo} detail={detail} holes={openings && holesFor(o, openings)} views={views} onSeat={onSeat}/>
  </g>
})

interface ObjectListProps { objects: DesignObject[]; openings?: DesignObject[]; selected: Set<string>; numbers: Map<string, string>; detail: number; overlay?: SeatOverlay; onSeat?: (o: DesignObject, seat: number) => void }
const PlanObjects = ({objects, openings, selected, numbers, detail, overlay, onSeat}: ObjectListProps) => <>{objects.map(o => {
  const inUse = !overlay || (!!o.roomId && overlay.roomIds.has(o.roomId)), bench = isSeatingBench(o.asset)
  return <PlanObject key={o.id} o={o} selected={selected.has(o.id)} faded={bench && !inUse} benchNo={bench ? numbers.get(o.id) : undefined} detail={detail} openings={o.asset === 'wall' ? openings : undefined}
    views={overlay && inUse && bench ? overlay.views : undefined} onSeat={inUse && bench ? onSeat : undefined}/>
})}</>

const PlanRoom = memo(function PlanRoom({r, selected, dim, openings}: {r: Room; selected: boolean; dim: boolean; openings: DesignObject[]}) {
  return <g data-id={r.id} className={'bp-room' + (selected ? ' is-selected' : '') + (dim ? ' is-dim' : '')} onContextMenu={openMenu({kind: 'room', id: r.id})}
    onDoubleClick={() => focusEntity({kind: 'room', id: r.id})}>
    <rect className="bp-floor" style={{'--room': roomFill(r)} as React.CSSProperties} x={r.x - r.width / 2} y={r.z - r.depth / 2} width={r.width} height={r.depth} onPointerDown={pressFloor({kind: 'room', id: r.id})}/>
    <g onPointerDown={press({kind: 'room', id: r.id})}><RoomShell room={r} openings={openings}/></g>
  </g>
})

/** Outline of a building on the open floor. */
const PlanShell = memo(function PlanShell({b, floor, selected, openings}: {b: Building; floor: Floor; selected: boolean; openings: DesignObject[]}) {
  return <>
    <g onPointerDown={pressFloor({kind: 'building', id: b.id})} onContextMenu={openMenu({kind: 'building', id: b.id})}>
      <rect className={'bp-slab' + (selected ? ' is-selected' : '')} x={b.x - b.width / 2} y={b.z - b.depth / 2} width={b.width} height={b.depth}/>
    </g>
    <g data-id={b.id} onPointerDown={press({kind: 'building', id: b.id})} onContextMenu={openMenu({kind: 'building', id: b.id})}><BuildingShell b={b} floor={floor} openings={openings}/></g>
  </>
})

interface FloorProps extends Omit<ObjectListProps, 'openings'> { b: Building; floor: Floor; rooms: Room[] }
/** One building on the open floor. Skipped as a whole while nothing in it changes. */
const PlanFloor = memo(function PlanFloor({b, floor, rooms, objects, selected, numbers, detail, overlay, onSeat}: FloorProps) {
  const openings = useSameItems(useMemo(() => objectsOpening(objects), [objects]))
  const drawn = useMemo(() => objects.filter(o => !o.hidden).sort((p, q) => drawOrder(p) - drawOrder(q)), [objects])
  return <g>
    <PlanShell b={b} floor={floor} selected={selected.has(b.id)} openings={openings}/>
    {rooms.map(r => <PlanRoom key={r.id} r={r} selected={selected.has(r.id)} dim={!!overlay && !overlay.roomIds.has(r.id)} openings={openings}/>)}
    <PlanObjects objects={drawn} openings={openings} selected={selected} numbers={numbers} detail={detail} overlay={overlay} onSeat={onSeat}/>
  </g>
}, (a, b) => a.b === b.b && a.floor === b.floor && sameItems(a.rooms, b.rooms) && sameItems(a.objects, b.objects) && a.numbers === b.numbers && a.detail === b.detail && a.overlay === b.overlay && a.onSeat === b.onSeat
  && (a.selected === b.selected || [a.b, ...a.rooms, ...a.objects].every(x => a.selected.has(x.id) === b.selected.has(x.id))))
const objectsOpening = (objects: DesignObject[]) => objects.filter(o => cutsWall(o.asset))

interface ContentProps { design: SchoolDesign; level: number; selected: string; detail: number; ghost: boolean; overlay?: SeatOverlay; seatClicks: boolean }

/** Everything that does not depend on pan and zoom. */
const PlanContent = memo(function PlanContent({design: d, level, selected, detail, ghost, overlay, seatClicks}: ContentProps) {
  const sel = useMemo(() => new Set(selected.split(',')), [selected])
  const fresh = useMemo(() => {
    const m = new Map<string, string>()
    d.rooms.forEach(r => roomFacts(d, r.id).numbers.forEach((n, id) => m.set(id, String(n))))
    d.objects.forEach(o => { if (o.benchLabel) m.set(o.id, o.benchLabel) })
    return m
  }, [d])
  // the same numbers as before keep the same map, so a moved bench does not redraw the other buildings
  const kept = useRef(fresh)
  if (kept.current !== fresh && (kept.current.size !== fresh.size || [...fresh].some(([id, n]) => kept.current.get(id) !== n))) kept.current = fresh
  const numbers = kept.current
  const click = overlay?.onSeat
  const pickSeat = useCallback((o: DesignObject, seat: number) => { if (o.roomId) click?.(o.id, seat, o.roomId) }, [click])
  const onSeat = seatClicks ? pickSeat : undefined
  const {site, byFloor} = useMemo(() => {
    const site: DesignObject[] = [], byFloor = new Map<string, DesignObject[]>()
    for (const o of d.objects) {
      if (!o.buildingId && !o.hidden) site.push(o)
      if (o.floorId) { const list = byFloor.get(o.floorId); if (list) list.push(o); else byFloor.set(o.floorId, [o]) }
    }
    return {site: site.sort((a, b) => drawOrder(a) - drawOrder(b)), byFloor}
  }, [d.objects])
  const onSite = <PlanObjects objects={site} openings={NO_OBJECTS} selected={sel} numbers={numbers} detail={detail} overlay={overlay} onSeat={onSeat}/>
  if (level < 0) return <g>
    <rect className="bp-campus" x={-d.campus.width / 2} y={-d.campus.depth / 2} width={d.campus.width} height={d.campus.depth}/>
    {onSite}
    {d.buildings.map(b => <g key={b.id} data-id={b.id} className={'bp-block' + (sel.has(b.id) ? ' is-selected' : '')} onPointerDown={press({kind: 'building', id: b.id})} onContextMenu={openMenu({kind: 'building', id: b.id})}>
      <rect x={b.x - b.width / 2} y={b.z - b.depth / 2} width={b.width} height={b.depth}/>
      {d.rooms.filter(r => r.floorId === b.floors[0]?.id).map(r => <rect key={r.id} className="bp-thin" x={r.x - r.width / 2} y={r.z - r.depth / 2} width={r.width} height={r.depth}/>)}
    </g>)}
  </g>
  return <g>
    {level === 0 && <g opacity={0.55}>{onSite}</g>}
    {d.buildings.map(b => {
      const floor = floorAtLevel(b, level)
      if (!floor) return ghost ? <rect key={b.id} className="bp-ghost" x={b.x - b.width / 2} y={b.z - b.depth / 2} width={b.width} height={b.depth}/> : null
      return <PlanFloor key={b.id} b={b} floor={floor} rooms={d.rooms.filter(r => r.floorId === floor.id)} objects={byFloor.get(floor.id) ?? NO_OBJECTS} selected={sel} numbers={numbers} detail={detail} overlay={overlay} onSeat={onSeat}/>
    })}
  </g>
})
const NO_OBJECTS: DesignObject[] = []

/** Step of the ruler labels for a scale, in metres. */
const rulerStep = (s: number) => [0.5, 1, 2, 5, 10, 20, 50, 100].find(v => v * s >= 46) ?? 200

/** `layer` draws on top of the plan in plan metres; it receives the size of one screen pixel. */
export default memo(function Blueprint({overlay, layer}: {overlay?: SeatOverlay; layer?: (px: number) => ReactNode}) {
  const design = useDesign(s => s.design), level = useDesign(s => s.level), selection = useDesign(s => s.selection)
  const tool = useDesign(s => s.tool), placing = useDesign(s => s.placing), grid = useDesign(s => s.grid), mode = useDesign(s => s.mode)
  const benchEdit = useDesign(s => s.benchEdit), labels = useDesign(s => s.labels), dimensions = useDesign(s => s.dimensions), ghost = useDesign(s => s.ghost)
  const dragInfo = useDesign(s => s.dragInfo), focus = useDesign(s => s.focus), presetNonce = useDesign(s => s.presetNonce), wallThickness = useDesign(s => s.wallThickness)
  const wrap = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState({w: 0, h: 0})
  const [cam, setCam] = useState<Cam | null>(lastCam)
  const camRef = useRef(cam), sizeRef = useRef(size)
  camRef.current = cam; sizeRef.current = size; if (cam) lastCam = cam
  const [draft, setDraft] = useState<{x1: number; z1: number; x2: number; z2: number} | null>(null)
  const [hover, setHover] = useState<{x: number; z: number} | null>(null)
  const [marquee, setMarquee] = useState<{x1: number; y1: number; x2: number; y2: number} | null>(null)
  const [measure, setMeasure] = useState<{x1: number; z1: number; x2: number; z2: number} | null>(null)
  const space = useRef(false)
  const [panning, setPanning] = useState(false)

  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return
    const read = () => setSize({w: el.clientWidth, h: el.clientHeight})
    read()
    const ro = new ResizeObserver(read); ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fit = useCallback(() => {
    const {w, h} = sizeRef.current; if (!w || !h) return
    const st = useDesign.getState(), b = planBounds(st.design, st.level)
    setCam({x: b.x, z: b.z, s: Math.min(160, Math.max(1.5, Math.min((w - 40) / b.width, (h - 70) / b.depth)))})
  }, [])
  const firstNonce = useRef(presetNonce)
  useEffect(() => { if (size.w && (!camRef.current || firstNonce.current !== presetNonce)) { firstNonce.current = presetNonce; fit() } }, [presetNonce, size.w, fit])
  const firstFocus = useRef(focus)
  useEffect(() => {
    if (!focus || focus === firstFocus.current || !sizeRef.current.w) return
    setCam({x: focus.x, z: focus.z, s: Math.min(170, Math.min(sizeRef.current.w - 60, sizeRef.current.h - 90) / Math.max(3, focus.size * 1.12))})
  }, [focus])

  const zoomAt = useCallback((f: number, cx?: number, cy?: number) => setCam(c => {
    if (!c) return c
    const {w, h} = sizeRef.current, px = (cx ?? w / 2) - w / 2, py = (cy ?? h / 2) - h / 2
    const s = Math.min(400, Math.max(0.8, c.s * f))
    return {s, x: c.x + px / c.s - px / s, z: c.z + py / c.s - py / s}
  }), [])

  // screen <-> plan, shared with the drag, resize, rotate and drop code used by the 3D view
  useEffect(() => {
    const el = svg.current; if (!el) return
    setHandleHover(false)
    const release = bridgePlan(el, (cx, cy) => {
      const r = el.getBoundingClientRect(), c = camRef.current
      return c ? {x: c.x + (cx - r.left - r.width / 2) / c.s, z: c.z + (cy - r.top - r.height / 2) / c.s} : null
    })
    const zoom = (f: number) => zoomAt(1 / f)
    const before = cameraApi.zoom
    cameraApi.zoom = zoom
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      if (e.shiftKey && !e.ctrlKey) { const c = camRef.current; if (c) setCam({...c, x: c.x + (e.deltaY || e.deltaX) / c.s}); return }
      zoomAt(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0016), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', wheel, {passive: false})
    if (localStorage.getItem('sd-debug')) (window as unknown as Record<string, unknown>).__sd = {store: useDesign, plan: true, project: (x: number, _y: number, z: number) => {
      const r = el.getBoundingClientRect(), c = camRef.current!
      return {x: r.left + r.width / 2 + (x - c.x) * c.s, y: r.top + r.height / 2 + (z - c.z) * c.s}
    }}
    return () => { release(); el.removeEventListener('wheel', wheel); if (cameraApi.zoom === zoom) cameraApi.zoom = before }
  }, [zoomAt])

  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.code === 'Space' && !(e.target as HTMLElement).closest?.('input,textarea,select,button')) { space.current = true; e.preventDefault() } if (e.key === 'Escape') { setDraft(null); setMeasure(null) } }
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') space.current = false }
    window.addEventListener('keydown', down); window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [])
  useEffect(() => { setDraft(null); if (tool !== 'measure') setMeasure(null) }, [tool, level])

  /** Pointer to plan point: edges of other rooms win over the grid. */
  const point = (cx: number, cy: number, free = false) => {
    const p = groundFromScreen(cx, cy); if (!p) return null
    const st = useDesign.getState(), c = camRef.current!
    if (free) return p
    const e = st.smartSnap ? edgeSnap(st.design, st.level, p.x, p.z, 9 / c.s) : {x: null, z: null}
    return {x: e.x ?? snapTo(p.x, st.grid, st.snap), z: e.z ?? snapTo(p.z, st.grid, st.snap)}
  }

  const startPan = (e: React.PointerEvent) => {
    const c0 = camRef.current; if (!c0) return
    const x0 = e.clientX, y0 = e.clientY
    setPanning(true)
    const move = (ev: PointerEvent) => setCam({...camRef.current!, x: c0.x - (ev.clientX - x0) / camRef.current!.s, z: c0.z - (ev.clientY - y0) / camRef.current!.s})
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setPanning(false) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }

  const startMarquee = (e: React.PointerEvent, on: Selection | null) => {
    const r = svg.current!.getBoundingClientRect(), x1 = e.clientX - r.left, y1 = e.clientY - r.top
    const add = e.ctrlKey || e.metaKey || e.shiftKey
    let box: {x1: number; y1: number; x2: number; y2: number} | null = null
    const boxes = mode === 'design' || benchEdit
    const move = (ev: PointerEvent) => {
      const x2 = ev.clientX - r.left, y2 = ev.clientY - r.top
      if (!box && Math.hypot(x2 - x1, y2 - y1) < 5) return
      if (!boxes) return
      box = {x1, y1, x2, y2}; setMarquee(box)
    }
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setMarquee(null)
      const st = useDesign.getState()
      if (!box) {
        if (on?.kind === 'room') overlay?.onRoom?.(on.id)
        if (on) st.select(on, add); else if (!add) st.select(null)
        return
      }
      const a = groundFromScreen(r.left + Math.min(box.x1, box.x2), r.top + Math.min(box.y1, box.y2))!, b = groundFromScreen(r.left + Math.max(box.x1, box.x2), r.top + Math.max(box.y1, box.y2))!
      const d = st.design, floors = new Set(d.buildings.flatMap(x => x.floors.filter(f => f.level === st.level).map(f => f.id)))
      const inside = (q: Rect) => q.x - q.width / 2 >= a.x && q.x + q.width / 2 <= b.x && q.z - q.depth / 2 >= a.z && q.z + q.depth / 2 <= b.z
      const hits: Selection[] = [
        ...(st.mode === 'design' && st.level >= 0 ? d.rooms.filter(x => floors.has(x.floorId) && inside(x)).map(x => ({kind: 'room' as const, id: x.id})) : []),
        ...(st.mode === 'design' && st.level < 0 ? d.buildings.filter(inside).map(x => ({kind: 'building' as const, id: x.id})) : []),
        ...d.objects.filter(o => !o.hidden && !o.locked && o.x >= a.x && o.x <= b.x && o.z >= a.z && o.z <= b.z && (st.level < 0 ? !o.buildingId : floors.has(o.floorId ?? '')) && (st.mode === 'design' || isSeatingBench(o.asset))).map(o => ({kind: 'object' as const, id: o.id})),
      ]
      st.set({selection: add ? [...st.selection, ...hits.filter(h => !st.selection.some(s => s.id === h.id))] : hits})
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const on = pressedOn; pressedOn = null
    const st = useDesign.getState()
    if (e.button === 1 || e.button === 2 || (e.button === 0 && (st.tool === 'pan' || space.current))) { if (e.button === 1) e.preventDefault(); startPan(e); return }
    if (e.button !== 0) return
    if (st.tool === 'select') { startMarquee(e, on); return }
    if (st.tool === 'place' && st.placing) {
      const p = point(e.clientX, e.clientY); if (!p) return
      let res: Selection | string = ''
      st.change(d => { res = placeAsset(d, st.placing!, p.x, p.z, st.level) })
      if (typeof res === 'string') st.notify(res); else st.select(res)
      if (!e.shiftKey) st.set({tool: 'select', placing: null})
      return
    }
    const p = point(e.clientX, e.clientY, st.tool === 'measure' && e.altKey); if (!p) return
    const t = st.tool, x1 = p.x, z1 = p.z
    let last = p
    const end = (ev: PointerEvent) => {
      let q = point(ev.clientX, ev.clientY) ?? last
      if (t !== 'room') {
        // walls and measurements stay straight unless clearly drawn at an angle
        const dx = Math.abs(q.x - x1), dz = Math.abs(q.z - z1)
        if (ev.shiftKey || Math.min(dx, dz) < Math.max(dx, dz) * 0.14) q = dx > dz ? {x: q.x, z: z1} : {x: x1, z: q.z}
      }
      return q
    }
    const move = (ev: PointerEvent) => { last = end(ev); const line = {x1, z1, x2: last.x, z2: last.z}; if (t === 'measure') setMeasure(line); else setDraft(line) }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up)
      if (t === 'measure') return
      setDraft(null)
      const cur = useDesign.getState()
      if (cur.tool !== t || Math.hypot(last.x - x1, last.z - z1) < 0.05) return
      let res: Selection | string = ''
      cur.change(d => { res = t === 'room' ? drawRoom(d, x1, z1, last.x, last.z, cur.level, cur.roomType) : drawWall(d, x1, z1, last.x, last.z, cur.level, cur.wallThickness) })
      if (typeof res === 'string') { cur.notify(res); return }
      cur.select(res)
      if (t === 'room' && !ev.shiftKey) cur.set({tool: 'select'})
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }

  const s = cam?.s ?? 20, px = 1 / s
  const X = (x: number) => size.w / 2 + (x - (cam?.x ?? 0)) * s, Y = (z: number) => size.h / 2 + (z - (cam?.z ?? 0)) * s
  const detail = level < 0 || s < 16 ? 0 : s < 46 ? 1 : 2
  const selectedKey = selection.map(x => x.id).join(',')
  const box = useMemo(() => selectedBox(), [selection, design]) // eslint-disable-line react-hooks/exhaustive-deps
  const editable = tool === 'select' && box && (mode === 'design' || (benchEdit && box.kind === 'object' && isSeatingBench(design.objects.find(o => o.id === box.id)?.asset ?? '')))
  const ghostObject = useMemo(() => {
    if (tool !== 'place' || !placing || !hover) return null
    const a = assetOf(placing)
    if (a.special) return {rect: {x: hover.x, z: hover.z, width: a.w, depth: a.d}}
    const o = makeObject(placing, hover.x, hover.z, {id: 'placing'})
    const r = smartPlace(design, o, hover.x, hover.z, Math.max(0, level), {smart: true, collisions: false})
    return {o: {...o, x: r.x, z: r.z, rotation: r.rotation ?? 0}, hit: r.info.collision}
  }, [tool, placing, hover, design, level])

  // ---- building outlines with a dimension chain of the rooms along two sides ----
  const chains = useMemo(() => {
    if (!dimensions) return []
    const out: {x1: number; z1: number; x2: number; z2: number; row: number; side: 'h' | 'v'}[] = []
    for (const b of design.buildings) {
      const f = level < 0 ? b.floors[0] : floorAtLevel(b, level); if (!f) continue
      const L = b.x - b.width / 2, T = b.z - b.depth / 2
      out.push({x1: L, x2: L + b.width, z1: T, z2: T, row: 2, side: 'h'}, {x1: L, x2: L, z1: T + b.depth, z2: T, row: 2, side: 'v'})
      if (level < 0) continue
      const rooms = design.rooms.filter(r => r.floorId === f.id)
      const spans = (list: [number, number][]) => { const sorted = [...new Map(list.map(x => [x.map(v => v.toFixed(2)).join(), x])).values()].sort((p, q) => p[0] - q[0]); const keep: [number, number][] = []; for (const x of sorted) if (!keep.length || x[0] >= keep[keep.length - 1][1] - 0.05) keep.push(x); return keep }
      const top = rooms.filter(r => r.z - r.depth / 2 < T + b.depth * 0.45), left = rooms.filter(r => r.x - r.width / 2 < L + b.width * 0.45)
      if (rooms.length) {
        spans(top.map(r => [r.x - r.width / 2, r.x + r.width / 2])).forEach(([p, q]) => out.push({x1: p, x2: q, z1: T, z2: T, row: 1, side: 'h'}))
        spans(left.map(r => [r.z - r.depth / 2, r.z + r.depth / 2])).forEach(([p, q]) => out.push({x1: L, x2: L, z1: q, z2: p, row: 1, side: 'v'}))
      }
    }
    return out
  }, [design, level, dimensions])

  const roomLabels = useMemo(() => {
    if (!labels || level < 0) return []
    const floors = new Set(design.buildings.flatMap(b => b.floors.filter(f => f.level === level).map(f => f.id)))
    return design.rooms.filter(r => floors.has(r.floorId)).map(r => {
      const cap = seatsInRoom(design, r)
      return {r, code: roomCode(design, r), busy: roomFacts(design, r.id).furnished,
        lines: [r.name, r.width.toFixed(1) + ' × ' + r.depth.toFixed(1) + ' m · ' + (r.width * r.depth).toFixed(1) + ' m²', overlay ? overlay.roomNote(r) : [cap ? cap + ' seats' : 'no seats yet', [r.standard, r.section].filter(Boolean).join(' ')].filter(Boolean).join(' · ')].filter(Boolean)}
    })
  }, [design, level, labels, overlay])

  const step = rulerStep(s)
  const ticks = (from: number, to: number) => { const out: number[] = []; for (let v = Math.ceil(from / step) * step; v <= to; v += step) out.push(Math.round(v * 100) / 100); return out }
  const left = (cam?.x ?? 0) - size.w / 2 / s, topZ = (cam?.z ?? 0) - size.h / 2 / s
  const minor = grid * s >= 7 ? grid : grid * 2 * s >= 7 ? grid * 2 : 0, major = s >= 9 ? 1 : 10
  const pat = (id: string, m: number, cls: string) => <pattern id={id} width={m * s} height={m * s} patternUnits="userSpaceOnUse" x={X(0)} y={Y(0)}><path d={`M ${m * s} 0 H 0 V ${m * s}`} className={cls}/></pattern>
  const line = draft ?? measure

  return <div className={'sd-blueprint tool-' + tool + (panning ? ' is-panning' : '')} ref={wrap}>
    <svg ref={svg} className="bp" width={size.w} height={size.h} role="application" aria-label={'2D floor plan, ' + (level < 0 ? 'whole campus' : floorName(level))}
      onPointerDown={onDown} onContextMenu={e => e.preventDefault()} onPointerMove={e => { if (tool !== 'select' && tool !== 'pan') setHover(point(e.clientX, e.clientY)) }} onPointerLeave={() => setHover(null)}>
      <style>{PLAN_CSS}</style>
      <defs>{minor > 0 && pat('bp-minor', minor, 'bp-grid-minor')}{pat('bp-major', major, 'bp-grid-major')}</defs>
      <rect className="bp-paper" width={size.w} height={size.h}/>
      {minor > 0 && <rect width={size.w} height={size.h} fill="url(#bp-minor)"/>}
      <rect width={size.w} height={size.h} fill="url(#bp-major)"/>
      {cam && size.w > 0 && <g transform={`translate(${X(0)} ${Y(0)}) scale(${s})`}>
        <PlanContent design={design} level={level} selected={selectedKey} detail={detail} ghost={ghost} overlay={overlay} seatClicks={!!overlay?.onSeat && !benchEdit}/>
        {chains.map((c, i) => { const o = (c.row === 2 ? 40 : 18) * px; return (c.side === 'h' ? c.x2 - c.x1 : c.z1 - c.z2) * s > 34 && <Dimension key={i} px={px} x1={c.side === 'v' ? c.x1 - o : c.x1} x2={c.side === 'v' ? c.x2 - o : c.x2} z1={c.side === 'h' ? c.z1 - o : c.z1} z2={c.side === 'h' ? c.z2 - o : c.z2}/> })}

        {selection.length > 1 && selection.map(x => { const e = x.kind === 'object' ? design.objects.find(o => o.id === x.id) : x.kind === 'room' ? design.rooms.find(o => o.id === x.id) : design.buildings.find(o => o.id === x.id); return e && <g key={x.id} transform={`translate(${e.x} ${e.z}) rotate(${'rotation' in e ? -e.rotation : 0})`} pointerEvents="none"><rect className="bp-select" x={-e.width / 2 - 3 * px} y={-e.depth / 2 - 3 * px} width={e.width + 6 * px} height={e.depth + 6 * px}/></g> })}
        {box && selection.length === 1 && <g transform={`translate(${box.x} ${box.z}) rotate(${-box.rot})`}>
          <rect className="bp-select" pointerEvents="none" x={-box.w / 2 - 3 * px} y={-box.d / 2 - 3 * px} width={box.w + 6 * px} height={box.d + 6 * px}/>
          {(box.kind !== 'object' || box.w > 0.4) && <Dimension px={px} strong x1={-box.w / 2} x2={box.w / 2} z1={box.d / 2 + 22 * px} z2={box.d / 2 + 22 * px}/>}
          {box.d > 0.3 && <Dimension px={px} strong x1={box.w / 2 + 24 * px} x2={box.w / 2 + 24 * px} z1={box.d / 2} z2={-box.d / 2}/>}
          {editable && <>
            {[-1, 0, 1].flatMap(sx => [-1, 0, 1].map(sz => ({sx, sz}))).filter(h => (h.sx || h.sz) && (!h.sx || h.sz || box.d * s > 26) && (h.sx || !h.sz || box.w * s > 26)).map(h => <rect key={h.sx + ',' + h.sz} className="bp-handle" data-handle={h.sx + ',' + h.sz} x={h.sx * (box.w / 2 + 5 * px) - 4.5 * px} y={h.sz * (box.d / 2 + 5 * px) - 4.5 * px} width={9 * px} height={9 * px} rx={2 * px} strokeWidth={1.5 * px}
              style={{cursor: resizeCursor(h.sx, h.sz, box.rot)}} onPointerDown={e => startResize(e, h.sx, h.sz, false)}/>)}
            {box.kind === 'object' && <g className="bp-knob" style={{cursor: 'grab'}} onPointerDown={startRotate}>
              <line x1={0} x2={0} y1={-box.d / 2 - 3 * px} y2={-box.d / 2 - 26 * px} strokeWidth={1.5 * px}/><circle cy={-box.d / 2 - 30 * px} r={6.5 * px} strokeWidth={1.5 * px}/>
            </g>}
          </>}
        </g>}

        {dragInfo && <g pointerEvents="none">
          {dragInfo.guides.map((g, i) => <line key={i} className={g.kind === 'align' ? 'bp-guide is-align' : 'bp-guide'} x1={g.x1} y1={g.z1} x2={g.x2} y2={g.z2} strokeWidth={1.3 * px}/>)}
          {dragInfo.labels.map((l, i) => <Tag key={i} x={l.x} z={l.z} px={px} text={l.text}/>)}
          {dragInfo.collision && dragInfo.labels[0] && <Tag x={dragInfo.labels[dragInfo.labels.length - 1].x} z={dragInfo.labels[dragInfo.labels.length - 1].z - 22 * px} px={px} text={'⚠ ' + dragInfo.collision} bad/>}
        </g>}

        {ghostObject && <g pointerEvents="none" opacity={0.7}>{'o' in ghostObject && ghostObject.o ? <><ObjectSymbol o={ghostObject.o} detail={0}/>{ghostObject.hit && <Tag x={ghostObject.o.x} z={ghostObject.o.z - ghostObject.o.depth} px={px} text={ghostObject.hit} bad/>}</>
          : 'rect' in ghostObject && ghostObject.rect && <rect className="bp-draft" x={ghostObject.rect.x - ghostObject.rect.width / 2} y={ghostObject.rect.z - ghostObject.rect.depth / 2} width={ghostObject.rect.width} height={ghostObject.rect.depth}/>}</g>}
        {draft && tool === 'room' && <g pointerEvents="none">
          <rect className="bp-draft" strokeWidth={2 * px} x={Math.min(draft.x1, draft.x2)} y={Math.min(draft.z1, draft.z2)} width={Math.abs(draft.x2 - draft.x1)} height={Math.abs(draft.z2 - draft.z1)}/>
          <Dimension px={px} strong x1={Math.min(draft.x1, draft.x2)} x2={Math.max(draft.x1, draft.x2)} z1={Math.max(draft.z1, draft.z2) + 16 * px} z2={Math.max(draft.z1, draft.z2) + 16 * px}/>
          <Dimension px={px} strong x1={Math.max(draft.x1, draft.x2) + 18 * px} x2={Math.max(draft.x1, draft.x2) + 18 * px} z1={Math.max(draft.z1, draft.z2)} z2={Math.min(draft.z1, draft.z2)}/>
          <Tag x={(draft.x1 + draft.x2) / 2} z={(draft.z1 + draft.z2) / 2} px={px} text={(Math.abs(draft.x2 - draft.x1) * Math.abs(draft.z2 - draft.z1)).toFixed(1) + ' m²'}/>
        </g>}
        {line && (tool === 'wall' || tool === 'measure') && <g pointerEvents="none">
          {tool === 'wall' && <line className="bp-draft-wall" x1={line.x1} y1={line.z1} x2={line.x2} y2={line.z2} strokeWidth={wallThickness}/>}
          <Dimension px={px} strong x1={line.x1} z1={line.z1} x2={line.x2} z2={line.z2}/>
        </g>}
        {hover && !draft && (tool === 'room' || tool === 'wall' || tool === 'measure') && <circle className="bp-cursor" pointerEvents="none" cx={hover.x} cy={hover.z} r={4 * px} strokeWidth={1.5 * px}/>}
      </g>}

      {cam && roomLabels.map(({r, code, lines, busy}) => <RoomLabel key={r.id} code={code} lines={lines} corner={busy} x={X(r.x)} y={Y(r.z)} w={r.width * s} h={r.depth * s}/>)}
      {cam && labels && level < 0 && design.buildings.map(b => <g key={b.id} pointerEvents="none" textAnchor="middle"><text className="bp-label" x={X(b.x)} y={Y(b.z)} fontSize={13} fontWeight={700}>{b.name}</text><text className="bp-label is-sub" x={X(b.x)} y={Y(b.z) + 15} fontSize={10.5}>{b.floors.length} floor{b.floors.length === 1 ? '' : 's'} · {design.rooms.filter(r => r.buildingId === b.id).length} rooms</text></g>)}

      {cam && layer && size.w > 0 && <g transform={`translate(${X(0)} ${Y(0)}) scale(${s})`}>{layer(px)}</g>}

      {cam && <g className="bp-ruler" pointerEvents="none">
        <rect width={size.w} height={RULER}/><rect width={RULER} height={size.h}/>
        {ticks(left, left + size.w / s).map(v => <g key={'x' + v}><line x1={X(v)} x2={X(v)} y1={RULER - 6} y2={RULER}/><text x={X(v) + 3} y={RULER - 8}>{v}</text></g>)}
        {ticks(topZ, topZ + size.h / s).map(v => <g key={'z' + v}><line y1={Y(v)} y2={Y(v)} x1={RULER - 6} x2={RULER}/><text transform={`translate(${RULER - 8} ${Y(v) - 3}) rotate(-90)`}>{v}</text></g>)}
        <rect className="bp-ruler-corner" width={RULER} height={RULER}/><text x={RULER / 2} y={RULER / 2 + 3} textAnchor="middle">m</text>
      </g>}
      {marquee && <rect className="bp-marquee" x={Math.min(marquee.x1, marquee.x2)} y={Math.min(marquee.y1, marquee.y2)} width={Math.abs(marquee.x2 - marquee.x1)} height={Math.abs(marquee.y2 - marquee.y1)}/>}
    </svg>
    <ScaleBar s={s}/>
  </div>
})

const resizeCursor = (sx: number, sz: number, rot: number) => {
  if (!sx && !sz) return 'pointer'
  const deg = ((Math.atan2(sz, sx) * 180 / Math.PI - rot) % 180 + 180) % 180
  return deg < 22.5 || deg >= 157.5 ? 'ew-resize' : deg < 67.5 ? 'nwse-resize' : deg < 112.5 ? 'ns-resize' : 'nesw-resize'
}

function Tag({x, z, px, text, bad}: {x: number; z: number; px: number; text: string; bad?: boolean}) {
  const w = text.length * 6.1 + 12
  return <g transform={`translate(${x} ${z}) scale(${px})`} className={'bp-tag' + (bad ? ' is-bad' : '')} pointerEvents="none"><rect x={-w / 2} y={-9} width={w} height={18} rx={5}/><text textAnchor="middle" y={4} fontSize={10.5} fontWeight={700}>{text}</text></g>
}

/** Room title. Sits in the middle of an empty room and in the top-left corner of a furnished one. */
function RoomLabel({code, lines, corner, x, y, w, h}: {code: string; lines: string[]; corner: boolean; x: number; y: number; w: number; h: number}) {
  if (w < 46 || h < 24) return null
  const fits = (t: string, fs: number) => t.length * fs * 0.56 < w - 14
  // over furniture in a small view only the ID and the seat count stay, so benches are not covered
  const shown = corner && h < 320 ? lines.slice(-1) : lines
  const rows = [{t: code, fs: 11.5, b: true}, ...shown.map(t => ({t, fs: 10, b: false}))].filter((r, i) => (i === 0 || fits(r.t, r.fs)) && 16 + i * 12.5 < h * (corner ? 0.45 : 0.9))
  const width = Math.min(w - 8, Math.max(...rows.map(r => r.t.length * r.fs * 0.57)) + 10), height = rows.length * 12.5 + 5
  const ox = corner ? x - w / 2 + 5 : x - width / 2, oy = corner ? y - h / 2 + 5 : y - height / 2
  return <g className="bp-room-label" pointerEvents="none" transform={`translate(${ox} ${oy})`}>
    <rect width={width} height={height} rx={4}/>
    {rows.map((r, i) => <text key={i} x={corner ? 5 : width / 2} textAnchor={corner ? 'start' : 'middle'} y={12 + i * 12.5} fontSize={r.fs} fontWeight={r.b ? 700 : 500} className={r.b ? '' : 'is-sub'}>{r.t}</text>)}
  </g>
}

function ScaleBar({s}: {s: number}) {
  const m = [0.5, 1, 2, 5, 10, 20, 50].find(v => v * s >= 60) ?? 100
  return <div className="bp-scale" aria-hidden><span style={{width: m * s}}/>{m} m</div>
}
