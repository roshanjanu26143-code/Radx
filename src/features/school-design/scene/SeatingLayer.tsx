import {useLayoutEffect, useMemo, useRef} from 'react'
import {useThree, type ThreeEvent} from '@react-three/fiber'
import {Color, Matrix4, type InstancedMesh} from 'three'
import {seatSpots} from '../seating'
import {useDesign} from '../store'
import type {SeatOverlay} from './Blueprint'
import {usePublishLabels, type Label} from './Labels'
import {geometryOf, material} from './materials'
import {planSeatKey} from './PlanSymbols'

const m = new Matrix4(), c = new Color()
/** Same status colours as the 2D plan. */
const DISC = {free: '#22C55E', reserved: '#F59E0B', off: '#6B7280', taken: '#2563EB'}

/**
 * Seating in 3D, from the same seat records as the 2D plan: a student figure (coloured by class or paper) on every
 * taken seat and a coloured disc on every other seat. A click on a seat does what it does on the plan.
 */
export function SeatingLayer({overlay}: {overlay: SeatOverlay}) {
  const design = useDesign(s => s.design)
  const level = useDesign(s => s.level)
  const benchEdit = useDesign(s => s.benchEdit)
  const inspect = useDesign(s => s.inspect)
  const invalidate = useThree(s => s.invalidate)
  const spots = useMemo(() => {
    const floors = new Set(design.buildings.flatMap(b => b.floors.filter(f => level < 0 || f.level === level).map(f => f.id)))
    return seatSpots(design, design.rooms.filter(r => overlay.roomIds.has(r.id) && floors.has(r.floorId))).map(s => ({...s, view: overlay.views.get(planSeatKey(s.benchId, s.seat))})).filter(s => s.view)
  }, [design, overlay, level])
  const taken = useMemo(() => spots.filter(s => s.view!.status === 'taken'), [spots])
  const empty = useMemo(() => spots.filter(s => s.view!.status !== 'taken'), [spots])
  const body = useRef<InstancedMesh>(null), head = useRef<InstancedMesh>(null), disc = useRef<InstancedMesh>(null)

  useLayoutEffect(() => {
    const done = (mesh: InstancedMesh | null, count: number) => { if (!mesh) return; mesh.count = count; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; mesh.computeBoundingSphere() }
    taken.forEach((s, i) => {
      const active = s.view!.picked || s.view!.match
      c.set(s.view!.picked ? '#DC2626' : s.view!.match ? '#D97706' : s.view!.color ?? DISC.taken)
      m.makeScale(0.34, active ? 0.8 : 0.62, 0.3).setPosition(s.x, s.y + (active ? 0.87 : 0.78), s.z); body.current?.setMatrixAt(i, m); body.current?.setColorAt(i, c)
      m.makeScale(0.22, 0.24, 0.22).setPosition(s.x, s.y + (active ? 1.4 : 1.22), s.z); head.current?.setMatrixAt(i, m); head.current?.setColorAt(i, c.set('#E0B48C'))
    })
    done(body.current, taken.length); done(head.current, taken.length)
    empty.forEach((s, i) => { m.makeScale(0.32, 0.05, 0.32).setPosition(s.x, s.y + 0.62, s.z); disc.current?.setMatrixAt(i, m); disc.current?.setColorAt(i, c.set(DISC[s.view!.status])) })
    done(disc.current, empty.length)
    invalidate()
  }, [taken, empty, invalidate])

  // names only when few enough to read: the picked and found students, or a room being inspected
  const labels = useMemo<Label[]>(() => (taken.length <= 45 || inspect ? taken.filter(s => !inspect || s.roomId === inspect) : taken.filter(s => s.view!.picked || s.view!.match).slice(0, 40)).map(s => (
    {id: 'seat-' + planSeatKey(s.benchId, s.seat), kind: 'seat' as const, x: s.x, y: s.y + 1.55, z: s.z, title: s.view!.name ?? '', sub: s.view!.sub, active: s.view!.picked})), [taken, inspect])
  usePublishLabels('seats', labels)

  const click = (list: typeof spots) => (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5) return
    e.stopPropagation()
    const s = e.instanceId === undefined ? undefined : list[e.instanceId]
    if (s) overlay.onSeat?.(s.benchId, s.seat, s.roomId)
  }
  const pickable = benchEdit || inspect ? () => null : undefined
  return <group>
    <instancedMesh key={'b' + taken.length} ref={body} args={[geometryOf('cyl'), material('#ffffff'), Math.max(1, taken.length)]} castShadow frustumCulled={false} onClick={click(taken)} raycast={pickable}/>
    <instancedMesh key={'h' + taken.length} ref={head} args={[geometryOf('sphere'), material('#ffffff'), Math.max(1, taken.length)]} castShadow frustumCulled={false} onClick={click(taken)} raycast={pickable}/>
    <instancedMesh key={'f' + empty.length} ref={disc} args={[geometryOf('cyl'), material('#ffffff', 'matte', {opacity: 0.9}), Math.max(1, empty.length)]} frustumCulled={false} onClick={click(empty)} raycast={pickable}/>
  </group>
}
