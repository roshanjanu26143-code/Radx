// Dev-only harness: mounts the 3D Exam Seating page (School Design, seatingPage) against an in-memory fake of
// the Supabase tables it uses. The campus has empty classrooms, so benches and seats are set up on the page.
// Open with `npx vite` and /tests/harness/school-plan.html (window.__db exposes the fake database).
import '../../src/theme.css'
import '../../src/styles.css'
import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {furnishClassroom, makeBuilding, makeObject, makeRoom, newDesign} from '../../src/features/school-design/defaults'
import {makeOpeningsEditable} from '../../src/features/school-design/openings'

const SCHOOL = 'SCH-TEST'
const d = newDesign('Harness campus')
const a = makeBuilding(d, 0, 0, 40, 14, 2); a.name = 'Main Block'; d.buildings.push(a)
d.rooms.push(makeRoom(d, a, a.floors[0].id, '101', 'classroom', -12, 0, 10, 9))
d.rooms.push(makeRoom(d, a, a.floors[0].id, '102', 'classroom', 0, 0, 10, 9))
d.rooms.push(makeRoom(d, a, a.floors[0].id, '103', 'classroom', 12, 0, 10, 9))
d.rooms.push(makeRoom(d, a, a.floors[1].id, '201', 'classroom', -12, 0, 10, 9))
d.rooms.forEach(r => { r.examAvailable = true })
// ?cctv: a school with Campus Safety, furnished rooms, a staircase and two cameras
const cctv = location.search.includes('cctv')
if (cctv) {
  a.entranceOffset = 0.35
  d.rooms.slice(0, 2).forEach(r => { r.windowSide = 'south'; d.objects.push(...furnishClassroom(r)); makeOpeningsEditable(d, r) })
  d.objects.push(makeObject('stairs', 18.6, -3, {buildingId: a.id, floorId: a.floors[0].id, height: a.floors[0].height, width: 1.6}), makeObject('tree', -8, 18), makeObject('tree', 9, 16), makeObject('car', 14, 14, {rotation: 90}))
}
// ?perf: a design the size of a real school (3 blocks, 19 furnished rooms, about 670 objects) inside the app frame, for timing key presses
const perf = location.search.includes('perf')
if (perf) {
  d.buildings = []; d.rooms = []; d.objects = []
  ;[8, 8, 3].forEach((count, n) => {
    const b = makeBuilding(d, 0, n * 26, 44, 20, 1); b.plainWalls = true; d.buildings.push(b)
    for (let i = 0; i < count; i++) {
      const r = makeRoom(d, b, b.floors[0].id, String((n + 1) * 100 + i + 1), 'classroom', -16.2 + (i % 4) * 10.8, b.z + (i < 4 ? -4.9 : 4.9), 10.8, 9.6)
      r.examAvailable = true; d.rooms.push(r); d.objects.push(...furnishClassroom(r)); makeOpeningsEditable(d, r)
    }
  })
}
// ?keep: an old copy in the account, so the newer one on this device is opened after a reload
if (location.search.includes('keep')) d.updatedAt = '2020-01-01T00:00:00.000Z'
const cam = (id: string, code: string, name: string, location: object) => ({id, code, name, is_simulated: false, is_enabled: true, status: 'offline', status_code: 'not_connected', connection_id: null, connection_kind: null, channel: null, ai_enabled: false, ai_status: 'off', recording: 'none', can_view: true, open_incidents: 0, top_priority: null, location})
const here = (floor: number, room: number | null, x: number, z: number, rotation: number, fov = 90) => ({state: 'ok', building_id: a.id, floor_id: a.floors[floor].id, room_id: room === null ? null : d.rooms[room].id, level: floor, place: room === null ? 'corridor' : 'room', place_label: '', building_name: a.name, floor_name: ['Ground Floor', 'First Floor'][floor], place_name: room === null ? 'Corridor' : d.rooms[room].name, x, z, rotation, fov, range_m: 10, mount_height: 2.6})
const cameras: any[] = [cam('c1', 'CAM-001', 'Room 101', here(0, 0, -16.8, -4.3, 130)), cam('c2', 'CAM-002', 'Long corridor', here(0, null, -19.5, 5.7, 90, 120))]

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
  school_exam_rooms: [], school_exam_seat_assignments: [], school_exam_room_duties: [], school_exam_seat_publications: [],
  school_people: [...students, ...['Priya Raman', 'John Mathew', 'Fatima Khan', 'Vikram Rao'].map((full_name, i) => ({person_id: 'T' + (i + 1), full_name, record_type: 'Teacher', details: {}}))],
  school_tenants: [{id: SCHOOL, school_id: SCHOOL, school_name: 'Harness Public School', school_logo_url: null, school_logo_path: null}],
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
      const duty = (x: any) => [x.room_id, x.exam_date, x.start_time].join('|'), kept = new Set((args.p_duties ?? []).map(duty))
      db.school_exam_room_duties = [...db.school_exam_room_duties.filter(x => !kept.has(duty(x))), ...(args.p_duties ?? [])]
      return json(args.p_seats.length)
    }
    const pubs = db.school_exam_seat_publications.filter(p => p.exam_name === args.p_exam_name)
    if (fn === 'publish_school_exam_seat_plan') {
      if (!db.school_exam_seat_assignments.length) return json({message: 'Save the seating plan before publishing'}, 400)
      pubs.forEach(p => { p.status = 'superseded' })
      const revision = Math.max(0, ...pubs.map(p => p.revision)) + 1
      db.school_exam_seat_publications.push({id: 'pub' + revision, school_id: SCHOOL, academic_year: args.p_academic_year, exam_name: args.p_exam_name, revision, status: 'published', published_at: new Date().toISOString()})
      return json(revision)
    }
    if (fn === 'safety_cameras') return json({cameras, connections: [], gateways: []})
    if (fn === 'safety_save_camera') { const c = cam('c' + (cameras.length + 1), args.p_camera.code, args.p_camera.name, {state: 'missing'}); cameras.push(c); return json({id: c.id}) }
    if (fn === 'safety_place_camera') { const c = cameras.find(x => x.id === args.p_camera_id); c.location = args.p_location ? {...args.p_location, state: 'ok', level: Math.max(0, a.floors.findIndex(f => f.id === args.p_location.floor_id)), building_name: a.name, floor_name: 'Ground Floor', place_name: d.rooms.find(r => r.id === args.p_location.room_id)?.name ?? 'Corridor'} : {state: 'missing'}; return json(c.location) }
    if (fn === 'open_school_exam_seat_revision') { pubs.forEach(p => { if (p.status === 'published') p.status = 'revising' }); return json(null) }
    return json({message: 'unknown rpc'}, 404)
  }
  db[path] ??= []
  const match = (r: any) => { let ok = true; url.searchParams.forEach((v, k) => {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) return
    if (v.startsWith('eq.')) ok &&= (k === 'school_id' && r[k] === undefined) || String(r[k]) === v.slice(3)
    if (v.startsWith('in.')) { const set = v.slice(4, -1).split(',').map(x => x.replace(/^"|"$/g, '')); ok &&= set.includes(String(r[k])) }
  }); return ok }
  const single = header(init, 'Accept') === 'application/vnd.pgrst.object+json'
  if (method === 'GET') { let rows = db[path].filter(match); const from = Number(url.searchParams.get('offset') ?? 0), size = Number(url.searchParams.get('limit') ?? 1000); rows = rows.slice(from, from + Math.min(size, 1000)); return single ? json(rows[0] ?? null) : json(rows) }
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
if (cctv) { const {useSafety} = await import('../../src/features/campus-safety/store'); useSafety.setState({schoolId: SCHOOL, loaded: true, access: {available: true, entitled: true, active: true, role: 'Admin', permissions: ['edit_locations', 'register_cameras', 'view_overview', 'view_feeds']} as any}) }
if (location.search.includes('dark')) document.documentElement.dataset.theme = 'dark'
const standards = ['Std 8', 'Std 9', 'Std 10'].map(name => ({name, sections: ['A']}))
const {default: AppShell} = await import('../../src/features/navigation/AppShell')
const {CalendarDays, School} = await import('lucide-react')
const groups = [{label: 'Academic', icon: CalendarDays, children: ['Exam Schedule', 'Marks Entry']}, {label: 'School Plan', icon: School, children: ['School Design', 'Exam Seating']}]
const people = students.map(s => ({id: s.person_id, type: s.record_type, name: s.full_name, details: s.details}))
function Framed({children}: {children: React.ReactNode}) {
  return <AppShell groups={groups} activeGroup="School Plan" activePage="School Design" onNavigate={() => {}} people={people} onOpenPerson={() => {}} schoolName="Harness Public School" schoolId={SCHOOL} academicYear="2026-2027" userRole="Admin" theme="light" onToggleTheme={() => {}} onSignOut={() => {}}>{children}</AppShell>
}
function Page() {
  const [seating, setSeating] = useState(!location.search.includes('editor'))
  if (perf) return <Framed><SchoolDesign seatingPage={seating} onSeatingPage={setSeating} standards={standards} schoolId={SCHOOL} schoolName="Harness Public School"/></Framed>
  return <div style={{padding: 12, height: '100vh', boxSizing: 'border-box'}}><SchoolDesign seatingPage={seating} onSeatingPage={setSeating} standards={standards} schoolId={SCHOOL} schoolName="Harness Public School"/></div>
}
createRoot(document.getElementById('root')!).render(<Page/>)
