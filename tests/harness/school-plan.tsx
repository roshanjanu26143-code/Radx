// Dev-only harness: mounts the 3D Exam Seating page (School Design, seatingPage) against an in-memory fake of
// the Supabase tables it uses. The campus has empty classrooms, so benches and seats are set up on the page.
// Open with `npx vite` and /tests/harness/school-plan.html (window.__db exposes the fake database).
import '../../src/theme.css'
import '../../src/styles.css'
import {createRoot} from 'react-dom/client'
import {makeBuilding, makeRoom, newDesign} from '../../src/features/school-design/defaults'

const SCHOOL = 'SCH-TEST'
const d = newDesign('Harness campus')
const a = makeBuilding(d, 0, 0, 40, 14, 2); a.name = 'Main Block'; d.buildings.push(a)
d.rooms.push(makeRoom(d, a, a.floors[0].id, '101', 'classroom', -12, 0, 10, 9))
d.rooms.push(makeRoom(d, a, a.floors[0].id, '102', 'classroom', 0, 0, 10, 9))
d.rooms.push(makeRoom(d, a, a.floors[0].id, '103', 'classroom', 12, 0, 10, 9))
d.rooms.push(makeRoom(d, a, a.floors[1].id, '201', 'classroom', -12, 0, 10, 9))
d.rooms.forEach(r => { r.examAvailable = true })

const names = ['Aarav', 'Diya', 'Ishaan', 'Kavya', 'Rohan', 'Meera', 'Arjun', 'Saanvi', 'Vihaan', 'Ananya', 'Karthik', 'Nila', 'Pranav', 'Riya', 'Surya', 'Tara']
const std = (s: string, n: number, sec = 'A') => Array.from({length: n}, (_, i) => ({person_id: s.replace(/\D/g, '') + sec + String(i + 1).padStart(2, '0'), full_name: names[i % 16] + ' ' + s.replace('Std ', 'S') + sec + (i + 1), record_type: 'Student', details: {joining_standard: s, section: sec, roll_number: String(i + 1)}}))
const students = [...std('Std 8', 30), ...std('Std 9', 28), ...std('Std 10', 32)]
const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10)
const sched = (id: string, standard: string, subject: string) => ({id, academic_year: '2026-2027', exam_name: 'Term 1', standard_name: standard, section_name: 'A', subject_name: subject, exam_date: day, start_time: '09:30:00', end_time: '12:30:00'})
let nextId = 1
const db: Record<string, any[]> = {
  school_design_projects: [{school_id: SCHOOL, name: d.name, design: d, revision: 1, updated_at: d.updatedAt}],
  school_design_versions: [],
  school_exam_schedules: [sched('10000000-0000-0000-0000-000000000008', 'Std 8', 'Mathematics'), sched('10000000-0000-0000-0000-000000000009', 'Std 9', 'Science'), sched('10000000-0000-0000-0000-000000000010', 'Std 10', 'English')],
  school_exam_rooms: [], school_people: students, school_exam_seat_assignments: [],
}
;(window as any).__db = db; (window as any).__rpc = [] as any[]

const json = (body: unknown, status = 200) => new Response(body === undefined ? null : JSON.stringify(body), {status, headers: {'content-type': 'application/json'}})
const realFetch = window.fetch.bind(window)
const header = (init: RequestInit | undefined, name: string) => { const h = init?.headers; if (!h) return ''; if (h instanceof Headers) return h.get(name) ?? ''; const rec = h as Record<string, string>; return rec[name] ?? rec[name.toLowerCase()] ?? '' }
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  if (!url.pathname.startsWith('/rest/v1/')) return realFetch(input, init)
  const path = url.pathname.slice('/rest/v1/'.length)
  const method = (init?.method ?? 'GET').toUpperCase()
  if (path.startsWith('rpc/')) {
    const fn = path.slice(4), args = JSON.parse(String(init?.body || '{}'));(window as any).__rpc.push({fn, args})
    if (fn === 'save_school_exam_seat_plan') {
      const ids = new Set(args.p_seats.map((s: any) => s.exam_schedule_id))
      db.school_exam_seat_assignments = [...db.school_exam_seat_assignments.filter(s => !ids.has(s.exam_schedule_id)), ...args.p_seats]
      return json(args.p_seats.length)
    }
    return json({message: 'unknown rpc'}, 404)
  }
  db[path] ??= []
  const match = (r: any) => { let ok = true; url.searchParams.forEach((v, k) => {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) return
    if (v.startsWith('eq.')) ok &&= (k === 'school_id' && r[k] === undefined) || String(r[k]) === v.slice(3)
    if (v.startsWith('in.')) { const set = v.slice(4, -1).split(',').map(x => x.replace(/^"|"$/g, '')); ok &&= set.includes(String(r[k])) }
  }); return ok }
  const single = header(init, 'Accept') === 'application/vnd.pgrst.object+json'
  if (method === 'GET') { const rows = db[path].filter(match); return single ? json(rows[0] ?? null) : json(rows) }
  if (method === 'POST') {
    const body = JSON.parse(String(init?.body || '{}')); const list = Array.isArray(body) ? body : [body]
    const out = list.map(row => {
      if (path === 'school_design_projects') { const i = db[path].findIndex(r => r.school_id === row.school_id); if (i >= 0) { db[path][i] = {...db[path][i], ...row}; return db[path][i] } }
      const rec = {id: row.id ?? '00000000-0000-0000-0000-' + String(nextId++).padStart(12, '0'), ...row}; db[path].push(rec); return rec
    })
    return single ? json(out[0]) : json(out, 201)
  }
  if (method === 'PATCH') { const body = JSON.parse(String(init?.body || '{}')); db[path].forEach((r, i) => { if (match(r)) db[path][i] = {...r, ...body} }); return json([], 200) }
  if (method === 'DELETE') { db[path] = db[path].filter(r => !match(r)); return json([], 200) }
  return json({message: 'bad method'}, 405)
}

const {default: SchoolDesign} = await import('../../src/features/school-design/SchoolDesign')
;(window as any).__seating = await import('../../src/features/school-design/seating')
localStorage.setItem('sd-debug', '1')
createRoot(document.getElementById('root')!).render(<div style={{padding: 12, height: '100vh', boxSizing: 'border-box'}}><SchoolDesign seatingPage={!location.search.includes("editor")} schoolId={SCHOOL} schoolName="Harness Public School" onOpenEditor={() => console.log('open editor')}/></div>)
