import { supabase } from '../../lib/supabase'
import { qrImage, type Block, type DocSection } from '../documents'

/** Printed codes must open the public address whatever computer prints them. */
export const PUBLIC_ORIGIN = 'https://radx-os.vercel.app'
export const TEACHER_PORTAL_URL = PUBLIC_ORIGIN + '/teacher-attendance'
export const classroomQrUrl = (token: string) => PUBLIC_ORIGIN + '/qr-attendance?token=' + encodeURIComponent(token)

/** The permanent code of each standard. The server makes a missing one once and never changes it afterwards. */
export async function standardQrs(schoolId: string, standards: string[]): Promise<Record<string, string>> {
  if (!standards.length) return {}
  const { data, error } = await supabase.rpc('ensure_standard_qr', { p_school_id: schoolId, p_standards: standards })
  if (error) {
    // people who may not create codes can still print the ones that exist
    const known = await supabase.from('school_classroom_qr').select('standard_name,qr_token').eq('school_id', schoolId).eq('is_active', true)
    if (known.error) throw new Error('The QR codes could not be loaded: ' + error.message)
    return Object.fromEntries((known.data || []).map(r => [r.standard_name, r.qr_token]))
  }
  return Object.fromEntries(((data || []) as { standard_name: string; qr_token: string }[]).map(r => [r.standard_name, r.qr_token]))
}
export async function qrCorner(standard: string, token?: string): Promise<DocSection['corner']> {
  if (!token) return undefined
  const payload = classroomQrUrl(token)
  return { image: await qrImage(payload), caption: standard + ' attendance QR', payload }
}
/** One page per standard, made to be fixed on the classroom wall. */
export async function qrSheet(standard: string, sections: string[], token: string): Promise<DocSection> {
  const blocks: Block[] = [
    { kind: 'banner', text: standard, sub: sections.length ? (sections.length === 1 ? 'Section ' : 'Sections ') + sections.join(', ') : 'No sections yet' },
    { kind: 'image', image: await qrImage(classroomQrUrl(token), 1000), width: 110, height: 110, caption: 'Permanent attendance QR code of ' + standard },
    { kind: 'text', text: 'Teachers: scan this code with your phone, sign in with your Teacher ID and QR attendance password, then choose the section and session.', tone: 'body' },
    { kind: 'text', text: 'This code belongs to the standard and stays the same every year.', tone: 'note' },
  ]
  return { name: standard, blocks }
}
export type ClassAssignment = { teacher_person_id: string; standard_name: string; section_name: string; subject_name: string | null }
/** A teacher allotted to a section without a subject is its class teacher. */
export const classTeacherId = (rows: ClassAssignment[], standard: string, section: string) => rows.find(a => a.standard_name === standard && a.section_name === section && !a.subject_name)?.teacher_person_id || null
