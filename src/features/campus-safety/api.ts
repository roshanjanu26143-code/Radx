import { supabase } from '../../lib/supabase'

/** Everything here is checked again by the database for the signed-in person; the screens only hide what cannot be used. */
export type Permission = 'view_overview' | 'view_feeds' | 'register_cameras' | 'edit_locations' | 'configure_detection' | 'view_incidents' | 'view_evidence' | 'acknowledge' | 'confirm' | 'resolve' | 'export_reports' | 'manage_retention'
export type Priority = 'critical' | 'high' | 'informational'
export type IncidentStatus = 'new' | 'awaiting_review' | 'acknowledged' | 'under_investigation' | 'confirmed' | 'false_alert' | 'resolved' | 'escalated'
export type Access = {
  available: boolean; entitled?: boolean; active?: boolean; plan_name?: string; role?: string; permissions: Permission[]; features?: Record<string, boolean>
  camera_scope?: 'all' | 'selected'; notice_accepted?: boolean; simulation_enabled?: boolean; limits?: Record<string, number | null> | null
}
export type Alert = {
  id: string; incident_no: string; kind: 'detection' | 'health'; title: string; priority: Priority; status: IncidentStatus; detected_at: string; is_simulated: boolean
  building_name: string | null; floor_name: string | null; place_name: string | null; location_state: LocationState; camera_id: string | null; camera_code: string; camera_name: string; escalation_level: number
  can_review: boolean; can_acknowledge: boolean; can_view_camera: boolean
}
export type LocationState = 'ok' | 'missing' | 'outdated' | 'none'
export type Place = 'room' | 'corridor' | 'staircase' | 'entrance' | 'outdoor' | 'other'
export type CameraLocation = {
  state: LocationState; building_id?: string | null; building_name?: string | null; floor_id?: string | null; floor_name?: string | null; level?: number; room_id?: string | null; place?: Place; place_name?: string | null; place_label?: string
  x?: number; z?: number; mount_height?: number; rotation?: number; fov?: number; range_m?: number
}
export type ConnectionKind = 'onvif' | 'rtsp' | 'nvr'
export type Camera = {
  id: string; code: string; name: string; is_simulated: boolean; is_enabled: boolean; ai_enabled: boolean; recording: 'none' | 'external'
  status: 'online' | 'offline' | 'connecting' | 'error'; recording_status: 'recording' | 'not_recording' | 'unknown'; ai_status: 'running' | 'off' | 'unavailable'; status_code: string | null
  last_connected_at: string | null; last_heartbeat_at: string | null; connection_id: string | null; connection_kind: ConnectionKind | null; channel: number | null; location: CameraLocation; can_view: boolean; open_incidents: number; top_priority: Priority | null
}
export type Connection = { id: string; kind: ConnectionKind; label: string; gateway_id: string; status: Camera['status']; error_code: string | null; last_ok_at: string | null; sealed_at: string; cameras: number }
export type Gateway = { id: string; name: string; status: 'pending' | 'online' | 'offline'; version: string | null; capabilities: string[]; engine: { detector?: string; models?: string[]; waiting?: number; seconds_behind?: number }; public_key: string | null; last_heartbeat_at: string | null; paired_at: string | null; pairing_expires_at: string | null }
export type CameraList = { cameras: Camera[]; connections: Connection[]; gateways: Gateway[] }
export type IncidentRow = {
  id: string; incident_no: string; kind: 'detection' | 'health'; title: string; category: string; priority: Priority; status: IncidentStatus; confidence: number | null; detected_at: string; last_event_at: string; event_count: number
  camera_id: string | null; camera_code: string; camera_name: string; building_name: string | null; floor_name: string | null; place_name: string | null; location_state: LocationState; is_simulated: boolean; escalation_level: number
  assigned_to: string | null; assigned_name: string | null; acknowledged_at: string | null; closed_at: string | null; has_evidence: boolean
}
export type Channel = 'in_app' | 'push' | 'sms' | 'whatsapp' | 'email'
export type Delivery = { channel: Channel; status: 'queued' | 'sending' | 'sent' | 'delivered' | 'failed' | 'not_sent'; reason: string | null; at: string }
export type Incident = IncidentRow & {
  received_at: string; building_id: string | null; floor_id: string | null; level: number | null; room_id: string | null; location: CameraLocation; resolution_notes: string | null; confirmed_at: string | null; camera_exists: boolean
  location_now: CameraLocation | null; can_view_camera: boolean
  evidence: { id: string; mime: string; bytes: number; status: 'uploading' | 'stored' | 'deleted'; captured_at: string; expires_at: string }[] | null
  timeline: { at: string; action: string; actor: string; role: string | null; from: string | null; to: string | null; note: string | null; details: Record<string, unknown> }[]
  deliveries: { name: string; role: string; stage: number; channels: Delivery[] }[] | null
  assignees: { user_id: string; name: string; role: string }[] | null
}
export type Rule = { category_key: string; is_enabled: boolean; priority: Priority; min_confidence: number; persist_seconds: number; cooldown_seconds: number; threshold: number | null; active_from: string | null; active_until: string | null; active_days: number[]; group_id: string | null; source: 'default' | 'school' | 'camera' }
export type Zone = { id?: string; name: string; kind: 'restricted' | 'ignore'; polygon: [number, number][] }
export type RuleSet = { categories: { key: string; group: 'movement' | 'incident' | 'security'; name: string; description: string; maturity: 'standard' | 'experimental' | 'needs_model'; in_plan: boolean; uses_threshold: boolean; supported: boolean; rule: Rule }[]; zones: Zone[]; groups: { id: string; name: string }[] }

export async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(friendly(error.message))
  return data as T
}
const friendly = (m: string) => /schema cache|could not find the function/i.test(m) ? 'Campus Safety is not set up on the server yet.' : /failed to fetch|networkerror|load failed/i.test(m) ? 'No connection. Check your internet and try again.' : /violates|invalid input|null value/i.test(m) ? 'One of the values is not valid. Check the form.' : m
export const errorText = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong. Try again.'

export async function media<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('safety-media', { body })
  if (error) { const res = (error as { context?: Response }).context; const detail = await res?.json?.().catch(() => null); throw new Error(detail?.error ?? 'The file could not be opened. Try again.') }
  return data as T
}

const b64 = (b: ArrayBuffer | Uint8Array) => { const a = b instanceof Uint8Array ? b : new Uint8Array(b); let s = ''; for (const c of a) s += String.fromCharCode(c); return btoa(s) }
export type ConnectionDetails = { host: string; port?: number; path?: string; username?: string; password?: string; tls?: boolean }
/** Locks the camera address and sign-in with the gateway's public key, here in the browser. Only that gateway can open it; Acadamix cannot. */
export async function seal(publicKey: string, details: ConnectionDetails) {
  const rsa = await crypto.subtle.importKey('spki', Uint8Array.from(atob(publicKey), c => c.charCodeAt(0)), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
  const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, new TextEncoder().encode(JSON.stringify(details)))
  return { key: b64(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, rsa, await crypto.subtle.exportKey('raw', aes))), iv: b64(iv), data: b64(data) }
}

// ---- wording
export const PRIORITY: Record<Priority, string> = { critical: 'Critical', high: 'High', informational: 'Information' }
export const STATUS: Record<IncidentStatus, string> = { new: 'New', awaiting_review: 'Awaiting staff verification', acknowledged: 'Acknowledged', under_investigation: 'Under investigation', confirmed: 'Confirmed by staff', false_alert: 'False alert', resolved: 'Resolved', escalated: 'Escalated' }
export const CHANNEL: Record<Channel, string> = { in_app: 'In Acadamix', push: 'Browser', sms: 'SMS', whatsapp: 'WhatsApp', email: 'Email' }
export const DELIVERY: Record<Delivery['status'], string> = { queued: 'Waiting', sending: 'Sending', sent: 'Sent', delivered: 'Delivered', failed: 'Failed', not_sent: 'Not sent' }
export const KIND: Record<ConnectionKind, string> = { onvif: 'ONVIF camera', rtsp: 'Video address (RTSP)', nvr: 'Recorder (NVR or DVR)' }
export const PLACE: Record<Place, string> = { room: 'Room', corridor: 'Corridor', staircase: 'Staircase', entrance: 'Entrance', outdoor: 'Outdoors', other: 'Other place' }
/** Why a camera does not work, and what to do. */
export const PROBLEM: Record<string, { title: string; help: string }> = {
  unreachable: { title: 'The camera cannot be reached', help: 'Check that the camera has power, the address and port are right, and the gateway is on the same network.' },
  auth_failed: { title: 'The camera refused the sign-in', help: 'Check the user name and password. Some cameras need a separate ONVIF user, created on the camera itself.' },
  no_stream: { title: 'Signed in, but there is no video', help: 'Check the video path or channel number, and that this channel is turned on.' },
  not_supported: { title: 'The device answered in a way we do not support', help: 'It may use its own protocol only. Turn on ONVIF or RTSP in its settings, or connect it through a recorder that supports them.' },
  bad_details: { title: 'The connection details are incomplete', help: 'Check the address, port, path and channel number.' },
  stream_lost: { title: 'The video stopped', help: 'The gateway keeps trying to connect again. Check the cable and power if this stays.' },
  gateway_offline: { title: 'The safety gateway is offline', help: 'Check that the gateway computer is on and has internet.' },
  not_connected: { title: 'Not connected yet', help: 'This camera is planned. Add its connection when it is installed.' },
  turned_off: { title: 'Turned off by the school', help: 'Turn the camera on to use it.' }, simulated: { title: 'Simulated camera', help: 'It has no video.' },
}
export const placeText = (l: { building_name?: string | null; floor_name?: string | null; place_name?: string | null }) => [l.building_name, [l.floor_name, l.place_name].filter(Boolean).join(' ')].filter(Boolean).join(' – ') || 'Location not set'
export const cameraState = (c: Camera): { text: string; tone: 'good' | 'warn' | 'bad' | 'mute' } =>
  c.is_simulated ? { text: 'Simulated', tone: 'mute' } : !c.is_enabled ? { text: 'Turned off', tone: 'mute' } : !c.connection_id ? { text: 'Not connected yet', tone: 'mute' }
  : c.status === 'online' ? { text: 'Online', tone: 'good' } : c.status === 'connecting' ? { text: 'Connecting', tone: 'warn' } : c.status === 'error' ? { text: 'Connection error', tone: 'bad' } : { text: 'Offline', tone: 'bad' }
const IST = 'Asia/Kolkata'
export const time = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso)).toUpperCase()
export const dateTime = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso))
export const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(d)
export const ago = (iso: string | null) => { if (!iso) return 'never'; const s = Math.max(0, (Date.now() - +new Date(iso)) / 1000); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : s < 86400 ? Math.floor(s / 3600) + ' h ago' : Math.floor(s / 86400) + ' days ago' }
export const duration = (s: number | null) => s === null ? '–' : s < 60 ? Math.round(s) + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h'
