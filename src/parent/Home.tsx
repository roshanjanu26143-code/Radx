import { useState } from 'react'
import { Bell, BellRing, BusFront, CalendarCheck, ChevronRight, ClipboardList, Fingerprint, Megaphone, Paperclip, Volume2, X } from 'lucide-react'
import { store } from '../transport2/shared/api'
import { useNow } from '../transport2/shared/ui'
import { says } from './Bus'
import { pushAllowed, pushWorks, useAsk, type BusView, type Child, type Home as HomeData, type NoticeLine, type Student } from './data'
import { classOf, clock, t, when } from './i18n'
import { colourOf, Crest, Photo, to } from './parts'
import { share, summary } from './results'
import { voiceWorks } from './voice'

/** Who the child is, at the top of the child's own page. */
export function ChildCard({ child, list }: { child: Child; list: Child[] }) {
  return <div className="card who-card"><div className="who-top"><Photo child={child} colour={colourOf(list, child.id)} size={64}/><span><b>{child.name}</b><span className="soft">{classOf(child)}</span></span></div>
    <dl className="who-facts"><div><dt>{t('Admission no.')}</dt><dd>{child.admission}</dd></div><div><dt>{t('Academic year')}</dt><dd>{child.year}</dd></div><div><dt>{t('Status')}</dt><dd>{t(child.status)}</dd></div></dl></div>
}

/** Everything a parent opens the portal for, for one child, without a tap: where the bus is, the attendance and the last result. */
function ChildToday({ child, list, now, choose }: { child: Child; list: Child[]; now: number; choose: (id: string) => void }) {
  return <section className="card id-card" aria-label={child.name}><a className="child-head" href={to('child', child.id)}><Photo child={child} colour={colourOf(list, child.id)} size={52}/><span><b>{child.name}</b><span className="soft">{classOf(child)}</span></span><ChevronRight size={22} aria-hidden/></a>
    {child.bus && <BusToday child={child} now={now} choose={choose}/>}<SchoolToday child={child}/></section>
}
function BusToday({ child, now, choose }: { child: Child; now: number; choose: (id: string) => void }) {
  const { data: b, offline } = useAsk<BusView>('portal_bus', { student: child.id, path: false }, child.bus?.running ? 15_000 : 60_000, 10_000), x = b?.on && b.bus ? says(b, now, offline) : null
  if (b && !x) return null
  const running = !!b?.trip
  return <a className={'today' + (running ? ' live' : '')} href={to('bus')} onClick={() => choose(child.id)}><BusFront size={24} aria-hidden/><span><b>{x ? x.title : t('Bus')}</b><small>{!x ? child.bus!.name : running ? x.eta ? t('At your stop') + ', ' + t('about {time}', { time: clock(x.eta) }) : x.live ? x.line : t('Location temporarily unavailable') : x.line}</small></span>{x && (x.minutes !== null || x.away) && <strong className="num">{x.minutes !== null ? t('{n} min', { n: x.minutes }) : x.away}</strong>}<ChevronRight size={20} aria-hidden/></a>
}
function SchoolToday({ child }: { child: Child }) {
  const { data, problem } = useAsk<Student>('portal_student', { student: child.id }, 300_000, 120_000), a = data?.attendance.find(x => x.year === child.year), exam = data?.exams[0], s = exam && summary(exam)
  if (!data) return problem ? null : <div className="today wait" aria-hidden><i/></div>
  return <>{a && a.sessions > 0 && <a className="today" href={to('child', child.id)}><CalendarCheck size={24} aria-hidden/><span><b>{t('Attendance')}</b><small>{t('Present in {n} of {all} sessions', { n: a.present, all: a.sessions })}</small></span><strong className="num">{share(a.present / a.sessions * 100)}</strong><ChevronRight size={20} aria-hidden/></a>}
    {exam && s && s.rows.length > 0 && <a className="today" href={to('child', child.id)}><ClipboardList size={24} aria-hidden/><span><b>{exam.name}</b><small>{s.complete ? `${t('Grade {g}', { g: s.grade })}, ${t(s.status)}` : t('So far')}</small></span><strong className="num">{share(s.percent)}</strong><ChevronRight size={20} aria-hidden/></a>}</>
}
export const namesOf = (ids: string[], list: Child[]) => list.length > 1 ? list.filter(c => ids.includes(c.id)).map(c => c.name).join(', ') : ''

export function NoticeRow({ n, list, now }: { n: NoticeLine; list: Child[]; now: number }) {
  const who = n.students.length < list.length ? namesOf(n.students, list) : ''
  return <li><a className={'line-row notice' + (n.read ? '' : ' new')} href={to('notice', n.id)}><span className="notice-mark" aria-hidden>{n.priority === 'important' ? <BellRing size={20}/> : <Megaphone size={20}/>}</span>
    <span><span className="notice-tags">{n.priority === 'important' && <em>{t('Important')}</em>}{!n.read && <em className="unread">{t('New')}</em>}{who && <span>{who}</span>}</span><b>{n.title}</b><span className="two">{n.body}</span><small>{when(n.published_at, now)}{n.files > 0 && <><Paperclip size={14} aria-hidden/>{t(n.files === 1 ? '1 document' : '{n} documents', { n: n.files })}</>}</small></span><ChevronRight size={20} aria-hidden/></a></li>
}

/** One suggestion at a time, and never again after it was closed. */
function Suggestion({ home }: { home: HomeData }) {
  const [closed, setClosed] = useState(() => store.get<string[]>('parent-closed') || [])
  const next = [{ id: 'push', on: pushWorks() && !(home.push && home.notify.all && pushAllowed()), Icon: Bell, title: t('Hear it when the bus is near'), text: t('Turn on notifications for the bus, announcements and results.') }, { id: 'voice', on: voiceWorks() && !home.notify.voice && home.children.some(c => c.bus), Icon: Volume2, title: t('Let the phone speak'), text: t('Hear in your language when the bus is near your stop.') }, { id: 'lock', on: !home.device.pin, Icon: Fingerprint, title: t('Protect the portal'), text: t('Lock it with a PIN, your fingerprint or your face.') }].find(x => x.on && !closed.includes(x.id))
  if (!next) return null
  const close = () => { const c = [...closed, next.id]; setClosed(c); store.set('parent-closed', c) }
  return <div className="card suggest"><next.Icon size={24} aria-hidden/><a href={to('account')}><b>{next.title}</b><small>{next.text}</small></a><button className="round" aria-label={t('Not now')} onClick={close}><X size={18}/></button></div>
}

export default function Home({ home, choose }: { home: HomeData; choose: (id: string) => void }) {
  const now = useNow(15_000), urgent = home.notices.filter(n => n.priority === 'important' && !n.read), rest = home.notices.filter(n => !urgent.includes(n))
  return <><header className="top"><Crest school={home.school}/><span className="top-name">{home.school.name}</span><a className="round bell" href={to('notices')} aria-label={home.unread ? t('Notifications, {n} unread', { n: home.unread }) : t('Notifications')}><Bell size={22} aria-hidden/>{home.unread > 0 && <i>{home.unread > 99 ? '99+' : home.unread}</i>}</a></header>
    <h1 className="hello">{home.name ? t('Welcome, {name}', { name: home.name }) : t('Welcome')}</h1>
    {urgent.map(n => <a key={n.id} className="urgent" href={to('notice', n.id)}><span className="urgent-top"><BellRing size={20} aria-hidden/><em>{t('Important')}</em><small>{when(n.published_at, now)}</small></span><b>{n.title}</b><span className="two">{n.body}</span>{n.students.length < home.children.length && <small>{t('For {names}', { names: namesOf(n.students, home.children) })}</small>}<span className="urgent-go">{t('View full announcement')}<ChevronRight size={18} aria-hidden/></span></a>)}
    <section aria-label={t('My children')}>{!home.children.length ? <div className="empty"><b>{t('No child is linked to your number any more')}</b><p>{t('Please ask the school office to check the mobile number in the admission record.')}</p></div>
      : <div className="cards">{home.children.map(c => <ChildToday key={c.id} child={c} list={home.children} now={now} choose={choose}/>)}</div>}</section>
    <Suggestion home={home}/>
    <section><div className="section-head"><h2>{t('Announcements')}</h2><a className="link" href={to('notices')}>{t('See all')}</a></div>
      {rest.length ? <ul className="card list">{rest.map(n => <NoticeRow key={n.id} n={n} list={home.children} now={now}/>)}</ul> : <div className="card quiet-card"><Megaphone size={24} aria-hidden/><p>{urgent.length ? t('No other announcements at the moment.') : t('No announcements at the moment. New ones from the school appear here at once.')}</p></div>}</section></>
}
