import { useEffect } from 'react'
import { create } from 'zustand'
import { supabase } from '../../lib/supabase'
import { rpc, type Access, type Alert, type CameraList, type Permission } from './api'

/** One shared place for the warning, the person's rights and what they asked to open. */
interface SafetyState {
  schoolId: string; access: Access | null; loaded: boolean; alerts: Alert[]; alertsError: boolean
  /** set by "Review alert", "View camera" and links in notifications; the page that opens uses and clears it */
  openIncident: string | null; openCamera: string | null
  list: CameraList | null; listError: string
  set: (p: Partial<SafetyState>) => void
}
export const useSafety = create<SafetyState>(set => ({ schoolId: '', access: null, loaded: false, alerts: [], alertsError: false, openIncident: null, openCamera: null, list: null, listError: '', set: p => set(p) }))

export const can = (a: Access | null, p: Permission) => !!a?.permissions.includes(p)
export async function refreshAccess(schoolId: string) {
  // A server without Campus Safety, or no connection: the module stays hidden and the rest of Acadamix works as before.
  const access = await rpc<Access>('safety_my_access', { p_school_id: schoolId }).catch(() => null)
  const s = useSafety.getState()
  if (s.schoolId === schoolId) s.set({ access: access ?? s.access, loaded: true })
}
export async function refreshAlerts(schoolId: string) {
  try { const alerts = await rpc<Alert[]>('safety_active_alerts', { p_school_id: schoolId }); if (useSafety.getState().schoolId === schoolId) useSafety.setState({ alerts, alertsError: false }) }
  catch { useSafety.setState({ alertsError: true }) }   // the last known warning stays on screen
}
export async function refreshCameras(schoolId: string) {
  try { const list = await rpc<CameraList>('safety_cameras', { p_school_id: schoolId }); if (useSafety.getState().schoolId === schoolId) useSafety.setState({ list, listError: '' }) }
  catch (e) { useSafety.setState({ listError: e instanceof Error ? e.message : 'Could not load the cameras.' }) }
}

/** Mounted once for the whole app. New alerts arrive at once through Realtime; the regular check covers a lost connection. */
export function useSafetyFeed(schoolId: string) {
  const available = useSafety(s => s.access?.available && s.schoolId === schoolId)
  useEffect(() => {
    useSafety.setState({ schoolId, access: null, loaded: false, alerts: [], list: null, listError: '' })
    if (!schoolId) return
    void refreshAccess(schoolId)
    const t = window.setInterval(() => void refreshAccess(schoolId), 5 * 60_000)
    return () => window.clearInterval(t)
  }, [schoolId])
  useEffect(() => {
    if (!available) return
    let channel: ReturnType<typeof supabase.channel> | null = null, on = true
    const check = () => { if (document.visibilityState !== 'hidden') void refreshAlerts(schoolId) }
    void refreshAlerts(schoolId)
    void supabase.auth.getUser().then(({ data }) => {
      if (!on || !data.user) return
      channel = supabase.channel('campus-safety-' + data.user.id).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'safety_notifications', filter: 'user_id=eq.' + data.user.id }, () => void refreshAlerts(schoolId)).subscribe()
    })
    const t = window.setInterval(check, 10_000)
    document.addEventListener('visibilitychange', check)
    return () => { on = false; window.clearInterval(t); document.removeEventListener('visibilitychange', check); if (channel) void supabase.removeChannel(channel) }
  }, [available, schoolId])
}
/** Camera list for a page, refreshed while the page is open. */
export function useCameras(schoolId: string, seconds = 10) {
  const list = useSafety(s => s.list), error = useSafety(s => s.listError)
  useEffect(() => { void refreshCameras(schoolId); const t = window.setInterval(() => void refreshCameras(schoolId), seconds * 1000); return () => window.clearInterval(t) }, [schoolId, seconds])
  return { list, error, reload: () => refreshCameras(schoolId) }
}

const PAGES: [string, Permission[]][] = [
  ['Safety Overview', ['view_overview']], ['Live CCTV Monitoring', ['view_feeds']], ['AI Detection Alerts', ['view_incidents']], ['Incident Centre', ['view_incidents']],
  ['Camera Management', ['register_cameras', 'configure_detection']], ['Camera Locations', ['view_overview', 'register_cameras', 'edit_locations', 'view_incidents']],
  ['Safety Analytics', ['view_overview', 'export_reports']], ['Incident Reports', ['export_reports']], ['Safety Settings', ['manage_retention', 'configure_detection']],
]
export const SAFETY_PAGES = PAGES.map(p => p[0])
/** Menu pages for this person. Empty = the module is not shown. A school without it in its plan sees one page that says so (Admin only). */
export function safetyPages(a: Access | null): string[] {
  if (!a?.available) return []
  if (!a.entitled && !a.active) return a.role === 'Admin' ? ['Safety Overview'] : []
  return PAGES.filter(([, need]) => need.some(p => a.permissions.includes(p))).map(p => p[0])
}
