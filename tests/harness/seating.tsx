// Dev-only harness: mounts Seat Allotment against an in-memory fake of the Supabase tables it uses.
// Rooms are produced by the real School Design code (benchLayout + roomMeta), so the test covers the whole chain.
// Open with `npx vite` and /tests/harness/seating.html (window.__db exposes the fake database).
import '../../src/theme.css'
import '../../src/styles.css'
import {createRoot} from 'react-dom/client'
import {benchLayout, roomMeta} from '../../src/features/school-design/examSync'
import {furnishClassroom, makeBuilding, makeObject, makeRoom, newDesign} from '../../src/features/school-design/defaults'

const SCHOOL = 'SCH-TEST'
// ---------- School Design: three differently designed rooms ----------
const d = newDesign('Harness campus')
const a = makeBuilding(d, 0, 0, 40, 14, 2); d.buildings.push(a)
const b = makeBuilding(d, 0, 30, 30, 20, 1); b.name = 'Science Block'; d.buildings.push(b)
// 1. standard classroom, 2-seat benches, one bench broken, one seat blocked, custom bench IDs
const r1 = makeRoom(d, a, a.floors[0].id, '101', 'classroom', -8, 0, 9, 7.5); d.rooms.push(r1)
d.objects.push(...furnishClassroom(r1, 'bench2'))
const r1b = d.objects.filter(o => o.roomId === r1.id && o.asset === 'bench2')
r1b[2].unavailable = true; r1b[4].unavailableSeats = [2]; r1b.forEach((o, i) => { o.benchLabel = 'R' + (Math.floor(i / 3) + 1) + 'C' + (i % 3 + 1) })
// 2. irregular lab on the first floor: board on the east wall, mixed 3-seat / single desks, a rotated bench, gaps
const r2 = makeRoom(d, a, a.floors[1].id, '205', 'laboratory', 8, 0, 10, 8); d.rooms.push(r2)
const base2 = {buildingId: a.id, floorId: a.floors[1].id, roomId: r2.id}
d.objects.push(makeObject('whiteboard', r2.x + 4.9, r2.z, {...base2, rotation: 90}))
;[[-3.5, -2.8, 'bench3'], [-3.5, -0.6, 'bench3'], [-3.5, 1.8, 'bench3'], [-0.8, -2.6, 'desk_single'], [-0.8, -1, 'desk_single'], [-0.8, 0.6, 'desk_single'], [-0.8, 2.4, 'desk_single'], [1.8, 2.6, 'bench2']]
  .forEach(([x, z, asset]) => d.objects.push(makeObject(asset as string, r2.x + (x as number), r2.z + (z as number), {...base2, rotation: 90})))
d.objects.push(makeObject('bench2', r2.x + 1.6, r2.z - 1.8, {...base2, rotation: 60}))
// 3. exam hall in another building with exam chairs in an arc
const r3 = makeRoom(d, b, b.floors[0].id, '001', 'exam_hall', 0, 30, 16, 12); d.rooms.push(r3)
for (let i = 0; i < 14; i++) { const t = (i / 13 - 0.5) * 2.4, rad = 5; d.objects.push(makeObject('exam_chair_desk', r3.x + Math.sin(t) * rad, r3.z - 3 + Math.cos(t) * rad * 0.6, {buildingId: b.id, floorId: b.floors[0].id, roomId: r3.id, rotation: -t * 180 / Math.PI})) }
d.objects.push(makeObject('blackboard', r3.x, r3.z - 5.9, {roomId: r3.id}))
const roomRows = [r1, r2, r3].map((r, i) => { const layout = benchLayout(d, r); return {id: '00000000-0000-0000-0000-00000000000' + (i + 1), room_name: [a, a, b][i].code + '-' + ['GF', 'FF', 'GF'][i] + '-' + r.number, capacity: 1, is_active: true, bench_layout: layout, design_meta: roomMeta(d, r, layout), floor_number: 0, wing_side: 'North Side', room_width_ft: 0, room_length_ft: 0} })

;[r1, r2, r3].forEach((r, i) => { r.examRoomId = roomRows[i].id; r.examAvailable = true })
// left over from the old designer and not in the plan: must never be offered
roomRows.push({...roomRows[0], id: '00000000-0000-0000-0000-000000000190', room_name: '190'})

// ---------- people + exams ----------
const std = (s: string, n: number, sec = 'A') => Array.from({length: n}, (_, i) => ({person_id: s.replace(/\D/g, '') + sec + String(i + 1).padStart(2, '0'), full_name: ['Aarav', 'Diya', 'Ishaan', 'Kavya', 'Rohan', 'Meera', 'Arjun', 'Saanvi', 'Vihaan', 'Ananya', 'Karthik', 'Nila', 'Pranav', 'Riya', 'Surya', 'Tara'][i % 16] + ' ' + s.replace('Std ', 'S') + sec + (i + 1), record_type: 'Student', details: {joining_standard: s, section: sec, roll_number: String(i + 1)}}))
const students = [...std('Std 6', 14), ...std('Std 7', 12), ...std('Std 8', 10), ...std('Std 9', 18)]
const teachers = Array.from({length: 4}, (_, i) => ({person_id: 'T' + (i + 1), full_name: 'Teacher ' + (i + 1), record_type: 'Teacher', details: {}}))
const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10)
const sched = (id: string, standard: string, subject: string) => ({id, exam_id: 'E1', academic_year: '2026-2027', exam_name: 'Term 1', standard_name: standard, section_name: 'A', subject_name: subject, exam_date: day, start_time: '09:30:00', end_time: '12:30:00'})
const db: Record<string, any[]> = {
  school_exams: [{id: 'E1', academic_year: '2026-2027', exam_name: 'Term 1', status: 'published', start_date: day, end_date: day}],
  school_exam_schedules: [sched('10000000-0000-0000-0000-000000000006', 'Std 6', 'Mathematics'), sched('10000000-0000-0000-0000-000000000007', 'Std 7', 'Science'), sched('10000000-0000-0000-0000-000000000008', 'Std 8', 'English'), sched('10000000-0000-0000-0000-000000000009', 'Std 9', 'Social Science')],
  school_design_projects: [{school_id: SCHOOL, design: d}],
  school_exam_rooms: roomRows, school_people: [...students, ...teachers], school_exam_seat_assignments: [], school_exam_room_duties: [], school_exam_plan_allocations: [],
  school_teacher_class_assignments: [], school_exam_seat_publications: [], school_tenants: [{school_id: SCHOOL, school_name: 'Harness Public School'}],
}
;(window as any).__db = db; (window as any).__design = d; (window as any).__rpc = [] as any[]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}})
const realFetch = window.fetch.bind(window)
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  if (!url.pathname.startsWith('/rest/v1/')) return realFetch(input, init)
  const path = url.pathname.slice('/rest/v1/'.length)
  if (path.startsWith('rpc/')) {
    const fn = path.slice(4), args = JSON.parse(String(init?.body || '{}'));(window as any).__rpc.push({fn, args})
    const pubs = db.school_exam_seat_publications
    const latest = (y: string, n: string) => pubs.filter(p => p.academic_year === y && p.exam_name === n).sort((p, q) => q.revision - p.revision)[0]
    if (fn === 'save_school_exam_seat_plan') {
      const exams = new Set(args.p_seats.map((s: any) => db.school_exam_schedules.find(e => e.id === s.exam_schedule_id)?.exam_name))
      for (const n of exams) if (latest('2026-2027', n as string)?.status === 'published') return json({message: 'Seating for ' + n + ' is published. Open an authorised revision before changing it.'}, 400)
      const ids = new Set(args.p_seats.map((s: any) => s.exam_schedule_id))
      db.school_exam_seat_assignments = [...db.school_exam_seat_assignments.filter(s => !ids.has(s.exam_schedule_id)), ...args.p_seats]
      return json(args.p_seats.length)
    }
    if (fn === 'publish_school_exam_seat_plan') {
      const cur = latest(args.p_academic_year, args.p_exam_name)
      if (cur?.status === 'published') return json({message: 'already published'}, 400)
      pubs.forEach(p => { if (p.exam_name === args.p_exam_name) p.status = 'superseded' })
      const seats = db.school_exam_seat_assignments.map(s => { const st = students.find(p => p.person_id === s.student_person_id)!; const e = db.school_exam_schedules.find(x => x.id === s.exam_schedule_id)!; return {...s, student_name: st.full_name, roll: st.details.roll_number, standard_name: e.standard_name, section_name: e.section_name, subject_name: e.subject_name} })
      const rev = (cur?.revision ?? 0) + 1
      pubs.push({id: 'pub' + rev, academic_year: args.p_academic_year, exam_name: args.p_exam_name, revision: rev, status: 'published', rooms: JSON.parse(JSON.stringify(db.school_exam_rooms.filter(r => seats.some(s => s.room_id === r.id)))), seats, seat_count: seats.length, published_at: new Date().toISOString(), revision_reason: null})
      return json(rev)
    }
    if (fn === 'open_school_exam_seat_revision') { const cur = latest(args.p_academic_year, args.p_exam_name); cur.status = 'revising'; cur.revision_reason = args.p_reason; return json(cur.revision) }
    return json({message: 'unknown rpc'}, 404)
  }
  let rows = [...(db[path] ?? [])]
  url.searchParams.forEach((v, k) => {
    if (['select', 'order', 'limit', 'offset'].includes(k)) return
    if (v.startsWith('eq.')) rows = rows.filter(r => k === 'school_id' ? true : String(r[k]) === v.slice(3) || (k === 'record_type' && r.record_type === v.slice(3)))
    if (v.startsWith('in.')) { const set = v.slice(4, -1).split(',').map(x => x.replace(/^"|"$/g, '')); rows = rows.filter(r => set.includes(String(r[k]))) }
  })
  const accept = (init?.headers as Record<string, string> | undefined)?.Accept ?? (init?.headers instanceof Headers ? init.headers.get('Accept') : '')
  if (accept === 'application/vnd.pgrst.object+json') return json(rows[0] ?? null)
  return json(rows)
}

const {default: SeatAllotment} = await import('../../src/features/exam-seating/SeatAllotment')
const records = [...students, ...teachers].map((p: any) => ({id: p.person_id, name: p.full_name, type: p.record_type, details: {...p.details, joining_standard: p.details.joining_standard ?? p.details.standard}})) as any
const toast = document.createElement('div'); toast.id = 'toast'; document.body.appendChild(toast)
createRoot(document.getElementById('root')!).render(<div style={{padding: 20, maxWidth: 1280, margin: '0 auto'}}><SeatAllotment schoolId={SCHOOL} academicYear="2026-2027" records={records} notify={m => { toast.textContent = m; console.log('NOTIFY', m) }}/></div>)
