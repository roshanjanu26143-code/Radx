import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'

/** Every read and write of the hostel goes through hostel_* database functions. They check the page, the hostel role, the building and the plan. */
export type Right = 'buildings' | 'allocate' | 'attendance' | 'visitor_register' | 'visitor_approve' | 'mess' | 'complaints' | 'fees' | 'leave_review' | 'leave_approve' | 'movement' | 'settings'
export type Building = { id: string; name: string; code: string; type: 'boys' | 'girls'; address: string; floors: number; status: 'active' | 'maintenance'; warden_id: string | null; warden: string | null }
export type Room = { id: string; building_id: string; number: string; floor: number; type: string; beds: number; facilities: string[]; status: 'active' | 'maintenance'; note: string }
export type Student = { id: string; name: string; admission_no: string; standard: string; section: string; gender: string; photo: string | null }
export type Contact = { relation: string; name: string; phone: string }
export type Resident = Student & { contacts?: Contact[]; allocation_id: string; building_id: string; room_id: string; bed: number; joined_on: string; year: string; left_school: boolean; out: boolean }
export type Slot = { key: string; name: string; time: string }
export type Settings = {
  room_types: { name: string; beds: number }[]; facilities: string[]; sessions: Slot[]; meals: Slot[]; attendance: { back_days: number; absent_days: number }
  leave: { review_required: boolean; max_days: number; types: string[] }; visitors: { approval_required: boolean; id_required: boolean; from: string; to: string }
  complaint_hours: Record<Priority, number>; alerts: Record<string, boolean>; role_permissions: Record<string, Right[]>
}
export type Priority = 'urgent' | 'high' | 'medium' | 'low'
export type Context = { today: string; settings: Settings; me: { admin: boolean; person_id: string | null; role: string | null; rights: Right[] }; buildings: Building[]; rooms: Room[]; residents: Resident[]; staff: { id: string; name: string; role: string }[] }
export type Alert = { kind: string; tone: 'red' | 'amber' | 'blue'; page: string; title: string; text: string }
export type Activity = { kind: string; text: string; at: string }
export type Who = { student_id: string; student: string; photo: string | null; standard: string; section: string; room: string | null; room_id: string | null }
export type Overview = {
  on_leave: number; leave_waiting: number; complaints: { open: number; overdue: number }; visitors: { waiting: number; inside: number }; fees: { due: number; students: number } | null; collection: { month: string; amount: number }[] | null
  attendance: { date: string; present: number; absent: number; away: number }[]; absent: (Who & { session: string; building_id: string; note: string; at: string })[]; alerts: Alert[]; activity: Activity[]
}
export type PageProps = {
  schoolId: string; academicYear: string; ctx: Context; reload: () => Promise<void>; notify: (message: string) => void
  /** pages of the hostel this user can open */
  pages: string[]; onPage: (page: string) => void; openCollect?: (studentId: string) => void
  /** what the hostel role allows; the database checks it again */
  can: (right: Right) => boolean
}

export async function call<T = void>(schoolId: string, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc('hostel_' + name, { p_school_id: schoolId, ...args })
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'The server could not be reached. Check the connection and try again.' : error.message)
  return data as T
}
/** Reads through a function and reads again when its values change. An answer to an older question is dropped. */
export function useCall<T>(schoolId: string, name: string, args: Record<string, unknown> = {}, on = true) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(''), key = JSON.stringify(args), turn = useRef(0)
  const reload = useCallback(async () => {
    const mine = ++turn.current
    try { const d = await call<T>(schoolId, name, JSON.parse(key)); if (mine === turn.current) { setData(d); setError('') } } catch (e) { if (mine === turn.current) setError((e as Error).message) }
  }, [schoolId, name, key])
  useEffect(() => { if (on) void reload(); const t = turn; return () => { t.current++ } }, [reload, on])
  return { data, error, reload }
}
/** Runs one change at a time and keeps what went wrong. */
export function useAct() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const act = async (work: () => Promise<unknown>) => { setBusy(true); setError(''); try { await work(); return true } catch (e) { setError((e as Error).message); return false } finally { setBusy(false) } }
  return { busy, error, act, setError }
}

const BUCKET = 'hostel-files'
export async function saveFile(schoolId: string, kind: 'visitors' | 'complaints', picture: Blob): Promise<string> {
  const path = schoolId + '/' + kind + '/' + crypto.randomUUID() + '.jpg', { error } = await supabase.storage.from(BUCKET).upload(path, picture, { contentType: 'image/jpeg', upsert: false })
  if (error) throw new Error('The picture could not be uploaded: ' + error.message)
  return path
}
export async function fileLink(path: string) { const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 900); return data?.signedUrl || null }

export const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
export const stamp = (t?: string | null) => t ? new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''
export const floorName = (f: number) => f === 0 ? 'Ground floor' : 'Floor ' + f
export const capital = (s: string) => { const t = s.replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1) }
export const has = (text: string, ...values: (string | null | undefined)[]) => { const q = text.trim().toLowerCase(); return !q || values.some(v => v?.toLowerCase().includes(q)) }
export const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many)

export type RoomState = 'empty' | 'partly' | 'full' | 'over' | 'maintenance'
export type RoomView = Room & { building: Building; people: Resident[]; free: number; state: RoomState }
export const ROOM_STATE: Record<RoomState, [string, 'grey' | 'green' | 'amber' | 'red' | 'blue']> = { empty: ['Empty', 'green'], partly: ['Beds free', 'green'], full: ['Full', 'amber'], over: ['Over capacity', 'red'], maintenance: ['Maintenance', 'grey'] }
/** Rooms with who lives in them. A closed room or building has no free beds. */
export function roomViews(ctx: Context): RoomView[] {
  const buildings = new Map(ctx.buildings.map(b => [b.id, b])), people = new Map<string, Resident[]>()
  for (const r of ctx.residents) people.set(r.room_id, [...(people.get(r.room_id) || []), r])
  return ctx.rooms.flatMap(room => {
    const building = buildings.get(room.building_id); if (!building) return []
    const list = (people.get(room.id) || []).sort((a, b) => a.bed - b.bed), closed = room.status !== 'active' || building.status !== 'active'
    return [{ ...room, building, people: list, free: closed ? 0 : Math.max(0, room.beds - list.length), state: closed ? 'maintenance' as const : list.length > room.beds ? 'over' as const : list.length === room.beds ? 'full' as const : list.length ? 'partly' as const : 'empty' as const }]
  })
}
export const freeBeds = (r: RoomView) => r.state === 'maintenance' ? [] : Array.from({ length: r.beds }, (_, i) => i + 1).filter(b => !r.people.some(p => p.bed === b))
const sex = (g: string) => /^(m|male|boy)$/i.test(g.trim()) ? 'boys' : /^(f|female|girl)$/i.test(g.trim()) ? 'girls' : ''
export const fits = (s: { gender: string }, b: Building) => { const g = sex(s.gender); return !!s.gender.trim() && (!g || g === b.type) }
export type Suggestion = { room: RoomView; bed: number; reason: string }
/** Beds that suit a student: classmates first, then rooms that are already in use, so that empty rooms stay whole. Made here from the hostel's own records. */
export function suggestBeds(rooms: RoomView[], s: Student, not?: string): Suggestion[] {
  return rooms.filter(r => r.free > 0 && r.id !== not && fits(s, r.building)).map(r => {
    const same = r.people.filter(p => p.standard === s.standard).length, others = r.people.length - same
    return { room: r, bed: freeBeds(r)[0], score: same * 10 + (r.people.length ? 3 : 0) - others * 2 + r.people.length / r.beds, reason: same ? plural(same, 'roommate') + ' from ' + s.standard : r.people.length ? plural(r.people.length, 'student') + ' already there' : 'Empty room' }
  }).sort((a, b) => b.score - a.score || a.room.number.localeCompare(b.room.number, undefined, { numeric: true })).slice(0, 3)
}
