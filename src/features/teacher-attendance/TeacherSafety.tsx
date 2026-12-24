import { useCallback, useEffect, useState } from 'react'
import { BellRing, Info, ShieldAlert, TriangleAlert, WifiOff } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import '../campus-safety/campus-safety.css'

/** Campus safety warning in the Teacher Portal. The key comes with a normal portal sign-in and can only read this short warning.
 *  With phone alerts on it stays on this phone after sign-out, so the teacher is still warned; without them it ends with the sign-in. */
type Alert = { id: string; title: string; priority: 'critical' | 'high' | 'informational'; detected_at: string; is_simulated: boolean; escalated: boolean; place: string }
type Saved = { key: string; name: string; phone: boolean }
const STORE = 'acadamix-teacher-safety', EVERY = 15_000
const ICON = { critical: ShieldAlert, high: TriangleAlert, informational: Info }, LEVEL = { critical: 'Critical', high: 'High priority', informational: 'Information' }

const read = (): Saved | null => { try { const v = JSON.parse(localStorage.getItem(STORE) || 'null'); return v?.key ? v : null } catch { return null } }
const write = (v: Saved | null) => { if (v) localStorage.setItem(STORE, JSON.stringify(v)); else localStorage.removeItem(STORE); window.dispatchEvent(new Event(STORE)) }

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('qr-attendance', { body })
  if (!error) return data as T
  const reply = await (error as { context?: Response }).context?.json?.().catch(() => null)
  throw Object.assign(new Error(reply?.error || 'No connection.'), { ended: reply?.code === 'safety_key_ended' })
}

/** After a teacher signed in. Another teacher's key on the same phone ends here. */
export function startTeacherSafety(key: string | null | undefined, name: string) {
  const old = read()
  if (old && old.key !== key) void call({ action: 'safety_close', safety_key: old.key }).catch(() => undefined)
  write(key ? { key, name, phone: false } : null)
}
export function endTeacherSafety() {
  const old = read()
  if (!old || old.phone) return
  void call({ action: 'safety_close', safety_key: old.key }).catch(() => undefined)
  write(null)
}

const pushWorks = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export default function TeacherSafety() {
  const [saved, setSaved] = useState<Saved | null>(read), [alerts, setAlerts] = useState<Alert[]>([]), [lost, setLost] = useState(false), [busy, setBusy] = useState(false), [text, setText] = useState('')
  useEffect(() => { const h = () => setSaved(read()); window.addEventListener(STORE, h); return () => window.removeEventListener(STORE, h) }, [])
  const key = saved?.key
  const check = useCallback(async () => {
    if (!key) return
    try {
      const d = await call<{ alerts: Alert[]; phone_alerts: boolean }>({ action: 'safety_alerts', safety_key: key }), now = read()
      if (now?.key !== key) return
      setAlerts(d.alerts); setLost(false)
      if (now.phone !== d.phone_alerts) write({ ...now, phone: d.phone_alerts })
    } catch (e) { if ((e as { ended?: boolean }).ended) { if (read()?.key === key) write(null) } else setLost(true) }   // the last known warning stays on screen
  }, [key])
  useEffect(() => {
    setAlerts([]); setLost(false); setText('')
    if (!key) return
    const h = () => { if (document.visibilityState !== 'hidden') void check() }
    void check()
    const t = window.setInterval(h, EVERY); document.addEventListener('visibilitychange', h); window.addEventListener('online', h)
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', h); window.removeEventListener('online', h) }
  }, [key, check])
  if (!saved) return null

  const change = async () => {
    setBusy(true); setText('')
    try {
      if (saved.phone) { await call({ action: 'safety_push', safety_key: saved.key, subscription: null }); write({ ...saved, phone: false }) }
      else {
        if (await Notification.requestPermission() !== 'granted') throw new Error('Allow notifications for this site in your browser first.')
        const { public_key } = await call<{ public_key: string }>({ action: 'safety_push_key', safety_key: saved.key }), raw = atob(public_key.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((public_key.length + 3) % 4))
        await navigator.serviceWorker.register('/sw.js'); const reg = await navigator.serviceWorker.ready
        const s = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) })
        await call({ action: 'safety_push', safety_key: saved.key, subscription: s.toJSON() }); write({ ...saved, phone: true })
      }
    } catch (e) { setText(e instanceof Error ? e.message : 'Phone alerts could not be changed.') }
    setBusy(false)
  }
  const top = alerts[0]
  return <>
    {top && <section className={'cs cs-alerts is-' + top.priority + (top.priority !== 'informational' ? ' is-pulsing' : '')} aria-label="Campus safety alerts">
      {alerts.map((a, i) => { const Icon = ICON[a.priority]; return <div className={'cs-alert-row is-' + a.priority + (i ? '' : ' is-main')} key={a.id} role={i ? undefined : a.priority === 'critical' ? 'alert' : 'status'}>
        <span className="cs-alert-icon"><Icon size={i ? 18 : 26} aria-hidden/></span>
        <div className="cs-alert-text">
          {!i && <span className="cs-alert-kicker">Campus safety alert · {LEVEL[a.priority]}{a.escalated && ' · Escalated'}</span>}
          {a.is_simulated && <span className="cs-sim">Simulation, not a real detection</span>}
          <strong>{a.title}</strong>
          <span className="cs-alert-meta">{a.place} · <time dateTime={a.detected_at}>{new Date(a.detected_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</time></span>
          {!i && <span className="cs-alert-meta">An automatic camera alert, not checked yet. School leaders have been alerted. Follow your school's safety procedure.</span>}
        </div>
      </div> })}
    </section>}
    <div className="tap-safety"><BellRing size={16} aria-hidden/><span role="status">{text || (lost ? <><WifiOff size={13} aria-hidden/> Safety alerts cannot be checked now.</> : saved.phone ? `Safety alerts for ${saved.name} are on for this phone, even when this page is closed.` : 'Safety alerts show here while this page is open.')}</span>
      {pushWorks() && <button type="button" className="tap-link" disabled={busy} onClick={() => void change()}>{saved.phone ? 'Turn off' : 'Also when closed'}</button>}</div>
  </>
}
