import { allowFeature } from '../../subscription/entitlements'
import {useEffect, useMemo, useState} from 'react'
import {ClipboardList, FileSpreadsheet, LayoutTemplate, Printer, Users, X} from 'lucide-react'
import {buildWorkbook} from '../../../utils/xlsx'
import {PrintPortal} from '../../exam-seating/Prints'
import '../../exam-seating/exam-seating.css'
import {benchNumbersFor, loadSchoolHeading, roomFront} from '../examSync'
import {download} from '../exportPlan'
import {openingsOnFloor} from '../openings'
import {drawOrder, holesFor, ObjectSymbol, PLAN_CSS, planSeatKey, roomFill, RoomShell, type SeatMap} from '../scene/PlanSymbols'
import {activeCohorts, cohortColor, invigilatorOf, publicationOf, seatRecords, useSeating, type SessionCohort} from '../seating'
import {invigilatorSheets, roomReports, roomSheet, seatSheet, studentGroups, studentSheet, type ReportInfo, type RoomReport} from '../seatReports'
import {useDesign} from '../store'
import type {SchoolDesign} from '../types'

type Kind = 'students' | 'invigilator' | 'rooms'
const KINDS: {id: Kind; title: string; text: string; icon: typeof Users}[] = [
  {id: 'students', title: 'Student seating allotment', text: 'For the notice board: every student with room, bench and seat, one class after another.', icon: Users},
  {id: 'invigilator', title: 'Invigilator seating report', text: 'One sheet per room: each bench with the students on it, and the invigilator.', icon: ClipboardList},
  {id: 'rooms', title: 'Room-wise seating plan', text: 'The drawn floor plan of each room with bench IDs, students and free seats.', icon: LayoutTemplate},
]

const prettyDate = (d: string) => { const x = new Date(d + 'T00:00:00'); return isNaN(x.getTime()) ? d : x.toLocaleDateString(undefined, {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'}) }

export default function ReportsDialog({schoolId, schoolName, onClose}: {schoolId: string; schoolName: string; onClose: () => void}) {
  const design = useDesign(s => s.design)
  const st = useSeating()
  const [kind, setKind] = useState<Kind>('students'), [roomId, setRoomId] = useState(''), [cls, setCls] = useState('')
  const [heading, setHeading] = useState({name: schoolName, logo: ''})
  const [printing, setPrinting] = useState(false)
  useEffect(() => { let on = true; void loadSchoolHeading(schoolId).then(h => { if (on) setHeading({name: h.name || schoolName, logo: h.logo}) }).catch(() => {}); return () => { on = false } }, [schoolId, schoolName])
  const all = useMemo(() => st.data ? seatRecords(design, st.plan, st.data) : [], [design, st.plan, st.data])
  const classes = [...new Set(all.map(r => (r.standard + ' ' + r.section).trim()))].sort((a, b) => a.localeCompare(b, undefined, {numeric: true}))
  const records = all.filter(r => (!roomId || r.roomId === roomId) && (kind !== 'students' || !cls || (r.standard + ' ' + r.section).trim() === cls))
  const teachers = useMemo(() => new Map((st.data?.teachers ?? []).map(t => [t.person_id, t.full_name])), [st.data])
  const cohorts = useMemo(() => activeCohorts(st), [st])
  const allRooms = roomReports(design, all, r => teachers.get(invigilatorOf(st, r)) ?? '')
  const rooms = allRooms.filter(r => !roomId || r.room.id === roomId)
  const [date, start, end] = st.session.split('|'), pub = publicationOf(st)
  const info: ReportInfo = {school: heading.name, logo: heading.logo, exam: st.exam, year: st.data?.schedules.find(s => s.exam_name === st.exam)?.academic_year ?? '', date: prettyDate(date), time: start ? start + (end ? ' to ' + end : '') : 'Not set',
    status: st.dirty ? 'Draft, not saved' : pub?.status === 'published' ? 'Published, revision ' + pub.revision : 'Draft'}
  const unseated = cohorts.reduce((n, c) => n + c.students.length, 0) - st.plan.length

  useEffect(() => {
    if (!printing) return
    document.body.classList.add('xs-printing')
    let stopped = false
    const done = () => { document.body.classList.remove('xs-printing'); setPrinting(false) }
    window.addEventListener('afterprint', done, {once: true})
    // the logo has to be there before the print dialog takes its picture of the page
    const images = [...document.querySelectorAll<HTMLImageElement>('.xs-print-root img')].map(i => i.decode().catch(() => { i.style.display = 'none' }))
    void Promise.race([Promise.all(images), new Promise(r => setTimeout(r, 4000))]).then(() => setTimeout(() => { if (!stopped) window.print() }, 120))
    return () => { stopped = true; window.removeEventListener('afterprint', done); document.body.classList.remove('xs-printing') }
  }, [printing])

  const excel = () => {
    if (!allowFeature('school_design.seating_prints')) return
    const sheets = kind === 'students' ? [studentSheet(info, records)] : kind === 'invigilator' ? invigilatorSheets(info, rooms) : [roomSheet(info, rooms), seatSheet(info, rooms)]
    const slug = [st.exam, KINDS.find(k => k.id === kind)!.title, date].join(' ').toLowerCase().replace(/[^a-z0-9]+/g, '-')
    download(slug + '.xlsx', new Blob([buildWorkbook(sheets)], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))
  }

  return <div className="sd-modal-backdrop" onPointerDown={onClose}>
    <div className="sd-modal sd-reports" role="dialog" aria-modal="true" aria-label="Seating reports" onPointerDown={e => e.stopPropagation()}>
      <header><h3><FileSpreadsheet size={16}/> Seating reports</h3><button type="button" onClick={onClose} aria-label="Close"><X size={16}/></button></header>
      <p className="sd-hint">{st.exam}, {info.date}, {info.time}. {all.length} students in {allRooms.length} room{allRooms.length === 1 ? '' : 's'}. {info.status}.</p>
      {unseated > 0 && <p className="sd-banner is-warn">{unseated} student{unseated === 1 ? ' has' : 's have'} no seat and will be missing from these reports.</p>}
      <div className="sd-report-kinds" role="radiogroup" aria-label="Report">{KINDS.map(k => <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} className={kind === k.id ? 'is-active' : ''} onClick={() => setKind(k.id)}><k.icon size={18}/><span><b>{k.title}</b><small>{k.text}</small></span></button>)}</div>
      <div className="sd-grid2">
        <label className="sd-field"><span>Room</span><select value={roomId} onChange={e => setRoomId(e.target.value)}><option value="">All rooms</option>{allRooms.map(r => <option key={r.room.id} value={r.room.id}>{r.code}</option>)}</select></label>
        {kind === 'students' && <label className="sd-field"><span>Class</span><select value={cls} onChange={e => setCls(e.target.value)}><option value="">All classes</option>{classes.map(c => <option key={c}>{c}</option>)}</select></label>}
      </div>
      <div className="sd-actions sd-report-actions">
        <button type="button" className="is-primary" disabled={!records.length || printing} onClick={() => { if (allowFeature('school_design.seating_prints')) setPrinting(true) }}><Printer size={13}/> Print or save as PDF</button>
        <button type="button" disabled={!records.length} onClick={excel}><FileSpreadsheet size={13}/> Download Excel</button>
        <span className="sd-hint">To get a PDF, choose “Save as PDF” in the print window.</span>
      </div>
    </div>
    {printing && <PrintPortal><style>{PLAN_CSS}</style>{kind === 'students' ? <StudentPages info={info} records={records}/> : kind === 'invigilator' ? rooms.map(r => <InvigilatorPage key={r.room.id} info={info} r={r}/>) : rooms.map(r => <RoomPage key={r.room.id} info={info} r={r} design={design} cohorts={cohorts}/>)}</PrintPortal>}
  </div>
}

function Head({info, title, facts}: {info: ReportInfo; title: string; facts: [string, string | number][]}) {
  return <header className="sr-head">{info.logo && <img src={info.logo} alt=""/>}<div><b>{info.school}</b><h1>{title}</h1></div>
    <dl>{([['Exam', info.exam + (info.year ? ' (' + info.year + ')' : '')], ['Date', info.date], ['Session', info.time], ...facts, ['Status', info.status]] as [string, string | number][]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></header>
}

function StudentPages({info, records}: {info: ReportInfo; records: ReturnType<typeof seatRecords>}) {
  return <>{studentGroups(records).map(g => <section key={g.title} className="xs-print-page is-portrait">
    <Head info={info} title="Student seating allotment" facts={[['Class', g.title], ['Students', g.rows.length]]}/>
    <table className="sr-table"><thead><tr><th>No.</th><th>Student name</th><th>Admission no.</th><th>Standard and section</th><th>Subject</th><th>Room</th><th>Bench</th><th>Seat</th></tr></thead>
      <tbody>{g.rows.map((s, i) => <tr key={s.studentId}><td>{i + 1}</td><td><b>{s.name}</b></td><td>{s.admission}</td><td>{s.standard} {s.section}</td><td>{s.subject}</td><td>{s.room}</td><td>{s.bench}</td><td>{s.seat}</td></tr>)}</tbody></table>
  </section>)}</>
}

function InvigilatorPage({info, r}: {info: ReportInfo; r: RoomReport}) {
  return <section className={'xs-print-page ' + (r.perBench > 3 ? 'is-landscape' : 'is-portrait')}>
    <Head info={info} title="Invigilator seating report" facts={[['Room', r.code + ' (' + r.room.name + ')'], ['Building', r.building + ', ' + r.floor], ['Seats', r.capacity], ['Students', r.occupied], ['Invigilator', r.invigilator || '____________________']]}/>
    <table className="sr-table"><thead><tr><th>Bench</th>{Array.from({length: r.perBench}, (_, i) => <th key={i}>Student {i + 1}</th>)}</tr></thead>
      <tbody>{r.lines.map(l => <tr key={l.benchId}><td><b>{l.bench}</b></td>{Array.from({length: r.perBench}, (_, i) => { const s = l.students[i]; return <td key={i}>{i >= l.capacity ? '' : s ? <><b>{s.name}</b><br/><small>{s.admission} · {s.standard} {s.section}</small></> : <span className="sr-muted">{l.notes[i] || 'Empty'}</span>}</td> })}</tr>)}</tbody></table>
    <footer className="sr-sign"><span>Present: ______</span><span>Absent: ______</span><span>Invigilator’s signature: ______________________</span></footer>
  </section>
}

function RoomPage({info, r, design, cohorts}: {info: ReportInfo; r: RoomReport; design: SchoolDesign; cohorts: SessionCohort[]}) {
  const {room} = r, wide = room.width >= room.depth * 0.95
  const views: SeatMap = new Map()
  r.lines.forEach(l => l.students.forEach((s, i) => views.set(planSeatKey(l.benchId, i + 1), s ? {status: 'taken', name: s.name, sub: s.admission, color: cohortColor(cohorts, s.scheduleId)} : {status: l.notes[i] === 'Reserved' ? 'reserved' : l.notes[i] ? 'off' : 'free'})))
  const openings = openingsOnFloor(design, room.floorId), numbers = benchNumbersFor(design, room.id)
  const near = (o: {x: number; z: number}) => Math.abs(o.x - room.x) < room.width / 2 + 0.3 && Math.abs(o.z - room.z) < room.depth / 2 + 0.3
  const objects = design.objects.filter(o => !o.hidden && (o.roomId === room.id || (o.floorId === room.floorId && openings.includes(o) && near(o)))).sort((a, b) => drawOrder(a) - drawOrder(b)).filter(o => drawOrder(o) < 4)
  const pad = 1.1, W = room.width + pad * 2, H = room.depth + pad * 2
  const papers = cohorts.filter(c => r.lines.some(l => l.students.some(s => s?.scheduleId === c.schedule.id)))
  const list = r.lines.flatMap(l => l.students.flatMap((s, i) => s ? [{bench: l.bench, seat: i + 1, s}] : []))
  return <><section className={'xs-print-page sr-room ' + (wide ? 'is-landscape' : 'is-portrait')}>
    <Head info={info} title={'Seating plan, room ' + r.code} facts={[['Building', r.building + ', ' + r.floor], ['Room size', room.width.toFixed(1) + ' × ' + room.depth.toFixed(1) + ' m'], ['Seats', r.capacity], ['Occupied', r.occupied], ['Available', Math.max(0, r.capacity - r.occupied)], ['Invigilator', r.invigilator || 'Not assigned']]}/>
    <svg className="bp" viewBox={[room.x - W / 2, room.z - H / 2, W, H].map(v => v.toFixed(3)).join(' ')} preserveAspectRatio="xMidYMid meet">
      <rect x={room.x - room.width / 2} y={room.z - room.depth / 2} width={room.width} height={room.depth} fill={roomFill(room)} opacity={0.35}/>
      <RoomShell d={design} room={room} openings={openings}/>
      {objects.map(o => <ObjectSymbol key={o.id} o={o} benchNo={o.benchLabel || (numbers.has(o.id) ? String(numbers.get(o.id)) : undefined)} detail={2} holes={holesFor(o, openings)} views={views}/>)}
      <text x={room.x} y={room.z - room.depth / 2 - 0.35} textAnchor="middle" fontSize={0.26} fontWeight={700} className="bp-muted">{room.width.toFixed(2)} m{roomFront(design, room) === 'north' ? ' · board side' : ''}</text>
      <text transform={`translate(${room.x - room.width / 2 - 0.35} ${room.z}) rotate(-90)`} textAnchor="middle" fontSize={0.26} fontWeight={700} className="bp-muted">{room.depth.toFixed(2)} m</text>
    </svg>
    <footer className="sr-legend">{papers.map(c => <span key={c.schedule.id}><i style={{background: cohortColor(cohorts, c.schedule.id), borderRadius: '50%'}}/>{c.schedule.standard_name} {c.schedule.section_name}, {c.schedule.subject_name}</span>)}
      <span><i style={{background: '#BFD7FE'}}/>Occupied</span><span><i style={{background: '#BBF0CB'}}/>Available</span><span><i style={{background: '#FCD34D'}}/>Reserved</span><span><i style={{background: '#D5DADF'}}/>Not in use</span></footer>
  </section>
  <section className="xs-print-page is-portrait">
    <Head info={info} title={'Students by bench, room ' + r.code} facts={[['Occupied', r.occupied], ['Available', Math.max(0, r.capacity - r.occupied)], ['Invigilator', r.invigilator || 'Not assigned']]}/>
    <ul className="sr-list">{list.map(x => <li key={x.s.studentId}><b>{x.bench}</b><i>{x.seat}</i><span>{x.s.name}</span><small>{x.s.admission}, {x.s.standard} {x.s.section}</small></li>)}</ul>
  </section></>
}
