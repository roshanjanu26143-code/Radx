import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { pictureAsPng } from './picture'
import type { SchoolIdentity } from './types'

export { pictureAsPng }

const cache = new Map<string, Promise<SchoolIdentity>>()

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
