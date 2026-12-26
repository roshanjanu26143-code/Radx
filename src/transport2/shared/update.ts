import { useSyncExternalStore } from 'react'
import { api, isOffline } from './api'
import { about, later, never, rest, type Memory, type Offer } from './reminders'
import { store } from './store'
import { VERSION } from './version'

// An update on the phone: load the new version next to the old one, check every file, switch, start again, and look whether it started.
// Until the new version has started, the old one is one cookie away: the small script in the head of parent.html and
// bus-device.html puts it back when the new one does not start.
export type Product = 'parent_portal' | 'bus_portal'
export type Reason = 'offline' | 'damaged' | 'gone' | 'start' | 'page'
type Listed = { path: string; size: number; sha256: string }
/** Written before the switch, read by the next start. failed: set by the script in the page, or here. */
type Switch = { from: string; to: string; title: string; about: string; at: number; failed?: Reason }
export type Update = { offer: Offer | null; memory: Memory | null; step: 'idle' | 'loading' | 'ready' | 'switching' | 'failed' | 'done'; percent: number; error: Reason | null; title: string }

const product: Product = /^\/bus-device/.test(location.pathname) ? 'bus_portal' : 'parent_portal'
const MEMORY = `radx-reminder-${product}`, SWITCH = `radx-switch-${product}`, ACTION = product === 'bus_portal' ? 'device_update' : 'portal_update'
let state: Update = { offer: null, memory: store.get<Memory>(MEMORY), step: 'idle', percent: 0, error: null, title: '' }
const readers = new Set<() => void>()
const set = (p: Partial<Update>) => { state = { ...state, ...p }; readers.forEach(f => f()) }
export const useUpdate = () => useSyncExternalStore(f => { readers.add(f); return () => { readers.delete(f) } }, () => state)
/** Every answer of the service that knows about updates ends here. */
export function offered(o: Offer | null) { if (JSON.stringify(o) !== JSON.stringify(state.offer)) set({ offer: o, ...(state.step === 'failed' && state.offer && o?.version !== state.offer.version ? { step: 'idle' } : {}) }) }

let token: string | null = null
/** The token of this phone, for the messages about an update. */
export const updatesFor = (t: string | null) => { token = t; void report() }
const say = (event: string, version: string, error?: string) => api<{ ok: boolean; build?: string; files?: Listed[] }>(ACTION, { event, version, error }, token)
const remember = (m: Memory) => { store.set(MEMORY, m); set({ memory: m }) }

export const remindLater = (o: Offer) => { remember(later(o, Date.now())); if (state.step === 'failed') set({ step: 'idle' }); void say('later', o.version).catch(() => undefined) }
export const dontAsk = (o: Offer) => { remember(never(o)); if (state.step === 'failed') set({ step: 'idle' }); void say('later', o.version).catch(() => undefined) }
export const closeResult = () => set({ step: 'idle' })
/** After a failed try of an update that is due: the app stays usable for an hour. */
export const useForNow = (o: Offer) => { remember(rest(o, Date.now())); set({ step: 'idle' }) }

class Failed extends Error { constructor(public reason: Reason) { super(reason) } }
const hex = async (b: ArrayBuffer) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('')
const cookie = (v: string) => { document.cookie = `radx_app_${product}=${v}; Path=/; Max-Age=34560000; SameSite=Lax; Secure` }

async function load(files: Listed[], build: string) {
  const total = files.reduce((n, f) => n + f.size, 0) || 1, todo = [...files]; let done = 0
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let f = todo.shift(); f; f = todo.shift()) {
      const url = `/assets/apps/${product}/${build}/${f.path}`
      const once = async (init?: RequestInit) => { const r = await fetch(url, init); return r.ok ? r.arrayBuffer() : null }
      const b = await once().catch(() => null) ?? await once({ cache: 'reload' }).catch(() => null)
      if (!b) throw new Failed('offline')
      if (b.byteLength !== f.size || await hex(b) !== f.sha256) { await caches?.open('radx-transport-2').then(c => c.delete(url)).catch(() => undefined); throw new Failed('damaged') }
      done += f.size; set({ percent: Math.floor(done / total * 100) })
    }
  }))
}
function failed(reason: Reason, version: string) {
  if (state.offer) remember(rest(state.offer, Date.now()))
  set({ step: 'failed', error: reason }); void say('failed', version, reason).catch(() => undefined)
}

let target: Offer | null = null
/** Loads and checks the new version. The app stays usable; the switch follows only when finish() is called at a quiet moment. */
export async function prepare(o: Offer) {
  if (state.step === 'loading' || state.step === 'ready' || state.step === 'switching') return
  target = o; set({ step: 'loading', percent: 0, error: null })
  try {
    const r = await say('started', o.version).catch(e => { throw new Failed(isOffline(e) ? 'offline' : 'gone') })
    if (!r.ok) throw new Failed('gone')
    if (r.build) await load(r.files ?? [], r.build)
    set({ step: 'ready', percent: 100 })
  } catch (e) { failed(e instanceof Failed ? e.reason : 'offline', o.version) }
}
/** Switches and starts again. The new page is fetched and looked at first, so a lost connection cannot leave the phone between two versions. */
export async function finish(quiet: () => boolean) {
  const o = target
  if (!o || state.step !== 'ready' || !quiet()) return
  set({ step: 'switching' }); cookie(o.version)
  try {
    const r = await fetch(location.pathname, { cache: 'no-store', headers: { Accept: 'text/html' } }).catch(() => null)
    if (!r?.ok) throw new Failed('offline')
    if (r.headers.get('x-radx-version') !== o.version || r.headers.get('x-radx-fallback')) throw new Failed('page')
    const html = await r.text()
    if (!quiet()) { cookie(VERSION); set({ step: 'ready' }); return }           // a trip has just started: wait for its end
    const scope = await navigator.serviceWorker?.getRegistration().then(x => x && new URL(x.scope).pathname).catch(() => undefined)
    if (scope) await caches.open('radx-transport-2').then(c => c.put(scope, new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))).catch(() => undefined)
    store.set(SWITCH, { from: VERSION, to: o.version, title: o.title, about: about(o), at: Date.now() } satisfies Switch)
    location.reload()
  } catch (e) { cookie(VERSION); failed(e instanceof Failed ? e.reason : 'offline', o.version) }
}

/** Called once the app is on the screen: this version works. */
let told: { version: string; reason: Reason } | null = null
export function started() {
  (window as { __radxStarted?: boolean }).__radxStarted = true
  const s = store.get<Switch>(SWITCH); if (!s) return
  store.set(SWITCH, null)
  if (!s.failed && s.to === VERSION) { store.set(MEMORY, null); set({ step: 'done', memory: null, title: s.title }); return }
  if (VERSION !== s.to) cookie(VERSION)
  // six hours of rest, so that a phone nobody looks at does not try the same version again and again
  remember({ for: s.about, until: Date.now() + 6 * 3600_000 })
  told = { version: s.to, reason: s.failed ?? 'page' }; set({ step: 'failed', error: told.reason }); void report()
}
/** A failure of the last start can only be told when the phone's token is known again. */
async function report() {
  if (!told || !token) return
  const t = told; told = null
  try { await say('failed', t.version, t.reason) } catch { told = t }
}
