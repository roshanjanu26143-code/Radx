import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel, RealtimeClient } from '@supabase/realtime-js'
import type { Facts, Language, Texts } from '../../supabase/functions/_shared/parent/messages.ts'
import { api, ApiError, isOffline, messageOf, store } from '../transport2/shared/api'
import type { Direction, NextTrip, Position, School, Trip } from '../transport2/shared/types'
import { setServerNow } from '../transport2/shared/ui'
import type { Exam } from './results'

export type Notify = { all: boolean; announcements: boolean; bus: boolean; academic: boolean; important: boolean; voice?: boolean }
export type Child = { id: string; name: string; admission: string; standard: string; section: string; group: string | null; roll: string | null; year: string; status: string; photo: string | null; bus: { name: string; running: boolean } | null }
export type NoticeLine = { id: string; title: string; body: string; priority: 'general' | 'important'; circular: boolean; published_at: string; running?: boolean; read: boolean; students: string[]; files: number }
export type Notice = Omit<NoticeLine, 'files'> & { files: { name: string; url: string | null }[] }
export type Event = { id: number; kind: string; title: string; body: string; data: Facts; at: string; read: boolean; students: string[] }
/** An announcement of the bus, and all of them with the wording of the school in the language of the parent. */
export type SaidLine = { id: number; trip: string; kind: string; title: string; body: string; data: Facts; at: string; students: string[] }
export type Said = { now: string; language: Language; voice?: 'female' | 'male'; texts: Texts; items: SaidLine[] }
export type Feed = { now: string; notices: NoticeLine[]; events: Event[] }
export type Home = { now: string; school: School; phone: string; name: string | null; language: Language; notify: Notify; push: boolean; unread: number; device: { name: string | null; activated_at: string; pin: boolean; passkey: boolean; minutes: number }; notices: NoticeLine[]; children: Child[] }
export type Gate = { locked: boolean; signed_out: boolean; pin: boolean; minutes: number; passkey: boolean; school: School; phone_end: string; language: Language }
export type Person = { name: string; phone: string | null } | null
export type Stage = 'scheduled' | 'started' | 'on_route' | 'approaching' | 'reached' | 'completed'
export type BusView = { now: string; on: boolean; stage: Stage | null; radius: number; stop_key: string | null; bus: { name: string; number: string | null; registration: string; status: string; route: string | null } | null; driver: Person; cleaner: Person
  stops: { key: string; name: string; lat: number | null; lng: number | null; pickup: string | null; drop: string | null }[]; place: { lat: number; lng: number } | null; trip: Trip | null; last: Trip | null; channel: string | null; position: Position | null; distance: { metres: number; basis: 'road' | 'straight' } | null; road?: [number, number][] | null; direction: Direction; next: NextTrip }
export type Student = { now: string; student: Omit<Child, 'photo' | 'bus'> & { born: string | null; gender: string | null; teacher: string | null }; office: { address: string; phone: string | null }; attendance: { year: string; sessions: number; present: number }[]; absent: { date: string; sessions: string[] }[]; exams: Exam[] }

/** The name of this app, the same in every language. */
export const NAME = 'Parent Portal (-by Radx)'
export const SESSION = 'transport-parent-token', SCHOOL = 'transport-parent-school', LANGUAGE = 'parent-language', CHILD = 'transport-parent-child'
/** An app installed from the first parent page keeps running at its old address; everybody else is at /parent/. */
export const BASE = location.pathname.startsWith('/parent-transport') ? '/parent-transport' : '/parent/'

/** Told to the whole app: the server says that this phone is locked, or not activated any more. */
export const signals = new EventTarget()
export async function ask<T>(action: string, body: object = {}): Promise<T> {
  try { return await api<T>(action, body, store.get<string>(SESSION)) }
  catch (e) { if (e instanceof ApiError && (e.status === 423 || e.status === 401)) signals.dispatchEvent(new CustomEvent(e.status === 423 ? 'lock' : 'out', { detail: e.message })); throw e }
}

/** Runs again when the page comes back into view and when the internet returns. */
function useWake(f: () => void) {
  const run = useRef(f); run.current = f
  useEffect(() => { const g = () => { if (!document.hidden) run.current() }; document.addEventListener('visibilitychange', g); addEventListener('online', g); return () => { document.removeEventListener('visibilitychange', g); removeEventListener('online', g) } }, [])
}
/** Answers that Home shows for every child. They stay while the portal is open, so that going back to Home does not ask everything again: the server
 *  allows 90 questions a minute. Locking the portal or signing out forgets them. */
const kept = new Map<string, { at: number; data: unknown }>()
export const forget = () => kept.clear()
/** Loads once, again every `every` ms while the page is in view, and after coming back. The last answer stays while the phone is offline.
 *  With `keep` an answer younger than that many ms is used again; an older one is shown until the new one is here. */
export function useAsk<T extends { now: string }>(action: string, body: object, every = 0, keep = 0) {
  const key = JSON.stringify(body), id = action + key, [data, setData] = useState<T | null>(() => keep ? kept.get(id)?.data as T ?? null : null), [problem, setProblem] = useState(''), [offline, setOffline] = useState(false), turn = useRef(0)
  const load = useCallback(async () => {
    const mine = ++turn.current
    try { const r = await ask<T>(action, JSON.parse(key)); if (mine !== turn.current) return; setServerNow(r.now); if (keep) kept.set(id, { at: Date.now(), data: r }); setData(r); setProblem(''); setOffline(false) }
    catch (e) { if (mine === turn.current) { setOffline(isOffline(e)); setProblem(messageOf(e)) } }
  }, [action, key, id, keep])
  useEffect(() => { const k = keep ? kept.get(id) : undefined; setData(k ? k.data as T : null); setProblem(''); if (!k || Date.now() - k.at >= keep) void load(); const t = every ? setInterval(() => { if (!document.hidden) void load() }, every) : 0; return () => { clearInterval(t); turn.current++ } }, [load, every, id, keep])
  useWake(() => void load())
  return { data, problem, offline, load }
}

// One connection for the app, opened when the first trip is watched. The messages are empty: they only say that the bus has moved.
let client: Promise<RealtimeClient> | null = null
const connect = () => client ??= import('@supabase/realtime-js').then(m => new m.RealtimeClient(import.meta.env.VITE_SUPABASE_URL.replace(/^http/, 'ws') + '/realtime/v1', { params: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY } }))
/** The bus of one child: asks again after each move of the bus, at most every 4 seconds, and every 15 seconds in any case. */
export function useBus(student: string) {
  const [data, setData] = useState<BusView | null>(null), [problem, setProblem] = useState(''), [offline, setOffline] = useState(false), road = useRef<{ for: string; points: [number, number][] | null } | null>(null), last = useRef(0), later = useRef(0), busy = useRef(false), turn = useRef(0)
  const load = useCallback(async () => {
    if (busy.current || document.hidden) return
    busy.current = true; last.current = Date.now(); const mine = turn.current
    try {
      let r = await ask<BusView>('portal_bus', { student, path: !road.current })
      const key = r.direction + (r.bus?.registration || '')
      if (road.current && road.current.for !== key) r = await ask<BusView>('portal_bus', { student, path: true })
      if (mine !== turn.current) return     // another child was chosen meanwhile
      if (r.road !== undefined && r.road !== null) road.current = { for: key, points: r.road.map(p => [p[0], p[1]]) }; else if (!road.current) road.current = { for: key, points: null }
      setServerNow(r.now); setData({ ...r, road: road.current.points }); setProblem(''); setOffline(false)
    } catch (e) { if (mine === turn.current) { setOffline(isOffline(e)); setProblem(messageOf(e)) } } finally { if (mine === turn.current) busy.current = false }
  }, [student])
  useEffect(() => { setData(null); setProblem(''); road.current = null; busy.current = false; void load(); const t = setInterval(load, 15_000); return () => { turn.current++; clearInterval(t); clearTimeout(later.current) } }, [load])
  useWake(() => void load())
  const channel = data?.channel || null
  useEffect(() => {
    if (!channel) return
    let c: RealtimeChannel | null = null, on = true
    void connect().then(k => { if (!on) return; c = k.channel(channel); c.on('broadcast', { event: 'moved' }, () => { clearTimeout(later.current); later.current = window.setTimeout(load, Math.max(150, 4000 - (Date.now() - last.current))) }).subscribe() }).catch(() => undefined)
    return () => { on = false; if (c) void connect().then(k => k.removeChannel(c!)) }
  }, [channel, load])
  return { data, problem, offline, load }
}

export const pushWorks = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
export const pushBlocked = () => pushWorks() && Notification.permission === 'denied'
export const pushAllowed = () => pushWorks() && Notification.permission === 'granted'
const within = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), ms))])

/** The background program of this portal, once it runs. On a slow phone its first start takes a while, because it stores the app for offline use. */
async function worker() {
  const reg = await navigator.serviceWorker.register('/transport-sw.js', { scope: BASE }), w = reg.installing ?? reg.waiting
  if (!reg.active && w) await within(new Promise<void>((yes, no) => { const f = () => { if (w.state === 'activated') yes(); else if (w.state === 'redundant') no(new Error('redundant')) }; w.addEventListener('statechange', f); f() }), 45_000)
  return reg
}
/** Gives this browser an address for messages and tells the server. `fresh`: an address from before is replaced, because it may be dead. */
async function register(fresh: boolean) {
  const { key } = await ask<{ key: string }>('push_key'), raw = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((key.length + 3) % 4))
  let s: PushSubscription | null
  try {
    const { pushManager } = await worker(), get = () => within(pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) }), 20_000)
    s = await pushManager.getSubscription()
    if (s && fresh) { await s.unsubscribe(); s = null }
    s ??= await get().catch(async () => { await (await pushManager.getSubscription())?.unsubscribe(); return get() })
  } catch { throw new Error('This phone could not be registered for notifications. Please try again later.') }
  await ask('parent_push', { subscription: s.toJSON() })
}
/** Must be called directly from the tap: an iPhone shows its question only then. So nothing may be waited for before it. */
export async function pushOn() {
  const answer = await Notification.requestPermission()
  if (answer === 'denied') throw new Error('Notifications are blocked. Allow them for this site in the phone or browser settings.')
  if (answer !== 'granted') throw new Error('The phone was not given permission. Switch it on again and choose “Allow”.')
  await register(true)
  await ask('portal_prefs', { notify: { all: true } })
}
/** The server stops first. What the browser still does after that cannot keep the switch on. */
export async function pushOff() { await ask('parent_push', { subscription: null }); await ask('portal_prefs', { notify: { all: false } }); void dropPush() }
/** The parent wants notifications and the phone allows them, but the address is missing: after signing in again, a new access code, or when the browser dropped it. */
export async function keepPush(home: Home) {
  if (!home.notify.all || !pushAllowed()) return false
  const reg = await navigator.serviceWorker.getRegistration(BASE)
  if (home.push && await reg?.pushManager.getSubscription()) return false
  await register(false); return true
}
/** Shows at once that notifications arrive on this phone. */
export const pushHello = async (title: string, body: string) => { await (await navigator.serviceWorker.getRegistration(BASE))?.showNotification(title, { body, icon: '/transport/portal-192.png', badge: '/transport/badge.png', tag: 'hello', data: { url: '/parent/#account' } }).catch(() => undefined) }
/** Forgets the push address of this browser. The server has already stopped using it. */
export const dropPush = async () => { const reg = await navigator.serviceWorker?.getRegistration(BASE).catch(() => undefined); await (await reg?.pushManager?.getSubscription().catch(() => null))?.unsubscribe().catch(() => false) }

/** "Android phone, Chrome", shown to the school next to the access of this parent. */
export function deviceName() {
  const u = navigator.userAgent, kind = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) || (/Mac/.test(u) && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(u) ? (/Mobile/.test(u) ? 'Android phone' : 'Android tablet') : /Windows/.test(u) ? 'Windows computer' : /Mac/.test(u) ? 'Mac' : 'Computer'
  const app = /SamsungBrowser/.test(u) ? 'Samsung Internet' : /Edg/.test(u) ? 'Edge' : /Firefox|FxiOS/.test(u) ? 'Firefox' : /Chrome|CriOS/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : ''
  return app ? `${kind}, ${app}` : kind
}
