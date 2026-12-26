import {useRef} from 'react'
import {benchAvailableSeats, numberBenches, sortBenches} from './examSync'
import {assetOf, isSeatingBench} from './assets'
import {sameItems} from './share'
import type {DesignObject, SchoolDesign} from './types'

/**
 * Facts the views read from the design on every redraw, worked out once per design.
 * Only for designs from the store: those are never changed in place. Edits work on a copy and must use examSync directly.
 */
export interface RoomFacts { objects: DesignObject[]; benches: DesignObject[]; /** bench id -> number */ numbers: Map<string, number>; /** seats automatic seating can use */ seats: number; /** has furniture standing on the floor */ furnished: boolean }

const NONE: RoomFacts = {objects: [], benches: [], numbers: new Map(), seats: 0, furnished: false}
const cache = new WeakMap<SchoolDesign['objects'], Map<string, RoomFacts>>()
let last: Map<string, RoomFacts> = new Map()

const isOverhead = (o: DesignObject) => ['blackboard', 'whiteboard', 'smartboard'].includes(o.asset) || o.y >= 2

export function roomFactsOf(d: SchoolDesign): Map<string, RoomFacts> {
  const known = cache.get(d.objects); if (known) return known
  const byRoom = new Map<string, DesignObject[]>()
  for (const o of d.objects) if (o.roomId) { const list = byRoom.get(o.roomId); if (list) list.push(o); else byRoom.set(o.roomId, [o]) }
  const out = new Map<string, RoomFacts>()
  for (const [id, objects] of byRoom) {
    // a room whose objects did not change keeps its facts
    const before = last.get(id)
    if (before && sameItems(before.objects, objects)) { out.set(id, before); continue }
    const benches = sortBenches(objects.filter(o => isSeatingBench(o.asset)))
    out.set(id, {objects, benches, numbers: numberBenches(benches), seats: benches.reduce((n, b) => n + benchAvailableSeats(b), 0), furnished: objects.some(o => assetOf(o.asset).category === 'Furniture' && !isOverhead(o))})
  }
  cache.set(d.objects, out); last = out
  return out
}
export const roomFacts = (d: SchoolDesign, roomId: string): RoomFacts => roomFactsOf(d).get(roomId) ?? NONE
/** Same as roomCapacity in examSync, for a design from the store. */
export const seatsInRoom = (d: SchoolDesign, room: {id: string; manualCapacity?: number}) => { const f = roomFacts(d, room.id); return f.benches.length ? f.seats : room.manualCapacity || 0 }

/** Keeps the previous list while its items stay the same, so memoised children do not redraw. */
export function useSameItems<T>(list: T[]): T[] {
  const ref = useRef(list)
  if (!sameItems(ref.current, list)) ref.current = list
  return ref.current
}
