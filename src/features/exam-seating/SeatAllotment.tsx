// Seat allotment for a published exam schedule: examination, date, classes, rooms, generate, review, publish.
// Rooms, benches and seats come only from the plan drawn in School Design (planRooms). Published seating is frozen
// as a snapshot until an authorised revision is opened.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Sparkles } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { pageAll } from '../../lib/pageAll'
import { Badge, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { byStandard, className, clock, day, hhmm, isoDate, loadExams, loadPapers, minutes, natural, weekday, type Exam, type Paper } from '../exams/shared'
import type { Person } from '../peoples/types'
import { invigilatorSheets, seatSlips, studentAllotment, type SeatedStudent, type SeatingContext } from './documents'
import { allocateSession, reassign, spacedSeats, validatePlan, type AllocOptions, type CohortIn, type MixRule, type PlacedSeat } from './engine'
import { diffLayouts, locationLines, parseRoom, roomSeatCapacity, seatCode, type ExamRoomRow, type SeatingRoom } from './model'
import { planRooms, type PlanRooms } from './planRooms'
import RoomMatrix, { seatKey, type Occupant } from './RoomMatrix'
import './exam-seating.css'

type SeatRow = { exam_schedule_id: string; student_person_id: string; room_id: string; exam_date: string; start_time: string; end_time: string; bench_number: number; seat_number: number; seat_ref?: string | null }
type Snapshot = SeatRow & { student_name?: string; roll?: string; standard_name?: string; section_name?: string; subject_name?: string }
type Seat = PlacedSeat & { benchLabel: string; seatLabel: string; seatRef: string }
type Duty = { invigilator: string; head: string; supervisor: string; rounds: string; cleaner: string }
type Publication = { academic_year: string; exam_name: string; revision: number; status: 'published' | 'revising' | 'superseded'; rooms: ExamRoomRow[]; seats: Snapshot[]; seat_count: number; published_at: string; revision_reason: string | null }
type Session = { key: string; date: string; start: string; end: string; papers: Paper[] }
const RULES: [MixRule, string][] = [['standard', 'Different standards side by side'], ['subject', 'Different subjects side by side'], ['class', 'Different classes side by side'], ['none', 'In order, without mixing']]
const DUTIES: [keyof Duty, string][] = [['invigilator', 'Invigilator'], ['head', 'Head of standard'], ['supervisor', 'Exam supervisor'], ['rounds', 'Rounds staff'], ['cleaner', 'Cleaner']]
const NO_DUTY: Duty = { invigilator: '', head: '', supervisor: '', rounds: '', cleaner: '' }
const slotOf = (s: { exam_date: string; start_time: string | null; end_time: string | null }) => [s.exam_date, hhmm(s.start_time), hhmm(s.end_time)].join('|')
const overlap = (a: string, b: string) => { const [d1, s1, e1] = a.split('|'), [d2, s2, e2] = b.split('|'); return d1 === d2 && minutes(s1) < minutes(e2) && minutes(s2) < minutes(e1) }
const toSeat = (r: SeatRow): Seat => ({ cohortKey: r.exam_schedule_id, studentId: r.student_person_id, roomId: r.room_id, benchNumber: r.bench_number, seat: r.seat_number, slot: slotOf(r), benchLabel: '', seatLabel: '', seatRef: r.seat_ref || '' })
const rollOf = (p?: Person) => p?.details.roll_number || p?.id || ''
const flip = (list: string[], v: string) => list.includes(v) ? list.filter(x => x !== v) : [...list, v]

export default function SeatAllotment({ schoolId, academicYear, records, notify }: { schoolId: string; academicYear: string; records: Person[]; notify: (message: string) => void }) {
  const [exams, setExams] = useState<Exam[]>([]), [papers, setPapers] = useState<Paper[]>([]), [drawnPlan, setPlanRooms] = useState<PlanRooms>({ rooms: [], pending: new Set(), drawn: false }), [publications, setPublications] = useState<Publication[]>([])
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(''), [error, setError] = useState(''), [note, setNote] = useState('')
  const [examId, setExamId] = useState(''), [slot, setSlot] = useState(''), [classes, setClasses] = useState<string[]>([]), [roomIds, setRoomIds] = useState<string[]>([]), [perBench, setPerBench] = useState(2)
  const [opts, setOpts] = useState<{ rule: MixRule; apart: boolean; attendance: number }>({ rule: 'standard', apart: false, attendance: 0 }), [ineligible, setIneligible] = useState<{ id: string; name: string; share: number }[]>([])
  const [plan, setPlan] = useState<Seat[]>([]), [dirty, setDirty] = useState<string[]>([]), [duties, setDuties] = useState<Record<string, Duty>>({}), [taken, setTaken] = useState<{ room: string; slot: string }[]>([])
  const [tab, setTab] = useState<'Room layout' | 'Students' | 'Duties'>('Room layout'), [viewRoom, setViewRoom] = useState(''), [picked, setPicked] = useState(''), [asking, setAsking] = useState<'' | 'publish' | 'revise'>(''), [reason, setReason] = useState(''), [waiting, setWaiting] = useState('')
  const [standard, setStandard] = useState(''), [section, setSection] = useState(''), [room, setRoom] = useState('')
  const liveRooms = drawnPlan.rooms, outdated = drawnPlan.pending
  const drafts = useRef<string[]>([]); drafts.current = dirty

  const load = useCallback(async () => {
    try {
      const [e, p, r, pub, design] = await Promise.all([loadExams(schoolId), loadPapers(schoolId), supabase.from('school_exam_rooms').select('id,room_name,capacity,is_active,bench_layout,floor_number,wing_side,room_width_ft,room_length_ft,design_meta').eq('school_id', schoolId).eq('is_active', true).order('room_name'),
        supabase.from('school_exam_seat_publications').select('academic_year,exam_name,revision,status,rooms,seats,seat_count,published_at,revision_reason').eq('school_id', schoolId).neq('status', 'superseded').order('revision', { ascending: false }),
        supabase.from('school_design_projects').select('design').eq('school_id', schoolId).maybeSingle()])
      if (r.error) throw r.error; if (pub.error) throw pub.error; if (design.error) throw design.error
      const open = e.filter(x => x.status === 'published').sort((a, b) => a.start_date.localeCompare(b.start_date)), today = isoDate(new Date())
      setExams(open); setPapers(p); setPlanRooms(planRooms(design.data?.design, (r.data || []) as unknown as ExamRoomRow[])); setPublications((pub.data || []) as Publication[])
      setExamId(c => open.some(x => x.id === c) ? c : (open.find(x => x.end_date >= today) || open[open.length - 1])?.id || ''); setError('')
    } catch (e) { setError((e as Error).message) }
    setLoading(false)
  }, [schoolId])
  useEffect(() => { void load() }, [load])

  const exam = exams.find(e => e.id === examId), examPapers = useMemo(() => papers.filter(p => p.exam_id === examId), [papers, examId]), byId = useMemo(() => new Map(examPapers.map(p => [p.id, p])), [examPapers]), people = useMemo(() => new Map(records.map(p => [p.id, p])), [records])
  const sessions = useMemo(() => { const m = new Map<string, Session>(); for (const p of examPapers) { const key = slotOf(p); if (!m.has(key)) m.set(key, { key, date: p.exam_date, start: hhmm(p.start_time), end: hhmm(p.end_time), papers: [] }); m.get(key)!.papers.push(p) } return [...m.values()].sort((a, b) => a.key.localeCompare(b.key)) }, [examPapers])
  const session = sessions.find(s => s.key === slot), publication = publications.find(p => p.academic_year === exam?.academic_year && p.exam_name === exam?.exam_name), locked = publication?.status === 'published'
  const rooms = useMemo(() => locked ? publication.rooms.map(parseRoom) : liveRooms, [locked, publication, liveRooms]), roomName = (id: string) => rooms.find(r => r.id === id)?.name || liveRooms.find(r => r.id === id)?.name || 'Room not in School Design'

  const loadSeats = useCallback(async () => {
    if (!exam) return
    try {
      const ids = examPapers.map(p => p.id), parts: string[][] = []; for (let i = 0; i < ids.length; i += 60) parts.push(ids.slice(i, i + 60))
      const select = 'exam_schedule_id,student_person_id,room_id,exam_date,start_time,end_time,bench_number,seat_number,seat_ref'
      const [own, near, duty] = await Promise.all([
        Promise.all(parts.map(x => pageAll<SeatRow>((a, b) => supabase.from('school_exam_seat_assignments').select(select).eq('school_id', schoolId).in('exam_schedule_id', x).order('id').range(a, b)))),
        pageAll<SeatRow>((a, b) => supabase.from('school_exam_seat_assignments').select('exam_schedule_id,room_id,exam_date,start_time,end_time').eq('school_id', schoolId).gte('exam_date', exam.start_date).lte('exam_date', exam.end_date).order('id').range(a, b)),
        pageAll<Record<string, string | null>>((a, b) => supabase.from('school_exam_room_duties').select('room_id,exam_date,start_time,end_time,invigilator_person_id,standard_coordinator_person_id,exam_supervisor_person_id,rounds_staff_person_id,cleaner_person_id').eq('school_id', schoolId).gte('exam_date', exam.start_date).lte('exam_date', exam.end_date).order('id').range(a, b)),
      ])
      const mine = new Set(ids)
      setPlan(own.flat().map(toSeat)); setTaken([...new Set(near.filter(s => !mine.has(s.exam_schedule_id)).map(s => s.room_id + '§' + slotOf(s)))].map(k => { const [r, s] = k.split('§'); return { room: r, slot: s } }))
      setDuties(Object.fromEntries(duty.map(d => [slotOf(d as never) + '|' + d.room_id, { invigilator: d.invigilator_person_id || '', head: d.standard_coordinator_person_id || '', supervisor: d.exam_supervisor_person_id || '', rounds: d.rounds_staff_person_id || '', cleaner: d.cleaner_person_id || '' }])))
      setDirty([]); setPicked('')
    } catch (e) { setError((e as Error).message) }
  }, [schoolId, exam, examPapers])
  useEffect(() => { void loadSeats() }, [loadSeats])
  useEffect(() => { setSlot(s => sessions.some(x => x.key === s) ? s : sessions.find(x => x.date >= isoDate(new Date()))?.key || sessions[0]?.key || '') }, [sessions])
  useEffect(() => { const stop = (e: BeforeUnloadEvent) => { if (drafts.current.length) e.preventDefault() }; window.addEventListener('beforeunload', stop); return () => window.removeEventListener('beforeunload', stop) }, [])

  // ---------- step 3 and 4: classes and rooms ----------
  const studentsOf = useCallback((p: Paper) => records.filter(s => s.type === 'Student' && s.details.joining_standard === p.standard_name && (!p.section_name || (s.details.section || '') === p.section_name)).sort((a, b) => natural(rollOf(a), rollOf(b))), [records])
  useEffect(() => { setClasses(session ? session.papers.map(p => p.id) : []); setPicked(''); setIneligible([]); setNote(''); setAsking(''); setStandard(''); setSection(''); setRoom('') }, [session])
  const setting: AllocOptions = { rule: opts.rule, neighbourDistance: .9, useSpareSeats: opts.apart, maxPerBench: perBench }
  const inSession = useMemo(() => plan.filter(s => s.slot === slot), [plan, slot]), stay = inSession.filter(s => !classes.includes(s.cohortKey))
  const free = useMemo(() => liveRooms.filter(r => !outdated.has(r.id) && !taken.some(t => t.room === r.id && overlap(t.slot, slot))), [liveRooms, outdated, taken, slot])
  /** Benches kept by classes that are not being seated now cannot be used again. */
  const usable = (r: SeatingRoom): SeatingRoom => { const held = new Set(stay.filter(s => s.roomId === r.id).map(s => s.benchNumber)); return held.size ? { ...r, benches: r.benches.map(b => held.has(b.benchNumber) ? { ...b, available: false, seats: b.seats.map(s => ({ ...s, available: false })) } : b) } : r }
  const seatsIn = (r: SeatingRoom) => spacedSeats(usable(r), setting).length
  const chosen = session?.papers.filter(p => classes.includes(p.id)) || [], need = chosen.reduce((n, p) => n + studentsOf(p).length, 0), offered = free.filter(r => roomIds.includes(r.id)).reduce((n, r) => n + seatsIn(r), 0), widest = Math.max(0, ...liveRooms.flatMap(r => r.benches.map(b => b.capacity)))
  const suggest = () => { let left = need; const pick: string[] = []; for (const r of free) { if (left <= 0) break; const n = seatsIn(r); if (n) { pick.push(r.id); left -= n } } setRoomIds(pick) }

  const attendance = async () => {
    const start = exam!.academic_year.slice(0, 4) + '-04-01', rates = new Map<string, { present: number; all: number }>()
    for (const m of await pageAll<{ student_person_id: string; attendance_status: string }>((a, b) => supabase.from('school_attendance_marks').select('student_person_id,attendance_status,school_attendance_sessions!inner(attendance_date)').eq('school_id', schoolId).gte('school_attendance_sessions.attendance_date', start).order('id').range(a, b))) { const c = rates.get(m.student_person_id) || { present: 0, all: 0 }; c.all++; if (m.attendance_status.toUpperCase() === 'PRESENT') c.present++; rates.set(m.student_person_id, c) }
    return rates
  }
  const generate = async () => {
    if (!session) return
    setError(''); setNote(''); setBusy('generate')
    try {
      const empty = chosen.find(p => !studentsOf(p).length); if (empty) throw new Error('No students are recorded in ' + className(empty.standard_name, empty.section_name) + '. Allot them on the Standards page, or leave this class out.')
      const rates = opts.attendance ? await attendance() : null, out: typeof ineligible = []
      const cohorts: CohortIn[] = chosen.map(p => ({ key: p.id, subject: p.subject_name, standard: p.standard_name, section: p.section_name, students: studentsOf(p).filter(s => { const r = rates?.get(s.id), share = r?.all ? r.present / r.all * 100 : 100; if (share < opts.attendance) { out.push({ id: s.id, name: s.name, share }); return false } return true }).map(s => ({ id: s.id, name: s.name, roll: rollOf(s) })) })).filter(c => c.students.length)
      const pool = free.filter(r => roomIds.includes(r.id)).map(usable), result = allocateSession(pool, cohorts, setting)
      if (result.unseated.length) throw new Error(result.unseated.length + ' students have no seat. Add another room or allow more students on a bench.')
      if (!result.allocations.length) throw new Error('No student is left to seat.')
      setPlan(cur => [...cur.filter(s => !(s.slot === slot && classes.includes(s.cohortKey))), ...result.allocations.map(a => ({ ...a, slot }))])
      setDirty(d => d.includes(slot) ? d : [...d, slot]); setIneligible(out); setPicked(''); setTab('Room layout'); setViewRoom(result.allocations[0].roomId)
      const same = result.conflicts.filter(c => c.sameBench).length
      setNote(result.allocations.length + ' students seated in ' + new Set(result.allocations.map(a => a.roomId)).size + ' rooms.' + (same && opts.rule !== 'none' ? ' On ' + same + (same === 1 ? ' bench' : ' benches') + ' students of the same ' + opts.rule + ' sit together. More rooms or fewer students on a bench can avoid that.' : '') + ' Review it, then save.')
    } catch (e) { setError((e as Error).message) }
    setBusy('')
  }

  // ---------- review ----------
  const seated: SeatedStudent[] = useMemo(() => locked
    ? publication.seats.map(s => ({ studentId: s.student_person_id, name: s.student_name || s.student_person_id, roll: s.roll || s.student_person_id, standard: s.standard_name || '', section: s.section_name || '', subject: s.subject_name || '', roomId: s.room_id, benchNumber: s.bench_number, seat: s.seat_number, seatRef: s.seat_ref || '', date: s.exam_date, start: hhmm(s.start_time), end: hhmm(s.end_time) }))
    : plan.map(s => { const p = byId.get(s.cohortKey), who = people.get(s.studentId), [date, start, end] = s.slot.split('|'); return { studentId: s.studentId, name: who?.name || s.studentId, roll: rollOf(who) || s.studentId, standard: p?.standard_name || '', section: p?.section_name || '', subject: p?.subject_name || '', roomId: s.roomId, benchNumber: s.benchNumber, seat: s.seat, seatRef: s.seatRef, date, start, end } }), [locked, publication, plan, byId, people])
  const here = seated.filter(s => s.date + '|' + s.start + '|' + s.end === slot), usedRooms = [...new Set(here.map(s => s.roomId))].sort((a, b) => natural(roomName(a), roomName(b))), currentRoom = usedRooms.includes(viewRoom) ? viewRoom : usedRooms[0] || '', chart = rooms.find(r => r.id === currentRoom)
  const issues = useMemo(() => [...validatePlan(rooms, plan), ...[...new Set(plan.map(s => s.roomId))].filter(id => outdated.has(id)).map(id => ({ level: 'error' as const, message: roomName(id) + ' was changed in School Design after the last Save. Press Save there first.' }))], [rooms, plan, outdated]) // eslint-disable-line react-hooks/exhaustive-deps
  const errors = locked ? [] : issues.filter(i => i.level === 'error')
  const tones = [...new Set(here.map(s => className(s.standard, s.section) + ', ' + s.subject))].sort(natural), occupants = new Map<string, Occupant>(here.filter(s => s.roomId === currentRoom).map(s => [seatKey(s.benchNumber, s.seat), { name: s.name, roll: s.roll, tone: tones.indexOf(className(s.standard, s.section) + ', ' + s.subject) }]))
  const pickedSeat = plan.find(s => s.studentId === picked && s.slot === slot), changes = locked ? diffLayouts(rooms, liveRooms) : [], missing = sessions.flatMap(s => s.papers).filter(p => !plan.some(x => x.cohortKey === p.id) && studentsOf(p).length)
  const onSeat = (bench: number, seat: number) => {
    const who = inSession.find(s => s.roomId === currentRoom && s.benchNumber === bench && s.seat === seat)
    if (!picked) { if (who) setPicked(who.studentId); return }
    if (who?.studentId === picked) { setPicked(''); return }
    const moved = reassign(plan, picked, slot, { roomId: currentRoom, benchNumber: bench, seat }, rooms, (s, r, b, x) => ({ ...s, benchLabel: b.label, seatLabel: x.label, seatRef: seatCode(r, b, x) }))
    if (typeof moved === 'string') { setError(moved); return }
    setPlan(moved); setDirty(d => d.includes(slot) ? d : [...d, slot]); setPicked(''); setError('')
  }
  const dutyOf = (s: string, r: string) => duties[s + '|' + r] || NO_DUTY, setDuty = (r: string, key: keyof Duty, v: string) => { setDuties(d => ({ ...d, [slot + '|' + r]: { ...dutyOf(slot, r), [key]: v } })); setDirty(d => d.includes(slot) ? d : [...d, slot]) }
  const teachers = records.filter(p => p.type === 'Teacher'), staff = records.filter(p => p.type === 'Staff'), cleaners = records.filter(p => p.type === 'Driver & Cleaner' && /clean/i.test(p.details.work_role || '')), poolOf = (k: keyof Duty) => k === 'cleaner' ? cleaners : k === 'rounds' || k === 'supervisor' ? [...staff, ...teachers] : teachers
  const twice = usedRooms.filter(r => { const id = dutyOf(slot, r).invigilator; return id && usedRooms.some(o => o !== r && dutyOf(slot, o).invigilator === id) }), without = usedRooms.filter(r => !dutyOf(slot, r).invigilator).length

  const save = async () => {
    const slots = new Set(dirty), seats = plan.filter(s => slots.has(s.slot)); if (!seats.length) return
    setBusy('save'); setError('')
    const p_seats = seats.map(s => { const [exam_date, start_time, end_time] = s.slot.split('|'), b = rooms.find(r => r.id === s.roomId)?.benches.find(x => x.benchNumber === s.benchNumber), x = b?.seats.find(y => y.seat === s.seat); return { exam_schedule_id: s.cohortKey, student_person_id: s.studentId, room_id: s.roomId, exam_date, start_time, end_time, bench_number: s.benchNumber, seat_number: s.seat, bench_label: b?.label || '', seat_label: x?.label || '', seat_ref: s.seatRef } })
    const p_duties = [...new Set(seats.map(s => s.slot + '|' + s.roomId))].map(k => { const [exam_date, start_time, end_time, room_id] = k.split('|'), d = duties[k] || NO_DUTY; return { room_id, exam_date, start_time, end_time, exam_name: exam!.exam_name, invigilator_person_id: d.invigilator || null, standard_coordinator_person_id: d.head || null, exam_supervisor_person_id: d.supervisor || null, rounds_staff_person_id: d.rounds || null, cleaner_person_id: d.cleaner || null } })
    const { error: failed } = await supabase.rpc('save_school_exam_seat_plan', { p_school_id: schoolId, p_seats, p_duties }); setBusy('')
    if (failed) { setError(failed.message); return }
    setNote(''); notify('Seating saved as a draft.'); await loadSeats()
  }
  const act = async (name: string, args: Record<string, unknown>, done: string) => { setBusy(name); setError(''); const { error: failed } = await supabase.rpc(name, { p_school_id: schoolId, p_academic_year: exam!.academic_year, p_exam_name: exam!.exam_name, ...args }); setBusy(''); if (failed) { setError(failed.message); return } setAsking(''); setReason(''); notify(done); await load() }
  const goTo = (id: string) => { if (dirty.length) { setWaiting(id); return } setExamId(id); setNote('') }

  // ---------- documents ----------
  const values = (pick: (s: SeatedStudent) => string, from = here) => [...new Set(from.map(pick))].filter(Boolean)
  const fields: FilterField[] = [
    { key: 'standard', label: 'Standard', value: standard, onChange: v => { setStandard(v); setSection('') }, options: [{ value: '', label: 'All' }, ...values(s => s.standard).sort(byStandard)] },
    { key: 'section', label: 'Section', value: section, onChange: setSection, options: [{ value: '', label: 'All' }, ...values(s => s.section, here.filter(s => !standard || s.standard === standard)).sort(natural)] },
    { key: 'room', label: 'Room', value: room, onChange: setRoom, options: [{ value: '', label: 'All' }, ...usedRooms.map(r => ({ value: r, label: roomName(r) }))] },
  ]
  const status = locked ? '' : dirty.length ? 'Draft, not saved' : 'Draft, not published', matching = here.filter(s => (!standard || s.standard === standard) && (!section || s.section === section) && (!room || s.roomId === room))
  const context = (all: boolean): SeatingContext => ({ examName: exam?.exam_name || '', academicYear: exam?.academic_year || academicYear, status, filters: all ? '' : describeFilters(fields), duty: s => { const d = dutyOf([s.date, s.start, s.end].join('|'), s.roomId), name = (id: string) => id ? people.get(id)?.name || id : ''; return { invigilator: name(d.invigilator), supervisor: name(d.supervisor) } } })
  const documents = !seated.length ? [] : [
    { id: 'invigilator', label: 'Invigilator seating sheet', build: (s: string) => invigilatorSheets(rooms, s === 'all' ? seated : here.filter(x => matching.some(m => m.roomId === x.roomId)), context(s === 'all')) },
    { id: 'students', label: 'Student seating allotment', build: (s: string) => studentAllotment(rooms, s === 'all' ? seated : matching, context(s === 'all')) },
    { id: 'slips', label: 'Seat slips', formats: ['print' as const, 'pdf' as const, 'docx' as const], build: (s: string) => { const ids = new Set(matching.map(m => m.studentId)); return seatSlips(rooms, s === 'all' ? seated : seated.filter(x => ids.has(x.studentId)), context(s === 'all')) } },
  ]

  return <section className="workspace-panel xs-module">
    <PageHead title="Seat allotment" text="Seats come from the published exam schedule and the rooms and benches drawn in School Design.">{exam && <Badge tone={locked ? 'green' : 'amber'}>{locked ? 'Published, revision ' + publication.revision : publication ? 'Revision open' : 'Draft'}</Badge>}{documents.length > 0 && <FilterPanel schoolId={schoolId} fields={fields} documents={documents}/>}</PageHead>
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
    {waiting && <div className="pg-note is-warn" role="alert">This seating is not saved. Leave without saving?<div className="pg-actions"><button type="button" className="secondary-action" onClick={() => { setDirty([]); setExamId(waiting); setWaiting('') }}>Leave without saving</button><button type="button" className="secondary-action" onClick={() => setWaiting('')}>Stay here</button></div></div>}
    {loading ? <div className="pg-empty">Loading examinations and rooms…</div> : !exams.length ? <div className="pg-empty"><b>No published examination yet</b>Publish an exam schedule first. Its papers then appear here.</div> : <>
      <div className="pg-form">
        <label>Examination<select value={examId} onChange={e => goTo(e.target.value)}>{exams.map(e => <option key={e.id} value={e.id}>{e.exam_name} ({e.academic_year})</option>)}</select></label>
        <label>Exam date<select value={slot} onChange={e => setSlot(e.target.value)}>{sessions.map(s => <option key={s.key} value={s.key}>{day(s.date)}, {weekday(s.date)}, {clock(s.start)}</option>)}</select></label>
        <label>Students on a bench<select value={perBench} disabled={locked} onChange={e => setPerBench(Number(e.target.value))}>{[1, 2, 3, 4].map(n => <option key={n} value={n}>{n === 1 ? 'One' : n === 2 ? 'Two' : n === 3 ? 'Three' : 'Four'}</option>)}</select></label>
      </div>
      {!locked && session && <>
        <div className="pg-field xs-pick"><span>Standards and sections</span><div className="pg-chips">{[...session.papers].sort((a, b) => byStandard(a.standard_name, b.standard_name) || natural(a.section_name, b.section_name)).map(p => <button key={p.id} type="button" aria-pressed={classes.includes(p.id)} onClick={() => setClasses(flip(classes, p.id))}>{className(p.standard_name, p.section_name)} · {p.subject_name} ({studentsOf(p).length})</button>)}</div></div>
        <div className="pg-field xs-pick"><span>Rooms from School Design</span>{liveRooms.length ? <div className="pg-chips">{liveRooms.map(r => { const busyRoom = !free.includes(r), n = busyRoom ? 0 : seatsIn(r); return <button key={r.id} type="button" title={outdated.has(r.id) ? 'Changed in School Design after the last Save. Press Save there first.' : busyRoom ? 'Used by another examination at this time' : r.issues.join('. ') || locationLines(r).building + ', ' + locationLines(r).floor} disabled={!n} aria-pressed={roomIds.includes(r.id) && !!n} onClick={() => setRoomIds(flip(roomIds, r.id))}>{r.name} ({outdated.has(r.id) ? 'save the plan first' : busyRoom ? 'in use' : n + ' seats'})</button> })}</div> : <small>{drawnPlan.drawn ? 'No drawn room is ready for exams. In School Design, add benches to a room, allow it for exams and press Save.' : 'The school plan has no rooms yet. Draw them with their benches in School Design and press Save.'}</small>}</div>
        <details className="xs-more"><summary>More options</summary><div className="pg-form">
          <label>Who sits side by side<select value={opts.rule} onChange={e => setOpts({ ...opts, rule: e.target.value as MixRule })}>{RULES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label>Spare seats<select value={opts.apart ? 'y' : ''} onChange={e => setOpts({ ...opts, apart: !!e.target.value })}><option value="">Fill benches in order</option><option value="y">Leave seats empty to keep a class apart</option></select></label>
          <label>Minimum attendance<select value={opts.attendance} onChange={e => setOpts({ ...opts, attendance: Number(e.target.value) })}><option value={0}>Not checked</option>{[50, 60, 65, 70, 75, 80, 85, 90].map(n => <option key={n} value={n}>{n}%</option>)}</select></label></div></details>
        <div className="pg-actions"><button type="button" className="secondary-action" disabled={!need} onClick={suggest}>Choose rooms for me</button><button type="button" className="primary-action" disabled={!!busy || !need || offered < need} onClick={() => void generate()}><Sparkles size={15}/> {busy === 'generate' ? 'Seating…' : chosen.some(p => inSession.some(s => s.cohortKey === p.id)) ? 'Generate again' : 'Generate seating'}</button>
          <span className={offered < need && roomIds.length ? 'xs-short' : ''}>{need} students, {offered} seats in the chosen rooms{perBench > widest && widest > 0 ? '. The largest bench has ' + widest + (widest === 1 ? ' seat' : ' seats') : ''}</span></div>
      </>}
      {note && <p className="pg-note" role="status" style={{ marginTop: 12 }}>{note}</p>}
      {ineligible.length > 0 && <details className="xs-more"><summary>{ineligible.length} students below {opts.attendance}% attendance were not seated</summary><ul>{ineligible.map(s => <li key={s.id}>{s.name}, {s.id}: {Math.round(s.share)}%</li>)}</ul></details>}
      {locked && <div className="pg-note">Published {new Date(publication.published_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} with {publication.seat_count} seats. Seats and room layouts are frozen.{changes.length > 0 && ' School Design has changed since then; published seats stay as they are.'}</div>}
      {errors.length > 0 && <div className="pg-note is-error" role="alert"><b><AlertTriangle size={14}/> This seating does not match the school plan</b><ul>{errors.slice(0, 8).map((e, i) => <li key={i}>{e.message}</li>)}{errors.length > 8 && <li>And {errors.length - 8} more</li>}</ul>Then generate those sessions again.</div>}
      {here.length > 0 ? <>
        <div className="pg-tabs xs-tabs" role="tablist">{(['Room layout', 'Students', 'Duties'] as const).map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
        {tab === 'Room layout' && <>
          <div className="pg-chips">{usedRooms.map(r => <button key={r} type="button" aria-pressed={r === currentRoom} onClick={() => setViewRoom(r)}>{roomName(r)} ({here.filter(s => s.roomId === r).length})</button>)}</div>
          <p className="xs-hint" role="status">{picked ? <>Moving <b>{people.get(picked)?.name}</b>. Choose a seat in any room; an occupied seat swaps. <button type="button" className="pg-view" onClick={() => setPicked('')}>Cancel</button></> : locked ? 'Published seating cannot be changed without a revision.' : 'Select a student, then a seat, to move or swap.'}</p>
          {chart ? <><RoomMatrix room={chart} occupants={occupants} selected={pickedSeat && pickedSeat.roomId === currentRoom ? seatKey(pickedSeat.benchNumber, pickedSeat.seat) : undefined} onSeat={locked ? undefined : onSeat}/><div className="xs-legend">{tones.map((t, i) => <span key={t}><em className={'xs-tone-' + i % 8}/>{t}</span>)}<span>{chart.benches.length} benches, {roomSeatCapacity(chart)} seats</span></div></> : <div className="pg-empty">This room is not in School Design any more.</div>}
        </>}
        {tab === 'Students' && <div className="pg-table xs-list"><table><thead><tr><th>Student</th><th>Class</th><th>Subject</th><th>Room</th><th>Bench</th><th>Seat</th></tr></thead><tbody>{[...matching].sort((a, b) => byStandard(a.standard, b.standard) || natural(a.section, b.section) || natural(a.roll, b.roll)).map(s => { const b = rooms.find(r => r.id === s.roomId)?.benches.find(x => x.benchNumber === s.benchNumber); return <tr key={s.studentId}><td><b>{s.name}</b><small>Roll {s.roll}</small></td><td>{className(s.standard, s.section)}</td><td>{s.subject}</td><td>{roomName(s.roomId)}</td><td>{b?.label ?? s.benchNumber}</td><td>{b?.seats.find(x => x.seat === s.seat)?.label ?? s.seat}</td></tr> })}</tbody></table></div>}
        {tab === 'Duties' && <>{twice.length > 0 && <p className="pg-note is-error" role="alert">One invigilator is in {twice.length} rooms at the same time: {twice.map(roomName).join(', ')}.</p>}<div className="pg-table"><table><thead><tr><th>Room</th>{DUTIES.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead><tbody>{usedRooms.map(r => <tr key={r}><td><b>{roomName(r)}</b></td>{DUTIES.map(([k, l]) => <td key={k}><select className="pg-input" aria-label={l + ', ' + roomName(r)} disabled={locked} value={dutyOf(slot, r)[k]} onChange={e => setDuty(r, k, e.target.value)}><option value="">Not assigned</option>{poolOf(k).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></td>)}</tr>)}</tbody></table></div></>}
      </> : session && <div className="pg-empty"><b>No seating for {day(session.date)} yet</b>{!locked && 'Choose the rooms and generate it.'}</div>}
      {asking === 'publish' && <div className="pg-note is-warn">Publish the seating of {exam?.exam_name}? Seats and room layouts are frozen after that.{missing.length > 0 && <ul><li><b>{missing.length} {missing.length === 1 ? 'paper has' : 'papers have'} no seating yet:</b> {missing.slice(0, 6).map(p => className(p.standard_name, p.section_name) + ' ' + p.subject_name + ' on ' + day(p.exam_date)).join('; ')}{missing.length > 6 && ' and ' + (missing.length - 6) + ' more'}</li></ul>}{without > 0 && <ul><li>{without} {without === 1 ? 'room' : 'rooms'} on this date without an invigilator.</li></ul>}<div className="pg-actions"><button type="button" className="primary-action" disabled={!!busy} onClick={() => void act('publish_school_exam_seat_plan', {}, 'Seating published.')}>{missing.length ? 'Publish anyway' : 'Yes, publish'}</button><button type="button" className="secondary-action" onClick={() => setAsking('')}>Not yet</button></div></div>}
      {asking === 'revise' && <div className="pg-note is-warn"><label className="pg-field">Why does the published seating change?<input className="pg-input" maxLength={300} value={reason} onChange={e => setReason(e.target.value)}/></label><div className="pg-actions"><button type="button" className="primary-action" disabled={!!busy || reason.trim().length < 5} onClick={() => void act('open_school_exam_seat_revision', { p_reason: reason }, 'Revision opened. Publish again when you are done.')}>Open revision</button><button type="button" className="secondary-action" onClick={() => setAsking('')}>Cancel</button></div></div>}
      {(plan.length > 0 || locked) && !asking && <div className="pg-actions">{locked ? <button type="button" className="secondary-action" onClick={() => setAsking('revise')}>Change published seating</button> : <><button type="button" className="secondary-action" disabled={!!busy || !dirty.length || errors.length > 0 || twice.length > 0} onClick={() => void save()}>{busy === 'save' ? 'Saving…' : 'Save draft'}</button><button type="button" className="primary-action" disabled={!!busy || dirty.length > 0 || errors.length > 0} onClick={() => setAsking('publish')}>Publish seating</button>{dirty.length > 0 && <span>Not saved yet</span>}</>}</div>}
    </>}
  </section>
}
