import {useEffect, useMemo} from 'react'
import {Armchair, CalendarDays, CheckSquare, DoorOpen, Eraser, Hand, MousePointer2, Plus, RefreshCw, RotateCw, Square, Trash2, UserMinus, UserRound, Users, Wand2} from 'lucide-react'
import type {MixRule} from '../../exam-seating/engine'
import {assetOf, isSeatingBench} from '../assets'
import {benchCapacity, benchNumbersFor, loadExamData} from '../examSync'
import {floorElevation, levelOf, roomCode} from '../geometry'
import {BENCH_ASSETS, SPACING, autoBenches, autoSeat, cleanPlan, cohortColor, examCapableRooms, examNames, gridSeats, planFromSaved, seatsNeeded, sessionCohorts, sessionLabel, sessionsFor, unseat, usableSeats, useSeating, type BenchAsset, type Spacing} from '../seating'
import {roomFront} from '../examSync'
import {useDesign} from '../store'
import {deleteSelection} from './commands'
import type {Room} from '../types'

const MIX_RULES: {value: MixRule; label: string}[] = [
  {value: 'standard', label: 'Keep the same standard apart'},
  {value: 'class', label: 'Keep the same class (standard + section) apart'},
  {value: 'subject', label: 'Keep the same subject apart'},
  {value: 'none', label: 'No mixing rule (fill in order)'},
]

/** Picks the rooms a session starts with: rooms already used by its saved seats, else exam rooms that have benches. */
function defaultRooms(roomsUsed: string[]): string[] {
  if (roomsUsed.length) return roomsUsed
  const d = useDesign.getState().design
  const capable = examCapableRooms(d)
  const withSeats = capable.filter(r => r.examAvailable && usableSeats(d, r) > 0)
  return (withSeats.length ? withSeats : capable.filter(r => r.examAvailable)).map(r => r.id)
}

/** Loads the plan of the chosen session from saved seats. */
export function openSession(exam: string, session: string) {
  const st = useSeating.getState()
  const d = useDesign.getState().design
  if (!st.data || !exam || !session) { st.set({exam, session, plan: [], roomIds: defaultRooms([]), dirty: false, picked: null}); return 0 }
  const {plan, lost} = planFromSaved(d, st.data, exam, session)
  const order = examCapableRooms(d).map(r => r.id)
  const used = [...new Set(plan.map(p => p.roomId))].sort((a, b) => order.indexOf(a) - order.indexOf(b))
  st.set({exam, session, plan, roomIds: defaultRooms(used), dirty: false, picked: null, focusRoomId: used[0] ?? ''})
  return lost
}

export async function reloadSeatingData(schoolId: string, keepPlan = false) {
  const st = useSeating.getState()
  if (!schoolId) return
  st.set({loading: true, error: ''})
  try {
    const data = await loadExamData(schoolId)
    const names = examNames(data)
    const exam = names.includes(st.exam) ? st.exam : names[0] ?? ''
    const sessions = exam ? sessionsFor(data, exam) : []
    const session = sessions.includes(st.session) ? st.session : sessions[0] ?? ''
    st.set({data, loading: false})
    if (keepPlan && exam === st.exam && session === st.session) return
    const lost = openSession(exam, session)
    if (lost) useDesign.getState().notify(lost + ' saved seat(s) are on rooms or benches that are not in this school plan any more. Seat those students again and save.')
  } catch (e) {
    st.set({loading: false, error: e instanceof Error ? e.message : 'Could not load exam data.'})
  }
}

export function focusRoom(room: Room) {
  const {design, set, focusOn} = useDesign.getState()
  useSeating.getState().set({focusRoomId: room.id})
  const b = design.buildings.find(x => x.id === room.buildingId)
  set({level: levelOf(design, room)})
  focusOn(room.x, room.z, floorElevation(b, room.floorId), Math.max(room.width, room.depth) * 0.9)
}

const confirmLeave = () => !useSeating.getState().dirty || window.confirm('You have unsaved seating for this session. Discard it?')

/** Left panel: exam session, student dataset, rooms, bench setup and student setup. */
export function SeatingSidebar({schoolId, onSave}: {schoolId: string; onSave: () => void}) {
  const design = useDesign(s => s.design)
  const benchEdit = useDesign(s => s.benchEdit)
  const placing = useDesign(s => s.placing)
  const st = useSeating()
  const {data, exam, session, roomIds, plan, loading, error, rule, benchAsset, spacing, benchMode, studentMode, picked, dirty, set} = st
  useEffect(() => { if (!data) void reloadSeatingData(schoolId) }, [schoolId]) // eslint-disable-line react-hooks/exhaustive-deps
  // benches deleted, shrunk or marked unavailable lose their students
  useEffect(() => { const next = cleanPlan(design, useSeating.getState().plan); if (next.length !== useSeating.getState().plan.length || next.some((p, i) => p !== useSeating.getState().plan[i])) set({plan: next, dirty: true}) }, [design, set])

  const exams = useMemo(() => data ? examNames(data) : [], [data])
  const sessions = useMemo(() => data && exam ? sessionsFor(data, exam) : [], [data, exam])
  const cohorts = useMemo(() => data && exam && session ? sessionCohorts(data, exam, session) : [], [data, exam, session])
  const students = cohorts.reduce((n, c) => n + c.students.length, 0)
  const capable = useMemo(() => examCapableRooms(design), [design])
  const chosen = capable.filter(r => roomIds.includes(r.id))
  const seats = chosen.reduce((n, r) => n + usableSeats(design, r), 0)
  const seatedIds = new Set(plan.map(p => p.studentId))
  const unseated = cohorts.flatMap(c => c.students.filter(s => !seatedIds.has(s.person_id)).map(s => ({s, c})))
  const perRoom = useMemo(() => { const m = new Map<string, number>(); plan.forEach(p => m.set(p.roomId, (m.get(p.roomId) ?? 0) + 1)); return m }, [plan])
  const notify = useDesign.getState().notify
  const needed = seatsNeeded(cohorts, rule, assetOf(benchAsset).seats ?? 1)

  const toggleRoom = (id: string) => {
    if (roomIds.includes(id) && perRoom.get(id) && !window.confirm('Remove this room from the session? Its ' + perRoom.get(id) + ' seated student(s) become unseated.')) return
    const order = capable.map(r => r.id)
    const next = roomIds.includes(id) ? roomIds.filter(x => x !== id) : [...roomIds, id].sort((a, b) => order.indexOf(a) - order.indexOf(b))
    set({roomIds: next, plan: plan.filter(p => next.includes(p.roomId)), dirty: dirty || !!perRoom.get(id)})
  }
  const setupBenches = (needed: number | null) => {
    if (!chosen.length) { notify('Tick at least one room first.'); return }
    if (chosen.some(r => usableSeats(design, r) > 0) && !window.confirm('Replace the benches in ' + (needed === null ? 'the ticked rooms' : 'the rooms needed') + ' with a new exam layout? Students seated in those rooms are unseated.')) return
    let res: ReturnType<typeof autoBenches> = {rooms: 0, benches: 0, seats: 0, short: 0}
    useDesign.getState().change(d => { res = autoBenches(d, chosen.map(r => r.id), benchAsset, spacing, needed) })
    const touched = new Set(useDesign.getState().design.objects.filter(o => isSeatingBench(o.asset)).map(o => o.id))
    set({plan: plan.filter(p => touched.has(p.benchId)), dirty: true})
    notify(res.benches + ' bench(es) with ' + res.seats + ' seats laid out in ' + res.rooms + ' room(s).' + (res.short ? ' Still ' + res.short + ' seat(s) short: tick more rooms and run it again.' : ''))
  }
  const seatAll = () => {
    if (!students) { notify('No students found for this session. Check that the exam schedule standards and sections match the students.'); return }
    if (!seats) { notify('The ticked rooms have no benches yet. Set up benches first.'); return }
    if (plan.length && !window.confirm('Re-seat every student of this session automatically? Manual changes are replaced.')) return
    const res = autoSeat(useDesign.getState().design, chosen.map(r => r.id), cohorts, rule)
    set({plan: res.plan, dirty: true, picked: null, focusRoomId: res.plan[0]?.roomId ?? ''})
    notify(res.plan.length + ' student(s) seated.' + (res.unseated ? ' ' + res.unseated + ' could not be seated: only ' + res.capacity + ' usable seats. Add benches or rooms.' : '') + (res.sameBench ? ' ' + res.sameBench + ' bench(es) could not avoid seating the same group together.' : ''))
  }
  const placeBench = (key: BenchAsset) => {
    const ds = useDesign.getState()
    const room = design.rooms.find(r => r.id === useSeating.getState().focusRoomId) ?? chosen[0]
    if (!room) { notify('Tick a room and click it in the list first.'); return }
    if (ds.level < 0 || ds.level !== levelOf(design, room)) focusRoom(room)
    ds.set({tool: 'place', placing: key, selection: []})
    notify('Click inside ' + roomCode(design, room) + ' to place the bench. Shift keeps placing, Esc stops.')
  }
  const setBenchEdit = (on: boolean) => {
    useDesign.getState().set({benchEdit: on, tool: 'select', placing: null, selection: []})
    if (on) { const room = design.rooms.find(r => r.id === useSeating.getState().focusRoomId) ?? chosen[0]; if (room) focusRoom(room) }
  }

  return <aside className="sd-library sd-seat-side" aria-label="Exam seating setup">
    <div className="sd-panel-head"><h3><Armchair size={15}/> Exam seating</h3><button type="button" className="sd-link" onClick={() => { if (confirmLeave()) void reloadSeatingData(schoolId) }} disabled={loading}><RefreshCw size={13}/> {loading ? 'Loading' : 'Refresh'}</button></div>
    <div className="sd-seat-scroll">
      <div className="sd-sim-controls">
        <label className="sd-field"><span>Exam</span><select value={exam} onChange={e => { if (!confirmLeave()) return; const ex = e.target.value; openSession(ex, data ? sessionsFor(data, ex)[0] ?? '' : '') }}>
          {!exams.length && <option value="">No exams scheduled</option>}{exams.map(x => <option key={x} value={x}>{x}</option>)}</select></label>
        <label className="sd-field"><span><CalendarDays size={12}/> Date and time</span><select value={session} onChange={e => { if (confirmLeave()) openSession(exam, e.target.value) }} disabled={!sessions.length}>
          {!sessions.length && <option value="">No sessions</option>}{sessions.map(x => <option key={x} value={x}>{sessionLabel(x)}</option>)}</select></label>
      </div>
      {error && <p className="sd-empty is-error">{error}</p>}
      {!error && data && !exams.length && <p className="sd-empty">No exams are scheduled yet. Create them in Academic → Exam Schedule, then come back here.</p>}

      {session && <>
        <dl className="sd-stats sd-sim-totals">
          <div><dt>Students</dt><dd>{students}</dd></div><div><dt>Seats</dt><dd className={seats < students ? 'is-warn' : ''}>{seats}</dd></div><div><dt>Seated</dt><dd>{plan.length}</dd></div>
        </dl>
        <ul className="sd-seat-cohorts">{cohorts.map(c => <li key={c.schedule.id}><i style={{background: cohortColor(cohorts, c.schedule.id)}}/>
          <span><b>{c.schedule.standard_name}{c.schedule.section_name ? ' · ' + c.schedule.section_name : ''}</b> {c.schedule.subject_name}</span><em className={c.students.length ? '' : 'is-warn'}>{c.students.length}</em></li>)}</ul>
        {cohorts.some(c => !c.students.length) && <p className="sd-hint is-warn sd-pad">A paper has no students. The student's standard and section must match the exam schedule.</p>}

        <h4 className="sd-step"><span>1</span> Rooms for this session</h4>
        {!capable.length ? <p className="sd-empty">The school plan has no classrooms or halls yet. Draw them in School Design.</p> :
          <ul className="sd-seat-rooms">{capable.map(r => {
            const on = roomIds.includes(r.id), cap = usableSeats(design, r), used = perRoom.get(r.id) ?? 0
            return <li key={r.id} className={st.focusRoomId === r.id ? 'is-active' : ''}>
              <button type="button" className="sd-seat-check" onClick={() => toggleRoom(r.id)} aria-pressed={on} title={on ? 'Used for this session' : 'Not used'}>{on ? <CheckSquare size={15}/> : <Square size={15}/>}</button>
              <button type="button" className="sd-seat-room" onClick={() => focusRoom(r)}><code>{roomCode(design, r)}</code><small>{r.name} · {cap ? used + ' / ' + cap + ' seats' : 'no benches'}</small></button>
            </li>
          })}</ul>}

        <h4 className="sd-step"><span>2</span> Benches</h4>
        <div className="sd-segment sd-seat-mode"><button type="button" className={benchMode === 'auto' ? 'is-active' : ''} onClick={() => { set({benchMode: 'auto'}); setBenchEdit(false) }}><Wand2 size={13}/> Auto</button>
          <button type="button" className={benchMode === 'manual' ? 'is-active' : ''} onClick={() => { set({benchMode: 'manual'}); setBenchEdit(true) }}><Hand size={13}/> Manual</button></div>
        <div className="sd-seat-box">
          <label className="sd-field"><span>Bench type</span><select value={benchAsset} onChange={e => set({benchAsset: e.target.value as BenchAsset})}>{BENCH_ASSETS.map(b => <option key={b.key} value={b.key}>{b.label}</option>)}</select></label>
          {benchMode === 'auto' ? <>
            <label className="sd-field"><span>Spacing</span><select value={spacing} onChange={e => set({spacing: e.target.value as Spacing})}>{(Object.keys(SPACING) as Spacing[]).map(k => <option key={k} value={k}>{SPACING[k].label}</option>)}</select></label>
            {needed > students && <p className="sd-hint">{needed} seats are laid out so no two students of the same {rule === 'class' ? 'class' : rule} share a bench.</p>}
            <p className="sd-hint">A full layout of the ticked rooms gives {chosen.reduce((n, r) => n + gridSeats(r, roomFront(design, r), benchAsset, spacing), 0)} seats.</p>
            <div className="sd-actions">
              <button type="button" className="is-primary" onClick={() => setupBenches(needed)} disabled={!students}><Wand2 size={13}/> Benches for {students} students</button>
              <button type="button" onClick={() => setupBenches(null)}>Fill every ticked room</button>
            </div>
          </> : <>
            <p className="sd-hint">Click a bench to select it, drag it to move, use the corner squares to resize and the blue knob to rotate. <kbd>Del</kbd> deletes, <kbd>R</kbd> turns 90°.</p>
            <div className="sd-actions">
              <button type="button" className={placing === benchAsset ? 'is-primary' : ''} onClick={() => placeBench(benchAsset)}><Plus size={13}/> Add bench</button>
              <button type="button" className={benchEdit && !placing ? 'is-primary' : ''} onClick={() => setBenchEdit(true)}><MousePointer2 size={13}/> Move benches</button>
            </div>
          </>}
        </div>

        <h4 className="sd-step"><span>3</span> Students</h4>
        <div className="sd-segment sd-seat-mode"><button type="button" className={studentMode === 'auto' ? 'is-active' : ''} onClick={() => set({studentMode: 'auto'})}><Wand2 size={13}/> Auto</button>
          <button type="button" className={studentMode === 'manual' ? 'is-active' : ''} onClick={() => { set({studentMode: 'manual'}); setBenchEdit(false); if (benchMode === 'manual') set({benchMode: 'auto'}) }}><Hand size={13}/> Manual</button></div>
        <div className="sd-seat-box">
          {studentMode === 'auto' ? <>
            <label className="sd-field"><span>Mixing rule</span><select value={rule} onChange={e => set({rule: e.target.value as MixRule})}>{MIX_RULES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}</select></label>
            <div className="sd-actions"><button type="button" className="is-primary" onClick={seatAll}><Users size={13}/> Seat all students</button>
              {plan.length > 0 && <button type="button" onClick={() => { if (window.confirm('Unseat every student of this session?')) set({plan: [], dirty: true, picked: null}) }}><Eraser size={13}/> Clear</button>}</div>
          </> : <>
            <p className="sd-hint">{picked ? 'Now click a green seat in 3D, or another student to swap.' : 'Pick a student below (or click one in 3D), then click a free seat.'}</p>
            {unseated.length ? <ul className="sd-student-list sd-seat-unseated">{unseated.slice(0, 300).map(({s, c}) => <li key={s.person_id}>
              <button type="button" className={picked === s.person_id ? 'is-active' : ''} onClick={() => set({picked: picked === s.person_id ? null : s.person_id})}>
                <i className="sd-dot" style={{background: cohortColor(cohorts, c.schedule.id)}}/><span><b>{s.full_name}</b><small>Roll {s.roll} · {c.schedule.standard_name} {c.schedule.section_name}</small></span></button></li>)}</ul>
              : <p className="sd-hint">Every student is seated.</p>}
          </>}
        </div>
      </>}
    </div>
    {session && <div className="sd-seat-foot">
      <span className={dirty ? 'is-warn' : ''}>{dirty ? 'Unsaved changes' : plan.length ? 'Seating saved' : 'Nothing seated yet'}</span>
      <button type="button" className="sd-tb-btn is-primary" onClick={onSave}>Save seating</button>
    </div>}
  </aside>
}

/** Right panel: the room in focus, the picked student and the selected bench. */
export function SeatingDetails() {
  const design = useDesign(s => s.design)
  const selection = useDesign(s => s.selection)
  const benchEdit = useDesign(s => s.benchEdit)
  const {data, exam, session, plan, picked, focusRoomId, set} = useSeating()
  const cohorts = useMemo(() => data && exam && session ? sessionCohorts(data, exam, session) : [], [data, exam, session])
  const room = design.rooms.find(r => r.id === focusRoomId)
  const benches = useMemo(() => new Map(design.objects.filter(o => isSeatingBench(o.asset)).map(o => [o.id, o])), [design])
  // bench numbers as the save will write them (stable numbers, new benches get the next free one)
  const numbers = useMemo(() => { const m = new Map<string, number>(); design.rooms.forEach(r => benchNumbersFor(design, r.id).forEach((n, id) => m.set(id, n))); return m }, [design])
  const benchNo = (id: string) => { const b = benches.get(id); return b?.benchLabel || String(numbers.get(id) ?? '') }
  const pickedSeat = plan.find(p => p.studentId === picked)
  const pickedInfo = picked ? data?.students.get(picked) : undefined
  const selBench = selection.length === 1 && selection[0].kind === 'object' ? benches.get(selection[0].id) : undefined
  const inRoom = room ? plan.filter(p => p.roomId === room.id).sort((a, b) => benchNo(a.benchId).localeCompare(benchNo(b.benchId), undefined, {numeric: true}) || a.seat - b.seat) : []
  const change = useDesign.getState().change

  return <aside className="sd-inspector" aria-label="Seating details">
    <div className="sd-panel-head"><h3>{room ? <><DoorOpen size={14}/> <code>{roomCode(design, room)}</code></> : 'Seating details'}</h3></div>
    <div className="sd-inspector-scroll">
      {picked && <div className="sd-student-card">
        <UserRound size={18}/>
        <div><b>{pickedInfo?.full_name ?? picked}</b>
          <span>Roll {pickedInfo?.roll ?? '—'} · Admission {picked}</span>
          <span>{pickedSeat ? (design.rooms.find(r => r.id === pickedSeat.roomId)?.name ?? '') + ' · bench ' + benchNo(pickedSeat.benchId) + ', seat ' + pickedSeat.seat : 'Not seated yet'}</span>
          <div className="sd-actions">
            {pickedSeat && <button type="button" onClick={() => set({plan: unseat(plan, picked), picked: null, dirty: true})}><UserMinus size={13}/> Unseat</button>}
            <button type="button" onClick={() => set({picked: null})}>Cancel</button>
          </div></div>
      </div>}
      {benchEdit && selBench && <div className="sd-exam-bench">
        <b>{selBench.name}</b>
        <span className="sd-hint">{benchCapacity(selBench)} seat(s) · bench {benchNo(selBench.id)}</span>
        <label className="sd-check"><input type="checkbox" checked={!!selBench.unavailable} onChange={e => change(d => { const o = d.objects.find(x => x.id === selBench.id); if (o) o.unavailable = e.target.checked || undefined })}/><span>Bench not usable for exams</span></label>
        <div className="sd-actions">
          <button type="button" onClick={() => change(d => { const o = d.objects.find(x => x.id === selBench.id); if (o) o.rotation = (o.rotation + 90) % 360 })}><RotateCw size={13}/> Turn 90°</button>
          <button type="button" className="is-danger" onClick={() => deleteSelection([{kind: 'object', id: selBench.id}])}><Trash2 size={13}/> Delete</button>
        </div>
      </div>}
      {!room ? <p className="sd-empty">Click a room in the list to enter it in 3D and see each student at their bench.</p> : <>
        <dl className="sd-kv">
          <div><dt>Room</dt><dd>{room.name}</dd></div>
          <div><dt>Building</dt><dd>{design.buildings.find(b => b.id === room.buildingId)?.name}</dd></div>
          <div><dt>Floor</dt><dd>{design.buildings.find(b => b.id === room.buildingId)?.floors.find(f => f.id === room.floorId)?.name}</dd></div>
          <div><dt>Size</dt><dd>{room.width.toFixed(1)} × {room.depth.toFixed(1)} m</dd></div>
        </dl>
        <dl className="sd-stats"><div><dt>Seats</dt><dd>{usableSeats(design, room)}</dd></div><div><dt>Seated</dt><dd>{inRoom.length}</dd></div><div><dt>Free</dt><dd>{Math.max(0, usableSeats(design, room) - inRoom.length)}</dd></div></dl>
        <h4 className="sd-list-title"><Users size={13}/> Students ({inRoom.length})</h4>
        {!inRoom.length ? <p className="sd-hint">No one is seated in this room yet.</p> :
          <ul className="sd-student-list">{inRoom.map(p => {
            const s = data?.students.get(p.studentId)
            const sch = cohorts.find(c => c.schedule.id === p.scheduleId)?.schedule
            return <li key={p.studentId}><button type="button" className={p.studentId === picked ? 'is-active' : ''} onClick={() => set({picked: picked === p.studentId ? null : p.studentId})}>
              <span className="sd-seat-no" style={{borderLeft: '3px solid ' + cohortColor(cohorts, p.scheduleId)}}>B{benchNo(p.benchId) || '·'}·S{p.seat}</span>
              <span><b>{s?.full_name ?? p.studentId}</b><small>Roll {s?.roll ?? '—'} · {sch?.standard_name} {sch?.section_name}</small></span>
            </button></li>
          })}</ul>}
      </>}
    </div>
  </aside>
}
