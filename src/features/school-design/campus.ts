import {addFloor} from './actions'
import {assetOf, isSeatingBench} from './assets'
import {makeBuilding, makeObject, makeRoom} from './defaults'
import {isTeachingBoard, roomFront} from './examSync'
import {buildingEdges, entranceOf, insideBuilding, rectInBuilding, shapeBlocks} from './footprint'
import {floorAtLevel, floorName, levelOf, nextRoomNumber, objectFootprint, rectsOverlap, roomTypeLabel, sideVector, uid, type Rect} from './geometry'
import {exteriorSides, findGroundSpot, findRoomSpot, occupied, roomFree} from './layout'
import {fitBuilding, footprintsOverlap, isDoor, isWindow, makeOpeningsEditable, openingsOnFloor, roomSideHoles, roomWall, sideAxes} from './openings'
import type {Building, BuildingShape, DesignObject, FootprintBlock, Room, RoomType, SchoolDesign, Selection, Side, WallFinish, WindowStyle} from './types'

/** Larger edits of a design: whole buildings, rooms, staircases, the compound wall and outside areas. Each one mutates the draft and returns what it made, or a message why it could not. */

// ---------- buildings ----------

export interface BuildingInput { name?: string; shape?: BuildingShape; blocks?: FootprintBlock[]; width: number; depth: number; wing?: number; floors?: number; floorHeight?: number; wallThickness?: number; x?: number; z?: number }
export const DEFAULT_WING = 13

export function createBuilding(d: SchoolDesign, o: BuildingInput): Selection | string {
  const width = Math.round(o.width * 100) / 100, depth = Math.round(o.depth * 100) / 100
  if (!(width >= 4) || !(depth >= 4)) return 'A building must be at least 4 m × 4 m.'
  if (width > d.campus.width || depth > d.campus.depth) return 'A building of ' + width + ' × ' + depth + ' m is larger than the campus (' + d.campus.width + ' × ' + d.campus.depth + ' m). Make the campus larger first.'
  const want = o.x !== undefined && o.z !== undefined ? {x: o.x, z: o.z} : null, clear = want && Math.abs(want.x) + width / 2 <= d.campus.width / 2 && Math.abs(want.z) + depth / 2 <= d.campus.depth / 2 && !d.buildings.some(b => rectsOverlap(b, {...want, width, depth}))
  const spot = clear ? want : findGroundSpot(d, width + 4, depth + 6, want ?? {x: 0, z: -d.campus.depth * 0.12})
  if (!spot) return 'There is no free space of ' + width + ' × ' + depth + ' m on the campus. Make the campus larger or move something first.'
  const b = makeBuilding(d, spot.x, spot.z, width, depth, Math.min(12, Math.max(1, Math.round(o.floors ?? 1))))
  if (o.name?.trim()) b.name = o.name.trim().slice(0, 60)
  if (o.floorHeight) b.floors.forEach(f => { f.height = Math.min(8, Math.max(2.4, o.floorHeight!)) })
  if (o.wallThickness) b.wallThickness = Math.min(1, Math.max(0.1, o.wallThickness))
  if (o.shape && o.shape !== 'rect') { b.shape = o.shape; b.blocks = o.blocks ?? shapeBlocks(o.shape, width, depth, o.wing ?? DEFAULT_WING) }
  d.buildings.push(b)
  return {kind: 'building', id: b.id}
}

/** Changes the outline. Rooms and furniture stay where they are; the design check reports rooms that end up outside. */
export function reshapeBuilding(b: Building, shape: BuildingShape, opts: {wing?: number; blocks?: FootprintBlock[]} = {}) {
  b.shape = shape; delete b.fitRooms
  const blocks = opts.blocks ?? (shape === 'custom' ? b.blocks ?? [{x0: 0, z0: 0, x1: 1, z1: 1}] : shapeBlocks(shape, b.width, b.depth, opts.wing ?? DEFAULT_WING))
  if (blocks) b.blocks = blocks; else delete b.blocks
}
/** Rooms that are not completely on the building's floor area. */
export const roomsOutside = (d: SchoolDesign, b: Building) => d.rooms.filter(r => r.buildingId === b.id && !rectInBuilding(b, r, 0.05))

export function removeFloor(d: SchoolDesign, buildingId: string, level: number): string {
  const b = d.buildings.find(v => v.id === buildingId), f = floorAtLevel(b, level)
  if (!b || !f) return 'Floor not found.'
  if (b.floors.length <= 1) return 'A building needs at least one floor.'
  const rooms = d.rooms.filter(r => r.floorId === f.id), linked = rooms.map(r => r.examRoomId).filter((x): x is string => !!x)
  d.rooms = d.rooms.filter(r => r.floorId !== f.id)
  d.objects = d.objects.filter(o => o.floorId !== f.id)
  b.floors = b.floors.filter(x => x.id !== f.id)
  const gone = f.name
  b.floors.filter(x => x.level > level).forEach(x => {
    const usual = x.name === floorName(x.level)
    x.level--; if (usual) x.name = floorName(x.level)
    // 301 becomes 201, unless that number is taken
    d.rooms.filter(r => r.floorId === x.id && /^\d{3}$/.test(r.number)).forEach(r => { const n = String(Number(r.number) - 100); r.name = r.name.replace(r.number, n); r.number = n })
  })
  if (linked.length) d.ignoredExamRoomIds = [...new Set([...(d.ignoredExamRoomIds ?? []), ...linked])]
  if (d.objects.some(o => o.buildingId === b.id && o.asset === 'stairs')) addStaircase(d, b.id)
  return gone + ' removed.' + (linked.length ? ' ' + linked.length + ' linked exam room record(s) were kept in the database.' : '')
}

// ---------- rooms ----------

export interface RoomInput { buildingId: string; level: number; type: RoomType; name?: string; number?: string; width: number; depth: number; ceilingHeight?: number; floorMaterial?: Room['floorMaterial']; wallColor?: string; near?: {x: number; z: number} }
/** Usual size in metres for each kind of room. */
export const ROOM_SIZE: Record<RoomType, [number, number]> = {classroom: [10, 8], laboratory: [11, 8], computer_lab: [10, 8], library: [12, 8], staff_room: [7, 6], principal_room: [6, 5], office: [6, 5], exam_hall: [16, 11], auditorium: [18, 11], storage: [4, 4], meeting_room: [7, 5], washroom: [6, 4.5]}

export function createRoom(d: SchoolDesign, o: RoomInput): Selection | string {
  const b = d.buildings.find(x => x.id === o.buildingId); if (!b) return 'Choose a building first.'
  const floor = floorAtLevel(b, o.level); if (!floor) return b.name + ' has no ' + floorName(o.level) + '. Add the floor first.'
  if (!(o.width >= 2) || !(o.depth >= 2)) return 'Rooms must be at least 2 m × 2 m.'
  const spot = findRoomSpot(d, b, o.level, o.width, o.depth, o.near) ?? (Math.abs(o.width - o.depth) > 0.05 ? findRoomSpot(d, b, o.level, o.depth, o.width, o.near) : null)
  if (!spot) return 'There is no free space of ' + o.width + ' × ' + o.depth + ' m on the ' + floor.name + ' of ' + b.name + '. Choose another floor, a smaller size, or make the building larger.'
  const r = makeRoom(d, b, floor.id, o.number ?? nextRoomNumber(d, b.id, o.level), o.type, spot.x, spot.z, spot.width, spot.depth)
  if (o.name?.trim()) r.name = o.name.trim().slice(0, 60)
  if (o.floorMaterial) r.floorMaterial = o.floorMaterial
  if (o.wallColor) r.wallColor = o.wallColor
  if (o.ceilingHeight && o.ceilingHeight < floor.height) r.ceilingHeight = Math.max(2.1, o.ceilingHeight)
  const out = exteriorSides(d, r)
  r.doorSide = spot.doorSide
  r.doorOffset = 0.85
  r.windowSide = out.includes(spot.windowSide) ? spot.windowSide : out.find(s => s !== spot.doorSide) ?? 'none'
  d.rooms.push(r)
  makeOpeningsEditable(d, r)
  if (o.type === 'washroom') d.objects.filter(x => x.roomId === r.id && x.asset === 'window').forEach(x => setModel(x, 'window_louvre'))
  return {kind: 'room', id: r.id}
}
/** Swaps the model of a door or window; it stays centred where it is. */
export function setModel(o: DesignObject, asset: string) {
  const a = assetOf(asset), old = assetOf(o.asset)
  if (o.name === old.label) o.name = a.label
  if (o.color === old.color) o.color = a.color
  Object.assign(o, {asset, width: a.w, depth: a.d, height: a.h, y: a.y ?? 0})
}

/** Moves a new room to free floor next to its original. Returns false when the floor is full. */
export function duplicateSpot(d: SchoolDesign, b: Building, level: number, r: Rect) { return findRoomSpot(d, b, level, r.width, r.depth, {x: r.x + r.width, z: r.z}) }

/** Windows on the outside walls of a room that has none yet. Returns how many were added. */
export function addRoomWindows(d: SchoolDesign, r: Room, asset = 'window'): number {
  if (d.objects.some(o => o.roomId === r.id && isWindow(o.asset)) || r.windowSide !== 'none') return 0
  const a = assetOf(asset), t = roomWall(r), openings = openingsOnFloor(d, r.floorId); let n = 0
  for (const side of exteriorSides(d, r)) {
    const ax = sideAxes(r, side), holes = roomSideHoles(r, side, openings), count = Math.max(1, Math.floor(ax.length / Math.max(2.6, a.w + 0.8)))
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) * ax.length / count
      if (holes.some(h => u + a.w / 2 > h.u0 - 0.2 && u - a.w / 2 < h.u1 + 0.2)) continue
      d.objects.push(makeObject(asset, ax.start.x + ax.dx * u + ax.nx * t / 2, ax.start.z + ax.dz * u + ax.nz * t / 2, {buildingId: r.buildingId, floorId: r.floorId, roomId: r.id, rotation: INWARD[side]})); n++
    }
    if (n) break
  }
  return n
}
const INWARD: Record<Side, number> = {north: 0, south: 180, west: 90, east: 270}
const OPPOSITE: Record<Side, Side> = {north: 'south', south: 'north', east: 'west', west: 'east'}
export const hasDoor = (d: SchoolDesign, r: Room) => r.doorSide !== 'none' || (['north', 'south', 'east', 'west'] as Side[]).some(s => roomSideHoles({...r, windowSide: 'none'}, s, d.objects.filter(o => o.floorId === r.floorId && isDoor(o.asset) && !o.hidden)).length > 0)
export function addRoomDoor(d: SchoolDesign, r: Room, asset = 'door'): boolean {
  if (hasDoor(d, r)) return false
  const out = exteriorSides(d, r), sides = (['south', 'north', 'east', 'west'] as Side[]).filter(s => !out.includes(s))
  const side = sides.find(s => out.includes(OPPOSITE[s])) ?? sides[0] ?? 'south', a = sideAxes(r, side), w = assetOf(asset).w, t = roomWall(r)
  // a free stretch of wall, starting at the far end
  const own = d.objects.filter(o => o.roomId === r.id && !isDoor(o.asset) && o.y < 2)
  for (const f of [0.85, 0.15, 0.7, 0.3, 0.5]) {
    const u = Math.min(a.length - w / 2 - 0.2, Math.max(w / 2 + 0.2, f * a.length)), o = makeObject(asset, a.start.x + a.dx * u + a.nx * t / 2, a.start.z + a.dz * u + a.nz * t / 2, {buildingId: r.buildingId, floorId: r.floorId, roomId: r.id, rotation: INWARD[side]})
    if (f !== 0.5 && own.some(x => footprintsOverlap({...o, depth: 1.8}, x))) continue
    d.objects.push(o); return true
  }
  return false
}

// ---------- stairs and lifts ----------

const STAIR_W = 2, STAIR_D = 4.6, LANE = 1.3, LANDING = 1.15
/** A staircase through all floors, one flight above the other with a walkway beside it. Made again when floors change. */
export function addStaircase(d: SchoolDesign, buildingId: string): Selection | string {
  const b = d.buildings.find(x => x.id === buildingId); if (!b) return 'Building not found.'
  if (b.floors.length < 2) return b.name + ' has one floor. Add a second floor first, then the stairs.'
  const old = d.objects.filter(o => o.buildingId === b.id && o.groupId?.startsWith('stairs')), first = old.find(o => o.asset === 'stairs' && levelOf(d, o) === 0)
  const others = d.objects.filter(o => o.buildingId === b.id && o.asset === 'stairs' && !old.includes(o))
  if (!old.length && others.length >= b.floors.length - 1) return 'The floors of ' + b.name + ' are already connected by stairs.'
  d.objects = d.objects.filter(o => !old.includes(o))
  let at: {x: number; z: number; rotation: number; flip: number} | null = first ? {x: first.x, z: first.z, rotation: first.rotation, flip: sideOfRailing(old, first)} : null
  if (!at) {
    // the same place has to be free on every floor
    const W = STAIR_W + LANE, D = STAIR_D + LANDING * 2, levels = b.floors.map(f => f.level), free = (r: Rect) => levels.every(l => roomFree(d, b, l, r))
    const all = [[W, D], [D, W]].flatMap(([w, dep]) => { const s = [findRoomSpot(d, b, 0, w, dep, undefined, true), ...cornersOf(b).map(c => findRoomSpot(d, b, 0, w, dep, c)), findRoomSpot(d, b, 0, w, dep, {x: b.x, z: b.z})]; return s.filter(x => x !== null) })
    const spot = all.find(free) ?? gridSpot(b, W, D, free) ?? gridSpot(b, D, W, free)
    if (!spot) { d.objects.push(...old); return 'There is no place in ' + b.name + ' that is free on every floor for a staircase (' + W.toFixed(1) + ' × ' + D.toFixed(1) + ' m). Move or remove a room first.' }
    const tall = spot.depth > spot.width
    at = tall ? {x: spot.x - LANE / 2, z: spot.z, rotation: 0, flip: 1} : {x: spot.x, z: spot.z - LANE / 2, rotation: 90, flip: 1}
  }
  const id = uid('stairs'), floors = [...b.floors].sort((x, y) => x.level - y.level)
  let made: DesignObject | null = null
  floors.forEach((f, i) => {
    const base = {buildingId: b.id, floorId: f.id, groupId: id}
    if (i < floors.length - 1) { const o = makeObject('stairs', at!.x, at!.z, {...base, rotation: at!.rotation, width: STAIR_W, depth: STAIR_D, height: f.height, name: 'Stairs to ' + floors[i + 1].name}); d.objects.push(o); made ??= o }
    if (i > 0) {
      // railings keep people from stepping into the opening
      const along = at!.rotation % 180 === 90, side = STAIR_W / 2 + 0.05
      d.objects.push(makeObject('railing', at!.x + (along ? 0 : side * at!.flip), at!.z + (along ? side * at!.flip : 0), {...base, width: STAIR_D, rotation: along ? 0 : 90, name: 'Stair railing'}))
      if (i === floors.length - 1) { const back = -(STAIR_D / 2 + 0.03), v = at!.rotation === 180 || at!.rotation === 270 ? -1 : 1; d.objects.push(makeObject('railing', at!.x + (along ? back * v : 0), at!.z + (along ? 0 : back * v), {...base, width: STAIR_W, rotation: along ? 90 : 0, name: 'Stair railing'})) }
    }
  })
  return made ? {kind: 'object', id: (made as DesignObject).id} : 'No staircase was needed.'
}
const sideOfRailing = (old: DesignObject[], s: DesignObject) => { const along = s.rotation % 180 === 90, r = old.find(o => o.asset === 'railing' && Math.abs(o.width - STAIR_D) < 0.1); return r ? Math.sign(along ? r.z - s.z : r.x - s.x) || 1 : 1 }
const cornersOf = (b: Building) => [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([i, k]) => ({x: b.x + i * b.width / 2, z: b.z + k * b.depth / 2}))
function gridSpot(b: Building, width: number, depth: number, free: (r: Rect) => boolean): Rect | null {
  const t = b.wallThickness
  for (let z = b.z - b.depth / 2 + t + depth / 2; z <= b.z + b.depth / 2 - t - depth / 2 + 1e-6; z += 0.5) for (let x = b.x + b.width / 2 - t - width / 2; x >= b.x - b.width / 2 + t + width / 2 - 1e-6; x -= 0.5) if (free({x, z, width, depth})) return {x, z, width, depth}
  return null
}

export function addElevator(d: SchoolDesign, buildingId: string): Selection | string {
  const b = d.buildings.find(x => x.id === buildingId); if (!b) return 'Building not found.'
  const group = d.objects.find(o => o.buildingId === b.id && o.asset === 'elevator')
  const size = {width: 2.2, depth: 3.4}, free = (r: Rect) => b.floors.every(f => roomFree(d, b, f.level, r))
  let at = group && {x: group.x, z: group.z, rotation: group.rotation}
  if (!at) {
    const spot = [findRoomSpot(d, b, 0, size.width, size.depth, undefined, true), ...cornersOf(b).map(c => findRoomSpot(d, b, 0, size.width, size.depth, c))].find(s => s && free(s)) ?? gridSpot(b, size.width, size.depth, free)
    if (!spot) return 'There is no place in ' + b.name + ' that is free on every floor for an elevator (2.2 × 3.4 m). Move or remove a room first.'
    const north = spot.z > b.z
    at = {x: spot.x, z: spot.z + (north ? 0.6 : -0.6), rotation: north ? 180 : 0}
  }
  let made: DesignObject | null = null
  const id = group?.groupId ?? uid('lift')
  for (const f of b.floors) if (!d.objects.some(o => o.floorId === f.id && o.asset === 'elevator')) { const o = makeObject('elevator', at.x, at.z, {buildingId: b.id, floorId: f.id, groupId: id, rotation: at.rotation, height: f.height - 0.1}); d.objects.push(o); made ??= o }
  return made ? {kind: 'object', id: (made as DesignObject).id} : 'Every floor of ' + b.name + ' already has the elevator.'
}
/** After a floor was added or copied: the staircase and the lift go on to the new floor. */
export function connectFloors(d: SchoolDesign, buildingId: string) {
  if (d.objects.some(o => o.buildingId === buildingId && o.groupId?.startsWith('stairs'))) addStaircase(d, buildingId)
  if (d.objects.some(o => o.buildingId === buildingId && o.asset === 'elevator')) addElevator(d, buildingId)
}
/** Adds a floor and continues the staircase and the lift to it. */
export function addFloorAbove(d: SchoolDesign, buildingId: string): number {
  const level = addFloor(d, buildingId)
  if (level > 0) connectFloors(d, buildingId)
  return level
}

// ---------- furniture for each kind of room ----------

/** Board, teacher's table, fans and lights and the like. Benches come from the bench setup. Returns how many things were added; rooms that have furniture are left alone. */
export function furnishByType(d: SchoolDesign, r: Room): number {
  const front = roomFront(d, r), wall = roomWall(r), base = {buildingId: r.buildingId, floorId: r.floorId, roomId: r.id}, before = d.objects.length
  const along = front === 'north' || front === 'south', W = along ? r.width : r.depth, D = along ? r.depth : r.width, turn = INWARD[front], a = sideAxes(r, front)
  // u = along the front wall from its middle, v = distance from it
  const at = (u: number, v: number) => ({x: a.start.x + a.dx * (W / 2 + u) + a.nx * v, z: a.start.z + a.dz * (W / 2 + u) + a.nz * v})
  const doors = d.objects.filter(o => o.floorId === r.floorId && isDoor(o.asset) && Math.abs(o.x - r.x) <= r.width / 2 + 0.4 && Math.abs(o.z - r.z) <= r.depth / 2 + 0.4).map(o => ({...o, depth: 2}))
  const windows = d.objects.filter(o => o.floorId === r.floorId && isWindow(o.asset))
  const put = (asset: string, u: number, v: number, rot = 0, patch: Partial<DesignObject> = {}) => {
    const p = at(u, v), o = makeObject(asset, p.x, p.z, {...base, rotation: (turn + rot + 360) % 360, ...patch}), f = objectFootprint(o)
    if (o.y < 1.8) {
      if (Math.abs(f.x - r.x) + f.width / 2 > r.width / 2 - wall + 0.03 || Math.abs(f.z - r.z) + f.depth / 2 > r.depth / 2 - wall + 0.03) return
      if (doors.some(x => footprintsOverlap(o, x)) || d.objects.some(x => x.roomId === r.id && !isDoor(x.asset) && !isWindow(x.asset) && x.y < o.y + o.height && o.y < x.y + x.height && footprintsOverlap(o, x))) return
      if (o.height + o.y > 1 && !assetOf(asset).surface && windows.some(x => footprintsOverlap(o, {...x, depth: 0.5}))) return
    }
    d.objects.push(o)
  }
  const has = (...keys: string[]) => d.objects.some(o => o.roomId === r.id && keys.includes(o.asset))
  const back = (asset: string, u: number, rot = 180) => put(asset, u, D - wall - assetOf(asset).d / 2 - 0.02, rot)
  const rows = (asset: string, chair: string | null, zone: number, gapX: number, gapZ: number, chairAt = 0, rot = 0) => {
    const s = assetOf(asset), cols = Math.floor((W - 1.2 + gapX) / (s.w + gapX)), n = Math.floor((D - zone - 0.8 + gapZ) / (s.d + gapZ))
    for (let i = 0; i < n; i++) for (let k = 0; k < cols; k++) { const u = (k - (cols - 1) / 2) * (s.w + gapX), v = zone + s.d / 2 + i * (s.d + gapZ); put(asset, u, v, rot); if (chair) put(chair, u, v + chairAt, rot) }
  }
  const board = (key = 'blackboard') => { if (!d.objects.some(o => o.roomId === r.id && isTeachingBoard(o.asset))) put(key, 0, wall + 0.05, 0, {width: Math.min(assetOf(key).w, W * 0.5)}) }
  const teacher = () => { if (!has('teacher_table')) { const u = -Math.min(2.4, W * 0.27); put('teacher_table', u, 1.05, 180); put('teacher_chair', u, 0.45) } }
  const empty = !d.objects.some(o => o.roomId === r.id && o.y < 1.8 && !isDoor(o.asset) && !isWindow(o.asset) && !isSeatingBench(o.asset) && !['blackboard', 'whiteboard', 'smartboard', 'teacher_table', 'teacher_chair'].includes(o.asset))
  if (empty) switch (r.type) {
    case 'classroom': board(); teacher(); put('dustbin', W / 2 - 0.5, 0.5); back('cupboard', -W / 2 + 0.8); put('notice_board', 0, D - wall - 0.03, 180); break
    case 'exam_hall': board('whiteboard'); teacher(); break
    case 'laboratory': board(); teacher(); rows('lab_table', null, 2.4, 1.1, 1.2); back('cupboard', -W / 2 + 0.8); back('cupboard', -W / 2 + 1.9); break
    case 'computer_lab': board('whiteboard'); teacher(); rows('computer_desk', 'chair', 2.2, 0.35, 0.95, 0.62); break
    case 'library': for (let u = -W / 2 + 0.85; u <= W / 2 - 0.7; u += 1.25) { back('bookshelf', u); put('bookshelf', u, wall + 0.19) }
      for (let u = -W / 2 + 2; u <= W / 2 - 1.8; u += 3) for (let v = 1.9; v <= D - 1.8; v += 2.6) { put('student_table', u, v); for (const k of [-0.45, 0.45]) { put('chair', u + k, v + 0.72); put('chair', u + k, v - 0.72, 180) } } break
    case 'staff_room': put('meeting_table', 0, D / 2); for (const u of [-1, 0, 1]) { put('teacher_chair', u, D / 2 + 0.95); put('teacher_chair', u, D / 2 - 0.95, 180) } back('cupboard', -W / 2 + 0.7); back('locker', W / 2 - 0.9); put('water_cooler', W / 2 - 0.6, 0.5); break
    case 'principal_room': put('office_desk', 0, 1.35, 180); put('teacher_chair', 0, 0.6); put('chair', -0.45, 2.2); put('chair', 0.45, 2.2); back('sofa', -W / 2 + 1.2); back('filing_cabinet', W / 2 - 0.5); put('flag_pole', W / 2 - 0.5, 0.5, 0, {width: 0.5, depth: 0.5, height: 1.8}); break
    case 'office': for (let u = -W / 2 + 1.4; u <= W / 2 - 1; u += 2.1) { put('office_desk', u, 1.35, 180); put('teacher_chair', u, 0.6) } back('filing_cabinet', -W / 2 + 0.5); back('filing_cabinet', -W / 2 + 1.05); back('cupboard', W / 2 - 0.8); break
    case 'auditorium': put('stage', 0, wall + 1.5, 0, {width: Math.min(8, W * 0.6)}); put('podium', -Math.min(2.6, W * 0.2), 2, 180, {y: 0.6})
      for (let v = 4.6; v <= D - 1.2; v += 1) for (let u = -W / 2 + 1.5; u <= W / 2 - 1.4; u += 0.6) if (Math.abs(u) > 0.7) put('auditorium_seat', u, v); break
    case 'storage': for (const k of [-1, 1]) for (const v of [0.3, 0.72]) put('storage_rack', k * (W / 2 - wall - 0.27), v * D, 90); back('storage_rack', -W / 2 + 0.95); back('storage_rack', -W / 2 + 2.5); put('storage_rack', -W / 2 + 0.95, wall + 0.27); put('storage_rack', -W / 2 + 2.5, wall + 0.27); break
    case 'meeting_room': board('whiteboard'); put('meeting_table', 0, D / 2 + 0.2); for (const u of [-1, 0, 1]) { put('teacher_chair', u, D / 2 + 1.15); put('teacher_chair', u, D / 2 - 0.75, 180) } break
    case 'washroom': { const stalls = Math.floor((W - 1) / 1.02); for (let i = 0; i < stalls; i++) put('toilet_stall', -W / 2 + 0.7 + i * 1.02, wall + 0.77); for (let u = -W / 2 + 0.7; u <= W / 2 - 0.5; u += 0.9) back('wash_basin', u); break }
  }
  if (!has('ceiling_light', 'tube_light', 'pendant_light')) {
    const f = d.buildings.find(b => b.id === r.buildingId)?.floors.find(x => x.id === r.floorId), top = Math.min(r.ceilingHeight ?? 9, (f?.height ?? 3.4) - 0.2), c = W > 7 ? 2 : 1, n = D > 6 ? 2 : 1
    for (let i = 0; i < c; i++) for (let k = 0; k < n; k++) {
      const u = (i + 0.5) / c * W - W / 2, v = (k + 0.5) / n * D
      if (r.type !== 'washroom' && r.type !== 'storage' && !has('ceiling_fan') || i + k > 0 && has('ceiling_fan')) put('ceiling_fan', u, v, 0, {y: top - 0.55})
      put(r.type === 'classroom' ? 'tube_light' : 'ceiling_light', u, v + 1.1 < D - 0.4 ? v + 1.1 : v, 0, {y: top - 0.1})
    }
  }
  return d.objects.length - before
}

// ---------- outside ----------

export const BOUNDARY_INSET = 0.35
/** Which campus side the main gate is on: where a gate stands, else the side most entrances look at. */
export function gateSide(d: SchoolDesign): Side {
  const g = d.objects.find(o => o.asset === 'gate' && !o.buildingId)
  if (g) return Math.abs(g.z) / d.campus.depth >= Math.abs(g.x) / d.campus.width ? g.z >= 0 ? 'south' : 'north' : g.x >= 0 ? 'east' : 'west'
  return d.buildings[0]?.entranceSide ?? 'south'
}
/** Compound wall around the campus with one opening for the main gate. Replaces the wall made before, never walls placed by hand. */
export function generateBoundary(d: SchoolDesign, o: {side?: Side; offset?: number; height?: number; color?: string; texture?: DesignObject['texture']; gateWidth?: number} = {}): number {
  const old = d.objects.filter(x => x.role === 'boundary'), wall = old.find(x => x.asset === 'boundary_wall'), oldGate = old.find(x => x.asset === 'gate')
  const side = o.side ?? gateSide(d), {width: cw, depth: cd} = d.campus, b = d.buildings[0]
  const ownGate = d.objects.find(x => x.asset === 'gate' && !x.role && !x.buildingId && gateSide(d) === side)
  const len = side === 'north' || side === 'south' ? cw : cd, along = side === 'north' || side === 'south', gw = ownGate?.width ?? o.gateWidth ?? oldGate?.width ?? 6
  const want = o.offset !== undefined ? o.offset * len - len / 2 : ownGate ? along ? ownGate.x : ownGate.z : oldGate && gateSide(d) === side ? along ? oldGate.x : oldGate.z : b && b.entranceSide === side ? along ? entranceOf(b).x : entranceOf(b).z : 0
  const g = Math.min(len / 2 - gw / 2 - 1, Math.max(-len / 2 + gw / 2 + 1, want)), height = o.height ?? wall?.height ?? 2.2
  const look: Partial<DesignObject> = {role: 'boundary', height, color: o.color ?? wall?.color ?? assetOf('boundary_wall').color, texture: o.texture ?? wall?.texture, buildingId: undefined}
  d.objects = d.objects.filter(x => x.role !== 'boundary')
  const add = (x: number, z: number, length: number, turned: boolean, name: string) => d.objects.push(makeObject('boundary_wall', x, z, {...look, width: length, rotation: turned ? 90 : 0, name}))
  const label: Record<Side, string> = {north: 'North compound wall', south: 'South compound wall', east: 'East compound wall', west: 'West compound wall'}
  for (const s of ['north', 'south', 'east', 'west'] as Side[]) {
    const flat = s === 'north' || s === 'south', L = (flat ? cw : cd) - BOUNDARY_INSET * 2, line = ((flat ? cd : cw) / 2 - BOUNDARY_INSET) * (s === 'north' || s === 'west' ? -1 : 1)
    const parts = s === side ? [[-L / 2, g - gw / 2], [g + gw / 2, L / 2]] : [[-L / 2, L / 2]]
    for (const [p, q] of parts) if (q - p > 0.2) add(flat ? (p + q) / 2 : line, flat ? line : (p + q) / 2, q - p, !flat, label[s])
  }
  if (!ownGate) {
    const line = ((along ? cd : cw) / 2 - BOUNDARY_INSET) * (side === 'north' || side === 'west' ? -1 : 1)
    d.objects.push(makeObject('gate', along ? g : line, along ? line : g, {role: 'boundary', rotation: along ? 0 : 90, width: gw, height: Math.max(2.6, height + 0.3), color: oldGate?.color ?? assetOf('gate').color}))
  }
  return d.objects.filter(x => x.role === 'boundary').length
}

/** Name board, logo place, plaza and plants at the main entrance of a building. Only what is missing is added. */
export function addEntrance(d: SchoolDesign, buildingId: string, name?: string): number {
  const b = d.buildings.find(x => x.id === buildingId); if (!b) return 0
  const e = entranceOf(b), [nx, nz] = sideVector(b.entranceSide), rot = {south: 0, north: 180, east: 90, west: 270}[b.entranceSide], ground = b.floors.find(f => f.level === 0)
  const at = (u: number, out: number) => ({x: e.x + e.edge.dx * u + nx * out, z: e.z + e.edge.dz * u + nz * out}), before = d.objects.length
  const near = (asset: string, dist = 12) => d.objects.some(o => o.asset === asset && Math.hypot(o.x - e.x, o.z - e.z) < dist)
  const put = (asset: string, u: number, out: number, patch: Partial<DesignObject> = {}) => { const p = at(u, out); d.objects.push(makeObject(asset, p.x, p.z, {rotation: rot, role: 'entrance', buildingId: b.id, floorId: ground?.id, ...patch})) }
  const top = Math.max(3.05, (ground?.height ?? 3.4) - 0.3)
  if (!near('entrance_plaza', 16) && Math.abs(at(0, 8).x) < d.campus.width / 2 && Math.abs(at(0, 8).z) < d.campus.depth / 2) put('entrance_plaza', 0, 4.1, {width: 10, depth: 8})
  if (!near('school_name_board')) put('school_name_board', 0, b.canopy === false ? 0.12 : 2.5, {y: top, text: name || d.campus.name || d.name, width: Math.min(8, Math.max(4, e.edge.length * 0.4))})
  if (!near('logo_board')) put('logo_board', Math.min(3, e.edge.length / 2 - 0.8), 0.1, {y: 1.5})
  if (!near('potted_plant', 6)) { put('potted_plant', -2.2, 0.7); put('potted_plant', 2.2, 0.7) }
  if (!near('wall_light', 8)) { put('wall_light', -1.8, 0.1); put('wall_light', 1.8, 0.1) }
  return d.objects.length - before
}

/** Straight road from the main gate to the entrance of a building, with an elbow when they do not face each other. */
export function addMainRoad(d: SchoolDesign, buildingId?: string): number {
  const b = d.buildings.find(x => x.id === buildingId) ?? d.buildings[0], g = d.objects.find(o => o.asset === 'gate' && !o.buildingId)
  if (!b || !g) return 0
  const e = entranceOf(b), [nx, nz] = sideVector(b.entranceSide), side = gateSide(d), along = side === 'north' || side === 'south', [sx, sz] = sideVector(side)
  const from = {x: g.x - sx * 0.4, z: g.z - sz * 0.4}, to = {x: e.x + nx * 7, z: e.z + nz * 7}, before = d.objects.length, w = 6
  const clear = (r: Rect) => !d.buildings.some(k => rectsOverlap(k, r, 0.1) && buildingEdges(k).length && !(!insideAny(k, r)))
  const seg = (x0: number, z0: number, x1: number, z1: number) => {
    const horizontal = Math.abs(x1 - x0) > Math.abs(z1 - z0), length = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0)); if (length < 1) return true
    const r = {x: (x0 + x1) / 2, z: (z0 + z1) / 2, width: horizontal ? length + w : w, depth: horizontal ? w : length}
    if (!clear(r)) return false
    d.objects.push(makeObject('road', r.x, r.z, {width: horizontal ? r.width : r.depth, depth: w, rotation: horizontal ? 0 : 90, name: 'Main road'})); return true
  }
  // straight in from the gate to the front of the building, then across
  const mid = along ? {x: from.x, z: to.z} : {x: to.x, z: from.z}, other = along ? {x: to.x, z: from.z - sz * 4} : {x: from.x - sx * 4, z: to.z}
  const tries = [[from, mid, to], [from, along ? {x: from.x, z: other.z} : {x: other.x, z: from.z}, other, to]]
  for (const path of tries) {
    const keep = d.objects.length
    if (path.slice(1).every((p, i) => seg(path[i].x, path[i].z, p.x, p.z))) break
    d.objects.length = keep
  }
  return d.objects.length - before
}
const insideAny = (b: Building, r: Rect) => { for (let i = 0; i <= 8; i++) for (let k = 0; k <= 8; k++) if (insideBuilding(b, r.x + (i / 8 - 0.5) * r.width, r.z + (k / 8 - 0.5) * r.depth)) return true; return false }

export type Facility = 'parking' | 'bus_parking' | 'playground' | 'garden' | 'sports_court' | 'trees' | 'lights'
export const FACILITIES: {id: Facility; label: string}[] = [{id: 'parking', label: 'Parking area'}, {id: 'bus_parking', label: 'Bus parking'}, {id: 'playground', label: 'Playground'}, {id: 'garden', label: 'Garden'}, {id: 'sports_court', label: 'Basketball court'}, {id: 'trees', label: 'Trees along the wall'}, {id: 'lights', label: 'Outdoor lights'}]
/** Adds one outside facility on free ground. */
export function addFacility(d: SchoolDesign, what: Facility): number | string {
  const g = d.objects.find(o => o.asset === 'gate' && !o.buildingId), W = d.campus.width, D = d.campus.depth, before = d.objects.length, add = (asset: string, x: number, z: number, patch: Partial<DesignObject> = {}) => d.objects.push(makeObject(asset, x, z, patch))
  if (what === 'trees' || what === 'lights') {
    const asset = what === 'trees' ? 'tree' : 'street_light', step = what === 'trees' ? 9 : 24, inset = what === 'trees' ? 3.2 : 1.6, size = what === 'trees' ? 3.4 : 1.4
    const solid = d.objects.filter(o => !o.buildingId && o.role !== 'boundary').map(objectFootprint)
    const put = (x: number, z: number) => {
      const r = {x, z, width: size, depth: size}
      if (d.buildings.some(b => rectsOverlap({x: b.x, z: b.z, width: b.width + 3, depth: b.depth + 3}, r)) || solid.some(o => rectsOverlap(o, r)) || g && Math.hypot(g.x - x, g.z - z) < g.width / 2 + 3) return
      add(asset, x, z, what === 'lights' ? {rotation: Math.abs(z) / D > Math.abs(x) / W ? z > 0 ? 180 : 0 : x > 0 ? 270 : 90} : {rotation: (x * 7 + z * 13) % 360, height: 5 + Math.abs(x + z) % 2})
    }
    for (let x = -W / 2 + inset + 2; x <= W / 2 - inset - 1; x += step) { put(x, -D / 2 + inset); put(x, D / 2 - inset) }
    for (let z = -D / 2 + inset + step; z <= D / 2 - inset - step / 2; z += step) { put(-W / 2 + inset, z); put(W / 2 - inset, z) }
    return d.objects.length - before || 'There is no free ground along the campus wall.'
  }
  const near = g ? {x: g.x + (g.x > 0 ? -16 : 16), z: g.z * 0.75} : {x: 0, z: D / 2}
  const a = assetOf(what), want = what === 'parking' || what === 'bus_parking' ? near : what === 'garden' ? {x: -near.x, z: near.z * 0.6} : {x: W / 2 - a.w / 2, z: -D / 2}
  for (const f of [1, 0.75, 0.55]) for (const turned of [false, true]) {
    const w = a.w * f, dep = a.d * f, spot = findGroundSpot(d, turned ? dep : w, turned ? w : dep, want)
    if (!spot) continue
    const at = (u: number, v: number) => turned ? {x: spot.x + v * dep, z: spot.z - u * w} : {x: spot.x + u * w, z: spot.z + v * dep}, rot = turned ? 90 : 0
    const on = (asset: string, u: number, v: number, r = 0, patch: Partial<DesignObject> = {}) => { const p = at(u, v); add(asset, p.x, p.z, {rotation: (rot + r) % 360, ...patch}) }
    add(what, spot.x, spot.z, {width: w, depth: dep, rotation: rot})
    if (what === 'playground') { on('swing', -0.32, -0.3); on('slide', -0.05, -0.25); on('seesaw', 0.2, -0.32); on('merry_go_round', 0.36, -0.25); on('outdoor_bench', -0.3, 0.42, 180); on('outdoor_bench', 0.3, 0.42, 180) }
    if (what === 'garden') { on('flower_bed', -0.28, -0.35); on('flower_bed', 0.28, -0.35); on('tree', -0.3, 0.2); on('shrub', 0.1, 0.1); on('shrub', 0.32, 0.05); on('outdoor_bench', 0.05, 0.38, 180); on('garden_light', -0.44, 0.42); on('garden_light', 0.44, 0.42) }
    if (what === 'sports_court') { on('basketball_hoop', -0.47, 0, 90); on('basketball_hoop', 0.47, 0, 270) }
    if (what === 'parking') { on('car', -0.25, -0.22, 90); on('car', 0.05, -0.22, 90) }
    if (what === 'bus_parking') on('school_bus', -0.2, 0)
    return d.objects.length - before
  }
  return 'There is no free ground for a ' + a.label.toLowerCase() + '. Make the campus larger or move something.'
}

// ---------- looks ----------

export interface ExteriorStyle { id: string; label: string; wallFinish: WallFinish; color: string; base?: Building['base']; windows?: WindowStyle; roofType?: Building['roofType']; roofColor: string; roofFinish?: Building['roofFinish'] }
export const EXTERIOR_STYLES: ExteriorStyle[] = [
  {id: 'modern', label: 'Modern', wallFinish: 'plaster', color: '#F4F3EF', base: {finish: 'stone', color: '#8E9399', height: 0.9}, windows: {model: 'ribbon', height: 1.6, sill: 0.8, frame: '#2F363C', glass: '#7FB4CC', tint: 0.5}, roofType: 'flat', roofColor: '#8D9398', roofFinish: 'concrete'},
  {id: 'classic', label: 'Classic brick', wallFinish: 'brick', color: '#C77B5B', base: {finish: 'stone', color: '#D8D0C2', height: 0.7}, windows: {model: 'grid', frame: '#FFFFFF'}, roofType: 'hip', roofColor: '#8E4B3A', roofFinish: 'tiles'},
  {id: 'tiles', label: 'Tiled front', wallFinish: 'tiles', color: '#E9DCC3', base: {finish: 'tiles', color: '#9C6B4A', height: 1.1}, windows: {model: 'sliding', frame: '#DDE1E4'}, roofType: 'flat', roofColor: '#B3AA9C'},
  {id: 'concrete', label: 'Concrete and glass', wallFinish: 'concrete', color: '#D9D7D1', windows: {model: 'tall', height: 2.4, sill: 0.25, width: 2, frame: '#22272B', glass: '#9CC8DA', tint: 0.4}, roofType: 'flat', roofColor: '#7F8488', roofFinish: 'concrete'},
  {id: 'village', label: 'Tiled roof school', wallFinish: 'plaster', color: '#F6E7C8', base: {finish: 'plaster', color: '#B4664A', height: 0.8}, windows: {model: 'grid', frame: '#7A4B2E'}, roofType: 'gable', roofColor: '#A8523C', roofFinish: 'tiles'},
]
export function applyStyle(b: Building, s: ExteriorStyle) {
  b.wallFinish = s.wallFinish; b.color = s.color; b.roofColor = s.roofColor; delete b.sideFinish
  if (s.base) b.base = {...s.base}; else delete b.base
  if (s.windows) b.windows = {...s.windows}; else delete b.windows
  if (s.roofType) b.roofType = s.roofType; else delete b.roofType
  if (s.roofFinish) b.roofFinish = s.roofFinish; else delete b.roofFinish
}
/** True when the outside was changed by a person, so a new style would replace saved work. */
export const customExterior = (b: Building) => !!(b.wallFinish || b.windows || b.base || b.roofType || b.sideFinish || b.roofFinish || b.color.toUpperCase() !== '#EAD9BB')

/** Ready look most like the one the school already uses, so further buildings match. */
export const exteriorOf = (d: SchoolDesign) => { const b = d.buildings.find(customExterior); return b && EXTERIOR_STYLES.find(s => s.wallFinish === b.wallFinish && s.color === b.color)?.id }
export const roomLabel = (r: Room) => r.name || roomTypeLabel(r.type) + ' ' + r.number
export {fitBuilding, occupied}
