import { useState } from 'react'
import { BusFront, ChevronRight, ClipboardList, FileDown } from 'lucide-react'
import { reportCard } from '../features/exams/reportCard'
import { useAsk, type Child, type Home, type Student } from './data'
import { classOf, day, standardName, t } from './i18n'
import { GroupLink } from './Groups'
import { ChildCard } from './Home'
import { Children, Head, Meter, Problem, Stale, to, Wait } from './parts'
import { passed, share, summary, type Exam } from './results'

const RESULT = { Pass: 'good', Fail: 'bad', Incomplete: '' } as const
const Verdict = ({ s }: { s: ReturnType<typeof summary> }) => <span className={'verdict ' + RESULT[s.status]}>{t(s.status === 'Incomplete' ? 'So far' : s.status)}</span>

/** Marks by subject with the total. Percentage and total always say which papers they cover. */
export function ExamResult({ exam, subject = '' }: { exam: Exam; subject?: string }) {
  const s = summary(exam), rows = exam.papers.filter(p => !subject || p.subject === subject)
  return <>{!subject && <div className="score"><span className="big num">{share(s.percent)}</span><span className="score-side"><Verdict s={s}/>{s.complete ? <b>{t('Grade {g}', { g: s.grade })}</b> : null}<span className="soft num">{s.got} / {s.max}</span></span></div>}
    {!subject && !s.complete && <p className="note">{t('{n} of {all} subjects have marks. Total and percentage cover only these. Grade and result follow when every mark is there.', { n: s.rows.length, all: exam.papers.length })}</p>}
    <ul className="marks">{rows.map(p => <li key={p.id}><span className="marks-name"><b>{p.subject}</b>{!p.ready ? <span className="soft">{t('Marks not published yet')}</span> : p.missing ? <span className="soft">{t('No mark entered')}</span> : p.absent ? <span className="verdict bad">{t('Absent')}</span> : <span className="num"><b>{p.mark}</b> / {p.max}{!passed(p) && <span className="verdict bad">{t('Below pass mark')}</span>}</span>}</span>
      {p.ready && !p.missing && !p.absent && <Meter value={(p.mark ?? 0) / p.max * 100} label={t('{n} of {all} marks', { n: p.mark ?? 0, all: p.max })} low={!passed(p)}/>}{p.remark && <span className="remark">{p.remark}</span>}</li>)}</ul></>
}

export function CardButton({ data, exam, school }: { data: Student; exam: Exam; school: Home['school'] }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), s = summary(exam)
  if (!exam.report_card || !s.complete) return null
  const make = async () => {
    setBusy(true); setProblem('')
    try {
      const [{ buildPdf }, { pictureAsPng }] = await Promise.all([import('../features/documents/pdf'), import('../features/documents/picture')]), logo = school.logo ? await pictureAsPng(school.logo) : null, c = data.student
      const blob = await buildPdf({ title: 'Report card', academicYear: exam.year, fileName: '', orientation: 'portrait', sections: [reportCard({ student: c.name, admission: c.admission, roll: c.roll || '', className: exam.standard + (exam.section ? ' ' + exam.section : ''), exam: exam.name, year: exam.year, got: s.got, max: s.max, percent: s.percent, grade: s.grade, status: s.status, rows: exam.papers.map(p => ({ subject: p.subject, max: p.max, pass: p.pass, mark: p.mark, absent: p.absent, ok: passed(p), remark: p.remark })) })] },
        { schoolId: school.id, name: school.name, logo: logo?.data || null, logoRatio: logo?.ratio || 1, address: data.office.address, contact: data.office.phone ? 'Phone: ' + data.office.phone : '' })
      const a = document.createElement('a'), url = URL.createObjectURL(blob); a.href = url; a.download = `Report card ${c.name} ${exam.name}`.replace(/[^\p{L}\p{M}\p{N}._ -]+/gu, ' ').trim().replace(/\s+/g, '-') + '.pdf'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch { setProblem(t('The report card could not be made. Please try again.')) } finally { setBusy(false) }
  }
  return <><button className="btn quiet wide" disabled={busy} onClick={() => void make()}>{busy ? <span className="spin"/> : <FileDown size={20} aria-hidden/>}{t('Download report card (PDF)')}</button><Problem>{problem}</Problem></>
}

export function Attendance({ data, year }: { data: Student; year: string }) {
  const a = data.attendance.find(x => x.year === year), out = data.absent.filter(x => yearOf(x.date) === year)
  if (!a) return <p className="soft">{t('No attendance is recorded for {year}.', { year })}</p>
  const p = a.present / a.sessions * 100
  return <><div className="score"><span className="big num">{share(p)}</span><span className="score-side"><span className="soft">{t('Present in {n} of {all} sessions', { n: a.present, all: a.sessions })}</span></span></div><Meter value={p} label={share(p)}/>
    {out.length > 0 && <details className="more"><summary>{t('Days with an absence')}<span className="num">{out.length}</span></summary><ul>{out.map(x => <li key={x.date}><span>{day(x.date)}</span><span className="soft">{x.sessions.map(s => t(SESSIONS[s] || s)).join(', ')}</span></li>)}</ul></details>}</>
}
const SESSIONS: Record<string, string> = { MORNING: 'Morning', AFTERNOON: 'Afternoon', SPECIAL_MORNING: 'Special morning class', SPECIAL_EVENING: 'Special evening class' }
/** School years begin in April. */
const yearOf = (d: string) => { const y = Number(d.slice(0, 4)) - (Number(d.slice(5, 7)) < 4 ? 1 : 0); return `${y}-${String(y + 1).slice(2)}` }
const Pick = ({ label, value, set, options }: { label: string; value: string; set: (v: string) => void; options: [string, string][] }) => <label className="pick"><small>{label}</small><select value={value} onChange={e => set(e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
const NoResults = () => <div className="empty"><ClipboardList size={30} aria-hidden/><b>{t('No results shared yet')}</b><p>{t('Results appear here as soon as the school shares them with parents.')}</p></div>

export default function Report({ home, child, choose }: { home: Home; child: Child; choose: (id: string) => void }) {
  const { data, problem, offline, load } = useAsk<Student>('portal_student', { student: child.id }, 120_000)
  return <><Head title={t('Report')}/><Children list={home.children} value={child.id} onChange={choose}/>
    {!data ? <Wait problem={problem} offline={offline} retry={load}/> : <><Stale on={offline}/><Full key={child.id} home={home} child={child} data={data}/></>}</>
}
function Full({ home, child, data }: { home: Home; child: Child; data: Student }) {
  const years = [...new Set([...data.exams.map(e => e.year), ...data.attendance.map(a => a.year), child.year])].sort().reverse(), [y, setYear] = useState(''), year = years.includes(y) ? y : data.exams[0]?.year || data.attendance[0]?.year || years[0]
  const exams = data.exams.filter(e => e.year === year), [x, setExam] = useState(''), exam = exams.find(e => e.id === x) || exams[0], subjects = exam ? exam.papers.map(p => p.subject) : [], [q, setSubject] = useState(''), subject = subjects.includes(q) ? q : ''
  return <div className="stack-l enter"><div className="who"><b>{child.name}</b><span className="soft">{classOf(child)} · {t('Admission no.')} {child.admission}</span></div>
    <div className="picks"><Pick label={t('Academic year')} value={year} set={v => { setYear(v); setExam('') }} options={years.map(v => [v, v])}/>{exam && <Pick label={t('Examination')} value={exam.id} set={setExam} options={exams.map(e => [e.id, e.name])}/>}{exam && <Pick label={t('Subject')} value={subject} set={setSubject} options={[['', t('All subjects')], ...subjects.map(s => [s, s] as [string, string])]}/>}</div>
    {exam ? <section className="card pad"><div className="section-head"><h2>{exam.name}</h2><span className="soft small">{standardName(exam.standard)} {exam.section} · {day(exam.start)}</span></div><ExamResult exam={exam} subject={subject}/><CardButton data={data} exam={exam} school={home.school}/></section> : <section className="card"><NoResults/></section>}
    <section className="card pad"><h2>{t('Attendance')}</h2><Attendance data={data} year={year}/></section>
    {data.exams.length > 1 && <section className="card pad"><h2>{t('Exam history')}</h2><ul className="marks history">{data.exams.map(e => { const s = summary(e), p = subject ? e.papers.find(q => q.subject === subject && q.ready && !q.missing) : null, v = subject ? (p ? (p.mark ?? 0) / p.max * 100 : null) : s.percent; return <li key={e.id}><button onClick={() => { setYear(e.year); setExam(e.id); scrollTo({ top: 0, behavior: 'smooth' }) }}><span className="marks-name"><span><b>{e.name}</b><small>{e.year} · {subject || t('All subjects')}</small></span><span className="num"><b>{v === null ? '–' : share(v)}</b> {!subject && s.complete && t('Grade {g}', { g: s.grade })}{!subject && !s.complete && t('So far')}</span></span>{v !== null && <Meter value={v} label={share(v)}/>}</button></li> })}</ul></section>}</div>
}

/** One child: who, latest examination, the ones before, attendance. */
export function Profile({ home, child }: { home: Home; child: Child }) {
  const { data, problem, offline, load } = useAsk<Student>('portal_student', { student: child.id }, 120_000), [latest, ...before] = data?.exams || []
  return <><Head title={child.name} back={to('home')} label={t('Back to Home')}/><ChildCard child={child} list={home.children}/><GroupLink child={child}/>
    {!data ? <Wait problem={problem} offline={offline} retry={load}/> : <div className="stack-l enter"><Stale on={offline}/>
      {latest ? <section className="card pad"><div className="section-head"><h2>{t('Latest examination')}</h2><span className="soft small">{day(latest.start)}</span></div><h3>{latest.name}</h3><ExamResult exam={latest}/></section> : <section className="card"><NoResults/></section>}
      {before.length > 0 && <section className="card"><h2 className="pad-head">{t('Earlier examinations')}</h2><ul className="list">{before.map(e => { const s = summary(e); return <li key={e.id} className="line-row"><span><b>{e.name}</b><small>{e.year} · {day(e.start)}</small></span><span className="end num"><b>{share(s.percent)}</b><small>{s.complete ? `${t('Grade {g}', { g: s.grade })} · ${t(s.status)}` : t('So far')}</small></span></li> })}</ul></section>}
      <section className="card pad"><h2>{t('Attendance')} {data.attendance[0]?.year || child.year}</h2><Attendance data={data} year={data.attendance[0]?.year || child.year}/></section>
      <section className="card"><h2 className="pad-head">{t('Student information')}</h2><dl className="facts">{([[t('Class'), classOf(child)], [t('Group'), child.group], [t('Roll no.'), child.roll], [t('Class teacher'), data.student.teacher], [t('Date of birth'), data.student.born && /^\d{4}-\d\d-\d\d$/.test(data.student.born) ? day(data.student.born) : data.student.born], [t('Gender'), data.student.gender && t(data.student.gender)]] as [string, string | null][]).filter(f => f[1]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
      <div className="two-links"><a className="btn quiet" href={to('report')}><ClipboardList size={20} aria-hidden/>{t('Full report')}<ChevronRight size={18} aria-hidden/></a>{child.bus && <a className="btn quiet" href={to('bus')}><BusFront size={20} aria-hidden/>{t('Bus')}<ChevronRight size={18} aria-hidden/></a>}</div></div>}</>
}
