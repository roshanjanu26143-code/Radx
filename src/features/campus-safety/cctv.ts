import { create } from 'zustand'
import { elevationAtLevel, floorElevation, floorById, locate, type Rect } from '../school-design/geometry'
import { roomWall } from '../school-design/openings'
import { lookFrom } from '../school-design/walkStore'
import { useDesign, type ViewFrom } from '../school-design/store'
import type { SchoolDesign } from '../school-design/types'
import { errorText, placeText, rpc, type Camera, type CameraLocation, type Place } from './api'
import { refreshCameras, useSafety } from './store'

/** What the person is doing with cameras on the School Design plan. */
interface CctvState { picked: string | null; placing: string | null; coverage: boolean; draft: { id: string; at: CameraLocation } | null; adding: boolean; busy: boolean; hot: { cameraId: string; at: CameraLocation; roomId: string | null } | null; set: (p: Partial<CctvState>) => void }
export const useCctv = create<CctvState>(set => ({ picked: null, placing: null, coverage: true, draft: null, adding: false, busy: false, hot: null, set: p => set(p) }))

export const DEFAULT_VIEW = { mount_height: 2.6, rotation: 0, fov: 90, range_m: 8 }
const round = (v: number) => Math.round(v * 100) / 100
/** Compass style: 0 = up on the plan, 90 = right. */
export const direction = (deg: number) => ({ x: Math.sin(deg * Math.PI / 180), z: -Math.cos(deg * Math.PI / 180) })

/** Where a point is in the school's design, as the camera's location. */
export function locationAt(x: number, z: number, level: number, before?: CameraLocation): CameraLocation {
  const design = useDesign.getState().design, hit = locate(design, x, z, Math.max(0, level))
  const place: Place = hit.roomId ? 'room' : hit.buildingId ? (before?.place && before.place !== 'room' && before.place !== 'outdoor' ? before.place : 'corridor') : before?.place === 'entrance' || before?.place === 'other' ? before.place : 'outdoor'
  // a new camera in a room looks towards the middle of it
  const room = before ? undefined : design.rooms.find(r => r.id === hit.roomId), aim = room ? { rotation: (Math.round(Math.atan2(room.x - x, z - room.z) * 180 / Math.PI / 5) * 5 + 360) % 360 } : {}
  return { ...DEFAULT_VIEW, ...aim, ...before, state: 'ok', building_id: hit.buildingId ?? null, floor_id: hit.floorId ?? null, room_id: hit.roomId ?? null, level: hit.buildingId ? Math.max(0, level) : 0, place, place_label: hit.roomId ? '' : before?.place_label ?? '', x: round(x), z: round(z) }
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

/** Height of the camera above the ground, kept below the ceiling of its floor. */
export function cameraHeight(design: SchoolDesign, at: CameraLocation) {
  const b = design.buildings.find(x => x.id === at.building_id), floor = floorById(b, at.floor_id ?? undefined), up = at.mount_height ?? DEFAULT_VIEW.mount_height
  return b ? { floor: floor ? floorElevation(b, floor.id) : elevationAtLevel(b, at.level ?? 0), up: Math.min(up, (floor?.height ?? 3.4) - 0.35) } : { floor: 0, up }
}
/** The planned view of a camera in the 3D school. Its tilt is not stored, so it looks at the middle of its range. */
export function viewOf(design: SchoolDesign, c: Camera, at: CameraLocation): ViewFrom | null {
  if (at.x == null || at.z == null) return null
  const room = design.rooms.find(r => r.id === at.room_id), box = room ?? design.buildings.find(b => b.id === at.building_id), { floor, up } = cameraHeight(design, at)
  // a camera drawn on the wall line looks out from the inner side of that wall
  const gap = room ? roomWall(room) + 0.12 : 0.35, keep = (v: number, mid: number, size: number) => { const h = Math.max(0, size / 2 - gap); return Math.max(mid - h, Math.min(mid + h, v)) }
  const range = at.range_m ?? DEFAULT_VIEW.range_m
  return { id: c.id, title: `${c.code} ${c.name}`, place: placeText(at), x: box ? keep(at.x, box.x, box.width) : at.x, z: box ? keep(at.z, box.z, box.depth) : at.z, y: floor + up,
    yaw: -(at.rotation ?? 0) * Math.PI / 180, pitch: -Math.max(0.12, Math.min(0.75, Math.atan2(up - 1, range * 0.55))), fov: at.fov ?? DEFAULT_VIEW.fov, range }
}
export function previewCamera(c: Camera) {
  const v = viewOf(useDesign.getState().design, c, locationOf(c, useCctv.getState().draft))
  if (v) { useCctv.setState({ picked: c.id, placing: null }); lookFrom(v) }
}
/** The next or previous camera that has a place on the plan. */
export function previewNext(step: 1 | -1) {
  const list = (useSafety.getState().list?.cameras ?? []).filter(c => c.location.x != null), i = list.findIndex(c => c.id === useDesign.getState().viewFrom?.id)
  if (list.length) previewCamera(list[(i + step + list.length) % list.length])
}
/** First free ID in the school's own numbering: CAM-001, CAM-002 … */
export function nextCode(cameras: Camera[]) {
  const used = new Set(cameras.map(c => c.code))
  for (let n = 1; ; n++) { const code = 'CAM-' + String(n).padStart(3, '0'); if (!used.has(code)) return code }
}
