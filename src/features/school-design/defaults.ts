import {assetOf} from './assets'
import {floorName, nextBuildingCode, ROOM_TYPES, uid} from './geometry'
import type {Building, DesignObject, Room, RoomType, SchoolDesign, WingSide} from './types'

export const DESIGN_SCHEMA = 1 as const

export function newDesign(name = 'School campus'): SchoolDesign {
  return {
    schemaVersion: DESIGN_SCHEMA,
    name,
    campus: {id: uid('campus'), name, width: 160, depth: 120, groundColor: '#8DB071'},
    buildings: [],
    rooms: [],
    objects: [],
    templates: [],
    updatedAt: new Date().toISOString(),
  }
}

export function makeBuilding(design: SchoolDesign, x: number, z: number, width = 30, depth = 14, floors = 1): Building {
  const code = nextBuildingCode(design)
  return {
    id: uid('bld'), name: 'Block ' + code.replace('BLK-', ''), code, wing: 'North Side', x, z, width, depth,
    wallThickness: 0.25, color: '#EAD9BB', roofColor: '#B3AA9C',
    floors: Array.from({length: floors}, (_, level) => ({id: uid('flr'), level, name: floorName(level), height: 3.4})),
    entranceSide: 'south', entranceOffset: 0.5,
  }
}

export function makeRoom(design: SchoolDesign, b: Building, floorId: string, number: string, type: RoomType, x: number, z: number, width: number, depth: number): Room {
  const t = ROOM_TYPES.find(r => r.value === type)
  return {
    id: uid('room'), buildingId: b.id, floorId, number, name: (t?.label ?? 'Room') + ' ' + number, type, x, z, width, depth,
    doorSide: 'south', doorOffset: 0.85, windowSide: 'north', floorMaterial: type === 'library' || type === 'principal_room' ? 'wood' : 'tiles',
    wallColor: t?.color ?? '#F3E8D2', standard: '', section: '', examAvailable: t?.exam ?? false,
  }
}

export function makeObject(asset: string, x: number, z: number, patch: Partial<DesignObject> = {}): DesignObject {
  const a = assetOf(asset)
  return {
    id: uid('obj'), asset, name: a.label, x, z, y: a.y ?? 0, rotation: 0, width: a.w, depth: a.d, height: a.h,
    color: a.color, seats: a.seats, ...patch,
  }
}

/**
 * Lay out benches in rows facing the board (north wall).
 * Leaves a 2.2 m teaching zone at the front, 0.6 m side aisles and an aisle between columns.
 */
export function benchGrid(room: Room, asset: 'bench2' | 'bench3' | 'desk_single', opts: {rows?: number; cols?: number; aisle?: number; rowGap?: number} = {}): DesignObject[] {
  const a = assetOf(asset)
  const aisle = opts.aisle ?? 0.6, rowGap = opts.rowGap ?? 0.45
  const usableW = room.width - 1.2, usableD = room.depth - 2.2 - 0.6
  const maxCols = Math.max(1, Math.floor((usableW + aisle) / (a.w + aisle)))
  const maxRows = Math.max(1, Math.floor((usableD + rowGap) / (a.d + rowGap)))
  const cols = Math.max(1, Math.min(opts.cols ?? maxCols, maxCols)), rows = Math.max(1, Math.min(opts.rows ?? maxRows, maxRows))
  const totalW = cols * a.w + (cols - 1) * aisle
  const startX = room.x - totalW / 2 + a.w / 2
  const startZ = room.z - room.depth / 2 + 2.2 + a.d / 2
  const out: DesignObject[] = []
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    out.push(makeObject(asset, startX + c * (a.w + aisle), startZ + r * (a.d + rowGap), {
      name: a.label + ' R' + (r + 1) + 'C' + (c + 1), buildingId: room.buildingId, floorId: room.floorId, roomId: room.id,
    }))
  }
  return out
}

/** Full classroom furnishing: board, teacher table and chair, benches, fans, lights, dustbin. */
export function furnishClassroom(room: Room, bench: 'bench2' | 'bench3' | 'desk_single' = 'bench2'): DesignObject[] {
  const base = {buildingId: room.buildingId, floorId: room.floorId, roomId: room.id}
  const north = room.z - room.depth / 2
  const objects: DesignObject[] = [
    makeObject('blackboard', room.x, north + 0.12, {...base, width: Math.min(3.6, room.width * 0.5)}),
    makeObject('teacher_table', room.x - Math.min(2.2, room.width * 0.25), north + 1.2, {...base, rotation: 180}),
    makeObject('teacher_chair', room.x - Math.min(2.2, room.width * 0.25), north + 0.6, {...base}),
    ...benchGrid(room, bench),
    makeObject('dustbin', room.x + room.width / 2 - 0.5, north + 0.5, base),
  ]
  const fanCols = room.width > 7 ? 2 : 1, fanRows = room.depth > 7 ? 2 : 1
  for (let c = 0; c < fanCols; c++) for (let r = 0; r < fanRows; r++) {
    const x = room.x - room.width / 2 + (c + 0.5) * room.width / fanCols, z = room.z - room.depth / 2 + (r + 0.5) * room.depth / fanRows
    objects.push(makeObject('ceiling_fan', x, z, base), makeObject('tube_light', x, z + 1.1, base))
  }
  return objects
}

// ---------- Migration of older data ----------

interface LegacyItem { id: string; kind: string; x: number; y: number; w: number; h: number; floor: number; label: string; rotation?: number; capacity?: 2 | 3; height3d?: number; wingSide?: WingSide }
const LEGACY_KIND: Record<string, string> = {
  bench: 'bench2', board: 'blackboard', desk: 'teacher_table', chair: 'chair', stairs: 'stairs', door: 'door', window: 'window', wall: 'wall',
  tree: 'tree', car: 'car', bus: 'school_bus', van: 'van', gate: 'gate', road: 'road', playground: 'playground', parking: 'parking',
  boundary: 'boundary_wall', entrance: 'entrance_plaza', roof: 'roof_slab', fan: 'ceiling_fan', light: 'ceiling_light',
}

/** Converts the old Classroom Designer save (localStorage 'acadamix-school-world'). The old save is left in place. */
export function fromLegacyWorld(raw: unknown, name: string): SchoolDesign | null {
  const data = raw as {items?: LegacyItem[]} | null
  if (!data || !Array.isArray(data.items) || !data.items.length) return null
  const design = newDesign(name)
  const toWorld = (i: LegacyItem) => ({x: i.x / 50 - 12 + i.w / 100, z: i.y / 50 - 7 + i.h / 100, width: i.w / 50, depth: i.h / 50})
  const blocks = data.items.filter(i => i.kind === 'block')
  const keyOf = (i: LegacyItem) => [Math.round(i.x), Math.round(i.y), Math.round(i.w), Math.round(i.h)].join(':')
  const groups = new Map<string, LegacyItem[]>()
  blocks.forEach(b => groups.set(keyOf(b), [...(groups.get(keyOf(b)) ?? []), b]))
  for (const list of groups.values()) {
    const w = toWorld(list[0])
    const levels = Math.max(1, ...list.map(i => i.floor + 1))
    const b = makeBuilding(design, w.x, w.z, Math.max(4, w.width), Math.max(4, w.depth), levels)
    b.name = list[0].label?.replace(/ · Floor \d+$/, '') || b.name
    b.wing = list[0].wingSide ?? 'North Side'
    design.buildings.push(b)
  }
  const findBuilding = (x: number, z: number) => design.buildings.find(b => Math.abs(x - b.x) <= b.width / 2 && Math.abs(z - b.z) <= b.depth / 2)
  let fallback: Building | undefined
  const ensureBuilding = (x: number, z: number, level: number) => {
    let b = findBuilding(x, z)
    if (!b) {
      if (!fallback) { fallback = makeBuilding(design, x, z, 30, 14, 1); fallback.name = 'Imported block'; design.buildings.push(fallback) }
      b = fallback
    }
    while (b.floors.length <= level) b.floors.push({id: uid('flr'), level: b.floors.length, name: floorName(b.floors.length), height: 3.4})
    return b
  }
  const perFloorCount = new Map<string, number>()
  for (const item of data.items.filter(i => i.kind === 'room')) {
    const w = toWorld(item)
    const b = ensureBuilding(w.x, w.z, item.floor)
    const floor = b.floors.find(f => f.level === item.floor)!
    const key = b.id + floor.id
    const n = (perFloorCount.get(key) ?? 0) + 1
    perFloorCount.set(key, n)
    const room = makeRoom(design, b, floor.id, String((item.floor + 1) * 100 + n), 'classroom', w.x, w.z, Math.max(2, w.width), Math.max(2, w.depth))
    room.name = item.label || room.name
    room.codeOverride = item.label || undefined
    design.rooms.push(room)
  }
  for (const item of data.items) {
    const asset = LEGACY_KIND[item.kind]
    if (!asset || item.kind === 'room' || item.kind === 'block') continue
    const w = toWorld(item)
    const a = assetOf(asset)
    const b = findBuilding(w.x, w.z)
    const floor = b?.floors.find(f => f.level === item.floor)
    const room = floor ? design.rooms.find(r => r.floorId === floor.id && Math.abs(w.x - r.x) <= r.width / 2 && Math.abs(w.z - r.z) <= r.depth / 2) : undefined
    const benchAsset = item.kind === 'bench' && item.capacity === 3 ? 'bench3' : asset
    design.objects.push(makeObject(benchAsset, w.x, w.z, {
      name: item.label || a.label, rotation: item.rotation ?? 0,
      width: item.kind === 'bench' ? assetOf(benchAsset).w : Math.max(0.1, w.width), depth: item.kind === 'bench' ? assetOf(benchAsset).d : Math.max(0.05, w.depth),
      buildingId: b?.id, floorId: floor?.id, roomId: room?.id,
    }))
  }
  return design
}

export interface ExamRoomRow {
  id: string; room_name: string; room_type: string; capacity: number; is_active: boolean; bench_layout: {benchNumber?: number; capacity?: number; x?: number; y?: number; xm?: number; zm?: number; rotation?: number}[] | null
  floor_number: number | null; allotted_standard: string | null; allotted_section: string | null; room_width_ft: number | null; room_length_ft: number | null; wing_side: string | null
}

/**
 * Adds every exam room that the design does not know yet, linked by id so a later sync updates
 * the same row instead of inserting a duplicate. Rooms whose name matches a design room are linked to it.
 */
export function mergeExamRooms(design: SchoolDesign, rows: ExamRoomRow[]): {design: SchoolDesign; linked: number; imported: number} {
  const next: SchoolDesign = structuredClone(design)
  let linked = 0, imported = 0
  const known = new Set([...next.rooms.map(r => r.examRoomId).filter(Boolean), ...(next.ignoredExamRoomIds ?? [])])
  const pending: ExamRoomRow[] = []
  for (const row of rows) {
    if (known.has(row.id)) continue
    const match = next.rooms.find(r => !r.examRoomId && ((r.codeOverride ?? '').trim() === row.room_name || r.name.trim() === row.room_name))
    if (match) { match.examRoomId = row.id; match.codeOverride = row.room_name; linked++; continue }
    pending.push(row)
  }
  if (!pending.length) return {design: next, linked, imported}
  const levels = Math.max(1, ...pending.map(r => Math.max(0, r.floor_number ?? 0) + 1))
  const width = (r: ExamRoomRow) => Math.max(4, Math.min(20, (Number(r.room_width_ft) || 26) * 0.3048))
  const depth = (r: ExamRoomRow) => Math.max(4, Math.min(20, (Number(r.room_length_ft) || 23) * 0.3048))
  const byLevel = new Map<number, ExamRoomRow[]>()
  pending.forEach(r => { const l = Math.max(0, r.floor_number ?? 0); byLevel.set(l, [...(byLevel.get(l) ?? []), r]) })
  const longest = Math.max(...[...byLevel.values()].map(list => list.reduce((s, r) => s + width(r), 0)))
  const maxDepth = Math.max(...pending.map(depth))
  const bWidth = Math.max(16, Math.ceil(longest + 2)), bDepth = Math.ceil(maxDepth + 4)
  const southmost = next.buildings.reduce((m, b) => Math.max(m, b.z + b.depth / 2), -20)
  const b = makeBuilding(next, 0, southmost + 6 + bDepth / 2, bWidth, bDepth, levels)
  b.name = 'Existing exam rooms'
  b.wing = (['North Side', 'South Side', 'East Side', 'West Side'] as WingSide[]).includes(pending[0].wing_side as WingSide) ? pending[0].wing_side as WingSide : 'North Side'
  next.buildings.push(b)
  for (const [level, list] of byLevel) {
    const floor = b.floors.find(f => f.level === level)!
    let cursor = b.x - b.width / 2 + 1
    list.forEach(row => {
      const w = width(row), d = depth(row)
      const type: RoomType = row.room_type === 'lab' ? 'laboratory' : row.room_type === 'computer_lab' ? 'computer_lab' : 'classroom'
      const room = makeRoom(next, b, floor.id, row.room_name, type, cursor + w / 2, b.z - b.depth / 2 + 1 + d / 2, w, d)
      cursor += w
      room.name = 'Room ' + row.room_name
      room.codeOverride = row.room_name
      room.examRoomId = row.id
      room.examAvailable = row.is_active
      room.standard = row.allotted_standard ?? ''
      room.section = row.allotted_section ?? ''
      const benches = Array.isArray(row.bench_layout) ? row.bench_layout : []
      if (!benches.length) room.manualCapacity = row.capacity
      const grid = benchGrid(room, 'bench2')
      benches.forEach((bench, i) => {
        const cap = Number(bench.capacity) === 3 ? 3 : Number(bench.capacity) === 1 ? 1 : 2
        const asset = cap === 3 ? 'bench3' : cap === 1 ? 'desk_single' : 'bench2'
        const a = assetOf(asset)
        let x: number, z: number
        if (typeof bench.xm === 'number' && typeof bench.zm === 'number') { x = room.x + bench.xm; z = room.z + bench.zm }
        else if (grid[i]) { x = grid[i].x; z = grid[i].z }
        else { x = room.x - room.width / 2 + 0.8 + (i % 4) * (a.w + 0.5); z = room.z - room.depth / 2 + 2.4 + Math.floor(i / 4) * (a.d + 0.45) }
        next.objects.push(makeObject(asset, x, z, {buildingId: b.id, floorId: floor.id, roomId: room.id, rotation: bench.rotation ?? 0, benchNumber: Number(bench.benchNumber ?? i + 1), seats: cap}))
      })
      next.rooms.push(room)
      imported++
    })
  }
  return {design: next, linked, imported}
}
