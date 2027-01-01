import { useState } from 'react'
import { Archive, Database, Download, RotateCcw, Trash2, X } from 'lucide-react'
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
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteConfirmId, setDeleteConfirmId] = useState('')
  const [deleteReason, setDeleteReason] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [resetConfirmId, setResetConfirmId] = useState('')
  const [resetReason, setResetReason] = useState('')
  const [resetBusy, setResetBusy] = useState(false)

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
      <p className="ax-muted ax-small"><Database size={12} /> Uploaded files are not included in the JSON backup.</p>
    </section>

    <section className="ax-card ax-lifecycle-danger">
      <h3>Reset school data</h3>
      <p className="ax-muted">Clear this school's operational records and staff access. Your School ID, school profile, school logo, and primary Admin login will remain unchanged. Company billing, usage and audit history are retained. Uploaded files are kept by this reset.</p>
      {!resetOpen ? <button type="button" className="secondary-action" onClick={() => setResetOpen(true)}><RotateCcw size={15} /> Reset school data</button> : <>
        <div className="ax-lifecycle-warning" role="alert"><b>This action cannot be undone.</b><span>Download a backup first. This reset removes school records and staff logins, but keeps the school identity and Admin account.</span></div>
        <label className="ax-lifecycle-label">Type your School ID to confirm
          <input value={resetConfirmId} onChange={e => setResetConfirmId(e.target.value)} placeholder={schoolId} autoComplete="off" />
        </label>
        <label className="ax-lifecycle-label">Reason for reset
          <textarea value={resetReason} onChange={e => setResetReason(e.target.value)} rows={3} maxLength={1000} placeholder="Enter why you are resetting this school" />
        </label>
        <div className="ax-row-actions">
          <button type="button" className="secondary-action" disabled={resetBusy} onClick={() => { setResetOpen(false); setResetConfirmId(''); setResetReason('') }}><X size={15} /> Cancel</button>
          <button type="button" className="primary-action" disabled={resetBusy || resetConfirmId.trim().toUpperCase() !== schoolId.toUpperCase() || resetReason.trim().length < 5} onClick={async () => {
            setResetBusy(true)
            try {
              const { data, error } = await supabase.rpc('school_request_reset', { p_reason: resetReason.trim() })
              if (error) throw error
              pushNotice({ tone: 'success', title: 'School reset queued', body: data?.message || 'Your school reset request has been securely queued.' })
              setResetOpen(false)
              setResetConfirmId('')
              setResetReason('')
            } catch (error) {
              pushNotice({ tone: 'error', title: 'Could not request school reset', body: readableError(error) })
            } finally { setResetBusy(false) }
          }}>{resetBusy ? 'Submitting…' : 'Reset school data'}</button>
        </div>
      </>}
    </section>

    <section className="ax-card ax-lifecycle-danger">
      <h3>Delete school permanently</h3>
      <p className="ax-muted">This permanently removes this school's operational records, uploaded files and school login accounts. Your School ID and school identity will no longer be usable. Company billing and audit records may be retained for compliance.</p>
      {!deleteOpen ? <button type="button" className="secondary-action ax-delete-school-button" onClick={() => setDeleteOpen(true)}><Trash2 size={15} /> Delete this school</button> : <>
        <div className="ax-lifecycle-warning" role="alert"><b>This action cannot be undone.</b><span>Download your data backup and files before continuing. The deletion is processed by RADX's secure background worker.</span></div>
        <label className="ax-lifecycle-label">Type your School ID to confirm
          <input value={deleteConfirmId} onChange={e => setDeleteConfirmId(e.target.value)} placeholder={schoolId} autoComplete="off" />
        </label>
        <label className="ax-lifecycle-label">Reason for deletion
          <textarea value={deleteReason} onChange={e => setDeleteReason(e.target.value)} rows={3} maxLength={1000} placeholder="Enter why you are deleting this school" />
        </label>
        <div className="ax-row-actions">
          <button type="button" className="secondary-action" disabled={deleteBusy} onClick={() => { setDeleteOpen(false); setDeleteConfirmId(''); setDeleteReason('') }}><X size={15} /> Cancel</button>
          <button type="button" className="primary-action ax-delete-school-button" disabled={deleteBusy || deleteConfirmId.trim().toUpperCase() !== schoolId.toUpperCase() || deleteReason.trim().length < 5} onClick={async () => {
            setDeleteBusy(true)
            try {
              const { data, error } = await supabase.rpc('school_request_delete', { p_reason: deleteReason.trim() })
              if (error) throw error
              pushNotice({ tone: 'success', title: 'School deletion requested', body: data?.message || 'Your school deletion request has been securely queued.' })
              setDeleteOpen(false)
              setDeleteConfirmId('')
              setDeleteReason('')
            } catch (error) {
              pushNotice({ tone: 'error', title: 'Could not request deletion', body: readableError(error) })
            } finally { setDeleteBusy(false) }
          }}>{deleteBusy ? 'Submitting…' : 'Permanently delete school'}</button>
        </div>
      </>}
    </section>
  </div>
}
