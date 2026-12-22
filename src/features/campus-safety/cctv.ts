import { create } from 'zustand'
import { locate, type Rect } from '../school-design/geometry'
import { useDesign } from '../school-design/store'
import type { SchoolDesign } from '../school-design/types'
import { errorText, rpc, type Camera, type CameraLocation, type Place } from './api'
import { refreshCameras, useSafety } from './store'

/** What the person is doing with cameras on the School Design plan. */
interface CctvState { picked: string | null; placing: string | null; coverage: boolean; draft: { id: string; at: CameraLocation } | null; busy: boolean; hot: { cameraId: string; at: CameraLocation; roomId: string | null } | null; set: (p: Partial<CctvState>) => void }
export const useCctv = create<CctvState>(set => ({ picked: null, placing: null, coverage: true, draft: null, busy: false, hot: null, set: p => set(p) }))

export const DEFAULT_VIEW = { mount_height: 2.6, rotation: 0, fov: 90, range_m: 8 }
const round = (v: number) => Math.round(v * 100) / 100
/** Compass style: 0 = up on the plan, 90 = right. */
export const direction = (deg: number) => ({ x: Math.sin(deg * Math.PI / 180), z: -Math.cos(deg * Math.PI / 180) })

/** Where a point is in the school's design, as the camera's location. */
export function locationAt(x: number, z: number, level: number, before?: CameraLocation): CameraLocation {
  const design = useDesign.getState().design, hit = locate(design, x, z, Math.max(0, level))
  const place: Place = hit.roomId ? 'room' : hit.buildingId ? (before?.place && before.place !== 'room' && before.place !== 'outdoor' ? before.place : 'corridor') : before?.place === 'entrance' || before?.place === 'other' ? before.place : 'outdoor'
  return { ...DEFAULT_VIEW, ...before, state: 'ok', building_id: hit.buildingId ?? null, floor_id: hit.floorId ?? null, room_id: hit.roomId ?? null, level: hit.buildingId ? Math.max(0, level) : 0, place, place_label: hit.roomId ? '' : before?.place_label ?? '', x: round(x), z: round(z) }
}
export async function saveLocation(schoolId: string, camera: Camera, at: CameraLocation | null) {
  useCctv.setState({ busy: true, ...(at ? { draft: { id: camera.id, at } } : {}) })
  try {
    await rpc('safety_place_camera', { p_school_id: schoolId, p_camera_id: camera.id, p_location: at && { building_id: at.building_id, floor_id: at.floor_id, room_id: at.room_id, place: at.place, place_label: at.place_label, x: at.x, z: at.z, rotation: at.rotation, fov: at.fov, range_m: at.range_m, mount_height: at.mount_height } })
    useDesign.getState().notify(at ? `${camera.code} saved on the plan.` : `${camera.code} removed from the plan. The camera itself stays registered.`)
  } catch (e) { useDesign.getState().notify(errorText(e)) }
  await refreshCameras(schoolId)
  useCctv.setState({ busy: false, draft: null })
}
export const locationOf = (c: Camera, draft: CctvState['draft']) => draft?.id === c.id ? draft.at : c.location

/** Opens the right floor and moves the plan to a camera. */
export function focusCamera(at: CameraLocation) {
  if (at.x == null || at.z == null) return
  const st = useDesign.getState()
  st.set({ level: at.level ?? 0, selection: [], inspect: null })
  st.focusOn(at.x, at.z, 0, Math.max(14, (at.range_m ?? 8) * 2.4))
}

/** Walls around a camera: its own room, or the building and the rooms next to it on the same floor. */
export function wallsFor(design: SchoolDesign, at: CameraLocation): { inside?: Rect; outside: Rect[] } {
  const room = design.rooms.find(r => r.id === at.room_id)
  if (room) return { inside: room, outside: [] }
  const b = design.buildings.find(x => x.id === at.building_id)
  return b ? { inside: b, outside: design.rooms.filter(r => r.buildingId === b.id && r.floorId === at.floor_id) } : { outside: design.buildings }
}
/** Outline of what the camera can see: a fan, cut off at the walls. Doors and windows are not counted. */
export function coverage(at: CameraLocation, { inside: room, outside }: { inside?: Rect; outside: Rect[] }): [number, number][] {
  const x = at.x ?? 0, z = at.z ?? 0, fov = Math.min(360, at.fov ?? 90), range = at.range_m ?? 8, steps = Math.max(6, Math.round(fov / 2))
  const out: [number, number][] = fov >= 360 ? [] : [[x, z]]
  for (let i = 0; i <= steps; i++) {
    const d = direction((at.rotation ?? 0) - fov / 2 + fov * i / steps)
    let len = range
    if (room) {
      const x0 = room.x - room.width / 2, x1 = room.x + room.width / 2, z0 = room.z - room.depth / 2, z1 = room.z + room.depth / 2
      if (d.x > 1e-6) len = Math.min(len, Math.max(0, (x1 - x) / d.x)); if (d.x < -1e-6) len = Math.min(len, Math.max(0, (x0 - x) / d.x))
      if (d.z > 1e-6) len = Math.min(len, Math.max(0, (z1 - z) / d.z)); if (d.z < -1e-6) len = Math.min(len, Math.max(0, (z0 - z) / d.z))
    }
    for (const o of outside) {
      const near: number[] = [], far: number[] = []; let miss = false
      for (const [p, v, c, size] of [[x, d.x, o.x, o.width], [z, d.z, o.z, o.depth]]) {
        if (Math.abs(v) < 1e-6) { if (Math.abs(p - c) > size / 2) miss = true; continue }
        const a = (c - size / 2 - p) / v, b = (c + size / 2 - p) / v; near.push(Math.min(a, b)); far.push(Math.max(a, b))
      }
      const from = Math.max(...near), to = Math.min(...far)
      if (!miss && from > 0.01 && from < to) len = Math.min(len, from)
    }
    out.push([x + d.x * len, z + d.z * len])
  }
  return out
}
export const pickedCamera = () => useSafety.getState().list?.cameras.find(c => c.id === useCctv.getState().picked)
