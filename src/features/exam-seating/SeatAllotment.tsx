import { allowFeature } from '../subscription/entitlements'
// Seat Allotment driven by the saved School Design.
// Rooms, benches and seats come only from school_exam_rooms (written by School Design on save). The engine seats
// students on real seats, invigilator charts and slips are drawn from the same records, and published seating is
// frozen as a snapshot until an authorised revision is opened.

import {useEffect, useMemo, useState} from 'react'
import {AlertTriangle, CalendarDays, CheckCircle2, FileLock2, LayoutGrid, Lock, Printer, Sparkles, Ticket, Unlock} from 'lucide-react'
import {supabase} from '../../lib/supabase'
import AcademicDownloadFilters from '../../components/AcademicDownloadFilters'
import {allocateSession, DEFAULT_OPTIONS, reassign, validatePlan, type AllocOptions, type CohortIn, type MixRule, type PlacedSeat} from './engine'
import {diffLayouts, parseRoom, roomSeatCapacity, seatCode, seatPosition, type ExamRoomRow, type SeatingRoom} from './model'
import RoomChart, {seatKey, type Occupant} from './RoomChart'
import {InvigilatorCharts, PrintPortal, slotOf, StudentSlips, type PrintContext, type PrintSeat} from './Prints'
import './exam-seating.css'

type Exam = {id: string; academic_year: string; exam_name: string; standard_name: string; section_name: string; subject_name: string; exam_date: string; start_time: string | null; end_time: string | null}
type Ineligible = {person_id: string; name: string; standard: string; section: string; present: number; total: number}
type Person = {person_id: string; full_name: string; record_type: string; details: Record<string, any>}
type SeatRow = {exam_schedule_id: string; student_person_id: string; room_id: string; exam_date: string; start_time: string; end_time: string; bench_number: number; seat_number: number; bench_label?: string | null; seat_label?: string | null; seat_ref?: string | null}
type Duty = {invigilator_person_id: string; standard_coordinator_person_id: string; exam_supervisor_person_id: string; rounds_staff_person_id: string; cleaner_person_id: string}
type DutySlot = {key: string; room_id: string; room_name: string; exam_name: string; exam_date: string; start_time: string; end_time: string}
type TeacherAssignment = {teacher_person_id: string; standard_name: string; section_name: string; is_active: boolean}
type Publication = {id: string; academic_year: string; exam_name: string; revision: number; status: 'published' | 'revising' | 'superseded'; rooms: ExamRoomRow[]; seats: (SeatRow & {student_name?: string; roll?: string; standard_name?: string; section_name?: string; subject_name?: string})[]; seat_count: number; published_at: string; revision_reason: string | null}
/** a planned seat; slot = date|start|end */
type PlanSeat = SeatRow & PlacedSeat

const shuffle = <T,>(items: T[]) => { const copy = [...items]; for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]] } return copy }
const band = (name: string) => { const n = Number((name.match(/\d+/) || [])[0] || 0); return n <= 5 ? 0 : n <= 8 ? 1 : n <= 10 ? 2 : 3 }
const t5 = (t: string | null | undefined) => (t ?? '').slice(0, 5)
const slotKeyOf = (s: {exam_date: string; start_time: string | null; end_time: string | null}) => [s.exam_date, t5(s.start_time), t5(s.end_time)].join('|')
const dutyKey = (s: {room_id: string; exam_date: string; start_time: string; end_time: string}) => slotKeyOf(s) + '|' + s.room_id
const emptyDuty = (): Duty => ({invigilator_person_id: '', standard_coordinator_person_id: '', exam_supervisor_person_id: '', rounds_staff_person_id: '', cleaner_person_id: ''})
const today = () => new Date().toISOString().slice(0, 10)
const academicYearStart = (year: string) => { const start = Number((year.match(/\d{4}/) || [])[0]); return Number.isFinite(start) && start > 2000 ? start + '-04-01' : today().slice(0, 4) + '-04-01' }
const rollOf = (p?: Person) => String(p?.details?.roll_number || p?.details?.admission_number || p?.person_id || '')
const minutes = (value: string) => { const [h, m] = value.slice(0, 5).split(':').map(Number); return h * 60 + m }
const overlaps = (aS: string, aE: string, bS: string, bE: string) => minutes(aS) < minutes(bE) && minutes(aE) > minutes(bS)
const RULES: {value: MixRule; label: string}[] = [
  {value: 'standard', label: 'Different standards side by side'},
  {value: 'subject', label: 'Different subjects side by side'},
  {value: 'class', label: 'Different classes (standard + section) side by side'},
  {value: 'none', label: 'No mixing rule (fill in order)'},
]

export default function SeatAllotment({schoolId, academicYear, notify}: {schoolId: string; academicYear: string; notify: (message: string) => void}) {
  const [exams, setExams] = useState<Exam[]>([])
  const [roomRows, setRoomRows] = useState<ExamRoomRow[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [students, setStudents] = useState<Person[]>([])
  const [savedSeats, setSavedSeats] = useState<SeatRow[]>([])
  const [otherBookings, setOtherBookings] = useState<{exam_schedule_id: string; room_id: string; exam_date: string; start_time: string; end_time: string}[]>([])
  const [teacherAssignments, setTeacherAssignments] = useState<TeacherAssignment[]>([])
  const [publications, setPublications] = useState<Publication[] | null>(null)
  const [schoolName, setSchoolName] = useState('')
  const [examName, setExamName] = useState('')
  const [selectedStandards, setSelectedStandards] = useState<string[]>([])
  const [opts, setOpts] = useState<AllocOptions>(DEFAULT_OPTIONS)
  const [minAttendance, setMinAttendance] = useState('0')
  const [ineligible, setIneligible] = useState<Ineligible[]>([])
  const [plan, setPlan] = useState<PlanSeat[]>([])
  const [dirty, setDirty] = useState(false)
  const [duties, setDuties] = useState<Record<string, Duty>>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [viewSlot, setViewSlot] = useState('')
  const [viewRoom, setViewRoom] = useState('')
  const [picked, setPicked] = useState<{studentId: string; slot: string} | null>(null)
  const [printMode, setPrintMode] = useState<'' | 'charts' | 'slips'>('')
  const [printScope, setPrintScope] = useState({slot: '', room: ''})
  const [reason, setReason] = useState('')

  const load = async () => {
    setLoading(true); setError('')
    const roomSelect = 'id,room_name,capacity,is_active,bench_layout,floor_number,wing_side,room_width_ft,room_length_ft'
    const seatSelect = 'exam_schedule_id,student_person_id,room_id,exam_date,start_time,end_time,bench_number,seat_number'
    const withFallback = async <T,>(run: (extra: boolean) => PromiseLike<{data: T | null; error: {message: string} | null}>) => { const a = await run(true); return a.error && /bench_label|design_meta|seat_ref|seat_label|does not exist/.test(a.error.message) ? run(false) : a }
    const [examRes, roomRes, peopleRes, studentRes, seatRes, dutyRes, bookingRes, assignmentRes, pubRes, tenantRes] = await Promise.all([
      supabase.from('school_exam_schedules').select('id,academic_year,exam_name,standard_name,section_name,subject_name,exam_date,start_time,end_time').eq('school_id', schoolId).order('academic_year').order('exam_date'),
      withFallback(extra => supabase.from('school_exam_rooms').select(roomSelect + (extra ? ',design_meta' : '')).eq('school_id', schoolId).eq('is_active', true).order('room_name')),
      supabase.from('school_people').select('person_id,full_name,record_type,details').eq('school_id', schoolId).in('record_type', ['Teacher', 'Staff', 'Driver & Cleaner']).order('full_name'),
      supabase.from('school_people').select('person_id,full_name,record_type,details').eq('school_id', schoolId).eq('record_type', 'Student').order('full_name'),
      withFallback(extra => supabase.from('school_exam_seat_assignments').select(seatSelect + (extra ? ',bench_label,seat_label,seat_ref' : '')).eq('school_id', schoolId).order('exam_date')),
      supabase.from('school_exam_room_duties').select('room_id,exam_date,start_time,end_time,invigilator_person_id,standard_coordinator_person_id,exam_supervisor_person_id,rounds_staff_person_id,cleaner_person_id').eq('school_id', schoolId),
      supabase.from('school_exam_plan_allocations').select('exam_schedule_id,room_id,exam_date,start_time,end_time').eq('school_id', schoolId),
      supabase.from('school_teacher_class_assignments').select('teacher_person_id,standard_name,section_name,is_active').eq('school_id', schoolId).eq('is_active', true),
      supabase.from('school_exam_seat_publications').select('id,academic_year,exam_name,revision,status,rooms,seats,seat_count,published_at,revision_reason').eq('school_id', schoolId).order('revision', {ascending: false}),
      supabase.from('school_tenants').select('school_name').eq('school_id', schoolId).maybeSingle(),
    ])
    const failed = [examRes, roomRes, peopleRes, studentRes, seatRes, dutyRes, bookingRes, assignmentRes].find(x => x.error)
    if (failed?.error) { setError(failed.error.message); setLoading(false); return }
    const examRows = (examRes.data || []) as Exam[]
    setExams(examRows); setRoomRows((roomRes.data || []) as unknown as ExamRoomRow[]); setPeople((peopleRes.data || []) as Person[]); setStudents((studentRes.data || []) as Person[])
    setSavedSeats(((seatRes.data || []) as unknown as SeatRow[]).filter(r => examRows.some(e => e.id === r.exam_schedule_id)))
    setOtherBookings((bookingRes.data || []) as any[]); setTeacherAssignments((assignmentRes.data || []) as TeacherAssignment[])
    setPublications(pubRes.error ? null : (pubRes.data || []) as Publication[])
    setSchoolName((tenantRes.data as {school_name?: string} | null)?.school_name || 'School')
    const dutyMap: Record<string, Duty> = {}
    for (const d of (dutyRes.data || []) as any[]) dutyMap[dutyKey(d)] = {invigilator_person_id: d.invigilator_person_id || '', standard_coordinator_person_id: d.standard_coordinator_person_id || '', exam_supervisor_person_id: d.exam_supervisor_person_id || '', rounds_staff_person_id: d.rounds_staff_person_id || '', cleaner_person_id: d.cleaner_person_id || ''}
    setDuties(dutyMap)
    const withSeats = new Set(((seatRes.data || []) as unknown as SeatRow[]).map(r => examRows.find(e => e.id === r.exam_schedule_id)?.exam_name))
    const names = [...new Set(examRows.filter(e => e.exam_date >= today() || withSeats.has(e.exam_name)).map(e => e.exam_name))]
    setExamName(current => names.includes(current) ? current : (names[0] || ''))
    setLoading(false)
  }
  useEffect(() => { void load() }, [schoolId, academicYear])

  // ---------- derived data ----------
  const examById = useMemo(() => new Map(exams.map(e => [e.id, e])), [exams])
  const studentById = useMemo(() => new Map(students.map(s => [s.person_id, s])), [students])
  const liveRooms = useMemo(() => roomRows.map(parseRoom), [roomRows])
  const examNames = useMemo(() => { const withSeats = new Set(savedSeats.map(r => examById.get(r.exam_schedule_id)?.exam_name)); return [...new Set(exams.filter(e => e.exam_date >= today() || withSeats.has(e.exam_name)).map(e => e.exam_name))] }, [exams, savedSeats, examById])
  const examYear = useMemo(() => exams.find(e => e.exam_name === examName)?.academic_year || academicYear, [exams, examName, academicYear])
  const publication = useMemo(() => publications?.find(p => p.exam_name === examName && p.academic_year === examYear) ?? null, [publications, examName, examYear])
  const locked = publication?.status === 'published'
  const publishedRooms = useMemo(() => publication ? (publication.rooms || []).map(parseRoom) : [], [publication])
  // a published exam is shown and printed from its snapshot; drafts use the current School Design
  const rooms = locked ? publishedRooms : liveRooms
  const designChanges = useMemo(() => publication ? diffLayouts(publishedRooms, liveRooms) : [], [publication, publishedRooms, liveRooms])

  const toPlanSeat = (r: SeatRow): PlanSeat => ({...r, start_time: t5(r.start_time), end_time: t5(r.end_time), cohortKey: r.exam_schedule_id, studentId: r.student_person_id, roomId: r.room_id, benchNumber: r.bench_number, seat: r.seat_number, slot: slotKeyOf(r)})
  useEffect(() => {
    const ids = new Set(exams.filter(e => e.exam_name === examName).map(e => e.id))
    setPlan(savedSeats.filter(r => ids.has(r.exam_schedule_id)).map(toPlanSeat)); setDirty(false); setPicked(null); setIneligible([])
  }, [examName, savedSeats, exams])

  const availableStandards = useMemo(() => [...new Set(exams.filter(e => e.exam_name === examName).map(e => e.standard_name))].sort((a, b) => band(a) - band(b) || a.localeCompare(b)), [exams, examName])
  useEffect(() => { setSelectedStandards(cur => cur.filter(s => availableStandards.includes(s)).length ? cur.filter(s => availableStandards.includes(s)) : availableStandards) }, [availableStandards])
  const sessions = useMemo(() => {
    const map = new Map<string, {key: string; date: string; start: string; end: string; exams: Exam[]}>()
    for (const exam of exams.filter(e => e.exam_name === examName && selectedStandards.includes(e.standard_name))) {
      const key = slotKeyOf(exam)
      if (!map.has(key)) map.set(key, {key, date: exam.exam_date, start: exam.start_time || '', end: exam.end_time || '', exams: []})
      map.get(key)!.exams.push(exam)
    }
    return [...map.values()].sort((a, b) => a.key.localeCompare(b.key))
  }, [exams, examName, selectedStandards])
  const cohortOf = (exam: Exam) => students.filter(s => s.details?.joining_standard === exam.standard_name && (s.details?.section || '') === exam.section_name)
  const usableRooms = liveRooms.filter(r => roomSeatCapacity(r) > 0)
  const summary = useMemo(() => {
    const largest = Math.max(0, ...sessions.map(s => s.exams.reduce((n, e) => n + cohortOf(e).length, 0)))
    return {largest, seats: usableRooms.reduce((n, r) => n + roomSeatCapacity(r), 0), benches: usableRooms.reduce((n, r) => n + r.benches.filter(b => b.available).length, 0)}
  }, [sessions, students, liveRooms])

  const issues = useMemo(() => validatePlan(rooms, plan), [rooms, plan])
  const planSlots = useMemo(() => [...new Set(plan.map(p => p.slot))].sort(), [plan])
  useEffect(() => { if (!planSlots.includes(viewSlot)) setViewSlot(planSlots[0] || '') }, [planSlots])
  const slotRooms = useMemo(() => { const ids = new Set(plan.filter(p => p.slot === viewSlot).map(p => p.roomId)); return rooms.filter(r => ids.has(r.id)) }, [plan, viewSlot, rooms])
  useEffect(() => { if (!slotRooms.some(r => r.id === viewRoom)) setViewRoom(slotRooms[0]?.id || '') }, [slotRooms])

  // ---------- teacher pools for duties ----------
  const teachers = people.filter(p => p.record_type === 'Teacher')
  const eligibleTeacherIds = new Set(teacherAssignments.filter(a => selectedStandards.includes(a.standard_name)).map(a => a.teacher_person_id))
  const eligibleTeachers = teachers.filter(p => eligibleTeacherIds.has(p.person_id))
  const dutyTeachers = eligibleTeachers.length ? eligibleTeachers : teachers
  const standardHeads = dutyTeachers.filter(p => { const raw = p.details?.head_of_standards; if (raw === true) return true; try { const v = Array.isArray(raw) ? raw : JSON.parse(String(raw || '[]')); return Array.isArray(v) ? v.some((x: string) => selectedStandards.includes(x)) : selectedStandards.includes(String(raw || '')) } catch { return selectedStandards.includes(String(raw || '')) } })
  const headPool = standardHeads.length ? standardHeads : dutyTeachers
  const staff = people.filter(p => p.record_type === 'Staff')
  const cleaners = people.filter(p => p.record_type === 'Driver & Cleaner' && String(p.details?.work_role || '').toLowerCase() === 'cleaner')
  const roomName = (id: string) => rooms.find(r => r.id === id)?.name ?? liveRooms.find(r => r.id === id)?.name ?? 'Room'
  const dutySlots = useMemo<DutySlot[]>(() => { const m = new Map<string, DutySlot>(); for (const s of plan) { const key = dutyKey(s); m.set(key, {key, room_id: s.room_id, room_name: roomName(s.room_id), exam_name: examName, exam_date: s.exam_date, start_time: s.start_time, end_time: s.end_time}) } return [...m.values()].sort((a, b) => a.key.localeCompare(b.key)) }, [plan, rooms, examName])
  const setDuty = (key: string, field: keyof Duty, value: string) => setDuties(cur => ({...cur, [key]: {...(cur[key] || emptyDuty()), [field]: value}}))

  const loadAttendanceRates = async (ids: string[]) => {
    const rates = new Map<string, {present: number; total: number}>()
    if (!ids.length) return rates
    const from = academicYearStart(academicYear), pageSize = 1000
    for (let page = 0; page < 200; page++) {
      const {data, error} = await supabase.from('school_attendance_marks').select('student_person_id,attendance_status,school_attendance_sessions!inner(attendance_date)').eq('school_id', schoolId).gte('school_attendance_sessions.attendance_date', from).lte('school_attendance_sessions.attendance_date', today()).order('id').range(page * pageSize, page * pageSize + pageSize - 1)
      if (error) throw new Error('Attendance records could not be loaded for the eligibility check: ' + error.message)
      for (const row of (data || []) as {student_person_id: string; attendance_status: string}[]) { const c = rates.get(row.student_person_id) || {present: 0, total: 0}; c.total++; if (row.attendance_status === 'PRESENT') c.present++; rates.set(row.student_person_id, c) }
      if (!data || data.length < pageSize) break
    }
    return rates
  }

  // ---------- generate ----------
  const generate = async () => {
    if (locked) { notify('Seating for ' + examName + ' is published. Open a revision first.'); return }
    if (!examName || !selectedStandards.length) { notify('Select an exam and at least one standard.'); return }
    if (!usableRooms.length) { notify('No exam room has benches yet. Set up benches in School Plan → 3D Exam Seating and save.'); return }
    if (teacherAssignments.length && !eligibleTeachers.length) { notify('No teachers are allotted to the selected standards. Complete Teacher Allotment first.'); return }
    if (sessions.some(s => s.exams.some(e => !e.start_time || !e.end_time))) { notify('Every selected standard exam must have a start and end time before seat allotment.'); return }
    const threshold = Math.max(0, Math.min(100, Number(minAttendance) || 0))
    setBusy('generate'); setError(''); setIneligible([])
    try {
      const rates = threshold > 0 ? await loadAttendanceRates(students.map(s => s.person_id)) : new Map<string, {present: number; total: number}>()
      const excluded: Ineligible[] = []
      const isEligible = (st: Person) => { if (!threshold) return true; const r = rates.get(st.person_id); if (!r || !r.total || r.present * 100 / r.total >= threshold) return true; if (!excluded.some(x => x.person_id === st.person_id)) excluded.push({person_id: st.person_id, name: st.full_name, standard: String(st.details?.joining_standard || ''), section: String(st.details?.section || ''), present: r.present, total: r.total}); return false }
      const selectedIds = new Set(sessions.flatMap(s => s.exams.map(e => e.id)))
      const local: {room: string; date: string; start: string; end: string}[] = []
      const next: PlanSeat[] = []
      const order = (r: SeatingRoom) => [r.meta.buildingCode || r.meta.buildingName, String(r.meta.floorLevel).padStart(2, '0'), r.name].join('|')
      for (const session of sessions) {
        const classes = new Set<string>()
        for (const e of session.exams) { const k = e.standard_name + '|' + e.section_name; if (classes.has(k)) throw new Error(e.standard_name + ' · ' + e.section_name + ' has more than one subject exam in the same time slot. Correct the exam schedule before seat allotment.'); classes.add(k) }
        const cohorts: CohortIn[] = []
        for (const e of session.exams) {
          const cohort = cohortOf(e)
          if (!cohort.length) {
            const other = [...new Set(students.filter(s => s.details?.joining_standard === e.standard_name).map(s => String(s.details?.section || 'Unassigned')))]
            throw new Error('Cannot allocate seats for ' + e.standard_name + ' · ' + e.section_name + '.' + (other.length ? ' Students in this standard are recorded under: ' + other.join(', ') + '.' : ' No enrolled students were found in this standard.') + ' Match the student section to the exam section first.')
          }
          const ok = cohort.filter(isEligible)
          if (ok.length) cohorts.push({key: e.id, subject: e.subject_name, standard: e.standard_name, section: e.section_name, students: ok.map(s => ({id: s.person_id, name: s.full_name, roll: rollOf(s)}))})
        }
        cohorts.sort((a, b) => band(a.standard) - band(b.standard) || a.standard.localeCompare(b.standard) || a.section.localeCompare(b.section))
        const pool = usableRooms.filter(r => !otherBookings.some(b => b.room_id === r.id && b.exam_date === session.date && !selectedIds.has(b.exam_schedule_id) && overlaps(session.start, session.end, b.start_time, b.end_time))
          && !local.some(b => b.room === r.id && b.date === session.date && overlaps(session.start, session.end, b.start, b.end))).sort((a, b) => order(a).localeCompare(order(b), undefined, {numeric: true}))
        const res = allocateSession(pool, cohorts, opts)
        if (res.unseated.length) throw new Error(session.date + ' ' + t5(session.start) + ': ' + (res.allocations.length + res.unseated.length) + ' students need seats, but the saved School Design has only ' + res.capacity + ' usable seats in free exam rooms. Add benches or rooms in School Design.')
        new Set(res.allocations.map(a => a.roomId)).forEach(room => local.push({room, date: session.date, start: session.start, end: session.end}))
        for (const a of res.allocations) next.push({exam_schedule_id: a.cohortKey, student_person_id: a.studentId, room_id: a.roomId, exam_date: session.date, start_time: t5(session.start), end_time: t5(session.end),
          bench_number: a.benchNumber, seat_number: a.seat, bench_label: a.benchLabel, seat_label: a.seatLabel, seat_ref: a.seatRef,
          cohortKey: a.cohortKey, studentId: a.studentId, roomId: a.roomId, benchNumber: a.benchNumber, seat: a.seat, slot: session.key})
        const same = res.conflicts.filter(c => c.sameBench).length
        if (same) notify(session.date + ': ' + same + ' bench(es) could not avoid seating the same ' + opts.rule + ' together with the seats available.')
      }
      setIneligible(excluded.sort((a, b) => a.standard.localeCompare(b.standard) || a.section.localeCompare(b.section) || a.name.localeCompare(b.name)))
      if (!next.length) throw new Error(excluded.length ? 'Every student in the selected standards is below the ' + threshold + '% attendance requirement.' : 'No students were found in the selected exam standards.')
      setPlan(next); setDirty(true); setPicked(null)
      const inv = shuffle(dutyTeachers), dm: Record<string, Duty> = {}
      ;[...new Set(next.map(dutyKey))].forEach((k, i) => { const iv = inv[i % Math.max(1, inv.length)]; const head = shuffle(headPool.filter(p => p.person_id !== iv?.person_id))[0] || headPool[0]; dm[k] = {...emptyDuty(), invigilator_person_id: iv?.person_id || '', standard_coordinator_person_id: head?.person_id || ''} })
      setDuties(cur => ({...cur, ...dm}))
      notify('Seat plan generated on ' + new Set(next.map(s => s.room_id)).size + ' School Design room(s). Review it, then save.' + (excluded.length ? ' ' + excluded.length + ' student(s) below ' + threshold + '% attendance were not seated.' : ''))
    } catch (e) { const m = e instanceof Error ? e.message : 'Could not generate seat plan.'; setError(m); notify(m) } finally { setBusy('') }
  }

  // ---------- manual reassignment ----------
  const onSeat = (key: string) => {
    if (locked) { notify('Published seating is read-only. Open a revision to change seats.'); return }
    const [bn, sn] = key.split('#').map(Number)
    const occupant = plan.find(p => p.slot === viewSlot && p.roomId === viewRoom && p.benchNumber === bn && p.seat === sn)
    if (!picked) { if (occupant) setPicked({studentId: occupant.studentId, slot: viewSlot}); return }
    if (picked.slot !== viewSlot) { setPicked(null); return }
    if (occupant?.studentId === picked.studentId) { setPicked(null); return }
    const res = reassign(plan, picked.studentId, picked.slot, {roomId: viewRoom, benchNumber: bn, seat: sn}, rooms, (s, room, bench, seat) => ({...s, room_id: room.id, bench_number: bench.benchNumber, seat_number: seat.seat, bench_label: bench.label, seat_label: seat.label, seat_ref: seatCode(room, bench, seat)}))
    if (typeof res === 'string') { notify(res); return }
    setPlan(res); setDirty(true); setPicked(null)
  }

  // ---------- save / publish / revise ----------
  const save = async () => {
    if (!plan.length) return
    const errors = issues.filter(i => i.level === 'error')
    if (errors.length) { notify('Fix ' + errors.length + ' seat problem(s) before saving: ' + errors[0].message); return }
    setBusy('save'); setError('')
    const rows = plan.map(s => ({exam_schedule_id: s.exam_schedule_id, student_person_id: s.student_person_id, room_id: s.room_id, exam_date: s.exam_date, start_time: s.start_time, end_time: s.end_time, bench_number: s.bench_number, seat_number: s.seat_number, bench_label: s.bench_label ?? '', seat_label: s.seat_label ?? '', seat_ref: s.seat_ref ?? ''}))
    const dutyRows = dutySlots.map(slot => { const d = duties[slot.key] || emptyDuty(); return {room_id: slot.room_id, exam_date: slot.exam_date, start_time: slot.start_time, end_time: slot.end_time, exam_name: slot.exam_name, invigilator_person_id: d.invigilator_person_id || null, standard_coordinator_person_id: d.standard_coordinator_person_id || null, exam_supervisor_person_id: d.exam_supervisor_person_id || null, rounds_staff_person_id: d.rounds_staff_person_id || null, cleaner_person_id: d.cleaner_person_id || null} })
    const {data, error} = await supabase.rpc('save_school_exam_seat_plan', {p_school_id: schoolId, p_seats: rows, p_duties: dutyRows})
    setBusy('')
    if (error) { setError(error.message); notify('Seat plan could not be saved: ' + error.message); return }
    notify('Seat plan saved as a draft (' + String(data ?? rows.length) + ' seats). Publish it when it is final.'); await load()
  }
  const publish = async () => {
    if (dirty) { notify('Save the seat plan before publishing it.'); return }
    if (!window.confirm('Publish seating for ' + examName + '? The seats and the room layouts they use are frozen. Later School Design changes will not move published students; changing seats needs an authorised revision.')) return
    setBusy('publish')
    const {data, error} = await supabase.rpc('publish_school_exam_seat_plan', {p_school_id: schoolId, p_academic_year: examYear, p_exam_name: examName})
    setBusy('')
    if (error) { setError(error.message); notify('Could not publish: ' + error.message); return }
    notify(examName + ' seating published (revision ' + data + ').'); await load()
  }
  const openRevision = async () => {
    if (reason.trim().length < 5) { notify('Give a reason for the revision (at least 5 characters).'); return }
    setBusy('revise')
    const {error} = await supabase.rpc('open_school_exam_seat_revision', {p_school_id: schoolId, p_academic_year: examYear, p_exam_name: examName, p_reason: reason.trim()})
    setBusy('')
    if (error) { setError(error.message); notify('Could not open a revision: ' + error.message); return }
    setReason(''); notify('Revision opened. Seats can be changed and must be published again.'); await load()
  }

  // ---------- printing ----------
  const status = locked ? 'Published · revision ' + publication!.revision : publication?.status === 'revising' ? 'DRAFT revision (published revision ' + publication.revision + ' still official)' : dirty ? 'DRAFT · not saved' : plan.length ? 'DRAFT · not published' : 'DRAFT'
  const printSeats: PrintSeat[] = useMemo(() => {
    const snap = locked ? publication!.seats : null
    const source = snap ? snap.map(s => ({...s, start_time: t5(s.start_time), end_time: t5(s.end_time)})) : plan
    return source.map(s => {
      const exam = examById.get(s.exam_schedule_id), st = studentById.get(s.student_person_id) as Person | undefined, snapRow = s as Publication['seats'][number]
      const room = rooms.find(r => r.id === s.room_id), bench = room?.benches.find(b => b.benchNumber === s.bench_number), seat = bench?.seats.find(x => x.seat === s.seat_number)
      return {studentId: s.student_person_id, name: snapRow.student_name || st?.full_name || s.student_person_id, roll: snapRow.roll || rollOf(st), standard: snapRow.standard_name || exam?.standard_name || '', section: snapRow.section_name || exam?.section_name || '', subject: snapRow.subject_name || exam?.subject_name || '',
        roomId: s.room_id, benchNumber: s.bench_number, seat: s.seat_number, seatRef: s.seat_ref || (room && bench && seat ? seatCode(room, bench, seat) : roomName(s.room_id) + '-B' + s.bench_number + '-S' + s.seat_number), date: s.exam_date, start: t5(s.start_time), end: t5(s.end_time)}
    })
  }, [locked, publication, plan, examById, studentById, rooms])
  const scopedPrintSeats = printSeats.filter(s => (!printScope.slot || slotOf(s) === printScope.slot) && (!printScope.room || s.roomId === printScope.room))
  const printCtx: PrintContext = {schoolName, examName, academicYear: examYear, status, duties: new Map(dutySlots.map(d => { const id = (duties[d.key] || emptyDuty()).invigilator_person_id; return [d.key, people.find(p => p.person_id === id)?.full_name || ''] }))}
  useEffect(() => {
    if (!printMode) return
    if (!allowFeature('school_design.seating_prints')) { setPrintMode(''); return }
    document.body.classList.add('xs-printing')
    const done = () => { document.body.classList.remove('xs-printing'); setPrintMode('') }
    window.addEventListener('afterprint', done, {once: true})
    const t = window.setTimeout(() => window.print(), 150)
    return () => { window.clearTimeout(t); window.removeEventListener('afterprint', done); document.body.classList.remove('xs-printing') }
  }, [printMode])
  const startPrint = (mode: 'charts' | 'slips') => { if (!scopedPrintSeats.length) { notify('Nothing to print for this selection.'); return } if (issues.some(i => i.level === 'error') && !locked) { notify('Fix the seat problems before printing.'); return } setPrintMode(mode) }

  // ---------- screen chart data ----------
  const viewRoomRec = rooms.find(r => r.id === viewRoom)
  const tones = useMemo(() => [...new Set(plan.filter(p => p.slot === viewSlot).map(p => examById.get(p.exam_schedule_id)?.standard_name + ' · ' + examById.get(p.exam_schedule_id)?.subject_name))].sort(), [plan, viewSlot, examById])
  const occupants = useMemo(() => {
    const m = new Map<string, Occupant>()
    const src = locked ? printSeats.filter(s => slotOf(s) === viewSlot && s.roomId === viewRoom).map(s => ({bn: s.benchNumber, sn: s.seat, id: s.studentId, name: s.name, roll: s.roll, tone: s.standard + ' · ' + s.subject}))
      : plan.filter(p => p.slot === viewSlot && p.roomId === viewRoom).map(p => { const st = studentById.get(p.studentId), e = examById.get(p.exam_schedule_id); return {bn: p.benchNumber, sn: p.seat, id: p.studentId, name: st?.full_name || p.studentId, roll: rollOf(st), tone: e?.standard_name + ' · ' + e?.subject_name} })
    src.forEach(s => m.set(seatKey(s.bn, s.sn), {name: s.name, roll: s.roll, tone: Math.max(0, tones.indexOf(s.tone))}))
    return m
  }, [locked, printSeats, plan, viewSlot, viewRoom, studentById, examById, tones])
  const pickedKey = picked && picked.slot === viewSlot ? (() => { const p = plan.find(x => x.studentId === picked.studentId && x.slot === picked.slot && x.roomId === viewRoom); return p ? seatKey(p.benchNumber, p.seat) : null })() : null
  const pickedName = picked ? studentById.get(picked.studentId)?.full_name ?? picked.studentId : ''
  const tableRows = useMemo(() => printSeats.map(s => ({...s, room: roomName(s.roomId), bench: rooms.find(r => r.id === s.roomId)?.benches.find(b => b.benchNumber === s.benchNumber)?.label ?? String(s.benchNumber)})).sort((a, b) => slotOf(a).localeCompare(slotOf(b)) || a.room.localeCompare(b.room, undefined, {numeric: true}) || a.benchNumber - b.benchNumber || a.seat - b.seat), [printSeats, rooms])

  const roomIssues = liveRooms.filter(r => r.issues.length)
  return <section className="workspace-panel seat-allotment xs-module">
    <div className="workspace-heading"><div><span className="section-eyebrow">EXAM OPERATIONS</span><h2>Seat Allotment</h2><p>Seats come from your saved School Design: every bench, seat and gap is taken from the real classroom layout.</p></div><span className="count-pill">{examYear}</span></div>
    <AcademicDownloadFilters rows={tableRows.map(r => ({academic_year: examYear, exam_name: examName, exam_date: r.date, start_time: r.start, end_time: r.end, room_name: r.room, bench: r.bench, seat: r.seat, seat_ref: r.seatRef, standard_name: r.standard, section_name: r.section, student_name: r.name, student_person_id: r.studentId, subject_name: r.subject}))}
      columns={[{key: 'academic_year', label: 'Academic year'}, {key: 'exam_name', label: 'Exam'}, {key: 'exam_date', label: 'Date'}, {key: 'start_time', label: 'Start'}, {key: 'end_time', label: 'End'}, {key: 'room_name', label: 'Room'}, {key: 'bench', label: 'Bench'}, {key: 'seat', label: 'Seat'}, {key: 'seat_ref', label: 'Seat code'}, {key: 'standard_name', label: 'Standard'}, {key: 'section_name', label: 'Section'}, {key: 'student_name', label: 'Student'}, {key: 'student_person_id', label: 'Student ID'}, {key: 'subject_name', label: 'Subject'}]}
      filename="exam-seat-allotment" dateField="exam_date" standards={availableStandards}/>
    {error && <div className="qr-error">{error}</div>}

    <div className="people-form">
      <div className="people-form-grid">
        <label>Exam<select value={examName} onChange={e => setExamName(e.target.value)}><option value="">Select exam</option>{examNames.map(n => <option key={n}>{n}</option>)}</select></label>
        <label>Mixing rule<select value={opts.rule} disabled={locked} onChange={e => setOpts(o => ({...o, rule: e.target.value as MixRule}))}>{RULES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}</select></label>
        <label>Neighbour distance<select value={String(opts.neighbourDistance)} disabled={locked} onChange={e => setOpts(o => ({...o, neighbourDistance: Number(e.target.value)}))}>{[0.6, 0.9, 1.2, 1.5].map(n => <option key={n} value={n}>Seats within {n} m count as neighbours</option>)}</select></label>
        <label>Spare seats<select value={opts.useSpareSeats ? 'gap' : 'fill'} disabled={locked} onChange={e => setOpts(o => ({...o, useSpareSeats: e.target.value === 'gap'}))}><option value="gap">Leave seats empty to keep students apart</option><option value="fill">Fill seats in order</option></select></label>
        <label>Minimum attendance<select value={minAttendance} disabled={locked} onChange={e => setMinAttendance(e.target.value)}><option value="0">No attendance requirement</option>{[50, 60, 65, 70, 75, 80, 85, 90].map(n => <option key={n} value={n}>{n}% of recorded sessions this year</option>)}</select></label>
      </div>
      <div className="xs-standards"><b>Standards:</b>{availableStandards.map(s => <label key={s}><input type="checkbox" disabled={locked} checked={selectedStandards.includes(s)} onChange={e => setSelectedStandards(cur => e.target.checked ? [...cur, s] : cur.filter(x => x !== s))}/>{s}</label>)}</div>
      <div className="xs-actions">
        <button className="primary-action" type="button" onClick={generate} disabled={loading || !!busy || locked}>{busy === 'generate' ? 'Generating…' : <><Sparkles size={15}/> Generate seat plan from School Design</>}</button>
        <button className="secondary-action" type="button" onClick={() => void load()} disabled={loading}>Refresh</button>
        <span className="field-hint">{usableRooms.length} of {liveRooms.length} active rooms have usable benches · {students.length} students</span>
      </div>
      {examName && liveRooms.length > 0 && <div className={'seat-capacity-summary' + (summary.largest > summary.seats ? ' is-short' : '')}>
        <span><b>{summary.largest}</b> students in the largest session</span><span><b>{summary.benches}</b> usable benches</span><span><b>{summary.seats}</b> usable seats (sum of real seats)</span>
        {summary.largest > summary.seats && <span className="seat-capacity-warning">Not enough real seats. Add benches or rooms in School Design.</span>}
      </div>}
      {roomIssues.length > 0 && <details className="xs-room-issues"><summary><AlertTriangle size={14}/> {roomIssues.length} room(s) need attention in School Design</summary><ul>{roomIssues.map(r => <li key={r.id}><b>{r.name}</b>: {r.issues.join('; ')}</li>)}</ul></details>}
    </div>

    {publication && <div className={'xs-publication is-' + publication.status}>
      {locked ? <Lock size={16}/> : <Unlock size={16}/>}
      <div><b>{locked ? 'Published · revision ' + publication.revision : publication.status === 'revising' ? 'Revision in progress (revision ' + publication.revision + ' stays official until you publish again)' : 'Superseded'}</b>
        <span>Published {new Date(publication.published_at).toLocaleString()} · {publication.seat_count} seats{publication.revision_reason ? ' · revision reason: ' + publication.revision_reason : ''}</span>
        {designChanges.length > 0 && <span className="xs-warn">School Design changed since this snapshot: {designChanges.slice(0, 6).map(c => c.roomName + ' ' + c.detail).join('; ')}{designChanges.length > 6 ? ' and ' + (designChanges.length - 6) + ' more' : ''}. {locked ? 'Published seats are unchanged; open a revision to apply the new layout.' : 'Generate again to use the new layout.'}</span>}
      </div>
      {locked && <div className="xs-revise"><input placeholder="Reason for revision" value={reason} onChange={e => setReason(e.target.value)}/><button className="secondary-action" type="button" disabled={!!busy} onClick={() => void openRevision()}><FileLock2 size={14}/> Open authorised revision</button></div>}
    </div>}
    {publications === null && <p className="field-hint">Publishing needs the latest database update; drafts can still be generated, saved and printed.</p>}

    {loading ? <p>Loading exam, room and student records…</p> : !exams.length ? <div className="empty-module"><CalendarDays/><b>No exam schedule yet</b><span>Create and publish an exam schedule first.</span></div> : null}
    {ineligible.length > 0 && <div className="workspace-panel seat-ineligible" style={{padding: 14}}><h3>Not seated: below {minAttendance}% attendance ({ineligible.length})</h3><div className="ex-table"><table><thead><tr><th>Student</th><th>Standard</th><th>Section</th><th>Present / sessions</th><th>Attendance</th></tr></thead><tbody>{ineligible.map(r => <tr key={r.person_id}><td>{r.name}<small>{r.person_id}</small></td><td>{r.standard}</td><td>{r.section}</td><td>{r.present} / {r.total}</td><td>{Math.round(r.present * 1000 / r.total) / 10}%</td></tr>)}</tbody></table></div></div>}

    {plan.length > 0 && <>
      {issues.length > 0 && <div className="xs-issues"><b><AlertTriangle size={14}/> {issues.length} seat problem(s) against the {locked ? 'published' : 'current'} School Design</b><ul>{issues.slice(0, 12).map((i, n) => <li key={n}>{i.message}</li>)}</ul>{!locked && <span>Generate again, or move these students to real seats on the chart.</span>}</div>}

      <div className="xs-board">
        <div className="xs-board-head">
          <b><LayoutGrid size={15}/> Classroom layout</b>
          <label>Session<select value={viewSlot} onChange={e => { setViewSlot(e.target.value); setPicked(null) }}>{planSlots.map(s => <option key={s} value={s}>{s.replace(/\|/g, ' · ')}</option>)}</select></label>
          <label>Room<select value={viewRoom} onChange={e => setViewRoom(e.target.value)}>{slotRooms.map(r => <option key={r.id} value={r.id}>{r.name} ({plan.filter(p => p.slot === viewSlot && p.roomId === r.id).length}/{roomSeatCapacity(r)})</option>)}</select></label>
          {picked ? <span className="xs-picked">Moving <b>{pickedName}</b>: click a seat in any room of this session (occupied seat = swap). <button type="button" onClick={() => setPicked(null)}>Cancel</button></span>
            : !locked && <span className="field-hint">Click a student, then a seat, to move or swap.</span>}
        </div>
        {viewRoomRec ? <>
          <div className="xs-board-meta"><span>{viewRoomRec.meta.buildingName || viewRoomRec.meta.buildingCode || 'Building'} · {viewRoomRec.meta.floorName}</span><span>{viewRoomRec.benches.length} benches · {roomSeatCapacity(viewRoomRec)} usable seats · {occupants.size} allocated</span>{viewRoomRec.legacy && <span className="xs-warn">Old layout without positions: save the room in School Design for exact positions.</span>}</div>
          <div className="xs-chart-wrap"><RoomChart room={viewRoomRec} occupants={occupants} selected={pickedKey} onSeat={locked ? undefined : (key) => onSeat(key)}/></div>
          <div className="xs-legend">{tones.map((t, i) => <span key={t}><em className={'xs-tone-' + (i % 8)}/>{t}</span>)}</div>
        </> : <p className="field-hint">This room is not in the {locked ? 'published snapshot' : 'current School Design'}.</p>}
      </div>

      <div className="ex-toolbar xs-print-bar">
        <b>{plan.length} seats planned</b><span className="field-hint">{status}</span>
        <label>Session<select value={printScope.slot} onChange={e => setPrintScope(s => ({...s, slot: e.target.value}))}><option value="">All sessions</option>{planSlots.map(s => <option key={s} value={s}>{s.replace(/\|/g, ' · ')}</option>)}</select></label>
        <label>Room<select value={printScope.room} onChange={e => setPrintScope(s => ({...s, room: e.target.value}))}><option value="">All rooms</option>{[...new Set(plan.map(p => p.roomId))].map(id => <option key={id} value={id}>{roomName(id)}</option>)}</select></label>
        <button className="secondary-action" type="button" onClick={() => startPrint('charts')}><Printer size={14}/> Invigilator charts (print / PDF)</button>
        <button className="secondary-action" type="button" onClick={() => startPrint('slips')}><Ticket size={14}/> Student slips (print / PDF)</button>
      </div>

      <div className="ex-table"><table><thead><tr><th>Date / Time</th><th>Room</th><th>Bench</th><th>Seat</th><th>Seat code</th><th>Standard</th><th>Section</th><th>Student</th><th>Subject</th></tr></thead>
        <tbody>{tableRows.map(r => <tr key={r.studentId + slotOf(r) + r.subject}><td>{r.date}<br/>{r.start}–{r.end}</td><td>{r.room}</td><td>{r.bench}</td><td>{(() => { const room = rooms.find(x => x.id === r.roomId), b = room?.benches.find(x => x.benchNumber === r.benchNumber), s = b?.seats.find(x => x.seat === r.seat); return b && s ? seatPosition(b, s) : r.seat })()}</td><td><code>{r.seatRef}</code></td><td>{r.standard}</td><td>{r.section}</td><td>{r.name}<small>{r.roll}</small></td><td>{r.subject}</td></tr>)}</tbody></table></div>

      <div className="workspace-panel" style={{padding: 14}}><h3>Invigilators & Standard Heads</h3><p className="field-hint">Invigilators are shuffled from teachers allotted to the selected standards. Review the picks before saving.</p>
        {dutySlots.map(slot => <div key={slot.key} className="xs-duty"><b>{slot.exam_date} · {slot.start_time}–{slot.end_time} · {slot.room_name}</b><div className="people-form-grid" style={{marginTop: 10}}>
          {([{field: 'invigilator_person_id', label: 'Invigilator', list: dutyTeachers}, {field: 'standard_coordinator_person_id', label: 'Head of Standards', list: headPool}, {field: 'exam_supervisor_person_id', label: 'Exam supervisor', list: staff}, {field: 'rounds_staff_person_id', label: 'Rounds staff', list: staff}, {field: 'cleaner_person_id', label: 'Cleaner', list: cleaners}] as const).map(item => <label key={item.field}>{item.label}<select disabled={locked} value={(duties[slot.key] || emptyDuty())[item.field]} onChange={e => setDuty(slot.key, item.field, e.target.value)}><option value="">Select {item.label.toLowerCase()}</option>{item.list.map(p => <option key={p.person_id} value={p.person_id}>{p.full_name}</option>)}</select></label>)}
        </div></div>)}
      </div>

      <div className="xs-actions">
        {!locked && <button className="primary-action" type="button" onClick={() => void save()} disabled={!!busy || !plan.length}>{busy === 'save' ? 'Saving…' : <><CheckCircle2 size={15}/> Save draft seat plan & duties</>}</button>}
        {!locked && publications !== null && <button className="secondary-action" type="button" onClick={() => void publish()} disabled={!!busy || dirty || issues.some(i => i.level === 'error')} title={dirty ? 'Save first' : 'Freeze this seating for the exam'}><Lock size={14}/> {publication ? 'Publish revision ' + (publication.revision + 1) : 'Publish seating'}</button>}
        {dirty && <span className="field-hint">Unsaved changes</span>}
      </div>
    </>}

    {printMode && <PrintPortal>{printMode === 'charts' ? <InvigilatorCharts rooms={rooms} seats={scopedPrintSeats} ctx={printCtx}/> : <StudentSlips rooms={rooms} seats={scopedPrintSeats} ctx={printCtx}/>}</PrintPortal>}
  </section>
}
