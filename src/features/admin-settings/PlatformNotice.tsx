import { useEffect, useState } from 'react'
import { AlertTriangle, Wrench } from 'lucide-react'
import { supabase } from '../../lib/supabase'

type NoticeState = { maintenance_mode: boolean; maintenance_message: string; school_suspended: boolean }

/** Banner for RADX platform notices (maintenance, school suspension). Read-only; quietly hidden if the backend is not deployed yet. */
export default function PlatformNotice({ schoolId }: { schoolId: string }) {
  const [notice, setNotice] = useState<NoticeState | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => supabase.rpc('get_platform_notice', { p_school_id: schoolId || null }).then(({ data, error }) => { if (alive && !error && data) setNotice(data as NoticeState) })
    void load()
    const timer = window.setInterval(load, 5 * 60 * 1000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [schoolId])
  if (!notice) return null
  return <>
    {notice.school_suspended && <div className="inline-notice notice-error" role="alert"><AlertTriangle size={16} /><div><b>This school account is suspended by RADX</b><p>School records are preserved but cannot be viewed or changed while the account is suspended. The school Admin can contact RADX support to resolve it.</p></div></div>}
    {notice.maintenance_mode && <div className="inline-notice notice-warning" role="status"><Wrench size={16} /><div><b>Scheduled maintenance</b><p>{notice.maintenance_message || 'RADX is performing maintenance. Some features may be briefly unavailable.'}</p></div></div>}
  </>
}
