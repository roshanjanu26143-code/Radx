import { supabase } from '../../../lib/supabase'

/** Paper sizes in millimetres. A roll has no fixed length: the receipt is as long as its content. */
export const PAPERS = {
  a4: { label: 'A4', text: 'Full page', w: 210, h: 297 },
  a5: { label: 'A5', text: 'Half page', w: 148, h: 210 },
  a6: { label: 'A6', text: 'Compact', w: 105, h: 148 },
  t80: { label: 'Thermal 80 mm', text: 'Standard receipt roll', w: 80, h: 0 },
  t58: { label: 'Thermal 58 mm', text: 'Small receipt roll', w: 58, h: 0 },
  custom: { label: 'Custom', text: 'Your own size', w: 0, h: 0 },
} as const
export type PaperId = keyof typeof PAPERS
export type Size = { w: number; h: number }
export type Paper = { id: PaperId; custom: Size }
export const LIMITS = { w: [48, 300], h: [80, 420] } as const
export const paperSize = (p: Paper): Size => p.id === 'custom' ? p.custom : { w: PAPERS[p.id].w, h: PAPERS[p.id].h }
export const paperName = (p: Paper) => p.id === 'custom' ? `${p.custom.w} × ${p.custom.h} mm` : PAPERS[p.id].label

/** What an administrator can leave out. The receipt number, date, student, fees and amount paid always print, and so does a discount. */
export const FIELDS = {
  logo: 'School logo', address: 'School address', contact: 'School phone and email', schoolId: 'School ID',
  academicYear: 'Academic year', admissionNo: 'Admission number', classSection: 'Standard and section', parent: 'Parent or guardian',
  breakdown: 'Payment breakdown', balance: 'Pending balance', discountDetails: 'Discount reason and approval',
  method: 'Payment method', reference: 'Transaction reference', notes: 'Notes', receivedBy: 'Received by', signature: 'Authorized signature',
} as const
export type FieldId = keyof typeof FIELDS
export type ReceiptSettings = { paper: Paper; show: Record<FieldId, boolean>; schoolName: string; address: string; footer: string }

const fieldIds = Object.keys(FIELDS) as FieldId[]
export const DEFAULTS: ReceiptSettings = { paper: { id: 'a4', custom: { w: 100, h: 150 } }, show: Object.fromEntries(fieldIds.map(f => [f, f !== 'schoolId'])) as Record<FieldId, boolean>, schoolName: '', address: '', footer: '' }

const within = (v: unknown, [min, max]: readonly [number, number], other: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, n)) : other }
export function cleanPaper(p: unknown, other = DEFAULTS.paper): Paper {
  const v = (p || {}) as Partial<Paper>
  return { id: v.id && v.id in PAPERS ? v.id : other.id, custom: { w: within(v.custom?.w, LIMITS.w, other.custom.w), h: within(v.custom?.h, LIMITS.h, other.custom.h) } }
}
export function cleanSettings(raw: unknown): ReceiptSettings {
  const v = (raw || {}) as Partial<ReceiptSettings>, text = (t: unknown, n: number) => typeof t === 'string' ? t.slice(0, n) : ''
  return { paper: cleanPaper(v.paper), show: Object.fromEntries(fieldIds.map(f => [f, typeof v.show?.[f] === 'boolean' ? v.show[f] : DEFAULTS.show[f]])) as Record<FieldId, boolean>, schoolName: text(v.schoolName, 120), address: text(v.address, 240), footer: text(v.footer, 240) }
}

/** The school's format, or the standard one while none is saved. */
export async function loadReceiptSettings(schoolId: string): Promise<ReceiptSettings> {
  const { data, error } = await supabase.from('school_receipt_settings').select('settings').eq('school_id', schoolId).maybeSingle()
  return error ? DEFAULTS : cleanSettings(data?.settings)
}
export async function saveReceiptSettings(schoolId: string, settings: ReceiptSettings) {
  const { error } = await supabase.rpc('save_receipt_settings', { p_school_id: schoolId, p_settings: settings })
  if (error) throw new Error(error.message)
}

// A counter keeps the paper of its own printer. A new school format replaces that choice.
const key = (schoolId: string) => 'radx-receipt-paper:' + schoolId
export function counterPaper(schoolId: string, school: Paper): Paper {
  try { const v = JSON.parse(localStorage.getItem(key(schoolId)) || 'null'); return v && v.school === JSON.stringify(school) ? cleanPaper(v.paper, school) : school } catch { return school }
}
export function keepCounterPaper(schoolId: string, school: Paper, paper: Paper) {
  try { localStorage.setItem(key(schoolId), JSON.stringify({ school: JSON.stringify(school), paper })) } catch { /* storage is optional */ }
}

export type OutputAction = 'print' | 'pdf' | 'share' | 'save'
/** Notes in the school's audit log which saved payment was printed or downloaded. Never stops the cashier. */
export async function logOutput(schoolId: string, recordId: string, action: OutputAction, paper: Paper) {
  try { await supabase.rpc('log_fee_receipt_output', { p_school_id: schoolId, p_record_id: recordId, p_action: action, p_paper: paperName(paper) }) } catch { /* the receipt matters more than its log line */ }
}
