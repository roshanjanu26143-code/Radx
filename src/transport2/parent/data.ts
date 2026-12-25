import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel, RealtimeClient } from '@supabase/realtime-js'
import { api, ApiError, isOffline, messageOf, store } from '../shared/api'
import { setServerNow } from '../shared/ui'
import type { Direction, NextTrip, Position, School, Trip } from '../shared/types'

export type Today = { direction: Direction; status: 'running' | 'completed'; started_at: string; ended_at: string | null; child_at: string | null; school_at: string | null }
export type Transport = { bus: string | null; registration: string | null; bus_status: string | null; route: string | null; stop_key: string | null; stop: string | null; pickup: string | null; drop: string | null; driver: string | null; driver_phone: string | null; trip: Trip | null; today: Today[]; plan: { direction: Direction; start: string; end: string; weekdays: number[] }[]; next: NextTrip }
export type Child = { id: string; name: string; standard: string | null; section: string | null; photo: string | null; transport: Transport | null }
export type Home = { now: string; school: School; phone: string; push: boolean; unread: number; children: Child[] }
export type Live = { now: string; stop_key: string | null; trip: Trip | null; channel: string | null; position: Position | null; path?: [number, number][] | null; next: NextTrip }
export type Notice = { id: number; kind: string; title: string; body: string; at: string; read: boolean; students: string[] }

export const SESSION = 'transport-parent-token', SCHOOL = 'transport-parent-school'
export const busName = (t: Transport) => t.bus ? 'Bus ' + t.bus : t.registration || 'School bus'

/** Runs again when the page comes back into view and when the internet returns. */
function useWake(f: () => void) {
  const run = useRef(f); run.current = f
  useEffect(() => { const g = () => { if (!document.hidden) run.current() }; document.addEventListener('visibilitychange', g); addEventListener('online', g); return () => { document.removeEventListener('visibilitychange', g); removeEventListener('online', g) } }, [])
}

export function useHome(token: string, onSignedOut: (why: string) => void) {
  const [home, setHome] = useState<Home | null>(null), [problem, setProblem] = useState(''), [offline, setOffline] = useState(false), out = useRef(onSignedOut); out.current = onSignedOut
  const load = useCallback(async () => {
    try { const h = await api<Home>('parent_home', {}, token); setServerNow(h.now); setHome(h); setProblem(''); setOffline(false) }
    catch (e) { if (e instanceof ApiError && e.status === 401) out.current('Please sign in again.'); else { setOffline(isOffline(e)); setProblem(messageOf(e)) } }
  }, [token])
  useEffect(() => { void load(); const t = setInterval(() => { if (!document.hidden) void load() }, 60_000); return () => clearInterval(t) }, [load])
  useWake(() => void load())
  return { home, problem, offline, load }
}

// One connection for the app, opened when the first trip is watched. The messages are empty: they only say that the bus has moved.
let client: Promise<RealtimeClient> | null = null
const connect = () => client ??= import('@supabase/realtime-js').then(m => new m.RealtimeClient(import.meta.env.VITE_SUPABASE_URL.replace(/^http/, 'ws') + '/realtime/v1', { params: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY } }))

/** The running trip of one child: asks again after each move of the bus, at most every 4 seconds, and every 15 seconds in any case. */
export function useLive(token: string, student: string | null, onChange: () => void) {
  const [live, setLive] = useState<Live | null>(null), [offline, setOffline] = useState(false), path = useRef<{ trip: string; points: [number, number][] | null } | null>(null), last = useRef(0), later = useRef(0), busy = useRef(false), changed = useRef(onChange), before = useRef<string | null | undefined>(undefined)
  changed.current = onChange
  const load = useCallback(async () => {
    if (!student || busy.current || document.hidden) return
    busy.current = true; last.current = Date.now()
    try {
      const r = await api<Live>('parent_live', { student, path: !path.current }, token); setServerNow(r.now)
      if (r.trip) { if (path.current?.trip !== r.trip.id) path.current = r.path === undefined || (path.current && !r.path) ? null : { trip: r.trip.id, points: r.path } } else path.current = null
      setLive({ ...r, path: path.current?.points || null }); setOffline(false)
      const id = r.trip?.id || null; if (before.current !== undefined && before.current !== id) changed.current(); before.current = id
    } catch (e) { if (isOffline(e)) setOffline(true); else if (e instanceof ApiError && (e.status === 401 || e.status === 403)) changed.current() } finally { busy.current = false }
  }, [token, student])
  useEffect(() => { setLive(null); path.current = null; before.current = undefined; busy.current = false; void load(); const t = setInterval(load, 15_000); return () => { clearInterval(t); clearTimeout(later.current) } }, [load])
  useWake(() => void load())
  const channel = live?.channel || null
  useEffect(() => {
    if (!channel) return
    let c: RealtimeChannel | null = null, on = true
    void connect().then(k => { if (!on) return; c = k.channel(channel); c.on('broadcast', { event: 'moved' }, () => { clearTimeout(later.current); later.current = window.setTimeout(load, Math.max(150, 4000 - (Date.now() - last.current))) }).subscribe() }).catch(() => undefined)
    return () => { on = false; if (c) void connect().then(k => k.removeChannel(c!)) }
  }, [channel, load])
  return { live, offline }
}

export const pushWorks = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
export async function switchPush(token: string, on: boolean) {
  const reg = await navigator.serviceWorker.register('/transport-sw.js', { scope: '/parent-transport' })
  if (!on) { await api('parent_push', { subscription: null }, token); await (await reg.pushManager.getSubscription())?.unsubscribe(); return }
  if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in the phone or browser settings.')
  for (let i = 0; !reg.active && i < 50; i++) await new Promise(r => setTimeout(r, 100))
  const { key } = await api<{ key: string }>('push_key', {}, token), raw = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((key.length + 3) % 4))
  const s = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) })
  await api('parent_push', { subscription: s.toJSON() }, token)
}
export async function signOut(token: string) {
  await api('parent_logout', {}, token).catch(() => undefined)
  const reg = await navigator.serviceWorker?.getRegistration('/parent-transport').catch(() => undefined); await (await reg?.pushManager?.getSubscription())?.unsubscribe().catch(() => false)
  store.set(SESSION, null)
}
