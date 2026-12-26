import { useState } from 'react'
import { AlertTriangle, Archive, CalendarDays, Check, CheckCircle2, GraduationCap, HardDriveDownload, Layers, Lock, Users } from 'lucide-react'
import { ProgressBar } from '../../components/AppUI'
import { Badge, PageHead } from '../common/DetailView'
import FilterPanel from '../common/FilterPanel'
import { tableDoc } from '../documents'
import { day } from '../exams/shared'
import { call, longYear, type Check as Item, type Overview as Data } from './api'
import { count, Dialog, Loading, Problem, useLoad, when, type Props, type Tab } from './parts'

/** Where a missing record is corrected. */
const FIX: Record<string, [string, string]> = { students: ['Academic', 'Standards'], staff: ['Peoples', 'Teachers'], attendance: ['Academic', 'Attendance'], exams: ['Academic', 'Exam Schedule'], marks: ['Academic', 'Marks Entry'], fees: ['Finance', 'Fees Structure'], balances: ['Finance', 'Pending Fees'], transport: ['Transport', 'Students'], timetable: ['Academic', 'Timetable'], subjects: ['Academic', 'Teacher Allotment'], admission: ['Peoples', 'Students'], audit: ['Settings', 'Audit Log'] }
export const BACKUP: Record<string, [string, 'grey' | 'green' | 'amber' | 'red']> = { none: ['No verified backup', 'red'], key: ['Password not confirmed', 'amber'], stale: ['Older than the records', 'amber'], ready: ['Verified', 'green'] }

type Stage = { title: string; text: string; done: boolean; at: number; of: number; tab?: Tab; label?: string }
/** The seven stages, each measured from the records themselves. */
function stages(o: Data): Stage[] {
  const y = o.year!, closing = y.status === 'closing', p = o.promotion, b = o.backup.state, c = o.checklist, last = o.archived[0]
  return [
    { title: 'Academic Year Active', text: day(y.starts_on) + ' to ' + day(y.ends_on), done: closing, at: closing ? 1 : 0, of: 1, tab: 'Academic Year Setup', label: 'Dates' },
    { title: 'Academic Year Closing', text: y.records_confirmed_at ? 'Records confirmed on ' + when(y.records_confirmed_at) : (c.total - c.open) + ' of ' + c.total + ' record groups complete or accepted', done: !!y.records_confirmed_at, at: closing ? c.total - c.open : 0, of: c.total + 1 },
    { title: 'Data Backup', text: o.backup.last ? 'Version ' + o.backup.last.version + ' made on ' + when(o.backup.last.created_at) : 'No backup yet', done: b !== 'none', at: b === 'none' ? 0 : 1, of: 1, tab: 'Data Backup & Download', label: 'Backups' },
    { title: 'Backup Verification', text: o.backup.text, done: b === 'ready', at: b === 'none' ? 0 : b === 'ready' ? 2 : 1, of: 2, tab: 'Data Backup & Download', label: 'Checks' },
    { title: 'Student Promotion', text: closing ? p.normal - p.open + ' of ' + p.normal + ' decided' + (p.groups ? ', ' + count(p.groups, 'student') + ' in the group selection' : '') : 'Starts with the closing', done: closing && p.total > 0 && !p.open, at: closing ? p.normal - p.open : 0, of: Math.max(p.normal, 1), tab: 'Student Promotion', label: 'Promote' },
    { title: 'New Academic Year Setup', text: o.next ? longYear(o.next.name) + ': ' + o.setup.done + ' of ' + o.setup.total + ' parts reviewed' : 'The next year is not created', done: !!o.next && o.setup.done === o.setup.total, at: o.setup.done, of: o.setup.total, tab: 'New Year Setup', label: 'Set up' },
    { title: 'Previous Year Archived', text: 'Happens when ' + (o.next ? longYear(o.next.name) : 'the next year') + ' is activated' + (last ? '. Last archived: ' + longYear(last.name) : ''), done: false, at: 0, of: 1, tab: 'New Year Setup', label: 'Activate' },
  ]
}

export function StartClosing({ schoolId, name, onClose, onDone }: { schoolId: string; name: string; onClose: () => void; onDone: () => void }) {
  return <Dialog title={'Start closing ' + longYear(name) + '?'} saveLabel="Start closing" onClose={onClose} save={async f => { await call(schoolId, 'start_closing', { p_confirm: f.confirm }); onDone() }}>
    <p className="ay-text">Nothing is deleted or locked now. The checklist, the backup and the promotion open for {longYear(name)}. Daily work goes on as usual, and you can stop the closing at any time before the next year is activated.</p><label className="pg-field">Type {name} to confirm<input className="pg-input" name="confirm" required autoComplete="off"/></label></Dialog>
}

export default function Overview(p: Props) {
  const { data: o, error, reload } = useLoad<Data>(p.schoolId, 'overview'), [win, setWin] = useState<'start' | 'stop' | null>(null)
  if (!o) return error ? <Problem text={error} retry={() => void reload()}/> : <Loading/>
  if (!o.year) return <section className="workspace-panel"><div className="pg-empty"><CalendarDays size={34}/><b>Set up the current academic year</b>Enter its name, first day and last day. After that this page shows every stage up to the next year.<button type="button" className="primary-action" style={{ width: 'auto' }} onClick={() => p.go('Academic Year Setup')}>Set up the year</button></div></section>
  const y = o.year, closing = y.status === 'closing', list = stages(o), now = list.findIndex(s => !s.done), done = async (text: string) => { p.notify(text); p.changed(); await reload() }
  const cards: [typeof Users, string, string, string, Tab?][] = [
    [Users, 'Total students', o.students.toLocaleString('en-IN'), 'in ' + longYear(y.name)], [GraduationCap, 'Active teachers', o.teachers.toLocaleString('en-IN'), 'working now'], [Layers, 'Standards and sections', o.standards + ' / ' + o.sections, 'with students'],
    [CheckCircle2, 'Closing status', closing ? 'Closing' : o.closing_due ? 'Due' : 'Not started', o.checklist.missing ? count(o.checklist.missing, 'record') + ' to check' : 'Nothing to check'], [HardDriveDownload, 'Backup status', BACKUP[o.backup.state][0], o.backup.last ? 'Version ' + o.backup.last.version : 'None yet', 'Data Backup & Download'],
    [GraduationCap, 'Promotion status', closing ? o.promotion.normal - o.promotion.open + ' / ' + o.promotion.normal : 'Not started', o.waiting_groups ? count(o.waiting_groups, 'group choice') + ' open' : 'students decided', 'Student Promotion'], [Archive, 'Archived years', String(o.archived.length), o.archived.map(a => longYear(a.name)).slice(0, 3).join(', ') || 'None yet', 'Archived Years']]
  return <><Problem text={error} retry={() => void reload()}/>
    <section className="ay-hero"><div><small>Current academic year</small><h2>{longYear(y.name)}<Badge tone={closing ? 'amber' : 'green'}>{closing ? 'Closing' : 'Active'}</Badge></h2><p>{day(y.starts_on)} to {day(y.ends_on)}{o.days_left >= 0 ? ', ' + count(o.days_left, 'day') + ' left' : ', ended ' + count(-o.days_left, 'day') + ' ago'}</p></div>
      <div className="pg-actions">{closing ? <button type="button" className="secondary-action" onClick={() => setWin('stop')}>Stop closing</button> : <button type="button" className="primary-action" disabled={!o.can_start} title={o.can_start ? undefined : 'Closing can start 60 days before the last day'} onClick={() => setWin('start')}><Lock size={16}/> Start closing</button>}</div></section>
    {closing && o.promotion.open > 0 && o.next && <p className="pg-note is-warn">Academic Year {longYear(y.name)} has reached its closing stage. Are you ready to promote students to Academic Year {longYear(o.next.name)}? <button type="button" className="pg-view" onClick={() => p.go('Student Promotion')}>Open Student Promotion</button></p>}
    <div className="ay-cards">{cards.map(([Icon, label, value, small, tab]) => tab ? <button key={label} type="button" className="ay-card" onClick={() => p.go(tab)}><span><Icon size={16}/>{label}</span><b>{value}</b><small>{small}</small></button> : <div key={label} className="ay-card"><span><Icon size={16}/>{label}</span><b>{value}</b><small>{small}</small></div>)}</div>
    <div className="ay-two"><Checklist {...p} year={y.name} closing={closing} confirmed={y.records_confirmed_at} onChange={() => void reload()}/>
      <section className="workspace-panel"><PageHead title="Stages"/><ol className="ay-line">{list.map((s, i) => <li key={s.title} className={s.done ? 'is-done' : i === now ? 'is-now' : ''} aria-current={i === now ? 'step' : undefined}><span className="ay-dot">{s.done ? <Check size={17}/> : i + 1}</span><b>{s.title}</b>{s.tab && <button type="button" className="pg-view" onClick={() => p.go(s.tab!)}>{s.label}</button>}<p>{s.text}</p>{!s.done && s.at > 0 && s.of > 1 && <ProgressBar value={Math.floor(s.at * 100 / s.of)} label={s.title}/>}</li>)}</ol></section></div>
    {win === 'start' && <StartClosing schoolId={p.schoolId} name={y.name} onClose={() => setWin(null)} onDone={() => void done('The closing of ' + longYear(y.name) + ' has started.')}/>}
    {win === 'stop' && <Dialog title="Stop the closing?" saveLabel="Stop closing" danger onClose={() => setWin(null)} save={async f => { await call(p.schoolId, 'stop_closing', { p_reason: f.reason }); await done('The closing was stopped. ' + longYear(y.name) + ' goes on.') }}><p className="ay-text">The year goes on as before. Decisions already made for students are kept, but no student has moved. The records must be confirmed again later.</p><label className="pg-field">Reason<input className="pg-input" name="reason" required minLength={5} maxLength={300}/></label></Dialog>}
  </>
}

function Checklist({ schoolId, notify, open, year, closing, confirmed, onChange }: Props & { year: string; closing: boolean; confirmed: string | null; onChange: () => void }) {
  const { data, error, reload } = useLoad<Item[]>(schoolId, 'checklist'), [accept, setAccept] = useState<Item | null>(null), [sure, setSure] = useState(false)
  const left = (data || []).filter(i => i.count && !i.accepted).length, after = async (t: string) => { notify(t); await reload(); onChange() }
  const build = () => tableDoc({ title: 'Closing checklist', academicYear: year, head: ['Records', 'Number', 'Missing or incomplete', 'Examples', 'Accepted because'], rows: (data || []).flatMap((i): (string | number)[][] => i.issues.length ? i.issues.map(x => [i.label, i.total, x.count + ' ' + x.text, (x.examples || []).join('; ') + (x.count > 25 ? ' and ' + (x.count - 25) + ' more' : ''), i.accepted?.reason || '']) : [[i.label, i.total, 'Complete', '', '']]) })
  return <section className="workspace-panel"><PageHead title="Closing checklist" text={data ? left ? count(left, 'record group needs', 'record groups need') + ' attention' : 'Everything is complete or accepted' : undefined}><button type="button" className="secondary-action" onClick={() => void reload()}>Check again</button><FilterPanel schoolId={schoolId} documents={[{ id: 'c', label: 'Closing checklist', build, scopes: ['all'] }]}/></PageHead><Problem text={error} retry={() => void reload()}/>
    {!data ? !error && <Loading text="Checking the records…"/> : <div className="ay-check">{data.map(i => <details key={i.item}><summary>{i.count && !i.accepted ? <AlertTriangle size={20} className="is-bad"/> : <CheckCircle2 size={20} className="is-ok"/>}<b>{i.label}<small> {i.total.toLocaleString('en-IN')}</small></b>{i.count ? i.accepted ? <Badge tone="blue">Accepted</Badge> : <Badge tone="amber">{i.count.toLocaleString('en-IN')} to check</Badge> : <Badge tone="green">Complete</Badge>}</summary>
      <div>{i.issues.length ? <ul>{i.issues.map(x => <li key={x.text}>{x.count.toLocaleString('en-IN')} {x.text}{x.examples && <small>{x.examples.slice(0, 8).join(', ')}{x.count > 8 ? ' and ' + (x.count - 8).toLocaleString('en-IN') + ' more' : ''}</small>}</li>)}</ul> : <p className="ay-text">Nothing is missing.</p>}
        {i.accepted && <p className="ay-text ay-muted">Accepted by {i.accepted.by} on {when(i.accepted.at)}: {i.accepted.reason}</p>}
        {i.count > 0 && <div className="pg-actions"><button type="button" className="pg-view" onClick={() => open(...FIX[i.item])}>Correct in {FIX[i.item][1]}</button><button type="button" className="pg-view" onClick={() => setAccept(i)}>{i.accepted ? 'Change the reason' : 'Accept as it is'}</button></div>}</div></details>)}</div>}
    {data && closing && (confirmed ? <p className="pg-note">The records were confirmed as complete on {when(confirmed)}.</p> : <div className="pg-actions"><button type="button" className="primary-action" disabled={!!left} onClick={() => setSure(true)}>Confirm the records</button>{left > 0 && <span>Correct or accept the open items first.</span>}</div>)}
    {accept && <Dialog title={'Accept ' + accept.label.toLowerCase() + ' as they are?'} saveLabel="Accept" onClose={() => setAccept(null)} save={async f => { await call(schoolId, 'accept', { p_item: accept.item, p_reason: f.reason }); await after(accept.label + ' accepted.') }}><p className="ay-text">{accept.issues.map(x => x.count + ' ' + x.text).join(', ')}. The reason is kept in the audit history. If more records go missing, this item opens again.</p><label className="pg-field">Reason<textarea className="pg-input" name="reason" rows={3} required minLength={5} maxLength={500} defaultValue={accept.accepted?.reason}/></label></Dialog>}
    {sure && <Dialog title={'Confirm the records of ' + longYear(year) + '?'} saveLabel="Confirm" onClose={() => setSure(false)} save={async () => { await call(schoolId, 'confirm_records'); await after('The records are confirmed.') }}><p className="ay-text">You confirm that the records are complete, apart from the items accepted with a reason. Make the final backup after this.</p></Dialog>}
  </section>
}
