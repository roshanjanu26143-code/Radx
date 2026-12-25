import { useEffect, useState } from 'react'
import { BusFront, ClipboardCheck, FileDown, Megaphone } from 'lucide-react'
import { say } from '../../supabase/functions/_shared/parent/messages.ts'
import { messageOf } from '../transport2/shared/api'
import { useNow } from '../transport2/shared/ui'
import { ask, useAsk, type Child, type Feed, type Notice } from './data'
import { languageNow, t, when } from './i18n'
import { namesOf, NoticeRow } from './Home'
import { Head, Stale, to, Wait } from './parts'

export function Notices({ list, refresh }: { list: Child[]; refresh: () => void }) {
  const { data, problem, offline, load } = useAsk<Feed>('portal_feed', {}, 60_000), [tab, setTab] = useState<'notices' | 'events'>('notices'), now = useNow(30_000)
  useEffect(() => { if (data) refresh() }, [data]) // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = data ? { notices: data.notices.filter(n => !n.read).length, events: data.events.filter(n => !n.read).length } : null
  return <><Head title={t('Notifications')} back={to('home')} label={t('Back to Home')}/>
    <div className="seg" role="tablist">{([['notices', t('Announcements')], ['events', t('Bus and results')]] as const).map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{label}{fresh && fresh[k] > 0 && <i>{fresh[k]}</i>}</button>)}</div>
    {!data ? <Wait problem={problem} offline={offline} retry={load}/> : <><Stale on={offline}/>{tab === 'notices'
      ? data.notices.length ? <ul className="card list enter" key="n">{data.notices.map(n => <NoticeRow key={n.id} n={n} list={list} now={now}/>)}</ul> : <div className="empty"><Megaphone size={30} aria-hidden/><b>{t('No announcements yet')}</b><p>{t('Everything the school sends to you stays here.')}</p></div>
      : data.events.length ? <ul className="card list enter" key="e">{data.events.map(e => { const w = say(languageNow(), e.kind, e.data) || e, Icon = e.kind === 'results' ? ClipboardCheck : BusFront; return <li key={e.id} className={'line-row notice' + (e.read ? '' : ' new')}><span className="notice-mark" aria-hidden><Icon size={20}/></span><span>{!e.read && <span className="notice-tags"><em className="unread">{t('New')}</em></span>}<b>{w.title}</b><span>{w.body}</span><small>{when(e.at, now)}{e.kind !== 'results' && namesOf(e.students, list) && ' · ' + namesOf(e.students, list)}</small></span></li> })}</ul>
        : <div className="empty"><BusFront size={30} aria-hidden/><b>{t('Nothing here yet')}</b><p>{t('News about the bus and about shared results is kept here.')}</p></div>}</>}</>
}

export function NoticePage({ id, list, refresh }: { id: string; list: Child[]; refresh: () => void }) {
  const [notice, setNotice] = useState<Notice | null>(null), [problem, setProblem] = useState(''), [turn, setTurn] = useState(0), now = useNow(60_000)
  useEffect(() => { let live = true; setNotice(null); setProblem(''); ask<Notice>('portal_notice', { id }).then(n => { if (live) { setNotice(n); refresh() } }, e => { if (live) setProblem(messageOf(e)) }); return () => { live = false } }, [id, turn]) // eslint-disable-line react-hooks/exhaustive-deps
  return <><Head title={t('Announcement')} back={to('home')} label={t('Back to Home')}/>
    {!notice ? <Wait problem={problem} offline={false} retry={() => setTurn(turn + 1)}/> : <article className="card article enter">
      <p className="notice-tags">{notice.priority === 'important' ? <em>{t('Important')}</em> : <span className="chip">{t('General')}</span>}{notice.circular && <span className="chip">{t('Circular')}</span>}</p>
      <h2 dir="auto">{notice.title}</h2><p className="soft small">{when(notice.published_at, now)}{namesOf(notice.students, list) && ' · ' + t('For {names}', { names: namesOf(notice.students, list) })}</p>
      <p className="body" dir="auto">{notice.body}</p>
      {notice.files.length > 0 && <div className="files"><h3>{t('Documents')}</h3>{notice.files.map((f, i) => f.url ? <a key={i} className="btn quiet" href={f.url} target="_blank" rel="noreferrer"><FileDown size={20} aria-hidden/><span>{f.name}</span></a> : <p key={i} className="soft">{f.name}: {t('This document cannot be opened at the moment.')}</p>)}</div>}</article>}</>
}
