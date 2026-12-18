import {useLayoutEffect, useMemo, useRef} from 'react'
import {useThree, type ThreeEvent} from '@react-three/fiber'
import {Color, Matrix4, type InstancedMesh} from 'three'
import {usePublishLabels, type Label} from './Labels'
import {useDesign} from '../store'
import {cohortColor, placeStudent, seatSpots, sessionCohorts, useSeating, type SeatSpot} from '../seating'
import {geometryOf, material} from './materials'

const m = new Matrix4(), c = new Color()

/**
 * Exam seating in 3D: a student figure (coloured by paper) on every taken seat and a disc on every free seat
 * of the rooms used for the session. Click a student to pick them, then click a free seat (or another student) to move or swap.
 */
export function SeatingLayer() {
  const design = useDesign(s => s.design)
  const benchEdit = useDesign(s => s.benchEdit)
  const {data, exam, session, roomIds, plan, picked, focusRoomId, set} = useSeating()
  const invalidate = useThree(s => s.invalidate)
  const cohorts = useMemo(() => data && exam && session ? sessionCohorts(data, exam, session) : [], [data, exam, session])
  const rooms = useMemo(() => design.rooms.filter(r => roomIds.includes(r.id)), [design, roomIds])
  const spots = useMemo(() => seatSpots(design, rooms), [design, rooms])
  const bySeat = useMemo(() => new Map(plan.map(p => [p.benchId + '#' + p.seat, p])), [plan])
  const taken = useMemo(() => spots.filter(s => bySeat.has(s.benchId + '#' + s.seat)), [spots, bySeat])
  const free = useMemo(() => spots.filter(s => s.available && !bySeat.has(s.benchId + '#' + s.seat)), [spots, bySeat])
  const blocked = useMemo(() => spots.filter(s => !s.available), [spots])
  const names = useMemo(() => data?.students ?? new Map(), [data])
  const body = useRef<InstancedMesh>(null), head = useRef<InstancedMesh>(null), disc = useRef<InstancedMesh>(null), cross = useRef<InstancedMesh>(null)

  useLayoutEffect(() => {
    taken.forEach((s, i) => {
      const p = bySeat.get(s.benchId + '#' + s.seat)!
      const active = p.studentId === picked
      c.set(active ? '#111827' : cohortColor(cohorts, p.scheduleId))
      m.makeScale(0.34, active ? 0.8 : 0.62, 0.3).setPosition(s.x, s.y + (active ? 0.87 : 0.78), s.z); body.current?.setMatrixAt(i, m); body.current?.setColorAt(i, c)
      m.makeScale(0.22, 0.24, 0.22).setPosition(s.x, s.y + (active ? 1.4 : 1.22), s.z); head.current?.setMatrixAt(i, m); head.current?.setColorAt(i, c.set('#E0B48C'))
    })
    ;[body.current, head.current].forEach(mesh => { if (!mesh) return; mesh.count = taken.length; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; mesh.computeBoundingSphere() })
    free.forEach((s, i) => { m.makeScale(0.32, 0.05, 0.32).setPosition(s.x, s.y + 0.62, s.z); disc.current?.setMatrixAt(i, m); disc.current?.setColorAt(i, c.set(picked ? '#22C55E' : '#9CA3AF')) })
    if (disc.current) { disc.current.count = free.length; disc.current.instanceMatrix.needsUpdate = true; if (disc.current.instanceColor) disc.current.instanceColor.needsUpdate = true; disc.current.computeBoundingSphere() }
    blocked.forEach((s, i) => { m.makeScale(0.26, 0.04, 0.26).setPosition(s.x, s.y + 0.62, s.z); cross.current?.setMatrixAt(i, m) })
    if (cross.current) { cross.current.count = blocked.length; cross.current.instanceMatrix.needsUpdate = true; cross.current.computeBoundingSphere() }
    invalidate()
  }, [taken, free, blocked, bySeat, picked, cohorts, invalidate])

  const labels = useMemo<Label[]>(() => taken.filter(s => s.roomId === focusRoomId).map(s => {
    const p = bySeat.get(s.benchId + '#' + s.seat)!
    const st = names.get(p.studentId)
    return {id: 'seat-' + p.studentId, kind: 'seat' as const, x: s.x, y: s.y + 1.55, z: s.z, title: st?.full_name ?? p.studentId,
      sub: 'Roll ' + (st?.roll ?? p.studentId), active: p.studentId === picked}
  }), [taken, focusRoomId, bySeat, names, picked])
  usePublishLabels('seats', labels)

  const moveTo = (s: SeatSpot) => {
    const st = useSeating.getState()
    const who = st.plan.find(p => p.studentId === st.picked)
    const scheduleId = who?.scheduleId ?? cohorts.find(co => co.students.some(x => x.person_id === st.picked))?.schedule.id
    if (!st.picked || !scheduleId) return false
    const occupant = st.plan.find(p => p.benchId === s.benchId && p.seat === s.seat)
    set({plan: placeStudent(st.plan, {studentId: st.picked, scheduleId}, s), picked: null, dirty: true, focusRoomId: s.roomId})
    if (occupant && !who) useDesign.getState().notify((names.get(occupant.studentId)?.full_name ?? occupant.studentId) + ' gave up the seat and is now in the unseated list.')
    return true
  }
  function clickStudent(s: SeatSpot) {
    const st = useSeating.getState()
    const p = st.plan.find(x => x.benchId === s.benchId && x.seat === s.seat)
    if (!p) return
    if (st.picked && st.picked !== p.studentId && moveTo(s)) return
    set({picked: st.picked === p.studentId ? null : p.studentId, focusRoomId: s.roomId})
  }
  const onStudent = (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); if (e.instanceId !== undefined) clickStudent(taken[e.instanceId]) }
  const onFree = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    if (e.instanceId === undefined) return
    const s = free[e.instanceId]
    if (!moveTo(s)) set({focusRoomId: s.roomId})
  }
  const pickable = benchEdit ? () => null : undefined
  if (!data || !session) return null
  return <group>
    <instancedMesh key={'b' + taken.length} ref={body} args={[geometryOf('cyl'), material('#ffffff'), Math.max(1, taken.length)]} castShadow frustumCulled={false} onClick={onStudent} raycast={pickable}/>
    <instancedMesh key={'h' + taken.length} ref={head} args={[geometryOf('sphere'), material('#ffffff'), Math.max(1, taken.length)]} castShadow frustumCulled={false} onClick={onStudent} raycast={pickable}/>
    <instancedMesh key={'f' + free.length} ref={disc} args={[geometryOf('cyl'), material('#ffffff', 'matte', {opacity: 0.9}), Math.max(1, free.length)]} frustumCulled={false} onClick={onFree} raycast={pickable}/>
    <instancedMesh key={'x' + blocked.length} ref={cross} args={[geometryOf('cyl'), material('#7F1D1D'), Math.max(1, blocked.length)]} frustumCulled={false} raycast={() => null}/>
  </group>
}
