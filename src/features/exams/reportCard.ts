import type { DocSection } from '../documents/types'

const pct = (v: number) => Math.round(v * 10) / 10 + '%'
export type CardRow = { subject: string; max: number; pass: number; mark: number | null; absent: boolean; ok: boolean; remark?: string | null }
export type Card = { student: string; admission: string; roll: string; className: string; exam: string; year: string; rows: CardRow[]; got: number; max: number; percent: number; grade: string; status: string; /** left out where nobody should see it */ rank?: string }

/** One report card. The school prints it and parents download it, so both hold the same document. */
export const reportCard = (c: Card): DocSection => {
  const remarks = c.rows.some(r => r.remark)
  return { name: c.exam, blocks: [
    { kind: 'facts', items: [['Student', c.student], ['Admission no.', c.admission], ['Roll no.', c.roll], ['Class', c.className], ['Examination', c.exam], ['Academic year', c.year]] },
    { kind: 'table', head: ['Subject', 'Maximum', 'Pass marks', 'Marks', 'Percentage', 'Result', ...(remarks ? ['Remarks'] : [])], rows: [...c.rows.map(r => [r.subject, r.max, r.pass, r.absent ? 'AB' : r.mark, pct((r.mark ?? 0) / r.max * 100), r.absent ? 'Absent' : r.ok ? 'Pass' : 'Fail', ...(remarks ? [r.remark] : [])]), ['Total', c.max, '', c.got, pct(c.percent), c.status, ...(remarks ? [''] : [])]], strong: [c.rows.length] },
    { kind: 'facts', items: [['Grade', c.grade], ...(c.rank ? [['Rank in class', c.rank] as [string, string]] : []), ['Result', c.status]] },
    { kind: 'signatures', items: [{ role: 'Class teacher' }, { role: 'Principal' }, { role: 'Parent or guardian' }] },
  ] }
}
