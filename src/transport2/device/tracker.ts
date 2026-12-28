import { api, ApiError, isOffline, store } from '../shared/api'
import { setServerNow } from '../shared/ui'
import type { Trip } from '../shared/types'
import { VERSION as APP } from '../shared/version'
import * as queue from './queue'

export const VERSION = APP === 'original' ? 'web 2.0' : 'web ' + APP
export type Gps = 'starting' | 'ok' | 'weak' | 'searching' | 'blocked' | 'off' | 'none'
export type Fix = { lat: number; lng: number; accuracy: number | null; speed: number | null; heading: number | null; at: number }
export type Status = { native: boolean; gps: Gps; fix: Fix | null; queued: number; lastSync: number | null; online: boolean; error: string; battery: number | null; charging: boolean | null; awake: boolean; background: boolean; asking: boolean; tracking: boolean; trip: Trip | null; ended: string }
/** Positions are kept only during a trip (`track`) and from shortly before the next planned one (`from`). An older server says neither: then always. */
export type Config = { moving_seconds: number; idle_seconds: number; track?: boolean; from?: string | null }

/** What the Android app offers to this page. It does the GPS and the sending itself, also while the screen is off. */
type Native = { start(token: string, api: string, config: string): void; stop(): void; status(): string; sync(): void; fixPermissions(): void; info(): string }
export const native = () => (window as { RadxBus?: Native }).RadxBus

export const TOKEN = 'transport-device-token'
export const deviceInfo = () => {
  if (native()) return { ...JSON.parse(native()!.info()) as { platform: string; model: string; version: string } }
  const ua = navigator.userAgent, model = /Android [\d.]+; ([^;)]+)/.exec(ua)?.[1]
  return { platform: /Android/.test(ua) ? 'Android browser' : 'Browser', model: model && model !== 'K' ? model : /Android/.test(ua) ? 'Android phone' : 'Browser', version: VERSION }
}

/** Reads the GPS of this phone, keeps every position until the school has it, and sends in batches. */
export class Tracker {
  status: Status = { native: !!native(), gps: 'starting', fix: null, queued: 0, lastSync: store.get<number>('transport-device-sync'), online: navigator.onLine, error: '', battery: null, charging: null, awake: false, background: !!native(), asking: false, tracking: true, trip: null, ended: '' }
  private config: Config = { moving_seconds: 10, idle_seconds: 60 }
  private watch = 0; private timers: number[] = []; private last: { lat: number; lng: number; at: number } | null = null
  private skew = store.get<number>('transport-device-skew') || 0; private busy = false; private wait = 0; private nextTry = 0; private lock: WakeLockSentinel | null = null; private running = false
  constructor(private token: string, private changed: (s: Status) => void) {}
  private set(p: Partial<Status>) { this.status = { ...this.status, ...p, tracking: this.tracking() }; if (this.running) this.changed(this.status) }

  private tracking() { const c = this.config; return c.track !== false || (!!c.from && Date.now() + this.skew >= Date.parse(c.from)) }

  configure(c: Config) { this.config = c; native()?.start(this.token, `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/transport-api`, JSON.stringify(c)) }
  start() {
    this.running = true
    addEventListener('online', this.net); addEventListener('offline', this.net); document.addEventListener('visibilitychange', this.seen)
    void this.stayAwake()
    if (native()) { this.configure(this.config); this.readNative(); this.timers.push(window.setInterval(this.readNative, 2000)); return }
    void navigator.storage?.persist?.().catch(() => false)
    void queue.count().then(n => this.set({ queued: n })).catch(() => undefined)
    void (navigator as { getBattery?: () => Promise<{ level: number; charging: boolean; addEventListener(e: string, f: () => void): void }> }).getBattery?.().then(b => { const f = () => this.set({ battery: Math.round(b.level * 100), charging: b.charging }); f(); b.addEventListener('levelchange', f); b.addEventListener('chargingchange', f) }).catch(() => undefined)
    this.listen(); this.timers.push(window.setInterval(this.beat, 2000))
  }
  stop() {
    this.running = false; navigator.geolocation?.clearWatch(this.watch); this.timers.forEach(clearInterval); this.timers = []
    removeEventListener('online', this.net); removeEventListener('offline', this.net); document.removeEventListener('visibilitychange', this.seen); void this.lock?.release().catch(() => undefined)
  }
  private net = () => { this.set({ online: navigator.onLine }); if (navigator.onLine) { this.wait = 0; this.nextTry = 0; void this.sync() } }
  private seen = () => { if (!document.hidden) { void this.stayAwake(); if (!native()) { this.listen(); void this.sync() } } }
  private async stayAwake() { try { this.lock = await navigator.wakeLock.request('screen'); this.set({ awake: true }); this.lock.addEventListener('release', () => this.set({ awake: false })) } catch { this.set({ awake: false }) } }

  private readNative = () => {
    try {
      const s = JSON.parse(native()!.status()) as Partial<Status>
      if (s.ended) { this.end(s.ended); return }
      this.set(s)
    } catch { this.set({ error: 'The Android app does not answer. Please restart it.' }) }
  }
  fixPermissions() { if (native()) native()!.fixPermissions(); else this.listen() }

  private listen() {
    if (!navigator.geolocation) { this.set({ gps: 'none' }); return }
    navigator.geolocation.clearWatch(this.watch)
    // until somebody answers the question of the phone there is neither a place nor an error
    navigator.permissions?.query({ name: 'geolocation' }).then(p => { const f = () => this.set({ asking: p.state === 'prompt' }); f(); p.onchange = f }).catch(() => {})
    this.watch = navigator.geolocation.watchPosition(this.seenAt, e => this.set({ gps: e.code === 1 ? 'blocked' : e.code === 2 ? 'off' : 'searching' }), { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 })
  }
  private seenAt = (g: GeolocationPosition) => {
    const c = g.coords, now = Date.now(), speed = c.speed === null || Number.isNaN(c.speed) ? null : Math.round(c.speed * 36) / 10, heading = c.heading === null || Number.isNaN(c.heading) ? null : Math.round(c.heading)
    this.set({ asking: false, gps: c.accuracy > 100 ? 'weak' : 'ok', fix: { lat: c.latitude, lng: c.longitude, accuracy: Math.round(c.accuracy), speed, heading, at: now } })
    if (c.accuracy > 200) return // a guess from the mobile network, not a place on a road
    if (!this.tracking()) return // no trip: where the bus is stays on this phone
    const moved = this.last ? metres(this.last.lat, this.last.lng, c.latitude, c.longitude) : Infinity, moving = (speed ?? 0) >= 5 || moved > Math.max(40, c.accuracy)
    if (this.last && now - this.last.at < (moving ? this.config.moving_seconds : this.config.idle_seconds) * 1000 - 500) return
    this.last = { lat: c.latitude, lng: c.longitude, at: now }
    void queue.add({ lat: c.latitude, lng: c.longitude, speed, heading, accuracy: Math.round(c.accuracy), t: now + this.skew })
      .then(() => this.sync()).catch(() => this.set({ error: 'This phone has no space left to keep positions.' }))
  }
  private beat = () => {
    if (this.status.fix && Date.now() - this.status.fix.at > 90_000 && this.status.gps === 'ok') this.set({ gps: 'searching' })
    if (Date.now() - (this.status.lastSync || 0) > this.config.idle_seconds * 1000 || this.status.queued) void this.sync()
  }

  /** Sends what is waiting. A batch leaves the phone's memory only after the school confirmed it. */
  sync = async (now = false) => {
    if (native()) { native()!.sync(); return }
    if (now) this.nextTry = 0
    if (this.busy || !this.running || Date.now() < this.nextTry) return
    this.busy = true
    try {
      for (;;) {
        const { keys, points } = await queue.take(200), waiting = await queue.count()
        const r = await api<{ now: string; config: Config; trip: Trip | null }>('device_sync', { points, status: { battery: this.status.battery, charging: this.status.charging, queued: Math.max(0, waiting - keys.length), gps: this.status.gps, network: (navigator as { connection?: { effectiveType?: string } }).connection?.effectiveType || 'online', background: false, version: VERSION } }, this.token)
        if (keys.length) await queue.drop(keys)
        this.skew = Math.abs(Date.parse(r.now) - Date.now()) > 20_000 ? Date.parse(r.now) - Date.now() : 0; store.set('transport-device-skew', this.skew || null); setServerNow(r.now)
        this.config = r.config; store.set('transport-device-sync', Date.now()); this.wait = 0; this.nextTry = Date.now() + 4000
        const left = await queue.count(); this.set({ lastSync: Date.now(), queued: left, error: '', online: true, trip: r.trip })
        if (!left || keys.length < 200) break
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { this.end(e.message); return }
      this.wait = Math.min(120_000, Math.max(5000, this.wait * 2)); this.nextTry = Date.now() + this.wait
      this.set({ queued: await queue.count().catch(() => this.status.queued), ...(isOffline(e) ? { online: false, error: '' } : { error: (e as Error).message }) })
    } finally { this.busy = false }
  }
  /** The school revoked or replaced this device. Its key is removed from the phone. */
  end(reason: string) { this.set({ ended: reason }); this.stop(); store.set(TOKEN, null); store.set('transport-device-sync', null); store.set('transport-device-state', null); native()?.stop(); void queue.clear().catch(() => undefined) }
}
function metres(aLat: number, aLng: number, bLat: number, bLng: number) { const r = Math.PI / 180, x = Math.sin((bLat - aLat) * r / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin((bLng - aLng) * r / 2) ** 2; return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(x))) }
