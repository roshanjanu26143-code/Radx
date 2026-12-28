import { useEffect, useState, type FormEvent } from 'react'
import { Check, ChevronRight, Languages, ScanLine, Smartphone } from 'lucide-react'
import { api, isOffline, messageOf, store } from '../transport2/shared/api'
import Scanner from '../transport2/shared/Scanner'
import type { School } from '../transport2/shared/types'
import { Dialog, isApple, isInstalled, useInstall } from '../transport2/shared/ui'
import { ask, deviceName, NAME, SCHOOL, SESSION, type Home } from './data'
import { classOf, languageNow, LANGUAGES, t, type Language } from './i18n'
import { colourOf, Crest, Photo, Problem, Spinner } from './parts'

type Known = { qr: string; school: School }
const qrIn = (text: string) => /[?&]school=([\w-]{16,80})/.exec(text)?.[1] ?? null
const digits = (s: string) => s.replace(/\D/g, '').slice(-10)

/** On an iPhone an app on the Home Screen does not share its memory with Safari. So its start address carries the school. */
function keepSchoolInApp(qr: string) {
  if (!isApple() || isInstalled()) return
  const o = location.origin, link = document.querySelector<HTMLLinkElement>('link[rel=manifest]')
  history.replaceState(null, '', `/parent/?school=${qr}`)
  if (link) link.href = 'data:application/manifest+json,' + encodeURIComponent(JSON.stringify({ name: NAME, short_name: 'Parent Portal', start_url: `${o}/parent/?school=${qr}`, scope: `${o}/parent/`, display: 'standalone', background_color: '#14171A', theme_color: '#14171A', icons: [{ src: `${o}/transport/portal-512.png`, sizes: '512x512', type: 'image/png' }] }))
}
export function InstallOffer() {
  const how = useInstall()
  if (typeof how === 'function') return <button className="btn quiet wide" onClick={() => void how()}><Smartphone size={20} aria-hidden/>{t('Install on this phone')}</button>
  if (how === 'share') return <div className="note"><Smartphone size={20} aria-hidden/><div>{t('To install the portal, open the Share menu in Safari and choose “Add to Home Screen”.')}</div></div>
  return null
}
const Steps = ({ at }: { at: 1 | 2 | 3 }) => <ol className="steps" aria-label={t('Step {n} of 3', { n: at })}>{[t('School'), t('Mobile number'), t('Access code')].map((s, i) => <li key={s} className={i + 1 < at ? 'done' : i + 1 === at ? 'now' : ''}><i>{i + 1 < at ? <Check size={13} strokeWidth={4}/> : i + 1}</i>{s}</li>)}</ol>

export default function Activate({ why, done, speak }: { why: string; done: () => void; speak: (l: Language) => void }) {
  const [known, setKnown] = useState(() => store.get<Known>(SCHOOL)), [found, setFound] = useState<Known | null>(null), [qr, setQr] = useState(() => qrIn(location.search)), [scan, setScan] = useState(false), [problem, setProblem] = useState(why)
  const [step, setStep] = useState<2 | 3>(2), [phone, setPhone] = useState(''), [code, setCode] = useState(''), [busy, setBusy] = useState(false), [family, setFamily] = useState<Home | null>(null), [lost, setLost] = useState(false), [asked, setAsked] = useState(false)
  useEffect(() => {
    if (!qr) return
    if (known?.qr === qr) { setQr(null); keepSchoolInApp(qr); return }
    let live = true
    api<{ school: School }>('school', { qr }).then(r => { if (live) { setFound({ qr, school: r.school }); setQr(null); setProblem('') } }, e => { if (live) { setProblem(messageOf(e)); if (!isOffline(e)) setQr(null) } })
    return () => { live = false }
  }, [qr]) // eslint-disable-line react-hooks/exhaustive-deps

  const top = <><p className="app-name"><img src="/transport/portal-192.png" alt="" width="44" height="44"/>{NAME}</p><div className="speak" role="radiogroup" aria-label={t('Language')}><Languages size={18} aria-hidden/>{LANGUAGES.map(([k, name]) => <button key={k} role="radio" aria-checked={languageNow() === k} lang={k} onClick={() => speak(k)}>{name}</button>)}</div></>
  if (family) return <main className="welcome enter"><div className="win"><span className="tick"><Check size={44} strokeWidth={3.5} aria-hidden/></span><Crest school={family.school} size={56}/><h1>{t('This phone is activated')}</h1><p>{family.school.name}</p></div>
    <ul className="card list found">{family.children.map((c, i) => <li key={c.id} className="line-row" style={{ animationDelay: .35 + i * .12 + 's' }}><Photo child={c} colour={colourOf(family.children, c.id)} size={48}/><span><b>{c.name}</b><small>{classOf(c)}</small></span></li>)}</ul>
    <button className="btn big wide" onClick={done}>{t('Open the portal')}</button><InstallOffer/></main>
  if (qr && !problem) return <Spinner label={t('Finding your school')}/>
  if (found) return <main className="welcome enter">{top}<Steps at={1}/><h1>{t('Is this your child’s school?')}</h1>
    <div className="card school-card"><Crest school={found.school} size={84}/><b>{found.school.name}</b>{found.school.city && <span className="soft">{found.school.city}</span>}<span className="soft">{t('School ID')} <b className="num">{found.school.id}</b></span></div>
    <div className="stack"><button className="btn big wide" onClick={() => { store.set(SCHOOL, found); setKnown(found); keepSchoolInApp(found.qr); setFound(null); setStep(2); setProblem('') }}>{t('Yes, continue')}</button><button className="btn quiet wide" onClick={() => { setFound(null); setScan(true) }}>{t('No, scan another code')}</button></div></main>
  if (!known || scan) return <main className="welcome enter">{top}<Steps at={1}/><h1>{t('Your child’s school, on your phone')}</h1><p className="soft">{t('Scan the QR code of your school. It is on the slip from the office and on the school’s notice board.')}</p><Problem>{problem && t(problem)}</Problem>
    {scan ? <><Scanner say={t} onRead={x => { const c = qrIn(x); if (!c) return 'This is not the parent portal code of a school.'; setProblem(''); setScan(false); setQr(c) }}/><button className="btn quiet wide" onClick={() => setScan(false)}>{t('Cancel')}</button></> : <><div className="qr-art" aria-hidden><QrArt/></div><button className="btn big wide" onClick={() => { setProblem(''); setScan(true) }}><ScanLine size={22} aria-hidden/>{t('Scan the school code')}</button><InstallOffer/></>}</main>

  const send = async (e: FormEvent) => {
    e.preventDefault(); setProblem('')
    if (digits(phone).length !== 10) { setStep(2); setProblem('Enter the 10 digits of your mobile number.'); return }
    if (step === 2) { setStep(3); return }
    setBusy(true)
    try {
      const { token } = await api<{ token: string }>('parent_activate', { school_id: known.school.id, phone, code, device: deviceName(), language: languageNow() })
      store.set(SESSION, token); setFamily(await ask<Home>('portal_home'))
    } catch (x) { if (store.get(SESSION)) done(); else setProblem(messageOf(x)) } finally { setBusy(false) }
  }
  const type = (v: string) => { const c = v.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8); setProblem(''); setCode(c.length > 4 ? c.slice(0, 4) + '-' + c.slice(4) : c) }
  const help = async () => { setBusy(true); setProblem(''); try { if (digits(phone).length !== 10) throw new Error('Enter the 10 digits of your mobile number.'); await api('parent_ask', { school_id: known.school.id, phone }); setAsked(true) } catch (x) { setProblem(messageOf(x)); setLost(false) } finally { setBusy(false) } }
  return <main className="welcome enter">{top}<div className="lock-school"><Crest school={known.school}/><b>{known.school.name}</b></div><Steps at={step}/>
    <form className="stack enter" key={step} onSubmit={e => void send(e)}>
      {step === 2 ? <><h1>{t('Your mobile number')}</h1><label className="field">{t('Mobile number')}<input className="num" type="tel" inputMode="tel" autoComplete="tel-national" maxLength={16} required autoFocus value={phone} onChange={e => { setPhone(e.target.value); setProblem('') }}/><small>{t('The number you gave the school at admission. All your children at this school are found with it.')}</small></label></>
        : <><h1>{t('Your access code')}</h1><label className="field">{t('Access code')}<input className="code" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} required minLength={9} maxLength={9} placeholder="XXXX-XXXX" autoFocus value={code} onChange={e => type(e.target.value)}/><small>{t('The school office gives it to you. It activates one phone and works once.')}</small></label></>}
      <Problem>{problem && t(problem)}</Problem>
      <button className="btn big wide" disabled={busy}>{busy ? <><span className="spin"/>{t('Checking')}</> : <>{step === 2 ? t('Continue') : t('Activate this phone')}<ChevronRight size={22} aria-hidden/></>}</button>
      {step === 3 && <button type="button" className="link" onClick={() => { setProblem(''); setStep(2) }}>{t('Change the mobile number')}</button>}
      <button type="button" className="link" onClick={() => { setAsked(false); setLost(true) }}>{t('No code, or a new phone?')}</button>
      <button type="button" className="link" onClick={() => { setProblem(''); setScan(true) }}>{t('Another school')}</button>
    </form>
    <Dialog open={lost} onClose={() => setLost(false)} label={t('No code, or a new phone?')}><div className="stack"><h2>{asked ? t('The school office has been asked') : t('Get a new access code')}</h2>
      {asked ? <><p>{t('If this number is in the admission records, the office now sees your request. Please collect the new code from them.')}</p><button className="btn" onClick={() => setLost(false)}>{t('Close')}</button></>
        : <><p>{t('Only the school can give you a code. It switches off the portal on your old phone as soon as you use it here.')}</p><label className="field">{t('Mobile number')}<input className="num" type="tel" inputMode="tel" maxLength={16} value={phone} onChange={e => { setPhone(e.target.value); setProblem('') }}/></label><button className="btn" disabled={busy} onClick={() => void help()}>{busy ? <span className="spin"/> : t('Ask the office for a code')}</button><button className="btn quiet" onClick={() => setLost(false)}>{t('Cancel')}</button></>}</div></Dialog></main>
}

/** A parent and a child drawn from the pieces of a QR code. */
const QrArt = () => <svg viewBox="0 0 240 150"><g fill="none" stroke="var(--ink)" strokeWidth="9"><rect x="24" y="20" width="46" height="46" rx="12"/><rect x="170" y="20" width="46" height="46" rx="12"/><rect x="24" y="92" width="38" height="38" rx="10"/></g><g fill="var(--ink)"><rect x="39" y="35" width="16" height="16" rx="4"/><rect x="185" y="35" width="16" height="16" rx="4"/><rect x="37" y="105" width="12" height="12" rx="3"/><rect x="172" y="84" width="14" height="14" rx="4"/><rect x="202" y="98" width="14" height="14" rx="4"/><rect x="180" y="116" width="14" height="14" rx="4"/></g><circle cx="106" cy="50" r="18" fill="#D97706"/><path d="M78 130V104a28 28 0 0 1 56 0v26z" fill="#D97706"/><circle cx="142" cy="88" r="12" fill="#FBBF24"/><path d="M122 130v-8a20 20 0 0 1 40 0v8z" fill="#FBBF24"/></svg>
