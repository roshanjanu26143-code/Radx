import { useState, type FormEvent } from 'react'
import { BellRing, ShieldCheck, Smartphone } from 'lucide-react'
import OtpVerification from '../features/sign-in-code/OtpVerification'
import { callFunction, type VerifyResult } from '../features/sign-in-code/api'
import './ParentNotifications.css'

function decodeVapidKey(value: string) {
  const padding = '='.repeat((4 - value.length % 4) % 4)
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  return Uint8Array.from([...raw].map(char => char.charCodeAt(0)))
}

const maskPhone = (phone: string) => '••••••' + phone.replace(/\D/g,'').slice(-4)
// Same limits as the parent-push-registration function: 5 minutes per code, 3 codes in 15 minutes.
const CODE_SECONDS = 300, RESEND_SECONDS = 45

export default function ParentNotifications() {
  const [schoolId,setSchoolId] = useState('')
  const [phone,setPhone] = useState('')
  const [step,setStep] = useState<'phone'|'otp'|'done'>('phone')
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const [error,setError] = useState('')
  const [inbox,setInbox] = useState<any[]>([])
  const [vapidPublicKey,setVapidPublicKey] = useState('')

  type Reply = {error?:string;public_key?:string;inbox?:any[]}
  const call = (body:object) => callFunction<Reply>('parent-push-registration',body).catch(()=>null)
  const sendCode = async () => {
    const reply = await call({action:'request_otp',school_id:schoolId,phone})
    return reply && !reply.error ? '' : reply?.error || 'Could not send the verification code. Check your connection and try again.'
  }
  const requestCode = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setMessage('')
    const keys = await call({action:'get_vapid'})
    const problem = keys?.public_key ? await sendCode() : keys?.error || 'Could not prepare parent notifications.'
    setBusy(false)
    if(problem){setError(problem);return}
    setVapidPublicKey(keys?.public_key || '')
    setStep('otp')
  }
  const verify = async (otp: string): Promise<VerifyResult> => {
    let subscription: PushSubscription | null = null
    let pushWarning = ''
    if(vapidPublicKey && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) {
      try {
        const permission = await Notification.requestPermission()
        if(permission === 'granted') {
          const registration = await navigator.serviceWorker.register('/sw.js')
          await navigator.serviceWorker.ready
          subscription = await registration.pushManager.getSubscription() || await registration.pushManager.subscribe({
            userVisibleOnly:true,applicationServerKey:decodeVapidKey(vapidPublicKey),
          })
        } else pushWarning = ' Browser push permission was not granted.'
      } catch { pushWarning = ' Browser push could not be enabled on this device.' }
    } else pushWarning = ' Browser push is not supported on this device.'
    const reply = await call({action:'verify_and_subscribe',school_id:schoolId,phone,otp,subscription:subscription?.toJSON() || null})
    if(reply && !reply.error) {
      setInbox(reply.inbox || [])
      setMessage(subscription ? 'Your parent inbox is ready and push notifications are enabled on this device.' : 'Your parent inbox is ready.' + pushWarning)
      return {ok:true}
    }
    const text = reply?.error || ''
    if(/^Incorrect/.test(text)) return {ok:false,reason:'invalid',message:'Check the code and try again.'}
    if(/^Code expired/.test(text)) return {ok:false,reason:'expired',message:'This code no longer works. Ask for a new one.'}
    if(/^Too many incorrect/.test(text)) return {ok:false,reason:'locked',message:'Too many wrong codes. Ask for a new one.'}
    return {ok:false,reason:'error',message:text || 'Could not check the code. Check your connection and try again.'}
  }
  const resend = async () => {
    const problem = await sendCode()
    return problem ? {ok:false as const,message:problem} : {ok:true as const,resendIn:RESEND_SECONDS,expiresIn:CODE_SECONDS}
  }
  return <main className="parent-push-page">
    <section className="parent-push-card">
      {step!=='otp' && <><div className="parent-push-mark"><BellRing size={25}/></div>
      <span className="parent-push-eyebrow">RADX · PARENT CONNECT</span>
      <h1>School updates, right on your phone.</h1>
      <p>Enable notifications to receive important school circulars, reminders and announcements.</p></>}
      {step==='phone' && <form onSubmit={requestCode}>
        <label>School ID<input value={schoolId} onChange={e=>setSchoolId(e.target.value.toUpperCase())} placeholder="Enter your school ID" required/></label>
        <label>Registered parent mobile number<input type="tel" value={phone} onChange={e=>setPhone(e.target.value)} placeholder="Mobile number used in admission" required/></label>
        <button disabled={busy}>{busy?'Sending code…':'Send verification code'}</button>
      </form>}
      {step==='otp' && <OtpVerification destination={maskPhone(phone)} resendIn={RESEND_SECONDS} expiresIn={CODE_SECONDS} description="If this number is registered with the school, a 6-digit verification code is on its way to it."
        successNote="Opening your school inbox…" cancelLabel="Change mobile number" onVerify={verify} onResend={resend} onDone={()=>setStep('done')} onCancel={()=>setStep('phone')}/>}
      {step==='done' && <><div className="parent-push-success"><ShieldCheck size={24}/><b>Parent inbox verified</b><span>{inbox.length} school updates available</span></div><div className="parent-push-inbox">{inbox.length ? inbox.map(item=><article key={item.id}><time>{new Date(item.created_at).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'})}</time><b>{item.title}</b><p>{item.body}</p>{(item.attachments||[]).map((file:any)=><a key={file.path} href={file.url} target="_blank" rel="noreferrer">{file.name}</a>)}</article>) : <p>No school updates yet. New circulars will appear here.</p>}</div></>}
      {message && step==='done' && <div className="parent-push-message"><Smartphone size={15}/>{message}</div>}
      {error && <div className="parent-push-error">{error}</div>}
      <small>Your mobile number is matched against the contact details provided to the school. Verification codes expire after five minutes.</small>
    </section>
  </main>
}
