import { useCallback, useEffect, useRef, useState } from 'react'
import { Delete, Fingerprint } from 'lucide-react'
import { platformAuthenticatorIsAvailable, startAuthentication, startRegistration, WebAuthnAbortService, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser'
import { ApiError, messageOf } from '../transport2/shared/api'
import { Dialog } from '../transport2/shared/ui'
import { ask, NAME, signals, type Gate } from './data'
import { t } from './i18n'
import { Crest, Problem } from './parts'

const LENGTH = 4
/** Four dots and a number pad. Keys of a keyboard work too. */
export function PinPad({ title, text, problem, busy, onPin, extra }: { title: string; text?: string; problem: string; busy: boolean; onPin: (pin: string) => void; extra?: { label: string; run: () => void } }) {
  const [pin, setPin] = useState(''), send = useRef(onPin); send.current = onPin
  const add = useCallback((d: string) => setPin(p => p.length < LENGTH ? p + d : p), []), back = useCallback(() => setPin(p => p.slice(0, -1)), [])
  useEffect(() => { if (pin.length !== LENGTH) return; const w = setTimeout(() => { send.current(pin); setPin('') }, 140); return () => clearTimeout(w) }, [pin])
  useEffect(() => { const f = (e: KeyboardEvent) => { if (busy) return; if (/^\d$/.test(e.key)) add(e.key); else if (e.key === 'Backspace') back() }; addEventListener('keydown', f); return () => removeEventListener('keydown', f) }, [add, back, busy])
  return <div className="pin"><h1>{title}</h1>{text && <p className="soft">{text}</p>}
    <div className={'dots' + (problem ? ' shake' : '')} key={problem} role="status" aria-label={t('{n} of 4 digits entered', { n: pin.length })}>{Array.from({ length: LENGTH }, (_, i) => <i key={i} className={i < pin.length ? 'on' : ''}/>)}</div>
    <p className="pin-problem" role="alert">{t(problem)}</p>
    <div className="keys">{['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <button key={d} type="button" disabled={busy} onClick={() => add(d)}>{d}</button>)}
      {extra ? <button type="button" className="plain" disabled={busy} aria-label={extra.label} onClick={extra.run}><Fingerprint size={32}/></button> : <span/>}
      <button type="button" disabled={busy} onClick={() => add('0')}>0</button><button type="button" className="plain" disabled={busy} aria-label={t('Delete the last digit')} onClick={back}><Delete size={26}/></button></div></div>
}

/** The phone itself checks the fingerprint, face or screen lock. Nothing about it is sent; the server only gets a signature. */
export const biometricsHere = () => 'PublicKeyCredential' in window ? platformAuthenticatorIsAvailable().catch(() => false) : Promise.resolve(false)
const cancelled = (e: unknown) => ['NotAllowedError', 'AbortError'].includes((e as Error)?.name) || ['NotAllowedError', 'AbortError'].includes((e as { cause?: Error })?.cause?.name || '')
export async function addBiometrics() {
  const optionsJSON = await ask<PublicKeyCredentialCreationOptionsJSON>('passkey_add_options')
  let response
  try { response = await startRegistration({ optionsJSON }) } catch (e) { throw new Error(cancelled(e) ? 'It was not confirmed on the phone, so nothing has changed.' : 'This phone or browser cannot use fingerprint or face unlock. Your PIN still works.') }
  await ask('passkey_add', { response })
}
async function biometricUnlock() {
  const optionsJSON = await ask<PublicKeyCredentialRequestOptionsJSON>('passkey_unlock_options')
  let response
  try { response = await startAuthentication({ optionsJSON }) } catch (e) { if (cancelled(e)) return false; throw new Error('Fingerprint or face unlock did not work. Please use your PIN.') }
  await ask('passkey_unlock', { response }); return true
}

export function LockScreen({ gate, open }: { gate: Gate; open: () => void }) {
  const [problem, setProblem] = useState(''), [busy, setBusy] = useState(false), [help, setHelp] = useState(false), tried = useRef(false)
  const bio = useCallback(async () => { setProblem(''); // the PIN stays usable while the phone asks
    try { if (await biometricUnlock()) open() } catch (e) { if (!(e instanceof ApiError && e.status === 401)) setProblem(messageOf(e)) } }, [open])
  useEffect(() => () => WebAuthnAbortService.cancelCeremony(), [])
  // asked once by itself, unless the parent has signed out on purpose
  useEffect(() => { if (!gate.passkey || gate.signed_out || tried.current) return; const go = () => { if (document.hidden || tried.current) return; tried.current = true; void bio() }; go(); document.addEventListener('visibilitychange', go); return () => document.removeEventListener('visibilitychange', go) }, [gate, bio])
  const pin = async (v: string) => { WebAuthnAbortService.cancelCeremony(); setBusy(true); setProblem(''); try { await ask('portal_unlock', { pin: v }); open() } catch (e) { setProblem(messageOf(e)) } finally { setBusy(false) } }
  return <main className="lock"><p className="app-name"><img src="/transport/portal-192.png" alt="" width="44" height="44"/>{NAME}</p><div className="lock-school"><Crest school={gate.school}/><b>{gate.school.name}</b></div>
    <PinPad title={gate.signed_out ? t('Sign in') : t('Enter your PIN')} text={gate.signed_out ? t('You signed out on this phone. Your PIN opens the portal for the number ending in {n}.', { n: gate.phone_end }) : undefined} problem={problem} busy={busy} onPin={p => void pin(p)} extra={gate.passkey ? { label: t('Use fingerprint or face'), run: () => void bio() } : undefined}/>
    <button className="link" onClick={() => setHelp(true)}>{t('Forgot your PIN?')}</button>
    <Dialog open={help} onClose={() => setHelp(false)} label={t('Forgot your PIN?')}><div className="stack"><h2>{t('Forgot your PIN?')}</h2><p>{t('Ask the school office for a new access code. Then remove the access from this phone and activate it again with the new code.')}</p>
      <button className="btn danger" onClick={() => void ask('parent_logout').then(() => signalsOut(), e => { setHelp(false); setProblem(messageOf(e)) })}>{t('Remove access from this phone')}</button><button className="btn quiet" onClick={() => setHelp(false)}>{t('Cancel')}</button></div></Dialog></main>
}
const signalsOut = () => signals.dispatchEvent(new CustomEvent('out', { detail: '' }))

/** Choosing or changing the PIN: the present one first when there is one, then the new one twice. */
export function PinSetup({ has, done, cancel, why }: { has: boolean; done: () => void; cancel: () => void; why?: string }) {
  const [old, setOld] = useState<string | null>(null), [first, setFirst] = useState<string | null>(null), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false)
  const next = async (v: string) => {
    setProblem('')
    if (has && old === null) { setOld(v); return }
    if (first === null) { setFirst(v); return }
    if (v !== first) { setFirst(null); setProblem('The two PINs are not the same. Choose it again.'); return }
    setBusy(true)
    try { await ask('portal_pin', { pin: v, old }); done() } catch (e) { setProblem(messageOf(e)); setFirst(null); setOld(null) } finally { setBusy(false) }
  }
  const asking = has && old === null
  return <div className="stack"><PinPad key={asking ? 'old' : first === null ? 'new' : 'again'} title={asking ? t('Enter your present PIN') : first === null ? t('Choose a PIN') : t('Enter it again')} text={!asking && first === null ? why || t('Four digits that are easy for you and hard for others.') : undefined} problem={problem} busy={busy} onPin={v => void next(v)}/><button className="btn quiet" onClick={cancel}>{t('Cancel')}</button></div>
}
