import { useEffect, useRef, useState } from 'react'
import { Bell, BellRing, BusFront, ChevronRight, Fingerprint, Megaphone, Paperclip, X } from 'lucide-react'
import { store } from '../transport2/shared/api'
import { useNow } from '../transport2/shared/ui'
import { pushBlocked, pushWorks, type Child, type Home as HomeData, type NoticeLine } from './data'
import { classOf, t, when } from './i18n'
import { colourOf, Crest, Photo, to } from './parts'

export function ChildCard({ child, list, link }: { child: Child; list: Child[]; link?: boolean }) {
  const inside = <><span className="slot" aria-hidden/><span className="card-top"><Photo child={child} colour={colourOf(list, child.id)}/><span className="card-name"><b>{child.name}</b><span>{classOf(child)}</span></span>{link && <ChevronRight size={22} aria-hidden/>}</span>
    <span className="card-facts"><span><small>{t('Admission no.')}</small>{child.admission}</span><span><small>{t('Academic year')}</small>{child.year}</span><span><small>{t('Status')}</small>{t(child.status)}</span></span>
    {link && child.bus?.running && <span className="card-bus"><BusFront size={17} aria-hidden/>{t('Bus trip is running')}<i className="beat" aria-hidden/></span>}</>
  const style = { '--stripe': colourOf(list, child.id) } as React.CSSProperties
  return link ? <a className="id-card" style={style} href={to('child', child.id)}>{inside}</a> : <div className="id-card" style={style}>{inside}</div>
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
  const next = [{ id: 'push', on: pushWorks() && !pushBlocked() && !home.push, Icon: Bell, title: t('Hear it when the bus is near'), text: t('Turn on notifications for the bus, announcements and results.') }, { id: 'lock', on: !home.device.pin, Icon: Fingerprint, title: t('Protect the portal'), text: t('Lock it with a PIN, your fingerprint or your face.') }].find(x => x.on && !closed.includes(x.id))
  if (!next) return null
  const close = () => { const c = [...closed, next.id]; setClosed(c); store.set('parent-closed', c) }
  return <div className="card suggest"><next.Icon size={24} aria-hidden/><a href={to('account')}><b>{next.title}</b><small>{next.text}</small></a><button className="round" aria-label={t('Not now')} onClick={close}><X size={18}/></button></div>
}

export default function Home({ home }: { home: HomeData }) {
  const now = useNow(30_000), row = useRef<HTMLDivElement>(null), [at, setAt] = useState(0), many = home.children.length > 2
  const urgent = home.notices.filter(n => n.priority === 'important' && !n.read), rest = home.notices.filter(n => !urgent.includes(n))
  useEffect(() => { const e = row.current; if (!e || !many) return; const f = () => setAt(Math.round(e.scrollLeft / (e.scrollWidth / home.children.length))); e.addEventListener('scroll', f, { passive: true }); return () => e.removeEventListener('scroll', f) }, [many, home.children.length])
  return <><header className="top"><Crest school={home.school}/><span className="top-name">{home.school.name}</span><a className="round bell" href={to('notices')} aria-label={home.unread ? t('Notifications, {n} unread', { n: home.unread }) : t('Notifications')}><Bell size={22} aria-hidden/>{home.unread > 0 && <i>{home.unread > 99 ? '99+' : home.unread}</i>}</a></header>
    <h1 className="hello">{home.name ? t('Welcome, {name}', { name: home.name }) : t('Welcome')}</h1>
    {urgent.map(n => <a key={n.id} className="urgent" href={to('notice', n.id)}><span className="urgent-top"><BellRing size={20} aria-hidden/><em>{t('Important')}</em><small>{when(n.published_at, now)}</small></span><b>{n.title}</b><span className="two">{n.body}</span>{n.students.length < home.children.length && <small>{t('For {names}', { names: namesOf(n.students, home.children) })}</small>}<span className="urgent-go">{t('View full announcement')}<ChevronRight size={18} aria-hidden/></span></a>)}
    <section aria-label={t('My children')}>{!home.children.length ? <div className="empty"><b>{t('No child is linked to your number any more')}</b><p>{t('Please ask the school office to check the mobile number in the admission record.')}</p></div>
      : <div ref={row} className={'cards' + (many ? ' many' : '')}>{home.children.map(c => <ChildCard key={c.id} child={c} list={home.children} link/>)}</div>}
      {many && <div className="pages" aria-hidden>{home.children.map((c, i) => <i key={c.id} className={i === at ? 'on' : ''}/>)}</div>}</section>
    <Suggestion home={home}/>
    <section><div className="section-head"><h2>{t('Announcements')}</h2><a className="link" href={to('notices')}>{t('See all')}</a></div>
      {rest.length ? <ul className="card list">{rest.map(n => <NoticeRow key={n.id} n={n} list={home.children} now={now}/>)}</ul> : <div className="card quiet-card"><Megaphone size={24} aria-hidden/><p>{urgent.length ? t('No other announcements at the moment.') : t('No announcements at the moment. New ones from the school appear here at once.')}</p></div>}</section></>
}
