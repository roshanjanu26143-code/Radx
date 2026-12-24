import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowLeft, ArrowRight, GraduationCap, RotateCw } from 'lucide-react'
import type { VerifyResult } from './api'
import OtpIllustration from './OtpIllustration'
import './otp.css'

export type OtpStage = 'waiting' | 'verifying' | 'success' | 'failed' | 'expired' | 'locked'
export type ResendResult = { ok: true; resendIn: number; expiresIn: number } | { ok: false; message: string; retryIn?: number }

type Props = {
  /** Where the code went, already masked by the server. */
  destination?: string
  /** Seconds until another code may be sent, as told by the server. */
  resendIn: number
  /** Seconds until the code stops working, as told by the server. */
  expiresIn: number
  title?: string
  description?: string
  successNote?: string
  cancelLabel?: string
  /** Must ask the server. Success is shown only when this answers ok. */
  onVerify: (code: string) => Promise<VerifyResult>
  onResend: () => Promise<ResendResult>
  /** Runs shortly after the success animation. */
  onDone: () => void
  onCancel?: () => void
}

const LENGTH = 6
const EMPTY = Array<string>(LENGTH).fill('')
const DONE_DELAY = 1700
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/** Counts down to a moment, so a sleeping laptop or a background tab does not stretch the wait. */
function useCountdown(seconds: number): [number, (seconds: number) => void] {
  const [end, setEnd] = useState(() => Date.now() + seconds * 1000)
  const [left, setLeft] = useState(seconds)
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000)))
    tick()
    const timer = window.setInterval(tick, 500)
    return () => window.clearInterval(timer)
  }, [end])
  return [left, useCallback((s: number) => { setLeft(s); setEnd(Date.now() + s * 1000) }, [])]
}

export default function OtpVerification({
  destination, resendIn, expiresIn, title = 'Verify Your Identity',
  description = 'Enter the 6-digit verification code sent to your registered email or mobile number.',
  successNote = 'Your identity is confirmed. Taking you in…', cancelLabel = 'Back to log in',
  onVerify, onResend, onDone, onCancel,
}: Props) {
  const [digits, setDigits] = useState(EMPTY)
  const [stage, setStage] = useState<OtpStage>('waiting')
  const [message, setMessage] = useState('')
  const [sentNote, setSentNote] = useState('')
  const [sending, setSending] = useState(false)
  const [resendTotal, setResendTotal] = useState(Math.max(resendIn, 1))
  const [wait, startWait] = useCountdown(resendIn)
  const [life, startLife] = useCountdown(expiresIn)
  const boxes = useRef<(HTMLInputElement | null)[]>([])
  const busy = useRef(false)      // set before the request leaves, so a double press cannot send two
  const alive = useRef(true)
  const lastTried = useRef('')
  const done = useRef(onDone)
  done.current = onDone

  const focus = (i: number) => { const box = boxes.current[Math.max(0, Math.min(LENGTH - 1, i))]; box?.focus(); box?.select() }

  useEffect(() => { alive.current = true; focus(0); return () => { alive.current = false } }, [])
  useEffect(() => {
    if (stage !== 'success') return
    const timer = window.setTimeout(() => done.current(), DONE_DELAY)
    return () => window.clearTimeout(timer)
  }, [stage])
  useEffect(() => {
    if (life === 0 && !busy.current) setStage(s => (s === 'waiting' || s === 'failed' ? 'expired' : s))
  }, [life, stage])

  const closed = stage === 'expired' || stage === 'locked'
  const frozen = stage === 'verifying' || stage === 'success' || closed
  const code = digits.join('')

  const verify = async (value: string) => {
    if (busy.current || value.length !== LENGTH || value === lastTried.current) return
    busy.current = true
    lastTried.current = value
    setStage('verifying'); setMessage(''); setSentNote('')
    let result: VerifyResult
    try { result = await onVerify(value) } catch { result = { ok: false, reason: 'error', message: 'Could not check the code. Check your connection and try again.' } }
    busy.current = false
    if (!alive.current) return
    if (result.ok) { setStage('success'); return }
    if (result.reason === 'error') lastTried.current = '' // not judged by the server, so the same code may be sent again
    setMessage(result.message)
    setStage(result.reason === 'expired' ? 'expired' : result.reason === 'locked' ? 'locked' : 'failed')
  }

  // The digits stay after a wrong code: focus goes to the first box and typing replaces them one by one.
  useEffect(() => { if (stage === 'failed') focus(0) }, [stage])

  const put = (index: number, text: string) => {
    const typed = text.replace(/\D/g, '').slice(0, LENGTH)
    if (frozen || !typed) return
    const from = typed.length === LENGTH ? 0 : index
    const next = [...digits]
    ;[...typed].slice(0, LENGTH - from).forEach((d, i) => { next[from + i] = d })
    setDigits(next)
    setSentNote('')
    const end = from + typed.length
    focus(end)
    const value = next.join('')
    // After a wrong code, wait for the last box (or the button) so that correcting one digit does not spend an attempt.
    if (value.length === LENGTH && (stage !== 'failed' || end >= LENGTH)) void verify(value)
  }

  const onKeyDown = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); focus(i - 1) }
    else if (e.key === 'ArrowRight') { e.preventDefault(); focus(i + 1) }
    else if (e.key === 'Home') { e.preventDefault(); focus(0) }
    else if (e.key === 'End') { e.preventDefault(); focus(LENGTH - 1) }
    // Handled here because retyping the digit a box already holds does not count as a change.
    else if (/^\d$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); put(i, e.key) }
    else if ((e.key === 'Backspace' || e.key === 'Delete') && !frozen) {
      e.preventDefault()
      const at = e.key === 'Backspace' && !digits[i] ? Math.max(0, i - 1) : i
      setDigits(d => d.map((v, k) => (k === at ? '' : v)))
      focus(at)
    }
  }
  const onPaste = (i: number) => (e: ClipboardEvent<HTMLInputElement>) => { e.preventDefault(); put(i, e.clipboardData.getData('text')) }

  const resend = async () => {
    if (sending || wait > 0 || busy.current) return
    setSending(true); setSentNote('')
    let result: ResendResult
    try { result = await onResend() } catch { result = { ok: false, message: 'The code could not be sent. Check your connection and try again.' } }
    if (!alive.current) return
    setSending(false)
    if (!result.ok) {
      setMessage(result.message)
      if (result.retryIn) { setResendTotal(result.retryIn); startWait(result.retryIn) }
      return
    }
    lastTried.current = ''
    setDigits(EMPTY); setStage('waiting'); setMessage('')
    setResendTotal(Math.max(result.resendIn, 1)); startWait(result.resendIn); startLife(result.expiresIn)
    setSentNote('A new code is on its way.')
    window.setTimeout(() => focus(0), 0)
  }

  const submit = (e: FormEvent) => { e.preventDefault(); void verify(code) }
  const heading = stage === 'success' ? 'Verification Successful!' : title
  const bad = stage === 'failed' || closed

  return <div className="otp" data-stage={stage}>
    <div className="otp-brand"><span><GraduationCap size={17}/></span><b>AI <em>ACADAMIX</em></b><small>POWERED BY RADX</small></div>
    <OtpIllustration stage={stage}/>
    <h2>{heading}</h2>
    <p className="otp-text">{stage === 'success' ? successNote : description}{stage !== 'success' && destination && <strong>{destination}</strong>}</p>

    <form onSubmit={submit} noValidate>
      <div className="otp-boxes" role="group" aria-label="6-digit verification code">
        {digits.map((digit, i) => <input
          key={i} ref={el => { boxes.current[i] = el }} value={digit}
          type="text" inputMode="numeric" pattern="[0-9]*" autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${i + 1} of ${LENGTH}`} aria-invalid={bad || undefined} aria-describedby="otp-status"
          readOnly={frozen} className={digit ? 'filled' : ''} style={{ '--i': i } as React.CSSProperties}
          onChange={e => {
            const raw = e.target.value.replace(/\D/g, '')
            if (!e.target.value && !frozen) setDigits(d => d.map((v, k) => (k === i ? '' : v))) // phone keyboards send no Backspace key
            // A box that already holds a digit receives "old + new" when the caret was beside it.
            put(i, raw.length === 2 && digit ? raw.replace(digit, '') : raw)
          }}
          onKeyDown={onKeyDown(i)} onPaste={onPaste(i)} onFocus={e => e.target.select()}/>)}
      </div>

      <div id="otp-status" className="otp-status" role={bad ? 'alert' : 'status'}>
        {stage === 'verifying' ? <span className="otp-working"><i/><i/><i/>Verifying your identity...</span>
          : stage === 'failed' ? <span className="otp-bad"><b>{message.startsWith('Check the code') ? 'Invalid verification code.' : 'Not verified.'}</b> {message}</span>
          : stage === 'expired' ? <span className="otp-bad"><b>Code expired.</b> Ask for a new one to continue.</span>
          : stage === 'locked' ? <span className="otp-bad"><b>Too many attempts.</b> Ask for a new code to continue.</span>
          : stage === 'success' ? null
          : message ? <span className="otp-bad">{message}</span>
          : sentNote ? <span className="otp-sent">{sentNote}</span> : null}
      </div>
      {closed && message && !/no longer works|Too many wrong/.test(message) && <p className="otp-extra" role="alert">{message}</p>}

      <div className="otp-controls">
        {!closed && <button className="otp-submit" type="submit" disabled={code.length !== LENGTH || frozen}>{stage === 'verifying' ? 'Verifying…' : 'Verify'} {stage !== 'verifying' && <ArrowRight size={17}/>}</button>}
        <div className="otp-resend">
          <button type="button" className={closed ? 'otp-submit' : 'otp-link'} onClick={resend} disabled={wait > 0 || sending || stage === 'verifying' || stage === 'success'}>
            <RotateCw size={14} className={sending ? 'otp-spin' : ''}/>{sending ? 'Sending…' : 'Resend OTP'}
          </button>
          {wait > 0 && <span className="otp-wait"><i><b style={{ transform: `scaleX(${Math.min(1, wait / resendTotal)})` }}/></i>in <time>{clock(wait)}</time></span>}
        </div>
        <div className="otp-foot">
          {onCancel ? <button type="button" className="otp-back" onClick={onCancel} disabled={stage === 'verifying'}><ArrowLeft size={14}/>{cancelLabel}</button> : <span/>}
          {!closed && <span>Code expires in <time>{clock(life)}</time></span>}
        </div>
      </div>
    </form>
  </div>
}
