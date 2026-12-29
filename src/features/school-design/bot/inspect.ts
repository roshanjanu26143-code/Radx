import {modelOf, planBenches} from '../benches'
import {customExterior, exteriorOf, hasDoor, type Facility} from '../campus'
import {roomTypeLabel, uid} from '../geometry'
import {exteriorSides} from '../layout'
import {isWindow} from '../openings'
import type {Room, RoomType, SchoolDesign} from '../types'
import {validateDesign} from '../validation'
import {alreadyDone, benchesIn, execute, overlaps, titleOf, type Op} from './ops'

/** One checked piece of work. `op` is how the assistant would do it. */
export interface Task { title: string; done: boolean; op?: Op; /** nothing the assistant can do by itself */ byHand?: string }
export interface Stage { id: string; title: string; tasks: Task[]; done: boolean; how: string; open?: 'building' | 'room' | 'benches' | 'boundary' | string }
export interface Progress { stages: Stage[]; total: number; completed: number; percent: number; current: Stage | null; next: Stage | null }

export const ESSENTIAL: RoomType[] = ['principal_room', 'office', 'staff_room', 'washroom']
const BOARDS = ['blackboard', 'whiteboard', 'smartboard']
export const classrooms = (d: SchoolDesign) => d.rooms.filter(r => r.type === 'classroom')
const inRoom = (d: SchoolDesign, r: Room) => d.objects.filter(o => o.roomId === r.id)

/** Rooms whose furniture is missing: a classroom without board or teacher's table, or an empty other room. */
export function unfurnished(d: SchoolDesign): {room: Room; missing: string}[] {
  return d.rooms.flatMap(room => {
    const own = inRoom(d, room).filter(o => !isWindow(o.asset) && !/door/.test(o.asset))
    if (room.type !== 'classroom') return own.length ? [] : [{room, missing: 'all furniture'}]
    const miss = [benchesIn(d, room.id).length ? '' : 'benches', own.some(o => BOARDS.includes(o.asset)) ? '' : 'a board', own.some(o => o.asset === 'teacher_table') ? '' : "a teacher's table"].filter(Boolean)
    return miss.length ? [{room, missing: miss.join(', ')}] : []
  })
}
export const windowless = (d: SchoolDesign) => d.rooms.filter(r => r.windowSide === 'none' && !d.objects.some(o => o.roomId === r.id && isWindow(o.asset)) && exteriorSides(d, r).length > 0)

/** Size of a building with a corridor in the middle and rooms on both sides. */
export function buildingFor(d: SchoolDesign, rooms: number): Extract<Op, {k: 'building'}> {
  const most = Math.max(1, Math.floor((Math.min(d.campus.width * 0.6, 90) - 6) / 10.2) * 2)
  const floors = Math.min(6, Math.max(rooms > 8 ? 2 : 1, Math.ceil((rooms + ESSENTIAL.length) / most))), side = Math.max(2, Math.ceil((rooms + ESSENTIAL.length) / floors / 2))
  return {k: 'building', id: uid('bld'), name: d.buildings.length ? undefined : 'Main Block', shape: 'rect', width: Math.round(side * 10.2 + 6), depth: 20, floors}
}
/** How the benches of this school look so far, so new rooms match. */
export function usualBenches(d: SchoolDesign) {
  const own = d.rooms.map(r => benchesIn(d, r.id)).filter(l => l.length), last = own[own.length - 1], b = last?.[0]
  return b ? {count: last.length, seats: b.seats ?? 2, model: modelOf(b.asset), customId: b.asset.startsWith('mbench:') ? b.asset.slice(7) : undefined} : {count: 20, seats: 2, model: 'wood' as const, customId: undefined}
}
export function benchOp(d: SchoolDesign, r: Room, want = usualBenches(d)): Op {
  const o = {...want, arrangement: 'rows' as const, replace: true}, plan = planBenches(d, r, o, r, false)
  return {k: 'benches', id: r.id, ...o, count: Math.max(1, Math.min(o.count, plan.max))}
}

/** Everything the campus needs, read from the design itself. `wanted` is the number of classrooms the person asked for. */
export function inspectCampus(d: SchoolDesign, wanted = d.assistant?.classrooms): Progress {
  const has = (...keys: string[]) => d.objects.some(o => keys.includes(o.asset)), out = (...keys: string[]) => d.objects.some(o => !o.buildingId && keys.includes(o.asset))
  const walls = d.objects.filter(o => o.asset === 'boundary_wall' && !o.buildingId), gate = d.objects.some(o => o.asset === 'gate' && !o.buildingId), cls = classrooms(d), miss = unfurnished(d), blind = windowless(d)
  const task = (title: string, done: boolean, op?: Op, byHand?: string): Task => ({title, done, op, byHand})
  const facility = (title: string, what: Facility, done: boolean) => task(title, done, {k: 'facility', what})
  const tall = d.buildings.filter(b => b.floors.length > 1), climbs = (id: string, need: number) => d.objects.filter(o => o.buildingId === id && (o.asset === 'stairs' || o.asset === 'elevator')).length >= need
  const need = Math.max(wanted ?? 0, 1)
  const stages: Omit<Stage, 'done'>[] = [
    {id: 'boundary', title: 'Campus boundary', open: 'boundary', how: 'Open Exterior Objects and click “Compound wall and gate”. “Land size” there sets the length and width of the campus.', tasks: [task('Compound wall around the land', walls.length >= 4, {k: 'boundary'}), task('Main gate', gate, {k: 'boundary'})]},
    {id: 'building', title: 'Buildings', open: 'building', how: 'Open Buildings, choose a shape, and enter its size and number of floors.', tasks: [task('At least one school building', d.buildings.length > 0, wanted || cls.length ? buildingFor(d, need) : undefined, 'Tell me how many classrooms you need')]},
    {id: 'floors', title: 'Floors', open: 'building', how: 'Select the building. Under Floors you can add, copy or remove floors. “Staircase” in the toolbox connects them.', tasks: d.buildings.length ? tall.length ? tall.map(b => task('Stairs between the floors of ' + b.name, climbs(b.id, b.floors.length - 1), {k: 'stairs', id: b.id})) : [task('Every floor can be reached', true)] : [task('Floors of the building', false, undefined, 'Needs a building first')]},
    {id: 'classrooms', title: 'Classrooms and offices', open: 'room', how: 'Open Rooms and click Classroom. You give its size and the room is built on free floor.', tasks: [
      ...Array.from({length: Math.max(need, cls.length)}, (_, i) => task(cls[i]?.name ?? 'Classroom ' + (i + 1) + (wanted ? ' of ' + wanted : ''), i < cls.length, {k: 'room', id: uid('room'), type: 'classroom'})),
      ...ESSENTIAL.map(t => task(roomTypeLabel(t), d.rooms.some(r => r.type === t), {k: 'room', id: uid('room'), type: t}))]},
    {id: 'benches', title: 'Benches', open: 'benches', how: 'Select a classroom and click “Set up benches”. You choose the number, students per bench, model and arrangement.', tasks: cls.length ? cls.map(r => task('Benches in ' + r.name, benchesIn(d, r.id).length > 0, {k: 'benches', id: r.id} as Op)) : [task('Benches in the classrooms', false, undefined, 'Needs classrooms first')]},
    {id: 'furniture', title: 'Furniture', open: 'furniture', how: 'Select a room and click “Add usual furniture”, or drag single pieces from Furniture into the room.', tasks: d.rooms.length ? d.rooms.map(r => task('Furniture in ' + r.name, !miss.some(m => m.room.id === r.id && m.missing !== 'benches'), {k: 'furnish', id: r.id})) : [task('Furniture in the rooms', false, undefined, 'Needs rooms first')]},
    {id: 'openings', title: 'Doors and windows', open: 'openings', how: 'Drag a door or a window from the toolbox onto a wall. It snaps into place.', tasks: d.rooms.length ? d.rooms.flatMap(r => [task('Door of ' + r.name, hasDoor(d, r), {k: 'door', id: r.id}), ...(exteriorSides(d, r).length ? [task('Windows of ' + r.name, !blind.includes(r), {k: 'windows', id: r.id})] : [])]) : [task('Doors and windows', false, undefined, 'Needs rooms first')]},
    {id: 'exterior', title: 'Exterior', open: 'exterior', how: 'Select the building for wall, window and roof settings, or click a building style under Exterior Objects.', tasks: d.buildings.length ? [...d.buildings.map(b => task('Exterior of ' + b.name, customExterior(b), {k: 'style', id: b.id, style: exteriorOf(d) ?? 'modern'})), task('School name board at the entrance', has('school_name_board'), {k: 'entrance', id: d.buildings[0].id})] : [task('Exterior of the building', false, undefined, 'Needs a building first')]},
    {id: 'grounds', title: 'Roads, playground and garden', open: 'exterior', how: 'Under Exterior Objects, click Road, Parking area, Playground, Garden or Trees. Each finds free ground, and you can move it.', tasks: [task('Road from the gate', out('road', 'walkway'), {k: 'road'}), facility('Parking', 'parking', out('parking', 'bus_parking')), facility('Playground', 'playground', out('playground', 'sports_court', 'running_track')), facility('Garden', 'garden', out('garden', 'flower_bed')), facility('Trees', 'trees', out('tree', 'conifer', 'palm')), facility('Outdoor lights', 'lights', out('street_light', 'garden_light', 'flood_light'))]},
  ]
  const before = stages.every(s => s.tasks.every(t => t.done)), warnings = before ? validateDesign(d).filter(w => w.level !== 'info') : [], hits = before ? overlaps(d) : []
  stages.push({id: 'inspection', title: 'Final inspection', open: 'checks', how: 'Open Checks in the toolbox. Every entry has a Show button that takes you there.', tasks: [task(!before ? 'No open warnings and nothing overlaps' : warnings.length + hits.length ? warnings.length + ' warning(s), ' + hits.length + ' overlap(s) to solve' : 'No open warnings and nothing overlaps', before && !warnings.length && !hits.length, {k: 'inspect'}, 'Look at the list under Checks')]})
  stages.push({id: 'walk', title: 'First-person walk', open: 'walk', how: 'Press Walk Mode at the top and go through the school.', tasks: [task('Walk through the finished school', !!d.assistant?.walked)]})
  const all = stages.map(s => ({...s, done: s.tasks.every(t => t.done)})), total = all.reduce((n, s) => n + s.tasks.length, 0), completed = all.reduce((n, s) => n + s.tasks.filter(t => t.done).length, 0), left = all.filter(s => !s.done)
  return {stages: all, total, completed, percent: total ? Math.floor(completed / total * 100) : 0, current: left[0] ?? null, next: left[1] ?? null}
}

export interface PlannedStep { op: Op; title: string }
/**
 * The steps still needed, tried one after the other on a copy, so later steps build on earlier ones and steps that cannot
 * work are reported before anything starts.
 */
export function planRest(d: SchoolDesign, wanted?: number, only?: string[]): {steps: PlannedStep[]; blocked: string[]} {
  const sim = structuredClone(d), steps: PlannedStep[] = [], blocked: string[] = []
  const run = (op: Op, what: string) => {
    if (alreadyDone(sim, op) && op.k !== 'boundary') return
    const title = titleOf(sim, op), res = execute(sim, op)
    if (typeof res === 'string') blocked.push(what + ': ' + res); else steps.push({op, title: op.k === 'room' ? 'Create ' + (sim.rooms.find(r => r.id === op.id)?.name ?? '') + (res.note ? ' (' + res.note.split(', ').slice(1).join(', ') + ')' : '') : title})
  }
  for (const id of ['boundary', 'building', 'floors', 'classrooms', 'benches', 'furniture', 'openings', 'exterior', 'grounds']) {
    if (only && !only.includes(id)) continue
    const stage = inspectCampus(sim, wanted).stages.find(s => s.id === id)!, seen = new Set<string>()
    for (const t of stage.tasks) {
      if (t.done || !t.op) continue
      const op = t.op.k === 'benches' ? benchOp(sim, sim.rooms.find(r => r.id === (t.op as {id: string}).id)!) : t.op, key = op.k === 'room' ? op.id : JSON.stringify(op)
      if (seen.has(key)) continue
      seen.add(key)
      const b = blocked.length; run(op, t.title)
      // no room left on any floor: one more floor, then try again
      if (blocked.length > b && op.k === 'room' && sim.buildings.length) {
        const host = [...sim.buildings].sort((p, q) => q.width * q.depth - p.width * p.depth).find(x => x.floors.length < 6); if (!host) continue
        run({k: 'addFloor', id: host.id}, 'Another floor'); if (host.floors.length === 2) run({k: 'stairs', id: host.id}, 'Stairs'); blocked.length = b; run(op, t.title)
      }
    }
  }
  return {steps, blocked}
}
