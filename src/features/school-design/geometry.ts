import {insideBuilding} from './footprint'
import type {Building, DesignObject, Floor, Room, RoomType, SchoolDesign, Side} from './types'

export const uid = (prefix = 'id') => prefix + '-' + Math.random().toString(36).slice(2, 10)

export const snapTo = (value: number, step: number, enabled = true) =>
  enabled && step > 0 ? Math.round(value / step) * step : Math.round(value * 1000) / 1000

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

const FLOOR_CODES = ['GF', 'FF', 'SF', 'TF']
export const floorCode = (level: number) => FLOOR_CODES[level] ?? level + 'F'
const FLOOR_NAMES = ['Ground Floor', 'First Floor', 'Second Floor', 'Third Floor', 'Fourth Floor', 'Fifth Floor']
export const floorName = (level: number) => FLOOR_NAMES[level] ?? 'Floor ' + level

export const ROOM_TYPES: {value: RoomType; label: string; exam: boolean; color: string}[] = [
  {value: 'classroom', label: 'Classroom', exam: true, color: '#F3E8D2'},
  {value: 'laboratory', label: 'Laboratory', exam: true, color: '#DCEFE9'},
  {value: 'computer_lab', label: 'Computer Lab', exam: true, color: '#DCE7F5'},
  {value: 'library', label: 'Library', exam: false, color: '#EEE3F3'},
  {value: 'staff_room', label: 'Staff Room', exam: false, color: '#F5E1DC'},
  {value: 'principal_room', label: 'Principal Room', exam: false, color: '#F7DDC4'},
  {value: 'office', label: 'Office', exam: false, color: '#E6E6DD'},
  {value: 'exam_hall', label: 'Examination Hall', exam: true, color: '#F8E6B8'},
  {value: 'auditorium', label: 'Auditorium', exam: true, color: '#E9DCCF'},
  {value: 'storage', label: 'Storage Room', exam: false, color: '#DCDCD6'},
  {value: 'meeting_room', label: 'Meeting Room', exam: false, color: '#DFE6EE'},
  {value: 'washroom', label: 'Washroom', exam: false, color: '#D8EAF0'},
]
export const roomTypeLabel = (t: RoomType) => ROOM_TYPES.find(r => r.value === t)?.label ?? t
export const roomTypeCanHostExams = (t: RoomType) => ROOM_TYPES.find(r => r.value === t)?.exam ?? false

export const sortedFloors = (b: Building) => [...b.floors].sort((a, c) => a.level - c.level)

/** Elevation (metres) of the top of the slab of a floor. */
export function floorElevation(b: Building | undefined, floorId: string | undefined): number {
  if (!b || !floorId) return 0
  let y = 0
  for (const f of sortedFloors(b)) {
    if (f.id === floorId) return y
    y += f.height
  }
  return 0
}
export const elevationAtLevel = (b: Building, level: number) => {
  let y = 0
  for (const f of sortedFloors(b)) { if (f.level >= level) break; y += f.height }
  return y
}
export const buildingHeight = (b: Building) => b.floors.reduce((s, f) => s + f.height, 0)
export const floorById = (b: Building | undefined, id: string | undefined): Floor | undefined => b?.floors.find(f => f.id === id)
export const floorAtLevel = (b: Building | undefined, level: number) => b?.floors.find(f => f.level === level)

export function levelOf(design: SchoolDesign, item: {buildingId?: string; floorId?: string}): number {
  const b = design.buildings.find(x => x.id === item.buildingId)
  return floorById(b, item.floorId)?.level ?? 0
}

export interface Rect { x: number; z: number; width: number; depth: number }
export const containsPoint = (r: Rect, x: number, z: number, pad = 0) =>
  Math.abs(x - r.x) <= r.width / 2 + pad && Math.abs(z - r.z) <= r.depth / 2 + pad
export const containsRect = (outer: Rect, inner: Rect, tol = 0.01) =>
  inner.x - inner.width / 2 >= outer.x - outer.width / 2 - tol &&
  inner.x + inner.width / 2 <= outer.x + outer.width / 2 + tol &&
  inner.z - inner.depth / 2 >= outer.z - outer.depth / 2 - tol &&
  inner.z + inner.depth / 2 <= outer.z + outer.depth / 2 + tol
export const rectsOverlap = (a: Rect, b: Rect, tol = 0.02) =>
  Math.abs(a.x - b.x) < (a.width + b.width) / 2 - tol && Math.abs(a.z - b.z) < (a.depth + b.depth) / 2 - tol

/** What is left of a rectangle after cutting other rectangles out of it. */
export function cutRect(r: Rect, cuts: Rect[]): Rect[] {
  let parts: Rect[] = [{x: r.x, z: r.z, width: r.width, depth: r.depth}]
  for (const c of cuts) parts = parts.flatMap(p => {
    if (!rectsOverlap(p, c, 0)) return [p]
    const x0 = p.x - p.width / 2, x1 = p.x + p.width / 2, z0 = p.z - p.depth / 2, z1 = p.z + p.depth / 2
    const a0 = Math.max(x0, c.x - c.width / 2), a1 = Math.min(x1, c.x + c.width / 2), b0 = Math.max(z0, c.z - c.depth / 2), b1 = Math.min(z1, c.z + c.depth / 2)
    return [[x0, x1, z0, b0], [x0, x1, b1, z1], [x0, a0, b0, b1], [a1, x1, b0, b1]].filter(([p0, p1, q0, q1]) => p1 - p0 > 0.01 && q1 - q0 > 0.01)
      .map(([p0, p1, q0, q1]) => ({x: (p0 + p1) / 2, z: (q0 + q1) / 2, width: p1 - p0, depth: q1 - q0}))
  })
  return parts
}

/** Axis-aligned footprint of a rotated object. */
export function objectFootprint(o: DesignObject): Rect {
  const r = ((o.rotation % 180) + 180) % 180
  const swap = Math.abs(r - 90) < 1
  return {x: o.x, z: o.z, width: swap ? o.depth : o.width, depth: swap ? o.width : o.depth}
}

export function roomCode(design: SchoolDesign, room: Room): string {
  if (room.codeOverride?.trim()) return room.codeOverride.trim()
  const b = design.buildings.find(x => x.id === room.buildingId)
  const f = floorById(b, room.floorId)
  return [b?.code || 'BLK', floorCode(f?.level ?? 0), room.number || '?'].join('-')
}

export function nextRoomNumber(design: SchoolDesign, buildingId: string, level: number): string {
  const b = design.buildings.find(x => x.id === buildingId)
  const floor = floorAtLevel(b, level)
  const used = new Set(design.rooms.filter(r => r.buildingId === buildingId && r.floorId === floor?.id).map(r => r.number))
  for (let n = 1; n < 500; n++) {
    const num = String((level + 1) * 100 + n)
    if (!used.has(num)) return num
  }
  return String(Date.now() % 10000)
}

export function nextBuildingCode(design: SchoolDesign): string {
  const used = new Set(design.buildings.map(b => b.code))
  for (let i = 0; i < 26; i++) {
    const code = 'BLK-' + String.fromCharCode(65 + i)
    if (!used.has(code)) return code
  }
  return 'BLK-' + (design.buildings.length + 1)
}

/** Which building / floor / room an object at (x,z) on a level belongs to. */
export function locate(design: SchoolDesign, x: number, z: number, level: number): {buildingId?: string; floorId?: string; roomId?: string} {
  for (const b of design.buildings) {
    if (!insideBuilding(b, x, z)) continue
    const floor = floorAtLevel(b, level) ?? floorAtLevel(b, 0)
    if (!floor) continue
    const room = design.rooms.find(r => r.buildingId === b.id && r.floorId === floor.id && containsPoint(r, x, z))
    return {buildingId: b.id, floorId: floor.id, roomId: room?.id}
  }
  return {}
}

/** Local seat positions along a bench (metres from the bench centre, before rotation). */
export function seatOffsets(o: DesignObject): number[] {
  const n = Math.max(1, o.seats ?? 1)
  return Array.from({length: n}, (_, i) => (i + 0.5) / n * o.width - o.width / 2)
}

export const rotateXZ = (x: number, z: number, deg: number) => {
  const a = -deg * Math.PI / 180
  return {x: x * Math.cos(a) - z * Math.sin(a), z: x * Math.sin(a) + z * Math.cos(a)}
}

export const sideVector = (s: Side) => ({north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0]}[s])

/** Point on the wall of a rect for a side and offset fraction (0..1, left to right looking at it from outside). */
export function wallPoint(r: Rect, side: Side, offset: number) {
  const t = clamp(offset, 0, 1)
  switch (side) {
    case 'north': return {x: r.x - r.width / 2 + t * r.width, z: r.z - r.depth / 2}
    case 'south': return {x: r.x - r.width / 2 + t * r.width, z: r.z + r.depth / 2}
    case 'east': return {x: r.x + r.width / 2, z: r.z - r.depth / 2 + t * r.depth}
    default: return {x: r.x - r.width / 2, z: r.z - r.depth / 2 + t * r.depth}
  }
}
