import {assetOf, tintedTexture} from './assets'
import {benchGrid, furnishClassroom, makeBuilding, makeObject, makeRoom} from './defaults'
import {elevationAtLevel, floorAtLevel, floorName, locate, nextBuildingCode, levelOf, nextRoomNumber, objectFootprint, rectsOverlap, snapTo, uid} from './geometry'
import {insideBuilding, rectInBuilding} from './footprint'
import {findRoomSpot} from './layout'
import {fitBuilding, roomDoor, isDoor, makeOpeningsEditable} from './openings'
import {isOpening, isWallHung, smartPlace} from './snapping'
import type {Building, DesignObject, RoomTemplate, RoomType, SchoolDesign, Selection} from './types'

/** Every pure edit below mutates the draft passed in by store.change(). */

const markRoomCustomized = (d: SchoolDesign, roomId?: string) => {
  const room = d.rooms.find(r => r.id === roomId)
  if (room?.templateId) room.customized = true
}

export function relocateObject(d: SchoolDesign, o: DesignObject, level: number) {
  const before = o.roomId
  const where = locate(d, o.x, o.z, Math.max(0, level))
  o.buildingId = where.buildingId
  o.floorId = where.floorId
  o.roomId = where.roomId
  markRoomCustomized(d, before)
  markRoomCustomized(d, o.roomId)
}

export function placeAsset(d: SchoolDesign, key: string, x: number, z: number, level: number): Selection | string {
  const a = assetOf(key)
  if (a.special === 'building') {
    const b = makeBuilding(d, x, z, a.w, a.d, 1)
    d.buildings.push(b)
    return {kind: 'building', id: b.id}
  }
  const lvl = Math.max(0, level)
  if (a.special === 'room') {
    const b = d.buildings.find(bb => insideBuilding(bb, x, z))
    if (!b) {
      // open ground: the room starts (or extends) a building, like a drawn room
      return drawRoom(d, x - a.w / 2, z - a.d / 2, x + a.w / 2, z + a.d / 2, level, a.roomType)
    }
    const floor = floorAtLevel(b, lvl)
    if (!floor) return b.name + ' has no ' + floorName(lvl) + '. Add the floor first.'
    const w = Math.min(a.w, b.width - b.wallThickness * 2), dep = Math.min(a.d, b.depth - b.wallThickness * 2)
    const cx = Math.min(Math.max(x, b.x - b.width / 2 + w / 2 + b.wallThickness), b.x + b.width / 2 - w / 2 - b.wallThickness)
    const cz = Math.min(Math.max(z, b.z - b.depth / 2 + dep / 2 + b.wallThickness), b.z + b.depth / 2 - dep / 2 - b.wallThickness)
    let at = {x: cx, z: cz, width: w, depth: dep}
    // dropped on another room or past a corner of the building: the nearest free place on this floor
    if (!rectInBuilding(b, at) || d.rooms.some(r => r.floorId === floor.id && rectsOverlap(r, at))) {
      const spot = findRoomSpot(d, b, lvl, a.w, a.d, {x, z})
      if (!spot) return 'There is no free space of ' + a.w + ' × ' + a.d + ' m on the ' + floor.name + ' of ' + b.name + '.'
      at = spot
    }
    const room = makeRoom(d, b, floor.id, nextRoomNumber(d, b.id, lvl), a.roomType ?? 'classroom', at.x, at.z, at.width, at.depth)
    if ('doorSide' in at) { const s = at as ReturnType<typeof findRoomSpot> & object; room.doorSide = s.doorSide; room.windowSide = s.windowSide }
    d.rooms.push(room)
    makeOpeningsEditable(d, room)
    return {kind: 'room', id: room.id}
  }
  const where = locate(d, x, z, lvl)
  const b = d.buildings.find(bb => bb.id === where.buildingId)
  const floor = b?.floors.find(f => f.id === where.floorId)
  const o = makeObject(key, x, z, {...where, height: a.fullHeight && floor ? floor.height : a.h, ...(a.texture ? {texture: a.texture as DesignObject['texture'], ...(tintedTexture(a.texture) ? {} : {color: '#FFFFFF'})} : {})})
  // doors and windows go into the nearest wall, boards onto it
  if (isOpening(key) || isWallHung(key)) {
    const p = smartPlace(d, o, x, z, lvl, {smart: true, collisions: false})
    o.x = p.x; o.z = p.z
    if (p.rotation !== undefined) o.rotation = p.rotation
    Object.assign(o, {buildingId: undefined, floorId: undefined, roomId: undefined}, locate(d, o.x, o.z, lvl))
    const room = d.rooms.find(r => r.id === o.roomId)
    // a new door swings into its room
    if (room && isDoor(key)) o.rotation = o.rotation % 180 === 0 ? (o.z < room.z ? 0 : 180) : (o.x < room.x ? 90 : 270)
  }
  d.objects.push(o)
  markRoomCustomized(d, o.roomId)
  return {kind: 'object', id: o.id}
}

export function drawRoom(d: SchoolDesign, x1: number, z1: number, x2: number, z2: number, level: number, type: RoomType = 'classroom'): Selection | string {
  const width = Math.abs(x2 - x1), depth = Math.abs(z2 - z1)
  if (width < 2 || depth < 2) return 'Rooms must be at least 2 m × 2 m.'
  const cx = (x1 + x2) / 2, cz = (z1 + z2) / 2
  const lvl = Math.max(0, level)
  let b = d.buildings.find(bb => insideBuilding(bb, cx, cz))
  if (!b) {
    // no building here: extend a nearby one that follows its rooms, else start a new building around the room
    const gap = (bb: Building) => Math.max(Math.abs(cx - bb.x) - (bb.width + width) / 2, Math.abs(cz - bb.z) - (bb.depth + depth) / 2)
    b = d.buildings.filter(bb => bb.fitRooms && floorAtLevel(bb, lvl) && gap(bb) < 6).sort((p, q) => gap(p) - gap(q))[0]
    if (!b) {
      if (lvl > 0) return 'There is no building under this spot on ' + floorName(lvl) + '. Draw the ground floor room first.'
      b = makeBuilding(d, cx, cz, width + 0.5, depth + 0.5, 1)
      b.fitRooms = true; b.plainWalls = true
      d.buildings.push(b)
    }
  }
  const floor = floorAtLevel(b, lvl)
  if (!floor) return b.name + ' has no ' + floorName(lvl) + '.'
  const room = makeRoom(d, b, floor.id, nextRoomNumber(d, b.id, lvl), type, cx, cz, width, depth)
  d.rooms.push(room)
  makeOpeningsEditable(d, room)
  fitBuilding(d, b.id)
  return {kind: 'room', id: room.id}
}

export function drawWall(d: SchoolDesign, x1: number, z1: number, x2: number, z2: number, level: number, thickness = 0.2): Selection | string {
  const length = Math.hypot(x2 - x1, z2 - z1)
  if (length < 0.5) return 'Drag further to draw a wall.'
  const cx = (x1 + x2) / 2, cz = (z1 + z2) / 2
  const where = locate(d, cx, cz, Math.max(0, level))
  const b = d.buildings.find(bb => bb.id === where.buildingId)
  const floor = b?.floors.find(f => f.id === where.floorId)
  const rotation = -Math.atan2(z2 - z1, x2 - x1) * 180 / Math.PI
  const o = makeObject('wall', cx, cz, {...where, width: length, depth: thickness, rotation, height: floor?.height ?? 3.2})
  d.objects.push(o)
  return {kind: 'object', id: o.id}
}

/** Moves an entity; buildings carry their rooms and objects, rooms carry their objects. */
export function moveEntity(d: SchoolDesign, s: Selection, x: number, z: number, level: number) {
  if (s.kind === 'building') {
    const b = d.buildings.find(v => v.id === s.id); if (!b) return
    const dx = x - b.x, dz = z - b.z
    b.x = x; b.z = z
    d.rooms.filter(r => r.buildingId === b.id).forEach(r => { r.x += dx; r.z += dz })
    d.objects.filter(o => o.buildingId === b.id).forEach(o => { o.x += dx; o.z += dz })
  } else if (s.kind === 'room') {
    const r = d.rooms.find(v => v.id === s.id); if (!r) return
    const dx = x - r.x, dz = z - r.z
    r.x = x; r.z = z
    d.objects.filter(o => o.roomId === r.id).forEach(o => { o.x += dx; o.z += dz })
    fitBuilding(d, r.buildingId)
  } else {
    const o = d.objects.find(v => v.id === s.id); if (!o) return
    o.x = x; o.z = z
    relocateObject(d, o, level)
  }
}

export function deleteEntities(d: SchoolDesign, sel: Selection[]): string {
  let linked = 0
  const ignore = (ids: (string | undefined)[]) => { d.ignoredExamRoomIds = [...new Set([...(d.ignoredExamRoomIds ?? []), ...ids.filter((x): x is string => !!x)])] }
  for (const s of sel) {
    if (s.kind === 'building') {
      const roomIds = new Set(d.rooms.filter(r => r.buildingId === s.id).map(r => r.id))
      linked += d.rooms.filter(r => roomIds.has(r.id) && r.examRoomId).length
      ignore(d.rooms.filter(r => roomIds.has(r.id)).map(r => r.examRoomId))
      d.rooms = d.rooms.filter(r => !roomIds.has(r.id))
      d.objects = d.objects.filter(o => o.buildingId !== s.id)
      d.buildings = d.buildings.filter(b => b.id !== s.id)
    } else if (s.kind === 'room') {
      linked += d.rooms.some(r => r.id === s.id && r.examRoomId) ? 1 : 0
      ignore(d.rooms.filter(r => r.id === s.id).map(r => r.examRoomId))
      d.objects = d.objects.filter(o => o.roomId !== s.id)
      d.rooms = d.rooms.filter(r => r.id !== s.id)
    } else {
      const o = d.objects.find(v => v.id === s.id)
      markRoomCustomized(d, o?.roomId)
      d.objects = d.objects.filter(v => v.id !== s.id)
    }
  }
  return linked ? linked + ' linked exam room(s) were removed from the design only. Their exam room records and seat allotments were not deleted.' : ''
}

/** New group ids for copies, the same one for all members of a group. */
const regroup = () => { const m = new Map<string, string>(); return (g?: string) => { if (!g) return undefined; if (!m.has(g)) m.set(g, uid(g.split('-')[0] || 'grp')); return m.get(g) } }

export function duplicateObjects(d: SchoolDesign, objects: DesignObject[], dx: number, dz: number, level: number): Selection[] {
  const groupMap = new Map<string, string>()
  return objects.map(src => {
    const o: DesignObject = {...structuredClone(src), id: uid('obj'), x: src.x + dx, z: src.z + dz, benchNumber: undefined}
    if (src.groupId) { if (!groupMap.has(src.groupId)) groupMap.set(src.groupId, uid('grp')); o.groupId = groupMap.get(src.groupId) }
    relocateObject(d, o, level)
    d.objects.push(o)
    return {kind: 'object' as const, id: o.id}
  })
}

export function duplicateRoom(d: SchoolDesign, roomId: string, level: number): Selection | string {
  const r = d.rooms.find(v => v.id === roomId); if (!r) return 'Room not found.'
  const b = d.buildings.find(v => v.id === r.buildingId)!
  const copy = {...structuredClone(r), id: uid('room'), examRoomId: undefined, codeOverride: undefined, number: nextRoomNumber(d, b.id, Math.max(0, level)), x: r.x + r.width}
  // next free place to the right; buildings with a fixed outline continue below instead
  const taken = () => d.rooms.some(o => o.floorId === copy.floorId && rectsOverlap(o, copy))
  let turn = false
  if (b.fitRooms) while (taken()) copy.x += r.width
  else if (taken() || !rectInBuilding(b, copy)) {
    const spot = findRoomSpot(d, b, levelOf(d, r), r.width, r.depth, {x: r.x + r.width, z: r.z})
    if (!spot) return 'There is no free space on this floor for a copy of ' + r.name + '. Make the building larger or add a floor.'
    copy.x = spot.x; copy.z = spot.z
    // a room across the corridor is turned around, so its door still opens to the corridor
    const door = roomDoor(d, r)?.side
    turn = !!door && door !== spot.doorSide && (door === 'north' || door === 'south') === (spot.doorSide === 'north' || spot.doorSide === 'south')
  }
  const swap = {north: 'south', south: 'north', east: 'west', west: 'east', none: 'none'} as const, k = turn ? -1 : 1
  if (turn) { copy.doorSide = swap[copy.doorSide]; copy.windowSide = swap[copy.windowSide]; copy.doorOffset = 1 - copy.doorOffset }
  copy.name = copy.name.replace(/\d+$/, '') + copy.number
  copy.standard = ''; copy.section = ''
  d.rooms.push(copy)
  d.objects.filter(o => o.roomId === r.id).forEach(o => d.objects.push({...structuredClone(o), id: uid('obj'), x: copy.x + (o.x - r.x) * k, z: copy.z + (o.z - r.z) * k, rotation: turn ? (o.rotation + 180) % 360 : o.rotation, roomId: copy.id, benchNumber: undefined}))
  fitBuilding(d, b.id)
  return {kind: 'room', id: copy.id}
}

export function duplicateBuilding(d: SchoolDesign, buildingId: string): Selection | string {
  const b = d.buildings.find(v => v.id === buildingId); if (!b) return 'Building not found.'
  const floorMap = new Map<string, string>()
  const copy: Building = {...structuredClone(b), id: uid('bld'), code: nextBuildingCode(d), x: b.x, z: b.z + b.depth + 8,
    floors: b.floors.map(f => { const id = uid('flr'); floorMap.set(f.id, id); return {...f, id} })}
  copy.name = 'Block ' + copy.code.replace('BLK-', '')
  const dx = copy.x - b.x, dz = copy.z - b.z
  d.buildings.push(copy)
  const roomMap = new Map<string, string>()
  d.rooms.filter(r => r.buildingId === b.id).forEach(r => {
    const id = uid('room'); roomMap.set(r.id, id)
    d.rooms.push({...structuredClone(r), id, buildingId: copy.id, floorId: floorMap.get(r.floorId)!, x: r.x + dx, z: r.z + dz, examRoomId: undefined, codeOverride: undefined, standard: '', section: ''})
  })
  const group = regroup()
  d.objects.filter(o => o.buildingId === b.id).forEach(o => d.objects.push({...structuredClone(o), id: uid('obj'), groupId: group(o.groupId), buildingId: copy.id, floorId: o.floorId ? floorMap.get(o.floorId) : undefined,
    roomId: o.roomId ? roomMap.get(o.roomId) : undefined, x: o.x + dx, z: o.z + dz, benchNumber: undefined}))
  return {kind: 'building', id: copy.id}
}

export function addFloor(d: SchoolDesign, buildingId: string): number {
  const b = d.buildings.find(v => v.id === buildingId); if (!b) return -1
  const top = Math.max(-1, ...b.floors.map(f => f.level)) + 1
  const height = b.floors.find(f => f.level === top - 1)?.height ?? 3.4
  b.floors.push({id: uid('flr'), level: top, name: floorName(top), height})
  return top
}

/** Copies the rooms and furniture of one floor onto a new floor above the building's top floor. */
export function duplicateFloor(d: SchoolDesign, buildingId: string, level: number): number | string {
  const b = d.buildings.find(v => v.id === buildingId); if (!b) return 'Building not found.'
  const src = floorAtLevel(b, level); if (!src) return 'Choose a floor of ' + b.name + ' first.'
  const newLevel = addFloor(d, buildingId)
  const dest = floorAtLevel(b, newLevel)!
  dest.height = src.height
  const roomMap = new Map<string, string>()
  d.rooms.filter(r => r.floorId === src.id).forEach(r => {
    const id = uid('room'); roomMap.set(r.id, id)
    const num = /^\d+$/.test(r.number) ? String(Number(r.number) + (newLevel - level) * 100) : r.number + '-' + newLevel
    d.rooms.push({...structuredClone(r), id, floorId: dest.id, number: num, name: r.name.replace(r.number, num), examRoomId: undefined, codeOverride: undefined, standard: '', section: ''})
  })
  // the staircase and lift of the building are continued by themselves (see campus.ts)
  const group = regroup(), own = (o: DesignObject) => !!o.groupId && (o.groupId.startsWith('stairs') || o.groupId.startsWith('lift'))
  d.objects.filter(o => o.floorId === src.id && !own(o) && o.role !== 'entrance').forEach(o => d.objects.push({...structuredClone(o), id: uid('obj'), groupId: group(o.groupId), floorId: dest.id, roomId: o.roomId ? roomMap.get(o.roomId) : undefined, benchNumber: undefined}))
  return newLevel
}

export function removeTopFloor(d: SchoolDesign, buildingId: string): string {
  const b = d.buildings.find(v => v.id === buildingId); if (!b) return 'Building not found.'
  if (b.floors.length <= 1) return 'A building needs at least one floor.'
  const top = b.floors.reduce((m, f) => f.level > m.level ? f : m)
  const rooms = d.rooms.filter(r => r.floorId === top.id)
  d.rooms = d.rooms.filter(r => r.floorId !== top.id)
  d.objects = d.objects.filter(o => o.floorId !== top.id)
  b.floors = b.floors.filter(f => f.id !== top.id)
  const linked = rooms.filter(r => r.examRoomId).length
  d.ignoredExamRoomIds = [...new Set([...(d.ignoredExamRoomIds ?? []), ...rooms.map(r => r.examRoomId).filter((x): x is string => !!x)])]
  return top.name + ' removed.' + (linked ? ' ' + linked + ' linked exam room record(s) were kept in the database.' : '')
}

export function rotateBuilding90(d: SchoolDesign, buildingId: string) {
  const b = d.buildings.find(v => v.id === buildingId); if (!b) return
  const turn = (x: number, z: number) => ({x: b.x - (z - b.z), z: b.z + (x - b.x)})
  ;[b.width, b.depth] = [b.depth, b.width]
  if (b.blocks) b.blocks = b.blocks.map(k => ({x0: 1 - k.z1, x1: 1 - k.z0, z0: k.x0, z1: k.x1}))
  const sideTurn = {north: 'east', east: 'south', south: 'west', west: 'north'} as const
  // along east and west walls the direction of counting turns too
  if (b.entranceSide === 'east' || b.entranceSide === 'west') b.entranceOffset = 1 - b.entranceOffset
  b.entranceSide = sideTurn[b.entranceSide]
  if (b.sideFinish) b.sideFinish = Object.fromEntries(Object.entries(b.sideFinish).map(([s, v]) => [sideTurn[s as keyof typeof sideTurn], v]))
  d.rooms.filter(r => r.buildingId === b.id).forEach(r => {
    const p = turn(r.x, r.z); r.x = p.x; r.z = p.z;[r.width, r.depth] = [r.depth, r.width]
    if (r.doorSide === 'east' || r.doorSide === 'west') r.doorOffset = 1 - r.doorOffset
    if (r.doorSide !== 'none') r.doorSide = sideTurn[r.doorSide]; if (r.windowSide !== 'none') r.windowSide = sideTurn[r.windowSide]
  })
  d.objects.filter(o => o.buildingId === b.id).forEach(o => { const p = turn(o.x, o.z); o.x = p.x; o.z = p.z; o.rotation = (o.rotation - 90) % 360 })
}

export function autoBenches(d: SchoolDesign, roomId: string, asset: 'bench2' | 'bench3' | 'desk_single', rows?: number, cols?: number): number {
  const room = d.rooms.find(r => r.id === roomId); if (!room) return 0
  d.objects = d.objects.filter(o => !(o.roomId === roomId && (o.asset === 'bench2' || o.asset === 'bench3' || o.asset === 'desk_single')))
  const benches = benchGrid(room, asset, {rows, cols})
  d.objects.push(...benches)
  markRoomCustomized(d, roomId)
  return benches.length
}

export function furnishRoom(d: SchoolDesign, roomId: string, bench: 'bench2' | 'bench3' | 'desk_single') {
  const room = d.rooms.find(r => r.id === roomId); if (!room) return
  d.objects = d.objects.filter(o => o.roomId !== roomId)
  d.objects.push(...furnishClassroom(room, bench))
  markRoomCustomized(d, roomId)
}

export function alignObjects(d: SchoolDesign, ids: string[], how: 'left' | 'centerX' | 'right' | 'top' | 'centerZ' | 'bottom' | 'distributeX' | 'distributeZ') {
  const objs = d.objects.filter(o => ids.includes(o.id))
  if (objs.length < 2) return
  const fps = objs.map(o => ({o, f: objectFootprint(o)}))
  const minX = Math.min(...fps.map(p => p.f.x - p.f.width / 2)), maxX = Math.max(...fps.map(p => p.f.x + p.f.width / 2))
  const minZ = Math.min(...fps.map(p => p.f.z - p.f.depth / 2)), maxZ = Math.max(...fps.map(p => p.f.z + p.f.depth / 2))
  for (const {o, f} of fps) {
    if (how === 'left') o.x = minX + f.width / 2
    if (how === 'right') o.x = maxX - f.width / 2
    if (how === 'centerX') o.x = (minX + maxX) / 2
    if (how === 'top') o.z = minZ + f.depth / 2
    if (how === 'bottom') o.z = maxZ - f.depth / 2
    if (how === 'centerZ') o.z = (minZ + maxZ) / 2
  }
  if (how === 'distributeX' || how === 'distributeZ') {
    const key = how === 'distributeX' ? 'x' : 'z'
    const sorted = [...objs].sort((a, b) => a[key] - b[key])
    const first = sorted[0][key], last = sorted[sorted.length - 1][key]
    sorted.forEach((o, i) => { o[key] = first + (last - first) * i / (sorted.length - 1) })
  }
  objs.forEach(o => markRoomCustomized(d, o.roomId))
}

/** Arrange the selected objects in a grid of rows. */
export function arrangeRows(d: SchoolDesign, ids: string[], perRow: number, gapX: number, gapZ: number) {
  const objs = d.objects.filter(o => ids.includes(o.id)).sort((a, b) => a.z - b.z || a.x - b.x)
  if (!objs.length) return
  const x0 = Math.min(...objs.map(o => o.x)), z0 = Math.min(...objs.map(o => o.z))
  objs.forEach((o, i) => { o.x = x0 + (i % perRow) * (o.width + gapX); o.z = z0 + Math.floor(i / perRow) * (o.depth + gapZ); o.rotation = 0 })
  objs.forEach(o => markRoomCustomized(d, o.roomId))
}

// ---------- Classroom master templates ----------

export function saveTemplate(d: SchoolDesign, roomId: string, name: string): string {
  const room = d.rooms.find(r => r.id === roomId); if (!room) return ''
  const objects = d.objects.filter(o => o.roomId === roomId).map(o => {
    const {id: _id, buildingId: _b, floorId: _f, roomId: _r, benchNumber: _n, x, z, ...rest} = o
    return {...rest, fx: (x - room.x) / room.width, fz: (z - room.z) / room.depth}
  })
  const t: RoomTemplate = {id: uid('tpl'), name, version: 1, width: room.width, depth: room.depth, objects, updatedAt: new Date().toISOString()}
  d.templates.push(t)
  room.templateId = t.id; room.templateVersion = 1; room.customized = false
  return t.id
}

/** Replace the template's layout with the furniture of a room (bumps the version). */
export function updateTemplateFromRoom(d: SchoolDesign, templateId: string, roomId: string) {
  const t = d.templates.find(v => v.id === templateId), room = d.rooms.find(r => r.id === roomId)
  if (!t || !room) return
  t.objects = d.objects.filter(o => o.roomId === roomId).map(o => {
    const {id: _id, buildingId: _b, floorId: _f, roomId: _r, benchNumber: _n, x, z, ...rest} = o
    return {...rest, fx: (x - room.x) / room.width, fz: (z - room.z) / room.depth}
  })
  t.width = room.width; t.depth = room.depth; t.version += 1; t.updatedAt = new Date().toISOString()
  room.templateVersion = t.version; room.customized = false
}

export function applyTemplate(d: SchoolDesign, templateId: string, roomIds: string[]) {
  const t = d.templates.find(v => v.id === templateId); if (!t) return 0
  let n = 0
  for (const roomId of roomIds) {
    const room = d.rooms.find(r => r.id === roomId); if (!room) continue
    d.objects = d.objects.filter(o => o.roomId !== roomId)
    t.objects.forEach(src => {
      const {fx, fz, ...rest} = src
      d.objects.push({...structuredClone(rest), id: uid('obj'), x: room.x + fx * room.width, z: room.z + fz * room.depth, buildingId: room.buildingId, floorId: room.floorId, roomId: room.id})
    })
    room.templateId = t.id; room.templateVersion = t.version; room.customized = false
    n++
  }
  return n
}

/** Rooms that would receive a template update: linked, out of date and (unless forced) not customised. */
export function templateTargets(d: SchoolDesign, templateId: string) {
  const t = d.templates.find(v => v.id === templateId)
  const linked = d.rooms.filter(r => r.templateId === templateId)
  return {
    outdated: linked.filter(r => !r.customized && (r.templateVersion ?? 0) < (t?.version ?? 0)),
    customized: linked.filter(r => r.customized),
    current: linked.filter(r => !r.customized && (r.templateVersion ?? 0) >= (t?.version ?? 0)),
  }
}

export const snapPoint = (x: number, z: number, step: number, on: boolean) => ({x: snapTo(x, step, on), z: snapTo(z, step, on)})
export const levelElevation = (d: SchoolDesign, buildingId: string | undefined, level: number) => {
  const b = d.buildings.find(v => v.id === buildingId)
  return b ? elevationAtLevel(b, level) : 0
}
