import {deleteEntities} from './actions'
import {isSeatingBench} from './assets'
import {BENCH_MODELS, applyBenches, modelOf, planBenches, type BenchOptions, type BenchPlan} from './benches'
import {addFloorAbove, addStaircase, createBuilding, createRoom, furnishByType, generateBoundary, ROOM_SIZE} from './campus'
import {allotRoom, classCapacity, classPlan, type SectionInfo} from './classAllotment'
import {roomBenchesOf} from './examSync'
import {floorAtLevel, floorName, levelOf, nextRoomNumber, rectsOverlap, sortedFloors, type Rect} from './geometry'
import {findRoomSpot} from './layout'
import {makeRoom} from './defaults'
import type {Building, BuildingShape, Room, SchoolDesign, Selection} from './types'

/**
 * The easy setup: choose a building, say how many rooms each floor has, then give the rooms their class and benches
 * now or later. Whatever is still open is worked out from the design itself, so nothing extra has to be stored.
 */

export const roomsOnFloor = (d: SchoolDesign, b: Building, level: number): Room[] => { const f = floorAtLevel(b, level); return d.rooms.filter(r => r.floorId === f?.id).sort(byNumber) }
export const byNumber = (a: Room, b: Room) => a.number.localeCompare(b.number, undefined, {numeric: true})
const plural = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's')

// ---------- building ----------

const START_SIZE: Partial<Record<BuildingShape, [number, number]>> = {rect: [24, 19], L: [52, 42], U: [60, 44]}
export function setupBuilding(d: SchoolDesign, o: {name?: string; shape: BuildingShape; floors: number}): Selection | string {
  const [width, depth] = START_SIZE[o.shape] ?? [60, 44], made = createBuilding(d, {...o, width, depth})
  if (typeof made !== 'string' && o.floors > 1) addStaircase(d, made.id)
  return made
}
/** One more floor on top, reached by the staircase. */
export function setupFloor(d: SchoolDesign, buildingId: string): number {
  const level = addFloorAbove(d, buildingId)
  if (level > 0 && !d.objects.some(o => o.buildingId === buildingId && o.asset === 'stairs')) addStaircase(d, buildingId)
  return level
}

// ---------- rooms ----------

const MAX_ROOMS = 40
/** How many of `n` more rooms of a size fit on a floor. Nothing is changed. */
function fitting(d: SchoolDesign, b: Building, level: number, n: number, w: number, dep: number): number {
  const floor = floorAtLevel(b, level)!, trial: SchoolDesign = {...d, rooms: [...d.rooms]}
  for (let i = 0; i < n; i++) {
    const s = findRoomSpot(trial, b, level, w, dep) ?? findRoomSpot(trial, b, level, dep, w)
    if (!s) return i
    trial.rooms.push(makeRoom(trial, b, floor.id, 'trial' + i, 'classroom', s.x, s.z, s.width, s.depth))
  }
  return n
}
/** Makes a rectangular building longer at one end, when the ground there is free. Rooms and the entrance stay where they are. */
function lengthen(d: SchoolDesign, b: Building, by: number): boolean {
  if (b.shape && b.shape !== 'rect' || b.blocks?.length) return false
  for (const side of [1, -1]) {
    const add: Rect = {x: b.x + side * (b.width + by) / 2, z: b.z, width: by, depth: b.depth}, around = {...add, width: by + 4, depth: b.depth + 4}
    if (d.buildings.some(o => o.id !== b.id && rectsOverlap(o, around))) continue
    if (d.objects.some(o => !o.buildingId && o.role !== 'boundary' && !o.hidden && rectsOverlap({x: o.x, z: o.z, width: o.width, depth: o.depth}, add))) continue
    if (Math.abs(b.z) + b.depth / 2 > d.campus.depth / 2) continue
    const need = Math.ceil((Math.abs(add.x) + by / 2 + 3) * 2)
    if (need > 500) continue
    const along = b.entranceSide === 'north' || b.entranceSide === 'south', door = b.x - b.width / 2 + b.entranceOffset * b.width
    b.x += side * by / 2; b.width += by
    if (along) b.entranceOffset = (door - (b.x - b.width / 2)) / b.width
    if (need > d.campus.width) { d.campus.width = need; if (d.objects.some(o => o.role === 'boundary')) generateBoundary(d) }
    return true
  }
  return false
}
/** A room nobody has done anything with yet. */
const isBlank = (d: SchoolDesign, r: Room) => r.type === 'classroom' && !r.standard && !r.manualCapacity && !roomBenchesOf(d, r.id).length

/** Makes a floor have this many rooms: adds furnished classrooms, or takes away empty ones. Returns what to tell the person, empty when all went as asked. */
export function setRoomCount(d: SchoolDesign, buildingId: string, level: number, wanted: number): string {
  const b = d.buildings.find(x => x.id === buildingId), floor = floorAtLevel(b, level); if (!b || !floor) return 'Choose a building first.'
  const target = Math.min(MAX_ROOMS, Math.max(0, Math.round(wanted))), now = roomsOnFloor(d, b, level), more = target - now.length
  if (more < 0) {
    const go = now.filter(r => isBlank(d, r)).slice(more)
    deleteEntities(d, go.map(r => ({kind: 'room' as const, id: r.id})))
    const kept = -more - go.length
    return kept ? plural(kept, 'room') + ' stayed on the ' + floor.name + ', because ' + (kept === 1 ? 'it has' : 'they have') + ' a class, benches or another use. Open the room to remove it.' : ''
  }
  if (!more) return ''
  // new rooms are as large as the classrooms the building already has
  const like = d.rooms.find(r => r.buildingId === b.id && r.type === 'classroom'), size: [number, number] = like ? [like.width, like.depth] : ROOM_SIZE.classroom
  const was = b.width; let [w, dep] = size, fit = fitting(d, b, level, more, w, dep)
  for (let i = 0; i < MAX_ROOMS && fit < more && lengthen(d, b, size[0]); i++) fit = fitting(d, b, level, more, w, dep)
  if (fit < more) for (const [sw, sd] of [[9, 7], [8, 6.5]]) {
    if (sw * sd >= size[0] * size[1]) continue
    const n = fitting(d, b, level, more, sw, sd)
    if (n > fit) { fit = n; w = sw; dep = sd }
    if (fit >= more) break
  }
  let made = 0
  for (; made < more; made++) {
    const res = createRoom(d, {buildingId: b.id, level, type: 'classroom', width: w, depth: dep, number: nextRoomNumber(d, b.id, level)})
    if (typeof res === 'string') break
    furnishByType(d, d.rooms.find(r => r.id === res.id)!)
  }
  if (made < more) return 'Only ' + plural(now.length + made, 'room') + ' fit on the ' + floor.name + ' of ' + b.name + '. Add a floor or another building for the rest.'
  return b.width > was + 0.01 ? b.name + ' is now ' + Math.round(b.width) + ' m long, so all ' + target + ' rooms fit.' : ''
}

// ---------- benches ----------

export const benchesIn = (d: SchoolDesign, roomId: string) => { const list = roomBenchesOf(d, roomId); return {count: list.length, seats: list[0]?.seats ?? 2} }
/** Benches needed for a class; a usual classroom when there is no class yet. */
export const benchesFor = (students: number, seats: number) => students ? Math.ceil(students / seats) : Math.ceil(40 / seats)

export function benchOptions(d: SchoolDesign, room: Room, count: number, seats: number): BenchOptions {
  const old = roomBenchesOf(d, room.id)[0], kept = old && modelOf(old.asset), model = seats === 1 ? 'single' : kept && kept !== 'single' && BENCH_MODELS.some(m => m.id === kept) ? kept : 'metal'
  return {model, customId: old?.asset.slice(7), seats, count, arrangement: 'rows', replace: true}
}
/** Puts benches in rows, in place of the ones there now. Places as many as fit. */
export function setBenches(d: SchoolDesign, room: Room, count: number, seats: number): BenchPlan | null {
  if (count < 1) { d.objects = d.objects.filter(o => !(o.roomId === room.id && isSeatingBench(o.asset))); return null }
  const plan = planBenches(d, room, benchOptions(d, room, count, seats), room, false)
  applyBenches(d, room, plan, true)
  return plan
}

// ---------- classes ----------

/** Gives every waiting class a free classroom: first a furnished one that is large enough, else the next one without benches. */
export function allotWaiting(d: SchoolDesign, sections: SectionInfo[], buildingId?: string): {done: number; left: number} {
  const order = new Map(d.buildings.map((b, i) => [b.id, i])); let done = 0, left = 0
  const free = d.rooms.filter(r => r.type === 'classroom' && !r.standard && (!buildingId || r.buildingId === buildingId)).sort((a, b) => order.get(a.buildingId)! - order.get(b.buildingId)! || levelOf(d, a) - levelOf(d, b) || byNumber(a, b))
  const seats = new Map(free.map(r => [r.id, roomBenchesOf(d, r.id).length ? classCapacity(d, r) : -1]))
  for (const s of sections.filter(x => !x.room && x.students.length)) {
    const open = free.filter(r => !r.standard), n = s.students.length
    const pick = open.filter(r => seats.get(r.id)! >= n).sort((a, b) => seats.get(a.id)! - seats.get(b.id)!)[0] ?? open.find(r => seats.get(r.id)! < 0)
    if (pick) { allotRoom(d, pick.id, s.standard, s.section, s.students); done++ } else left++
  }
  return {done, left}
}

// ---------- what is still open ----------

export type RoomState = 'ready' | 'benches' | 'short' | 'free' | 'other'
export interface RoomStatus { state: RoomState; section?: SectionInfo; benches: number; capacity: number; seated: number }
export function roomStatus(d: SchoolDesign, room: Room, sections: SectionInfo[]): RoomStatus {
  const section = room.standard ? sections.find(s => s.room?.id === room.id) : undefined, benches = roomBenchesOf(d, room.id).length
  if (room.type !== 'classroom' && !section) return {state: 'other', benches, capacity: benches ? classCapacity(d, room) : 0, seated: 0}
  if (!benches) return {state: 'benches', section, benches, capacity: 0, seated: 0}
  const seated = section ? classPlan(d, room, section.students).length : 0
  return {state: !section ? 'free' : seated < section.students.length ? 'short' : 'ready', section, benches, capacity: classCapacity(d, room), seated}
}

export type PendingKind = 'building' | 'rooms' | 'benches' | 'seats' | 'class'
export interface PendingItem { id: string; kind: PendingKind; title: string; note: string; buildingId?: string; level?: number; roomId?: string; section?: SectionInfo }
export function pendingWork(d: SchoolDesign, sections: SectionInfo[]): PendingItem[] {
  if (!d.buildings.length) return [{id: 'building', kind: 'building', title: 'Choose your first building', note: 'Rooms, benches and classes come after it'}]
  const out: PendingItem[] = []
  for (const b of d.buildings) for (const f of sortedFloors(b)) {
    const rooms = roomsOnFloor(d, b, f.level), at = {buildingId: b.id, level: f.level}
    if (!rooms.length) { out.push({...at, id: 'rooms-' + f.id, kind: 'rooms', title: f.name + ' of ' + b.name, note: 'Enter how many rooms it has'}); continue }
    for (const r of rooms) {
      const s = roomStatus(d, r, sections), who = s.section ? (s.section.standard + ' ' + s.section.section).trim() : ''
      if (s.state === 'benches') out.push({...at, id: 'benches-' + r.id, kind: 'benches', roomId: r.id, title: r.name, note: b.name + ', ' + floorName(f.level) + (who ? ' · ' + who + ', ' + plural(s.section!.students.length, 'student') : '')})
      if (s.state === 'short') { const n = s.section!.students.length - s.seated; out.push({...at, id: 'seats-' + r.id, kind: 'seats', roomId: r.id, title: who + ' in ' + r.name, note: plural(n, 'student') + ' without a seat'}) }
    }
  }
  for (const s of sections) if (!s.room && s.students.length) out.push({id: 'class-' + s.key, kind: 'class', title: (s.standard + ' ' + s.section).trim(), note: plural(s.students.length, 'student') + ', no room yet', section: s})
  return out
}
