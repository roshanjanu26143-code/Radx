import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import type { SchoolIdentity } from './types'

const cache = new Map<string, Promise<SchoolIdentity>>()

/** Any picture as PNG, so Word, Excel and PDF all accept it (WebP logos included). */
export async function pictureAsPng(source: string | Blob, max = 700): Promise<{ data: string; ratio: number } | null> {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)
  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = url
    await img.decode()
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight, 1))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    return { data: canvas.toDataURL('image/png'), ratio: canvas.width / canvas.height }
  } catch { return null } finally { if (typeof source !== 'string') URL.revokeObjectURL(url) }
}

async function read(schoolId: string): Promise<SchoolIdentity> {
  // contact_phone arrives with the 20261227 update; a database without it still gives the rest
  const columns = 'school_name,admin_email,school_logo_path,address_line_1,address_line_2,city_town,state,pincode'
  let result = await supabase.from('school_tenants').select(columns + ',contact_phone').eq('school_id', schoolId).maybeSingle()
  if (result.error) result = await supabase.from('school_tenants').select(columns).eq('school_id', schoolId).maybeSingle() as typeof result
  if (result.error) throw new Error('School details could not be loaded: ' + result.error.message)
  const t = (result.data || {}) as unknown as Record<string, string | null>
  const logo = t.school_logo_path ? await pictureAsPng(supabase.storage.from('school-branding').getPublicUrl(t.school_logo_path).data.publicUrl) : null
  const place = [t.city_town, t.state].filter(Boolean).join(', ')
  return {
    schoolId, name: t.school_name || 'School', logo: logo?.data || null, logoRatio: logo?.ratio || 1,
    address: [t.address_line_1, t.address_line_2, place + (t.pincode ? (place ? ' - ' : '') + t.pincode : '')].filter(Boolean).join(', '),
    contact: [t.contact_phone ? 'Phone: ' + t.contact_phone : '', t.admin_email ? 'Email: ' + t.admin_email : ''].filter(Boolean).join('   '),
  }
}
export function schoolIdentity(schoolId: string) {
  let found = cache.get(schoolId)
  if (!found) { found = read(schoolId); cache.set(schoolId, found); found.catch(() => cache.delete(schoolId)) }
  return found
}
export const forgetSchoolIdentity = (schoolId: string) => { cache.delete(schoolId) }
export function useSchoolIdentity(schoolId: string) {
  const [school, setSchool] = useState<SchoolIdentity | null>(null)
  useEffect(() => { let live = true; schoolIdentity(schoolId).then(s => { if (live) setSchool(s) }).catch(() => undefined); return () => { live = false } }, [schoolId])
  return school
}
