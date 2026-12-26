import {useCallback, useEffect, useMemo, useState} from 'react'
import {Armchair, CalendarDays, CheckSquare, DoorOpen, Eraser, FileSpreadsheet, Hand, LayoutGrid, Lock, LockOpen, MousePointer2, Plus, RefreshCw, RotateCw, Search, Send, Square, Trash2, UserMinus, UserRound, Users, Wand2, X} from 'lucide-react'
import type {MixRule} from '../../exam-seating/engine'
import {assetOf, isSeatingBench} from '../assets'
import {benchCapacity, benchNumbersFor, loadExamData, misplacedBenches, roomBenchesOf, roomFront} from '../examSync'
import {levelOf, roomCode} from '../geometry'
import type {SeatOverlay} from '../scene/Blueprint'
import {planSeatKey, type SeatMap} from '../scene/PlanSymbols'
import {BENCH_ASSETS, DEFAULT_RULES, SPACING, activeCohorts, assignInvigilators, autoBenches, busyRooms, busyTeachers, invigilatorOf, isPublished, matchesStudent, placeStudent, publicationOf, seatSpots, seatsUnderRules, type RoomPolicy, type SeatRules, autoSeat, cleanPlan, cohortColor, examCapableRooms, examNames, gridSeats, planFromSaved, seatsNeeded, sessionCohorts, sessionLabel, sessionsFor, unseat, usableSeats, useSeating, type BenchAsset, type Spacing} from '../seating'
import {useDesign} from '../store'
import {deleteSelection, showRoom} from './commands'
import type {DesignObject, Room} from '../types'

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
  if (!st.data || !exam || !session) { st.set({exam, session, plan: [], roomIds: defaultRooms([]), dirty: false, picked: null, seatSel: null, excluded: [], duties: {}}); return 0 }
  const {plan, lost} = planFromSaved(d, st.data, exam, session)
  const order = examCapableRooms(d).map(r => r.id)
  const used = [...new Set(plan.map(p => p.roomId))].sort((a, b) => order.indexOf(a) - order.indexOf(b))
  st.set({exam, session, plan, roomIds: defaultRooms(used).filter(id => used.includes(id) || !busyRooms(d, st.data!, exam, session).has(id)), dirty: false, picked: null, seatSel: null, excluded: [], duties: {}, focusRoomId: used[0] ?? ''})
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

export const focusRoom = (room: Room) => { useSeating.getState().set({focusRoomId: room.id}); showRoom(room) }

/** A click on a seat: picks the student there, or moves the picked student to it (swapping when it is taken). */
export function clickSeat(benchId: string, seat: number, roomId: string) {
  const st = useSeating.getState(), ds = useDesign.getState()
  const there = st.plan.find(p => p.benchId === benchId && p.seat === seat)
  ds.select({kind: 'object', id: benchId})
  st.set({focusRoomId: roomId, seatSel: {benchId, seat}})
  if (st.picked && there?.studentId !== st.picked) {
    if (isPublished(st)) { ds.notify('This seating is published. Open a revision to move students.'); return }
    if (misplacedBenches(ds.design, ds.design.rooms.find(r => r.id === roomId)!).has(benchId)) { ds.notify('This bench overlaps another bench or a wall. Move it before seating anyone.'); return }
    const spot = seatSpots(ds.design, ds.design.rooms.filter(r => r.id === roomId)).find(x => x.benchId === benchId && x.seat === seat)
    if (!spot?.available) { ds.notify('This seat is marked as not in use.'); return }
    const from = st.plan.find(p => p.studentId === st.picked)
    const scheduleId = from?.scheduleId ?? activeCohorts(st).find(c => c.students.some(x => x.person_id === st.picked))?.schedule.id
    if (!scheduleId) return
    st.set({plan: placeStudent(st.plan, {studentId: st.picked, scheduleId}, {roomId, benchId, seat}), picked: null, dirty: true})
    if (there && !from) ds.notify((st.data?.students.get(there.studentId)?.full_name ?? there.studentId) + ' gave up the seat and is in the list of students without a seat.')
    return
  }
  st.set({picked: there && st.picked !== there.studentId ? there.studentId : null})
}

/** The open session on the plan: status, name and paper colour of every seat in the rooms used. */
export function useSeatingOverlay(active: boolean): SeatOverlay | undefined {
  const design = useDesign(s => active ? s.design : null)
  const {data, exam, session, excluded, roomIds, plan, picked, search} = useSeating()
  const onRoom = useCallback((id: string) => useSeating.getState().set({focusRoomId: id, seatSel: null}), [])
  return useMemo(() => {
    if (!design || !data || !session) return undefined
    const cohorts = activeCohorts({data, exam, session, excluded})
    const taken = new Map(plan.map(p => [planSeatKey(p.benchId, p.seat), p])), views: SeatMap = new Map(), counts = new Map<string, [number, number]>()
    const rooms = design.rooms.filter(r => roomIds.includes(r.id))
    for (const room of rooms) {
      const bad = misplacedBenches(design, room)
      let used = 0, all = 0
      for (const s of seatSpots(design, [room])) {
        const k = planSeatKey(s.benchId, s.seat), p = taken.get(k), who = p && data.students.get(p.studentId), usable = s.available && !bad.has(s.benchId)
        if (usable && !s.reserved) all++
        if (p) { used++; views.set(k, {status: 'taken', color: cohortColor(cohorts, p.scheduleId), name: who?.full_name ?? p.studentId, sub: who?.admission ?? '', title: (who?.full_name ?? p.studentId) + ', admission ' + (who?.admission ?? p.studentId) + ', ' + (who?.standard ?? '') + ' ' + (who?.section ?? ''), picked: p.studentId === picked, match: !!who && matchesStudent(who, search)}) }
        else views.set(k, {status: !usable ? 'off' : s.reserved ? 'reserved' : 'free', title: bad.has(s.benchId) ? 'Bench overlaps another bench or a wall' : !s.available ? 'Not in use' : s.reserved ? 'Reserved: filled by hand only' : 'Available'})
      }
      counts.set(room.id, [used, all])
    }
    return {views, roomIds: new Set(roomIds), onSeat: clickSeat, onRoom, roomNote: r => counts.has(r.id) ? counts.get(r.id)![0] + ' of ' + counts.get(r.id)![1] + ' seats taken' : 'not used in this session'}
  }, [design, data, exam, session, excluded, roomIds, plan, picked, search, onRoom])
}

const confirmLeave = () => !useSeating.getState().dirty || window.confirm('You have unsaved seating for this session. Discard it?')

/** Left panel: exam session, student dataset, rooms, bench setup and student setup. */
export function SeatingSidebar({schoolId, onSave, onPublish, onRevise, onReports}: {schoolId: string; onSave: () => void; onPublish: () => void; onRevise: (reason: string) => void; onReports: () => void}) {
  const design = useDesign(s => s.design)
  const benchEdit = useDesign(s => s.benchEdit)
  const placing = useDesign(s => s.placing)
  const st = useSeating()
  const {data, exam, session, roomIds, plan, loading, error, rules, excluded, search, busy, benchAsset, spacing, benchMode, studentMode, picked, dirty, set} = st
  useEffect(() => { if (!data) void reloadSeatingData(schoolId) }, [schoolId]) // eslint-disable-line react-hooks/exhaustive-deps
  // benches deleted, shrunk or marked unavailable lose their students
  useEffect(() => { const next = cleanPlan(design, useSeating.getState().plan); if (next.length !== useSeating.getState().plan.length || next.some((p, i) => p !== useSeating.getState().plan[i])) set({plan: next, dirty: !isPublished(useSeating.getState())}) }, [design, set])

  const exams = useMemo(() => data ? examNames(data) : [], [data])
  const sessions = useMemo(() => data && exam ? sessionsFor(data, exam) : [], [data, exam])
  const papers = useMemo(() => data && exam && session ? sessionCohorts(data, exam, session) : [], [data, exam, session])
  const cohorts = useMemo(() => papers.filter(c => !excluded.includes(c.schedule.id)), [papers, excluded])
  const locked = isPublished(st), publication = publicationOf(st)
  const inUse = useMemo(() => data && session ? busyRooms(design, data, exam, session) : new Map<string, string>(), [design, data, exam, session])
  const [reason, setReason] = useState('')
  const setRules = (p: Partial<SeatRules>) => set({rules: {...rules, ...p}})
  const rule = rules.rule
  const students = cohorts.reduce((n, c) => n + c.students.length, 0)
  const capable = useMemo(() => examCapableRooms(design), [design])
  const chosen = capable.filter(r => roomIds.includes(r.id))
  const seats = useMemo(() => chosen.reduce((n, r) => n + seatsUnderRules(design, r, rules), 0), [design, roomIds, rules]) // eslint-disable-line react-hooks/exhaustive-deps
  const seatedIds = new Set(plan.map(p => p.studentId))
  const unseated = cohorts.flatMap(c => c.students.filter(s => !seatedIds.has(s.person_id)).map(s => ({s, c})))
  const perRoom = useMemo(() => { const m = new Map<string, number>(); plan.forEach(p => m.set(p.roomId, (m.get(p.roomId) ?? 0) + 1)); return m }, [plan])
  const notify = useDesign.getState().notify
  const needed = rules.maxPerBench ? Math.ceil(students / Math.min(rules.maxPerBench, assetOf(benchAsset).seats ?? 1)) * (assetOf(benchAsset).seats ?? 1) : seatsNeeded(cohorts, rule, assetOf(benchAsset).seats ?? 1)

  /** seats still missing after the benches already drawn in the ticked rooms */
  const short = Math.max(0, needed - chosen.reduce((n, r) => n + usableSeats(design, r), 0))

  const toggleRoom = (id: string) => {
    if (!roomIds.includes(id) && inUse.has(id)) { notify('This room is already used by ' + inUse.get(id) + ' at the same time.'); return }
    if (roomIds.includes(id) && perRoom.get(id) && !window.confirm('Remove this room from the session? Its ' + perRoom.get(id) + ' seated student(s) become unseated.')) return
    const order = capable.map(r => r.id)
    const next = roomIds.includes(id) ? roomIds.filter(x => x !== id) : [...roomIds, id].sort((a, b) => order.indexOf(a) - order.indexOf(b))
    set({roomIds: next, plan: plan.filter(p => next.includes(p.roomId)), dirty: dirty || !!perRoom.get(id)})
  }
  // benches the school drew are never replaced: only ticked rooms without any bench can be filled
  const bare = chosen.filter(r => !roomBenchesOf(design, r.id).length)
  const setupBenches = (needed: number | null) => {
    if (!chosen.length) { notify('Tick at least one room first.'); return }
    if (!bare.length) { notify('Every ticked room already has benches, and exams use them as drawn. To change them, choose Edit benches.'); return }
    let res: ReturnType<typeof autoBenches> = {rooms: 0, benches: 0, seats: 0, short: 0}
    useDesign.getState().change(d => { res = autoBenches(d, bare.map(r => r.id), benchAsset, spacing, needed) })
    const touched = new Set(useDesign.getState().design.objects.filter(o => isSeatingBench(o.asset)).map(o => o.id))
    set({plan: plan.filter(p => touched.has(p.benchId)), dirty: true})
    notify(res.benches + ' bench(es) with ' + res.seats + ' seats laid out in ' + res.rooms + ' room(s).' + (res.short ? ' Still ' + res.short + ' seat(s) short: tick more rooms and run it again.' : ''))
  }
  const seatAll = () => {
    if (!students) { notify('No students found for this session. Check that the exam schedule standards and sections match the students.'); return }
    if (!seats) { notify('The ticked rooms have no benches in the plan yet. Add benches first.'); return }
    if (plan.length && !window.confirm('Re-seat every student of this session automatically? Manual changes are replaced.')) return
    const res = autoSeat(useDesign.getState().design, chosen.map(r => r.id), cohorts, rules)
    set({plan: res.plan, dirty: true, picked: null, focusRoomId: res.plan[0]?.roomId ?? ''})
    notify(res.plan.length + ' student(s) seated.' + (res.unseated ? ' ' + res.unseated + ' could not be seated: only ' + res.capacity + ' seats are usable under these rules. Add benches or rooms, or relax a rule.' : '') + (res.skippedBenches ? ' ' + res.skippedBenches + ' bench(es) were left out because they overlap another bench or a wall.' : '') + (res.sameBench ? ' ' + res.sameBench + ' bench(es) could not avoid seating the same group together.' : ''))
  }
  const togglePaper = (id: string) => {
    const off = !excluded.includes(id), n = plan.filter(p => p.scheduleId === id).length
    if (off && n && !window.confirm('Leave this class out of the seating? Its ' + n + ' seated student(s) lose their seats.')) return
    set({excluded: off ? [...excluded, id] : excluded.filter(x => x !== id), plan: off ? plan.filter(p => p.scheduleId !== id) : plan, dirty: dirty || (off && n > 0)})
  }
  const hits = search.trim().length > 1 ? cohorts.flatMap(c => c.students).filter(s => matchesStudent(s, search)) : []
  const goTo = (id: string) => { const p = plan.find(x => x.studentId === id), room = design.rooms.find(r => r.id === p?.roomId); set({picked: id, seatSel: p ? {benchId: p.benchId, seat: p.seat} : null}); if (room && p) { focusRoom(room); useDesign.getState().select({kind: 'object', id: p.benchId}) } }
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
        {publication && publication.status !== 'superseded' && <div className={'sd-banner ' + (locked ? 'is-ok' : 'is-warn')}>{locked ? <Lock size={14}/> : <LockOpen size={14}/>}<div>{locked ? 'Published, revision ' + publication.revision + '. Seats cannot be changed.' : 'Revision open. Publish again when the changes are final.'}
          {locked && <div className="sd-revise"><input aria-label="Reason for the revision" placeholder="Reason for changing it" value={reason} onChange={e => setReason(e.target.value)}/><button type="button" disabled={reason.trim().length < 5 || !!busy} onClick={() => { onRevise(reason.trim()); setReason('') }}>Open revision</button></div>}</div></div>}
        <label className="sd-search"><Search size={14}/><input aria-label="Find a student" placeholder="Find a student by name or number" value={search} onChange={e => set({search: e.target.value})}/>{search && <button type="button" aria-label="Clear search" onClick={() => set({search: ''})}><X size={13}/></button>}</label>
        {search.trim().length > 1 && <ul className="sd-student-list sd-pad">{hits.slice(0, 8).map(s => <li key={s.person_id}><button type="button" className={picked === s.person_id ? 'is-active' : ''} onClick={() => goTo(s.person_id)}><UserRound size={13}/><span><b>{s.full_name}</b><small>{s.admission ?? s.person_id} · {seatedIds.has(s.person_id) ? 'show seat' : 'no seat yet'}</small></span></button></li>)}{!hits.length && <li className="sd-hint">No student in this session matches.</li>}</ul>}
        <h4 className="sd-step"><span>1</span> Classes writing</h4>
        <ul className="sd-seat-cohorts">{papers.map(c => <li key={c.schedule.id} className={excluded.includes(c.schedule.id) ? 'is-out' : ''}><input type="checkbox" aria-label={'Seat ' + c.schedule.standard_name + ' ' + c.schedule.section_name} checked={!excluded.includes(c.schedule.id)} disabled={locked} onChange={() => togglePaper(c.schedule.id)}/><i style={{background: excluded.includes(c.schedule.id) ? 'var(--ax-border)' : cohortColor(cohorts, c.schedule.id)}}/>
          <span><b>{c.schedule.standard_name}{c.schedule.section_name ? ' · ' + c.schedule.section_name : ''}</b> {c.schedule.subject_name}</span><em className={c.students.length ? '' : 'is-warn'}>{c.students.length}</em></li>)}</ul>
        {cohorts.some(c => !c.students.length) && <p className="sd-hint is-warn sd-pad">A paper has no students. The student's standard and section must match the exam schedule.</p>}

        <h4 className="sd-step"><span>2</span> Rooms for this session</h4>
        {!capable.length ? <p className="sd-empty">The school plan has no classrooms or halls yet. Draw them in School Design.</p> :
          <ul className="sd-seat-rooms">{capable.map(r => {
            const on = roomIds.includes(r.id), clash = inUse.get(r.id), cap = usableSeats(design, r), used = perRoom.get(r.id) ?? 0
            return <li key={r.id} className={st.focusRoomId === r.id ? 'is-active' : ''}>
              <button type="button" className="sd-seat-check" onClick={() => toggleRoom(r.id)} disabled={locked} aria-label={'Use ' + roomCode(design, r)} aria-pressed={on} title={on ? 'Used for this session' : 'Not used'}>{on ? <CheckSquare size={15}/> : <Square size={15}/>}</button>
              <button type="button" className="sd-seat-room" onClick={() => focusRoom(r)}><code>{roomCode(design, r)}</code><small>{r.name} · {clash ? 'busy: ' + clash : cap ? used + ' / ' + cap + ' seats' : 'no benches'}</small></button>
            </li>
          })}</ul>}

        {!locked && <><h4 className="sd-step"><span>3</span> Benches from the plan</h4>
        <div className="sd-segment sd-seat-mode"><button type="button" className={benchMode === 'auto' ? 'is-active' : ''} onClick={() => { set({benchMode: 'auto'}); setBenchEdit(false) }}><LayoutGrid size={13}/> As drawn</button>
          <button type="button" className={benchMode === 'manual' ? 'is-active' : ''} onClick={() => { set({benchMode: 'manual'}); setBenchEdit(true) }}><Hand size={13}/> Edit benches</button></div>
        <div className="sd-seat-box">
          {benchMode === 'auto' && <p className="sd-hint">The ticked rooms have {chosen.reduce((n, r) => n + roomBenchesOf(design, r.id).length, 0)} benches with {chosen.reduce((n, r) => n + usableSeats(design, r), 0)} seats in the plan. Students sit only on these.</p>}
          {(benchMode === 'manual' || bare.length > 0) && <label className="sd-field"><span>Bench type</span><select value={benchAsset} onChange={e => set({benchAsset: e.target.value as BenchAsset})}>{BENCH_ASSETS.map(b => <option key={b.key} value={b.key}>{b.label}</option>)}</select></label>}
          {benchMode === 'auto' ? bare.length > 0 && <>
            <p className="sd-hint">{bare.length} ticked room{bare.length === 1 ? ' has' : 's have'} no benches. You can add them to the plan here; rooms you already furnished stay as they are.</p>
            <label className="sd-field"><span>Spacing</span><select value={spacing} onChange={e => set({spacing: e.target.value as Spacing})}>{(Object.keys(SPACING) as Spacing[]).map(k => <option key={k} value={k}>{SPACING[k].label}</option>)}</select></label>
            {needed > students && short > 0 && <p className="sd-hint">{needed} seats are laid out so no two students of the same {rule === 'class' ? 'class' : rule} share a bench.</p>}
            <p className="sd-hint">Filling the empty rooms gives {bare.reduce((n, r) => n + gridSeats(r, roomFront(design, r), benchAsset, spacing), 0)} seats.</p>
            <div className="sd-actions">
              <button type="button" className="is-primary" onClick={() => setupBenches(short)} disabled={!short}><Wand2 size={13}/> Add benches for {short} more seats</button>
              <button type="button" onClick={() => setupBenches(null)}>Fill the empty rooms</button>
            </div>
          </> : <>
            <p className="sd-hint">Click a bench to select it, drag it to move, use the corner squares to resize and the blue knob to rotate. <kbd>Del</kbd> deletes, <kbd>R</kbd> turns 90°.</p>
            <div className="sd-actions">
              <button type="button" className={placing === benchAsset ? 'is-primary' : ''} onClick={() => placeBench(benchAsset)}><Plus size={13}/> Add bench</button>
              <button type="button" className={benchEdit && !placing ? 'is-primary' : ''} onClick={() => setBenchEdit(true)}><MousePointer2 size={13}/> Move benches</button>
            </div>
          </>}
        </div>

        <h4 className="sd-step"><span>4</span> Students</h4>
        <div className="sd-segment sd-seat-mode"><button type="button" className={studentMode === 'auto' ? 'is-active' : ''} onClick={() => set({studentMode: 'auto'})}><Wand2 size={13}/> Auto</button>
          <button type="button" className={studentMode === 'manual' ? 'is-active' : ''} onClick={() => { set({studentMode: 'manual'}); setBenchEdit(false); if (benchMode === 'manual') set({benchMode: 'auto'}) }}><Hand size={13}/> Manual</button></div>
        <div className="sd-seat-box">
          {studentMode === 'auto' ? <>
            <label className="sd-field"><span>Mixing rule</span><select value={rule} onChange={e => setRules({rule: e.target.value as MixRule})}>{MIX_RULES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}</select></label>
            <label className="sd-field"><span>Who shares a room</span><select value={rules.roomPolicy} onChange={e => setRules({roomPolicy: e.target.value as RoomPolicy})}><option value="mixed">Standards and sections mixed</option><option value="standard">One standard per room</option><option value="section">One section per room</option></select></label>
            <div className="sd-grid2">
              <label className="sd-field"><span>Students per bench</span><select value={rules.maxPerBench} onChange={e => setRules({maxPerBench: Number(e.target.value)})}><option value={0}>Every seat</option>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>At most {n}</option>)}</select></label>
              <label className="sd-field"><span>Space between students</span><select value={rules.minSpacing} onChange={e => setRules({minSpacing: Number(e.target.value)})}><option value={0}>As drawn</option>{[0.8, 1, 1.2, 1.5, 1.8, 2].map(n => <option key={n} value={n}>{n} m or more</option>)}</select></label>
            </div>
            {rules !== DEFAULT_RULES && seats < students && <p className="sd-hint is-warn">These rules leave {seats} seats for {students} students.</p>}
            <div className="sd-actions"><button type="button" className="is-primary" onClick={seatAll}><Users size={13}/> Seat all students</button>
              {plan.length > 0 && <button type="button" onClick={() => { if (window.confirm('Unseat every student of this session?')) set({plan: [], dirty: true, picked: null}) }}><Eraser size={13}/> Clear</button>}</div>
          </> : <>
            <p className="sd-hint">{picked ? 'Now click a green seat on the plan, or another student to swap.' : 'Pick a student below (or click one on the plan), then click a free seat.'}</p>
            {unseated.length ? <ul className="sd-student-list sd-seat-unseated">{unseated.slice(0, 300).map(({s, c}) => <li key={s.person_id}>
              <button type="button" className={picked === s.person_id ? 'is-active' : ''} onClick={() => set({picked: picked === s.person_id ? null : s.person_id})}>
                <i className="sd-dot" style={{background: cohortColor(cohorts, c.schedule.id)}}/><span><b>{s.full_name}</b><small>Roll {s.roll} · {c.schedule.standard_name} {c.schedule.section_name}</small></span></button></li>)}</ul>
              : <p className="sd-hint">Every student is seated.</p>}
          </>}
        </div></>}
      </>}
    </div>
    {session && <div className="sd-seat-foot">
      <span className={dirty ? 'is-warn' : ''}>{locked ? 'Published' : dirty ? 'Unsaved changes' : plan.length ? 'Saved as a draft' : 'Nothing seated yet'}</span>
      <div className="sd-actions">
        <button type="button" onClick={onReports} disabled={!plan.length}><FileSpreadsheet size={13}/> Reports</button>
        {!locked && <button type="button" className={dirty ? 'is-primary' : ''} onClick={onSave}>Save</button>}
        {!locked && publication !== undefined && data?.publications && <button type="button" className={dirty ? '' : 'is-primary'} disabled={dirty || !plan.length || !!busy} title={dirty ? 'Save first' : 'Confirm the seating and make it final'} onClick={onPublish}><Send size={13}/> Publish</button>}
      </div>
    </div>}
  </aside>
}

/** Right panel: the room in focus, the picked student and the selected bench. */
export function SeatingDetails() {
  const design = useDesign(s => s.design)
  const selection = useDesign(s => s.selection)
  const benchEdit = useDesign(s => s.benchEdit)
  const st = useSeating()
  const {data, exam, session, excluded, plan, picked, focusRoomId, set} = st
  const cohorts = useMemo(() => activeCohorts({data, exam, session, excluded}), [data, exam, session, excluded])
  const locked = isPublished(st)
  const onDuty = useMemo(() => busyTeachers({data, exam, session}), [data, exam, session])
  const room = design.rooms.find(r => r.id === focusRoomId)
  const benches = useMemo(() => new Map(design.objects.filter(o => isSeatingBench(o.asset)).map(o => [o.id, o])), [design])
  // bench numbers as the save will write them (stable numbers, new benches get the next free one)
  const numbers = useMemo(() => { const m = new Map<string, number>(); design.rooms.forEach(r => benchNumbersFor(design, r.id).forEach((n, id) => m.set(id, n))); return m }, [design])
  const benchNo = (id: string) => { const b = benches.get(id); return b?.benchLabel || String(numbers.get(id) ?? '') }
  const roomLabel = (id: string) => { const r = design.rooms.find(x => x.id === id); return r ? roomCode(design, r) : '' }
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
          <span>Admission {pickedInfo?.admission ?? picked} · Roll {pickedInfo?.roll ?? '–'}</span><span>{pickedInfo?.standard} {pickedInfo?.section}</span>
          <span>{pickedSeat ? 'Room ' + roomLabel(pickedSeat.roomId) + ', bench ' + benchNo(pickedSeat.benchId) + ', seat ' + pickedSeat.seat : 'Not seated yet'}</span>
          <div className="sd-actions">
            {pickedSeat && !locked && <button type="button" onClick={() => set({plan: unseat(plan, picked), picked: null, dirty: true})}><UserMinus size={13}/> Unseat</button>}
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
      {!benchEdit && selBench && <div className="sd-exam-bench"><b>Bench {benchNo(selBench.id)}</b><span className="sd-hint">{selBench.name}, {benchCapacity(selBench)} seat{benchCapacity(selBench) === 1 ? '' : 's'}{selBench.unavailable ? ', not in use' : ''}</span>
        <ul className="sd-bench-seats">{Array.from({length: benchCapacity(selBench)}, (_, i) => i + 1).map(n => { const p = plan.find(x => x.benchId === selBench.id && x.seat === n), who = p && data?.students.get(p.studentId), off = selBench.unavailable || selBench.unavailableSeats?.includes(n), held = selBench.reservedSeats?.includes(n)
          return <li key={n} className={p ? 'is-taken' : off ? 'is-off' : held ? 'is-reserved' : 'is-free'}><b>Seat {n}</b><span>{p ? (who?.full_name ?? p.studentId) + ' · ' + (who?.admission ?? '') : off ? 'Unavailable' : held ? 'Reserved' : 'Available'}</span>
            {!p && !selBench.unavailable && !locked && <span className="sd-seat-flags"><button type="button" aria-pressed={!!held} onClick={() => change(d => toggleSeat(d.objects.find(x => x.id === selBench.id), 'reservedSeats', n))}>{held ? 'Release' : 'Reserve'}</button><button type="button" aria-pressed={!!off} onClick={() => change(d => toggleSeat(d.objects.find(x => x.id === selBench.id), 'unavailableSeats', n))}>{off ? 'Use' : 'Block'}</button></span>}</li> })}</ul></div>}
      {!room ? <p className="sd-empty">Click a room in the list or on the plan to see its students and invigilator.</p> : <>
        <dl className="sd-kv">
          <div><dt>Room</dt><dd>{room.name}</dd></div>
          <div><dt>Building</dt><dd>{design.buildings.find(b => b.id === room.buildingId)?.name}</dd></div>
          <div><dt>Floor</dt><dd>{design.buildings.find(b => b.id === room.buildingId)?.floors.find(f => f.id === room.floorId)?.name}</dd></div>
          <div><dt>Size</dt><dd>{room.width.toFixed(1)} × {room.depth.toFixed(1)} m</dd></div>
        </dl>
        <dl className="sd-stats"><div><dt>Seats</dt><dd>{usableSeats(design, room)}</dd></div><div><dt>Seated</dt><dd>{inRoom.length}</dd></div><div><dt>Free</dt><dd>{Math.max(0, usableSeats(design, room) - inRoom.length)}</dd></div></dl>
        <label className="sd-field"><span>Invigilator</span><select disabled={locked} value={invigilatorOf(st, room)} onChange={e => set({duties: {...st.duties, [room.id]: e.target.value}, dirty: true})}><option value="">Not assigned</option>{(data?.teachers ?? []).map(t => <option key={t.person_id} value={t.person_id} disabled={onDuty.has(t.person_id)}>{t.full_name}{onDuty.has(t.person_id) ? ' (on duty elsewhere)' : ''}</option>)}</select></label>
        {!locked && plan.length > 0 && !!data?.teachers?.length && <div className="sd-actions"><button type="button" onClick={() => { const used = design.rooms.filter(r => plan.some(p => p.roomId === r.id)), next = assignInvigilators(st, used); const left = used.filter(r => !invigilatorOf({...st, duties: next}, r)).length; set({duties: next, dirty: true}); useDesign.getState().notify(left ? left + ' room(s) still need an invigilator: no other teacher is free at this time.' : 'Every room has an invigilator.') }}><Wand2 size={13}/> Assign free teachers to all rooms</button></div>}
        <h4 className="sd-list-title"><Users size={13}/> Students ({inRoom.length})</h4>
        {!inRoom.length ? <p className="sd-hint">No one is seated in this room yet.</p> :
          <ul className="sd-student-list">{inRoom.map(p => {
            const s = data?.students.get(p.studentId)
            const sch = cohorts.find(c => c.schedule.id === p.scheduleId)?.schedule
            return <li key={p.studentId}><button type="button" className={p.studentId === picked ? 'is-active' : ''} onClick={() => set({picked: picked === p.studentId ? null : p.studentId})}>
              <span className="sd-seat-no" style={{borderLeft: '3px solid ' + cohortColor(cohorts, p.scheduleId)}}>B{benchNo(p.benchId) || '·'}·S{p.seat}</span>
              <span><b>{s?.full_name ?? p.studentId}</b><small>{s?.admission ?? p.studentId} · {sch?.standard_name} {sch?.section_name}</small></span>
            </button></li>
          })}</ul>}
      </>}
    </div>
  </aside>
}

function toggleSeat(o: DesignObject | undefined, list: 'reservedSeats' | 'unavailableSeats', seat: number) {
  if (!o) return
  const set = new Set(o[list] ?? [])
  if (set.has(seat)) set.delete(seat); else set.add(seat)
  o[list] = set.size ? [...set].sort((a, b) => a - b) : undefined
}
