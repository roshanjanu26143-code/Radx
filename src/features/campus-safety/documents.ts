import { tableDoc } from '../documents'
import { dateTime, placeText, PRIORITY, STATUS, type IncidentRow } from './api'

export type ReportRow = IncidentRow & { confirmed: boolean; resolution_notes: string | null }
/** AI detections are signs, not proof, so every report says what staff verified. */
export const incidentDoc = (rows: ReportRow[], o: { title: string; academicYear: string; filters: string; fileName: string }) => tableDoc({ ...o,
  facts: [['Detected by AI', rows.length], ['Confirmed by staff', rows.filter(r => r.confirmed).length], ['False alerts', rows.filter(r => r.status === 'false_alert').length], ['Still open', rows.filter(r => !r.closed_at).length]],
  head: ['Number', 'What the AI detected', 'Priority', 'Status', 'Place', 'Camera', 'Detected', 'Closed', 'Verified by staff', 'Outcome'],
  rows: rows.map(r => [r.incident_no, r.title, PRIORITY[r.priority], STATUS[r.status], placeText(r), r.camera_code, dateTime(r.detected_at), r.closed_at ? dateTime(r.closed_at) : '', r.confirmed ? 'Yes' : r.status === 'false_alert' ? 'False alert' : 'No', r.resolution_notes ?? '']) })
