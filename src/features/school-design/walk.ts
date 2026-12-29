import {containsPoint, elevationAtLevel, floorElevation, objectFootprint, rotateXZ, sideVector, sortedFloors, wallPoint, type Rect} from './geometry'
import {SIDES, cutsWall, facades, isDoor, openingsOnFloor, roomDoor, roomSideHoles, roomWall, sideAxes, wallObjectHoles, type Hole} from './openings'
import {buildingBlocks, entranceOf, insideBuilding} from './footprint'
import {wallSolids} from './wallSolids'
import type {Building, DesignObject, Room, SchoolDesign} from './types'

/**
 * Walking through the design in first person: what blocks a person, what they stand on and where they are.
 * No 3D library here, so the rules can be tested on their own. All values are metres.
 */
export const EYE = 1.62
const BODY = 0.25, HEAD = 1.75, STEP = 0.62, FALL = 22

/** A straight piece of wall: centre line and half its thickness. */
interface Segment { x1: number; z1: number; x2: number; z2: number; half: number }
interface Block { o: DesignObject; base: number; width: number; depth: number }
interface Storey { b?: Building; level: number; base: number; top: number; walls: Segment[]; blocks: Block[] }
interface Ramp { o: DesignObject; base: number; buildingId?: string }
export interface WalkWorld { design: SchoolDesign; storeys: Storey[]; ramps: Ramp[]; decks: Block[]; limit: {x: number; z: number} }
export interface Walker { x: number; z: number; feet: number; fall: number }

const isRamp = (key: string) => key === 'stairs' || key === 'ramp'
/** Low platforms a person steps onto. */
const isDeck = (key: string) => key === 'stage' || key === 'floor_slab' || key === 'corridor'
/** Doors open when someone comes near, gates stand open. */
const isOpen = (key: string) => isDoor(key) || cutsWall(key) || key.endsWith('gate') || key === 'balcony'
/** Trees and poles: only the trunk stops a person. */
const trunk: Record<string, number> = {tree: 0.5, conifer: 0.4, palm: 0.4, street_light: 0.25, flag_pole: 0.4}
/** Walls that reach into the height of a person block the way; lintels above a door do not. */
const blocking = (length: number, height: number, holes: Hole[]) => wallSolids(length, height, holes).filter(s => s.v0 < HEAD && s.v1 > STEP)

function rectWalls(r: Rect, thickness: number, height: number, holesOf: (side: typeof SIDES[number]) => Hole[]): Segment[] {
  return SIDES.flatMap(side => edgeWalls(sideAxes(r, side), thickness, height, holesOf(side)))
}
function edgeWalls(a: ReturnType<typeof sideAxes>, thickness: number, height: number, holes: Hole[]): Segment[] {
    const x = a.start.x + a.nx * thickness / 2, z = a.start.z + a.nz * thickness / 2
    return blocking(a.length, height, holes).map(s => ({x1: x + a.dx * s.u0, z1: z + a.dz * s.u0, x2: x + a.dx * s.u1, z2: z + a.dz * s.u1, half: thickness / 2}))
}
function objectWalls(o: DesignObject, holes: Hole[]): Segment[] {
  const d = rotateXZ(1, 0, o.rotation), x = o.x - d.x * o.width / 2, z = o.z - d.z * o.width / 2
  return blocking(o.width, o.height, holes).map(s => ({x1: x + d.x * s.u0, z1: z + d.z * s.u0, x2: x + d.x * s.u1, z2: z + d.z * s.u1, half: o.depth / 2}))
}

export function walkWorld(d: SchoolDesign): WalkWorld {
  const objects = d.objects.filter(o => !o.hidden), storeys: Storey[] = [], ramps: Ramp[] = [], decks: Block[] = []
  const fill = (s: Storey, list: DesignObject[], openings: DesignObject[]) => list.forEach(o => {
    if (isRamp(o.asset)) { ramps.push({o, base: s.base, buildingId: s.b?.id}); return }
    if (o.asset === 'wall') { s.walls.push(...objectWalls(o, wallObjectHoles(o, openings))); return }
    const size = trunk[o.asset], block = {o, base: s.base + o.y, width: size ?? o.width, depth: size ?? o.depth}
    if (isDeck(o.asset)) { decks.push(block); return }
    if (!isOpen(o.asset) && o.height > 0.15 && o.y < HEAD) s.blocks.push(block)
  })
  for (const b of d.buildings) for (const f of sortedFloors(b)) {
    const openings = openingsOnFloor(d, f.id).filter(o => !o.hidden), base = floorElevation(b, f.id)
    const s: Storey = {b, level: f.level, base, top: base + f.height, blocks: [], walls: facades(b, f, openings).flatMap(e => edgeWalls(e, b.wallThickness, f.height, e.holes))}
    for (const r of d.rooms) if (r.floorId === f.id) s.walls.push(...rectWalls(r, roomWall(r), f.height, side => roomSideHoles(r, side, openings)))
    fill(s, objects.filter(o => o.floorId === f.id), openings)
    storeys.push(s)
  }
  const grounds: Storey = {level: 0, base: 0, top: 4, walls: [], blocks: []}
  fill(grounds, objects.filter(o => !o.floorId), [])
  storeys.push(grounds)
  return {design: d, storeys, ramps, decks, limit: walkLimit(d)}
}

/** Nobody leaves the campus ground. Designs whose buildings stand past its edge stay walkable around those buildings. */
function walkLimit(d: SchoolDesign) {
  const rects = d.buildings.flatMap(buildingBlocks), far = (v: 'x' | 'z', size: 'width' | 'depth') => Math.max(0, ...rects.map(r => Math.abs(r[v]) + r[size] / 2))
  const edge = (half: number, reach: number) => reach > half ? reach + 8 : half - 0.4
  return {x: edge(d.campus.width / 2, far('x', 'width')), z: edge(d.campus.depth / 2, far('z', 'depth'))}
}

const localOf = (x: number, z: number, o: DesignObject) => rotateXZ(x - o.x, z - o.z, -o.rotation)
const on = (x: number, z: number, o: DesignObject, width = o.width, depth = o.depth) => { const l = localOf(x, z, o); return Math.abs(l.x) <= width / 2 && Math.abs(l.z) <= depth / 2 }
const near = (w: WalkWorld, feet: number) => w.storeys.filter(s => feet + 0.5 >= s.base && feet + 0.5 < s.top)

/** Height of a staircase or ramp under a point, or null beside it. Stairs climb towards their own +z. */
function rampHeight(r: Ramp, x: number, z: number): number | null {
  const l = localOf(x, z, r.o)
  if (Math.abs(l.x) > r.o.width / 2 || Math.abs(l.z) > r.o.depth / 2) return null
  return r.base + r.o.y + (l.z / r.o.depth + 0.5) * r.o.height
}
/** The floor above a staircase is open where the staircase comes up. */
export const stairWells = (d: SchoolDesign, b: Building, elevation: number): Rect[] => elevation <= 0 ? [] : d.objects
  .filter(o => o.asset === 'stairs' && !o.hidden && o.buildingId === b.id && Math.abs(floorElevation(b, o.floorId) + o.y + o.height - elevation) < 0.4).map(objectFootprint)

/** Highest surface under a point that a person can stand on from where their feet are now. */
export function groundAt(w: WalkWorld, x: number, z: number, feet: number): number {
  let best = 0
  const consider = (h: number) => { if (h <= feet + STEP && h > best) best = h }
  for (const s of w.storeys) if (s.b && s.base > 0 && s.base <= feet + STEP && insideBuilding(s.b, x, z) && !stairWells(w.design, s.b, s.base).some(r => containsPoint(r, x, z))) consider(s.base)
  for (const r of w.ramps) { const h = rampHeight(r, x, z); if (h !== null) consider(h) }
  for (const p of w.decks) if (on(x, z, p.o)) consider(p.base + p.o.height)
  return best
}

/** Moves a point out of every wall and piece of furniture it touches. */
function pushOut(w: WalkWorld, x: number, z: number, feet: number) {
  let hit = false
  const storeys = near(w, feet)
  for (let pass = 0; pass < 3; pass++) {
    let moved = false
    for (const s of storeys) {
      for (const q of s.walls) {
        const dx = q.x2 - q.x1, dz = q.z2 - q.z1, t = Math.max(0, Math.min(1, ((x - q.x1) * dx + (z - q.z1) * dz) / (dx * dx + dz * dz || 1)))
        const px = x - q.x1 - t * dx, pz = z - q.z1 - t * dz, dist = Math.hypot(px, pz), need = BODY + q.half
        if (dist >= need - 1e-6) continue
        const len = Math.hypot(dx, dz) || 1, nx = dist > 1e-6 ? px / dist : -dz / len, nz = dist > 1e-6 ? pz / dist : dx / len
        x += nx * (need - dist); z += nz * (need - dist); moved = true
      }
      for (const k of s.blocks) {
        if (k.base + k.o.height <= feet + 0.15 || k.base >= feet + HEAD) continue
        const l = localOf(x, z, k.o), hx = k.width / 2, hz = k.depth / 2, cx = Math.max(-hx, Math.min(hx, l.x)), cz = Math.max(-hz, Math.min(hz, l.z))
        let ox = 0, oz = 0
        if (cx === l.x && cz === l.z) { if (hx - Math.abs(l.x) < hz - Math.abs(l.z)) ox = Math.sign(l.x || 1) * (hx + BODY) - l.x; else oz = Math.sign(l.z || 1) * (hz + BODY) - l.z }
        else { const px = l.x - cx, pz = l.z - cz, dist = Math.hypot(px, pz); if (dist >= BODY - 1e-6) continue; ox = px / dist * (BODY - dist); oz = pz / dist * (BODY - dist) }
        const v = rotateXZ(ox, oz, k.o.rotation); x += v.x; z += v.z; moved = true
      }
    }
    if (!moved) break
    hit = true
  }
  return {x, z, hit}
}
/** Under a staircase there may be too little room to stand. */
const underStairs = (w: WalkWorld, x: number, z: number, feet: number) => w.ramps.some(r => { const h = rampHeight(r, x, z); return h !== null && h > feet + STEP && h < feet + HEAD })
const free = (w: WalkWorld, x: number, z: number, feet: number) => { const p = pushOut(w, x, z, feet); return !p.hit && !underStairs(w, x, z, feet) }

/** One step of walking: dx, dz in metres, dt in seconds. People slide along walls instead of sticking to them. */
export function walkStep(w: WalkWorld, at: Walker, dx: number, dz: number, dt: number): Walker {
  let {x, z, feet, fall} = at
  // short steps, so nobody passes through a thin wall
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.12))
  for (let i = 0; i < n; i++) {
    const p = pushOut(w, x + dx / n, z + dz / n, feet)
    // squeezed between two things: stay
    if (p.hit && !free(w, p.x, p.z, feet) || underStairs(w, p.x, p.z, feet)) break
    x = Math.max(-w.limit.x, Math.min(w.limit.x, p.x)); z = Math.max(-w.limit.z, Math.min(w.limit.z, p.z))
    const g = groundAt(w, x, z, feet)
    if (g > feet) { feet = g; fall = 0 }
  }
  const g = groundAt(w, x, z, feet)
  if (feet > g + 1e-4) {
    // walking down stairs keeps contact; a real drop falls
    if (feet - g < 0.3) { feet = g; fall = 0 } else { fall += FALL * dt; feet = Math.max(g, feet - fall * dt); if (feet === g) fall = 0 }
  }
  return {x, z, feet, fall}
}

/** The building, floor and room a person stands in. */
export function whereIs(d: SchoolDesign, x: number, z: number, feet: number): {b?: Building; level: number; room?: Room} {
  const b = d.buildings.find(k => insideBuilding(k, x, z))
  if (!b) return {level: 0}
  const f = sortedFloors(b).filter(k => elevationAtLevel(b, k.level) <= feet + 0.5).pop()
  return {b, level: f?.level ?? 0, room: d.rooms.find(r => r.floorId === f?.id && containsPoint(r, x, z))}
}
/** True when no wall stands between two points on the floor of the first one. */
export function clearView(w: WalkWorld, feet: number, x1: number, z1: number, x2: number, z2: number): boolean {
  const side = (ax: number, az: number, bx: number, bz: number, px: number, pz: number) => (bx - ax) * (pz - az) - (bz - az) * (px - ax)
  // cameras hang on walls, so the last bit of the way does not count
  const len = Math.hypot(x2 - x1, z2 - z1), k = len > 0.5 ? (len - 0.45) / len : 0, ex = x1 + (x2 - x1) * k, ez = z1 + (z2 - z1) * k
  return !near(w, feet).some(s => s.walls.some(q => side(x1, z1, ex, ez, q.x1, q.z1) * side(x1, z1, ex, ez, q.x2, q.z2) < 0 && side(q.x1, q.z1, q.x2, q.z2, x1, z1) * side(q.x1, q.z1, q.x2, q.z2, ex, ez) < 0))
}

// ---------- where a walk starts ----------

export interface WalkStart { x: number; z: number; feet: number; yaw: number }
/** Direction to look, in radians, to face from one point to another. 0 = up on the plan. */
export const yawTo = (x: number, z: number, tx: number, tz: number) => Math.atan2(x - tx, z - tz)

/** Inside a room, just past its door, looking in. */
export function startInRoom(w: WalkWorld, r: Room): WalkStart {
  const b = w.design.buildings.find(k => k.id === r.buildingId), feet = floorElevation(b, r.floorId), door = roomDoor(w.design, r)
  const from = door ? (() => { const p = wallPoint(r, door.side, door.offset), [nx, nz] = sideVector(door.side); return {x: p.x - nx * 0.9, z: p.z - nz * 0.9} })() : {x: r.x, z: r.z + r.depth / 2 - 1}
  let best: {x: number; z: number; dist: number} | null = null
  const hx = r.width / 2 - 0.5, hz = r.depth / 2 - 0.5
  for (let x = r.x - hx; x <= r.x + hx + 1e-6; x += 0.25) for (let z = r.z - hz; z <= r.z + hz + 1e-6; z += 0.25) {
    const dist = Math.hypot(x - from.x, z - from.z)
    if ((!best || dist < best.dist) && free(w, x, z, feet)) best = {x, z, dist}
  }
  const p = best ?? {x: r.x, z: r.z}
  return {x: p.x, z: p.z, feet, yaw: Math.hypot(p.x - r.x, p.z - r.z) < 0.3 ? 0 : yawTo(p.x, p.z, r.x, r.z)}
}
/** Outside the main entrance of a building, looking at it. */
export function startAtEntrance(w: WalkWorld, b?: Building): WalkStart {
  if (!b) return {x: 0, z: w.design.campus.depth / 4, feet: 0, yaw: 0}
  const p = entranceOf(b), [nx, nz] = sideVector(b.entranceSide)
  for (let d = 7; d > 0.5; d -= 0.5) if (free(w, p.x + nx * d, p.z + nz * d, 0)) return {x: p.x + nx * d, z: p.z + nz * d, feet: 0, yaw: yawTo(nx, nz, 0, 0)}
  return {x: p.x + nx * 7, z: p.z + nz * 7, feet: 0, yaw: yawTo(nx, nz, 0, 0)}
}
/** The chosen room, else a room on the floor that is open, else the main entrance. */
export function startOf(w: WalkWorld, level: number, selected: {id: string}[]): WalkStart {
  const d = w.design, ids = new Set(selected.map(s => s.id))
  const room = d.rooms.find(r => ids.has(r.id)) ?? d.rooms.find(r => d.objects.some(o => ids.has(o.id) && o.roomId === r.id))
    ?? (level > 0 ? d.rooms.find(r => d.buildings.some(b => b.floors.some(f => f.id === r.floorId && f.level === level))) : undefined)
  return room ? startInRoom(w, room) : startAtEntrance(w, d.buildings.find(b => ids.has(b.id)) ?? d.buildings[0])
}
