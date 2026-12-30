import {assetOf} from './assets'
import {buildingEdges, entranceOf, type Edge} from './footprint'
import {makeObject} from './defaults'
import {objectFootprint, rotateXZ, wallPoint, type Rect} from './geometry'
import type {Building, DesignObject, Floor, Room, SchoolDesign, Side} from './types'

/**
 * Doors and windows. New rooms get real door / window objects, so each one can be moved, resized or deleted;
 * the walls behind them are cut open in 2D and in 3D. Rooms saved earlier may still use the built-in
 * doorSide / windowSide openings, which `makeOpeningsEditable` turns into objects.
 */

export interface Hole { u0: number; u1: number; v0: number; v1: number; kind: 'door' | 'window' | 'entrance' }

export const SIDES: Side[] = ['north', 'south', 'east', 'west']
const DEFAULT_ROOM_WALL = 0.14
export const roomWall = (r: Pick<Room, 'wallThickness'>) => r.wallThickness ?? DEFAULT_ROOM_WALL

const OPENING_KEYS = new Set(['door', 'double_door', 'sliding_door', 'glass_door', 'window', 'window_plain', 'window_sliding', 'window_tall', 'window_louvre', 'ventilator'])
/** Objects that sit in a wall and cut it open. */
export const cutsWall = (key: string) => OPENING_KEYS.has(key)
export const isDoor = (key: string) => key === 'door' || key === 'double_door' || key === 'sliding_door' || key === 'glass_door'
export const isWindow = (key: string) => key === 'window' || key.startsWith('window_')

/** Along-wall direction and inward normal of one side of a rectangle. u runs left to right / top to bottom. */
export function sideAxes(r: Rect, side: Side) {
  const along = side === 'north' || side === 'south'
  const [nx, nz] = {north: [0, 1], south: [0, -1], east: [-1, 0], west: [1, 0]}[side]
  return {start: wallPoint(r, side, 0), length: along ? r.width : r.depth, dx: along ? 1 : 0, dz: along ? 0 : 1, nx, nz}
}

/** Openings made by door / window objects standing in a wall line. */
function cutsOnLine(objects: DesignObject[], start: {x: number; z: number}, dx: number, dz: number, length: number, reach: number): Hole[] {
  const out: Hole[] = []
  for (const o of objects) {
    if (o.hidden) continue
    const rx = o.x - start.x, rz = o.z - start.z
    if (Math.abs(rx * -dz + rz * dx) > reach) continue
    const w = rotateXZ(1, 0, o.rotation)
    if (Math.abs(w.x * dx + w.z * dz) < 0.95) continue
    const u = rx * dx + rz * dz
    const u0 = Math.max(0, u - o.width / 2), u1 = Math.min(length, u + o.width / 2)
    if (u1 - u0 > 0.05) out.push({u0, u1, v0: o.y < 0.02 ? 0 : o.y, v1: o.y + o.height, kind: 'entrance'})
  }
  return out
}

export const openingsOnFloor = (d: SchoolDesign, floorId: string) => d.objects.filter(o => o.floorId === floorId && cutsWall(o.asset))

/** Built-in openings of a room side (rooms drawn before doors and windows were objects). */
export function builtInRoomHoles(room: Room, side: Side, length: number): Hole[] {
  const holes: Hole[] = []
  if (side === room.doorSide) { const c = Math.min(length - 0.6, Math.max(0.6, room.doorOffset * length)); holes.push({u0: c - 0.5, u1: c + 0.5, v0: 0, v1: 2.1, kind: 'door'}) }
  if (side === room.windowSide) {
    const n = Math.max(1, Math.floor(length / 2.6))
    for (let i = 0; i < n; i++) {
      const c = (i + 0.5) * length / n
      if (holes.some(h => Math.abs(c - (h.u0 + h.u1) / 2) < 1.4)) continue
      holes.push({u0: c - 0.7, u1: c + 0.7, v0: 0.9, v1: 2.1, kind: 'window'})
    }
  }
  return holes
}
export function roomSideHoles(room: Room, side: Side, openings: DesignObject[]): Hole[] {
  const a = sideAxes(room, side), t = roomWall(room)
  const line = {x: a.start.x + a.nx * t / 2, z: a.start.z + a.nz * t / 2}
  return [...builtInRoomHoles(room, side, a.length), ...cutsOnLine(openings, line, a.dx, a.dz, a.length, t / 2 + 0.3)]
}

/** Automatic entrance and windows of one outside wall. Windows that were placed by hand push the automatic ones aside. */
function builtInFacadeHoles(b: Building, floor: Floor, e: Edge, own: Hole[]): Hole[] {
  const holes: Hole[] = [], length = e.length, w = b.windows ?? {}
  if (b.plainWalls) return holes
  if (floor.level === 0 && e.side === b.entranceSide) {
    const at = entranceOf(b)
    if (at.edge.start.x === e.start.x && at.edge.start.z === e.start.z) holes.push({u0: at.u - 1.4, u1: at.u + 1.4, v0: 0, v1: 2.6, kind: 'entrance'})
  }
  const bay = Math.max((w.width ?? 1.6) + 0.3, w.spacing ?? 3.2), bays = Math.floor(length / bay), sill = w.sill ?? 0.9
  const half = w.model === 'ribbon' ? Math.max(0.3, length / Math.max(1, bays) / 2 - 0.12) : (w.width ?? 1.6) / 2
  for (let i = 0; i < bays; i++) {
    const c = (i + 0.5) * length / bays
    if (holes.some(h => h.kind === 'entrance' && c > h.u0 - half - 0.2 && c < h.u1 + half + 0.2)) continue
    if (own.some(h => c + half > h.u0 - 0.6 && c - half < h.u1 + 0.6)) continue
    holes.push({u0: c - half, u1: c + half, v0: sill, v1: Math.min(floor.height - (w.height ? 0.25 : 0.6), w.height ? sill + w.height : 2.2), kind: 'window'})
  }
  return holes
}
export interface Facade extends Edge { holes: Hole[] }
/** Every outside wall of a building on one floor, with the openings in it. */
export function facades(b: Building, floor: Floor, openings: DesignObject[]): Facade[] {
  const t = b.wallThickness
  return buildingEdges(b).map(e => {
    const own = cutsOnLine(openings, {x: e.start.x + e.nx * t / 2, z: e.start.z + e.nz * t / 2}, e.dx, e.dz, e.length, t / 2 + 0.3)
    return {...e, holes: [...builtInFacadeHoles(b, floor, e, own), ...own]}
  })
}
/** Openings cut into a free-standing wall object, measured from its left end. */
export function wallObjectHoles(wall: DesignObject, openings: DesignObject[]): Hole[] {
  const dir = rotateXZ(1, 0, wall.rotation)
  const start = {x: wall.x - dir.x * wall.width / 2, z: wall.z - dir.z * wall.width / 2}
  return cutsOnLine(openings, start, dir.x, dir.z, wall.width, wall.depth / 2 + 0.25)
}

// ---------- turning built-in openings into objects ----------

/** Rotation that makes a door on this side swing into the room. */
const INWARD: Record<Side, number> = {north: 0, south: 180, west: 90, east: 270}

/** Replaces the room's built-in door and windows by door / window objects (mutates the draft). */
export function makeOpeningsEditable(d: SchoolDesign, room: Room): number {
  const base = {buildingId: room.buildingId, floorId: room.floorId, roomId: room.id}
  let n = 0
  for (const side of SIDES) {
    const a = sideAxes(room, side), t = roomWall(room)
    for (const h of builtInRoomHoles(room, side, a.length)) {
      const u = (h.u0 + h.u1) / 2
      d.objects.push(makeObject(h.kind === 'door' ? 'door' : 'window', a.start.x + a.dx * u + a.nx * t / 2, a.start.z + a.dz * u + a.nz * t / 2,
        {...base, width: h.u1 - h.u0, rotation: INWARD[side]}))
      n++
    }
  }
  room.doorSide = 'none'; room.windowSide = 'none'
  return n
}

/** Where the main door of a room is: the built-in one, or the first door object on its walls. */
export function roomDoor(d: SchoolDesign, room: Room): {side: Side; offset: number} | null {
  if (room.doorSide !== 'none') return {side: room.doorSide, offset: room.doorOffset}
  const doors = d.objects.filter(o => o.floorId === room.floorId && isDoor(o.asset) && !o.hidden)
  for (const own of [true, false]) for (const o of doors.filter(x => (x.roomId === room.id) === own)) {
    for (const side of SIDES) {
      const a = sideAxes(room, side)
      const h = roomSideHoles({...room, doorSide: 'none', windowSide: 'none'}, side, [o])[0]
      if (h) return {side, offset: (h.u0 + h.u1) / 2 / a.length}
    }
  }
  return null
}

// ---------- resizing ----------

/** Changes a room's rectangle. Doors, windows and boards stay on their wall; furniture stays where it is. */
export function resizeRoom(d: SchoolDesign, room: Room, next: Rect) {
  const old: Rect = {x: room.x, z: room.z, width: room.width, depth: room.depth}
  for (const o of d.objects) {
    if (o.roomId !== room.id) continue
    let best: {side: Side; dist: number} | null = null
    for (const side of SIDES) {
      const a = sideAxes(old, side)
      const dist = (o.x - a.start.x) * a.nx + (o.z - a.start.z) * a.nz
      const parallel = Math.abs(rotateXZ(1, 0, o.rotation).x * a.dx + rotateXZ(1, 0, o.rotation).z * a.dz) > 0.95
      if (parallel && Math.abs(dist) <= 0.35 && (!best || Math.abs(dist) < Math.abs(best.dist))) best = {side, dist}
    }
    if (!best) continue
    const a = sideAxes(old, best.side), b = sideAxes(next, best.side)
    const f = ((o.x - a.start.x) * a.dx + (o.z - a.start.z) * a.dz) / a.length
    const half = Math.min(o.width / 2, b.length / 2)
    const u = Math.min(b.length - half, Math.max(half, f * b.length))
    o.x = b.start.x + b.dx * u + b.nx * best.dist
    o.z = b.start.z + b.dz * u + b.nz * best.dist
  }
  Object.assign(room, next)
  if (room.templateId) room.customized = true
  fitBuilding(d, room.buildingId)
}

/** Buildings that were started by drawing a room keep hugging their rooms, stairs and walls. */
export function fitBuilding(d: SchoolDesign, buildingId: string) {
  const b = d.buildings.find(x => x.id === buildingId)
  if (!b?.fitRooms || b.blocks?.length) return
  const rects: Rect[] = [...d.rooms.filter(r => r.buildingId === b.id),
    ...d.objects.filter(o => o.buildingId === b.id && !o.roomId && ['stairs', 'elevator', 'wall', 'corridor'].includes(o.asset)).map(objectFootprint)]
  if (!d.rooms.some(r => r.buildingId === b.id)) return
  const t = b.wallThickness
  const x0 = Math.min(...rects.map(r => r.x - r.width / 2)) - t, x1 = Math.max(...rects.map(r => r.x + r.width / 2)) + t
  const z0 = Math.min(...rects.map(r => r.z - r.depth / 2)) - t, z1 = Math.max(...rects.map(r => r.z + r.depth / 2)) + t
  b.x = (x0 + x1) / 2; b.z = (z0 + z1) / 2; b.width = x1 - x0; b.depth = z1 - z0
}

// ---------- bench geometry checks ----------

const corners = (o: {x: number; z: number; width: number; depth: number; rotation: number}) =>
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => { const p = rotateXZ(sx * o.width / 2, sz * o.depth / 2, o.rotation); return {x: o.x + p.x, z: o.z + p.z} })

/** True when two rotated footprints really overlap (separating axis test, 2 cm tolerance). */
export function footprintsOverlap(a: DesignObject, b: DesignObject, tol = 0.02): boolean {
  // too far apart to touch at any angle
  if (Math.hypot(a.x - b.x, a.z - b.z) > (Math.hypot(a.width, a.depth) + Math.hypot(b.width, b.depth)) / 2) return false
  const ca = corners(a), cb = corners(b)
  for (const rot of [a.rotation, a.rotation + 90, b.rotation, b.rotation + 90]) {
    const ax = rotateXZ(1, 0, rot)
    const pa = ca.map(p => p.x * ax.x + p.z * ax.z), pb = cb.map(p => p.x * ax.x + p.z * ax.z)
    if (Math.max(...pa) <= Math.min(...pb) + tol || Math.max(...pb) <= Math.min(...pa) + tol) return false
  }
  return true
}
/** Is the whole footprint inside the room's walls? */
export const footprintInside = (o: DesignObject, r: Rect, tol = 0.05) =>
  corners(o).every(p => Math.abs(p.x - r.x) <= r.width / 2 + tol && Math.abs(p.z - r.z) <= r.depth / 2 + tol)

export const assetLabel = (o: DesignObject) => o.name || assetOf(o.asset).label
