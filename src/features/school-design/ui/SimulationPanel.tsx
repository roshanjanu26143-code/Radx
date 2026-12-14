import {useEffect, useMemo} from 'react'
import {CalendarDays, ClipboardList, DoorOpen, RefreshCw, UserRound, Users} from 'lucide-react'
import {loadExamData} from '../examSync'
import {floorElevation, levelOf, roomCode} from '../geometry'
import {examNames, sessionLabel, sessionSeating, sessionsFor, useSim, type RoomUsage} from '../simulation'
import {useDesign} from '../store'

export function useSimulationData(schoolId: string) {
  const {set, data, exam, session} = useSim()
  const reload = async () => {
    if (!schoolId) return
    set({loading: true, error: ''})
    try {
      const d = await loadExamData(schoolId)
      const names = examNames(d)
      const nextExam = names.includes(useSim.getState().exam) ? useSim.getState().exam : names[0] ?? ''
      const sessions = nextExam ? sessionsFor(d, nextExam) : []
      const nextSession = sessions.includes(useSim.getState().session) ? useSim.getState().session : sessions[0] ?? ''
      set({data: d, exam: nextExam, session: nextSession, loading: false})
    } catch (e) {
      set({loading: false, error: e instanceof Error ? e.message : 'Could not load exam data.'})
    }
  }
  return {reload, data, exam, session}
}

function focusRoom(u: RoomUsage) {
  const {design, set, focusOn} = useDesign.getState()
  useSim.getState().set({roomId: u.room?.id ?? '', studentId: ''})
  if (!u.room) return
  const b = design.buildings.find(x => x.id === u.room!.buildingId)
  set({level: levelOf(design, u.room)})
  focusOn(u.room.x, u.room.z, floorElevation(b, u.room.floorId), Math.max(u.room.width, u.room.depth) * 0.9)
}

/** Left sidebar in Exam Simulation mode: exam, session and the rooms in use. */
export function SimulationSidebar({schoolId}: {schoolId: string}) {
  const design = useDesign(s => s.design)
  const {data, exam, session, roomId, loading, error, set} = useSim()
  const {reload} = useSimulationData(schoolId)
  useEffect(() => { if (!data) void reload() }, [schoolId]) // eslint-disable-line react-hooks/exhaustive-deps
  const exams = useMemo(() => data ? examNames(data) : [], [data])
  const sessions = useMemo(() => data && exam ? sessionsFor(data, exam) : [], [data, exam])
  const seating = useMemo(() => data && exam && session ? sessionSeating(design, data, exam, session) : null, [design, data, exam, session])
  const totals = seating ? {students: seating.rooms.reduce((s, r) => s + r.assigned, 0), seats: seating.rooms.reduce((s, r) => s + r.capacity, 0)} : null
  return <aside className="sd-library sd-sim-side" aria-label="Exam simulation">
    <div className="sd-panel-head"><h3><ClipboardList size={15}/> Exam simulation</h3><button type="button" className="sd-link" onClick={() => void reload()} disabled={loading}><RefreshCw size={13}/> {loading ? 'Loading' : 'Refresh'}</button></div>
    <div className="sd-sim-controls">
      <label className="sd-field"><span>Exam</span><select value={exam} onChange={e => { const ex = e.target.value; const ss = data ? sessionsFor(data, ex) : []; set({exam: ex, session: ss[0] ?? '', roomId: '', studentId: ''}) }}>
        {!exams.length && <option value="">No exams scheduled</option>}{exams.map(x => <option key={x} value={x}>{x}</option>)}</select></label>
      <label className="sd-field"><span><CalendarDays size={12}/> Date / session</span><select value={session} onChange={e => set({session: e.target.value, roomId: '', studentId: ''})} disabled={!sessions.length}>
        {!sessions.length && <option value="">No sessions</option>}{sessions.map(x => <option key={x} value={x}>{sessionLabel(x)}</option>)}</select></label>
    </div>
    {error && <p className="sd-empty is-error">{error}</p>}
    {!error && data && !exams.length && <p className="sd-empty">No exams are scheduled yet. Create them in Academic → Exam Schedule.</p>}
    {!error && seating && !seating.rooms.length && <div className="sd-empty"><b>No saved seat allotment for this session.</b><br/>Generate and save it in Academic → Seat Allotment. The simulation never invents seating.</div>}
    {totals && seating!.rooms.length > 0 && <dl className="sd-stats sd-sim-totals"><div><dt>Students</dt><dd>{totals.students}</dd></div><div><dt>Rooms</dt><dd>{seating!.rooms.length}</dd></div><div><dt>Seats</dt><dd>{totals.seats}</dd></div></dl>}
    <ul className="sd-sim-rooms">
      {seating?.rooms.map(u => {
        const b = u.room ? design.buildings.find(x => x.id === u.room!.buildingId) : undefined
        const floor = b?.floors.find(f => f.id === u.room!.floorId)
        const pct = u.capacity ? Math.min(100, Math.round(u.assigned / u.capacity * 100)) : 100
        return <li key={u.examRoomId}>
          <button type="button" className={roomId && u.room?.id === roomId ? 'is-active' : ''} onClick={() => focusRoom(u)}>
            <span className="sd-sim-room-title"><DoorOpen size={13}/> <code>{u.room ? roomCode(design, u.room) : u.name}</code></span>
            <span className="sd-sim-room-meta">{u.room ? (b?.name ?? '') + ' · ' + (floor?.name ?? '') : 'Not placed in School Design'}</span>
            <span className="sd-meter"><i style={{width: pct + '%'}}/></span>
            <span className="sd-sim-room-meta">{u.assigned} / {u.capacity || '?'} seats · {Math.max(0, u.capacity - u.assigned)} empty</span>
          </button>
        </li>
      })}
    </ul>
    {seating && seating.unplaced > 0 && <p className="sd-hint is-warn">{seating.unplaced} allocated student(s) are in rooms that are not placed in this design or have fewer benches than the saved bench numbers. Save the design to link rooms.</p>}
  </aside>
}

/** Right panel in Exam Simulation mode: the focused room and its students. */
export function SimulationDetails() {
  const design = useDesign(s => s.design)
  const {data, exam, session, roomId, studentId, set} = useSim()
  const seating = useMemo(() => data && exam && session ? sessionSeating(design, data, exam, session) : null, [design, data, exam, session])
  const usage = seating?.rooms.find(r => r.room?.id === roomId)
  const student = usage?.seats.find(s => s.seat.student_person_id === studentId)
  if (!seating) return <aside className="sd-inspector"><div className="sd-panel-head"><h3>Room details</h3></div><p className="sd-empty">Choose an exam and session.</p></aside>
  if (!usage) return <aside className="sd-inspector"><div className="sd-panel-head"><h3>Room details</h3></div><p className="sd-empty">Select a room from the list to enter it in 3D and see each student at their bench.</p></aside>
  const b = design.buildings.find(x => x.id === usage.room!.buildingId)
  const floor = b?.floors.find(f => f.id === usage.room!.floorId)
  return <aside className="sd-inspector" aria-label="Room details">
    <div className="sd-panel-head"><h3><code>{roomCode(design, usage.room!)}</code></h3></div>
    <div className="sd-inspector-scroll">
      <dl className="sd-kv">
        <div><dt>Room</dt><dd>{usage.room!.name}</dd></div>
        <div><dt>Building</dt><dd>{b?.name} ({b?.code})</dd></div>
        <div><dt>Floor</dt><dd>{floor?.name}</dd></div>
        <div><dt>Class</dt><dd>{usage.room!.standard ? usage.room!.standard + (usage.room!.section ? ' · ' + usage.room!.section : '') : '—'}</dd></div>
      </dl>
      <dl className="sd-stats"><div><dt>Capacity</dt><dd>{usage.capacity}</dd></div><div><dt>Assigned</dt><dd>{usage.assigned}</dd></div><div><dt>Unused seats</dt><dd>{Math.max(0, usage.capacity - usage.assigned)}</dd></div></dl>
      {student && <div className="sd-student-card">
        <UserRound size={18}/>
        <div><b>{student.student?.full_name ?? student.seat.student_person_id}</b>
          <span>Roll {student.student?.roll ?? '—'} · Admission {student.seat.student_person_id}</span>
          <span>{student.standard} {student.section} · {student.subject}</span>
          <span>Bench {student.seat.bench_number}, seat {student.seat.seat_number}{!student.position ? ' (bench not found in design)' : ''}</span></div>
      </div>}
      <h4 className="sd-list-title"><Users size={13}/> Students ({usage.seats.length})</h4>
      <ul className="sd-student-list">{usage.seats.map(s => <li key={s.seat.student_person_id + s.seat.exam_schedule_id}>
        <button type="button" className={s.seat.student_person_id === studentId ? 'is-active' : ''} onClick={() => set({studentId: s.seat.student_person_id})}>
          <span className="sd-seat-no">B{s.seat.bench_number}·S{s.seat.seat_number}</span>
          <span><b>{s.student?.full_name ?? s.seat.student_person_id}</b><small>Roll {s.student?.roll ?? '—'} · {s.standard} {s.section}</small></span>
        </button></li>)}</ul>
    </div>
  </aside>
}
