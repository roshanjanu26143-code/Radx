import {useLayoutEffect, useMemo, useRef} from 'react'
import {useThree} from '@react-three/fiber'
import {usePublishLabels, type Label} from './Labels'
import {Color, Matrix4, type InstancedMesh} from 'three'
import {useDesign} from '../store'
import {sessionSeating, useSim, type PlacedSeat} from '../simulation'
import {geometryOf, material} from './materials'

const m = new Matrix4(), c = new Color()

/** Seated students (orange) and empty seats (grey) for the chosen exam session. */
export function SimulationLayer() {
  const design = useDesign(s => s.design)
  const {data, exam, session, roomId, studentId, set} = useSim()
  const invalidate = useThree(s => s.invalidate)
  const seating = useMemo(() => data && exam && session ? sessionSeating(design, data, exam, session) : null, [design, data, exam, session])
  const placed = useMemo(() => seating?.rooms.flatMap(r => r.seats.filter(s => s.position)) ?? [], [seating])
  const empty = useMemo(() => seating?.rooms.flatMap(r => r.emptySeats) ?? [], [seating])
  const body = useRef<InstancedMesh>(null), head = useRef<InstancedMesh>(null), vacant = useRef<InstancedMesh>(null)
  useLayoutEffect(() => {
    placed.forEach((p, i) => {
      const {x, y, z} = p.position!
      const active = p.seat.student_person_id === studentId
      c.set(active ? '#DC2626' : '#F59E0B')
      m.makeScale(0.34, 0.62, 0.3).setPosition(x, y + 0.78, z); body.current?.setMatrixAt(i, m); body.current?.setColorAt(i, c)
      m.makeScale(0.22, 0.24, 0.22).setPosition(x, y + 1.22, z); head.current?.setMatrixAt(i, m); head.current?.setColorAt(i, c.set('#E0B48C'))
    })
    ;[body.current, head.current].forEach(mesh => { if (!mesh) return; mesh.count = placed.length; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; mesh.computeBoundingSphere() })
    empty.forEach((e, i) => { m.makeScale(0.3, 0.05, 0.3).setPosition(e.x, e.y + 0.6, e.z); vacant.current?.setMatrixAt(i, m) })
    if (vacant.current) { vacant.current.count = empty.length; vacant.current.instanceMatrix.needsUpdate = true; vacant.current.computeBoundingSphere() }
    invalidate()
  }, [placed, empty, studentId, invalidate])
  const labels = useMemo<Label[]>(() => placed.filter(p => p.room?.id === roomId).map((p: PlacedSeat) => ({
    id: 'seat-' + p.seat.student_person_id + p.seat.exam_schedule_id, kind: 'seat' as const, x: p.position!.x, y: p.position!.y + 1.5, z: p.position!.z,
    title: p.student?.full_name ?? p.seat.student_person_id, sub: 'Roll ' + (p.student?.roll ?? p.seat.student_person_id) + ' · B' + p.seat.bench_number + '/S' + p.seat.seat_number,
    active: p.seat.student_person_id === studentId, onClick: () => set({studentId: p.seat.student_person_id}),
  })), [placed, roomId, studentId, set])
  usePublishLabels('seats', labels)
  if (!seating) return null
  const pick = (i: number | undefined) => { if (i === undefined) return; const p = placed[i]; set({studentId: p.seat.student_person_id, roomId: p.room?.id ?? roomId}) }
  return <group>
    <instancedMesh key={'b' + placed.length} ref={body} args={[geometryOf('cyl'), material('#ffffff'), Math.max(1, placed.length)]} castShadow frustumCulled={false} onClick={e => { e.stopPropagation(); pick(e.instanceId) }}/>
    <instancedMesh key={'h' + placed.length} ref={head} args={[geometryOf('sphere'), material('#ffffff'), Math.max(1, placed.length)]} castShadow frustumCulled={false} onClick={e => { e.stopPropagation(); pick(e.instanceId) }}/>
    <instancedMesh key={'v' + empty.length} ref={vacant} args={[geometryOf('cyl'), material('#9CA3AF', 'matte', {opacity: 0.85}), Math.max(1, empty.length)]} frustumCulled={false} raycast={() => null}/>
  </group>
}
