import { allowFeature } from '../../subscription/entitlements'
import {deleteEntities, duplicateBuilding, duplicateObjects, duplicateRoom} from '../actions'
import {floorElevation, levelOf} from '../geometry'
import {useDesign} from '../store'
import type {Room, Selection} from '../types'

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
