// Exam seating model read from the saved School Design (school_exam_rooms.bench_layout + design_meta).
// Nothing here invents benches: a room's seats are exactly the seat records the School Design sync wrote.
// Pure functions only, so the allocation engine and the print views can be tested without a browser.

export type Side = 'north' | 'south' | 'east' | 'west'

export interface SeatRec { seat: number; label: string; xm: number; zm: number; available: boolean; /** held back: automatic seating leaves it free */ reserved?: boolean }
export interface BenchRec {
  benchNumber: number; label: string; capacity: number; available: boolean
  xm: number; zm: number; rotation: number; width: number; depth: number
  row?: number; column?: number; objectId?: string; seats: SeatRec[]
}
export interface RoomMetaRec {
  buildingName: string; buildingCode: string; floorLevel: number; floorName: string; floorCode: string
  roomNumber: string; roomName: string; widthM: number; depthM: number; front: Side; doorSide?: Side; doorOffset?: number
}
export interface SeatingRoom {
  id: string
  /** room identifier as saved (e.g. BLK-A-GF-101) */
  name: string
  meta: RoomMetaRec
  benches: BenchRec[]
  /** true when the room's layout predates School Design seat geometry (positions estimated from saved row / column) */
  legacy: boolean
  /** layout problems that make the room unusable or partly unusable */
  issues: string[]
}
/** Raw exam room row as Supabase returns it. */
export interface ExamRoomRow {
  id: string; room_name: string; capacity: number; is_active?: boolean
  bench_layout?: unknown; design_meta?: unknown; floor_number?: number; wing_side?: string
  room_width_ft?: number | string; room_length_ft?: number | string
}

const num = (v: unknown, fallback = 0) => { const n = Number(v); return Number.isFinite(n) ? n : fallback }
const str = (v: unknown, fallback = '') => typeof v === 'string' && v.trim() ? v.trim() : v != null && typeof v !== 'object' && String(v).trim() ? String(v).trim() : fallback
const SIDES: Side[] = ['north', 'south', 'east', 'west']
const FLOOR_CODES = ['GF', 'FF', 'SF', 'TF']
const FLOOR_NAMES = ['Ground Floor', 'First Floor', 'Second Floor', 'Third Floor', 'Fourth Floor', 'Fifth Floor']
const defaultBenchWidth = (capacity: number) => capacity <= 1 ? 0.6 : capacity === 2 ? 1.2 : 1.65

/** Local seat offsets along a bench (same rule School Design uses). */
const seatOffsets = (width: number, n: number) => Array.from({length: n}, (_, i) => (i + 0.5) / n * width - width / 2)
/** School Design rotation convention (degrees around the vertical axis). */
export const rotateXZ = (x: number, z: number, deg: number) => {
  const a = -deg * Math.PI / 180
  return {x: x * Math.cos(a) - z * Math.sin(a), z: x * Math.sin(a) + z * Math.cos(a)}
}

/** Turns a saved exam room row into the seating model. Rooms without saved benches get no seats. */
export function parseRoom(row: ExamRoomRow): SeatingRoom {
  const rawMeta = (row.design_meta && typeof row.design_meta === 'object' ? row.design_meta : {}) as Record<string, unknown>
  const list = Array.isArray(row.bench_layout) ? row.bench_layout as Record<string, unknown>[] : []
  const issues: string[] = []
  const hasGeometry = list.length > 0 && list.every(b => Number.isFinite(Number(b.xm)) && Number.isFinite(Number(b.zm)))
  const benches: BenchRec[] = []
  const seen = new Set<number>()
  list.forEach((b, i) => {
    let benchNumber = Math.floor(num(b.benchNumber, i + 1))
    if (benchNumber < 1 || seen.has(benchNumber)) { issues.push('Duplicate or missing bench number ' + str(b.benchNumber, '?') + ' (bench ' + (i + 1) + ')'); return }
    seen.add(benchNumber)
    const savedSeats = Array.isArray(b.seats) ? b.seats as Record<string, unknown>[] : []
    const capacity = savedSeats.length || Math.max(1, Math.min(6, Math.floor(num(b.capacity, 2))))
    const width = num(b.width) > 0 ? num(b.width) : defaultBenchWidth(capacity)
    const depth = num(b.depth) > 0 ? num(b.depth) : capacity <= 1 ? 0.5 : 0.55
    const rotation = num(b.rotation)
    // legacy rows without metres: place by saved row / column (the only position the school saved)
    const xm = hasGeometry ? num(b.xm) : (num(b.column, i + 1) - 1) * (width + 0.6)
    const zm = hasGeometry ? num(b.zm) : (num(b.row, 1) - 1) * (depth + 0.6)
    const benchAvailable = b.available !== false
    const offs = seatOffsets(width, capacity)
    const seats: SeatRec[] = offs.map((o, s) => {
      const saved = savedSeats.find(x => num(x.seat) === s + 1)
      const p = rotateXZ(o, 0.25, rotation)
      return {
        seat: s + 1, label: str(saved?.label, String(s + 1)),
        xm: saved && Number.isFinite(Number(saved.xm)) ? num(saved.xm) : Math.round((xm + p.x) * 100) / 100,
        zm: saved && Number.isFinite(Number(saved.zm)) ? num(saved.zm) : Math.round((zm + p.z) * 100) / 100,
        available: benchAvailable && saved?.available !== false,
        ...(saved?.reserved === true ? {reserved: true} : {}),
      }
    })
    benches.push({benchNumber, label: str(b.label, String(benchNumber)), capacity, available: benchAvailable && seats.some(s => s.available),
      xm, zm, rotation, width, depth, row: b.row != null ? num(b.row) : undefined, column: b.column != null ? num(b.column) : undefined, objectId: str(b.objectId) || undefined, seats})
  })
  benches.sort((a, b) => a.benchNumber - b.benchNumber)
  if (!list.length) issues.push('No benches saved in School Design')
  else if (!hasGeometry) issues.push('Bench positions predate School Design; open the room in School Design and save to refresh them')
  else if (!benches.some(b => b.available)) issues.push('Every bench is marked unavailable')

  // room size: saved metres, else saved feet, else the bench extent plus a margin
  const ext = extent(benches)
  const level = Math.max(0, Math.floor(num(rawMeta.floorLevel, num(row.floor_number))))
  const widthM = num(rawMeta.widthM) || num(row.room_width_ft) * 0.3048 || (ext.maxX - ext.minX + 2)
  const depthM = num(rawMeta.depthM) || num(row.room_length_ft) * 0.3048 || (ext.maxZ - ext.minZ + 3)
  const front = SIDES.includes(rawMeta.front as Side) ? rawMeta.front as Side : 'north'
  const meta: RoomMetaRec = {
    buildingName: str(rawMeta.buildingName), buildingCode: str(rawMeta.buildingCode),
    floorLevel: level, floorName: str(rawMeta.floorName, FLOOR_NAMES[level] ?? 'Floor ' + level), floorCode: str(rawMeta.floorCode, FLOOR_CODES[level] ?? level + 'F'),
    roomNumber: str(rawMeta.roomNumber), roomName: str(rawMeta.roomName), widthM, depthM, front,
    doorSide: SIDES.includes(rawMeta.doorSide as Side) ? rawMeta.doorSide as Side : undefined, doorOffset: rawMeta.doorOffset != null ? num(rawMeta.doorOffset) : undefined,
  }
  return {id: row.id, name: row.room_name, meta, benches, legacy: list.length > 0 && !hasGeometry, issues}
}

function extent(benches: BenchRec[]) {
  if (!benches.length) return {minX: -1, maxX: 1, minZ: -1, maxZ: 1}
  const xs = benches.flatMap(b => [b.xm - b.width / 2, b.xm + b.width / 2]), zs = benches.flatMap(b => [b.zm - b.depth / 2, b.zm + b.depth / 2])
  return {minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs)}
}

export interface SeatSlot { roomId: string; benchNumber: number; seat: number }
export const slotKey = (s: SeatSlot) => s.roomId + '#' + s.benchNumber + '#' + s.seat

/** Every usable seat of a room. */
export const availableSeats = (room: SeatingRoom) => room.benches.filter(b => b.available).flatMap(b => b.seats.filter(s => s.available).map(s => ({bench: b, seat: s})))
/** Capacity = sum of available, unreserved individual seats across valid benches. */
export const roomSeatCapacity = (room: SeatingRoom) => availableSeats(room).filter(x => !x.seat.reserved).length

// ---------- view coordinates: front of the room at the top ----------

/** Maps room metres to chart coordinates where u runs left → right and v runs front → back, as seen from the back facing the front. */
export function toView(front: Side, x: number, z: number): {u: number; v: number} {
  switch (front) {
    case 'south': return {u: -x, v: -z}
    case 'east': return {u: z, v: -x}
    case 'west': return {u: -z, v: x}
    default: return {u: x, v: z}
  }
}
/** Room size in chart coordinates. */
export const viewSize = (meta: RoomMetaRec) => meta.front === 'east' || meta.front === 'west' ? {w: meta.depthM, h: meta.widthM} : {w: meta.widthM, h: meta.depthM}

/** Bench outline (4 corners) in chart coordinates. */
export function benchPolygon(front: Side, b: BenchRec) {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => {
    const p = rotateXZ(sx * b.width / 2, sz * b.depth / 2, b.rotation)
    return toView(front, b.xm + p.x, b.zm + p.z)
  })
}

/** Seats in the order students fill a room: front rows first, then left to right. */
export function seatsInFillOrder(room: SeatingRoom) {
  return availableSeats(room).filter(x => !x.seat.reserved).map(x => ({...x, view: toView(room.meta.front, x.seat.xm, x.seat.zm)}))
    .sort((a, b) => Math.round(a.view.v * 4) - Math.round(b.view.v * 4) || a.view.u - b.view.u || a.bench.benchNumber - b.bench.benchNumber || a.seat.seat - b.seat.seat)
}

// ---------- readable identification ----------

/** "BLK-A-GF-101-B7-S2": room identifier as saved + actual bench identifier + seat position. */
export function seatCode(room: SeatingRoom, bench: Pick<BenchRec, 'label'>, seat: Pick<SeatRec, 'label'>) {
  const clean = (v: string) => v.replace(/\s+/g, '').replace(/[^A-Za-z0-9-]/g, '')
  return [room.name.replace(/\s+/g, '-'), 'B' + clean(bench.label), 'S' + clean(seat.label)].join('-')
}
export function locationLines(room: SeatingRoom) {
  const m = room.meta
  return {
    building: m.buildingName ? m.buildingName + (m.buildingCode ? ' (' + m.buildingCode + ')' : '') : m.buildingCode || '—',
    floor: m.floorName,
    room: room.name + (m.roomName && m.roomName !== room.name ? ' · ' + m.roomName : ''),
  }
}
export const seatPosition = (bench: BenchRec, seat: SeatRec) => bench.capacity > 1 ? 'Seat ' + seat.label + ' of ' + bench.capacity : 'Single seat'

// ---------- design change detection ----------

export interface LayoutChange { roomId: string; roomName: string; kind: 'added' | 'removed' | 'moved' | 'capacity' | 'availability' | 'room-removed' | 'room-added'; bench?: string; detail: string }

/** Compares the layout a plan was made from (e.g. a published snapshot) with the current School Design layout. */
export function diffLayouts(before: SeatingRoom[], after: SeatingRoom[]): LayoutChange[] {
  const out: LayoutChange[] = []
  const now = new Map(after.map(r => [r.id, r]))
  for (const old of before) {
    const cur = now.get(old.id)
    if (!cur) { out.push({roomId: old.id, roomName: old.name, kind: 'room-removed', detail: 'Room is no longer an active exam room'}); continue }
    const curBenches = new Map(cur.benches.map(b => [b.benchNumber, b]))
    const oldBenches = new Map(old.benches.map(b => [b.benchNumber, b]))
    for (const b of old.benches) {
      const c = curBenches.get(b.benchNumber)
      if (!c) { out.push({roomId: old.id, roomName: old.name, kind: 'removed', bench: b.label, detail: 'Bench ' + b.label + ' removed'}); continue }
      if (Math.hypot(c.xm - b.xm, c.zm - b.zm) > 0.05 || Math.abs(((c.rotation - b.rotation) % 360 + 360) % 360) > 1)
        out.push({roomId: old.id, roomName: old.name, kind: 'moved', bench: c.label, detail: 'Bench ' + c.label + ' moved'})
      if (c.capacity !== b.capacity) out.push({roomId: old.id, roomName: old.name, kind: 'capacity', bench: c.label, detail: 'Bench ' + c.label + ' seats ' + b.capacity + ' → ' + c.capacity})
      const was = b.seats.filter(s => !s.available).map(s => s.seat).join(','), is = c.seats.filter(s => !s.available).map(s => s.seat).join(',')
      if (was !== is || b.available !== c.available) out.push({roomId: old.id, roomName: old.name, kind: 'availability', bench: c.label, detail: 'Bench ' + c.label + (c.available ? (is ? ' unavailable seats: ' + is : ' all seats available again') : ' marked unavailable')})
    }
    for (const c of cur.benches) if (!oldBenches.has(c.benchNumber)) out.push({roomId: old.id, roomName: old.name, kind: 'added', bench: c.label, detail: 'Bench ' + c.label + ' added (' + c.capacity + ' seat' + (c.capacity > 1 ? 's' : '') + ')'})
  }
  return out
}
