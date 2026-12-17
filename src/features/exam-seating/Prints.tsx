// Printable invigilator charts and student seat slips, generated from the seat records and the saved room layouts.
// Rendered into a portal on <body> only while printing; each page picks its own orientation (CSS named pages).

import {createPortal} from 'react-dom'
import RoomChart, {seatKey, type Occupant} from './RoomChart'
import {locationLines, seatPosition, type SeatingRoom} from './model'
import {planChartPages} from './printLayout'

export interface PrintSeat {
  studentId: string; name: string; roll: string; standard: string; section: string; subject: string
  roomId: string; benchNumber: number; seat: number; seatRef: string; date: string; start: string; end: string
}
export interface PrintContext { schoolName: string; examName: string; academicYear: string; status: string; duties: Map<string, string> }

const fmtTime = (t: string) => (t || '').slice(0, 5)
const fmtDate = (d: string) => { const x = new Date(d + 'T00:00:00'); return isNaN(x.getTime()) ? d : x.toLocaleDateString(undefined, {weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'}) }
export const slotOf = (s: {date: string; start: string; end: string}) => s.date + '|' + fmtTime(s.start) + '|' + fmtTime(s.end)
const toneKey = (s: PrintSeat) => s.standard + '|' + s.subject

export function PrintPortal({children}: {children: React.ReactNode}) {
  return createPortal(<div className="xs-print-root">{children}</div>, document.body)
}

/** One chart per room per time slot; big rooms continue on further pages. A signature list follows each room. */
export function InvigilatorCharts({rooms, seats, ctx}: {rooms: SeatingRoom[]; seats: PrintSeat[]; ctx: PrintContext}) {
  const groups = new Map<string, PrintSeat[]>()
  seats.forEach(s => { const k = slotOf(s) + '|' + s.roomId; groups.set(k, [...(groups.get(k) ?? []), s]) })
  const keys = [...groups.keys()].sort()
  return <>{keys.map(k => {
    const list = groups.get(k)!
    const room = rooms.find(r => r.id === list[0].roomId)
    if (!room) return null
    const plan = planChartPages(room)
    const tones = [...new Set(list.map(toneKey))].sort()
    const occupants = new Map<string, Occupant>(list.map(s => [seatKey(s.benchNumber, s.seat), {name: s.name, roll: s.roll, tone: tones.indexOf(toneKey(s))}]))
    const seatsTotal = room.benches.reduce((n, b) => n + b.seats.filter(x => x.available && b.available).length, 0)
    const loc = locationLines(room)
    const first = list[0]
    const invigilator = ctx.duties.get(slotOf(first) + '|' + room.id)
    const header = (part?: string) => <header className="xs-print-head">
      <div><b>{ctx.schoolName}</b><span>{ctx.examName} · {ctx.academicYear}</span></div>
      <h1>Invigilator seating chart · {room.name}{part ? <small> · {part}</small> : null}</h1>
      <div className="xs-print-facts">
        <span><i>Building</i>{loc.building}</span><span><i>Floor</i>{loc.floor}</span><span><i>Room</i>{loc.room}</span>
        <span><i>Date</i>{fmtDate(first.date)}</span><span><i>Time</i>{fmtTime(first.start)}–{fmtTime(first.end)}</span>
        <span><i>Benches</i>{room.benches.length}</span><span><i>Seats</i>{seatsTotal}</span><span><i>Allocated</i>{list.length}</span><span><i>Empty</i>{Math.max(0, seatsTotal - list.length)}</span>
        {invigilator && <span><i>Invigilator</i>{invigilator}</span>}<span className="xs-status"><i>Status</i>{ctx.status}</span>
      </div>
    </header>
    return <section key={k} className="xs-room-print">
      {plan.tiles.map(tile => <div key={tile.part} className={'xs-print-page is-' + plan.orientation}>
        {header(tile.parts > 1 ? 'part ' + tile.part + ' of ' + tile.parts + ' (' + tile.label + ')' : plan.cropped ? 'seating area' : undefined)}
        <div className="xs-chart-frame" style={{width: Math.min(plan.orientation === 'landscape' ? 277 : 190, (tile.u1 - tile.u0) * plan.mmPerMetre) + 'mm'}}>
          <RoomChart room={room} occupants={occupants} tile={plan.tiles.length > 1 || plan.cropped ? tile : undefined} mode="print"/>
        </div>
        <footer className="xs-legend">{tones.map((t, i) => <span key={t}><em className={'xs-tone-' + (i % 8)}/>{t.replace('|', ' · ')}</span>)}<span>Scale 1:{Math.round(1000 / plan.mmPerMetre)} · front of the room at the top</span></footer>
      </div>)}
      <div className="xs-print-page is-portrait">
        {header('signature list')}
        <table className="xs-print-table"><thead><tr><th>Bench</th><th>Seat</th><th>Student</th><th>Roll / ID</th><th>Std · Sec</th><th>Subject</th><th>Seat code</th><th>Signature</th></tr></thead>
          <tbody>{room.benches.flatMap(b => b.seats.map(s => {
            const st = list.find(x => x.benchNumber === b.benchNumber && x.seat === s.seat)
            const off = !b.available || !s.available
            return <tr key={b.benchNumber + '-' + s.seat} className={st ? '' : 'is-empty'}><td>{b.label}</td><td>{s.label}</td><td>{st ? st.name : off ? 'NOT IN USE' : 'EMPTY'}</td><td>{st?.roll ?? ''}</td><td>{st ? st.standard + (st.section ? ' · ' + st.section : '') : ''}</td><td>{st?.subject ?? ''}</td><td>{st?.seatRef ?? ''}</td><td/></tr>
          }))}</tbody></table>
      </div>
    </section>
  })}</>
}

/** Individual seat slips (four per A4 page) with a mini map of the room. */
export function StudentSlips({rooms, seats, ctx}: {rooms: SeatingRoom[]; seats: PrintSeat[]; ctx: PrintContext}) {
  const sorted = [...seats].sort((a, b) => a.standard.localeCompare(b.standard, undefined, {numeric: true}) || a.section.localeCompare(b.section) || a.name.localeCompare(b.name) || slotOf(a).localeCompare(slotOf(b)))
  const pages: PrintSeat[][] = []
  for (let i = 0; i < sorted.length; i += 4) pages.push(sorted.slice(i, i + 4))
  return <>{pages.map((page, pi) => <div key={pi} className="xs-print-page is-portrait xs-slip-page">{page.map(s => {
    const room = rooms.find(r => r.id === s.roomId)
    const bench = room?.benches.find(b => b.benchNumber === s.benchNumber)
    const seat = bench?.seats.find(x => x.seat === s.seat)
    const loc = room ? locationLines(room) : null
    return <article key={s.studentId + slotOf(s)} className="xs-slip">
      <header><b>{ctx.schoolName}</b><span>{ctx.examName} · {ctx.academicYear}</span><h2>Examination seat slip</h2></header>
      <dl>
        <div className="is-wide"><dt>Student</dt><dd>{s.name}</dd></div>
        <div><dt>Roll / ID</dt><dd>{s.roll}</dd></div><div><dt>Standard · Section</dt><dd>{s.standard}{s.section ? ' · ' + s.section : ''}</dd></div>
        <div><dt>Subject</dt><dd>{s.subject}</dd></div><div><dt>Date · Time</dt><dd>{fmtDate(s.date)} · {fmtTime(s.start)}–{fmtTime(s.end)}</dd></div>
        <div><dt>Building</dt><dd>{loc?.building ?? '—'}</dd></div><div><dt>Floor</dt><dd>{loc?.floor ?? '—'}</dd></div>
        <div><dt>Classroom</dt><dd>{loc?.room ?? s.roomId}</dd></div><div><dt>Bench</dt><dd>{bench?.label ?? s.benchNumber}</dd></div>
        <div><dt>Seat</dt><dd>{bench && seat ? seatPosition(bench, seat) : 'Seat ' + s.seat}</dd></div>
      </dl>
      <div className="xs-slip-code"><span>Seat code</span><b>{s.seatRef}</b></div>
      {room && <div className="xs-slip-map"><RoomChart room={room} occupants={new Map()} mode="mini" highlight={seatKey(s.benchNumber, s.seat)}/><span>Your seat is highlighted · front of the room at the top</span></div>}
      <footer>Status: {ctx.status}</footer>
    </article>
  })}</div>)}</>
}
