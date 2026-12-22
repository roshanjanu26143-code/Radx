import {useEffect, useMemo, useRef} from 'react'
import {useFrame, useThree} from '@react-three/fiber'
import {PerspectiveCamera as PerspectiveCameraImpl, Vector3} from 'three'
import {roomFront} from '../examSync'
import {floorById, floorElevation} from '../geometry'
import {roomWall} from '../openings'
import {useDesign} from '../store'

const EYE = 1.6, SPEED = 2.4
const LOOK: Record<string, number> = {north: 0, west: Math.PI / 2, south: Math.PI, east: -Math.PI / 2}
/** Held movement keys and on-screen buttons. */
export const walkKeys = new Set<string>()
const KEYS: Record<string, string> = {w: 'forward', arrowup: 'forward', s: 'back', arrowdown: 'back', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right', q: 'turnLeft', e: 'turnRight'}

/** Stand inside one room at eye height: drag to look around, WASD or arrow keys to walk, Esc to leave. */
export function RoomInspection() {
  const id = useDesign(s => s.inspect)
  const design = useDesign(s => s.design)
  const {camera, gl, invalidate} = useThree()
  const room = design.rooms.find(r => r.id === id)
  const b = design.buildings.find(x => x.id === room?.buildingId)
  const base = room ? floorElevation(b, room.floorId) : 0
  const height = (floorById(b, room?.floorId)?.height ?? 3.4) - 0.25
  const look = useRef({yaw: 0, pitch: 0})
  const area = useMemo(() => { if (!room) return null; const m = roomWall(room) + 0.3; return {hx: Math.max(0, room.width / 2 - m), hz: Math.max(0, room.depth / 2 - m)} }, [room])

  useEffect(() => {
    const cam = camera as PerspectiveCameraImpl
    if (!id || !cam.isPerspectiveCamera) return
    const r = useDesign.getState().design.rooms.find(x => x.id === id); if (!r) return
    const before = {position: cam.position.clone(), quaternion: cam.quaternion.clone(), fov: cam.fov, order: cam.rotation.order}
    const front = roomFront(useDesign.getState().design, r), yaw = LOOK[front]
    look.current = {yaw, pitch: -0.12}
    // start at the back of the room, facing the board
    const back = (front === 'north' || front === 'south' ? r.depth : r.width) / 2 - 0.7
    cam.rotation.order = 'YXZ'
    cam.position.set(r.x + Math.sin(yaw) * back, base + EYE, r.z + Math.cos(yaw) * back)
    cam.fov = 68; cam.updateProjectionMatrix(); invalidate()
    const down = (e: PointerEvent) => {
      let x = e.clientX, y = e.clientY
      const move = (ev: PointerEvent) => {
        look.current.yaw += (ev.clientX - x) * 0.0042
        look.current.pitch = Math.max(-1.35, Math.min(1.35, look.current.pitch + (ev.clientY - y) * 0.0042))
        x = ev.clientX; y = ev.clientY; invalidate()
      }
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
    }
    const key = (e: KeyboardEvent) => {
      const act = KEYS[e.key.toLowerCase()]; if (!act || e.ctrlKey || e.metaKey) return
      if (e.type === 'keydown') { walkKeys.add(act); e.preventDefault() } else walkKeys.delete(act)
      invalidate()
    }
    const wheel = (e: WheelEvent) => { cam.fov = Math.max(30, Math.min(80, cam.fov + e.deltaY * 0.03)); cam.updateProjectionMatrix(); invalidate() }
    const clear = () => walkKeys.clear()
    gl.domElement.addEventListener('pointerdown', down); gl.domElement.addEventListener('wheel', wheel)
    window.addEventListener('keydown', key); window.addEventListener('keyup', key); window.addEventListener('blur', clear)
    return () => {
      gl.domElement.removeEventListener('pointerdown', down); gl.domElement.removeEventListener('wheel', wheel)
      window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); window.removeEventListener('blur', clear)
      clear()
      cam.rotation.order = before.order; cam.position.copy(before.position); cam.quaternion.copy(before.quaternion); cam.fov = before.fov; cam.updateProjectionMatrix(); invalidate()
    }
  }, [id, camera, gl, invalidate, base])

  useFrame((_, delta) => {
    if (!room || !area) return
    const l = look.current, step = SPEED * Math.min(delta, 0.05)
    if (walkKeys.size) {
      if (walkKeys.has('turnLeft')) l.yaw += step * 0.6
      if (walkKeys.has('turnRight')) l.yaw -= step * 0.6
      const f = Number(walkKeys.has('forward')) - Number(walkKeys.has('back')), side = Number(walkKeys.has('right')) - Number(walkKeys.has('left'))
      const v = new Vector3(-Math.sin(l.yaw) * f + Math.cos(l.yaw) * side, 0, -Math.cos(l.yaw) * f - Math.sin(l.yaw) * side)
      if (v.lengthSq()) camera.position.add(v.normalize().multiplyScalar(step))
      invalidate()
    }
    camera.position.set(Math.max(room.x - area.hx, Math.min(room.x + area.hx, camera.position.x)), base + EYE, Math.max(room.z - area.hz, Math.min(room.z + area.hz, camera.position.z)))
    camera.rotation.set(l.pitch, l.yaw, 0, 'YXZ')
  })

  if (!room) return null
  return <group>
    <mesh position={[room.x, base + height, room.z]} rotation={[Math.PI / 2, 0, 0]} raycast={() => null}>
      <planeGeometry args={[room.width, room.depth]}/><meshStandardMaterial color="#F4F2EC" roughness={0.95}/>
    </mesh>
    <pointLight position={[room.x, base + height - 0.4, room.z]} intensity={14} distance={Math.max(room.width, room.depth) * 1.6} decay={1.6} color="#FFF6E2"/>
  </group>
}
