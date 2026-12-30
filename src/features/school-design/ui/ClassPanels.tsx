import {useCallback, useMemo} from 'react'
import {AlertTriangle, ArrowDownAZ, CheckCircle2, DoorOpen, School, Search, UserRound, Users, Wand2, X} from 'lucide-react'
import {allotRoom, arrangeClass, autoAllot, classCapacity, classPlan, placeInClass, releaseRoom, roomChoices, sectionList} from '../classAllotment'
import {useClass} from '../classStore'
import {benchNumbersFor, type StudentInfo} from '../examSync'
import {floorName, levelOf, roomCode} from '../geometry'
import type {SeatOverlay} from '../scene/Blueprint'
import {planSeatKey, type SeatMap} from '../scene/PlanSymbols'
import {matchesStudent, seatSpots} from '../seating'
import {useDesign} from '../store'
import {showRoom} from './commands'
import type {StandardOption} from './Inspector'

interface Props { standards: StandardOption[]; students: StudentInfo[] }

function useSections({standards, students}: Props) {
  const design = useDesign(s => s.design)
  const sections = useMemo(() => sectionList(design, standards, students), [design, standards, students])
  const {standard, section} = useClass()
  return {design, sections, current: sections.find(s => s.standard === standard && s.section === section)}
}

/** Seats of every allotted classroom; the open section is the one that can be changed. */
export function useClassOverlay({standards, students}: Props, active: boolean): SeatOverlay | undefined {
  const design = useDesign(s => active ? s.design : null)
  const sections = useMemo(() => design ? sectionList(design, standards, students) : [], [design, standards, students])
  const {standard, section, picked, search} = useClass()
  const current = sections.find(s => s.standard === standard && s.section === section)
  const onSeat = useCallback((benchId: string, seat: number, roomId: string) => {
    const st = useDesign.getState(), c = useClass.getState()
    const info = sectionList(st.design, standards, students).find(s => s.room?.id === roomId)
    if (!info) { st.notify('This room has no section yet. Choose a section on the left, then allot the room.'); return }
    const plan = classPlan(st.design, info.room, info.students), there = plan.find(p => p.benchId === benchId && p.seat === seat)
    const mine = !!c.picked && info.students.some(s => s.person_id === c.picked)
    if (mine && there?.studentId !== c.picked) { st.change(d => placeInClass(d, plan, c.picked!, benchId, seat)); c.set({picked: null}); return }
    c.set({standard: info.standard, section: info.section, picked: there && there.studentId !== c.picked ? there.studentId : null})
  }, [standards, students])
  const onRoom = useCallback((roomId: string) => { const r = useDesign.getState().design.rooms.find(x => x.id === roomId); if (r?.standard) useClass.getState().set({standard: r.standard, section: r.section, picked: null}) }, [])
  return useMemo(() => {
    if (!design) return undefined
    const views: SeatMap = new Map(), roomIds = new Set<string>()
    for (const info of sections) {
      if (!info.room) continue
      roomIds.add(info.room.id)
      const plan = new Map(classPlan(design, info.room, info.students).map(p => [planSeatKey(p.benchId, p.seat), p.studentId])), byId = new Map(info.students.map(s => [s.person_id, s]))
      for (const s of seatSpots(design, [info.room])) {
        const k = planSeatKey(s.benchId, s.seat), who = byId.get(plan.get(k) ?? '')
        views.set(k, who ? {status: 'taken', name: who.full_name, sub: who.roll, title: who.full_name + ', admission ' + (who.admission ?? who.person_id), picked: who.person_id === picked, match: matchesStudent(who, search)}
          : {status: s.available ? 'free' : 'off', title: s.available ? 'Free seat' : 'Not in use'})
      }
    }
    return {views, roomIds, onSeat, onRoom, roomNote: r => { const info = sections.find(s => s.room?.id === r.id); return info ? info.standard + ' ' + info.section + ' · ' + info.students.length + ' / ' + info.capacity : r.type === 'classroom' ? 'Not allotted · ' + classCapacity(design, r) + ' seats' : '' }}
  }, [design, sections, current, picked, search, onSeat, onRoom])
}

export function ClassSidebar(props: Props) {
  const {design, sections, current} = useSections(props)
  const {standard, section, search, set} = useClass()
  const {change, notify} = useDesign.getState()
  const choices = useMemo(() => current ? roomChoices(design, current.students.length) : [], [design, current])
  const waiting = sections.filter(s => !s.room && s.students.length), over = sections.filter(s => s.over)
  const open = (st: string, sec: string) => { set({standard: st, section: sec, picked: null}); const r = design.rooms.find(x => x.standard === st && x.section === sec); if (r) showRoom(r) }
  const allot = (roomId: string) => {
    if (!current) return
    const c = choices.find(x => x.room.id === roomId)!, code = roomCode(design, c.room)
    const run = () => { change(d => allotRoom(d, roomId, current.standard, current.section, current.students)); showRoom(c.room); notify(current.standard + ' ' + current.section + ' now uses ' + code + '.' + (c.fits ? '' : ' ' + (current.students.length - c.capacity) + ' student(s) have no seat there.')) }
    const why = [c.takenBy && c.takenBy !== (current.standard + ' ' + current.section).trim() ? code + ' is used by ' + c.takenBy + ', which will have no room.' : '', !c.fits ? 'It has ' + c.capacity + ' seats for ' + current.students.length + ' students.' : ''].filter(Boolean)
    if (why.length) useDesign.getState().askConfirm(why.join(' '), run, {title: 'Use ' + code + ' anyway?', confirmLabel: 'Allot room'}); else run()
  }
  return <aside className="sd-library sd-seat-side" aria-label="Classroom allotment">
    <div className="sd-panel-head"><h3><School size={15}/> Classroom allotment</h3></div>
    <div className="sd-seat-scroll">
      <div className="sd-sim-controls">
        <div className="sd-grid2">
          <label className="sd-field"><span>Standard</span><select value={standard} onChange={e => { const st = e.target.value; open(st, props.standards.find(x => x.name === st)?.sections[0] ?? '') }}><option value="">Choose</option>{props.standards.map(s => <option key={s.name}>{s.name}</option>)}</select></label>
          <label className="sd-field"><span>Section</span><select value={section} disabled={!standard} onChange={e => open(standard, e.target.value)}>{(props.standards.find(s => s.name === standard)?.sections ?? []).map(s => <option key={s}>{s}</option>)}</select></label>
        </div>
        <label className="sd-search is-flush"><Search size={14}/><input aria-label="Find a student" placeholder="Find a student by name or number" value={search} onChange={e => set({search: e.target.value})}/>{search && <button type="button" aria-label="Clear search" onClick={() => set({search: ''})}><X size={13}/></button>}</label>
      </div>
      {!props.standards.length && <p className="sd-empty">No standards and sections yet. Add them under Standards &amp; Sections first.</p>}
      {search.trim().length > 1 && <SearchHits students={props.students} search={search} onPick={s => { open(s.standard, s.section); set({picked: s.person_id}) }}/>}
      {current && <>
        <dl className="sd-stats sd-sim-totals"><div><dt>Students</dt><dd>{current.students.length}</dd></div><div><dt>Seats</dt><dd className={current.over ? 'is-warn' : ''}>{current.room ? current.capacity : '–'}</dd></div><div><dt>Free</dt><dd>{current.room ? Math.max(0, current.capacity - current.students.length) : '–'}</dd></div></dl>
        <h4 className="sd-step">Rooms for {current.standard} {current.section}</h4>
        {!choices.length ? <p className="sd-empty">No rooms in the plan yet. Draw them on the Floor plan tab.</p> : <ul className="sd-seat-rooms">{choices.map(c => {
          const mine = current.room?.id === c.room.id
          return <li key={c.room.id} className={mine ? 'is-active' : ''}>
            <button type="button" className="sd-seat-room" onClick={() => showRoom(c.room)}><code>{roomCode(design, c.room)}</code><small>{c.capacity ? c.capacity + ' seats' : 'no seats'}{c.takenBy ? ' · ' + c.takenBy : ''}</small></button>
            {mine ? <span className="sd-tag is-ok">In use</span> : <button type="button" className={'sd-row-btn' + (c.fits && !c.takenBy ? ' is-primary' : '')} onClick={() => allot(c.room.id)} title={c.fits ? 'Allot this room' : 'Fewer seats than students'}>{c.fits ? 'Allot' : 'Too small'}</button>}
          </li>
        })}</ul>}
      </>}
      <h4 className="sd-step">All sections</h4>
      {waiting.length > 0 && <div className="sd-actions sd-pad"><button type="button" className="is-primary" disabled={!design.rooms.length} onClick={() => {
        let res = {done: 0, left: [] as typeof waiting}
        change(d => { res = autoAllot(d, sectionList(d, props.standards, props.students)) })
        notify(res.done + ' section(s) given a room.' + (res.left.length ? ' No free classroom is big enough for ' + res.left.map(s => s.standard + ' ' + s.section).slice(0, 4).join(', ') + (res.left.length > 4 ? ' and ' + (res.left.length - 4) + ' more' : '') + '.' : ''))
      }}><Wand2 size={13}/> Give {waiting.length} waiting section{waiting.length === 1 ? '' : 's'} a room</button></div>}
      {over.length > 0 && <p className="sd-hint is-warn sd-pad"><AlertTriangle size={12}/> {over.length} section{over.length === 1 ? ' has' : 's have'} more students than seats.</p>}
      <ul className="sd-class-list">{sections.map(s => <li key={s.key}><button type="button" className={s === current ? 'is-active' : ''} onClick={() => open(s.standard, s.section)}>
        <b>{s.standard} {s.section}</b><span>{s.students.length} students</span>{s.room ? <em className={s.over ? 'is-warn' : ''}>{roomCode(design, s.room)}{s.over ? ' · ' + s.over + ' over' : ''}</em> : <em className="is-muted">No room</em>}</button></li>)}</ul>
    </div>
  </aside>
}

function SearchHits({students, search, onPick}: {students: StudentInfo[]; search: string; onPick: (s: StudentInfo) => void}) {
  const hits = students.filter(s => matchesStudent(s, search))
  return <ul className="sd-student-list sd-pad">{hits.slice(0, 12).map(s => <li key={s.person_id}><button type="button" onClick={() => onPick(s)}><UserRound size={13}/><span><b>{s.full_name}</b><small>{s.admission ?? s.person_id} · {s.standard} {s.section}</small></span></button></li>)}
    {!hits.length && <li className="sd-hint">No student matches “{search}”.</li>}{hits.length > 12 && <li className="sd-hint">{hits.length - 12} more. Type more to narrow it down.</li>}</ul>
}

export function ClassDetails(props: Props) {
  const {design, current} = useSections(props)
  const {picked, set} = useClass()
  const {change, notify, askConfirm} = useDesign.getState()
  const room = current?.room
  const plan = useMemo(() => current ? classPlan(design, room, current.students) : [], [design, room, current])
  const numbers = useMemo(() => room ? benchNumbersFor(design, room.id) : new Map<string, number>(), [design, room])
  const bench = (id: string) => design.objects.find(o => o.id === id)?.benchLabel || String(numbers.get(id) ?? '?')
  if (!current) return <aside className="sd-inspector"><div className="sd-panel-head"><h3>Class details</h3></div><p className="sd-empty">Choose a standard and section, or click an allotted classroom, to see its students.</p></aside>
  const seatOf = new Map(plan.map(p => [p.studentId, p])), who = current.students.find(s => s.person_id === picked)
  const missing = current.students.filter(s => !seatOf.has(s.person_id)).length
  return <aside className="sd-inspector" aria-label="Class details">
    <div className="sd-panel-head"><h3><Users size={14}/> {current.standard} {current.section}</h3></div>
    <div className="sd-inspector-scroll">
      {who && <div className="sd-student-card"><UserRound size={18}/><div><b>{who.full_name}</b><span>Admission {who.admission ?? who.person_id} · Roll {who.roll}</span>
        <span>{seatOf.has(who.person_id) ? 'Bench ' + bench(seatOf.get(who.person_id)!.benchId) + ', seat ' + seatOf.get(who.person_id)!.seat : 'No seat yet'}</span><span>Click another seat on the plan to move.</span>
        <div className="sd-actions">{seatOf.has(who.person_id) && <button type="button" onClick={() => { change(d => { d.classSeats = (d.classSeats ?? []).filter(s => s.studentId !== who.person_id) }); set({picked: null}) }}>Remove from seat</button>}<button type="button" onClick={() => set({picked: null})}>Cancel</button></div></div></div>}
      {!room ? <p className="sd-empty">No classroom yet. {current.students.length} student{current.students.length === 1 ? '' : 's'} need a room. Pick one on the left.</p> : <>
        <dl className="sd-kv"><div><dt>Room</dt><dd><code>{roomCode(design, room)}</code></dd></div><div><dt>Name</dt><dd>{room.name}</dd></div><div><dt>Floor</dt><dd>{floorName(levelOf(design, room))}</dd></div><div><dt>Seats</dt><dd>{current.capacity}</dd></div></dl>
        {current.over > 0 ? <p className="sd-banner is-warn"><AlertTriangle size={14}/> {current.students.length} students for {current.capacity} seats. Add benches or choose a bigger room.</p>
          : missing ? <p className="sd-banner is-warn"><AlertTriangle size={14}/> {missing} student{missing === 1 ? ' has' : 's have'} no seat yet.</p> : <p className="sd-banner is-ok"><CheckCircle2 size={14}/> Every student has a seat.</p>}
        <div className="sd-actions">
          <button type="button" onClick={() => { let left = 0; change(d => { const r = d.rooms.find(x => x.id === room.id); if (r) left = arrangeClass(d, r, current.students) }); notify('Seated in roll order.' + (left ? ' ' + left + ' student(s) have no seat.' : '')) }}><ArrowDownAZ size={13}/> Seat in roll order</button>
          <button type="button" className="is-danger" onClick={() => askConfirm(current.standard + ' ' + current.section + ' will have no classroom and its seat order is cleared.', () => { change(d => releaseRoom(d, room.id)); set({picked: null}) }, {title: 'Free up ' + roomCode(design, room) + '?', confirmLabel: 'Free up room'})}><DoorOpen size={13}/> Free up room</button>
        </div>
      </>}
      <h4 className="sd-list-title"><Users size={13}/> Students ({current.students.length})</h4>
      <ul className="sd-student-list">{current.students.map(s => { const p = seatOf.get(s.person_id); return <li key={s.person_id}><button type="button" className={picked === s.person_id ? 'is-active' : ''} onClick={() => { set({picked: picked === s.person_id ? null : s.person_id}); if (room && useDesign.getState().level !== levelOf(design, room)) showRoom(room) }}>
        <span className={'sd-seat-no' + (p ? '' : ' is-none')}>{p ? 'B' + bench(p.benchId) + '·S' + p.seat : 'none'}</span><span><b>{s.full_name}</b><small>{s.admission ?? s.person_id} · Roll {s.roll}</small></span></button></li> })}</ul>
      {!current.students.length && <p className="sd-hint">No students are enrolled in this section.</p>}
    </div>
  </aside>
}
