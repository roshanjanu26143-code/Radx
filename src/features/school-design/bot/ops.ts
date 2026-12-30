import {deleteEntities, duplicateFloor, duplicateRoom} from '../actions'
import {assetOf, isSeatingBench} from '../assets'
import {applyBenches, BENCH_MODELS, modelOf, planBenches, type Arrangement, type BenchModel} from '../benches'
import {addElevator, addEntrance, addFacility, addFloorAbove, addMainRoad, addRoomDoor, addRoomWindows, addStaircase, applyStyle, connectFloors, createBuilding, createRoom, customExterior, EXTERIOR_STYLES, FACILITIES, furnishByType, generateBoundary, removeFloor, reshapeBuilding, roomsOutside, ROOM_SIZE, type Facility} from '../campus'
import {makeObject} from '../defaults'
import {SHAPES} from '../footprint'
import {floorName, levelOf, objectFootprint, rectsOverlap, roomTypeLabel} from '../geometry'
import {findGroundSpot} from '../layout'
import {applyLook, LOOKS} from '../looks'
import {footprintsOverlap, isDoor, isWindow, resizeRoom, roomWall} from '../openings'
import type {BuildingShape, DesignObject, Room, RoomType, RoofType, SchoolDesign, Selection, WallFinish} from '../types'

/** One change the assistant can make. Everything goes through the same functions the toolbox uses. */
export type Op =
  | {k: 'campus'; width: number; depth: number}
  | {k: 'boundary'}
  | {k: 'building'; id: string; name?: string; shape: BuildingShape; width: number; depth: number; floors: number}
  | {k: 'resizeBuilding'; id: string; width?: number; depth?: number; shape?: BuildingShape}
  | {k: 'addFloor'; id: string}
  | {k: 'copyFloor'; id: string; level: number}
  | {k: 'removeFloor'; id: string; level: number}
  | {k: 'stairs' | 'elevator'; id: string}
  | {k: 'room'; id: string; type: RoomType; buildingId?: string; level?: number; width?: number; depth?: number; name?: string}
  | {k: 'copyRoom'; id: string}
  | {k: 'resizeRoom'; id: string; width: number; depth: number}
  | {k: 'benches'; id: string; count: number; seats: number; model: BenchModel; customId?: string; arrangement: Arrangement; replace: boolean}
  | {k: 'furnish' | 'door' | 'windows'; id: string}
  | {k: 'style'; id: string; style: string}
  | {k: 'paint'; id: string; colors: string[]; finish?: WallFinish}
  | {k: 'roof'; id: string; type?: RoofType; color?: string}
  | {k: 'windowStyle'; id: string; model?: 'grid' | 'plain' | 'sliding' | 'tall' | 'ribbon'; frame?: string; glass?: string}
  | {k: 'look'; look: string; targets: Selection[]}
  | {k: 'entrance'; id: string}
  | {k: 'road'}
  | {k: 'facility'; what: Facility}
  | {k: 'place'; asset: string; count: number; roomId?: string}
  | {k: 'rename'; target: Selection; name: string}
  | {k: 'delete'; targets: Selection[]; what: string}
  | {k: 'inspect'}

const byId = <T extends {id: string}>(list: T[], id?: string) => list.find(x => x.id === id)
const nameOf = (d: SchoolDesign, id?: string) => byId(d.buildings, id)?.name ?? byId(d.rooms, id)?.name ?? byId(d.objects, id)?.name ?? 'the new one'
const plural = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's')
export const modelLabel = (m: BenchModel) => (BENCH_MODELS.find(x => x.id === m)?.label ?? 'bench').toLowerCase()

/** What the step does, in the person's words. */
export function titleOf(d: SchoolDesign, o: Op): string {
  switch (o.k) {
    case 'campus': return 'Make the land ' + o.width + ' × ' + o.depth + ' m'
    case 'boundary': return 'Build the compound wall and the main gate'
    case 'building': return 'Create ' + (o.name ?? 'a building') + ': ' + (SHAPES.find(s => s.value === o.shape)?.label ?? o.shape).toLowerCase() + ', ' + o.width + ' × ' + o.depth + ' m, ' + plural(o.floors, 'floor')
    case 'resizeBuilding': return 'Change the ' + (o.shape ? 'shape' : 'size') + ' of ' + nameOf(d, o.id) + (o.shape ? ' to ' + SHAPES.find(s => s.value === o.shape)?.label.toLowerCase() : ' to ' + (o.width ?? byId(d.buildings, o.id)?.width) + ' × ' + (o.depth ?? byId(d.buildings, o.id)?.depth) + ' m')
    case 'addFloor': return 'Add a floor to ' + nameOf(d, o.id)
    case 'copyFloor': return 'Copy the ' + floorName(o.level) + ' of ' + nameOf(d, o.id)
    case 'removeFloor': return 'Remove the ' + floorName(o.level) + ' of ' + nameOf(d, o.id)
    case 'stairs': return 'Connect the floors of ' + nameOf(d, o.id) + ' with a staircase'
    case 'elevator': return 'Add an elevator to ' + nameOf(d, o.id)
    case 'room': return 'Create ' + (o.name ?? 'a ' + roomTypeLabel(o.type).toLowerCase()) + (o.buildingId && byId(d.buildings, o.buildingId) ? ' in ' + nameOf(d, o.buildingId) : '') + (o.level !== undefined ? ', ' + floorName(o.level) : '')
    case 'copyRoom': return 'Copy ' + nameOf(d, o.id)
    case 'resizeRoom': return 'Make ' + nameOf(d, o.id) + ' ' + o.width + ' × ' + o.depth + ' m'
    case 'benches': return (o.replace ? 'Set up ' : 'Add ') + o.count + ' × ' + modelLabel(o.model) + (o.model === 'single' ? '' : ', ' + o.seats + ' students each,') + ' in ' + nameOf(d, o.id)
    case 'furnish': return 'Furnish ' + nameOf(d, o.id)
    case 'door': return 'Add a door to ' + nameOf(d, o.id)
    case 'windows': return 'Add windows to ' + nameOf(d, o.id)
    case 'style': return 'Give ' + nameOf(d, o.id) + ' the look “' + EXTERIOR_STYLES.find(s => s.id === o.style)?.label + '”'
    case 'paint': return 'Change the outside of ' + nameOf(d, o.id)
    case 'roof': return 'Change the roof of ' + nameOf(d, o.id)
    case 'windowStyle': return 'Change the outside windows of ' + nameOf(d, o.id)
    case 'look': return 'Use ' + (LOOKS.find(l => l.id === o.look)?.label.toLowerCase() ?? 'a material') + ' on ' + (o.targets.length === 1 ? nameOf(d, o.targets[0].id) : o.targets.length + ' things')
    case 'entrance': return 'Finish the entrance of ' + nameOf(d, o.id) + ' with a name board and lights'
    case 'road': return 'Lay the road from the gate to the entrance'
    case 'facility': return 'Add: ' + FACILITIES.find(f => f.id === o.what)?.label.toLowerCase()
    case 'place': return 'Add ' + (o.count > 1 ? o.count + ' × ' : '') + assetOf(o.asset).label.toLowerCase() + (o.roomId ? ' in ' + nameOf(d, o.roomId) : '')
    case 'rename': return 'Rename ' + nameOf(d, o.target.id) + ' to ' + o.name
    case 'delete': return 'Delete ' + o.what
    case 'inspect': return 'Check the whole campus'
  }
}

/** Changes the person has to agree to first: anything that deletes, replaces or reshapes finished work. */
export function needsConsent(d: SchoolDesign, o: Op): string | null {
  switch (o.k) {
    case 'delete': return o.targets.length > 1 || o.targets.some(t => t.kind !== 'object') ? 'This deletes ' + o.what + ', with everything inside.' : null
    case 'removeFloor': { const f = byId(d.buildings, o.id)?.floors.find(x => x.level === o.level), n = d.rooms.filter(r => r.floorId === f?.id).length; return 'This removes the ' + floorName(o.level) + ' of ' + nameOf(d, o.id) + (n ? ' with ' + plural(n, 'room') : '') + '.' }
    case 'resizeBuilding': return 'This changes the main dimensions or the shape of ' + nameOf(d, o.id) + '. Rooms stay where they are and could end up outside.'
    case 'benches': { const n = benchesIn(d, o.id).length; return o.replace && n > 1 ? 'This replaces the ' + n + ' benches that stand in ' + nameOf(d, o.id) + '.' : null }
    case 'style': { const b = byId(d.buildings, o.id); return b && customExterior(b) ? 'This replaces the exterior design of ' + b.name + '.' : null }
    default: return null
  }
}

export const benchesIn = (d: SchoolDesign, roomId: string) => d.objects.filter(o => o.roomId === roomId && isSeatingBench(o.asset))
/** A step that finds its work already there is not done again. */
export function alreadyDone(d: SchoolDesign, o: Op): boolean {
  switch (o.k) {
    case 'boundary': return d.objects.some(x => x.role === 'boundary' && x.asset === 'boundary_wall')
    case 'building': return !!byId(d.buildings, o.id)
    case 'room': return !!byId(d.rooms, o.id)
    case 'benches': { const have = benchesIn(d, o.id); return o.replace && have.length === o.count && have.every(b => modelOf(b.asset) === o.model && (o.model === 'single' || (b.seats ?? 1) === o.seats)) }
    case 'campus': return d.campus.width === o.width && d.campus.depth === o.depth
    default: return false
  }
}

export interface Done { note?: string; look?: Selection; campus?: boolean }
const fail = (r: Selection | string | number): r is string => typeof r === 'string'

/** Carries out one step on the design. Returns the reason when it is not possible, and then the design is unchanged. */
export function execute(d: SchoolDesign, o: Op): Done | string {
  const b = 'id' in o ? byId(d.buildings, o.id) : undefined, r = 'id' in o ? byId(d.rooms, o.id) : undefined
  const noB = 'This building is not in the design any more.', noR = 'This room is not in the design any more.'
  switch (o.k) {
    case 'campus': {
      if (!(o.width >= 40 && o.width <= 1000 && o.depth >= 40 && o.depth <= 1000)) return 'The land must be between 40 and 1000 m on each side.'
      if (d.buildings.some(x => Math.abs(x.x) + x.width / 2 > o.width / 2 || Math.abs(x.z) + x.depth / 2 > o.depth / 2)) return 'The buildings would stand outside the smaller land.'
      d.campus.width = o.width; d.campus.depth = o.depth; if (d.objects.some(x => x.role === 'boundary')) generateBoundary(d); return {campus: true}
    }
    case 'boundary': { const n = generateBoundary(d); return {campus: true, note: n - 1 + ' wall sections and the main gate'} }
    case 'building': {
      const res = createBuilding(d, {name: o.name, shape: o.shape, width: o.width, depth: o.depth, floors: o.floors}); if (fail(res)) return res
      const made = byId(d.buildings, res.id)!; made.id = o.id
      return {campus: true, look: {kind: 'building', id: o.id}}
    }
    case 'resizeBuilding': {
      if (!b) return noB
      const w = o.width ?? b.width, dep = o.depth ?? b.depth; if (!(w >= 4 && dep >= 4 && w <= d.campus.width && dep <= d.campus.depth)) return 'That size does not fit on the campus.'
      const old = {...b}, others = d.buildings.filter(x => x.id !== b.id); b.fitRooms = undefined; b.width = w; b.depth = dep
      if (o.shape) reshapeBuilding(b, o.shape)
      if (others.some(x => rectsOverlap(x, b, 0.1)) || Math.abs(b.x) + w / 2 > d.campus.width / 2 || Math.abs(b.z) + dep / 2 > d.campus.depth / 2) { Object.assign(b, old); if (!old.blocks) delete b.blocks; if (!old.shape) delete b.shape; return 'It would run into another building or the edge of the campus. Move it first.' }
      const out = roomsOutside(d, b).length
      return {campus: true, look: {kind: 'building', id: b.id}, note: out ? plural(out, 'room') + ' now stand outside its walls' : undefined}
    }
    case 'addFloor': { if (!b) return noB; if (b.floors.length >= 12) return b.name + ' already has 12 floors.'; addFloorAbove(d, b.id); return {campus: true, look: {kind: 'building', id: b.id}} }
    case 'copyFloor': { if (!b) return noB; const res = duplicateFloor(d, b.id, o.level); if (fail(res)) return res; connectFloors(d, b.id); return {campus: true, look: {kind: 'building', id: b.id}} }
    case 'removeFloor': { if (!b) return noB; if (b.floors.length < 2) return 'A building needs at least one floor.'; removeFloor(d, b.id, o.level); return {campus: true} }
    case 'stairs': case 'elevator': { if (!b) return noB; const res = o.k === 'stairs' ? addStaircase(d, b.id) : addElevator(d, b.id); return fail(res) ? res : {look: res} }
    case 'room': {
      if (!d.buildings.length) return 'There is no building yet.'
      const size = [o.width ?? ROOM_SIZE[o.type][0], o.depth ?? ROOM_SIZE[o.type][1]]; let why = ''
      for (const x of o.buildingId ? d.buildings.filter(k => k.id === o.buildingId) : d.buildings) for (const f of [...x.floors].sort((p, q) => p.level - q.level)) {
        if (o.level !== undefined && f.level !== o.level) continue
        const res = createRoom(d, {buildingId: x.id, level: f.level, type: o.type, width: size[0], depth: size[1], name: o.name})
        if (fail(res)) { why = res; continue }
        byId(d.rooms, res.id)!.id = o.id; d.objects.forEach(k => { if (k.roomId === res.id) k.roomId = o.id })
        return {look: {kind: 'room', id: o.id}, note: nameOf(d, o.id) + ', ' + f.name + ' of ' + x.name}
      }
      return (o.buildingId || d.buildings.length === 1) && why ? why : 'No building has free space for a ' + roomTypeLabel(o.type).toLowerCase() + ' of ' + size[0] + ' × ' + size[1] + ' m' + (o.level !== undefined ? ' on the ' + floorName(o.level) : '') + '. Add a floor or another building.'
    }
    case 'copyRoom': { if (!r) return noR; const res = duplicateRoom(d, r.id, levelOf(d, r)); return fail(res) ? res : {look: res} }
    case 'resizeRoom': {
      if (!r) return noR
      if (!(o.width >= 2 && o.depth >= 2 && o.width <= 60 && o.depth <= 60)) return 'A room can be 2 to 60 m long and wide.'
      const h = byId(d.buildings, r.buildingId), next = {x: r.x, z: r.z, width: o.width, depth: o.depth}, hits = d.rooms.find(x => x.id !== r.id && x.floorId === r.floorId && rectsOverlap(x, next, 0.05))
      if (hits) return 'It would run into ' + hits.name + '. Move one of them first.'
      const old = {x: r.x, z: r.z, width: r.width, depth: r.depth}; resizeRoom(d, r, next)
      if (h && !h.fitRooms && roomsOutside(d, h).some(x => x.id === r.id)) { resizeRoom(d, r, old); return 'It would stand outside ' + h.name + '.' }
      return {look: {kind: 'room', id: r.id}}
    }
    case 'benches': {
      if (!r) return noR
      if (!(o.count >= 1 && o.count <= 200)) return 'Choose between 1 and 200 benches.'
      const plan = planBenches(d, r, o)
      if (!plan.places.length || !plan.fits && o.replace === false && plan.max < o.count) return tooMany(r, o, plan)
      if (!plan.fits) return tooMany(r, o, plan)
      const n = applyBenches(d, r, plan, o.replace).length
      return {look: {kind: 'room', id: r.id}, note: plural(n, 'bench').replace('benchs', 'benches') + ', ' + n * plan.spec.seats + ' students'}
    }
    case 'furnish': { if (!r) return noR; const n = furnishByType(d, r); return n ? {look: {kind: 'room', id: r.id}, note: plural(n, 'thing') + ' added'} : r.name + ' already has its usual furniture, or there is no free place for more.' }
    case 'door': { if (!r) return noR; return addRoomDoor(d, r) ? {look: {kind: 'room', id: r.id}} : 'There is no free wall in ' + r.name + ' for a door.' }
    case 'windows': { if (!r) return noR; const n = addRoomWindows(d, r); return n ? {look: {kind: 'room', id: r.id}, note: plural(n, 'window')} : d.objects.some(x => x.roomId === r.id && isWindow(x.asset)) || r.windowSide !== 'none' ? r.name + ' already has windows.' : r.name + ' has no outside wall, so it cannot have windows.' }
    case 'style': { if (!b) return noB; const s = EXTERIOR_STYLES.find(x => x.id === o.style); if (!s) return 'This look is not known.'; applyStyle(b, s); return {campus: true, look: {kind: 'building', id: b.id}} }
    case 'paint': {
      if (!b) return noB
      const [main, second] = o.colors; if (main) b.color = main
      b.wallFinish = o.finish ?? (b.wallFinish === undefined || b.wallFinish === 'glass' ? 'plaster' : b.wallFinish)
      if (second) b.base = {finish: b.base?.finish ?? 'plaster', height: b.base?.height ?? 1.1, color: second}
      delete b.sideFinish
      return {campus: true, look: {kind: 'building', id: b.id}}
    }
    case 'roof': { if (!b) return noB; if (o.type) { b.roofType = o.type; if (o.type !== 'flat' && !b.roofFinish) { b.roofFinish = 'tiles'; if (!o.color) b.roofColor = '#A8523C' } } if (o.color) b.roofColor = o.color; return {campus: true, look: {kind: 'building', id: b.id}} }
    case 'windowStyle': { if (!b) return noB; const {model, frame, glass} = o; b.windows = {...b.windows, ...(model ? {model} : {}), ...(frame ? {frame} : {}), ...(glass ? {glass} : {})}; return {campus: true, look: {kind: 'building', id: b.id}} }
    case 'look': { const l = LOOKS.find(x => x.id === o.look); if (!l) return 'This material is not known.'; const res = applyLook(d, l, o.targets); return res.done ? {note: res.message, look: o.targets[0]} : res.message || 'Nothing to change.' }
    case 'entrance': { if (!b) return noB; return addEntrance(d, b.id) ? {campus: true, look: {kind: 'building', id: b.id}} : 'The entrance of ' + b.name + ' is already complete.' }
    case 'road': { if (!d.objects.some(x => x.asset === 'gate' && !x.buildingId)) return 'There is no main gate yet.'; return addMainRoad(d) ? {campus: true} : 'There is no clear way for a straight road from the gate.' }
    case 'facility': { const res = addFacility(d, o.what); return fail(res) ? res : {campus: true} }
    case 'place': return placeThings(d, o)
    case 'rename': { const x = o.target.kind === 'building' ? byId(d.buildings, o.target.id) : o.target.kind === 'room' ? byId(d.rooms, o.target.id) : byId(d.objects, o.target.id); if (!x) return 'It is not in the design any more.'; x.name = o.name.slice(0, 60); return {look: o.target} }
    case 'delete': { const left = o.targets.filter(t => (t.kind === 'building' ? d.buildings : t.kind === 'room' ? d.rooms : d.objects).some(x => x.id === t.id) && !(t.kind === 'object' && byId(d.objects, t.id)?.locked)); if (!left.length) return 'There is nothing left to delete, or it is locked.'; return {note: deleteEntities(d, left) || undefined} }
    case 'inspect': return {}
  }
}
const tooMany = (r: Room, o: {count: number}, p: {max: number; suggestions: {label: string}[]}) => (p.max ? 'Only ' + p.max + ' of ' + o.count + ' benches fit in ' + r.name + '.' : 'No bench of this kind fits in ' + r.name + '.') + (p.suggestions.length ? ' You could: ' + p.suggestions.map(s => s.label[0].toLowerCase() + s.label.slice(1)).join('; ') + '.' : '')

const HANGS = new Set(['ceiling_fan', 'tube_light', 'ceiling_light', 'pendant_light'])
/** Puts things on free places of a room, or on free ground outside. */
function placeThings(d: SchoolDesign, o: {asset: string; count: number; roomId?: string}): Done | string {
  const a = assetOf(o.asset), r = byId(d.rooms, o.roomId), n = Math.min(100, Math.max(1, Math.round(o.count))); let made = 0
  if (o.roomId && !r) return 'This room is not in the design any more.'
  if (isWindow(o.asset) || isDoor(o.asset)) {
    if (!r) return 'Say which room the ' + a.label.toLowerCase() + ' is for.'
    if (isDoor(o.asset)) { while (made < n && addRoomDoor(d, r, o.asset)) made++ } else made = addRoomWindows(d, r, o.asset)
    return made ? {look: {kind: 'room', id: r.id}, note: plural(made, isDoor(o.asset) ? 'door' : 'window')} : 'There is no free place on the walls of ' + r.name + '.'
  }
  if (!r) {
    const g = d.objects.find(x => x.asset === 'gate' && !x.buildingId), want = {x: (g?.x ?? 0) + 14, z: (g?.z ?? d.campus.depth / 2) * 0.6}
    for (; made < n; made++) { const s = findGroundSpot(d, a.w, a.d, want, 1); if (!s) break; d.objects.push(makeObject(o.asset, s.x, s.z)) }
    return made ? {campus: true, note: made < n ? 'only ' + made + ' found free ground' : undefined} : 'There is no free ground for a ' + a.label.toLowerCase() + '.'
  }
  const base = {buildingId: r.buildingId, floorId: r.floorId, roomId: r.id}, t = roomWall(r) + 0.04, wallThing = (a.y ?? 0) > 0.5 && !HANGS.has(o.asset)
  const others = () => d.objects.filter(x => x.floorId === r.floorId && (x.roomId === r.id || isDoor(x.asset) || isWindow(x.asset)))
  const tries: {x: number; z: number; rotation: number}[] = [], L = r.x - r.width / 2 + t, R = r.x + r.width / 2 - t, T = r.z - r.depth / 2 + t, B = r.z + r.depth / 2 - t
  if (HANGS.has(o.asset)) for (const v of [0.5, 0.3, 0.7]) for (const u of [0.5, 0.25, 0.75]) tries.push({x: L + (R - L) * u, z: T + (B - T) * v, rotation: 0})
  else {
    // along the walls first, then the open floor
    for (let u = a.w / 2; u <= R - L - a.w / 2; u += 0.25) { tries.push({x: R - u, z: T + a.d / 2, rotation: 0}, {x: L + u, z: B - a.d / 2, rotation: 180}) }
    for (let v = a.w / 2; v <= B - T - a.w / 2; v += 0.25) { tries.push({x: R - a.d / 2, z: B - v, rotation: 270}, {x: L + a.d / 2, z: B - v, rotation: 90}) }
    if (!wallThing) for (let z = T + a.d / 2 + 0.5; z <= B - a.d / 2 - 0.5; z += 0.5) for (let x = L + a.w / 2 + 0.5; x <= R - a.w / 2 - 0.5; x += 0.5) tries.push({x, z, rotation: 0})
  }
  for (const p of tries) {
    if (made >= n) break
    const x = makeObject(o.asset, p.x, p.z, {...base, rotation: p.rotation}), f = objectFootprint(x)
    if (f.x - f.width / 2 < L - 0.02 || f.x + f.width / 2 > R + 0.02 || f.z - f.depth / 2 < T - 0.02 || f.z + f.depth / 2 > B + 0.02) continue
    if (others().some(k => (isDoor(k.asset) ? footprintsOverlap(x, {...k, depth: 1.8}) : isWindow(k.asset) ? x.y + x.height > k.y && footprintsOverlap(x, {...k, depth: 0.5}) : x.y < k.y + k.height && k.y < x.y + x.height && footprintsOverlap(x, k)))) continue
    d.objects.push(x); made++
  }
  return made ? {look: {kind: 'room', id: r.id}, note: made < n ? 'only ' + made + ' of ' + n + ' found a free place' : undefined} : 'There is no free place for a ' + a.label.toLowerCase() + ' in ' + r.name + '.'
}

const HARD = (o: DesignObject) => !assetOf(o.asset).surface && !isDoor(o.asset) && !isWindow(o.asset) && !o.hidden && o.height > 0.06
/** Crowns of trees may reach over a wall; their trunks may not stand in it. */
const CROWN = new Set(['tree', 'conifer', 'palm']), trunk = (o: DesignObject) => CROWN.has(o.asset) ? {...o, width: o.width * 0.2, depth: o.depth * 0.2} : o
const TUCKED = new Set(['teacher_chair', 'chair'])
/** Things that stand in each other, rooms and buildings that overlap. */
export function overlaps(d: SchoolDesign): {a: Selection; b: Selection; text: string}[] {
  const out: {a: Selection; b: Selection; text: string}[] = [], floors = new Map<string, DesignObject[]>()
  for (const o of d.objects) if (HARD(o)) { const k = o.floorId ?? 'ground'; const l = floors.get(k); if (l) l.push(o); else floors.set(k, [o]) }
  const where = (o: DesignObject) => byId(d.rooms, o.roomId)?.name ?? byId(d.buildings, o.buildingId)?.name ?? 'the grounds'
  for (const list of floors.values()) {
    list.sort((p, q) => p.x - q.x)
    const reach = Math.max(0, ...list.map(o => Math.hypot(o.width, o.depth) / 2))
    list.forEach((p, i) => { for (let k = i + 1; k < list.length && list[k].x - p.x < Math.hypot(p.width, p.depth) / 2 + reach; k++) {
      const q = list[k]; if (p.groupId && p.groupId === q.groupId || p.role && p.role === q.role || TUCKED.has(p.asset) !== TUCKED.has(q.asset)) continue
      if (p.y < q.y + q.height - 0.03 && q.y < p.y + p.height - 0.03 && footprintsOverlap(trunk(p), trunk(q), 0.06)) out.push({a: {kind: 'object', id: p.id}, b: {kind: 'object', id: q.id}, text: p.name + ' and ' + q.name + ' in ' + where(p)})
    } })
  }
  for (const [i, p] of d.rooms.entries()) for (const q of d.rooms.slice(i + 1)) if (p.floorId === q.floorId && rectsOverlap(p, q, 0.05)) out.push({a: {kind: 'room', id: p.id}, b: {kind: 'room', id: q.id}, text: p.name + ' and ' + q.name})
  return out
}
