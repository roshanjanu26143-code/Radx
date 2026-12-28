import { useCallback, useEffect, useRef, useState } from 'react'
import { BusFront, CircleUserRound, ClipboardList, House, Volume2, X } from 'lucide-react'
import { ApiError, isOffline, messageOf, store } from '../transport2/shared/api'
import { started, updatesFor } from '../transport2/shared/update'
import UpdateNotice from '../transport2/shared/UpdateNotice'
import Account from './Account'
import Activate from './Activate'
import Bus from './Bus'
import { ask, CHILD, dropPush, forget, keepPush, LANGUAGE, SESSION, signals, useAsk, type Gate, type Home as HomeData } from './data'
import GroupPage from './Groups'
import Home from './Home'
import { languageNow, setLanguage, t, type Language } from './i18n'
import { LockScreen } from './Lock'
import { NoticePage, Notices } from './Notices'
import { Problem, Spinner, Stale, to, useRoute, Wait, type Route } from './parts'
import Report, { Profile } from './Report'
import { useVoice } from './voice'

/** Starting again would interrupt somebody who is typing. */
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')
const phoneLanguage = (): Language => { const l = navigator.language.slice(0, 2); return l === 'ta' || l === 'te' ? l : 'en' }
setLanguage(store.get<Language>(LANGUAGE) || phoneLanguage())

export default function App() {
  const [signed, setSigned] = useState(() => !!store.get(SESSION)), [why, setWhy] = useState(''), [, draw] = useState(0)
  useEffect(started, [])
  const speak = useCallback((l: Language) => { setLanguage(l); store.set(LANGUAGE, l); draw(n => n + 1) }, [])
  useEffect(() => {
    const out = (e: globalThis.Event) => { if (!store.get(SESSION)) return; store.set(SESSION, null); store.set(CHILD, null); store.set('parent-closed', null); void dropPush(); if (location.hash) history.replaceState(null, '', location.pathname + location.search); setWhy((e as CustomEvent<string>).detail); setSigned(false) }
    signals.addEventListener('out', out); return () => signals.removeEventListener('out', out)
  }, [])
  // a tapped notification opens its page in the portal that is already open
  useEffect(() => { const f = (e: MessageEvent) => { if (typeof e.data?.go === 'string' && e.data.go.startsWith('#')) location.hash = e.data.go }; navigator.serviceWorker?.addEventListener('message', f); return () => navigator.serviceWorker?.removeEventListener('message', f) }, [])
  return signed ? <Guard speak={speak}/> : <Activate why={why} speak={speak} done={() => { setWhy(''); setSigned(true) }}/>
}

/** Asks the server about the lock first. With a PIN the portal always starts locked. */
function Guard({ speak }: { speak: (l: Language) => void }) {
  const [gate, setGate] = useState<Gate | null>(null), [problem, setProblem] = useState(''), [offline, setOffline] = useState(false), [open, setOpen] = useState(false), first = useRef(true)
  const look = useCallback(async () => {
    setProblem('')
    try {
      const g = await ask<Gate>('portal_gate')
      if (g.pin && first.current && !g.locked) { await ask('portal_lock'); g.locked = true }
      first.current = false; setGate(g); setOpen(!g.locked)
    } catch (e) { if (!(e instanceof ApiError && e.status === 401)) { setOffline(isOffline(e)); setProblem(messageOf(e)) } }
  }, [])
  useEffect(() => { void look(); const f = () => { setOpen(false); void look() }; signals.addEventListener('lock', f); return () => signals.removeEventListener('lock', f) }, [look])
  const unlocked = useCallback(() => setOpen(true), [])
  if (!gate) return problem ? <main className="page"><Wait problem={problem} offline={offline} retry={() => void look()}/></main> : <Spinner label={t('Opening the portal')}/>
  if (!open) return <LockScreen key={String(gate.locked)} gate={gate} open={unlocked}/>
  return <Portal speak={speak} lock={async out => { await ask('portal_lock', { sign_out: out }); setOpen(false); setGate({ ...gate, pin: true, locked: true, signed_out: out, passkey: gate.passkey }); void look() }}/>
}

/** Locks after the chosen time without a touch, and when the parent comes back after it. The server keeps the same time itself. */
function useIdleLock(on: boolean, minutes: number, lock: () => void) {
  const run = useRef(lock); run.current = lock
  useEffect(() => {
    if (!on) return
    let last = Date.now(), left = 0
    const touch = () => { last = Date.now() }, limit = minutes * 60_000
    const seen = () => { if (document.hidden) left = Date.now(); else if (left && Date.now() - left >= limit) run.current(); else touch() }
    const timer = setInterval(() => { if (!document.hidden && Date.now() - last >= Math.max(limit, 60_000)) run.current() }, 5000)
    for (const e of ['pointerdown', 'keydown', 'scroll']) addEventListener(e, touch, { passive: true })
    document.addEventListener('visibilitychange', seen)
    return () => { clearInterval(timer); for (const e of ['pointerdown', 'keydown', 'scroll']) removeEventListener(e, touch); document.removeEventListener('visibilitychange', seen) }
  }, [on, minutes])
}

const TABS = [['home', 'Home', House], ['bus', 'Bus', BusFront], ['report', 'Report', ClipboardList], ['account', 'Account', CircleUserRound]] as const
const tabOf = (p: Route['page']) => p === 'child' || p === 'group' || p === 'notice' || p === 'notices' ? 'home' : p

function Portal({ speak, lock }: { speak: (l: Language) => void; lock: (signOut: boolean) => Promise<void> }) {
  useEffect(() => updatesFor(store.get<string>(SESSION)), [])
  useEffect(() => forget, [])   // locked or signed out: nothing about the children stays behind
  const { data: home, problem, offline, load } = useAsk<HomeData>('portal_home', {}, 30_000), route = useRoute(), [chosen, setChosen] = useState(() => store.get<string>(CHILD)), told = useRef(false), voice = useVoice(home, route.page === 'bus')
  // the language chosen on another phone comes along once; after that this phone decides
  useEffect(() => { if (home && !told.current) { told.current = true; if (!store.get(LANGUAGE) && home.language !== languageNow()) speak(home.language) } }, [home, speak])
  const looked = useRef(false)
  useEffect(() => { if (home && !looked.current) { looked.current = true; void keepPush(home).then(done => { if (done) void load() }).catch(() => undefined) } }, [home, load])
  useIdleLock(!!home?.device.pin, home?.device.minutes ?? 5, () => void lock(false).catch(() => undefined))
  const choose = (id: string) => { setChosen(id); store.set(CHILD, id) }, tab = tabOf(route.page)
  // only children that the server has just named can be opened
  const named = route.page === 'child' || route.page === 'group', child = home?.children.find(c => c.id === (named ? route.id : chosen)) || (named ? undefined : home?.children[0])
  const opened = named ? child?.id : undefined
  useEffect(() => { if (opened) { setChosen(opened); store.set(CHILD, opened) } }, [opened])
  const page = !home ? null : route.page === 'home' ? <Home home={home} choose={choose}/> : route.page === 'account' ? <Account home={home} load={load} speak={speak} lockNow={lock}/> : route.page === 'notices' ? <Notices list={home.children} refresh={load}/> : route.page === 'notice' ? <NoticePage id={route.id} list={home.children} refresh={load}/>
    : !child ? <div className="empty"><b>{named ? t('This child is not linked to your number') : t('No child is linked to your number any more')}</b><a className="btn quiet" href={to('home')}>{t('Back to Home')}</a></div> : route.page === 'group' ? <GroupPage key={child.id} child={child}/> : route.page === 'child' ? <Profile key={child.id} home={home} child={child}/> : route.page === 'bus' ? <Bus home={home} child={child} choose={choose}/> : <Report home={home} child={child} choose={choose}/>
  return <><main className={'page ' + route.page} key={route.page + (named || route.page === 'notice' ? route.id : '')}>{page ? <>{offline && route.page !== 'bus' && <Stale on/>}{!offline && problem && <Problem>{t(problem)}</Problem>}{page}</> : <Wait problem={problem} offline={offline} retry={load}/>}</main>
    <nav className="tabs" aria-label={t('Main menu')} style={{ '--at': TABS.findIndex(x => x[0] === tab) } as React.CSSProperties}><span className="tab-mark" aria-hidden/>{TABS.map(([k, label, Icon]) => <a key={k} href={to(k)} aria-current={tab === k ? 'page' : undefined}><Icon size={24} strokeWidth={tab === k ? 2.4 : 2} aria-hidden/><span>{t(label)}</span>{k === 'home' && !!home?.unread && tab !== 'home' && <i aria-hidden/>}</a>)}</nav><UpdateNotice t={t} quiet={() => !typing()}/>
    {voice.waiting && <div className="speak-now" role="alert"><button onClick={voice.play}><Volume2 size={24} aria-hidden/><span><b>{t('Tap to hear the announcement')}</b><small>{voice.waiting}</small></span></button><button className="round" aria-label={t('Close')} onClick={voice.drop}><X size={18}/></button></div>}</>
}
