import {isSeatingBench} from './assets'
import {roomCapacity} from './examSync'
import {buildingsOverlap, rectInBuilding} from './footprint'
import {containsRect, objectFootprint, rectsOverlap, roomCode, roomTypeCanHostExams} from './geometry'
import {footprintsOverlap} from './openings'
import type {SchoolDesign, Selection} from './types'

export interface Warning { level: 'error' | 'warning' | 'info'; message: string; target?: Selection }

export function validateDesign(d: SchoolDesign): Warning[] {
  const out: Warning[] = []
  const codes = new Map<string, string[]>()
  const campusRect = {x: 0, z: 0, width: d.campus.width, depth: d.campus.depth}
  const buildingCodes = new Map<string, number>()
  d.buildings.forEach(b => buildingCodes.set(b.code, (buildingCodes.get(b.code) ?? 0) + 1))

  for (const b of d.buildings) {
    if ((buildingCodes.get(b.code) ?? 0) > 1) out.push({level: 'error', message: 'Building code ' + b.code + ' is used more than once. Room IDs would clash.', target: {kind: 'building', id: b.id}})
    if (!/^[A-Z0-9-]{1,12}$/.test(b.code)) out.push({level: 'error', message: b.name + ': building code must be 1–12 capital letters, digits or dashes.', target: {kind: 'building', id: b.id}})
    if (!containsRect(campusRect, b)) out.push({level: 'warning', message: b.name + ' extends beyond the campus ground.', target: {kind: 'building', id: b.id}})
    const levels = b.floors.map(f => f.level).sort((x, y) => x - y)
    if (levels.some((l, i) => l !== i)) out.push({level: 'error', message: b.name + ': floors must be numbered from the ground floor without gaps.', target: {kind: 'building', id: b.id}})
    if (b.floors.some(f => f.height < 2.4 || f.height > 8)) out.push({level: 'warning', message: b.name + ': floor-to-floor height should be between 2.4 m and 8 m.', target: {kind: 'building', id: b.id}})
    if (b.floors.length > 1 && !d.objects.some(o => (o.asset === 'stairs' || o.asset === 'elevator') && o.buildingId === b.id))
      out.push({level: 'warning', message: b.name + ' has ' + b.floors.length + ' floors but no staircase.', target: {kind: 'building', id: b.id}})
    for (const other of d.buildings) if (other.id > b.id && buildingsOverlap(b, other)) out.push({level: 'warning', message: b.name + ' overlaps ' + other.name + '.', target: {kind: 'building', id: b.id}})
  }

  for (const r of d.rooms) {
    const code = roomCode(d, r)
    codes.set(code, [...(codes.get(code) ?? []), r.id])
    const b = d.buildings.find(x => x.id === r.buildingId)
    const target: Selection = {kind: 'room', id: r.id}
    if (!b) { out.push({level: 'error', message: code + ' is not inside any building.', target}); continue }
    if (!b.floors.some(f => f.id === r.floorId)) out.push({level: 'error', message: code + ' belongs to a floor that no longer exists.', target})
    if (!rectInBuilding(b, r, 0.05)) out.push({level: 'warning', message: code + ' extends outside ' + b.name + '.', target})
    if (r.width < 2 || r.depth < 2) out.push({level: 'error', message: code + ' is smaller than 2 m × 2 m.', target})
    if (!r.number.trim()) out.push({level: 'error', message: 'A room in ' + b.name + ' has no room number.', target})
    if (r.section && !r.standard) out.push({level: 'warning', message: code + ' has a section but no standard.', target})
    const cap = roomCapacity(d, r)
    if (roomTypeCanHostExams(r.type) && r.examAvailable && cap === 0) out.push({level: 'info', message: code + ' is available for exams but has no benches or capacity yet.', target})
    for (const o of d.rooms) if (o.id > r.id && o.floorId === r.floorId && rectsOverlap(r, o)) out.push({level: 'warning', message: code + ' overlaps ' + roomCode(d, o) + '.', target})
  }
  for (const [code, ids] of codes) if (ids.length > 1) out.push({level: 'error', message: 'Room ID ' + code + ' is used by ' + ids.length + ' rooms. Room IDs must be unique.', target: {kind: 'room', id: ids[0]}})

  for (const o of d.objects) {
    if (!isSeatingBench(o.asset)) continue
    const room = d.rooms.find(r => r.id === o.roomId)
    if (!room) { if (o.buildingId) out.push({level: 'info', message: o.name + ' is outside any room, so it is not counted for exam seating.', target: {kind: 'object', id: o.id}}); continue }
    const fp = objectFootprint(o)
    if (!containsRect(room, fp, 0.05)) out.push({level: 'warning', message: o.name + ' crosses the wall of ' + roomCode(d, room) + '.', target: {kind: 'object', id: o.id}})
  }
  for (const r of d.rooms) {
    const benches = d.objects.filter(o => o.roomId === r.id && isSeatingBench(o.asset))
    const hit = benches.find((a, i) => benches.some((b, j) => j > i && footprintsOverlap(a, b)))
    if (hit) out.push({level: 'warning', message: roomCode(d, r) + ' has benches on top of each other. Overlapping benches are not used for exams.', target: {kind: 'object', id: hit.id}})
    const twin = r.standard && r.section && d.rooms.find(o => o.id > r.id && o.standard === r.standard && o.section === r.section)
    if (twin) out.push({level: 'warning', message: r.standard + ' ' + r.section + ' is allotted to both ' + roomCode(d, r) + ' and ' + roomCode(d, twin) + '.', target: {kind: 'room', id: r.id}})
  }
  const looseRoomless = d.objects.filter(o => o.roomId && !d.rooms.some(r => r.id === o.roomId))
  if (looseRoomless.length) out.push({level: 'warning', message: looseRoomless.length + ' object(s) point to a deleted room.'})
  if (!d.objects.some(o => o.asset === 'gate') && d.buildings.length) out.push({level: 'info', message: 'The campus has no main gate yet.'})
  return out
}

/** Room numbers may hold letters, digits and dashes only. */
export const validRoomNumber = (v: string) => /^[A-Za-z0-9-]{1,10}$/.test(v.trim())
