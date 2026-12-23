import { useState } from 'react'
import { Archive, Database, Download } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { readableError, type Tenant } from './api'
import SchoolStorage from '../storage/SchoolStorage'
import type { PushNotice } from './AdminSettings'

// School-scoped tables included in the JSON backup (rows the Admin can read under RLS).
const BACKUP_TABLES = [
  'school_people', 'school_workspace_state', 'school_user_roles', 'school_teacher_class_assignments', 'school_academic_subjects',
  'school_academic_timetable', 'school_timetable_periods', 'school_timetable_rooms', 'school_exam_schedules', 'school_exam_marks',
  'school_exam_rooms', 'school_exam_seat_assignments', 'school_fee_structures', 'school_fee_payments', 'school_transport_routes',
  'school_transport_stops', 'school_transport_buses', 'school_transport_allotments', 'school_announcements', 'school_attendance_sessions',
  'school_attendance_marks', 'school_teacher_attendance', 'school_design_projects', 'school_people_id_sequences', 'school_role_access_templates',
]

export default function DataStorage({ schoolId, tenant, pushNotice }: { schoolId: string; tenant: Tenant | null; pushNotice: PushNotice }) {
  const [backupBusy, setBackupBusy] = useState('')

  const downloadBackup = async () => {
    setBackupBusy('Preparing backup…')
    try {
      const backup: Record<string, unknown> = { generated_at: new Date().toISOString(), school: tenant, note: 'Uploaded files (documents, logos) are listed in storage usage but not embedded in this file.' }
      const skipped: string[] = []
      for (const table of BACKUP_TABLES) {
        setBackupBusy(`Exporting ${table.replace(/^school_/, '').replace(/_/g, ' ')}…`)
        const rows: unknown[] = []
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase.from(table).select('*').eq('school_id', schoolId).range(from, from + 999)
          if (error) { skipped.push(table); break }
          rows.push(...(data || []))
          if (!data || data.length < 1000) break
        }
        backup[table] = rows
      }
      backup.skipped_tables = skipped
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url; link.download = `${schoolId}-acadamix-backup-${new Date().toISOString().slice(0, 10)}.json`; link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 2000)
      await supabase.rpc('log_school_admin_event', { p_school_id: schoolId, p_action: 'data.backup_exported', p_module: 'Data & Storage', p_entity_type: 'storage_backup', p_entity_id: schoolId, p_details: { tables: BACKUP_TABLES.length - skipped.length, skipped } })
      pushNotice({ tone: 'success', title: 'Backup downloaded', body: skipped.length ? `${skipped.length} table(s) could not be read and were skipped.` : 'All school records were exported.' })
    } catch (error) {
      pushNotice({ tone: 'error', title: 'Backup failed', body: readableError(error) })
    } finally { setBackupBusy('') }
  }

  return <div className="ax-stack">
    <SchoolStorage schoolId={schoolId} schoolName={tenant?.school_name ?? 'this school'} pushNotice={pushNotice} />
    <section className="ax-card">
      <h3>Data backup</h3>
      <p className="ax-muted">Download a JSON copy of this school's records (people, academics, exams, fees, transport, attendance, design and settings). Passwords are never included.</p>
      <button type="button" className="secondary-action" disabled={!!backupBusy} onClick={downloadBackup}>{backupBusy ? <><Archive size={15} /> {backupBusy}</> : <><Download size={15} /> Download backup</>}</button>
      <p className="ax-muted ax-small"><Database size={12} /> Uploaded files are not included in the JSON. School data is never deleted automatically.</p>
    </section>
  </div>
}
