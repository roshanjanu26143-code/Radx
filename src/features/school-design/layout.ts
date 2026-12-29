import {buildingBlocks, buildingEdges, footprintParts, rectInBuilding} from './footprint'
import {floorAtLevel, objectFootprint, rectsOverlap, type Rect} from './geometry'
import type {Building, DesignObject, Room, SchoolDesign, Side} from './types'

/** Free places for rooms, stairs and outside areas. Pure functions, no 3D. */

const grow = (r: Rect, dx: number, dz: number): Rect => ({x: r.x, z: r.z, width: r.width + dx * 2, depth: r.depth + dz * 2})

/** Floor areas a room must stay clear of: other rooms, stairs with the space to step on and off them, lifts and pillars. */
export function occupied(d: SchoolDesign, b: Building, level: number, skipRoom?: string): Rect[] {
  const floor = floorAtLevel(b, level), below = floorAtLevel(b, level - 1)
  const stairs = d.objects.filter(o => o.asset === 'stairs' && o.buildingId === b.id && (o.floorId === floor?.id || o.floorId === below?.id)).map(o => { const f = objectFootprint(o); return Math.abs(o.rotation % 180) === 90 ? grow(f, 1.1, 0.05) : grow(f, 0.05, 1.1) })
  return [...d.rooms.filter(r => r.floorId === floor?.id && r.id !== skipRoom), ...stairs,
    ...d.objects.filter(o => o.asset === 'elevator' && o.buildingId === b.id).map(o => grow(objectFootprint(o), 0.05, 1.1)),
    ...d.objects.filter(o => o.floorId === floor?.id && !o.roomId && ['pillar', 'round_pillar'].includes(o.asset)).map(objectFootprint)]
}
export const roomFree = (d: SchoolDesign, b: Building, level: number, r: Rect, skipRoom?: string) => rectInBuilding(b, grow(r, b.wallThickness - 0.06, b.wallThickness - 0.06), 0.02) && !occupied(d, b, level, skipRoom).some(o => rectsOverlap(o, r, 0.03))

export interface Spot extends Rect { doorSide: Side; windowSide: Side }
/** Clear passage kept between two rows of rooms. */
export const CORRIDOR = 2.4

/**
 * First free place for a room on a floor. Rooms line up along the outside walls and leave a corridor in the middle.
 * `near` prefers the place closest to a point, for a room dropped by hand.
 */
export function findRoomSpot(d: SchoolDesign, b: Building, level: number, width: number, depth: number, near?: {x: number; z: number}, fromEnd = false): Spot | null {
  const t = b.wallThickness, busy = occupied(d, b, level), out: Spot[] = []
  for (const p of buildingBlocks(b).sort((a, c) => c.width * c.depth - a.width * a.depth)) {
    const l = p.x - p.width / 2 + t, r = p.x + p.width / 2 - t, top = p.z - p.depth / 2 + t, bottom = p.z + p.depth / 2 - t, W = r - l, D = bottom - top
    if (W < width - 0.01 || D < depth - 0.01) continue
    const add = (x: number, z: number, doorSide: Side, windowSide: Side) => {
      const q = {x, z, width, depth}
      if (rectInBuilding(b, q, 0.02) && !busy.some(o => rectsOverlap(o, q, 0.03))) out.push({...q, doorSide, windowSide})
    }
    // positions along a wall: the start, then right after every obstacle, then a 0.5 m raster
    const stops = (from: number, to: number, size: number, edges: number[]) => [...new Set([from + size / 2, to - size / 2, ...edges.flatMap(e => [e + size / 2, e - size / 2]), ...Array.from({length: Math.max(0, Math.floor((to - from - size) / 0.5) + 1)}, (_, i) => from + size / 2 + i * 0.5)]
      .filter(v => v >= from + size / 2 - 1e-6 && v <= to - size / 2 + 1e-6).map(v => Math.round(v * 1000) / 1000))].sort((a, c) => a - c)
    if (W >= D || W >= width * 2 + CORRIDOR && D < depth * 2) {
      const xs = stops(l, r, width, busy.flatMap(o => [o.x - o.width / 2, o.x + o.width / 2])), two = D >= depth * 2 + CORRIDOR - 0.6
      xs.forEach(x => add(x, top + depth / 2, 'south', 'north'))
      if (two || near) xs.forEach(x => add(x, bottom - depth / 2, 'north', 'south'))
    } else {
      const zs = stops(top, bottom, depth, busy.flatMap(o => [o.z - o.depth / 2, o.z + o.depth / 2])), two = W >= width * 2 + CORRIDOR - 0.6
      zs.forEach(z => add(l + width / 2, z, 'east', 'west'))
      if (two || near) zs.forEach(z => add(r - width / 2, z, 'west', 'east'))
    }
  }
  if (near) out.sort((a, c) => Math.hypot(a.x - near.x, a.z - near.z) - Math.hypot(c.x - near.x, c.z - near.z))
  return (fromEnd ? out[out.length - 1] : out[0]) ?? null
}

/** Sides of a room that stand against an outside wall. */
export function exteriorSides(d: SchoolDesign, r: Room): Side[] {
  const b = d.buildings.find(x => x.id === r.buildingId); if (!b) return []
  const line: Record<Side, number> = {north: r.z - r.depth / 2, south: r.z + r.depth / 2, west: r.x - r.width / 2, east: r.x + r.width / 2}
  return (Object.keys(line) as Side[]).filter(side => buildingEdges(b).some(e => {
    if (e.side !== side) return false
    const along = side === 'north' || side === 'south', at = along ? e.start.z : e.start.x, from = along ? e.start.x : e.start.z, c = along ? r.x : r.z
    return Math.abs(at - line[side]) < 0.65 && c > from && c < from + e.length
  }))
}

const isGround = (o: DesignObject) => (!o.buildingId || o.role === 'entrance') && !o.hidden
/** Free place on the campus ground, starting from the wished point and going outwards. Roads and lawns count as taken. */
export function findGroundSpot(d: SchoolDesign, width: number, depth: number, want: {x: number; z: number}, gap = 1.5): {x: number; z: number} | null {
  const busy: Rect[] = [...d.buildings.flatMap(b => footprintParts(b).map(p => grow(p, 2, 2))), ...d.objects.filter(o => isGround(o) && o.role !== 'boundary').map(objectFootprint)]
  const hx = d.campus.width / 2 - width / 2 - 1.5, hz = d.campus.depth / 2 - depth / 2 - 1.5
  if (hx < 0 || hz < 0) return null
  let best: {x: number; z: number; score: number} | null = null
  const step = Math.max(1, Math.min(4, Math.min(width, depth) / 4))
  for (let x = -hx; x <= hx + 1e-6; x += step) for (let z = -hz; z <= hz + 1e-6; z += step) {
    const score = Math.hypot(x - want.x, z - want.z)
    if (best && score >= best.score) continue
    const q = {x, z, width: width + gap, depth: depth + gap}
    if (!busy.some(o => rectsOverlap(o, q, 0.02))) best = {x, z, score}
  }
  return best && {x: Math.round(best.x * 10) / 10, z: Math.round(best.z * 10) / 10}
}
