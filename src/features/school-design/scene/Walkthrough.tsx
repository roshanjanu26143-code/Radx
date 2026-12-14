import {useEffect, useMemo, useRef} from 'react'
import {useFrame, useThree} from '@react-three/fiber'
import {PointerLockControls} from '@react-three/drei'
import {Vector3} from 'three'
import {elevationAtLevel, floorAtLevel, floorElevation, rotateXZ, wallPoint} from '../geometry'
import {useDesign} from '../store'
import type {SchoolDesign, Side} from '../types'
import {wallSolids, type Hole} from './BuildingLayer'

type Seg = [number, number, number, number]
const SIDES: Side[] = ['north', 'south', 'east', 'west']
const EYE = 1.6, RADIUS = 0.25

function sideSegments(r: {x: number; z: number; width: number; depth: number}, side: Side, holes: Hole[], height: number): Seg[] {
  const length = side === 'north' || side === 'south' ? r.width : r.depth
  const a = wallPoint(r, side, 0), b = wallPoint(r, side, 1)
  const dx = (b.x - a.x) / length, dz = (b.z - a.z) / length
  return wallSolids(length, height, holes).filter(s => s.v0 < 1.2 && s.v1 > 0.3).map(s => [a.x + dx * s.u0, a.z + dz * s.u0, a.x + dx * s.u1, a.z + dz * s.u1])
}

/** Wall segments that block walking on a level. */
function collisionSegments(d: SchoolDesign, level: number): Seg[] {
  const segs: Seg[] = []
  for (const b of d.buildings) {
    const floor = floorAtLevel(b, level)
    if (!floor) continue
    for (const side of SIDES) {
      const length = side === 'north' || side === 'south' ? b.width : b.depth
      const holes: Hole[] = level === 0 && side === b.entranceSide ? [{u0: b.entranceOffset * length - 1.4, u1: b.entranceOffset * length + 1.4, v0: 0, v1: 2.6, kind: 'entrance'}] : []
      segs.push(...sideSegments(b, side, holes, floor.height))
    }
    for (const r of d.rooms.filter(x => x.floorId === floor.id)) for (const side of SIDES) {
      const length = side === 'north' || side === 'south' ? r.width : r.depth
      const c = Math.min(length - 0.6, Math.max(0.6, r.doorOffset * length))
      segs.push(...sideSegments(r, side, side === r.doorSide ? [{u0: c - 0.5, u1: c + 0.5, v0: 0, v1: 2.1, kind: 'door'}] : [], floor.height))
    }
  }
  for (const o of d.objects) {
    if (o.asset !== 'wall' && o.asset !== 'boundary_wall') continue
    const b = d.buildings.find(x => x.id === o.buildingId)
    const lvl = b ? (b.floors.find(f => f.id === o.floorId)?.level ?? 0) : 0
    if (lvl !== level) continue
    const p1 = rotateXZ(-o.width / 2, 0, o.rotation), p2 = rotateXZ(o.width / 2, 0, o.rotation)
    segs.push([o.x + p1.x, o.z + p1.z, o.x + p2.x, o.z + p2.z])
  }
  return segs
}

const distToSeg = (px: number, pz: number, [x1, z1, x2, z2]: Seg) => {
  const dx = x2 - x1, dz = z2 - z1
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz))
}

/** First-person walkthrough: WASD / arrows to walk, mouse to look, stairs climb between floors, Esc to exit. */
export function Walkthrough({start}: {start: {x: number; z: number; level: number}}) {
  const {camera} = useThree()
  const design = useDesign(s => s.design)
  const keys = useRef(new Set<string>())
  const levelRef = useRef(start.level)
  const segsByLevel = useMemo(() => new Map<number, Seg[]>(), [design])
  const segs = (l: number) => { let v = segsByLevel.get(l); if (!v) { v = collisionSegments(design, l); segsByLevel.set(l, v) } return v }
  useEffect(() => {
    const b = design.buildings.find(x => x.floors.some(f => f.level === start.level))
    camera.position.set(start.x, (b ? elevationAtLevel(b, start.level) : 0) + EYE, start.z)
    camera.lookAt(start.x, camera.position.y, start.z - 5)
    levelRef.current = start.level
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start])
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current.add(e.key.toLowerCase())
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase())
    window.addEventListener('keydown', down); window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [])
  useFrame((_, delta) => {
    const k = keys.current
    const forward = camera.getWorldDirection(new Vector3()); forward.y = 0; forward.normalize()
    const right = new Vector3().crossVectors(forward, camera.up).normalize()
    const speed = (k.has('shift') ? 4.5 : 2.4) * Math.min(delta, 0.05)
    const move = new Vector3()
    if (k.has('w') || k.has('arrowup')) move.addScaledVector(forward, speed)
    if (k.has('s') || k.has('arrowdown')) move.addScaledVector(forward, -speed)
    if (k.has('a') || k.has('arrowleft')) move.addScaledVector(right, -speed)
    if (k.has('d') || k.has('arrowright')) move.addScaledVector(right, speed)
    const level = levelRef.current
    const blocked = (x: number, z: number) => segs(level).some(s => distToSeg(x, z, s) < RADIUS)
    let nx = camera.position.x + move.x, nz = camera.position.z
    if (blocked(nx, nz)) nx = camera.position.x
    nz = camera.position.z + move.z
    if (blocked(nx, nz)) nz = camera.position.z
    const half = Math.max(design.campus.width, design.campus.depth)
    nx = Math.max(-half, Math.min(half, nx)); nz = Math.max(-half, Math.min(half, nz))
    // stairs: walking along a staircase raises the eye smoothly to the next floor
    let y: number | null = null
    for (const o of design.objects) {
      if (o.asset !== 'stairs') continue
      const b = design.buildings.find(x => x.id === o.buildingId)
      const base = b?.floors.find(f => f.id === o.floorId)
      if (!b || !base || (base.level !== level && base.level !== level - 1)) continue
      const local = rotateXZ(nx - o.x, nz - o.z, -o.rotation)
      if (Math.abs(local.x) > o.width / 2 || Math.abs(local.z) > o.depth / 2) continue
      const t = Math.max(0, Math.min(1, (local.z + o.depth / 2) / o.depth))
      const e0 = floorElevation(b, base.id)
      y = e0 + t * base.height
      levelRef.current = t > 0.5 && b.floors.some(f => f.level === base.level + 1) ? base.level + 1 : base.level
      break
    }
    if (y === null) {
      const b = design.buildings.find(x => x.floors.some(f => f.level === levelRef.current))
      y = b ? elevationAtLevel(b, levelRef.current) : 0
    }
    camera.position.set(nx, camera.position.y + ((y + EYE) - camera.position.y) * Math.min(1, delta * 10), nz)
  })
  return <PointerLockControls makeDefault selector="#sd-walk-start" onUnlock={() => useDesign.getState().set({walk: false})}/>
}
