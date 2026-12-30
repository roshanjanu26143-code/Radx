import { allowFeature } from '../../subscription/entitlements'
import {deleteEntities, drawRoom, duplicateBuilding, duplicateFloor, duplicateObjects, duplicateRoom, placeAsset} from '../actions'
import {assetOf, isSeatingBench} from '../assets'
import {footprintParts} from '../footprint'
import {addFloorAbove, connectFloors, furnishByType, removeFloor} from '../campus'
import {applyLook, LOOKS} from '../looks'
import {groundFromScreen, rayFromScreen} from '../scene/Interaction'
import {smartPlace} from '../snapping'
import {Box3, Vector3} from 'three'
import {buildingHeight, containsPoint, floorElevation, floorName, levelOf} from '../geometry'
import {useDesign} from '../store'
import type {Room, SchoolDesign, Selection} from '../types'
import {noteRecent} from './shelf'

/** Shared editor commands used by shortcuts, the properties panel and the context menu. */

const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many)

/** Delete the given items (default: the selection). Structures or more than 3 items ask first. Locked objects are kept. */
export function deleteSelection(items?: Selection[]) {
  const st = useDesign.getState()
  const all = items ?? st.selection
  if (!all.length) return
  const sel = all.filter(x => !(x.kind === 'object' && st.design.objects.find(o => o.id === x.id)?.locked))
  const lockedCount = all.length - sel.length
  if (!sel.length) { st.notify('Locked objects cannot be deleted. Unlock them in the properties panel first.'); return }
  const run = () => {
    let msg = ''
    useDesign.getState().change(d => { msg = deleteEntities(d, sel) })
    useDesign.getState().select(null)
    useDesign.getState().notify([msg || plural(sel.length, 'item') + ' deleted. Press Ctrl+Z to undo.', lockedCount ? plural(lockedCount, 'locked item') + ' kept.' : ''].filter(Boolean).join(' '))
  }
  const buildings = sel.filter(x => x.kind === 'building').length, rooms = sel.filter(x => x.kind === 'room').length, objects = sel.length - buildings - rooms
  if (buildings || rooms || sel.length > 3) {
    const parts = [buildings ? plural(buildings, 'building') + ' with all floors, rooms and furniture' : '', rooms ? plural(rooms, 'room') + ' with their furniture' : '', objects ? plural(objects, 'object') : ''].filter(Boolean)
    st.askConfirm('Delete ' + parts.join(', ') + ' from the design? Exam room records and seat allotments are not deleted, and you can undo this.', run, {title: 'Delete ' + plural(sel.length, 'item') + '?'})
  } else run()
}

/** Ctrl+D: copies objects next to the originals; rooms and buildings use their own duplicate rules. */
export function duplicateSelection() {
  const st = useDesign.getState()
  const objIds = st.selection.filter(x => x.kind === 'object').map(x => x.id)
  const level = Math.max(0, st.level)
  const next: Selection[] = []
  let error = ''
  st.change(d => {
    if (objIds.length) next.push(...duplicateObjects(d, d.objects.filter(o => objIds.includes(o.id)), Math.max(st.grid, 0.5), Math.max(st.grid, 0.5), level))
    for (const s of st.selection) {
      if (s.kind === 'room') { const r = duplicateRoom(d, s.id, level); if (typeof r === 'string') error = r; else next.push(r) }
      if (s.kind === 'building') { const r = duplicateBuilding(d, s.id); if (typeof r === 'string') error = r; else next.push(r) }
    }
  })
  if (next.length) st.set({selection: next})
  st.notify(error || (next.length ? plural(next.length, 'copy', 'copies') + ' made. Drag to place them.' : 'Select something to duplicate.'))
}

/** Ctrl+A: every visible, unlocked object on the current floor (or on the campus grounds). */
export function selectAll() {
  const st = useDesign.getState()
  const d = st.design
  const ids = d.objects.filter(o => !o.hidden && !o.locked && (st.level < 0 ? !o.buildingId : levelOf(d, o) === st.level && !!o.buildingId)).map(o => ({kind: 'object' as const, id: o.id}))
  if (!ids.length && st.level < 0) { st.set({selection: d.buildings.map(b => ({kind: 'building' as const, id: b.id}))}); return }
  st.set({selection: ids})
  st.notify(plural(ids.length, 'object') + ' selected.')
}

/** Opens the room's floor and centres the plan or the camera on it. */
export function showRoom(room: Room) {
  const st = useDesign.getState()
  st.set({level: levelOf(st.design, room), inspect: null})
  st.focusOn(room.x, room.z, floorElevation(st.design.buildings.find(b => b.id === room.buildingId), room.floorId), Math.max(room.width, room.depth))
}

/** Stands inside a room in the 3D view. */
export function walkInside(room: Room) {
  const st = useDesign.getState()
  if (!allowFeature('school_design.view_3d')) return
  st.set({level: levelOf(st.design, room), view: '3d', inspect: room.id, tool: 'select', placing: null, selection: [], benchEdit: false, menu: null})
}

// ---------- placing things ----------

/** A classroom was made: ask for its benches. */
export function askForBenches(roomId: string) {
  const st = useDesign.getState(), r = st.design.rooms.find(x => x.id === roomId)
  if (r?.type === 'classroom') st.set({dialog: {kind: 'benches', roomId, fresh: true}})
}
/** Puts a library object at a point of the plan. `keep` stays ready for the next one. Used by the 2D plan, the 3D view and drag and drop. */
export function placeHere(key: string, x: number, z: number, keep = false) {
  const st = useDesign.getState(), extra = st.placeWith, level = st.level
  let res: Selection | string = ''
  st.change(d => {
    res = placeAsset(d, key, x, z, level)
    if (typeof res === 'string' || res.kind !== 'object') return
    const o = d.objects.find(v => v.id === (res as Selection).id)!
    if (!extra) return
    Object.assign(o, extra.patch)
    // chosen benches stand inside a room and clear of everything else
    const room = d.rooms.find(r => r.id === o.roomId), p = smartPlace(d, o, x, z, level, {smart: true, collisions: true})
    o.x = p.x; o.z = p.z
    const gap = room && isSeatingBench(o.asset) ? '' : isSeatingBench(o.asset) ? 'Click inside a room.' : ''
    if (gap || p.info.collision) { d.objects = d.objects.filter(v => v.id !== o.id); res = gap || (p.info.collision + '. Choose a free place.') }
    else if (room) o.name = 'Bench ' + d.objects.filter(v => v.roomId === room.id && isSeatingBench(v.asset)).length
  })
  const made = res as Selection | string, now = useDesign.getState()
  if (typeof made === 'string') { now.notify(made); if (!extra && !keep) now.set({tool: 'select', placing: null}); return }
  noteRecent(key)
  if (extra) {
    const left = extra.left - 1
    if (left > 0) { now.set({placeWith: {...extra, left}}); return }
    now.set({tool: 'select', placing: null, placeWith: null}); now.select(made); now.notify('All ' + extra.total + ' benches are placed.'); return
  }
  now.select(made)
  if (!keep) now.set({tool: 'select', placing: null})
  if (made.kind === 'room') { useDesign.getState().change(d => { const r = d.rooms.find(v => v.id === made.id); if (r && r.type !== 'classroom') furnishByType(d, r) }, {history: false}); if (!keep) askForBenches(made.id) }
}
/** A room drawn from corner to corner. */
export function drawRoomHere(x1: number, z1: number, x2: number, z2: number, keep = false) {
  const st = useDesign.getState(); let res: Selection | string = ''
  st.change(d => { res = drawRoom(d, x1, z1, x2, z2, st.level, st.roomType) })
  const made = res as Selection | string
  if (typeof made === 'string') { st.notify(made); return }
  st.select(made)
  if (!keep) { st.set({tool: 'select'}); askForBenches(made.id) }
}
/** Starts placing a library object: click the plan next. */
export function startPlacing(key: string) {
  const st = useDesign.getState(), a = assetOf(key)
  if (st.tool === 'place' && st.placing === key) { st.set({tool: 'select', placing: null, placeWith: null}); return }
  const outside = a.special === 'building' || a.category === 'Campus' || a.category === 'Vehicles' || a.category === 'Landscape'
  st.set({tool: 'place', placing: key, placeWith: null, selection: [], menu: null, gizmo: 'select', level: outside ? st.level : Math.max(0, st.level)})
}
export function addFloorTo(buildingId: string) {
  const st = useDesign.getState(), b = st.design.buildings.find(x => x.id === buildingId); if (!b) return
  let l = 0
  st.change(d => { l = addFloorAbove(d, buildingId) }); st.set({level: l, selection: []})
  st.notify(floorName(l) + ' added to ' + b.name + '.' + (b.floors.length === 1 && !st.design.objects.some(o => o.buildingId === b.id && o.asset === 'stairs') ? ' Add a staircase from the toolbox so people can reach it.' : ''))
}
/** Copies a floor with its rooms and furniture to a new floor on top. */
export function copyFloor(buildingId: string, level: number) {
  const st = useDesign.getState(); let res: number | string = 0
  st.change(d => { res = duplicateFloor(d, buildingId, level); if (typeof res !== 'string') connectFloors(d, buildingId) })
  const made = res as number | string
  if (typeof made === 'string') { st.notify(made); return }
  st.set({level: made, selection: []}); st.notify(floorName(level) + ' copied to ' + floorName(made) + '. Give the new rooms their classes when you are ready.')
}
export function removeFloorOf(buildingId: string, level: number) {
  const st = useDesign.getState(), b = st.design.buildings.find(x => x.id === buildingId), f = b?.floors.find(x => x.level === level); if (!b || !f) return
  const rooms = st.design.rooms.filter(r => r.floorId === f.id).length
  st.askConfirm('Remove ' + f.name + ' of ' + b.name + (rooms ? ' with ' + plural(rooms, 'room') + ' and their furniture' : '') + '? You can undo this.', () => {
    let msg = ''; const now = useDesign.getState()
    now.change(d => { msg = removeFloor(d, buildingId, level) }); now.set({level: Math.min(now.level, b.floors.length - 2), selection: []}); now.notify(msg)
  }, {title: 'Remove this floor?', confirmLabel: 'Remove'})
}
export function renameItem(s: Selection, name: string) {
  useDesign.getState().change(d => { const x = (s.kind === 'building' ? d.buildings : s.kind === 'room' ? d.rooms : d.objects).find(v => v.id === s.id); if (x) x.name = name })
}
/** Building the person works on: the selected one, the one of the selected room, or the first. */
export function currentBuilding(d: SchoolDesign, selection: Selection[]) {
  const ids = new Set(selection.map(s => s.id))
  return d.buildings.find(b => ids.has(b.id) || d.rooms.some(r => ids.has(r.id) && r.buildingId === b.id) || d.objects.some(o => ids.has(o.id) && o.buildingId === b.id)) ?? d.buildings[0]
}

// ---------- materials ----------

/** The thing under a point of the screen: an object, a room, or a building. */
export function thingAt(cx: number, cy: number): Selection | null {
  const st = useDesign.getState(), d = st.design, ground = groundFromScreen(cx, cy), ray = rayFromScreen(cx, cy)
  if (ray) {
    const hit = new Vector3(), box = new Box3(); let best: {s: Selection; dist: number} | null = null
    const test = (s: Selection, x: number, z: number, w: number, dep: number, y0: number, y1: number) => { box.min.set(x - w / 2, y0, z - dep / 2); box.max.set(x + w / 2, y1, z + dep / 2); const p = ray.intersectBox(box, hit); if (p) { const dist = p.distanceTo(ray.origin); if (!best || dist < best.dist) best = {s, dist} } }
    for (const o of d.objects) {
      if (o.hidden || (st.level < 0 ? !!o.buildingId : !!o.buildingId && levelOf(d, o) !== st.level)) continue
      const b = d.buildings.find(k => k.id === o.buildingId), y = floorElevation(b, o.floorId) + o.y, turned = Math.abs(o.rotation % 180) > 45 && Math.abs(o.rotation % 180) < 135
      if (assetOf(o.asset).surface) continue
      test({kind: 'object', id: o.id}, o.x, o.z, turned ? o.depth : o.width, turned ? o.width : o.depth, y, y + o.height)
    }
    if (st.level < 0) for (const b of d.buildings) for (const p of footprintParts(b)) test({kind: 'building', id: b.id}, p.x, p.z, p.width, p.depth, 0, buildingHeight(b) + 1)
    if (best) return (best as {s: Selection}).s
  }
  if (!ground) return null
  const {x, z} = ground
  if (!ray) { const o = d.objects.filter(k => !k.hidden && (st.level < 0 ? !k.buildingId : levelOf(d, k) === st.level && !!k.buildingId) && containsPoint({x: k.x, z: k.z, width: Math.abs(k.rotation % 180) > 45 ? k.depth : k.width, depth: Math.abs(k.rotation % 180) > 45 ? k.width : k.depth}, x, z)).pop(); if (o) return {kind: 'object', id: o.id} }
  if (st.level >= 0) { const r = d.rooms.find(k => levelOf(d, k) === st.level && containsPoint(k, x, z)); if (r) return {kind: 'room', id: r.id} }
  const b = d.buildings.find(k => footprintParts(k).some(p => containsPoint(p, x, z))); if (b) return {kind: 'building', id: b.id}
  const s = d.objects.filter(k => !k.hidden && !k.buildingId && assetOf(k.asset).surface && containsPoint(k, x, z)).pop()
  return s ? {kind: 'object', id: s.id} : null
}
/** Uses a material on the given things, or on the selection. */
export function applyLookTo(id: string, targets?: Selection[]) {
  const st = useDesign.getState(), l = LOOKS.find(x => x.id === id), to = targets ?? st.selection; if (!l) return
  if (!to.length) { st.notify('Select a building, a room or an object first, or drag ' + l.label.toLowerCase() + ' onto one.'); return }
  let msg = ''
  st.change(d => { msg = applyLook(d, l, to).message })
  st.notify(msg)
}
