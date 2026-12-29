import {assetOf} from './assets'
import {floorElevation, locate, roomCode} from './geometry'
import {buildingEdges, footprintParts, insideBuilding} from './footprint'
import {cutsWall, roomWall} from './openings'
import type {DesignObject, SchoolDesign} from './types'
import type {DragInfo} from './store'

/**
 * Smart placement for a single object being dragged:
 * doors / windows snap onto the nearest wall, furniture stays inside its room,
 * centres align with neighbours, distances to walls are measured and overlaps are detected.
 */

export const isOpening = (key: string) => cutsWall(key) || key === 'gate' || key === 'side_gate' || assetOf(key).category === 'Doors & Windows'

export const isWallHung = (key: string) => key === 'blackboard' || key === 'whiteboard' || key === 'smartboard' || key === 'notice_board'

/** Objects that take up floor space and should not overlap each other. */
export function isSolid(o: DesignObject): boolean {
  const a = assetOf(o.asset)
  if (a.surface || isOpening(o.asset) || o.hidden) return false
  if (o.asset === 'wall' || o.asset === 'boundary_wall' || o.asset === 'corridor' || o.asset === 'floor_slab' || o.asset === 'ceiling_panel' || o.asset === 'roof_slab') return false
  if (o.y >= 2) return false
  return a.category === 'Blocks' || a.category === 'Furniture' || a.category === 'Vehicles' || a.category === 'Landscape' || a.category === 'Decorations' && !['school_name_board', 'logo_board', 'wall_light'].includes(o.asset) || a.category === 'Stairs' || a.category === 'Campus'
}

/** Half extents of an object's footprint on the ground, after rotation. */
export function halfExtents(o: {width: number; depth: number; rotation: number}) {
  const t = o.rotation * Math.PI / 180, c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t))
  return {hx: (c * o.width + s * o.depth) / 2, hz: (s * o.width + c * o.depth) / 2}
}

interface Segment { x1: number; z1: number; x2: number; z2: number; label: string }

/** Wall centre lines on the floor at (buildingId, floorId), or the campus boundary walls. */
function wallSegments(d: SchoolDesign, buildingId: string | undefined, floorId: string | undefined): Segment[] {
  const out: Segment[] = []
  const rectSides = (x: number, z: number, w: number, dep: number, inset: number, label: string) => {
    const l = x - w / 2 + inset, r = x + w / 2 - inset, t = z - dep / 2 + inset, b = z + dep / 2 - inset
    out.push({x1: l, z1: t, x2: r, z2: t, label}, {x1: l, z1: b, x2: r, z2: b, label}, {x1: l, z1: t, x2: l, z2: b, label}, {x1: r, z1: t, x2: r, z2: b, label})
  }
  const b = d.buildings.find(x => x.id === buildingId)
  if (b) {
    for (const e of buildingEdges(b)) { const x = e.start.x + e.nx * b.wallThickness / 2, z = e.start.z + e.nz * b.wallThickness / 2; out.push({x1: x, z1: z, x2: x + e.dx * e.length, z2: z + e.dz * e.length, label: b.name + ' outer wall'}) }
    d.rooms.filter(r => r.floorId === floorId).forEach(r => rectSides(r.x, r.z, r.width, r.depth, roomWall(r) / 2, roomCode(d, r) + ' wall'))
  }
  d.objects.filter(o => (o.asset === 'wall' || o.asset === 'boundary_wall') && o.floorId === floorId && o.buildingId === buildingId).forEach(o => {
    const t = o.rotation * Math.PI / 180, hx = Math.cos(t) * o.width / 2, hz = -Math.sin(t) * o.width / 2
    out.push({x1: o.x - hx, z1: o.z - hz, x2: o.x + hx, z2: o.z + hz, label: o.name})
  })
  return out
}

function nearestOnSegment(s: Segment, x: number, z: number) {
  const dx = s.x2 - s.x1, dz = s.z2 - s.z1
  const len2 = dx * dx + dz * dz || 1
  const t = Math.max(0, Math.min(1, ((x - s.x1) * dx + (z - s.z1) * dz) / len2))
  const px = s.x1 + dx * t, pz = s.z1 + dz * t
  return {x: px, z: pz, dist: Math.hypot(x - px, z - pz), angle: -Math.atan2(dz, dx) * 180 / Math.PI, t, len: Math.sqrt(len2)}
}

export interface SmartResult { x: number; z: number; rotation?: number; info: DragInfo; blocked: boolean }

export function smartPlace(d: SchoolDesign, o: DesignObject, x: number, z: number, level: number, opts: {smart: boolean; collisions: boolean}): SmartResult {
  const where = locate(d, x, z, Math.max(0, level))
  const b = d.buildings.find(v => v.id === where.buildingId)
  const y = floorElevation(b, where.floorId)
  const info: DragInfo = {y, guides: [], labels: []}
  let rotation: number | undefined
  // a piece of furniture stays in its room unless the cursor is inside another room
  const room = d.rooms.find(r => r.id === where.roomId) ?? d.rooms.find(r => r.id === o.roomId)

  // boards turn to face the room and sit flat against the wall they are dragged to
  function hangOnWall(): boolean {
    const r = room!, w = roomWall(r), edge = w + o.depth / 2
    const gaps = [{d: z - (r.z - r.depth / 2), rot: 0}, {d: r.z + r.depth / 2 - z, rot: 180}, {d: x - (r.x - r.width / 2), rot: 90}, {d: r.x + r.width / 2 - x, rot: 270}].sort((a, c) => a.d - c.d)
    const g = gaps[0]
    if (g.d > 1) return false
    if (g.rot === 0) z = r.z - r.depth / 2 + edge
    if (g.rot === 180) z = r.z + r.depth / 2 - edge
    if (g.rot === 90) x = r.x - r.width / 2 + edge
    if (g.rot === 270) x = r.x + r.width / 2 - edge
    const half = Math.max(0, (g.rot % 180 ? r.depth : r.width) / 2 - w - o.width / 2)
    if (g.rot % 180) z = Math.min(r.z + half, Math.max(r.z - half, z)); else x = Math.min(r.x + half, Math.max(r.x - half, x))
    rotation = g.rot
    info.labels.push({x, z, text: 'On ' + roomCode(d, r) + ' wall'})
    return true
  }

  if (opts.smart && isOpening(o.asset)) {
    // doors and windows sit on the nearest wall line, facing along it
    let best: (ReturnType<typeof nearestOnSegment> & {seg: Segment}) | null = null
    for (const seg of wallSegments(d, where.buildingId, where.floorId)) {
      const n = nearestOnSegment(seg, x, z)
      if (n.dist < 1.5 && (!best || n.dist < best.dist)) best = {...n, seg}
    }
    if (best) {
      // keep the whole opening on the wall when the wall is long enough
      const half = o.width / 2 / best.len
      const t = best.len > o.width ? Math.max(half, Math.min(1 - half, best.t)) : best.t
      x = best.seg.x1 + (best.seg.x2 - best.seg.x1) * t; z = best.seg.z1 + (best.seg.z2 - best.seg.z1) * t
      // keep the side a door swings to
      const along = ((Math.round(best.angle) % 360) + 360) % 360, flipped = (along + 180) % 360
      const turn = (a: number) => Math.abs(((o.rotation - a) % 360 + 540) % 360 - 180)
      rotation = turn(along) <= turn(flipped) ? along : flipped
      info.labels.push({x, z, text: 'On ' + best.seg.label})
    }
  } else if (opts.smart && room && isWallHung(o.asset) && hangOnWall()) {
    // placed by hangOnWall
  } else if (opts.smart && o.asset !== 'wall' && !assetOf(o.asset).surface) {
    const {hx, hz} = halfExtents(o)
    // keep furniture inside its room (or inside the building) instead of in the walls
    const wt = room ? roomWall(room) : 0
    const part = b && footprintParts(b).find(p => insideBuilding(p, x, z, 0.01))
    const box = room ? {l: room.x - room.width / 2 + wt, r: room.x + room.width / 2 - wt, t: room.z - room.depth / 2 + wt, b: room.z + room.depth / 2 - wt}
      : part ? {l: part.x - part.width / 2 + b!.wallThickness, r: part.x + part.width / 2 - b!.wallThickness, t: part.z - part.depth / 2 + b!.wallThickness, b: part.z + part.depth / 2 - b!.wallThickness} : null
    if (box && box.r - box.l > hx * 2 && box.b - box.t > hz * 2) {
      x = Math.min(box.r - hx, Math.max(box.l + hx, x))
      z = Math.min(box.b - hz, Math.max(box.t + hz, z))
    }
    // align centres with nearby objects on the same floor
    const peers = d.objects.filter(p => p.id !== o.id && !p.hidden && p.floorId === where.floorId && p.buildingId === where.buildingId && !assetOf(p.asset).surface && Math.hypot(p.x - x, p.z - z) < 12)
    let ax: DesignObject | null = null, az: DesignObject | null = null
    for (const p of peers) {
      if (Math.abs(p.x - x) < 0.15 && (!ax || Math.abs(p.z - z) < Math.abs(ax.z - z))) ax = p
      if (Math.abs(p.z - z) < 0.15 && (!az || Math.abs(p.x - x) < Math.abs(az.x - x))) az = p
    }
    if (ax) { x = ax.x; info.guides.push({x1: x, z1: ax.z, x2: x, z2: z, kind: 'align'}) }
    if (az) { z = az.z; info.guides.push({x1: az.x, z1: z, x2: x, z2: z, kind: 'align'}) }
    // distance to the nearest wall on each axis
    if (box) {
      const gl = x - hx - box.l, gr = box.r - (x + hx), gt = z - hz - box.t, gb = box.b - (z + hz)
      if (gl <= gr) { info.guides.push({x1: box.l, z1: z, x2: x - hx, z2: z, kind: 'distance'}); info.labels.push({x: (box.l + x - hx) / 2, z, text: gl.toFixed(2) + ' m'}) }
      else { info.guides.push({x1: x + hx, z1: z, x2: box.r, z2: z, kind: 'distance'}); info.labels.push({x: (x + hx + box.r) / 2, z, text: gr.toFixed(2) + ' m'}) }
      if (gt <= gb) { info.guides.push({x1: x, z1: box.t, x2: x, z2: z - hz, kind: 'distance'}); info.labels.push({x, z: (box.t + z - hz) / 2, text: gt.toFixed(2) + ' m'}) }
      else { info.guides.push({x1: x, z1: z + hz, x2: x, z2: box.b, kind: 'distance'}); info.labels.push({x, z: (z + hz + box.b) / 2, text: gb.toFixed(2) + ' m'}) }
    }
  }

  // overlap with other furniture
  let blocked = false
  if (isSolid(o)) {
    const me = {...o, x, z, rotation: rotation ?? o.rotation}
    const {hx, hz} = halfExtents(me)
    const hit = d.objects.find(p => {
      if (p.id === o.id || !isSolid(p) || p.floorId !== where.floorId || p.buildingId !== where.buildingId) return false
      if (o.groupId && p.groupId === o.groupId) return false
      const e = halfExtents(p)
      const overlapY = o.y < p.y + p.height && p.y < o.y + o.height
      return overlapY && Math.abs(p.x - x) < hx + e.hx - 0.02 && Math.abs(p.z - z) < hz + e.hz - 0.02
    })
    if (hit) { info.collision = 'Overlaps ' + hit.name; blocked = opts.collisions }
  }
  return {x, z, rotation, info, blocked}
}
