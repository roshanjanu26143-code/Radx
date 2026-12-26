import { useState } from 'react'
import { Check, ChevronRight, GraduationCap } from 'lucide-react'
import { messageOf } from '../transport2/shared/api'
import { ask, useAsk, type Child } from './data'
import { classOf, day, standardName, t } from './i18n'
import { Head, Problem, Stale, to, Wait } from './parts'

type Group = { id: string; name: string; code: string; description: string | null; subjects: string[]; min_overall: number | null; min_subjects: { subject: string; min: number }[]; capacity: number; free: number; open: boolean; eligible: { status: 'eligible' | 'not_eligible' | 'unknown'; reasons: { subject?: string; need: number; has: number }[] } }
type View = { now: string; on: boolean; open: boolean; until: string | null; to: string; year: string; status: string; group: string | null; section: string | null; message: string | null; change: string | null; waiting: number | null; groups: Group[] }
const useGroups = (student: string) => useAsk<View>('portal_groups', { student })

function state(v: View) {
  switch (v.status) {
    case 'group_submitted': return t('Sent to the school')
    case 'group_review': return t('The school is checking it')
    case 'group_approved': return t('Approved')
    case 'waitlisted': return v.waiting ? t('On the waiting list, number {n}', { n: v.waiting }) : t('On the waiting list')
    case 'rejected': return t('Not accepted. Please choose another group.')
    default: return t('Not chosen yet')
  }
}
/** The way in from the page of a child. It is there only while the school has a group selection for this child. */
export function GroupLink({ child }: { child: Child }) {
  const { data: v } = useGroups(child.id)
  return v?.on ? <a className="card group-link" href={to('group', child.id)}><GraduationCap size={26} aria-hidden/><span><b>{t('Group selection')}</b><small>{state(v)}</small></span><ChevronRight size={22} aria-hidden/></a> : null
}

export default function GroupPage({ child }: { child: Child }) {
  const { data: v, problem, offline, load } = useGroups(child.id), [picked, setPicked] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [failed, setFailed] = useState(''), [done, setDone] = useState('')
  const head = <Head title={t('Group selection')} back={to('child', child.id)} label={t('Back')}/>
  if (!v) return <>{head}<Wait problem={problem} offline={offline} retry={load}/></>
  if (!v.on) return <>{head}<div className="empty"><GraduationCap size={30} aria-hidden/><b>{t('There is no group selection now')}</b><p>{t('The school opens it when groups can be chosen.')}</p></div></>
  const own = v.groups.find(g => g.id === v.group), wish = v.groups.find(g => g.id === v.change), working = v.status === 'group_review' || v.status === 'waitlisted', chosen = v.groups.find(g => g.id === picked)
  const send = async () => {
    setBusy(true); setFailed(''); setDone('')
    try { const r = await ask<{ result: string }>('portal_group_select', { student: child.id, group: picked, note }); setDone(r.result === 'change_requested' ? t('Your request was sent. The school decides about the change.') : r.result === 'withdrawn' ? t('Your request was taken back.') : t('Your choice was sent to the school.')); setPicked(''); setNote(''); await load(); scrollTo({ top: 0, behavior: 'smooth' }) }
    catch (e) { setFailed(t(messageOf(e))) } finally { setBusy(false) }
  }
  return <>{head}<div className="stack-l enter"><Stale on={offline}/><div className="who"><b>{child.name}</b><span className="soft">{classOf(child)}</span></div>
    <div className="soft">{t('Groups for {standard}, {year}', { standard: standardName(v.to), year: v.year })}</div>
    {done && <div className="note" role="status"><Check size={20} aria-hidden/><div>{done}</div></div>}
    <section className="card pad" aria-label={t('Status')}><div><small className="soft">{t('Status')}</small><h2>{state(v)}</h2></div>{own && <p>{t('Your choice')}: <b>{own.name}</b>{v.section ? ' · ' + t('Section') + ' ' + v.section : ''}</p>}{wish && <p>{t('You asked to change to {group}.', { group: wish.name })}</p>}{v.message && <div className="note warn"><div>{v.message}</div></div>}
      {v.open ? <p className="soft">{v.until ? t('You can choose until {day}. The school approves every choice.', { day: day(v.until) }) : t('The school approves every choice.')}</p> : v.status !== 'group_approved' && <p className="soft">{t('Choosing is closed. Please contact the school office.')}</p>}</section>
    <Problem>{failed}</Problem>
    <div className="hs-groups" role={v.open ? 'radiogroup' : undefined} aria-label={t('Groups')}>{v.groups.map(g => { const mine = g.id === v.group, can = v.open && g.open && (!mine || !!v.change || v.status === 'rejected')
      return <label key={g.id} className={'card pad hs-group' + (picked === g.id ? ' on' : '')}><span className="group-top">{can && <input type="radio" name="group" value={g.id} checked={picked === g.id} onChange={() => { setPicked(g.id); setFailed('') }}/>}<b>{g.name}</b>{mine && <span className="verdict">{t('Your choice')}</span>}</span>
        <span>{g.subjects.join(', ')}</span>{g.description && <span className="soft">{g.description}</span>}
        <span className="group-facts"><span className={'verdict ' + (g.free ? 'good' : 'bad')}>{g.free ? t('{n} of {all} seats free', { n: g.free, all: g.capacity }) : t('All seats taken')}</span>{(g.min_overall !== null || g.min_subjects.length > 0) && <span className={'verdict ' + (g.eligible.status === 'eligible' ? 'good' : g.eligible.status === 'not_eligible' ? 'bad' : '')}>{g.eligible.status === 'eligible' ? t('Requirements met') : g.eligible.status === 'not_eligible' ? t('Requirements not met') : t('The school checks the marks')}</span>}</span>
        {(g.min_overall !== null || g.min_subjects.length > 0) && <small className="soft">{t('Needed')}: {[g.min_overall !== null && t('{n}% overall', { n: g.min_overall }), ...g.min_subjects.map(m => m.subject + ' ' + m.min + '%')].filter(Boolean).join(', ')}</small>}</label> })}</div>
    {v.open && <section className="card pad">{chosen && !chosen.free && <div className="note warn"><div>{t('All seats of this group are taken. You can still ask for it and may be put on the waiting list.')}</div></div>}<label className="field"><span>{t('Message to the school (optional)')}</span><input value={note} maxLength={300} onChange={e => setNote(e.target.value)}/></label><button className="btn wide big" disabled={!picked || busy} onClick={() => void send()}>{busy && <span className="spin"/>}{working ? t('Ask for this change') : t('Send my choice')}</button></section>}</div></>
}
