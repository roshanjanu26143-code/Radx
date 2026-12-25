import { useEffect, useSyncExternalStore } from 'react'
import { supabase } from '../../lib/supabase'

/**
 * What this school's plan includes, read from the database (get_school_entitlements).
 * It only decides what the screen shows. The database refuses the operation on its own, so changing this in a browser gives nothing.
 */
export type Entitlements = {
  school_id: string; plan_code: string; plan_name: string; status: string; has_access: boolean; can_write: boolean; enforcement: 'enforce' | 'monitor'
  expiry_mode: string; expiry_allowed: string[]; features: Record<string, boolean>; limits: Record<string, { name: string; unit: string; configured: boolean; unlimited: boolean; value: number | null }>
  trial_ends_at: string | null; current_period_end: string | null; grace_ends_at: string | null
}
let current: Entitlements | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(fn => fn())
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }

export async function refreshEntitlements(schoolId: string) {
  const { data, error } = await supabase.rpc('get_school_entitlements', { p_school_id: schoolId })
  // If it cannot be read, nothing is locked on screen; the server still applies the plan.
  if (!error && data) { current = data as Entitlements; emit() } else if (current && current.school_id !== schoolId) { current = null; emit() }
}
export function useEntitlements(schoolId?: string): Entitlements | null {
  const value = useSyncExternalStore(subscribe, () => current)
  useEffect(() => {
    if (!schoolId) return
    void refreshEntitlements(schoolId)
    const timer = window.setInterval(() => void refreshEntitlements(schoolId), 5 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [schoolId])
  return !value || (schoolId && value.school_id !== schoolId) ? null : value
}
export const isLocked = (e: Entitlements | null, feature: string) => !!e && e.enforcement === 'enforce' && e.features[feature] === false

/** For buttons inside a page. Returns true when the plan includes the feature, otherwise opens the "not in your plan" dialog. */
export function allowFeature(feature: string): boolean {
  if (!isLocked(current, feature)) return true
  window.dispatchEvent(new CustomEvent('acadamix:locked-feature', { detail: feature }))
  return false
}

const PAGE_FEATURE: Record<string, string> = {
  'Admission/Create Student': 'admission.students', 'Admission/Create Teacher': 'admission.employees', 'Admission/Create Staff': 'admission.employees', 'Admission/Create Driver & Cleaner': 'admission.employees', 'Admission/Documentation': 'admission.documents',
  'Academic/Standards': 'academic.standards', 'Academic/Subjects': 'academic.subjects', 'Academic/Timetable': 'academic.timetable', 'Academic/Exam Schedule': 'academic.exams', 'Academic/Attendance Reports': 'academic.attendance_reports',
  'Academic/Seat Allotment': 'academic.seat_allotment', 'Academic/Student Performance': 'academic.performance', 'Academic/Marks Entry': 'academic.marks',
  'Transport/Live tracking': 'transport.live_tracking', 'Transport/Bus Devices': 'transport.live_tracking', 'Transport/Parent Access': 'transport.live_tracking', 'Transport/Routes': 'transport.management', 'Transport/Students': 'transport.management', 'Transport/Buses': 'transport.management',
  'Hostel/Hostel Overview': 'hostel.management', 'Hostel/Hostel Buildings': 'hostel.management', 'Hostel/Rooms & Beds': 'hostel.management', 'Hostel/Hostel Allocation': 'hostel.management', 'Hostel/Hostel Attendance': 'hostel.management', 'Hostel/Hostel Visitors': 'hostel.management', 'Hostel/Food & Mess': 'hostel.management', 'Hostel/Hostel Complaints': 'hostel.management', 'Hostel/Hostel Fees': 'hostel.management', 'Hostel/Hostel Leave': 'hostel.management', 'Hostel/Hostel Staff': 'hostel.management', 'Hostel/Hostel Reports': 'hostel.management', 'Hostel/Hostel Settings': 'hostel.management',
  'Peoples/Students': 'peoples.records', 'Peoples/Teachers': 'peoples.records', 'Peoples/Staff': 'peoples.records', 'Peoples/Driver & Cleaner': 'peoples.records', 'Academic/Teacher Allotment': 'peoples.teacher_allotment',
  'Academic/Announcements': 'peoples.announcements', 'Peoples/Parent Book': 'peoples.parent_book', 'Academic/Attendance': 'academic.attendance',
  'Finance/Fees Structure': 'finance.fee_structures', 'Finance/Finance': 'finance.fees', 'Finance/Fees': 'finance.fees', 'Finance/Pending Fees': 'finance.fees',
  'Settings/Audit Log': 'settings.audit_log',
  'School Plan/School Design': 'school_design.workspace', 'School Plan/3D Exam Seating': 'school_design.exam_seating',
}
/** Connector pages open inside Settings and are checked one by one. */
export const CONNECTOR_FEATURE: Record<string, string | undefined> = { whatsapp: 'connectors.whatsapp', sms: 'connectors.sms', gps: 'transport.live_tracking', ai: 'ai.assistant' }
export const featureForPage = (parent: string, child: string) => PAGE_FEATURE[parent + '/' + child] as string | undefined
