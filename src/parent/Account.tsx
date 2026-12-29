import { useEffect, useRef, useState } from 'react'
import { AppVersion } from '../transport2/shared/UpdateNotice'
import { ChevronRight, Fingerprint, KeyRound, LogOut, Moon, Smartphone, SmartphoneNfc, Sun, Timer, Volume2 } from 'lucide-react'
import { messageOf } from '../transport2/shared/api'
import { Dialog, isApple, isInstalled, setTheme, theme, type Theme } from '../transport2/shared/ui'
import { InstallOffer } from './Activate'
import { ask, dropPush, NAME, pushAllowed, pushBlocked, pushHello, pushOff, pushOn, pushWorks, signals, type Home, type Notify, type Said } from './data'
import { classOf, day, languageNow, LANGUAGES, t, type Language } from './i18n'
import { addBiometrics, biometricsHere, PinPad, PinSetup } from './Lock'
import { colourOf, Head, Photo, Problem, Switch } from './parts'
import { hasPhoneVoice, hush, keepVoice, phoneVoice, setPhoneVoice, tell, voiceLanguage, voiceWorks } from './voice'
import { hasClips } from './clip-rules'
import { allowClips } from './clips'

/** The way to the permission on this kind of phone, step by step. */
const howToAllow = () => isApple() ? [t('Open Settings on the iPhone and tap Notifications.'), t('Choose {name}.', { name: 'Parent Portal' }), t('Switch on “Allow Notifications” and come back here.')]
  : isInstalled() ? [t('Hold your finger on the icon of the portal and tap “App info”.'), t('Tap “Notifications” and allow them.'), t('Come back here. Notifications switch on by themselves.')]
  : [t('Tap the sign to the left of the web address at the top.'), t('Tap “Permissions” or “Site settings”, then “Notifications”, and allow them.'), t('If they stay blocked, open Settings of the phone, Apps, your browser, Notifications, and allow them there too.'), t('Come back here. Notifications switch on by themselves.')]

type Open = 'pin' | 'lock' | 'lock-off' | 'sign-out' | 'sign-out-pin' | 'device' | 'blocked' | null
const MINUTES = [0, 1, 5, 15, 30]

export default function Account({ home, load, speak, lockNow }: { home: Home; load: () => Promise<void>; speak: (l: Language) => void; lockNow: (signOut: boolean) => Promise<void> }) {
  const [open, setOpen] = useState<Open>(null), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false), [look, setLook] = useState<Theme>(theme()), [bio, setBio] = useState(false), [wish, setWish] = useState<Partial<Notify>>({})
  useEffect(() => { void biometricsHere().then(setBio) }, [])
  const act = async (f: () => Promise<unknown>) => { setBusy(true); setProblem(''); try { await f(); await load(); return true } catch (e) { setProblem(messageOf(e)); return false } finally { setBusy(false) } }
  const notify = { ...home.notify, ...wish }, [turning, setTurning] = useState<boolean | null>(null), [pushProblem, setPushProblem] = useState(''), [, redraw] = useState(0), saved = home.push && notify.all && pushAllowed(), on = turning ?? saved, blocked = pushBlocked(), noPush = !pushWorks()
  // the switch moves with the tap and says what it waits for
  const master = async (v: boolean) => {
    if (turning !== null) return
    if (v && pushBlocked()) { setOpen('blocked'); return }
    setTurning(v); setPushProblem('')
    try { await (v ? pushOn() : pushOff()); await load(); if (v) void pushHello(t('Notifications are on'), t('This is how messages from the school will arrive.')) }
    catch (e) { if (v && pushBlocked()) setOpen('blocked'); else setPushProblem(messageOf(e)) } finally { setTurning(null) }
  }
  // back from the settings of the phone: a permission given there is used at once
  const back = useRef(() => {}); back.current = () => { redraw(n => n + 1); if (open === 'blocked' && pushAllowed()) { setOpen(null); void master(true) } }
  useEffect(() => { const f = () => { if (!document.hidden) back.current() }; document.addEventListener('visibilitychange', f); addEventListener('focus', f); return () => { document.removeEventListener('visibilitychange', f); removeEventListener('focus', f) } }, [])
  const pick = (k: keyof Notify) => (v: boolean) => { setWish({ ...wish, [k]: v }); void act(() => ask('portal_prefs', { notify: { [k]: v } })).then(() => setWish({})) }
  const why = turning !== null ? (turning ? t('Switching on. If the phone asks, choose “Allow”.') : t('Switching off')) : noPush ? (isApple() && !isInstalled() ? t('On an iPhone, notifications work after the portal is added to the Home Screen.') : t('This browser cannot receive notifications. Everything still appears in the portal.'))
    : blocked ? t('This phone blocks notifications at the moment. Tap here to see how to allow them.') : t('Your phone asks for permission once. Messages arrive even when the portal is closed.')
  const d = home.device
  return <><Head title={t('Account')}/><Problem>{problem && t(problem)}</Problem>
    <section className="card person"><span className="photo me" aria-hidden>{(home.name || home.phone.slice(-2)).slice(0, 1).toUpperCase()}</span><div><b>{home.name || t('Parent')}</b><span className="num soft">{home.phone.replace(/^(\+91)(\d{5})(\d{5})$/, '$1 $2 $3')}</span></div></section>

    <section><h2 className="group">{t('Notifications')}</h2><div className="card list"><Switch on={on} set={v => void master(v)} disabled={noPush} busy={turning !== null} label={t('Allow notifications')} text={why}/>{pushProblem && <div className="line-row"><Problem>{t(pushProblem)}</Problem></div>}
      <Switch on={on && notify.announcements} disabled={!on} set={pick('announcements')} label={t('School announcements')}/><Switch on={on && notify.bus} disabled={!on} set={pick('bus')} label={t('Bus')} text={t('Start, near your stop, reached, delay and end of the trip')}/>
      <Switch on={on && notify.academic} disabled={!on} set={pick('academic')} label={t('Results')}/><Switch on={on && notify.important} disabled={!on} set={pick('important')} label={t('Important alerts')} text={t('Announcements that the school marks as important')}/></div></section>

    <Voice on={!!notify.voice} set={pick('voice')} bus={home.children.some(c => c.bus)}/>
    <section><h2 className="group">{t('Appearance')}</h2><div className="seg" role="radiogroup" aria-label={t('Appearance')}>{([['light', t('Light'), Sun], ['dark', t('Dark'), Moon], ['auto', t('System'), Smartphone]] as const).map(([k, label, Icon]) => <button key={k} role="radio" aria-checked={look === k} onClick={() => { setLook(k); setTheme(k) }}><Icon size={18} aria-hidden/>{label}</button>)}</div></section>
    <section><h2 className="group">{t('Language')}</h2><div className="seg" role="radiogroup" aria-label={t('Language')}>{LANGUAGES.map(([k, name]) => <button key={k} role="radio" lang={k} aria-checked={languageNow() === k} onClick={() => { speak(k); void act(() => ask('portal_prefs', { language: k })) }}>{name}</button>)}</div></section>

    <section><h2 className="group">{t('Security')}</h2><div className="card list">
      <Switch on={d.pin} disabled={busy} set={v => { setProblem(''); setOpen(v ? 'lock' : 'lock-off') }} label={t('Screen lock')} text={t('The portal asks for your PIN when you come back to it.')}/>
      {d.pin && <>{bio && <Switch on={d.passkey} disabled={busy} set={v => void act(() => v ? addBiometrics() : ask('passkey_off'))} label={t('Fingerprint or face')} text={t('Checked by your phone only. No fingerprint or face is ever sent or stored.')}/>}
        <label className="line-row"><Timer size={20} aria-hidden/><span><b>{t('Lock after')}</b></span><select value={d.minutes} disabled={busy} onChange={e => void act(() => ask('portal_lock_minutes', { minutes: Number(e.target.value) }))}>{MINUTES.map(m => <option key={m} value={m}>{m === 0 ? t('Leaving the portal') : m === 1 ? t('1 minute') : t('{n} minutes', { n: m })}</option>)}</select></label>
        <button className="line-row" onClick={() => setOpen('pin')}><KeyRound size={20} aria-hidden/><span><b>{t('Change PIN')}</b></span><ChevronRight size={20} aria-hidden/></button>
        <button className="line-row" onClick={() => void act(() => lockNow(false))}><Fingerprint size={20} aria-hidden/><span><b>{t('Lock now')}</b></span><ChevronRight size={20} aria-hidden/></button></>}
      {d.pin && !bio && <p className="line-row soft small">{t('This phone or browser offers no fingerprint or face check. The PIN protects the portal.')}</p>}</div></section>

    <section><h2 className="group">{t('My children')}</h2><ul className="card list">{home.children.map(c => <li key={c.id} className="line-row"><Photo child={c} colour={colourOf(home.children, c.id)} size={44}/><span><b>{c.name}</b><small>{classOf(c)} · {c.admission}</small></span></li>)}</ul></section>
    <section><h2 className="group">{t('School and phone')}</h2><div className="card"><dl className="facts"><div><dt>{t('School')}</dt><dd>{home.school.name}</dd></div><div><dt>{t('School ID')}</dt><dd className="num">{home.school.id}</dd></div><div><dt>{t('This phone')}</dt><dd>{d.name || t('Activated')}</dd></div><div><dt>{t('Activated on')}</dt><dd>{day(d.activated_at)}</dd></div></dl></div></section>
    <InstallOffer/>
    <section><h2 className="group">{t('App update')}</h2><div className="card pad"><b>{NAME}</b><AppVersion t={t}/></div></section>
    <section className="stack"><button className="btn quiet wide" onClick={() => { setProblem(''); setOpen(d.pin ? 'sign-out' : 'sign-out-pin') }}><LogOut size={20} aria-hidden/>{t('Sign out')}</button><button className="btn danger wide" onClick={() => { setProblem(''); setOpen('device') }}><SmartphoneNfc size={20} aria-hidden/>{t('Deactivate this phone')}</button></section>

    <Dialog open={open === 'blocked'} onClose={() => setOpen(null)} label={t('Allow notifications on this phone')}><div className="stack"><h2>{t('Allow notifications on this phone')}</h2><p>{t('The phone blocks them, so the portal cannot switch them on by itself.')}</p><ol className="how">{howToAllow().map(x => <li key={x}>{x}</li>)}</ol><button className="btn" onClick={() => { setOpen(null); if (pushAllowed()) void master(true) }}>{t('Close')}</button></div></Dialog>
    <Dialog open={open === 'lock' || open === 'pin'} onClose={() => setOpen(null)} label={t('Choose a PIN')}><PinSetup has={d.pin} cancel={() => setOpen(null)} done={() => { setOpen(null); void load() }}/></Dialog>
    <Dialog open={open === 'lock-off'} onClose={() => { setOpen(null); setProblem('') }} label={t('Turn the lock off')}><div className="stack"><PinPad title={t('Enter your PIN')} text={t('This turns off the PIN and the fingerprint or face check on this phone.')} problem={problem} busy={busy} onPin={p => void act(() => ask('portal_lock_off', { pin: p })).then(ok => { if (ok) setOpen(null) })}/><button className="btn quiet" onClick={() => { setOpen(null); setProblem('') }}>{t('Cancel')}</button></div></Dialog>
    <Dialog open={open === 'sign-out'} onClose={() => setOpen(null)} label={t('Sign out')}><div className="stack"><h2>{t('Sign out on this phone?')}</h2><p>{t('Notifications stop and the portal is closed. The phone stays activated, so your PIN opens it again without a new code.')}</p><button className="btn" disabled={busy} onClick={() => void act(async () => { await lockNow(true); await dropPush() }).then(() => setOpen(null))}>{t('Sign out')}</button><button className="btn quiet" onClick={() => setOpen(null)}>{t('Cancel')}</button></div></Dialog>
    <Dialog open={open === 'sign-out-pin'} onClose={() => setOpen(null)} label={t('Choose a PIN')}><PinSetup has={false} why={t('With this PIN you sign in again on this phone, without a new code from the school.')} cancel={() => setOpen(null)} done={() => void load().then(() => setOpen('sign-out'))}/></Dialog>
    <Dialog open={open === 'device'} onClose={() => setOpen(null)} label={t('Deactivate this phone')}><div className="stack"><h2>{t('Deactivate this phone?')}</h2><p>{t('The portal is removed from this phone at once. To use it again you need a new access code from the school office.')}</p><button className="btn danger" disabled={busy} onClick={() => { setBusy(true); ask('parent_logout').then(async () => { await dropPush(); signals.dispatchEvent(new CustomEvent('out', { detail: '' })) }, e => { setProblem(messageOf(e)); setOpen(null); setBusy(false) }) }}>{t('Deactivate')}</button><button className="btn quiet" onClick={() => setOpen(null)}>{t('Cancel')}</button></div></Dialog></>
}

/** The phone's own voice, in the language of the portal. The tap that switches it on also gives the browser its permission to speak. */
function Voice({ on, set, bus }: { on: boolean; set: (v: boolean) => void; bus: boolean }) {
  const l = languageNow(), works = voiceWorks(), [able, setAble] = useState<Language | null | undefined>(), [problem, setProblem] = useState(''), [choice, setChoice] = useState(false), [own, setOwn] = useState(phoneVoice)
  useEffect(() => { let live = true; void voiceLanguage(l).then(x => { if (live) setAble(x) }); void ask<Said>('portal_said').then(keepVoice, () => undefined); void hasPhoneVoice(l).then(x => { if (live) setChoice(x && hasClips(l)) }); return () => { live = false } }, [l])
  const try_ = () => { setProblem(''); hush(); allowClips(); void tell(able === 'en' && l !== 'en' ? 'The announcements are on. This is how the bus is announced.' : t('The announcements are on. This is how the bus is announced.'), able ?? l, ['example']).then(r => { if (r !== 'said') setProblem(t('The phone did not speak. Check the volume and the voice in the settings of the phone.')) }) }
  if (!bus) return null
  const missing = works && able !== undefined && able !== l
  return <section><h2 className="group">{t('Bus announcements')}</h2><div className="card list"><Switch on={on && works} disabled={!works} set={v => { set(v); if (v) try_(); else hush() }} label={t('Voice announcements')} text={works ? t('Your phone speaks when the bus is near your stop, delayed, has arrived or has left. This works while the portal is open on the screen.') : t('This browser cannot speak. The announcements still appear as notifications.')}/>
    {on && works && <button className="line-row" onClick={try_}><Volume2 size={20} aria-hidden/><span><b>{t('Listen to an example')}</b><small>{t('In the language chosen below')}</small></span></button>}
    {on && choice && <Switch on={own} set={v => { setPhoneVoice(v); setOwn(v); try_() }} label={t('Use the voice of this phone')} text={t('It also says the names of the stop and the child, but it is silent on some phones. Listen to the example.')}/>}
    {on && missing && <div className="line-row"><p className="soft small">{able ? t('This phone has no voice for your language yet, so it speaks English. Add the voice in the settings of the phone under “Text-to-speech”.') : t('This phone has no voice yet. Add one in the settings of the phone under “Text-to-speech”.')}</p></div>}
    {problem && <div className="line-row"><Problem>{problem}</Problem></div>}</div></section>
}
