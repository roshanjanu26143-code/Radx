import {assetOf, isSeatingBench} from './assets'
import {isTeachingBoard, roomFront} from './examSync'
import {makeObject} from './defaults'
import {levelOf, uid, type Rect} from './geometry'
import {roomFree} from './layout'
import {footprintInside, footprintsOverlap, isDoor, resizeRoom, roomDoor, roomWall, sideAxes} from './openings'
import {isWallHung} from './snapping'
import type {DesignObject, Room, SchoolDesign, Side} from './types'

/**
 * Classroom benches: which model, how many, and where they stand.
 * `planBenches` only calculates, so the bench setup can show the result before anything is placed.
 */
export type BenchModel = 'wood' | 'metal' | 'modern' | 'single' | 'custom'
export const BENCH_MODELS: {id: BenchModel; label: string; note: string}[] = [
  {id: 'wood', label: 'Traditional wooden bench', note: 'Solid wood, one long seat'},
  {id: 'metal', label: 'Wooden bench with metal frame', note: 'Wood top and seat, steel legs'},
  {id: 'modern', label: 'Modern student desk', note: 'Shared desk with separate seats'},
  {id: 'single', label: 'Individual student desk', note: 'One student per desk'},
  {id: 'custom', label: 'Custom furniture model', note: 'Your own 3D model (.glb)'},
]
export interface BenchSpec { asset: string; seats: number; width: number; depth: number; height: number; label: string }
export function benchSpec(model: BenchModel, seats: number, customId?: string): BenchSpec {
  const n = model === 'single' ? 1 : Math.min(6, Math.max(1, Math.round(seats)))
  const asset = model === 'wood' ? 'bench_wood' : model === 'single' ? 'desk_single' : model === 'modern' ? (n <= 2 ? 'bench_modern' : n === 3 ? 'bench_modern3' : 'bench_modern4') : model === 'custom' ? 'mbench:' + (customId ?? '') : n >= 3 ? 'bench3' : 'bench2'
  const a = assetOf(asset), width = model === 'single' || model === 'custom' ? a.w : model === 'modern' ? n * 0.6 : Math.round((n * 0.55 + 0.1) * 100) / 100
  return {asset, seats: model === 'custom' ? a.seats ?? n : n, width, depth: a.d, height: a.h, label: a.label}
}
/** The model a bench object was made from. */
export const modelOf = (asset: string): BenchModel => asset === 'bench_wood' ? 'wood' : asset.startsWith('bench_modern') ? 'modern' : asset.startsWith('mbench:') ? 'custom' : asset === 'desk_single' || asset === 'exam_chair_desk' ? 'single' : 'metal'
/** Changes a bench to another number of seats; the model stays. */
export function setBenchSeats(o: DesignObject, seats: number) {
  const s = benchSpec(modelOf(o.asset), seats, o.asset.slice(7))
  o.seats = seats; if (o.asset.startsWith('mbench:')) return
  o.asset = s.asset; o.width = s.width
  o.unavailableSeats = o.unavailableSeats?.filter(n => n <= seats); o.reservedSeats = o.reservedSeats?.filter(n => n <= seats)
}

export type Arrangement = 'rows' | 'u' | 'custom'
export interface BenchOptions { model: BenchModel; customId?: string; seats: number; count: number; arrangement: Arrangement; /** only for `custom` */ columns?: number; aisle?: number; rowGap?: number; /** take away the benches that are there now */ replace: boolean }
export interface Spacing { aisle: number; rowGap: number; side: number; front: number; back: number }
export interface Place { x: number; z: number; rotation: number }
export interface Suggestion { label: string; patch: Partial<BenchOptions>; room?: Rect }
export interface BenchPlan {
  spec: BenchSpec; places: Place[]; /** how many of the wanted benches fit */ fits: boolean; capacity: number; /** most benches of this kind the room holds */ max: number
  spacing: Spacing; area: number; roomArea: number; teacher: Place | null; front: Side; suggestions: Suggestion[]
}

const LEVELS: Spacing[] = [{aisle: 0.75, rowGap: 0.5, side: 0.7, front: 2.2, back: 0.8}, {aisle: 0.6, rowGap: 0.45, side: 0.6, front: 2.1, back: 0.6}, {aisle: 0.55, rowGap: 0.35, side: 0.45, front: 1.9, back: 0.4}]
const TURN: Record<Side, number> = {north: 0, south: 180, west: 90, east: 270}

/** Room seen from the board: u runs from left to right along it, v away from it. */
function frame(r: Rect, front: Side) {
  const across = front === 'north' || front === 'south' ? r.width : r.depth, deep = front === 'north' || front === 'south' ? r.depth : r.width
  const l = r.x - r.width / 2, t = r.z - r.depth / 2, R = r.x + r.width / 2, B = r.z + r.depth / 2
  const at = (u: number, v: number) => front === 'north' ? {x: l + u, z: t + v} : front === 'south' ? {x: R - u, z: B - v} : front === 'west' ? {x: l + v, z: B - u} : {x: R - v, z: t + u}
  return {across, deep, at, turn: TURN[front]}
}
const thing = (p: Place, width: number, depth: number): DesignObject => ({id: '', asset: 'bench2', name: '', y: 0, height: 1, width, depth, ...p})

/** Things on the floor that benches must not touch, with one metre of free floor inside every door. */
export function obstacles(d: SchoolDesign, room: Room, benchesToo: boolean): DesignObject[] {
  const out = d.objects.filter(o => o.roomId === room.id && !o.hidden && o.y < 1.8 && o.height > 0.1 && !assetOf(o.asset).surface && assetOf(o.asset).category !== 'Doors & Windows' && !isWallHung(o.asset) && o.asset !== 'wall_clock' && o.asset !== 'chart_poster' && (benchesToo || !isSeatingBench(o.asset)))
  const doors = d.objects.filter(o => o.floorId === room.floorId && isDoor(o.asset) && !o.hidden && Math.abs(o.x - room.x) <= room.width / 2 + 0.4 && Math.abs(o.z - room.z) <= room.depth / 2 + 0.4)
  for (const o of doors) out.push(thing({x: o.x, z: o.z, rotation: o.rotation}, o.width + 0.1, 2.1))
  if (room.doorSide !== 'none') { const a = sideAxes(room, room.doorSide), u = room.doorOffset * a.length; out.push(thing({x: a.start.x + a.dx * u, z: a.start.z + a.dz * u, rotation: a.dx ? 0 : 90}, 1.1, 2.1)) }
  return out
}

interface Slots { places: Place[]; spacing: Spacing }
function slotsFor(room: Rect, wall: number, front: Side, s: BenchSpec, sp: Spacing, arrangement: Arrangement, taken: DesignObject[], cols?: number): Slots & {maxCols: number} {
  const f = frame(room, front), places: Place[] = [], left = wall + sp.side, right = f.across - wall - sp.side, first = sp.front, last = f.deep - wall - sp.back
  const ok = (p: Place) => { const o = thing(p, s.width, s.depth); return footprintInside(o, {...room, width: room.width - wall * 2, depth: room.depth - wall * 2}, 0.01) && !taken.some(k => footprintsOverlap(o, k, 0.01)) }
  const put = (u: number, v: number, turn: number) => { const p = {...f.at(u, v), rotation: (f.turn + turn) % 360}; if (ok(p)) places.push(p) }
  const maxCols = Math.max(0, Math.floor((right - left + sp.aisle + 1e-6) / (s.width + sp.aisle)))
  if (arrangement === 'u') {
    // rings along the left, back and right walls; everybody looks to the middle
    for (let ring = 0; ring < 3; ring++) {
      const off = ring * (s.depth + 0.9), l = left + off + s.depth / 2, r = right - off - s.depth / 2, back = last - off - s.depth / 2, gap = 0.15
      if (r - l < s.depth + 1.2 && ring > 0 || back - s.depth / 2 < first) break
      const wide = Math.floor((r - l - s.depth - 0.5 + gap) / (s.width + gap)), long = Math.floor((back - s.depth / 2 - 0.35 - first + gap) / (s.width + gap))
      for (let i = 0; i < wide; i++) put((l + r) / 2 + (i - (wide - 1) / 2) * (s.width + gap), back, 0)
      for (let i = 0; i < long; i++) { const v = back - s.depth / 2 - 0.35 - s.width / 2 - i * (s.width + gap); if (r - l > s.depth + 1) { put(l, v, 270); put(r, v, 90) } }
    }
    return {places, spacing: sp, maxCols}
  }
  const c = Math.min(cols ?? maxCols, maxCols), total = c * s.width + (c - 1) * sp.aisle, rows = Math.max(0, Math.floor((last - first + sp.rowGap + 1e-6) / (s.depth + sp.rowGap)))
  for (let i = 0; i < rows; i++) for (let k = 0; k < c; k++) put(f.across / 2 - total / 2 + s.width / 2 + k * (s.width + sp.aisle), first + s.depth / 2 + i * (s.depth + sp.rowGap), 0)
  return {places, spacing: sp, maxCols}
}

/** Fewest columns that still use the room well: rows and columns in the proportion of the free floor. */
function bestRows(room: Rect, wall: number, front: Side, s: BenchSpec, sp: Spacing, taken: DesignObject[], count: number): Slots | null {
  const {maxCols} = slotsFor(room, wall, front, s, sp, 'rows', taken), f = frame(room, front), shape = (f.across - 1) / Math.max(1, f.deep - sp.front - 0.5)
  let best: (Slots & {off: number}) | null = null
  for (let c = 1; c <= maxCols; c++) {
    const r = slotsFor(room, wall, front, s, sp, 'rows', taken, c); if (r.places.length < count) continue
    const off = Math.abs(Math.log((c * (s.width + sp.aisle)) / (Math.ceil(count / c) * (s.depth + sp.rowGap)) / shape))
    if (!best || off < best.off) best = {...r, off}
  }
  return best
}

export function planBenches(d: SchoolDesign, room: Room, o: BenchOptions, area: Rect = room, suggest = true): BenchPlan {
  const spec = benchSpec(o.model, o.seats, o.customId), wall = roomWall(room), front = roomFront(d, room), count = Math.max(1, Math.round(o.count))
  const taken = obstacles(d, room, !o.replace), custom = o.arrangement === 'custom' ? {...LEVELS[1], ...(o.aisle ? {aisle: o.aisle} : {}), ...(o.rowGap ? {rowGap: o.rowGap} : {})} : null
  let found: Slots | null = null, most: Slots = {places: [], spacing: LEVELS[2]}
  for (const sp of custom ? [custom] : LEVELS) {
    const all = slotsFor(area, wall, front, spec, sp, o.arrangement, taken, o.arrangement === 'custom' ? o.columns || undefined : undefined)
    if (all.places.length >= most.places.length) most = all
    if (all.places.length >= count) { found = o.arrangement === 'rows' ? bestRows(area, wall, front, spec, sp, taken, count) ?? all : all; break }
  }
  const use = found ?? most, places = use.places.slice(0, count), f = frame(area, front), sp = use.spacing
  // the table stands on the side of the board that is further from the door
  const door = roomDoor(d, room), doorAt = door ? sideAxes(room, door.side) : null, dp = doorAt && door ? {x: doorAt.start.x + doorAt.dx * door.offset * doorAt.length, z: doorAt.start.z + doorAt.dz * door.offset * doorAt.length} : null
  const spots = [-1, 1].map(k => ({...f.at(f.across / 2 + k * Math.min(2.4, f.across * 0.27), 1.05), rotation: (f.turn + 180) % 360}))
  const has = d.objects.find(x => x.roomId === room.id && x.asset === 'teacher_table')
  const teacher = has ? {x: has.x, z: has.z, rotation: has.rotation} : spots.sort((a, b) => dp ? Math.hypot(b.x - dp.x, b.z - dp.z) - Math.hypot(a.x - dp.x, a.z - dp.z) : 0).find(p => { const t = thing(p, 1.4, 0.75); return ![...taken, ...places.map(q => thing(q, spec.width, spec.depth))].some(k => footprintsOverlap(t, k)) }) ?? null
  const plan: BenchPlan = {
    spec, places, fits: !!found, capacity: places.length * spec.seats, max: most.places.length, spacing: sp, front, teacher, suggestions: [], roomArea: area.width * area.depth,
    area: Math.round(count * (spec.width + sp.aisle) * (spec.depth + sp.rowGap) * 10) / 10,
  }
  if (!found && suggest) plan.suggestions = suggestions(d, room, o, plan)
  return plan
}

function suggestions(d: SchoolDesign, room: Room, o: BenchOptions, plan: BenchPlan): Suggestion[] {
  const out: Suggestion[] = [], students = Math.round(o.count) * plan.spec.seats, tryOut = (patch: Partial<BenchOptions>, area?: Rect) => planBenches(d, room, {...o, ...patch}, area, false).fits
  if (o.arrangement !== 'rows' && tryOut({arrangement: 'rows'})) out.push({label: 'Use straight rows, all ' + o.count + ' benches fit', patch: {arrangement: 'rows'}})
  if (o.model !== 'single' && o.model !== 'custom') for (let s = o.seats + 1; s <= 4; s++) {
    const count = Math.ceil(students / s)
    if (tryOut({seats: s, count, arrangement: 'rows'})) { out.push({label: count + ' benches with ' + s + ' students each seat the same ' + students, patch: {seats: s, count, arrangement: 'rows'}}); break }
  }
  const bigger = roomFor(d, room, {...o, arrangement: o.arrangement === 'u' ? 'u' : 'rows'})
  if (bigger) out.push({label: 'Make the room ' + bigger.width.toFixed(1) + ' × ' + bigger.depth.toFixed(1) + ' m', patch: {arrangement: o.arrangement === 'u' ? 'u' : 'rows'}, room: bigger})
  if (plan.max > 0) out.push({label: 'Use ' + plan.max + ' benches for ' + plan.max * plan.spec.seats + ' students', patch: {count: plan.max}})
  return out
}
/** Smallest larger room, on free floor, that holds the benches. */
export function roomFor(d: SchoolDesign, room: Room, o: BenchOptions): Rect | null {
  const b = d.buildings.find(x => x.id === room.buildingId); if (!b) return null
  const level = levelOf(d, room), l = room.x - room.width / 2, t = room.z - room.depth / 2, tries: Rect[] = []
  for (let dw = 0; dw <= 8; dw += 0.5) for (let dd = 0; dd <= 8; dd += 0.5) if (dw + dd > 0) for (const sx of dw ? [0, 1] : [0]) for (const sz of dd ? [0, 1] : [0]) {
    const width = room.width + dw, depth = room.depth + dd
    tries.push({width, depth, x: l - sx * dw + width / 2, z: t - sz * dd + depth / 2})
  }
  tries.sort((a, c) => a.width * a.depth - c.width * c.depth)
  const done = new Map<string, boolean>(), own = d.objects.filter(x => x.roomId === room.id || x.floorId === room.floorId && isDoor(x.asset))
  for (const r of tries) {
    const key = r.width + 'x' + r.depth
    if (done.get(key) === false) continue
    // buildings that follow their rooms grow with them
    if (!(b.fitRooms ? !d.rooms.some(x => x.floorId === room.floorId && x.id !== room.id && Math.abs(x.x - r.x) < (x.width + r.width) / 2 - 0.03 && Math.abs(x.z - r.z) < (x.depth + r.depth) / 2 - 0.03) : roomFree(d, b, level, r, room.id))) continue
    // tried on a copy, so doors and furniture stand where they will be after the change
    const copy: SchoolDesign = {...d, buildings: [], rooms: [{...room}], objects: own.map(x => ({...x}))}
    resizeRoom(copy, copy.rooms[0], r)
    const fits = planBenches(copy, copy.rooms[0], o, r, false).fits
    done.set(key, fits)
    if (fits) return r
  }
  return null
}

/** Puts the planned benches in the room, with a board and a teacher's table when they are missing. Returns the new bench ids. */
export function applyBenches(d: SchoolDesign, room: Room, plan: BenchPlan, replace: boolean): string[] {
  const base = {buildingId: room.buildingId, floorId: room.floorId, roomId: room.id}
  if (replace) d.objects = d.objects.filter(o => !(o.roomId === room.id && isSeatingBench(o.asset)))
  const from = d.objects.filter(o => o.roomId === room.id && isSeatingBench(o.asset)).length
  const f = frame(room, plan.front)
  if (!d.objects.some(o => o.roomId === room.id && isTeachingBoard(o.asset))) d.objects.push(makeObject('blackboard', f.at(f.across / 2, roomWall(room) + 0.05).x, f.at(f.across / 2, roomWall(room) + 0.05).z, {...base, rotation: f.turn, width: Math.min(3.6, f.across * 0.5)}))
  if (plan.teacher && !d.objects.some(o => o.roomId === room.id && o.asset === 'teacher_table')) {
    const t = plan.teacher, back = f.at(0, 0), front = f.at(0, 1), dx = back.x - front.x, dz = back.z - front.z
    d.objects.push(makeObject('teacher_table', t.x, t.z, {...base, rotation: t.rotation}), makeObject('teacher_chair', t.x + dx * 0.6, t.z + dz * 0.6, {...base, rotation: f.turn}))
  }
  const ids = plan.places.map((p, i) => {
    const o = makeObject(plan.spec.asset, p.x, p.z, {...base, id: uid('obj'), rotation: p.rotation, width: plan.spec.width, depth: plan.spec.depth, height: plan.spec.height, seats: plan.spec.seats, name: 'Bench ' + (from + i + 1)})
    d.objects.push(o); return o.id
  })
  if (room.templateId) room.customized = true
  return ids
}
