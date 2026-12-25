import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, Eye, EyeOff, KeyRound, ScanLine } from 'lucide-react'
import { api, isOffline, messageOf, store } from '../shared/api'
import type { School } from '../shared/types'
import { Crest, Install, isApple, isInstalled, Loading, Problem } from '../shared/ui'
import Scanner from '../shared/Scanner'
import { SCHOOL } from './data'

type Known = { qr: string; school: School }
const qrIn = (text: string) => { const m = /[?&]school=([\w-]{16,80})/.exec(text); return m ? m[1] : null }
const digits = (s: string) => s.replace(/\D/g, '').slice(-10)

/** On an iPhone an app on the Home Screen does not share its memory with Safari. So its start address carries the school. */
function keepSchoolInApp(qr: string) {
  if (!isApple() || isInstalled()) return
  const o = location.origin, link = document.querySelector<HTMLLinkElement>('link[rel=manifest]')
  history.replaceState(null, '', `/parent-transport?school=${qr}`)
  if (link) link.href = 'data:application/manifest+json,' + encodeURIComponent(JSON.stringify({ name: 'School bus for parents', short_name: 'School bus', start_url: `${o}/parent-transport?school=${qr}`, scope: `${o}/parent-transport`, display: 'standalone', background_color: '#FFB627', theme_color: '#FFB627', icons: [{ src: `${o}/transport/parent-512.png`, sizes: '512x512', type: 'image/png' }] }))
}

export default function Welcome({ why, done }: { why: string; done: (token: string) => void }) {
  const [known, setKnown] = useState(() => store.get<Known>(SCHOOL)), [asked, setAsked] = useState<Known | null>(null), [qr, setQr] = useState(() => qrIn(location.search)), [scan, setScan] = useState(false), [problem, setProblem] = useState('')
  const [step, setStep] = useState<'login' | 'activate'>(known ? 'login' : 'activate')
  useEffect(() => {
    if (!qr) return
    if (known?.qr === qr) { setQr(null); keepSchoolInApp(qr); return }
    let live = true; setProblem('')
    api<{ school: School }>('school', { qr }).then(r => { if (live) { setAsked({ qr, school: r.school }); setQr(null) } }, e => { if (live) { setProblem(messageOf(e)); if (!isOffline(e)) setQr(null) } })
    return () => { live = false }
  }, [qr]) // eslint-disable-line react-hooks/exhaustive-deps
  if (qr && !problem) return <Loading label="Finding your school"/>
  if (asked) return <>
    <header className="field"><div className="wrap stack enter"><Crest school={asked.school} sub={asked.school.city}/><h1>Is this your child’s school?</h1></div></header>
    <main className="main enter"><p className="soft">School ID <b className="num" style={{ color: 'var(--ink)' }}>{asked.school.id}</b></p>
      <div className="stack-s"><button className="btn big wide" onClick={() => { store.set(SCHOOL, asked); setKnown(asked); keepSchoolInApp(asked.qr); setAsked(null); setStep('activate') }}>Yes, this is our school</button><button className="text-btn" style={{ textAlign: 'center' }} onClick={() => setAsked(null)}>No, scan another code</button></div></main></>
  if (!known || scan) return <>
    <header className="field"><div className="wrap stack"><b style={{ fontSize: 19, fontWeight: 800 }}>School bus for parents</b><RoadPicture/><div className="stack-s"><h1>See your child’s bus on the way</h1><p>Scan the QR code on the slip from your school to begin.</p></div></div></header>
    <main className="main">{why && !known && <Problem>{why}</Problem>}<Problem>{problem}</Problem>
      {scan ? <><Scanner onRead={t => { const c = qrIn(t); if (!c) return 'This is not the school’s transport code.'; setScan(false); setQr(c) }}/><button className="btn quiet" onClick={() => setScan(false)}>Cancel</button></>
        : <button className="btn big wide" onClick={() => { setProblem(''); setScan(true) }}><ScanLine size={24} aria-hidden/>Scan school code</button>}
      <Install name="School bus"/></main></>
  const other = () => { setProblem(''); setScan(true) }
  return step === 'activate' ? <Activate known={known} done={done} login={() => setStep('login')} other={other}/> : <Login known={known} why={why} done={done} activate={() => setStep('activate')} other={other}/>
}

/** The route from home to school, as the app draws it everywhere. */
const RoadPicture = () => <svg viewBox="0 0 640 230" role="img" aria-label="A bus on its way to school" style={{ display: 'block', width: '100%' }}><path d="M30 196h190q34 0 34-34v-30q0-34 34-34h180q34 0 34-28V40" fill="none" stroke="#FFC971" strokeWidth="26" strokeLinecap="round"/><path d="M30 196h190q34 0 34-34v-30q0-34 34-34h60" fill="none" stroke="#CC5803" strokeWidth="26" strokeLinecap="round"/>
  <path d="M20 128l44-38 44 38v52H20z" fill="#fff1dd"/><path d="M10 132l54-48 54 48" fill="none" stroke="#26150a" strokeWidth="10" strokeLinejoin="round" strokeLinecap="round"/><path d="M52 146h24v34H52z" fill="#26150a"/>
  <path d="M430 176V96h180v80z" fill="#fff1dd" transform="translate(6 -4)"/><path d="M480 92l46-38 46 38z" fill="#26150a"/><path d="M526 54V20h34l-8 9 8 9h-34" fill="#E2711D" stroke="#26150a" strokeWidth="5" strokeLinejoin="round"/><path d="M510 126h32v46h-32zM454 116h30v26h-30zM568 116h30v26h-30z" fill="#26150a"/>
  <g transform="translate(290 56)"><rect width="122" height="66" rx="12" fill="#FF9505" stroke="#26150a" strokeWidth="6"/><path d="M14 14h20v22H14zM42 14h20v22H42zM70 14h20v22H70zM98 14h21v22H98z" fill="#26150a"/><path d="M3 44h116v8H3z" fill="#26150a"/><circle cx="30" cy="68" r="13" fill="#26150a"/><circle cx="94" cy="68" r="13" fill="#26150a"/><circle cx="30" cy="68" r="5" fill="#fff1dd"/><circle cx="94" cy="68" r="5" fill="#fff1dd"/></g></svg>

const Phone = ({ value, set }: { value: string; set: (v: string) => void }) => <label className="label">Mobile number<input className="input num" type="tel" inputMode="tel" autoComplete="tel-national" maxLength={16} required value={value} onChange={e => set(e.target.value)}/><span className="hint">The number you gave the school at admission.</span></label>
function Password({ label, value, set, hint, fresh }: { label: string; value: string; set: (v: string) => void; hint?: string; fresh?: boolean }) {
  const [show, setShow] = useState(false)
  return <div className="label"><label htmlFor={'pw' + label}>{label}</label><span style={{ position: 'relative' }}><input id={'pw' + label} className="input" style={{ paddingRight: 60 }} type={show ? 'text' : 'password'} minLength={fresh ? 8 : undefined} maxLength={72} autoComplete={fresh ? 'new-password' : 'current-password'} required value={value} onChange={e => set(e.target.value)}/><button type="button" className="icon-btn" style={{ position: 'absolute', right: 5, top: 4, background: 'none' }} aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff size={21}/> : <Eye size={21}/>}</button></span>{hint && <span className="hint">{hint}</span>}</div>
}
export { Password }

function Activate({ known, done, login, other }: { known: Known; done: (t: string) => void; login: () => void; other: () => void }) {
  const [phone, setPhone] = useState(''), [code, setCode] = useState(''), [ok, setOk] = useState(false), [password, setPassword] = useState(''), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setProblem('')
    const who = { school_id: known.school.id, phone, code }
    try {
      if (digits(phone).length !== 10) throw new Error('Enter the 10 digits of your mobile number.')
      if (!ok) { await api('parent_check', who); setOk(true) } else done((await api<{ token: string }>('parent_activate', { ...who, password })).token)
    } catch (x) { setProblem(messageOf(x)) } finally { setBusy(false) }
  }
  const type = (v: string) => { const c = v.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8); setCode(c.length > 4 ? c.slice(0, 4) + '-' + c.slice(4) : c) }
  return <><header className="field"><div className="wrap stack"><Crest school={known.school}/><div className="stack-s"><h1>{ok ? 'Choose a password' : 'Activate your access'}</h1><p>{ok ? 'You use it with your mobile number if you ever sign in on another phone.' : 'The school checks your number and the code from your slip against its admission records.'}</p></div></div></header>
    <main className="main"><form className="stack enter" key={String(ok)} onSubmit={e => void submit(e)}>
      {ok ? <Password label="New password" value={password} set={setPassword} hint="At least 8 characters." fresh/> : <><Phone value={phone} set={setPhone}/>
        <label className="label">Activation code<input className="input code" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} required minLength={9} maxLength={9} placeholder="XXXX-XXXX" value={code} onChange={e => type(e.target.value)}/><span className="hint">It is on the slip from the school office and works once.</span></label></>}
      <Problem>{problem}</Problem>
      <button className="btn big wide" disabled={busy}>{busy ? <span className="spin"/> : ok ? 'Finish' : 'Continue'}</button>
      {ok && <button type="button" className="text-btn row" onClick={() => { setOk(false); setProblem('') }}><ArrowLeft size={19} aria-hidden/>Change number or code</button>}
    </form>{!ok && <div className="stack-s"><button className="btn quiet wide" onClick={login}><KeyRound size={20} aria-hidden/>I already have a password</button><button className="text-btn" style={{ textAlign: 'center' }} onClick={other}>Not {known.school.name}?</button></div>}</main></>
}
function Login({ known, why, done, activate, other }: { known: Known; why: string; done: (t: string) => void; activate: () => void; other: () => void }) {
  const [phone, setPhone] = useState(''), [password, setPassword] = useState(''), [problem, setProblem] = useState(why), [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setProblem(''); try { if (digits(phone).length !== 10) throw new Error('Enter the 10 digits of your mobile number.'); done((await api<{ token: string }>('parent_login', { school_id: known.school.id, phone, password })).token) } catch (x) { setProblem(messageOf(x)); setBusy(false) } }
  return <><header className="field"><div className="wrap stack"><Crest school={known.school}/><h1>Sign in</h1></div></header>
    <main className="main"><form className="stack" onSubmit={e => void submit(e)}><Phone value={phone} set={setPhone}/><Password label="Password" value={password} set={setPassword}/><Problem>{problem}</Problem><button className="btn big wide" disabled={busy}>{busy ? <span className="spin"/> : 'Sign in'}</button><p className="soft small">Forgot your password? The school office gives you a new activation code.</p></form>
      <div className="stack-s"><button className="btn quiet wide" onClick={activate}>I have an activation code</button><button className="text-btn" style={{ textAlign: 'center' }} onClick={other}>Not {known.school.name}?</button></div></main></>
}
