import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { supabase } from '../../lib/supabase'
import { Badge, PageHead } from '../common/DetailView'
import FilterPanel, { type FilterField } from '../common/FilterPanel'
import type { DocSection } from '../documents'
import { sessionLabel, sessionsFor } from '../teacher-attendance/sessions'
import { classroomQrUrl, qrSheet, standardQrs, TEACHER_PORTAL_URL } from './standardQr'

type Standard = { name: string; sections: string[]; groupSections?: Record<string, string[]> }
type Session = { standard_name: string; section_name: string; session_code: string }
const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-') }
const allSections = (s: Standard) => [...new Set(s.sections?.length ? s.sections : Object.values(s.groupSections || {}).flat())]

/** The permanent QR code of every standard, the sessions it takes, and which registers are in today. */
export default function QrAttendance({ schoolId, academicYear, standards, userRole, notify, openReports }: { schoolId: string; academicYear: string; standards: Standard[]; userRole: string; notify: (message: string) => void; openReports?: () => void }) {
  const [qrs, setQrs] = useState<Record<string, string>>({}), [special, setSpecial] = useState<Record<string, boolean>>({}), [done, setDone] = useState<Session[]>([])
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [saving, setSaving] = useState(''), [only, setOnly] = useState('')
  const names = standards.map(s => s.name).join('|')
  useEffect(() => {
    if (userRole === 'Teacher') return
    let live = true
    void Promise.all([
      standardQrs(schoolId, names.split('|').filter(Boolean)),
      supabase.from('school_standard_attendance_settings').select('standard_name,special_classes').eq('school_id', schoolId),
      supabase.from('school_attendance_sessions').select('standard_name,section_name,session_code').eq('school_id', schoolId).eq('attendance_date', today()),
    ]).then(([codes, settings, sessions]) => {
      if (!live) return
      setQrs(codes); setSpecial(Object.fromEntries((settings.data || []).map(r => [r.standard_name as string, !!r.special_classes]))); setDone((sessions.data || []) as Session[])
      setError(settings.error?.message || sessions.error?.message || ''); setLoading(false)
    }).catch(e => { if (live) { setError(e.message); setLoading(false) } })
    return () => { live = false }
  }, [schoolId, names, userRole])
  const portal = <a className="pg-view" href={TEACHER_PORTAL_URL} target="_blank" rel="noreferrer"><ExternalLink size={14}/> Teacher Attendance Portal</a>
  if (userRole === 'Teacher') return <section className="workspace-panel"><PageHead title="QR attendance" text="Scan the QR code of your standard with your phone camera, or open the portal. Sign in with your Teacher ID and the password you use for this app.">{portal}</PageHead></section>

  const toggle = async (name: string) => {
    const next = !special[name]; setSaving(name)
    const { error: failed } = await supabase.from('school_standard_attendance_settings').upsert({ school_id: schoolId, standard_name: name, special_classes: next, updated_at: new Date().toISOString() }, { onConflict: 'school_id,standard_name' })
    setSaving('')
    if (failed) { notify('Could not save the attendance sessions: ' + failed.message); return }
    setSpecial(v => ({ ...v, [name]: next })); notify(name + (next ? ' now takes 4 attendance sessions.' : ' now takes morning and afternoon attendance.'))
  }
  const fields: FilterField[] = [{ key: 'standard', label: 'Standard', value: only, onChange: setOnly, options: [{ value: '', label: 'All' }, ...standards.map(s => s.name)] }]
  const visible = standards.filter(s => !only || s.name === only)
  return <section className="workspace-panel">
    <PageHead title="QR attendance" text="Print one code for each standard. Teachers scan it, sign in with their Teacher ID and attendance password, then mark their section.">
      {portal}{openReports && <button type="button" className="pg-view" onClick={openReports}>History and reports</button>}
      <FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'qr', label: 'QR code sheets', build: async scope => {
        const list = (scope === 'all' ? standards : visible).filter(s => qrs[s.name]); if (!list.length) return 'The QR codes are not ready yet.'
        const sections: DocSection[] = []; for (const s of list) sections.push(await qrSheet(s.name, allSections(s), qrs[s.name]))
        return { title: 'Attendance QR code', academicYear, fileName: list.length === 1 ? 'QR ' + list[0].name : 'QR all standards', orientation: 'portrait' as const, sections }
      } }]}/>
    </PageHead>
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
    {loading ? <div className="pg-empty">Loading QR codes…</div> : !visible.length ? <div className="pg-empty"><b>No standards yet</b></div> : <div className="pg-table"><table><thead><tr><th>QR code</th><th>Standard</th><th>Today</th><th>Special classes</th></tr></thead><tbody>{visible.map(s => {
      const codes = sessionsFor(!!special[s.name]), sections = allSections(s)
      return <tr key={s.name}><td>{qrs[s.name] ? <span className="std-mini"><QRCodeSVG value={classroomQrUrl(qrs[s.name])} size={76} level="M" marginSize={3}/></span> : '—'}</td><td><b>{s.name}</b><small>{sections.length ? 'Sections ' + sections.join(', ') : 'No sections yet'}</small></td>
        <td>{sections.length ? <div className="pg-chips">{codes.map(c => { const n = new Set(done.filter(d => d.standard_name === s.name && d.session_code === c && sections.includes(d.section_name)).map(d => d.section_name)).size; return <Badge key={c} tone={n === sections.length ? 'green' : n ? 'amber' : undefined}>{sessionLabel(c)} {n} of {sections.length}</Badge> })}</div> : '—'}</td>
        <td><label className="pg-check"><input type="checkbox" checked={!!special[s.name]} disabled={saving === s.name} onChange={() => void toggle(s.name)}/> Special morning and evening</label></td></tr>
    })}</tbody></table></div>}
  </section>
}
